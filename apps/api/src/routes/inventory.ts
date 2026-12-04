import type { FastifyInstance } from "fastify";
import {
  computeEffectiveUnitCostCents,
  computeInventoryValueCents,
  computeMovingWeightedAvgCostCents,
  computeNetMarginBp,
  computeSuggestedSellPriceCents,
  CreateGrnSchema,
  CreatePurchaseOrderSchema,
  generateUuidV7,
  type UnitMode,
  UpdatePoStatusSchema,
  UpdateVarianceStatusSchema,
} from "@supermarket/shared";
import { and, asc, desc, eq, inArray, lte, sql } from "drizzle-orm";
import { z } from "zod";
import {
  analyticsDynamicMarkdowns,
  analyticsSupplierScorecards,
  auditLogs,
  categories,
  db,
  departments,
  goodsReceipts,
  grnLines,
  grnVariances,
  inventoryBatches,
  inventoryLocations,
  marginAlerts,
  productBarcodes,
  products,
  promotions,
  purchaseOrderLines,
  purchaseOrders,
  shelfTagQueue,
  stockMovements,
  supplierInvoices,
  suppliers,
  taxRates,
} from "../db/index.js";
import { getPgErrorCode } from "../app.js";
import { emitStockUpdated } from "../lib/liveEvents.js";
import {
  adjustLocationStockTx,
  getDefaultReceivingLocationIdTx,
  getDefaultSellingLocationIdTx,
} from "../lib/locationStock.js";
import {
  deactivateClearancePromosIfExhaustedTx,
  depleteFefoBatchesTx,
  getLiveStockForProductsTx,
} from "../lib/stockLedger.js";
import { requireRole } from "../plugins/auth.js";
import {
  evaluateLowStockAlertsForProductsTx,
  publishLowStockEvalEvents,
  type LowStockEvaluationResult,
} from "../services/lowStock.js";
import { reconcileBlockedApInvoicesForPoTx } from "./ap.js";
import { invalidatePosBootstrapCache } from "./pos.js";

const UuidSchema = z.string().uuid();

export async function inventoryRoutes(app: FastifyInstance) {
  // FEFO Best-Before Expiry Alerts Console
  app.get(
    "/api/inventory/expiry-alerts",
    { preHandler: [requireRole(["owner", "manager", "stock_clerk"])] },
    async (req) => {
      const q = req.query as { days?: string };
      const rawDays = Number(q.days);
      const horizonDays = Number.isFinite(rawDays)
        ? Math.min(180, Math.max(7, Math.trunc(rawDays)))
        : 60;
      const cutoff = new Date(Date.now() + horizonDays * 86400_000)
        .toISOString()
        .slice(0, 10);

      const rows = await db
        .select({
          batchId: inventoryBatches.id,
          productId: products.id,
          sku: products.sku,
          name: products.name,
          brand: products.brand,
          departmentName: departments.name,
          aisleLocation: products.aisleLocation,
          lotCode: inventoryBatches.lotCode,
          bestBeforeDate: inventoryBatches.bestBeforeDate,
          qtyRemaining: inventoryBatches.qtyRemaining,
          unitCostCents: inventoryBatches.unitCostCents,
          unitMode: products.unitMode,
          status: inventoryBatches.status,
        })
        .from(inventoryBatches)
        .innerJoin(products, eq(inventoryBatches.productId, products.id))
        .innerJoin(categories, eq(products.categoryId, categories.id))
        .innerJoin(departments, eq(categories.departmentId, departments.id))
        .where(
          and(
            lte(inventoryBatches.bestBeforeDate, cutoff),
            sql`${inventoryBatches.qtyRemaining} > 0`,
            sql`${inventoryBatches.status} IN ('active', 'clearance')`
          )
        )
        .orderBy(asc(inventoryBatches.bestBeforeDate))
        .limit(120);

      const canSeeFinancials =
        req.authUser?.role === "owner" ||
        req.authUser?.role === "manager" ||
        req.authUser?.role === "accountant";
      const todayMs = Date.now();
      const items = rows.map((r) => {
        const daysLeft = Math.ceil(
          (new Date(r.bestBeforeDate).getTime() - todayMs) / 86400_000
        );
        if (!canSeeFinancials) {
          const { unitCostCents: _uc, ...pub } = r;
          return {
            ...pub,
            daysLeft,
          };
        }
        return {
          ...r,
          daysLeft,
          atRiskCostCents: computeInventoryValueCents(
            r.qtyRemaining,
            r.unitCostCents,
            r.unitMode as UnitMode
          ),
        };
      });

      return { horizonDays, items };
    }
  );

  // Act on a near-expiry batch: Mark for Clearance OR Write Off as Spoilage
  app.post(
    "/api/inventory/batches/:id/action",
    { preHandler: [requireRole(["owner", "manager"])] },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      if (!UuidSchema.safeParse(id).success) {
        return reply.status(400).send({ error: "Invalid batch ID format." });
      }
      const schema = z.object({
        action: z.enum(["clearance", "write_off"]),
        discountPct: z.number().int().min(5).max(80).optional().default(30),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() });

      const actorName = req.authUser!.fullName;
      const [batch] = await db
        .select()
        .from(inventoryBatches)
        .where(eq(inventoryBatches.id, id));
      if (!batch) return reply.status(404).send({ error: "Batch not found" });

      if (parsed.data.action === "clearance") {
        const discountPct = parsed.data.discountPct;
        const result = await db.transaction(async (tx) => {
          const [lockedBatch] = await tx
            .select()
            .from(inventoryBatches)
            .where(eq(inventoryBatches.id, id))
            .for("update");
          if (!lockedBatch || lockedBatch.qtyRemaining <= 0) {
            return { errorStatus: 400 as const, error: "Batch has 0 remaining units" };
          }
          if (lockedBatch.status === "clearance") {
            return { errorStatus: 409 as const, error: "Batch is already marked for clearance." };
          }
          if (lockedBatch.status === "expired") {
            return { errorStatus: 409 as const, error: "Cannot place an expired batch on clearance." };
          }

          await tx
            .update(inventoryBatches)
            .set({ status: "clearance" })
            .where(eq(inventoryBatches.id, id));

          const [prod] = await tx
            .select({ id: products.id, name: products.name })
            .from(products)
            .where(eq(products.id, lockedBatch.productId))
            .limit(1);
          const [primaryBc] = await tx
            .select()
            .from(productBarcodes)
            .where(
              and(
                eq(productBarcodes.productId, lockedBatch.productId),
                eq(productBarcodes.isPrimary, true)
              )
            )
            .limit(1);

          const now = new Date();
          const endsAt = new Date(
            Math.max(
              now.getTime() + 86400_000,
              new Date(lockedBatch.bestBeforeDate).getTime() + 86400_000
            )
          );
          const promoName = `Clearance ${discountPct}% Off: ${prod?.name ?? "Expiring Batch"}`;
          const [promo] = await tx
            .insert(promotions)
            .values({
              name: promoName,
              promoType: "clearance",
              priority: 5,
              combinable: false,
              minMarginGuardBp: 0,
              startsAt: now,
              endsAt,
              active: true,
              rulesJson: {
                productIds: [lockedBatch.productId],
                discountBp: discountPct * 100,
                batchId: lockedBatch.id,
              },
            })
            .returning();

          if (primaryBc) {
            const newPromoPrice = Math.max(
              1,
              Math.round((primaryBc.sellPriceCents * (100 - discountPct)) / 100)
            );
            await tx.insert(shelfTagQueue).values({
              productId: lockedBatch.productId,
              barcode: primaryBc.barcode,
              oldPriceCents: primaryBc.sellPriceCents,
              newPriceCents: newPromoPrice,
              reason: "clearance",
              status: "pending",
            });
          }

          await tx
            .update(analyticsDynamicMarkdowns)
            .set({ status: "applied" })
            .where(eq(analyticsDynamicMarkdowns.batchId, id));

          await tx.insert(auditLogs).values({
            actor: actorName,
            actorUserId: req.authUser!.id,
            action: "expiry_markdown",
            entityType: "inventory_batch",
            entityId: id,
            detailsJson: {
              discountPct,
              qty: lockedBatch.qtyRemaining,
              promotionId: promo.id,
            },
          });

          return { errorStatus: null, promotionId: promo.id };
        });

        if (result.errorStatus) {
          return reply.status(result.errorStatus).send({ error: result.error });
        }
        invalidatePosBootstrapCache();
        return { status: "clearance", batchId: id, promotionId: result.promotionId };
      }

      const writeOffRes = await db.transaction(async (tx) => {
        const [lockedBatch] = await tx
          .select()
          .from(inventoryBatches)
          .where(eq(inventoryBatches.id, id))
          .for("update");
        if (!lockedBatch || lockedBatch.qtyRemaining <= 0) {
          return null;
        }
        const [prodMeta] = await tx
          .select({ unitMode: products.unitMode })
          .from(products)
          .where(eq(products.id, lockedBatch.productId))
          .limit(1);

        await tx
          .update(inventoryBatches)
          .set({ status: "expired", qtyRemaining: 0 })
          .where(eq(inventoryBatches.id, id));

        if (lockedBatch.status === "clearance") {
          await deactivateClearancePromosIfExhaustedTx(tx, [lockedBatch.productId]);
        }

        const targetLocationId =
          lockedBatch.locationId ?? (await getDefaultSellingLocationIdTx(tx));
        const [targetLocRow] = await tx
          .select({ code: inventoryLocations.code })
          .from(inventoryLocations)
          .where(eq(inventoryLocations.id, targetLocationId))
          .limit(1);
        const targetLocationCode = targetLocRow?.code ?? "SALES_FLOOR";

        await adjustLocationStockTx(tx, {
          locationId: targetLocationId,
          productId: lockedBatch.productId,
          qtyDelta: -lockedBatch.qtyRemaining,
          clampAtZero: true,
        });

        await tx.insert(stockMovements).values({
          id: generateUuidV7(),
          productId: lockedBatch.productId,
          batchId: lockedBatch.id,
          locationId: targetLocationId,
          qtyDelta: -lockedBatch.qtyRemaining,
          unitCostCents: lockedBatch.unitCostCents,
          reason: "spoilage",
          refId: lockedBatch.id,
          folded: false,
        });

        await tx.insert(auditLogs).values({
          actor: actorName,
          action: "expiry_write_off",
          entityType: "inventory_batch",
          entityId: id,
          detailsJson: {
            qtyWrittenOff: lockedBatch.qtyRemaining,
            costCents: computeInventoryValueCents(
              lockedBatch.qtyRemaining,
              lockedBatch.unitCostCents,
              (prodMeta?.unitMode ?? "each") as UnitMode
            ),
          },
        });

        const triggerRef = `BATCH-WRITEOFF:${lockedBatch.lotCode}`;
        const lowStockEval = await evaluateLowStockAlertsForProductsTx(
          tx,
          [lockedBatch.productId],
          "cycle_count",
          triggerRef
        );

        return {
          writtenOffUnits: lockedBatch.qtyRemaining,
          targetLocationId,
          targetLocationCode,
          triggerRef,
          lowStockEval,
        };
      });

      if (writeOffRes === null) {
        return reply.status(400).send({ error: "Batch already has 0 remaining units" });
      }
      const nowIso = new Date().toISOString();
      for (const snap of writeOffRes.lowStockEval.stockSnapshots) {
        emitStockUpdated({
          productId: snap.productId,
          sku: snap.sku,
          productName: snap.productName,
          unitMode: snap.unitMode,
          qtyDelta: -writeOffRes.writtenOffUnits,
          newStockUnits: snap.currentStockUnits,
          reorderPointUnits: snap.reorderPointUnits,
          locationId: writeOffRes.targetLocationId,
          locationCode: writeOffRes.targetLocationCode,
          triggerSource: "cycle_count",
          triggerRef: writeOffRes.triggerRef,
          timestamp: nowIso,
        });
      }
      publishLowStockEvalEvents(writeOffRes.lowStockEval);
      invalidatePosBootstrapCache();
      return { status: "expired", writtenOffUnits: writeOffRes.writtenOffUnits };
    }
  );

  // Margin Erosion Alerts
  app.get(
    "/api/inventory/margin-alerts",
    { preHandler: [requireRole(["owner", "manager"])] },
    async () => {
      const rows = await db
        .select({
          id: marginAlerts.id,
          productId: products.id,
          sku: products.sku,
          name: products.name,
          brand: products.brand,
          previousCostCents: marginAlerts.previousCostCents,
          newCostCents: marginAlerts.newCostCents,
          currentSellPriceCents: marginAlerts.currentSellPriceCents,
          resultingMarginBp: marginAlerts.resultingMarginBp,
          minMarginBp: marginAlerts.minMarginBp,
          suggestedSellPriceCents: marginAlerts.suggestedSellPriceCents,
          resolved: marginAlerts.resolved,
          createdAt: marginAlerts.createdAt,
        })
        .from(marginAlerts)
        .innerJoin(products, eq(marginAlerts.productId, products.id))
        .where(eq(marginAlerts.resolved, false))
        .orderBy(desc(marginAlerts.createdAt))
        .limit(200);

      return { alerts: rows };
    }
  );

  // Apply Suggested Retail Price + proportionally scale multi-pack & case prices
  app.post(
    "/api/inventory/margin-alerts/:id/apply-price",
    { preHandler: [requireRole(["owner", "manager"])] },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      if (!UuidSchema.safeParse(id).success) {
        return reply.status(400).send({ error: "Invalid alert ID format." });
      }
      const bodySchema = z.object({
        customPriceCents: z.number().int().min(1).max(10_000_000).optional(),
        allowBelowFloor: z.boolean().optional(),
      });
      const parsedBody = bodySchema.safeParse(req.body ?? {});
      if (!parsedBody.success) {
        return reply.status(400).send({ error: parsedBody.error.flatten() });
      }
      const actorName = req.authUser!.fullName;
      const isOwner = req.authUser!.role === "owner";

      const [alert] = await db
        .select()
        .from(marginAlerts)
        .where(eq(marginAlerts.id, id));
      if (!alert) return reply.status(404).send({ error: "Alert not found" });
      if (alert.resolved) {
        return reply.status(409).send({ error: "Margin alert is already resolved." });
      }

      const newSellPrice = parsedBody.data.customPriceCents ?? alert.suggestedSellPriceCents;

      const updatedRes = await db.transaction(async (tx) => {
        const [lockedAlert] = await tx
          .select()
          .from(marginAlerts)
          .where(eq(marginAlerts.id, id))
          .for("update");
        if (!lockedAlert || lockedAlert.resolved) {
          return { errorStatus: 409 as const, error: "Margin alert is already resolved." };
        }

        const [prod] = await tx
          .select({
            id: products.id,
            avgCostCents: products.avgCostCents,
            minMarginBp: products.minMarginBp,
            taxRateBp: taxRates.rateBp,
            taxInclusive: taxRates.isInclusive,
          })
          .from(products)
          .innerJoin(taxRates, eq(products.taxRateId, taxRates.id))
          .where(eq(products.id, lockedAlert.productId));

        const allBarcodes = await tx
          .select()
          .from(productBarcodes)
          .where(eq(productBarcodes.productId, lockedAlert.productId))
          .for("update");
        const primaryBc = allBarcodes.find((b) => b.isPrimary) ?? allBarcodes[0];

        if (parsedBody.data.customPriceCents !== undefined && prod) {
          const basisCost = Math.max(prod.avgCostCents, lockedAlert.newCostCents);
          const primaryFloor = computeSuggestedSellPriceCents(
            basisCost * (primaryBc?.packQty ?? 1),
            prod.minMarginBp,
            prod.taxRateBp,
            prod.taxInclusive,
            1
          );
          if (
            newSellPrice < primaryFloor &&
            !(isOwner && parsedBody.data.allowBelowFloor === true)
          ) {
            return {
              errorStatus: 400 as const,
              error: `Custom price (${newSellPrice}c) breaches category net margin floor price (${primaryFloor}c). Only Store Owner with explicit override may apply below-floor pricing.`,
            };
          }
        }

        await tx
          .update(marginAlerts)
          .set({ resolved: true })
          .where(eq(marginAlerts.id, id));

        const oldPrimaryPrice = Math.max(1, primaryBc?.sellPriceCents ?? lockedAlert.currentSellPriceCents);
        const scaleRatio = newSellPrice / oldPrimaryPrice;
        const tagInserts: (typeof shelfTagQueue.$inferInsert)[] = [];

        for (const bc of allBarcodes) {
          const targetPrice = bc.isPrimary
            ? newSellPrice
            : Math.max(
                Math.ceil((bc.sellPriceCents * scaleRatio) / 5) * 5,
                prod
                  ? computeSuggestedSellPriceCents(
                      Math.max(prod.avgCostCents, lockedAlert.newCostCents) * bc.packQty,
                      prod.minMarginBp,
                      prod.taxRateBp,
                      prod.taxInclusive,
                      5
                    )
                  : Math.ceil((bc.sellPriceCents * scaleRatio) / 5) * 5
              );

          if (targetPrice !== bc.sellPriceCents) {
            await tx
              .update(productBarcodes)
              .set({ sellPriceCents: targetPrice })
              .where(eq(productBarcodes.id, bc.id));

            tagInserts.push({
              productId: lockedAlert.productId,
              barcode: bc.barcode,
              oldPriceCents: bc.sellPriceCents,
              newPriceCents: targetPrice,
              reason: "cost_change",
              status: "pending",
            });
          }
        }

        if (tagInserts.length > 0) {
          await tx.insert(shelfTagQueue).values(tagInserts);
        }
        await tx
          .update(products)
          .set({ updatedAt: new Date() })
          .where(eq(products.id, lockedAlert.productId));

        await tx.insert(auditLogs).values({
          actor: actorName,
          actorUserId: req.authUser!.id,
          action: "price_update_margin_alert",
          entityType: "product",
          entityId: lockedAlert.productId,
          detailsJson: {
            oldSellPriceCents: lockedAlert.currentSellPriceCents,
            newSellPriceCents: newSellPrice,
            updatedPackTiers: allBarcodes.length,
            tagsQueued: tagInserts.length,
          },
        });
        return { errorStatus: null, updatedPackTiers: allBarcodes.length };
      });

      if (updatedRes.errorStatus) {
        return reply.status(updatedRes.errorStatus).send({ error: updatedRes.error });
      }

      invalidatePosBootstrapCache();

      return {
        resolved: true,
        newSellPriceCents: newSellPrice,
        updatedPackTiers: updatedRes.updatedPackTiers,
      };
    }
  );

  // Persistent Purchase Orders
  app.get(
    "/api/purchasing/orders",
    { preHandler: [requireRole(["owner", "manager", "accountant", "stock_clerk"])] },
    async (req) => {
      const isClerk = req.authUser!.role === "stock_clerk";
      const rows = await db
        .select({
          id: purchaseOrders.id,
          poNumber: purchaseOrders.poNumber,
          supplierId: purchaseOrders.supplierId,
          supplierName: suppliers.name,
          status: purchaseOrders.status,
          totalCases: purchaseOrders.totalCases,
          estimatedCostCents: purchaseOrders.estimatedCostCents,
          createdBy: purchaseOrders.createdBy,
          approvedBy: purchaseOrders.approvedBy,
          notes: purchaseOrders.notes,
          createdAt: purchaseOrders.createdAt,
          approvedAt: purchaseOrders.approvedAt,
        })
        .from(purchaseOrders)
        .innerJoin(suppliers, eq(purchaseOrders.supplierId, suppliers.id))
        .where(
          isClerk
            ? inArray(purchaseOrders.status, ["approved", "sent", "partially_received"])
            : undefined
        )
        .orderBy(desc(purchaseOrders.createdAt))
        .limit(30);

      if (isClerk) {
        return {
          orders: rows.map(({ estimatedCostCents: _ec, ...pub }) => pub),
        };
      }
      return { orders: rows };
    }
  );

  // Purchase Order Detail (lines with remaining cases/units + linked GRNs, variances & AP invoices)
  app.get(
    "/api/purchasing/orders/:id",
    { preHandler: [requireRole(["owner", "manager", "accountant", "stock_clerk"])] },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      if (!UuidSchema.safeParse(id).success) {
        return reply.status(400).send({ error: "Invalid purchase order ID format." });
      }
      const isClerk = req.authUser!.role === "stock_clerk";

      const [po] = await db
        .select({
          id: purchaseOrders.id,
          poNumber: purchaseOrders.poNumber,
          supplierId: purchaseOrders.supplierId,
          supplierName: suppliers.name,
          status: purchaseOrders.status,
          totalCases: purchaseOrders.totalCases,
          estimatedCostCents: purchaseOrders.estimatedCostCents,
          createdBy: purchaseOrders.createdBy,
          approvedBy: purchaseOrders.approvedBy,
          notes: purchaseOrders.notes,
          createdAt: purchaseOrders.createdAt,
          approvedAt: purchaseOrders.approvedAt,
        })
        .from(purchaseOrders)
        .innerJoin(suppliers, eq(purchaseOrders.supplierId, suppliers.id))
        .where(eq(purchaseOrders.id, id))
        .limit(1);

      if (!po) return reply.status(404).send({ error: "Purchase order not found." });
      if (isClerk && !["approved", "sent", "partially_received"].includes(po.status)) {
        return reply.status(403).send({
          error: "Stock clerks may only inspect open approved purchase orders at the receiving dock.",
        });
      }

      const [lines, grns, variances, apInvoices] = await Promise.all([
        db
          .select({
            id: purchaseOrderLines.id,
            productId: purchaseOrderLines.productId,
            sku: products.sku,
            productName: products.name,
            unitMode: products.unitMode,
            caseQty: purchaseOrderLines.caseQty,
            orderedCases: purchaseOrderLines.orderedCases,
            receivedCases: purchaseOrderLines.receivedCases,
            receivedUnits: purchaseOrderLines.receivedUnits,
            unitCostCents: purchaseOrderLines.unitCostCents,
            lineTotalCents: purchaseOrderLines.lineTotalCents,
          })
          .from(purchaseOrderLines)
          .innerJoin(products, eq(purchaseOrderLines.productId, products.id))
          .where(eq(purchaseOrderLines.poId, id))
          .orderBy(asc(products.sku)),
        db
          .select({
            id: goodsReceipts.id,
            invoiceNumber: goodsReceipts.invoiceNumber,
            deliveryNoteNumber: goodsReceipts.deliveryNoteNumber,
            receiptMode: goodsReceipts.receiptMode,
            receivedBy: goodsReceipts.receivedBy,
            totalInvoiceCents: goodsReceipts.totalInvoiceCents,
            receivedAt: goodsReceipts.receivedAt,
          })
          .from(goodsReceipts)
          .where(eq(goodsReceipts.poId, id))
          .orderBy(desc(goodsReceipts.receivedAt)),
        db
          .select({
            id: grnVariances.id,
            varianceType: grnVariances.varianceType,
            financialImpactCents: grnVariances.financialImpactCents,
            status: grnVariances.status,
          })
          .from(grnVariances)
          .where(eq(grnVariances.poId, id)),
        isClerk
          ? Promise.resolve([])
          : db
              .select({
                id: supplierInvoices.id,
                invoiceNumber: supplierInvoices.invoiceNumber,
                invoiceDate: supplierInvoices.invoiceDate,
                totalBilledCents: supplierInvoices.totalBilledCents,
                creditNoteCents: supplierInvoices.creditNoteCents,
                approvedPayableCents: supplierInvoices.approvedPayableCents,
                matchStatus: supplierInvoices.matchStatus,
                paymentStatus: supplierInvoices.paymentStatus,
                discrepancyCount: supplierInvoices.discrepancyCount,
                discrepancyExposureCents: supplierInvoices.discrepancyExposureCents,
                createdAt: supplierInvoices.createdAt,
              })
              .from(supplierInvoices)
              .where(eq(supplierInvoices.poId, id))
              .orderBy(desc(supplierInvoices.createdAt)),
      ]);

      const enrichedLines = lines.map((l) => {
        const orderedUnits = l.orderedCases * l.caseQty;
        const remainingUnits = Math.max(0, orderedUnits - l.receivedUnits);
        return {
          ...l,
          orderedUnits,
          remainingUnits,
          remainingCases: Math.max(0, l.orderedCases - l.receivedCases),
        };
      });

      if (isClerk) {
        const { estimatedCostCents: _ec, ...pubOrder } = po;
        return {
          order: pubOrder,
          lines: enrichedLines.map(({ unitCostCents: _uc, lineTotalCents: _lt, ...pubLine }) => pubLine),
          grns: grns.map(({ totalInvoiceCents: _ti, ...pubGrn }) => pubGrn),
          variances: variances.map(({ financialImpactCents: _fi, ...pubVar }) => pubVar),
        };
      }

      return {
        order: po,
        lines: enrichedLines,
        grns,
        variances,
        apInvoices,
      };
    }
  );

  app.post(
    "/api/purchasing/orders",
    { preHandler: [requireRole(["owner", "manager"])] },
    async (req, reply) => {
      const parsed = CreatePurchaseOrderSchema.safeParse(req.body);
      if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() });
      const data = parsed.data;

      const [sup] = await db
        .select({ id: suppliers.id })
        .from(suppliers)
        .where(eq(suppliers.id, data.supplierId))
        .limit(1);
      if (!sup) return reply.status(404).send({ error: "Supplier not found." });

      const uniquePids = Array.from(new Set(data.lines.map((l) => l.productId)));
      if (uniquePids.length !== data.lines.length) {
        return reply.status(400).send({
          error: "Purchase order lines must reference each productId at most once.",
        });
      }
      const foundProds = await db
        .select({ id: products.id, unitMode: products.unitMode })
        .from(products)
        .where(inArray(products.id, uniquePids));
      if (foundProds.length !== uniquePids.length) {
        return reply.status(400).send({ error: "One or more line productId values do not exist." });
      }
      const prodUnitModeMap = new Map(
        foundProds.map((p) => [p.id, (p.unitMode ?? "each") as UnitMode])
      );

      const actorName = req.authUser!.fullName;
      const poNumber = `PO-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${generateUuidV7()
        .slice(-6)
        .toUpperCase()}`;

      const totalCases = data.lines.reduce((s, l) => s + l.orderedCases, 0);
      const estimatedCostCents = data.lines.reduce(
        (s, l) =>
          s +
          computeInventoryValueCents(
            l.orderedCases * l.caseQty,
            l.unitCostCents,
            prodUnitModeMap.get(l.productId) ?? "each"
          ),
        0
      );

      const created = await db.transaction(async (tx) => {
        const [po] = await tx
          .insert(purchaseOrders)
          .values({
            poNumber,
            supplierId: data.supplierId,
            status: data.status,
            totalCases,
            estimatedCostCents,
            createdBy: actorName,
            approvedBy: data.status === "approved" ? actorName : null,
            approvedAt: data.status === "approved" ? new Date() : null,
            notes: data.notes ?? null,
          })
          .returning();

        await tx.insert(purchaseOrderLines).values(
          data.lines.map((l) => ({
            poId: po.id,
            productId: l.productId,
            caseQty: l.caseQty,
            orderedCases: l.orderedCases,
            unitCostCents: l.unitCostCents,
            lineTotalCents: computeInventoryValueCents(
              l.orderedCases * l.caseQty,
              l.unitCostCents,
              prodUnitModeMap.get(l.productId) ?? "each"
            ),
          }))
        );

        await tx.insert(auditLogs).values({
          actor: actorName,
          action: "po_create",
          entityType: "purchase_order",
          entityId: po.id,
          detailsJson: { poNumber, totalCases, estimatedCostCents },
        });

        return po;
      });

      return reply.status(201).send(created);
    }
  );

  const ALLOWED_PO_TRANSITIONS: Record<string, Set<string>> = {
    draft: new Set(["approved", "cancelled"]),
    approved: new Set(["sent", "partially_received", "received", "cancelled"]),
    sent: new Set(["partially_received", "received", "cancelled"]),
    partially_received: new Set(["received"]),
    received: new Set([]),
    cancelled: new Set([]),
  };

  app.patch(
    "/api/purchasing/orders/:id/status",
    { preHandler: [requireRole(["owner", "manager"])] },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      if (!UuidSchema.safeParse(id).success) {
        return reply.status(400).send({ error: "Invalid purchase order ID format." });
      }
      const parsed = UpdatePoStatusSchema.safeParse(req.body);
      if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() });

      const actorName = req.authUser!.fullName;
      const outcome = await db.transaction(async (tx) => {
        const [existing] = await tx
          .select()
          .from(purchaseOrders)
          .where(eq(purchaseOrders.id, id))
          .for("update");
        if (!existing) return { errorStatus: 404 as const, error: "Purchase order not found" };

        if (existing.status === parsed.data.status) {
          return { errorStatus: null, updated: existing };
        }

        const allowed = ALLOWED_PO_TRANSITIONS[existing.status] ?? new Set<string>();
        if (!allowed.has(parsed.data.status)) {
          return {
            errorStatus: 409 as const,
            error: `Invalid PO status transition from "${existing.status}" to "${parsed.data.status}".`,
          };
        }

        const updatePatch: Partial<typeof purchaseOrders.$inferInsert> = {
          status: parsed.data.status,
        };
        if (parsed.data.status === "approved") {
          updatePatch.approvedBy = actorName;
          updatePatch.approvedAt = new Date();
        }

        const [updated] = await tx
          .update(purchaseOrders)
          .set(updatePatch)
          .where(eq(purchaseOrders.id, id))
          .returning();

        await tx.insert(auditLogs).values({
          actor: actorName,
          action: "po_status_update",
          entityType: "purchase_order",
          entityId: id,
          detailsJson: {
            poNumber: updated.poNumber,
            previousStatus: existing.status,
            status: parsed.data.status,
          },
        });

        return { errorStatus: null, updated };
      });

      if (outcome.errorStatus) {
        return reply.status(outcome.errorStatus).send({ error: outcome.error });
      }
      return outcome.updated;
    }
  );

  // Goods Received Note (GRN) with Paid + Free Bonus Cases, Loose Units, Blind Dock Receipts, locked MWAC update, & Tax-Aware Net Margin Guard
  app.post(
    "/api/purchasing/grn",
    { preHandler: [requireRole(["owner", "manager", "stock_clerk"])] },
    async (req, reply) => {
      const parsed = CreateGrnSchema.safeParse(req.body);
      if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() });
      const data = parsed.data;
      const actorName = req.authUser!.fullName;
      const role = req.authUser!.role;

      if (role === "stock_clerk" && (!data.blindReceipt || !data.poId)) {
        return reply.status(403).send({
          error:
            "Stock clerks may only post blind dock receipts linked to an open purchase order (blindReceipt: true and poId required).",
        });
      }

      const isBlindDock = data.blindReceipt === true;
      const receiptMode = isBlindDock ? "blind_dock" : "invoiced";
      const effectiveInvoiceNumber =
        data.invoiceNumber?.trim() ||
        data.deliveryNoteNumber?.trim() ||
        `DOCK-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${generateUuidV7()
          .slice(-6)
          .toUpperCase()}`;

      // Verify supplier and referenced products before opening GRN transaction
      const [sup] = await db
        .select({ id: suppliers.id })
        .from(suppliers)
        .where(eq(suppliers.id, data.supplierId))
        .limit(1);
      if (!sup) return reply.status(404).send({ error: "Supplier not found." });

      const uniquePids = Array.from(new Set(data.lines.map((l) => l.productId))).sort();
      const foundProds = await db
        .select({ id: products.id })
        .from(products)
        .where(inArray(products.id, uniquePids));
      if (foundProds.length !== uniquePids.length) {
        return reply.status(400).send({ error: "One or more GRN line productId values do not exist." });
      }

      const totalInvoiceCents = isBlindDock
        ? 0
        : data.lines.reduce((s, l) => s + l.invoiceLineTotalCents, 0);
      const createdAlerts: { productId: string; resultingMarginBp: number }[] = [];

      let grnOutcome:
        | { errorStatus: 400 | 404 | 409; error: string }
        | {
            errorStatus: null;
            grnId: string;
            destinationLocationId: string;
            destinationLocationCode: string | null;
            variancesCreated: number;
            apInvoicesReconciled: {
              reconciledCount: number;
              clearedCount: number;
              updatedInvoiceIds: string[];
            };
            receivedUnitsByProduct: Map<string, number>;
            lowStockEval: LowStockEvaluationResult;
          };

      try {
        grnOutcome = await db.transaction(async (tx) => {
          const poUnitCostByProduct = new Map<string, number>();

          let destinationLocationId: string;
          let destinationLocationCode: string | null = null;
          if (data.destinationLocationId) {
            const [destLoc] = await tx
              .select({
                id: inventoryLocations.id,
                code: inventoryLocations.code,
                active: inventoryLocations.active,
              })
              .from(inventoryLocations)
              .where(eq(inventoryLocations.id, data.destinationLocationId))
              .limit(1);
            if (!destLoc) {
              return { errorStatus: 404 as const, error: "Destination receiving location not found." };
            }
            if (!destLoc.active) {
              return {
                errorStatus: 409 as const,
                error: "Destination receiving location is inactive.",
              };
            }
            destinationLocationId = destLoc.id;
            destinationLocationCode = destLoc.code;
          } else {
            destinationLocationId = await getDefaultReceivingLocationIdTx(tx);
            const [destLoc] = await tx
              .select({ code: inventoryLocations.code })
              .from(inventoryLocations)
              .where(eq(inventoryLocations.id, destinationLocationId))
              .limit(1);
            destinationLocationCode = destLoc?.code ?? null;
          }

          // Lock referenced PO row inside transaction so concurrent cancel/receive cannot race (H-09)
          if (data.poId) {
            const [lockedPo] = await tx
              .select({
                id: purchaseOrders.id,
                supplierId: purchaseOrders.supplierId,
                status: purchaseOrders.status,
              })
              .from(purchaseOrders)
              .where(eq(purchaseOrders.id, data.poId))
              .for("update");
            if (!lockedPo) {
              return { errorStatus: 404 as const, error: "Referenced purchase order not found." };
            }
            if (lockedPo.status === "cancelled") {
              return {
                errorStatus: 409 as const,
                error: "Cannot receive goods against a cancelled purchase order.",
              };
            }
            if (lockedPo.status === "received") {
              return {
                errorStatus: 409 as const,
                error: "Purchase order has already been fully received.",
              };
            }
            if (lockedPo.status === "draft") {
              return {
                errorStatus: 409 as const,
                error: "Purchase order must be approved before receiving goods.",
              };
            }
            if (lockedPo.supplierId !== data.supplierId) {
              return {
                errorStatus: 409 as const,
                error: "GRN supplierId does not match the referenced purchase order supplier.",
              };
            }
            // Enforce caseQty parity between GRN lines and referenced PO lines (BD-10)
            const refPoLines = await tx
              .select({
                productId: purchaseOrderLines.productId,
                caseQty: purchaseOrderLines.caseQty,
                unitCostCents: purchaseOrderLines.unitCostCents,
              })
              .from(purchaseOrderLines)
              .where(eq(purchaseOrderLines.poId, data.poId));
            const poCaseQtyByProduct = new Map(refPoLines.map((pl) => [pl.productId, pl.caseQty]));
            for (const pl of refPoLines) {
              poUnitCostByProduct.set(pl.productId, pl.unitCostCents);
            }
            for (const line of data.lines) {
              const expectedCaseQty = poCaseQtyByProduct.get(line.productId);
              if (expectedCaseQty !== undefined && line.caseQty !== expectedCaseQty) {
                return {
                  errorStatus: 400 as const,
                  error: `GRN caseQty (${line.caseQty}) does not match referenced PO caseQty (${expectedCaseQty}) for product ${line.productId}.`,
                };
              }
            }
          }

          const [grn] = await tx
            .insert(goodsReceipts)
            .values({
              supplierId: data.supplierId,
              poId: data.poId ?? null,
              receiptMode,
              deliveryNoteNumber: data.deliveryNoteNumber?.trim() || null,
              invoiceNumber: effectiveInvoiceNumber,
              receivedBy: actorName,
              totalInvoiceCents,
              notes: data.notes ?? null,
            })
            .returning();

          // Batch-lock all involved products in deterministic UUID order (eliminates N+1 queries - H-06)
          const lockedProds = await tx
            .select({
              id: products.id,
              unitMode: products.unitMode,
              avgCostCents: products.avgCostCents,
              minMarginBp: products.minMarginBp,
              taxRateId: products.taxRateId,
            })
            .from(products)
            .where(inArray(products.id, uniquePids))
            .orderBy(asc(products.id))
            .for("update");

          const taxIds = Array.from(new Set(lockedProds.map((p) => p.taxRateId)));
          const taxRows =
            taxIds.length > 0
              ? await tx
                  .select({
                    id: taxRates.id,
                    taxRateBp: taxRates.rateBp,
                    taxInclusive: taxRates.isInclusive,
                  })
                  .from(taxRates)
                  .where(inArray(taxRates.id, taxIds))
              : [];
          const liveStockMap = await getLiveStockForProductsTx(tx, uniquePids);
          const primaryBcRows = await tx
            .select()
            .from(productBarcodes)
            .where(
              and(inArray(productBarcodes.productId, uniquePids), eq(productBarcodes.isPrimary, true))
            );

          const prodStateMap = new Map(
            lockedProds.map((p) => [
              p.id,
              {
                ...p,
                currentAvgCostCents: p.avgCostCents,
                currentStock: liveStockMap.get(p.id) ?? 0,
              },
            ])
          );
          const taxMap = new Map(taxRows.map((t) => [t.id, t]));
          const primaryBcMap = new Map(primaryBcRows.map((b) => [b.productId, b]));

          const orderedLines = [...data.lines].sort((a, b) =>
            a.productId.localeCompare(b.productId)
          );
          const receivedSummaryByProduct = new Map<
            string,
            {
              paidCases: number;
              bonusCases: number;
              looseUnits: number;
              paidUnits: number;
              totalUnits: number;
              invoiceCents: number;
            }
          >();

          const grnLineInserts: (typeof grnLines.$inferInsert)[] = [];
          const movementInserts: (typeof stockMovements.$inferInsert)[] = [];
          const alertInserts: (typeof marginAlerts.$inferInsert)[] = [];
          const touchedProdIds = new Set<string>();

          for (const line of orderedLines) {
            const looseUnits = line.looseUnits ?? 0;
            const paidUnits = line.paidCases * line.caseQty + looseUnits;
            const freeUnits = line.freeBonusCases * line.caseQty;
            const totalUnits = paidUnits + freeUnits;
            if (totalUnits <= 0) continue;

            const prodState = prodStateMap.get(line.productId);
            if (!prodState) continue;

            const lineInvoiceCents = isBlindDock ? 0 : line.invoiceLineTotalCents;

            const prevSum = receivedSummaryByProduct.get(line.productId) ?? {
              paidCases: 0,
              bonusCases: 0,
              looseUnits: 0,
              paidUnits: 0,
              totalUnits: 0,
              invoiceCents: 0,
            };
            receivedSummaryByProduct.set(line.productId, {
              paidCases: prevSum.paidCases + line.paidCases,
              bonusCases: prevSum.bonusCases + line.freeBonusCases,
              looseUnits: prevSum.looseUnits + looseUnits,
              paidUnits: prevSum.paidUnits + paidUnits,
              totalUnits: prevSum.totalUnits + totalUnits,
              invoiceCents: prevSum.invoiceCents + lineInvoiceCents,
            });

            let effectiveUnitCost: number;
            if (isBlindDock) {
              const refUnitCost =
                poUnitCostByProduct.get(line.productId) ?? prodState.currentAvgCostCents;
              if (freeUnits === 0) {
                effectiveUnitCost = refUnitCost;
              } else {
                const refPaidTotal = computeInventoryValueCents(
                  paidUnits,
                  refUnitCost,
                  prodState.unitMode as UnitMode
                );
                effectiveUnitCost = computeEffectiveUnitCostCents(
                  refPaidTotal,
                  paidUnits,
                  freeUnits,
                  prodState.unitMode as UnitMode
                );
              }
            } else {
              effectiveUnitCost = computeEffectiveUnitCostCents(
                line.invoiceLineTotalCents,
                paidUnits,
                freeUnits,
                prodState.unitMode as UnitMode
              );
            }

            const prevAvgCost = prodState.currentAvgCostCents;
            const newAvgCost = computeMovingWeightedAvgCostCents(
              prodState.currentStock,
              prevAvgCost,
              totalUnits,
              effectiveUnitCost
            );

            // Advance in-memory state so multiple lines for the same SKU accumulate MWAC accurately
            prodState.currentStock += totalUnits;
            prodState.currentAvgCostCents = newAvgCost;
            touchedProdIds.add(prodState.id);

            grnLineInserts.push({
              grnId: grn.id,
              productId: prodState.id,
              caseQty: line.caseQty,
              paidCases: line.paidCases,
              freeBonusCases: line.freeBonusCases,
              looseUnits,
              baseUnitsReceived: totalUnits,
              invoiceLineTotalCents: lineInvoiceCents,
              effectiveUnitCostCents: effectiveUnitCost,
              bestBeforeDate: line.bestBeforeDate ?? null,
            });

            let batchId: string | null = null;
            if (line.bestBeforeDate) {
              const [batch] = await tx
                .insert(inventoryBatches)
                .values({
                  productId: prodState.id,
                  locationId: destinationLocationId,
                  lotCode: line.lotCode ?? `GRN-${effectiveInvoiceNumber}`,
                  bestBeforeDate: line.bestBeforeDate,
                  unitCostCents: effectiveUnitCost,
                  qtyReceived: totalUnits,
                  qtyRemaining: totalUnits,
                  status: "active",
                })
                .returning();
              batchId = batch.id;
            }

            if (paidUnits > 0) {
              movementInserts.push({
                id: generateUuidV7(),
                productId: prodState.id,
                batchId,
                locationId: destinationLocationId,
                qtyDelta: paidUnits,
                unitCostCents: effectiveUnitCost,
                reason: "grn",
                refId: grn.id,
                folded: false,
              });
            }
            if (freeUnits > 0) {
              movementInserts.push({
                id: generateUuidV7(),
                productId: prodState.id,
                batchId,
                locationId: destinationLocationId,
                qtyDelta: freeUnits,
                unitCostCents: effectiveUnitCost,
                reason: "bonus_grn",
                refId: grn.id,
                folded: false,
              });
            }

            const primaryBc = primaryBcMap.get(prodState.id);
            if (primaryBc) {
              const tax = taxMap.get(prodState.taxRateId);
              const taxRateBp = tax?.taxRateBp ?? 0;
              const taxInclusive = tax?.taxInclusive ?? true;
              const resultingMargin = computeNetMarginBp(
                primaryBc.sellPriceCents,
                effectiveUnitCost * primaryBc.packQty,
                taxRateBp,
                taxInclusive
              );
              if (resultingMargin < prodState.minMarginBp) {
                const suggested = computeSuggestedSellPriceCents(
                  effectiveUnitCost * primaryBc.packQty,
                  prodState.minMarginBp,
                  taxRateBp,
                  taxInclusive,
                  5
                );
                alertInserts.push({
                  productId: prodState.id,
                  grnId: grn.id,
                  previousCostCents: prevAvgCost,
                  newCostCents: effectiveUnitCost,
                  currentSellPriceCents: primaryBc.sellPriceCents,
                  resultingMarginBp: resultingMargin,
                  minMarginBp: prodState.minMarginBp,
                  suggestedSellPriceCents: suggested,
                  resolved: false,
                });
                createdAlerts.push({ productId: prodState.id, resultingMarginBp: resultingMargin });
              }
            }
          }

          if (grnLineInserts.length > 0) {
            await tx.insert(grnLines).values(grnLineInserts);
          }
          if (movementInserts.length > 0) {
            await tx.insert(stockMovements).values(movementInserts);
          }
          if (alertInserts.length > 0) {
            await tx.insert(marginAlerts).values(alertInserts);
          }
          const now = new Date();
          for (const pid of touchedProdIds) {
            const st = prodStateMap.get(pid)!;
            await tx
              .update(products)
              .set({ avgCostCents: st.currentAvgCostCents, updatedAt: now })
              .where(eq(products.id, pid));
          }
          for (const pid of Array.from(receivedSummaryByProduct.keys()).sort()) {
            const sum = receivedSummaryByProduct.get(pid)!;
            if (sum.totalUnits > 0) {
              await adjustLocationStockTx(tx, {
                locationId: destinationLocationId,
                productId: pid,
                qtyDelta: sum.totalUnits,
              });
            }
          }

          let variancesCreated = 0;
          let apInvoicesReconciled = {
            reconciledCount: 0,
            clearedCount: 0,
            updatedInvoiceIds: [] as string[],
          };

          if (data.poId) {
            const poLines = await tx
              .select()
              .from(purchaseOrderLines)
              .where(eq(purchaseOrderLines.poId, data.poId))
              .for("update");

            const openShortVars = await tx
              .select()
              .from(grnVariances)
              .where(
                and(
                  eq(grnVariances.poId, data.poId),
                  eq(grnVariances.varianceType, "short_delivery"),
                  eq(grnVariances.status, "open")
                )
              )
              .for("update");
            const openShortByProduct = new Map(openShortVars.map((v) => [v.productId, v]));

            let allReceived = poLines.length > 0;
            for (const pl of poLines) {
              const summary = receivedSummaryByProduct.get(pl.productId);
              const addedUnits = summary?.paidUnits ?? 0;
              const nextReceivedUnits = pl.receivedUnits + addedUnits;
              const nextReceivedCases = Math.floor(nextReceivedUnits / pl.caseQty);
              const priorOpenShort = openShortByProduct.get(pl.productId);
              const orderedUnits = pl.orderedCases * pl.caseQty;
              const receivedUnitsTotal = nextReceivedUnits;

              if (addedUnits > 0) {
                await tx
                  .update(purchaseOrderLines)
                  .set({
                    receivedCases: nextReceivedCases,
                    receivedUnits: nextReceivedUnits,
                  })
                  .where(eq(purchaseOrderLines.id, pl.id));

                const prodUnitMode = (prodStateMap.get(pl.productId)?.unitMode ?? "each") as UnitMode;
                const invUnitCost = isBlindDock
                  ? pl.unitCostCents
                  : summary && summary.paidUnits > 0
                    ? computeEffectiveUnitCostCents(
                        summary.invoiceCents,
                        summary.paidUnits,
                        0,
                        prodUnitMode
                      )
                    : pl.unitCostCents;

                if (nextReceivedUnits < orderedUnits) {
                  const unitDiff = orderedUnits - receivedUnitsTotal;
                  if (priorOpenShort) {
                    // Reconcile existing open short-delivery variance cumulatively across partial drops
                    await tx
                      .update(grnVariances)
                      .set({
                        receivedQtyUnits: receivedUnitsTotal,
                        financialImpactCents: computeInventoryValueCents(
                          unitDiff,
                          pl.unitCostCents,
                          prodUnitMode
                        ),
                      })
                      .where(eq(grnVariances.id, priorOpenShort.id));
                  } else if (!data.partialDelivery) {
                    await tx.insert(grnVariances).values({
                      grnId: grn.id,
                      poId: data.poId,
                      supplierId: data.supplierId,
                      productId: pl.productId,
                      varianceType: "short_delivery",
                      orderedQtyUnits: orderedUnits,
                      receivedQtyUnits: receivedUnitsTotal,
                      poUnitCostCents: pl.unitCostCents,
                      invoiceUnitCostCents: invUnitCost,
                      financialImpactCents: computeInventoryValueCents(
                        unitDiff,
                        pl.unitCostCents,
                        prodUnitMode
                      ),
                      status: "open",
                    });
                    variancesCreated++;
                  }
                } else {
                  // Cumulative delivery met or exceeded PO quantity -> close prior open short variance
                  if (priorOpenShort) {
                    await tx
                      .update(grnVariances)
                      .set({
                        receivedQtyUnits: receivedUnitsTotal,
                        financialImpactCents: 0,
                        status: "resolved_credit_note",
                        resolutionNote: `Fulfilled cumulatively by GRN ${effectiveInvoiceNumber}`,
                        resolvedAt: now,
                      })
                      .where(eq(grnVariances.id, priorOpenShort.id));
                  }
                  if (nextReceivedUnits > orderedUnits) {
                    const overUnits = receivedUnitsTotal - orderedUnits;
                    await tx.insert(grnVariances).values({
                      grnId: grn.id,
                      poId: data.poId,
                      supplierId: data.supplierId,
                      productId: pl.productId,
                      varianceType: "over_delivery",
                      orderedQtyUnits: orderedUnits,
                      receivedQtyUnits: receivedUnitsTotal,
                      poUnitCostCents: pl.unitCostCents,
                      invoiceUnitCostCents: invUnitCost,
                      financialImpactCents: computeInventoryValueCents(
                        overUnits,
                        invUnitCost,
                        prodUnitMode
                      ),
                      status: "open",
                    });
                    variancesCreated++;
                  }
                }

                if (!isBlindDock) {
                  const costDiff = invUnitCost - pl.unitCostCents;
                  if (
                    pl.unitCostCents > 0 &&
                    Math.abs(costDiff) > Math.max(2, Math.round(pl.unitCostCents * 0.01))
                  ) {
                    const impactedUnits = summary?.paidUnits ?? addedUnits;
                    await tx.insert(grnVariances).values({
                      grnId: grn.id,
                      poId: data.poId,
                      supplierId: data.supplierId,
                      productId: pl.productId,
                      varianceType: costDiff > 0 ? "cost_overcharge" : "cost_savings",
                      orderedQtyUnits: orderedUnits,
                      receivedQtyUnits: impactedUnits,
                      poUnitCostCents: pl.unitCostCents,
                      invoiceUnitCostCents: invUnitCost,
                      financialImpactCents: computeInventoryValueCents(
                        impactedUnits,
                        Math.abs(costDiff),
                        prodUnitMode
                      ),
                      status: "open",
                    });
                    variancesCreated++;
                  }
                }
              } else if (!data.partialDelivery && pl.receivedUnits < orderedUnits && !priorOpenShort) {
                const unitDiff = orderedUnits - receivedUnitsTotal;
                const [unrecProdMeta] = prodStateMap.has(pl.productId)
                  ? [{ unitMode: prodStateMap.get(pl.productId)!.unitMode }]
                  : await tx
                      .select({ unitMode: products.unitMode })
                      .from(products)
                      .where(eq(products.id, pl.productId))
                      .limit(1);
                const unrecUnitMode = (unrecProdMeta?.unitMode ?? "each") as UnitMode;
                await tx.insert(grnVariances).values({
                  grnId: grn.id,
                  poId: data.poId,
                  supplierId: data.supplierId,
                  productId: pl.productId,
                  varianceType: "short_delivery",
                  orderedQtyUnits: orderedUnits,
                  receivedQtyUnits: receivedUnitsTotal,
                  poUnitCostCents: pl.unitCostCents,
                  invoiceUnitCostCents: pl.unitCostCents,
                  financialImpactCents: computeInventoryValueCents(
                    unitDiff,
                    pl.unitCostCents,
                    unrecUnitMode
                  ),
                  status: "open",
                });
                variancesCreated++;
              }
              if (nextReceivedUnits < orderedUnits) {
                allReceived = false;
              }
            }

            await tx
              .update(purchaseOrders)
              .set({ status: allReceived ? "received" : "partially_received" })
              .where(eq(purchaseOrders.id, data.poId));

            apInvoicesReconciled = await reconcileBlockedApInvoicesForPoTx(
              tx,
              data.poId,
              actorName,
              req.authUser!.id
            );
          }

          const lowStockEval = await evaluateLowStockAlertsForProductsTx(
            tx,
            Array.from(touchedProdIds).sort(),
            "manual_scan",
            effectiveInvoiceNumber
          );
          const receivedUnitsByProduct = new Map<string, number>();
          for (const [pid, sum] of receivedSummaryByProduct.entries()) {
            receivedUnitsByProduct.set(pid, sum.totalUnits);
          }

          await tx.insert(auditLogs).values({
            actor: actorName,
            actorUserId: req.authUser!.id,
            action: "grn_post",
            entityType: "goods_receipt",
            entityId: grn.id,
            detailsJson: {
              invoiceNumber: effectiveInvoiceNumber,
              receiptMode,
              destinationLocationId,
              deliveryNoteNumber: data.deliveryNoteNumber?.trim() || null,
              totalInvoiceCents,
              marginAlertsTriggered: createdAlerts.length,
              variancesCreated,
              apInvoicesReconciled,
              lowStockAlertsResolved: lowStockEval.resolvedCount,
            },
          });

          return {
            errorStatus: null,
            grnId: grn.id,
            destinationLocationId,
            destinationLocationCode,
            variancesCreated,
            apInvoicesReconciled,
            receivedUnitsByProduct,
            lowStockEval,
          };
        });
      } catch (err) {
        if (getPgErrorCode(err) === "23505") {
          return reply.status(409).send({
            error: `Invoice "${effectiveInvoiceNumber}" has already been received for this supplier.`,
          });
        }
        throw err;
      }

      if (grnOutcome.errorStatus) {
        return reply.status(grnOutcome.errorStatus).send({ error: grnOutcome.error });
      }

      invalidatePosBootstrapCache();

      const grnNowIso = new Date().toISOString();
      for (const snap of grnOutcome.lowStockEval.stockSnapshots) {
        emitStockUpdated({
          productId: snap.productId,
          sku: snap.sku,
          productName: snap.productName,
          unitMode: snap.unitMode,
          qtyDelta: grnOutcome.receivedUnitsByProduct.get(snap.productId) ?? 0,
          newStockUnits: snap.currentStockUnits,
          reorderPointUnits: snap.reorderPointUnits,
          locationId: grnOutcome.destinationLocationId,
          locationCode: grnOutcome.destinationLocationCode,
          triggerSource: "manual_scan",
          triggerRef: effectiveInvoiceNumber,
          timestamp: grnNowIso,
        });
      }
      publishLowStockEvalEvents(grnOutcome.lowStockEval);

      if (role === "stock_clerk") {
        return reply.status(201).send({
          grnId: grnOutcome.grnId,
          destinationLocationId: grnOutcome.destinationLocationId,
          receiptMode,
          invoiceNumber: effectiveInvoiceNumber,
          variancesCreated: grnOutcome.variancesCreated,
          apInvoicesReconciled: grnOutcome.apInvoicesReconciled,
          lowStockAlertsResolved: grnOutcome.lowStockEval.resolvedCount,
        });
      }

      return reply.status(201).send({
        grnId: grnOutcome.grnId,
        destinationLocationId: grnOutcome.destinationLocationId,
        receiptMode,
        invoiceNumber: effectiveInvoiceNumber,
        totalInvoiceCents,
        marginAlertsTriggered: createdAlerts.length,
        createdAlerts,
        variancesCreated: grnOutcome.variancesCreated,
        apInvoicesReconciled: grnOutcome.apInvoicesReconciled,
        lowStockAlertsResolved: grnOutcome.lowStockEval.resolvedCount,
      });
    }
  );

  app.get(
    "/api/purchasing/grns",
    { preHandler: [requireRole(["owner", "manager"])] },
    async () => {
      const rows = await db
        .select({
          id: goodsReceipts.id,
          invoiceNumber: goodsReceipts.invoiceNumber,
          deliveryNoteNumber: goodsReceipts.deliveryNoteNumber,
          receiptMode: goodsReceipts.receiptMode,
          supplierName: suppliers.name,
          receivedBy: goodsReceipts.receivedBy,
          totalInvoiceCents: goodsReceipts.totalInvoiceCents,
          notes: goodsReceipts.notes,
          receivedAt: goodsReceipts.receivedAt,
        })
        .from(goodsReceipts)
        .innerJoin(suppliers, eq(goodsReceipts.supplierId, suppliers.id))
        .orderBy(desc(goodsReceipts.receivedAt))
        .limit(20);
      return { grns: rows };
    }
  );

  // Blind ABC Cycle Count Adjustment (atomic row-locked variance calculation)
  app.post(
    "/api/inventory/cycle-count",
    { preHandler: [requireRole(["owner", "manager", "stock_clerk"])] },
    async (req, reply) => {
      const schema = z.object({
        productId: z.string().uuid(),
        countedBaseUnits: z.number().int().min(0),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() });

      const actorName = req.authUser!.fullName;
      const result = await db.transaction(async (tx) => {
        const [lockedProd] = await tx
          .select({
            id: products.id,
            sku: products.sku,
            unitMode: products.unitMode,
            avgCostCents: products.avgCostCents,
          })
          .from(products)
          .where(eq(products.id, parsed.data.productId))
          .for("update");
        if (!lockedProd) return null;

        const liveMap = await getLiveStockForProductsTx(tx, [lockedProd.id]);
        const expectedUnits = liveMap.get(lockedProd.id) ?? 0;
        const varianceUnits = parsed.data.countedBaseUnits - expectedUnits;
        const salesFloorId = await getDefaultSellingLocationIdTx(tx);

        if (varianceUnits > 0) {
          await tx.insert(stockMovements).values({
            id: generateUuidV7(),
            productId: lockedProd.id,
            locationId: salesFloorId,
            qtyDelta: varianceUnits,
            unitCostCents: lockedProd.avgCostCents,
            reason: "count_adj",
            folded: false,
          });
        } else if (varianceUnits < 0) {
          const fefoRes = await depleteFefoBatchesTx(tx, lockedProd.id, Math.abs(varianceUnits));
          const adjMovements: (typeof stockMovements.$inferInsert)[] = fefoRes.allocations.map((a) => ({
            id: generateUuidV7(),
            productId: lockedProd.id,
            batchId: a.batchId,
            locationId: salesFloorId,
            qtyDelta: -a.qty,
            unitCostCents: lockedProd.avgCostCents,
            reason: "count_adj",
            folded: false,
          }));
          if (fefoRes.unbatchedRemainder > 0) {
            adjMovements.push({
              id: generateUuidV7(),
              productId: lockedProd.id,
              batchId: null,
              locationId: salesFloorId,
              qtyDelta: -fefoRes.unbatchedRemainder,
              unitCostCents: lockedProd.avgCostCents,
              reason: "count_adj",
              folded: false,
            });
          }
          if (adjMovements.length > 0) {
            await tx.insert(stockMovements).values(adjMovements);
          }
        }

        if (varianceUnits !== 0) {
          await adjustLocationStockTx(tx, {
            locationId: salesFloorId,
            productId: lockedProd.id,
            qtyDelta: varianceUnits,
            clampAtZero: true,
          });
        }

        await tx.insert(auditLogs).values({
          actor: actorName,
          action: "cycle_count",
          entityType: "product",
          entityId: lockedProd.id,
          detailsJson: {
            expectedUnits,
            countedUnits: parsed.data.countedBaseUnits,
            varianceUnits,
          },
        });

        const triggerRef = `CYCLE-COUNT:${lockedProd.sku}`;
        const lowStockEval = await evaluateLowStockAlertsForProductsTx(
          tx,
          [lockedProd.id],
          "cycle_count",
          triggerRef
        );

        return {
          payload: {
            productId: lockedProd.id,
            expectedUnits,
            countedUnits: parsed.data.countedBaseUnits,
            varianceUnits,
            varianceCostCents: computeInventoryValueCents(
              varianceUnits,
              lockedProd.avgCostCents,
              lockedProd.unitMode as UnitMode
            ),
          },
          salesFloorId,
          triggerRef,
          lowStockEval,
        };
      });

      if (!result) return reply.status(404).send({ error: "Product not found" });

      const nowIso = new Date().toISOString();
      if (result.payload.varianceUnits !== 0) {
        for (const snap of result.lowStockEval.stockSnapshots) {
          emitStockUpdated({
            productId: snap.productId,
            sku: snap.sku,
            productName: snap.productName,
            unitMode: snap.unitMode,
            qtyDelta: result.payload.varianceUnits,
            newStockUnits: snap.currentStockUnits,
            reorderPointUnits: snap.reorderPointUnits,
            locationId: result.salesFloorId,
            locationCode: "SALES_FLOOR",
            triggerSource: "cycle_count",
            triggerRef: result.triggerRef,
            timestamp: nowIso,
          });
        }
      }
      publishLowStockEvalEvents(result.lowStockEval);

      const canSeeFinancials = ["owner", "manager", "accountant"].includes(req.authUser!.role);
      if (!canSeeFinancials) {
        const { varianceCostCents: _vc, ...pub } = result.payload;
        return pub;
      }
      return result.payload;
    }
  );

  // Milestone 1: Supplier OTIF Scorecards (90-day performance + open variance exposure)
  app.get(
    "/api/purchasing/supplier-scorecards",
    { preHandler: [requireRole(["owner", "manager", "accountant"])] },
    async () => {
      const rows = await db
        .select({
          supplierId: suppliers.id,
          supplierName: suppliers.name,
          leadTimeDays: suppliers.defaultLeadTimeDays,
          paymentTermsDays: suppliers.paymentTermsDays,
          contactEmail: suppliers.contactEmail,
          poCount90d: analyticsSupplierScorecards.poCount90d,
          grnCount90d: analyticsSupplierScorecards.grnCount90d,
          onTimeRatePct: analyticsSupplierScorecards.onTimeRatePct,
          inFullRatePct: analyticsSupplierScorecards.inFullRatePct,
          otifRatePct: analyticsSupplierScorecards.otifRatePct,
          costVarianceRatePct: analyticsSupplierScorecards.costVarianceRatePct,
          avgLeadTimeDays: analyticsSupplierScorecards.avgLeadTimeDays,
          leadTimeStdDays: analyticsSupplierScorecards.leadTimeStdDays,
          totalVarianceCents: analyticsSupplierScorecards.totalVarianceCents,
          grade: analyticsSupplierScorecards.grade,
          computedAt: analyticsSupplierScorecards.computedAt,
        })
        .from(analyticsSupplierScorecards)
        .innerJoin(suppliers, eq(analyticsSupplierScorecards.supplierId, suppliers.id))
        .orderBy(asc(analyticsSupplierScorecards.otifRatePct));

      const openVarRows = await db
        .select({
          supplierId: grnVariances.supplierId,
          openCount: sql<number>`count(*)::int`,
          openImpactCents: sql<number>`coalesce(sum(${grnVariances.financialImpactCents}), 0)::bigint`,
        })
        .from(grnVariances)
        .where(inArray(grnVariances.status, ["open", "disputed"]))
        .groupBy(grnVariances.supplierId);

      const openVarMap = new Map(
        openVarRows.map((r) => [
          r.supplierId,
          { openCount: Number(r.openCount), openImpactCents: Number(r.openImpactCents) },
        ])
      );

      const scorecards = rows.map((r) => {
        const exposure = openVarMap.get(r.supplierId) ?? { openCount: 0, openImpactCents: 0 };
        return {
          ...r,
          paymentTerms: `Net ${r.paymentTermsDays}d`,
          contactEmail: r.contactEmail ?? "—",
          openVarianceCount: exposure.openCount,
          openVarianceImpactCents: exposure.openImpactCents,
        };
      });

      const avgOtifPct =
        scorecards.length > 0
          ? Number(
              (
                scorecards.reduce((s, r) => s + r.otifRatePct, 0) / scorecards.length
              ).toFixed(1)
            )
          : 0;

      return {
        summary: {
          supplierCount: scorecards.length,
          avgOtifPct,
          atRiskSuppliers: scorecards.filter((s) => s.grade === "C" || s.grade === "D").length,
          totalOpenVarianceImpactCents: scorecards.reduce(
            (s, r) => s + r.openVarianceImpactCents,
            0
          ),
        },
        scorecards,
      };
    }
  );

  // Milestone 1: 3-Way PO vs GRN vs Invoice Dock Variances
  app.get(
    "/api/purchasing/variances",
    { preHandler: [requireRole(["owner", "manager", "accountant"])] },
    async (req, reply) => {
      const q = req.query as { status?: string; supplierId?: string };
      const conditions = [];
      if (q.status && q.status !== "all") {
        const validStatuses = ["open", "disputed", "resolved_credit_note", "written_off"];
        if (!validStatuses.includes(q.status)) {
          return reply.status(400).send({ error: "Invalid variance status filter." });
        }
        conditions.push(eq(grnVariances.status, q.status));
      }
      if (q.supplierId) {
        if (!UuidSchema.safeParse(q.supplierId).success) {
          return reply.status(400).send({ error: "Invalid supplierId filter." });
        }
        conditions.push(eq(grnVariances.supplierId, q.supplierId));
      }

      const rows = await db
        .select({
          id: grnVariances.id,
          grnId: grnVariances.grnId,
          poId: grnVariances.poId,
          supplierId: grnVariances.supplierId,
          supplierName: suppliers.name,
          productId: grnVariances.productId,
          sku: products.sku,
          productName: products.name,
          invoiceNumber: goodsReceipts.invoiceNumber,
          poNumber: purchaseOrders.poNumber,
          varianceType: grnVariances.varianceType,
          orderedQtyUnits: grnVariances.orderedQtyUnits,
          receivedQtyUnits: grnVariances.receivedQtyUnits,
          poUnitCostCents: grnVariances.poUnitCostCents,
          invoiceUnitCostCents: grnVariances.invoiceUnitCostCents,
          financialImpactCents: grnVariances.financialImpactCents,
          status: grnVariances.status,
          resolutionNote: grnVariances.resolutionNote,
          createdAt: grnVariances.createdAt,
          resolvedAt: grnVariances.resolvedAt,
        })
        .from(grnVariances)
        .innerJoin(suppliers, eq(grnVariances.supplierId, suppliers.id))
        .innerJoin(products, eq(grnVariances.productId, products.id))
        .innerJoin(goodsReceipts, eq(grnVariances.grnId, goodsReceipts.id))
        .leftJoin(purchaseOrders, eq(grnVariances.poId, purchaseOrders.id))
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(desc(grnVariances.createdAt))
        .limit(120);

      const summaryRows = await db
        .select({
          status: grnVariances.status,
          cnt: sql<number>`count(*)::int`,
          impactCents: sql<number>`coalesce(sum(${grnVariances.financialImpactCents}), 0)::bigint`,
        })
        .from(grnVariances)
        .groupBy(grnVariances.status);

      const summary = {
        openCount: 0,
        disputedCount: 0,
        resolvedCount: 0,
        openImpactCents: 0,
      };
      for (const s of summaryRows) {
        const cnt = Number(s.cnt);
        const imp = Number(s.impactCents);
        if (s.status === "open") {
          summary.openCount += cnt;
          summary.openImpactCents += imp;
        } else if (s.status === "disputed") {
          summary.disputedCount += cnt;
          summary.openImpactCents += imp;
        } else {
          summary.resolvedCount += cnt;
        }
      }

      return { summary, variances: rows };
    }
  );

  // Resolve, Dispute, or Write Off a 3-Way GRN Dock Variance
  app.patch(
    "/api/purchasing/variances/:id",
    { preHandler: [requireRole(["owner", "manager"])] },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      if (!UuidSchema.safeParse(id).success) {
        return reply.status(400).send({ error: "Invalid variance ID format." });
      }
      const parsed = UpdateVarianceStatusSchema.safeParse(req.body);
      if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() });

      const actorName = req.authUser!.fullName;
      const isResolved =
        parsed.data.status === "resolved_credit_note" || parsed.data.status === "written_off";

      const [updated] = await db.transaction(async (tx) => {
        const [row] = await tx
          .update(grnVariances)
          .set({
            status: parsed.data.status,
            resolutionNote: parsed.data.resolutionNote ?? null,
            resolvedAt: isResolved ? new Date() : null,
          })
          .where(eq(grnVariances.id, id))
          .returning();

        if (!row) return [];

        await tx.insert(auditLogs).values({
          actor: actorName,
          action: "grn_variance_update",
          entityType: "grn_variance",
          entityId: row.id,
          detailsJson: {
            status: parsed.data.status,
            resolutionNote: parsed.data.resolutionNote ?? null,
            financialImpactCents: row.financialImpactCents,
          },
        });

        return [row];
      });

      if (!updated) return reply.status(404).send({ error: "GRN variance not found." });
      return { variance: updated };
    }
  );
}
