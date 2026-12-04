import {
  BulkCreatePoFromAlertsSchema,
  computeInventoryValueCents,
  generateUuidV7,
  unitCostDivisor,
  UpdateLowStockAlertSchema,
  UpdateReorderThresholdSchema,
  type LiveLowStockResolvedEventDto,
  type LowStockAlertDto,
  type LowStockAlertStatus,
  type LowStockSeverity,
  type LowStockTriggerSource,
  type UnitMode,
} from "@supermarket/shared";
import { and, asc, desc, eq, inArray, type SQL } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { getPgErrorCode } from "../app.js";
import {
  auditLogs,
  db,
  lowStockAlerts,
  products,
  purchaseOrderLines,
  purchaseOrders,
  supplierProducts,
  suppliers,
} from "../db/index.js";
import { emitLowStockResolved, emitStockUpdated } from "../lib/liveEvents.js";
import { requireRole } from "../plugins/auth.js";
import {
  evaluateLowStockAlertsForProductsTx,
  publishLowStockEvalEvents,
  type LowStockEvaluationResult,
} from "../services/lowStock.js";
import { invalidatePosBootstrapCache } from "./pos.js";

const UuidParamSchema = z.object({ id: z.string().uuid() });

const LowStockAlertsQuerySchema = z.object({
  status: z
    .enum(["active", "open", "acknowledged", "po_created", "resolved", "snoozed", "all"])
    .default("active"),
  severity: z.enum(["out_of_stock", "critical", "low"]).optional(),
  supplierId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});

const SEVERITY_RANK: Record<LowStockSeverity, number> = {
  out_of_stock: 0,
  critical: 1,
  low: 2,
};

const ACTIVE_ALERT_STATUSES: LowStockAlertStatus[] = ["open", "acknowledged", "po_created"];

export async function lowStockAlertRoutes(app: FastifyInstance) {
  /**
   * GET /api/inventory/low-stock-alerts
   * Filterable low-stock alerts queue with supplier grouping and stock_clerk cost redaction.
   */
  app.get(
    "/api/inventory/low-stock-alerts",
    { preHandler: [requireRole(["owner", "manager", "stock_clerk", "accountant"])] },
    async (req, reply) => {
      const parsed = LowStockAlertsQuerySchema.safeParse(req.query);
      if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() });
      const q = parsed.data;
      const redactCosts = req.authUser?.role === "stock_clerk";

      const conditions: SQL[] = [];
      if (q.status === "active") {
        conditions.push(inArray(lowStockAlerts.status, ACTIVE_ALERT_STATUSES));
      } else if (q.status !== "all") {
        conditions.push(eq(lowStockAlerts.status, q.status));
      }
      if (q.severity) {
        conditions.push(eq(lowStockAlerts.severity, q.severity));
      }
      if (q.supplierId) {
        conditions.push(eq(lowStockAlerts.supplierId, q.supplierId));
      }

      const rawRows = await db
        .select({
          id: lowStockAlerts.id,
          productId: lowStockAlerts.productId,
          sku: products.sku,
          productName: products.name,
          unitMode: products.unitMode,
          aisleLocation: products.aisleLocation,
          targetStockUnits: products.targetStockUnits,
          supplierId: lowStockAlerts.supplierId,
          supplierName: suppliers.name,
          supplierCode: suppliers.code,
          linkedPoId: lowStockAlerts.linkedPoId,
          linkedPoNumber: purchaseOrders.poNumber,
          severity: lowStockAlerts.severity,
          status: lowStockAlerts.status,
          currentStockUnits: lowStockAlerts.currentStockUnits,
          reorderPointUnits: lowStockAlerts.reorderPointUnits,
          suggestedOrderCases: lowStockAlerts.suggestedOrderCases,
          estimatedOrderCostCents: lowStockAlerts.estimatedOrderCostCents,
          triggerSource: lowStockAlerts.triggerSource,
          triggerRef: lowStockAlerts.triggerRef,
          acknowledgedBy: lowStockAlerts.acknowledgedBy,
          resolvedAt: lowStockAlerts.resolvedAt,
          createdAt: lowStockAlerts.createdAt,
          updatedAt: lowStockAlerts.updatedAt,
        })
        .from(lowStockAlerts)
        .innerJoin(products, eq(lowStockAlerts.productId, products.id))
        .leftJoin(suppliers, eq(lowStockAlerts.supplierId, suppliers.id))
        .leftJoin(purchaseOrders, eq(lowStockAlerts.linkedPoId, purchaseOrders.id))
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(desc(lowStockAlerts.updatedAt))
        .limit(q.limit);

      rawRows.sort((a, b) => {
        const ra = SEVERITY_RANK[a.severity as LowStockSeverity] ?? 9;
        const rb = SEVERITY_RANK[b.severity as LowStockSeverity] ?? 9;
        if (ra !== rb) return ra - rb;
        return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
      });

      const alerts: LowStockAlertDto[] = rawRows.map((row) => ({
        id: row.id,
        productId: row.productId,
        sku: row.sku,
        productName: row.productName,
        unitMode: (row.unitMode ?? "each") as UnitMode,
        aisleLocation: row.aisleLocation,
        supplierId: row.supplierId ?? null,
        supplierName: row.supplierName ?? null,
        linkedPoId: row.linkedPoId ?? null,
        linkedPoNumber: row.linkedPoNumber ?? null,
        severity: row.severity as LowStockSeverity,
        status: row.status as LowStockAlertStatus,
        currentStockUnits: Number(row.currentStockUnits),
        reorderPointUnits: Number(row.reorderPointUnits),
        targetStockUnits:
          row.targetStockUnits !== null && row.targetStockUnits !== undefined
            ? Number(row.targetStockUnits)
            : null,
        suggestedOrderCases: Number(row.suggestedOrderCases),
        estimatedOrderCostCents: redactCosts ? null : Number(row.estimatedOrderCostCents),
        triggerSource: row.triggerSource as LowStockTriggerSource,
        triggerRef: row.triggerRef ?? null,
        acknowledgedBy: row.acknowledgedBy ?? null,
        resolvedAt: row.resolvedAt ? new Date(row.resolvedAt).toISOString() : null,
        createdAt: new Date(row.createdAt).toISOString(),
        updatedAt: new Date(row.updatedAt).toISOString(),
      }));

      // Active summary counts across all currently active alerts for KPI badges
      const activeRows = await db
        .select({
          status: lowStockAlerts.status,
          severity: lowStockAlerts.severity,
          estimatedOrderCostCents: lowStockAlerts.estimatedOrderCostCents,
        })
        .from(lowStockAlerts)
        .where(inArray(lowStockAlerts.status, ACTIVE_ALERT_STATUSES));

      let openCount = 0;
      let acknowledgedCount = 0;
      let poCreatedCount = 0;
      let outOfStockCount = 0;
      let criticalCount = 0;
      let lowCount = 0;
      let totalEstimatedReorderCents = 0;

      for (const r of activeRows) {
        if (r.status === "open") openCount++;
        else if (r.status === "acknowledged") acknowledgedCount++;
        else if (r.status === "po_created") poCreatedCount++;

        if (r.severity === "out_of_stock") outOfStockCount++;
        else if (r.severity === "critical") criticalCount++;
        else if (r.severity === "low") lowCount++;

        totalEstimatedReorderCents += Number(r.estimatedOrderCostCents ?? 0);
      }

      // Group returned alerts by supplier for 1-click PO generation in UI
      const groupMap = new Map<
        string,
        {
          supplierId: string | null;
          supplierName: string;
          supplierCode: string | null;
          alertCount: number;
          totalSuggestedCases: number;
          totalEstimatedCostCents: number;
          alerts: LowStockAlertDto[];
        }
      >();
      const codeBySupplier = new Map(
        rawRows
          .filter((r) => r.supplierId)
          .map((r) => [r.supplierId as string, r.supplierCode ?? null])
      );

      for (const a of alerts) {
        const key = a.supplierId ?? "__unassigned__";
        const existing = groupMap.get(key) ?? {
          supplierId: a.supplierId,
          supplierName: a.supplierName ?? "Unassigned Supplier",
          supplierCode: a.supplierId ? (codeBySupplier.get(a.supplierId) ?? null) : null,
          alertCount: 0,
          totalSuggestedCases: 0,
          totalEstimatedCostCents: 0,
          alerts: [],
        };
        existing.alertCount += 1;
        existing.totalSuggestedCases += a.suggestedOrderCases;
        if (!redactCosts && a.estimatedOrderCostCents !== null) {
          existing.totalEstimatedCostCents += a.estimatedOrderCostCents;
        }
        existing.alerts.push(a);
        groupMap.set(key, existing);
      }

      const groupedBySupplier = Array.from(groupMap.values()).map((g) => ({
        ...g,
        totalEstimatedCostCents: redactCosts ? null : g.totalEstimatedCostCents,
      }));

      return {
        summary: {
          activeCount: activeRows.length,
          openCount,
          acknowledgedCount,
          poCreatedCount,
          outOfStockCount,
          criticalCount,
          lowCount,
          totalEstimatedReorderCents: redactCosts ? null : totalEstimatedReorderCents,
        },
        alerts,
        groupedBySupplier,
      };
    }
  );

  /**
   * PATCH /api/inventory/products/:id/reorder-threshold
   * Configure product-level reorderPointUnits and optional targetStockUnits, then immediately evaluate alerts.
   */
  app.patch(
    "/api/inventory/products/:id/reorder-threshold",
    { preHandler: [requireRole(["owner", "manager"])] },
    async (req, reply) => {
      const idParsed = UuidParamSchema.safeParse(req.params);
      if (!idParsed.success) return reply.status(400).send({ error: "Invalid product UUID." });
      const bodyParsed = UpdateReorderThresholdSchema.safeParse(req.body);
      if (!bodyParsed.success) return reply.status(400).send({ error: bodyParsed.error.flatten() });

      const productId = idParsed.data.id;
      const data = bodyParsed.data;
      const actorName = req.authUser!.fullName;
      const actorUserId = req.authUser!.id;

      let txOut:
        | {
            found: false;
          }
        | {
            found: true;
            savedProd: {
              id: string;
              sku: string;
              name: string;
              reorderPointUnits: number | null;
              targetStockUnits: number | null;
            };
            evalResult: LowStockEvaluationResult;
          };

      try {
        txOut = await db.transaction(async (tx) => {
          const [lockedProd] = await tx
            .select({
              id: products.id,
              sku: products.sku,
              name: products.name,
              reorderPointUnits: products.reorderPointUnits,
              targetStockUnits: products.targetStockUnits,
            })
            .from(products)
            .where(eq(products.id, productId))
            .for("update");

          if (!lockedProd) {
            return { found: false as const };
          }

          const nextTargetStockUnits =
            data.targetStockUnits !== undefined
              ? data.targetStockUnits
              : lockedProd.targetStockUnits;

          const [savedProd] = await tx
            .update(products)
            .set({
              reorderPointUnits: data.reorderPointUnits,
              targetStockUnits: nextTargetStockUnits,
              updatedAt: new Date(),
            })
            .where(eq(products.id, productId))
            .returning({
              id: products.id,
              sku: products.sku,
              name: products.name,
              reorderPointUnits: products.reorderPointUnits,
              targetStockUnits: products.targetStockUnits,
            });

          const evalResult = await evaluateLowStockAlertsForProductsTx(
            tx,
            [productId],
            "manual_scan",
            "threshold_update"
          );

          await tx.insert(auditLogs).values({
            actor: actorName,
            actorUserId,
            action: "reorder_threshold_update",
            entityType: "product",
            entityId: productId,
            detailsJson: {
              sku: lockedProd.sku,
              previousReorderPointUnits: lockedProd.reorderPointUnits,
              reorderPointUnits: data.reorderPointUnits,
              previousTargetStockUnits: lockedProd.targetStockUnits,
              targetStockUnits: nextTargetStockUnits,
              lowStockAlertsTriggered: evalResult.lowStockAlertsTriggered,
              resolvedCount: evalResult.resolvedCount,
            },
          });

          return {
            found: true as const,
            savedProd,
            evalResult,
          };
        });
      } catch (err: unknown) {
        const pgCode = getPgErrorCode(err);
        if (pgCode === "23514") {
          return reply.status(400).send({
            error: "targetStockUnits must satisfy product reorder threshold constraints (>= reorderPointUnits when set).",
          });
        }
        throw err;
      }

      if (!txOut.found) {
        return reply.status(404).send({ error: "Product not found." });
      }

      invalidatePosBootstrapCache();

      const snap = txOut.evalResult.stockSnapshots[0];
      if (snap) {
        emitStockUpdated({
          productId: snap.productId,
          sku: snap.sku,
          productName: snap.productName,
          unitMode: snap.unitMode,
          qtyDelta: 0,
          newStockUnits: snap.currentStockUnits,
          reorderPointUnits: snap.reorderPointUnits,
          locationId: null,
          locationCode: null,
          triggerSource: "manual_scan",
          triggerRef: "threshold_update",
          timestamp: new Date().toISOString(),
        });
      }
      publishLowStockEvalEvents(txOut.evalResult);

      return {
        productId: txOut.savedProd.id,
        sku: txOut.savedProd.sku,
        name: txOut.savedProd.name,
        reorderPointUnits: txOut.savedProd.reorderPointUnits,
        targetStockUnits: txOut.savedProd.targetStockUnits,
        currentStockUnits: snap?.currentStockUnits ?? 0,
        lowStockAlertsTriggered: txOut.evalResult.lowStockAlertsTriggered,
        resolvedCount: txOut.evalResult.resolvedCount,
      };
    }
  );

  /**
   * PATCH /api/inventory/low-stock-alerts/:id
   * Acknowledge, snooze, or resolve a low-stock alert with audit logging and SSE resolution event.
   */
  app.patch(
    "/api/inventory/low-stock-alerts/:id",
    { preHandler: [requireRole(["owner", "manager"])] },
    async (req, reply) => {
      const idParsed = UuidParamSchema.safeParse(req.params);
      if (!idParsed.success) return reply.status(400).send({ error: "Invalid alert UUID." });
      const bodyParsed = UpdateLowStockAlertSchema.safeParse(req.body);
      if (!bodyParsed.success) return reply.status(400).send({ error: bodyParsed.error.flatten() });

      const alertId = idParsed.data.id;
      const data = bodyParsed.data;
      const actorName = req.authUser!.fullName;
      const actorUserId = req.authUser!.id;

      const txOut = await db.transaction(async (tx) => {
        const [locked] = await tx
          .select()
          .from(lowStockAlerts)
          .where(eq(lowStockAlerts.id, alertId))
          .for("update");

        if (!locked) {
          return { status: "not_found" as const };
        }

        if (locked.status === "resolved" && data.status !== "resolved") {
          return {
            status: "conflict" as const,
            message: "Resolved low-stock alert cannot transition to open/snoozed states.",
          };
        }

        const now = new Date();
        const nextResolvedAt =
          data.status === "resolved" ? (locked.resolvedAt ?? now) : locked.resolvedAt;
        const nextAcknowledgedBy =
          data.status === "acknowledged" ? actorName : locked.acknowledgedBy;

        const [updated] = await tx
          .update(lowStockAlerts)
          .set({
            status: data.status,
            acknowledgedBy: nextAcknowledgedBy,
            resolvedAt: nextResolvedAt,
            updatedAt: now,
          })
          .where(eq(lowStockAlerts.id, alertId))
          .returning();

        const [prod] = await tx
          .select({ sku: products.sku, name: products.name })
          .from(products)
          .where(eq(products.id, locked.productId))
          .limit(1);

        const resolvedIso = (nextResolvedAt ?? now).toISOString();
        const resolvedEvent: LiveLowStockResolvedEventDto | null =
          data.status === "resolved" && locked.status !== "resolved"
            ? {
                alertId: updated.id,
                productId: updated.productId,
                sku: prod?.sku ?? "",
                productName: prod?.name ?? "",
                currentStockUnits: Number(updated.currentStockUnits),
                reorderPointUnits: Number(updated.reorderPointUnits),
                triggerSource: "manual_scan",
                triggerRef: data.note?.trim() || "manual_resolve",
                resolvedAt: resolvedIso,
                timestamp: resolvedIso,
              }
            : null;

        await tx.insert(auditLogs).values({
          actor: actorName,
          actorUserId,
          action: "low_stock_alert_update",
          entityType: "low_stock_alert",
          entityId: alertId,
          detailsJson: {
            productId: locked.productId,
            sku: prod?.sku ?? null,
            previousStatus: locked.status,
            status: data.status,
            note: data.note ?? null,
          },
        });

        return {
          status: "ok" as const,
          savedAlert: {
            ...updated,
            sku: prod?.sku ?? null,
            resolvedAt: updated.resolvedAt ? new Date(updated.resolvedAt).toISOString() : null,
            createdAt: new Date(updated.createdAt).toISOString(),
            updatedAt: new Date(updated.updatedAt).toISOString(),
          },
          resolvedEvent,
        };
      });

      if (txOut.status === "not_found") {
        return reply.status(404).send({ error: "Low-stock alert not found." });
      }
      if (txOut.status === "conflict") {
        return reply.status(409).send({ error: txOut.message });
      }

      if (txOut.resolvedEvent) {
        emitLowStockResolved(txOut.resolvedEvent);
      }

      return { alert: txOut.savedAlert };
    }
  );

  /**
   * POST /api/inventory/low-stock-alerts/create-pos
   * Convert selected open/acknowledged low-stock alerts into supplier-grouped approved POs.
   */
  app.post(
    "/api/inventory/low-stock-alerts/create-pos",
    { preHandler: [requireRole(["owner", "manager"])] },
    async (req, reply) => {
      const parsed = BulkCreatePoFromAlertsSchema.safeParse(req.body);
      if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() });
      const data = parsed.data;
      const uniqueAlertIds = Array.from(new Set(data.alertIds)).sort();

      const actorName = req.authUser!.fullName;
      const actorUserId = req.authUser!.id;

      let errResult: { status: 400 | 404 | 409; message: string; details?: unknown } | null = null;
      const createdOrders: {
        poId: string;
        poNumber: string;
        supplierId: string;
        supplierName: string;
        lineCount: number;
        totalCases: number;
        estimatedCostCents: number;
        alertIds: string[];
      }[] = [];

      await db.transaction(async (tx) => {
        const lockedAlerts = await tx
          .select()
          .from(lowStockAlerts)
          .where(inArray(lowStockAlerts.id, uniqueAlertIds))
          .orderBy(asc(lowStockAlerts.id))
          .for("update");

        if (lockedAlerts.length !== uniqueAlertIds.length) {
          errResult = { status: 404, message: "One or more low-stock alerts were not found." };
          return;
        }

        const badState = lockedAlerts.find(
          (a) => a.status !== "open" && a.status !== "acknowledged"
        );
        if (badState) {
          errResult = {
            status: 409,
            message: `Alert ${badState.id} cannot create a PO from status '${badState.status}'.`,
          };
          return;
        }

        const seenProducts = new Set<string>();
        for (const a of lockedAlerts) {
          if (seenProducts.has(a.productId)) {
            errResult = {
              status: 409,
              message: `Multiple alerts selected for product ${a.productId}; select one alert per product.`,
            };
            return;
          }
          seenProducts.add(a.productId);
        }

        const productIds = Array.from(seenProducts).sort();
        const prodRows = await tx
          .select({
            id: products.id,
            sku: products.sku,
            name: products.name,
            unitMode: products.unitMode,
            avgCostCents: products.avgCostCents,
          })
          .from(products)
          .where(inArray(products.id, productIds));
        const prodMap = new Map(prodRows.map((p) => [p.id, p]));

        const spRows = await tx
          .select({
            productId: supplierProducts.productId,
            supplierId: supplierProducts.supplierId,
            caseQty: supplierProducts.caseQty,
            caseCostCents: supplierProducts.caseCostCents,
            moqCases: supplierProducts.moqCases,
            isPrimary: supplierProducts.isPrimary,
          })
          .from(supplierProducts)
          .where(inArray(supplierProducts.productId, productIds))
          .orderBy(desc(supplierProducts.isPrimary), asc(supplierProducts.id));

        const spByProduct = new Map<string, (typeof spRows)[number]>();
        const spBySupplierProduct = new Map<string, (typeof spRows)[number]>();
        for (const sp of spRows) {
          if (!spByProduct.has(sp.productId)) {
            spByProduct.set(sp.productId, sp);
          }
          spBySupplierProduct.set(`${sp.supplierId}:${sp.productId}`, sp);
        }

        const missingSupplierSkus: string[] = [];
        interface PreparedPoLine {
          alertId: string;
          supplierId: string;
          productId: string;
          sku: string;
          caseQty: number;
          orderedCases: number;
          unitCostCents: number;
          lineTotalCents: number;
        }

        const linesBySupplier = new Map<string, PreparedPoLine[]>();

        for (const alert of lockedAlerts) {
          const prod = prodMap.get(alert.productId);
          if (!prod) {
            errResult = { status: 404, message: `Product ${alert.productId} not found.` };
            return;
          }

          const fallbackSp = spByProduct.get(alert.productId);
          const resolvedSupplierId = alert.supplierId ?? fallbackSp?.supplierId ?? null;
          if (!resolvedSupplierId) {
            missingSupplierSkus.push(prod.sku);
            continue;
          }

          const sp =
            spBySupplierProduct.get(`${resolvedSupplierId}:${alert.productId}`) ?? fallbackSp;
          const unitMode = (prod.unitMode ?? "each") as UnitMode;
          const caseQty = Math.max(1, Number(sp?.caseQty ?? 1));
          const moqCases = Math.max(1, Number(sp?.moqCases ?? 1));
          const orderedCases = Math.max(moqCases, Number(alert.suggestedOrderCases ?? 1), 1);

          const unitCostCents =
            sp && Number(sp.caseCostCents) > 0
              ? Math.round((Number(sp.caseCostCents) * unitCostDivisor(unitMode)) / caseQty)
              : Math.max(0, Number(prod.avgCostCents ?? 0));

          const lineTotalCents = computeInventoryValueCents(
            orderedCases * caseQty,
            unitCostCents,
            unitMode
          );

          const group = linesBySupplier.get(resolvedSupplierId) ?? [];
          group.push({
            alertId: alert.id,
            supplierId: resolvedSupplierId,
            productId: alert.productId,
            sku: prod.sku,
            caseQty,
            orderedCases,
            unitCostCents,
            lineTotalCents,
          });
          linesBySupplier.set(resolvedSupplierId, group);
        }

        if (missingSupplierSkus.length > 0) {
          errResult = {
            status: 400,
            message: `No primary supplier mapped for SKU(s): ${missingSupplierSkus.join(", ")}. Map a supplier product before generating POs.`,
            details: { missingSupplierSkus },
          };
          return;
        }

        const supplierIds = Array.from(linesBySupplier.keys()).sort();
        const supRows = await tx
          .select({ id: suppliers.id, name: suppliers.name })
          .from(suppliers)
          .where(inArray(suppliers.id, supplierIds));
        const supNameMap = new Map(supRows.map((s) => [s.id, s.name]));
        if (supRows.length !== supplierIds.length) {
          errResult = { status: 400, message: "One or more mapped suppliers do not exist." };
          return;
        }

        const now = new Date();
        const dateTag = now.toISOString().slice(0, 10).replace(/-/g, "");

        for (const supplierId of supplierIds) {
          const lines = linesBySupplier.get(supplierId)!;
          const totalCases = lines.reduce((sum, l) => sum + l.orderedCases, 0);
          const estimatedCostCents = lines.reduce((sum, l) => sum + l.lineTotalCents, 0);
          const poNumber = `PO-${dateTag}-${generateUuidV7().slice(-6).toUpperCase()}`;

          const [createdPo] = await tx
            .insert(purchaseOrders)
            .values({
              poNumber,
              supplierId,
              status: "approved",
              totalCases,
              estimatedCostCents,
              createdBy: actorName,
              approvedBy: actorName,
              approvedAt: now,
              notes: data.notes?.trim() || "Auto-generated from low-stock reorder alerts",
            })
            .returning();

          await tx.insert(purchaseOrderLines).values(
            lines.map((l) => ({
              poId: createdPo.id,
              productId: l.productId,
              caseQty: l.caseQty,
              orderedCases: l.orderedCases,
              unitCostCents: l.unitCostCents,
              lineTotalCents: l.lineTotalCents,
            }))
          );

          const groupAlertIds = lines.map((l) => l.alertId);
          await tx
            .update(lowStockAlerts)
            .set({
              status: "po_created",
              supplierId,
              linkedPoId: createdPo.id,
              updatedAt: now,
            })
            .where(inArray(lowStockAlerts.id, groupAlertIds));

          createdOrders.push({
            poId: createdPo.id,
            poNumber: createdPo.poNumber,
            supplierId,
            supplierName: supNameMap.get(supplierId) ?? "Supplier",
            lineCount: lines.length,
            totalCases,
            estimatedCostCents,
            alertIds: groupAlertIds,
          });
        }

        await tx.insert(auditLogs).values({
          actor: actorName,
          actorUserId,
          action: "low_stock_bulk_po_create",
          entityType: "purchase_order",
          entityId: createdOrders[0]?.poId ?? null,
          detailsJson: {
            alertCount: uniqueAlertIds.length,
            poCount: createdOrders.length,
            poNumbers: createdOrders.map((o) => o.poNumber),
            alertIds: uniqueAlertIds,
          },
        });
      });

      if (errResult) {
        const rejection = errResult as { status: 400 | 404 | 409; message: string; details?: unknown };
        return reply.status(rejection.status).send({
          error: rejection.message,
          ...(rejection.details ? { details: rejection.details } : {}),
        });
      }

      return reply.status(201).send({
        createdOrders,
        updatedAlertIds: uniqueAlertIds,
      });
    }
  );

  /**
   * POST /api/inventory/low-stock-alerts/scan
   * Full catalog scan of active products in chunks inside a transaction; publishes SSE diffs after commit.
   */
  app.post(
    "/api/inventory/low-stock-alerts/scan",
    { preHandler: [requireRole(["owner", "manager"])] },
    async (req) => {
      const actorName = req.authUser!.fullName;
      const actorUserId = req.authUser!.id;

      const activeProductRows = await db
        .select({ id: products.id })
        .from(products)
        .where(eq(products.active, true))
        .orderBy(asc(products.id));

      const activeIds = activeProductRows.map((p) => p.id);
      const chunkResults: LowStockEvaluationResult[] = [];
      let triggeredCount = 0;
      let resolvedCount = 0;

      if (activeIds.length > 0) {
        await db.transaction(async (tx) => {
          const CHUNK_SIZE = 250;
          for (let i = 0; i < activeIds.length; i += CHUNK_SIZE) {
            const chunk = activeIds.slice(i, i + CHUNK_SIZE);
            const res = await evaluateLowStockAlertsForProductsTx(
              tx,
              chunk,
              "manual_scan",
              "full_catalog_scan"
            );
            triggeredCount += res.lowStockAlertsTriggered;
            resolvedCount += res.resolvedCount;
            chunkResults.push(res);
          }

          await tx.insert(auditLogs).values({
            actor: actorName,
            actorUserId,
            action: "low_stock_catalog_scan",
            entityType: "low_stock_alert",
            entityId: null,
            detailsJson: {
              scannedCount: activeIds.length,
              triggeredCount,
              resolvedCount,
            },
          });
        });

        for (const res of chunkResults) {
          publishLowStockEvalEvents(res);
        }
      }

      return {
        scannedCount: activeIds.length,
        triggeredCount,
        resolvedCount,
      };
    }
  );
}
