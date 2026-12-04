import type {
  InventoryLocationDto,
  InventoryLocationType,
  StockTransferDetailDto,
  StockTransferDiscrepancyDto,
  StockTransferDiscrepancyStatus,
  StockTransferLineDto,
  StockTransferStatus,
  StockTransferSummaryDto,
  TransferDiscrepancyType,
  UnitMode,
  UserRole,
} from "@supermarket/shared";
import {
  computeInventoryValueCents,
  CreateInventoryLocationSchema,
  CreateStockTransferSchema,
  evaluateTransferReceipt,
  generateUuidV7,
  ReceiveStockTransferSchema,
  ResolveTransferDiscrepancySchema,
} from "@supermarket/shared";
import { and, asc, desc, eq, gt, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { getPgErrorCode } from "../app.js";
import {
  auditLogs,
  db,
  inventoryLocations,
  locationStockBalances,
  products,
  stockMovements,
  stockTransferDiscrepancies,
  stockTransferLines,
  stockTransfers,
} from "../db/index.js";
import { escapeLikePattern } from "../lib/helpers.js";
import { emitStockUpdated } from "../lib/liveEvents.js";
import {
  adjustLocationStockTx,
  getLocationByCodeTx,
  InsufficientLocationStockError,
} from "../lib/locationStock.js";
import { requireRole } from "../plugins/auth.js";
import {
  evaluateLowStockAlertsForProductsTx,
  publishLowStockEvalEvents,
} from "../services/lowStock.js";

type DbOrTx = Pick<typeof db, "select" | "insert" | "update" | "delete" | "execute">;

const UuidSchema = z.string().uuid();

const VALID_TRANSFER_STATUSES = new Set<StockTransferStatus>([
  "draft",
  "dispatched",
  "partially_received",
  "discrepancy_hold",
  "closed",
  "cancelled",
]);

class TransferHttpError extends Error {
  readonly statusCode: 400 | 404 | 409;
  constructor(statusCode: 400 | 404 | 409, message: string) {
    super(message);
    this.name = "TransferHttpError";
    this.statusCode = statusCode;
  }
}

function canSeeFinancials(role: UserRole): boolean {
  return role === "owner" || role === "manager" || role === "accountant";
}

function toIsoString(val: Date | string): string {
  return val instanceof Date ? val.toISOString() : String(val);
}

function toIsoStringOrNull(val: Date | string | null | undefined): string | null {
  if (!val) return null;
  return val instanceof Date ? val.toISOString() : String(val);
}

function formatTransferDetailForRole(
  detail: StockTransferDetailDto,
  role: UserRole
): StockTransferDetailDto {
  if (canSeeFinancials(role)) {
    return detail;
  }

  const isBlindReceive = detail.transfer.status === "dispatched";
  const { shrinkExposureCents: _se, ...pubTransfer } = detail.transfer;

  const lines: StockTransferLineDto[] = detail.lines.map((line) => {
    const { unitCostCents: _uc, dispatchedUnits, ...rest } = line;
    return isBlindReceive ? rest : { ...rest, dispatchedUnits };
  });

  const discrepancies: StockTransferDiscrepancyDto[] = detail.discrepancies.map((disc) => {
    const { unitCostCents: _uc, exposureCents: _ec, ...pubDisc } = disc;
    return pubDisc;
  });

  return {
    transfer: pubTransfer,
    lines,
    discrepancies,
  };
}

async function loadTransferDetail(
  executor: DbOrTx,
  transferId: string
): Promise<StockTransferDetailDto | null> {
  const srcLoc = alias(inventoryLocations, "src_loc");
  const dstLoc = alias(inventoryLocations, "dst_loc");

  const [row] = await executor
    .select({
      id: stockTransfers.id,
      transferNumber: stockTransfers.transferNumber,
      sourceLocationId: stockTransfers.sourceLocationId,
      sourceLocationCode: srcLoc.code,
      sourceLocationName: srcLoc.name,
      destinationLocationId: stockTransfers.destinationLocationId,
      destinationLocationCode: dstLoc.code,
      destinationLocationName: dstLoc.name,
      status: stockTransfers.status,
      discrepancyCount: stockTransfers.discrepancyCount,
      shrinkExposureCents: stockTransfers.shrinkExposureCents,
      notes: stockTransfers.notes,
      createdBy: stockTransfers.createdBy,
      dispatchedBy: stockTransfers.dispatchedBy,
      dispatchedAt: stockTransfers.dispatchedAt,
      receivedBy: stockTransfers.receivedBy,
      receivedAt: stockTransfers.receivedAt,
      closedBy: stockTransfers.closedBy,
      closedAt: stockTransfers.closedAt,
      createdAt: stockTransfers.createdAt,
      updatedAt: stockTransfers.updatedAt,
    })
    .from(stockTransfers)
    .innerJoin(srcLoc, eq(stockTransfers.sourceLocationId, srcLoc.id))
    .innerJoin(dstLoc, eq(stockTransfers.destinationLocationId, dstLoc.id))
    .where(eq(stockTransfers.id, transferId))
    .limit(1);

  if (!row) return null;

  const [lineRows, discRows] = await Promise.all([
    executor
      .select({
        id: stockTransferLines.id,
        transferId: stockTransferLines.transferId,
        productId: stockTransferLines.productId,
        sku: products.sku,
        productName: products.name,
        unitMode: products.unitMode,
        requestedUnits: stockTransferLines.requestedUnits,
        dispatchedUnits: stockTransferLines.dispatchedUnits,
        receivedUnits: stockTransferLines.receivedUnits,
        damagedUnits: stockTransferLines.damagedUnits,
        unitCostCents: stockTransferLines.unitCostCents,
      })
      .from(stockTransferLines)
      .innerJoin(products, eq(stockTransferLines.productId, products.id))
      .where(eq(stockTransferLines.transferId, transferId))
      .orderBy(asc(products.sku), asc(stockTransferLines.id)),
    executor
      .select({
        id: stockTransferDiscrepancies.id,
        transferId: stockTransferDiscrepancies.transferId,
        transferLineId: stockTransferDiscrepancies.transferLineId,
        productId: stockTransferDiscrepancies.productId,
        sku: products.sku,
        productName: products.name,
        discrepancyType: stockTransferDiscrepancies.discrepancyType,
        varianceUnits: stockTransferDiscrepancies.varianceUnits,
        unitCostCents: stockTransferDiscrepancies.unitCostCents,
        exposureCents: stockTransferDiscrepancies.exposureCents,
        status: stockTransferDiscrepancies.status,
        message: stockTransferDiscrepancies.message,
        resolutionNote: stockTransferDiscrepancies.resolutionNote,
        resolvedBy: stockTransferDiscrepancies.resolvedBy,
        resolvedAt: stockTransferDiscrepancies.resolvedAt,
        createdAt: stockTransferDiscrepancies.createdAt,
      })
      .from(stockTransferDiscrepancies)
      .innerJoin(products, eq(stockTransferDiscrepancies.productId, products.id))
      .where(eq(stockTransferDiscrepancies.transferId, transferId))
      .orderBy(asc(stockTransferDiscrepancies.createdAt), asc(stockTransferDiscrepancies.id)),
  ]);

  const transfer: StockTransferSummaryDto = {
    id: row.id,
    transferNumber: row.transferNumber,
    sourceLocationId: row.sourceLocationId,
    sourceLocationCode: row.sourceLocationCode,
    sourceLocationName: row.sourceLocationName,
    destinationLocationId: row.destinationLocationId,
    destinationLocationCode: row.destinationLocationCode,
    destinationLocationName: row.destinationLocationName,
    status: row.status as StockTransferStatus,
    discrepancyCount: row.discrepancyCount,
    shrinkExposureCents: row.shrinkExposureCents,
    notes: row.notes,
    createdBy: row.createdBy,
    dispatchedBy: row.dispatchedBy,
    dispatchedAt: toIsoStringOrNull(row.dispatchedAt),
    receivedBy: row.receivedBy,
    receivedAt: toIsoStringOrNull(row.receivedAt),
    closedBy: row.closedBy,
    closedAt: toIsoStringOrNull(row.closedAt),
    createdAt: toIsoString(row.createdAt),
    updatedAt: toIsoString(row.updatedAt),
  };

  const lines: StockTransferLineDto[] = lineRows.map((l) => ({
    id: l.id,
    transferId: l.transferId,
    productId: l.productId,
    sku: l.sku,
    productName: l.productName,
    unitMode: (l.unitMode ?? "each") as UnitMode,
    requestedUnits: l.requestedUnits,
    dispatchedUnits: l.dispatchedUnits,
    receivedUnits: l.receivedUnits,
    damagedUnits: l.damagedUnits,
    unitCostCents: l.unitCostCents,
  }));

  const discrepancies: StockTransferDiscrepancyDto[] = discRows.map((d) => ({
    id: d.id,
    transferId: d.transferId,
    transferLineId: d.transferLineId,
    productId: d.productId,
    sku: d.sku,
    productName: d.productName,
    discrepancyType: d.discrepancyType as TransferDiscrepancyType,
    varianceUnits: d.varianceUnits,
    unitCostCents: d.unitCostCents,
    exposureCents: d.exposureCents,
    status: d.status as StockTransferDiscrepancyStatus,
    message: d.message,
    resolutionNote: d.resolutionNote,
    resolvedBy: d.resolvedBy,
    resolvedAt: toIsoStringOrNull(d.resolvedAt),
    createdAt: toIsoString(d.createdAt),
  }));

  return { transfer, lines, discrepancies };
}

export async function transferRoutes(app: FastifyInstance) {
  const locationReadRoles = [requireRole(["owner", "manager", "stock_clerk", "accountant"])];
  const opsTransferRoles = [requireRole(["owner", "manager", "stock_clerk"])];
  const managerRoles = [requireRole(["owner", "manager"])];

  // 1. List Inventory Locations with SKU count, total units, and optional stock valuation
  app.get("/api/locations", { preHandler: locationReadRoles }, async (req) => {
    const showCosts = canSeeFinancials(req.authUser!.role);

    const rows = await db
      .select({
        id: inventoryLocations.id,
        code: inventoryLocations.code,
        name: inventoryLocations.name,
        locationType: inventoryLocations.locationType,
        isPosSelling: inventoryLocations.isPosSelling,
        active: inventoryLocations.active,
        createdAt: inventoryLocations.createdAt,
        skuCount: sql<number>`count(distinct case when ${locationStockBalances.quantity} > 0 then ${locationStockBalances.productId} end)::int`,
        totalUnits: sql<number>`coalesce(sum(${locationStockBalances.quantity}), 0)::int`,
        totalValueCents: sql<number>`coalesce(sum(case when ${products.unitMode} in ('weight_g', 'volume_ml') then round((greatest(0, ${locationStockBalances.quantity})::numeric * coalesce(${products.avgCostCents}, 0)) / 1000.0) else greatest(0, ${locationStockBalances.quantity}) * coalesce(${products.avgCostCents}, 0) end), 0)::bigint`,
      })
      .from(inventoryLocations)
      .leftJoin(locationStockBalances, eq(locationStockBalances.locationId, inventoryLocations.id))
      .leftJoin(products, eq(locationStockBalances.productId, products.id))
      .groupBy(inventoryLocations.id)
      .orderBy(asc(inventoryLocations.createdAt), asc(inventoryLocations.code));

    const locations: InventoryLocationDto[] = rows.map((r) => {
      const base: InventoryLocationDto = {
        id: r.id,
        code: r.code,
        name: r.name,
        locationType: r.locationType as InventoryLocationType,
        isPosSelling: r.isPosSelling,
        active: r.active,
        skuCount: Number(r.skuCount ?? 0),
        totalUnits: Number(r.totalUnits ?? 0),
        createdAt: toIsoString(r.createdAt),
      };
      if (showCosts) {
        base.totalValueCents = Number(r.totalValueCents ?? 0);
      }
      return base;
    });

    return { locations };
  });

  // 2. Create Inventory Location (Owner only)
  app.post(
    "/api/locations",
    { preHandler: [requireRole(["owner"])] },
    async (req, reply) => {
      const parsed = CreateInventoryLocationSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.flatten() });
      }
      const data = parsed.data;
      const code = data.code.trim().toUpperCase();
      const name = data.name.trim();
      const actorName = req.authUser!.fullName;
      const actorUserId = req.authUser!.id;

      try {
        const created = await db.transaction(async (tx) => {
          const [loc] = await tx
            .insert(inventoryLocations)
            .values({
              code,
              name,
              locationType: data.locationType,
              isPosSelling: data.isPosSelling,
              active: true,
            })
            .returning();

          await tx.insert(auditLogs).values({
            actor: actorName,
            actorUserId,
            action: "location_create",
            entityType: "inventory_location",
            entityId: loc.id,
            detailsJson: {
              code: loc.code,
              name: loc.name,
              locationType: loc.locationType,
              isPosSelling: loc.isPosSelling,
            },
          });

          return loc;
        });

        const dto: InventoryLocationDto = {
          id: created.id,
          code: created.code,
          name: created.name,
          locationType: created.locationType as InventoryLocationType,
          isPosSelling: created.isPosSelling,
          active: created.active,
          skuCount: 0,
          totalUnits: 0,
          totalValueCents: 0,
          createdAt: toIsoString(created.createdAt),
        };
        return reply.status(201).send({ location: dto });
      } catch (err) {
        if (getPgErrorCode(err) === "23505") {
          return reply.status(409).send({
            error: `Inventory location with code "${code}" already exists.`,
          });
        }
        throw err;
      }
    }
  );

  // 3. Backroom-to-Sales-Floor Restock Pull Queue
  app.get("/api/locations/restock-pulls", { preHandler: opsTransferRoles }, async (req) => {
    const showCosts = canSeeFinancials(req.authUser!.role);
    const [salesFloorLoc, backroomLoc] = await Promise.all([
      getLocationByCodeTx(db, "SALES_FLOOR"),
      getLocationByCodeTx(db, "BACKROOM"),
    ]);

    if (!salesFloorLoc || !backroomLoc) {
      return {
        salesFloorLocationId: salesFloorLoc?.id ?? null,
        backroomLocationId: backroomLoc?.id ?? null,
        pulls: [],
      };
    }

    const sfBal = alias(locationStockBalances, "sf_bal");
    const brBal = alias(locationStockBalances, "br_bal");

    const rows = await db
      .select({
        productId: products.id,
        sku: products.sku,
        name: products.name,
        brand: products.brand,
        aisleLocation: products.aisleLocation,
        unitMode: products.unitMode,
        baseUnitLabel: products.baseUnitLabel,
        avgCostCents: products.avgCostCents,
        salesFloorUnits: sql<number>`coalesce(${sfBal.quantity}, 0)::int`,
        minShelfUnits: sql<number>`greatest(coalesce(${sfBal.minShelfUnits}, 5), 5)::int`,
        backroomUnits: brBal.quantity,
      })
      .from(products)
      .innerJoin(
        brBal,
        and(eq(brBal.productId, products.id), eq(brBal.locationId, backroomLoc.id))
      )
      .leftJoin(
        sfBal,
        and(eq(sfBal.productId, products.id), eq(sfBal.locationId, salesFloorLoc.id))
      )
      .where(
        and(
          eq(products.active, true),
          gt(brBal.quantity, 0),
          sql`coalesce(${sfBal.quantity}, 0) <= greatest(coalesce(${sfBal.minShelfUnits}, 5), 5)`
        )
      )
      .orderBy(
        sql`coalesce(${sfBal.quantity}, 0) asc`,
        desc(brBal.quantity),
        asc(products.sku)
      )
      .limit(120);

    const pulls = rows.map((r) => {
      const salesFloorUnits = Number(r.salesFloorUnits ?? 0);
      const backroomUnits = Number(r.backroomUnits ?? 0);
      const minShelfUnits = Math.max(5, Number(r.minShelfUnits ?? 5));
      const targetShelfUnits = Math.max(minShelfUnits * 2, 10);
      const recommendedPullUnits = Math.min(
        backroomUnits,
        Math.max(1, targetShelfUnits - salesFloorUnits)
      );

      const base = {
        productId: r.productId,
        sku: r.sku,
        name: r.name,
        brand: r.brand,
        aisleLocation: r.aisleLocation,
        unitMode: (r.unitMode ?? "each") as UnitMode,
        baseUnitLabel: r.baseUnitLabel,
        salesFloorUnits,
        backroomUnits,
        minShelfUnits,
        recommendedPullUnits,
      };
      if (showCosts) {
        return { ...base, avgCostCents: r.avgCostCents };
      }
      return base;
    });

    return {
      salesFloorLocationId: salesFloorLoc.id,
      backroomLocationId: backroomLoc.id,
      pulls,
    };
  });

  // 4. Filterable Multi-Location Stock Balances
  app.get("/api/locations/balances", { preHandler: locationReadRoles }, async (req, reply) => {
    const q = req.query as {
      locationId?: string;
      search?: string;
      positiveOnly?: string;
      limit?: string;
    };
    const showCosts = canSeeFinancials(req.authUser!.role);

    const conditions: SQL[] = [eq(products.active, true)];
    if (q.locationId && q.locationId !== "all") {
      if (!UuidSchema.safeParse(q.locationId).success) {
        return reply.status(400).send({ error: "Invalid locationId filter." });
      }
      conditions.push(eq(locationStockBalances.locationId, q.locationId));
    }
    if (q.positiveOnly === "true") {
      conditions.push(gt(locationStockBalances.quantity, 0));
    }
    if (q.search && q.search.trim().length > 0) {
      const pattern = `%${escapeLikePattern(q.search.trim())}%`;
      conditions.push(
        or(
          ilike(products.sku, pattern),
          ilike(products.name, pattern),
          ilike(products.brand, pattern),
          ilike(inventoryLocations.code, pattern)
        )!
      );
    }

    const rawLimit = Number(q.limit);
    const limit = Number.isFinite(rawLimit) ? Math.min(500, Math.max(1, Math.trunc(rawLimit))) : 200;

    const rows = await db
      .select({
        id: locationStockBalances.id,
        locationId: locationStockBalances.locationId,
        locationCode: inventoryLocations.code,
        locationName: inventoryLocations.name,
        locationType: inventoryLocations.locationType,
        isPosSelling: inventoryLocations.isPosSelling,
        productId: locationStockBalances.productId,
        sku: products.sku,
        productName: products.name,
        brand: products.brand,
        unitMode: products.unitMode,
        baseUnitLabel: products.baseUnitLabel,
        aisleLocation: products.aisleLocation,
        avgCostCents: products.avgCostCents,
        quantity: locationStockBalances.quantity,
        minShelfUnits: locationStockBalances.minShelfUnits,
        updatedAt: locationStockBalances.updatedAt,
      })
      .from(locationStockBalances)
      .innerJoin(inventoryLocations, eq(locationStockBalances.locationId, inventoryLocations.id))
      .innerJoin(products, eq(locationStockBalances.productId, products.id))
      .where(and(...conditions))
      .orderBy(desc(locationStockBalances.quantity), asc(products.sku), asc(inventoryLocations.code))
      .limit(limit);

    const balances = rows.map((r) => {
      const unitMode = (r.unitMode ?? "each") as UnitMode;
      const base = {
        id: r.id,
        locationId: r.locationId,
        locationCode: r.locationCode,
        locationName: r.locationName,
        locationType: r.locationType as InventoryLocationType,
        isPosSelling: r.isPosSelling,
        productId: r.productId,
        sku: r.sku,
        productName: r.productName,
        brand: r.brand,
        unitMode,
        baseUnitLabel: r.baseUnitLabel,
        aisleLocation: r.aisleLocation,
        quantity: r.quantity,
        minShelfUnits: r.minShelfUnits,
        updatedAt: toIsoString(r.updatedAt),
      };
      if (showCosts) {
        return {
          ...base,
          avgCostCents: r.avgCostCents,
          stockValueCents: computeInventoryValueCents(r.quantity, r.avgCostCents, unitMode),
        };
      }
      return base;
    });

    return { balances };
  });

  // 5. Stock Transfer Register & Summary
  app.get("/api/transfers", { preHandler: locationReadRoles }, async (req, reply) => {
    const q = req.query as { status?: string };
    const showCosts = canSeeFinancials(req.authUser!.role);

    const conditions: SQL[] = [];
    if (q.status && q.status !== "all") {
      if (!VALID_TRANSFER_STATUSES.has(q.status as StockTransferStatus)) {
        return reply.status(400).send({ error: "Invalid transfer status filter." });
      }
      conditions.push(eq(stockTransfers.status, q.status));
    }

    const srcLoc = alias(inventoryLocations, "src_loc");
    const dstLoc = alias(inventoryLocations, "dst_loc");

    const [rows, summaryRows] = await Promise.all([
      db
        .select({
          id: stockTransfers.id,
          transferNumber: stockTransfers.transferNumber,
          sourceLocationId: stockTransfers.sourceLocationId,
          sourceLocationCode: srcLoc.code,
          sourceLocationName: srcLoc.name,
          destinationLocationId: stockTransfers.destinationLocationId,
          destinationLocationCode: dstLoc.code,
          destinationLocationName: dstLoc.name,
          status: stockTransfers.status,
          discrepancyCount: stockTransfers.discrepancyCount,
          shrinkExposureCents: stockTransfers.shrinkExposureCents,
          notes: stockTransfers.notes,
          createdBy: stockTransfers.createdBy,
          dispatchedBy: stockTransfers.dispatchedBy,
          dispatchedAt: stockTransfers.dispatchedAt,
          receivedBy: stockTransfers.receivedBy,
          receivedAt: stockTransfers.receivedAt,
          closedBy: stockTransfers.closedBy,
          closedAt: stockTransfers.closedAt,
          createdAt: stockTransfers.createdAt,
          updatedAt: stockTransfers.updatedAt,
        })
        .from(stockTransfers)
        .innerJoin(srcLoc, eq(stockTransfers.sourceLocationId, srcLoc.id))
        .innerJoin(dstLoc, eq(stockTransfers.destinationLocationId, dstLoc.id))
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(desc(stockTransfers.createdAt))
        .limit(200),
      db
        .select({
          status: stockTransfers.status,
          cnt: sql<number>`count(*)::int`,
          exposureCents: sql<number>`coalesce(sum(${stockTransfers.shrinkExposureCents}), 0)::bigint`,
        })
        .from(stockTransfers)
        .groupBy(stockTransfers.status),
    ]);

    const summaryBase = {
      totalCount: 0,
      draftCount: 0,
      dispatchedCount: 0,
      partiallyReceivedCount: 0,
      discrepancyHoldCount: 0,
      closedCount: 0,
      cancelledCount: 0,
    };
    let openShrinkExposureCents = 0;

    for (const s of summaryRows) {
      const cnt = Number(s.cnt ?? 0);
      const exp = Number(s.exposureCents ?? 0);
      summaryBase.totalCount += cnt;
      if (s.status === "draft") summaryBase.draftCount += cnt;
      else if (s.status === "dispatched") summaryBase.dispatchedCount += cnt;
      else if (s.status === "partially_received") {
        summaryBase.partiallyReceivedCount += cnt;
        openShrinkExposureCents += exp;
      } else if (s.status === "discrepancy_hold") {
        summaryBase.discrepancyHoldCount += cnt;
        openShrinkExposureCents += exp;
      } else if (s.status === "closed") summaryBase.closedCount += cnt;
      else if (s.status === "cancelled") summaryBase.cancelledCount += cnt;
    }

    const transfers: StockTransferSummaryDto[] = rows.map((r) => {
      const item: StockTransferSummaryDto = {
        id: r.id,
        transferNumber: r.transferNumber,
        sourceLocationId: r.sourceLocationId,
        sourceLocationCode: r.sourceLocationCode,
        sourceLocationName: r.sourceLocationName,
        destinationLocationId: r.destinationLocationId,
        destinationLocationCode: r.destinationLocationCode,
        destinationLocationName: r.destinationLocationName,
        status: r.status as StockTransferStatus,
        discrepancyCount: r.discrepancyCount,
        notes: r.notes,
        createdBy: r.createdBy,
        dispatchedBy: r.dispatchedBy,
        dispatchedAt: toIsoStringOrNull(r.dispatchedAt),
        receivedBy: r.receivedBy,
        receivedAt: toIsoStringOrNull(r.receivedAt),
        closedBy: r.closedBy,
        closedAt: toIsoStringOrNull(r.closedAt),
        createdAt: toIsoString(r.createdAt),
        updatedAt: toIsoString(r.updatedAt),
      };
      if (showCosts) {
        item.shrinkExposureCents = r.shrinkExposureCents;
      }
      return item;
    });

    return {
      summary: showCosts
        ? { ...summaryBase, openShrinkExposureCents }
        : summaryBase,
      transfers,
    };
  });

  // 6. Stock Transfer Detail (blind redaction for stock_clerk when status === "dispatched")
  app.get("/api/transfers/:id", { preHandler: locationReadRoles }, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!UuidSchema.safeParse(id).success) {
      return reply.status(400).send({ error: "Invalid stock transfer ID format." });
    }
    const detail = await loadTransferDetail(db, id);
    if (!detail) {
      return reply.status(404).send({ error: "Stock transfer not found." });
    }
    return formatTransferDetailForRole(detail, req.authUser!.role);
  });

  // 7. Create Draft Stock Transfer
  app.post("/api/transfers", { preHandler: opsTransferRoles }, async (req, reply) => {
    const parsed = CreateStockTransferSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.flatten() });
    }
    const data = parsed.data;
    const actorName = req.authUser!.fullName;
    const actorUserId = req.authUser!.id;
    const role = req.authUser!.role;

    const productIds = data.lines.map((l) => l.productId);
    const [locs, foundProds] = await Promise.all([
      db
        .select({
          id: inventoryLocations.id,
          code: inventoryLocations.code,
          active: inventoryLocations.active,
        })
        .from(inventoryLocations)
        .where(inArray(inventoryLocations.id, [data.sourceLocationId, data.destinationLocationId])),
      db
        .select({
          id: products.id,
          avgCostCents: products.avgCostCents,
        })
        .from(products)
        .where(inArray(products.id, productIds)),
    ]);

    const srcLoc = locs.find((l) => l.id === data.sourceLocationId);
    const dstLoc = locs.find((l) => l.id === data.destinationLocationId);
    if (!srcLoc || !dstLoc) {
      return reply.status(404).send({ error: "Source or destination inventory location not found." });
    }
    if (!srcLoc.active || !dstLoc.active) {
      return reply.status(409).send({ error: "Cannot create transfer with an inactive location." });
    }
    if (foundProds.length !== productIds.length) {
      return reply.status(400).send({ error: "One or more transfer line productId values do not exist." });
    }

    const costMap = new Map(foundProds.map((p) => [p.id, p.avgCostCents]));
    const transferNumber = `TRF-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${generateUuidV7()
      .slice(-6)
      .toUpperCase()}`;

    const detail = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(stockTransfers)
        .values({
          transferNumber,
          sourceLocationId: data.sourceLocationId,
          destinationLocationId: data.destinationLocationId,
          status: "draft",
          discrepancyCount: 0,
          shrinkExposureCents: 0,
          notes: data.notes ?? null,
          createdBy: actorName,
          createdByUserId: actorUserId,
        })
        .returning();

      await tx.insert(stockTransferLines).values(
        data.lines.map((l) => ({
          transferId: created.id,
          productId: l.productId,
          requestedUnits: l.requestedUnits,
          dispatchedUnits: 0,
          receivedUnits: 0,
          damagedUnits: 0,
          unitCostCents: costMap.get(l.productId) ?? 0,
        }))
      );

      await tx.insert(auditLogs).values({
        actor: actorName,
        actorUserId,
        action: "transfer_create",
        entityType: "stock_transfer",
        entityId: created.id,
        detailsJson: {
          transferNumber: created.transferNumber,
          sourceLocationId: data.sourceLocationId,
          sourceLocationCode: srcLoc.code,
          destinationLocationId: data.destinationLocationId,
          destinationLocationCode: dstLoc.code,
          lineCount: data.lines.length,
        },
      });

      const loaded = await loadTransferDetail(tx, created.id);
      return loaded!;
    });

    return reply.status(201).send(formatTransferDetailForRole(detail, role));
  });

  // 8. Dispatch Draft Stock Transfer (atomically debits sourceLocationId in sorted productId order)
  app.post("/api/transfers/:id/dispatch", { preHandler: opsTransferRoles }, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!UuidSchema.safeParse(id).success) {
      return reply.status(400).send({ error: "Invalid stock transfer ID format." });
    }
    const actorName = req.authUser!.fullName;
    const actorUserId = req.authUser!.id;
    const role = req.authUser!.role;

    try {
      const detail = await db.transaction(async (tx) => {
        const [lockedTransfer] = await tx
          .select()
          .from(stockTransfers)
          .where(eq(stockTransfers.id, id))
          .for("update");
        if (!lockedTransfer) {
          throw new TransferHttpError(404, "Stock transfer not found.");
        }
        if (lockedTransfer.status !== "draft") {
          throw new TransferHttpError(
            409,
            `Cannot dispatch transfer in "${lockedTransfer.status}" status; transfer must be in "draft" status.`
          );
        }

        const lockedLines = await tx
          .select()
          .from(stockTransferLines)
          .where(eq(stockTransferLines.transferId, id))
          .orderBy(asc(stockTransferLines.productId))
          .for("update");
        if (lockedLines.length === 0) {
          throw new TransferHttpError(409, "Cannot dispatch a stock transfer with no lines.");
        }

        const prodRows = await tx
          .select({ id: products.id, sku: products.sku, name: products.name })
          .from(products)
          .where(
            inArray(
              products.id,
              lockedLines.map((l) => l.productId)
            )
          );
        const prodMap = new Map(prodRows.map((p) => [p.id, p]));

        const now = new Date();
        const movementInserts: (typeof stockMovements.$inferInsert)[] = [];
        let totalDispatchedUnits = 0;

        for (const line of lockedLines) {
          const dispatchedUnits = line.requestedUnits;
          try {
            await adjustLocationStockTx(tx, {
              locationId: lockedTransfer.sourceLocationId,
              productId: line.productId,
              qtyDelta: -dispatchedUnits,
              allowNegative: false,
            });
          } catch (err) {
            if (err instanceof InsufficientLocationStockError) {
              const pMeta = prodMap.get(line.productId);
              const skuLabel = pMeta ? `${pMeta.sku} (${pMeta.name})` : line.productId;
              throw new TransferHttpError(
                409,
                `Insufficient source location stock for SKU ${skuLabel}: available ${err.availableUnits} units, requested ${dispatchedUnits} units.`
              );
            }
            throw err;
          }

          await tx
            .update(stockTransferLines)
            .set({ dispatchedUnits })
            .where(eq(stockTransferLines.id, line.id));

          movementInserts.push({
            id: generateUuidV7(),
            productId: line.productId,
            locationId: lockedTransfer.sourceLocationId,
            qtyDelta: -dispatchedUnits,
            unitCostCents: line.unitCostCents,
            reason: "transfer_out",
            refId: lockedTransfer.id,
            folded: false,
          });
          totalDispatchedUnits += dispatchedUnits;
        }

        if (movementInserts.length > 0) {
          await tx.insert(stockMovements).values(movementInserts);
        }

        await tx
          .update(stockTransfers)
          .set({
            status: "dispatched",
            dispatchedBy: actorName,
            dispatchedByUserId: actorUserId,
            dispatchedAt: now,
            updatedAt: now,
          })
          .where(eq(stockTransfers.id, lockedTransfer.id));

        await tx.insert(auditLogs).values({
          actor: actorName,
          actorUserId,
          action: "transfer_dispatch",
          entityType: "stock_transfer",
          entityId: lockedTransfer.id,
          detailsJson: {
            transferNumber: lockedTransfer.transferNumber,
            sourceLocationId: lockedTransfer.sourceLocationId,
            destinationLocationId: lockedTransfer.destinationLocationId,
            lineCount: lockedLines.length,
            totalDispatchedUnits,
          },
        });

        const loaded = await loadTransferDetail(tx, lockedTransfer.id);
        return loaded!;
      });

      return formatTransferDetailForRole(detail, role);
    } catch (err) {
      if (err instanceof TransferHttpError) {
        return reply.status(err.statusCode).send({ error: err.message });
      }
      throw err;
    }
  });

  // 9. Blind Receive Stock Transfer (evaluates discrepancies via evaluateTransferReceipt)
  app.post("/api/transfers/:id/receive", { preHandler: opsTransferRoles }, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!UuidSchema.safeParse(id).success) {
      return reply.status(400).send({ error: "Invalid stock transfer ID format." });
    }
    const parsed = ReceiveStockTransferSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.flatten() });
    }
    const data = parsed.data;
    const actorName = req.authUser!.fullName;
    const actorUserId = req.authUser!.id;
    const role = req.authUser!.role;

    const outcome = await db.transaction(async (tx) => {
      const [lockedTransfer] = await tx
        .select()
        .from(stockTransfers)
        .where(eq(stockTransfers.id, id))
        .for("update");
      if (!lockedTransfer) {
        return { errorStatus: 404 as const, error: "Stock transfer not found." };
      }
      if (lockedTransfer.status !== "dispatched") {
        return {
          errorStatus: 409 as const,
          error: `Cannot receive transfer in "${lockedTransfer.status}" status; transfer must be "dispatched".`,
        };
      }

      const lockedLines = await tx
        .select()
        .from(stockTransferLines)
        .where(eq(stockTransferLines.transferId, id))
        .orderBy(asc(stockTransferLines.productId))
        .for("update");
      const lineProductIds = new Set(lockedLines.map((l) => l.productId));

      for (const reqLine of data.lines) {
        if (!lineProductIds.has(reqLine.productId)) {
          return {
            errorStatus: 400 as const,
            error: `Product ${reqLine.productId} does not belong to transfer ${lockedTransfer.transferNumber}.`,
          };
        }
      }

      const prodRows = await tx
        .select({
          id: products.id,
          sku: products.sku,
          name: products.name,
          unitMode: products.unitMode,
        })
        .from(products)
        .where(inArray(products.id, Array.from(lineProductIds)));
      const prodMap = new Map(prodRows.map((p) => [p.id, p]));
      const inputMap = new Map(data.lines.map((l) => [l.productId, l]));

      const movementInserts: (typeof stockMovements.$inferInsert)[] = [];
      const matchInputs = [];
      const receivedDeltaByProduct = new Map<string, number>();
      const now = new Date();

      for (const line of lockedLines) {
        const input = inputMap.get(line.productId);
        const rawReceivedUnits = input?.receivedUnits ?? 0;
        const damagedUnits = input?.damagedUnits ?? 0;
        const initialCreditedUnits = Math.min(rawReceivedUnits, line.dispatchedUnits);
        const prod = prodMap.get(line.productId);
        receivedDeltaByProduct.set(line.productId, initialCreditedUnits);

        await tx
          .update(stockTransferLines)
          .set({ receivedUnits: initialCreditedUnits, damagedUnits })
          .where(eq(stockTransferLines.id, line.id));

        if (initialCreditedUnits > 0) {
          await adjustLocationStockTx(tx, {
            locationId: lockedTransfer.destinationLocationId,
            productId: line.productId,
            qtyDelta: initialCreditedUnits,
          });
          movementInserts.push({
            id: generateUuidV7(),
            productId: line.productId,
            locationId: lockedTransfer.destinationLocationId,
            qtyDelta: initialCreditedUnits,
            unitCostCents: line.unitCostCents,
            reason: "transfer_in",
            refId: lockedTransfer.id,
            folded: false,
          });
        }

        matchInputs.push({
          lineId: line.id,
          productId: line.productId,
          sku: prod?.sku,
          productName: prod?.name,
          dispatchedUnits: line.dispatchedUnits,
          receivedUnits: rawReceivedUnits,
          damagedUnits,
          unitCostCents: line.unitCostCents,
          unitMode: (prod?.unitMode ?? "each") as UnitMode,
        });
      }

      if (movementInserts.length > 0) {
        await tx.insert(stockMovements).values(movementInserts);
      }

      const matchRes = evaluateTransferReceipt(matchInputs);
      const nextNotes = data.notes?.trim()
        ? lockedTransfer.notes
          ? `${lockedTransfer.notes} | Receive: ${data.notes.trim()}`
          : data.notes.trim()
        : lockedTransfer.notes;

      if (matchRes.transferStatus === "received_clean") {
        await tx
          .update(stockTransfers)
          .set({
            status: "closed",
            discrepancyCount: 0,
            shrinkExposureCents: 0,
            receivedBy: actorName,
            receivedByUserId: actorUserId,
            receivedAt: now,
            closedBy: actorName,
            closedByUserId: actorUserId,
            closedAt: now,
            notes: nextNotes,
            updatedAt: now,
          })
          .where(eq(stockTransfers.id, lockedTransfer.id));
      } else {
        await tx.insert(stockTransferDiscrepancies).values(
          matchRes.discrepancies.map((d) => ({
            transferId: lockedTransfer.id,
            transferLineId: d.lineId,
            productId: d.productId,
            discrepancyType: d.discrepancyType,
            varianceUnits: d.varianceUnits,
            unitCostCents: d.unitCostCents,
            exposureCents: d.exposureCents,
            status: "open",
            message: d.message,
          }))
        );

        await tx
          .update(stockTransfers)
          .set({
            status: "discrepancy_hold",
            discrepancyCount: matchRes.discrepancyCount,
            shrinkExposureCents: matchRes.shrinkExposureCents,
            receivedBy: actorName,
            receivedByUserId: actorUserId,
            receivedAt: now,
            notes: nextNotes,
            updatedAt: now,
          })
          .where(eq(stockTransfers.id, lockedTransfer.id));
      }

      await tx.insert(auditLogs).values({
        actor: actorName,
        actorUserId,
        action: "transfer_receive",
        entityType: "stock_transfer",
        entityId: lockedTransfer.id,
        detailsJson: {
          transferNumber: lockedTransfer.transferNumber,
          resultStatus: matchRes.transferStatus === "received_clean" ? "closed" : "discrepancy_hold",
          discrepancyCount: matchRes.discrepancyCount,
          shrinkExposureCents: matchRes.shrinkExposureCents,
        },
      });

      const lowStockEval = await evaluateLowStockAlertsForProductsTx(
        tx,
        Array.from(lineProductIds).sort(),
        "transfer",
        lockedTransfer.transferNumber
      );

      const loaded = await loadTransferDetail(tx, lockedTransfer.id);
      return {
        errorStatus: null,
        detail: loaded!,
        lowStockEval,
        receivedDeltaByProduct,
      };
    });

    if (outcome.errorStatus) {
      return reply.status(outcome.errorStatus).send({ error: outcome.error });
    }

    const nowIso = new Date().toISOString();
    for (const snap of outcome.lowStockEval.stockSnapshots) {
      emitStockUpdated({
        productId: snap.productId,
        sku: snap.sku,
        productName: snap.productName,
        unitMode: snap.unitMode,
        qtyDelta: outcome.receivedDeltaByProduct.get(snap.productId) ?? 0,
        newStockUnits: snap.currentStockUnits,
        reorderPointUnits: snap.reorderPointUnits,
        locationId: outcome.detail.transfer.destinationLocationId,
        locationCode: outcome.detail.transfer.destinationLocationCode ?? null,
        triggerSource: "transfer",
        triggerRef: outcome.detail.transfer.transferNumber,
        timestamp: nowIso,
      });
    }
    publishLowStockEvalEvents(outcome.lowStockEval);

    return formatTransferDetailForRole(outcome.detail, role);
  });

  // 10. Resolve In-Transit Transfer Discrepancy (Owner & Manager only)
  app.patch(
    "/api/transfers/discrepancies/:id/resolve",
    { preHandler: managerRoles },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      if (!UuidSchema.safeParse(id).success) {
        return reply.status(400).send({ error: "Invalid transfer discrepancy ID format." });
      }
      const parsed = ResolveTransferDiscrepancySchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.flatten() });
      }
      const data = parsed.data;
      const actorName = req.authUser!.fullName;
      const actorUserId = req.authUser!.id;

      let outcome: {
        errorStatus: 400 | 404 | 409 | null;
        error?: string;
        discrepancy?: StockTransferDiscrepancyDto | null;
        detail?: StockTransferDetailDto;
        lowStockEval?: Awaited<ReturnType<typeof evaluateLowStockAlertsForProductsTx>> | null;
        resolvedAction?: typeof data.action;
        appliedDelta?: number;
      };
      try {
        outcome = await db.transaction(async (tx) => {
          const [discMeta] = await tx
            .select({
              id: stockTransferDiscrepancies.id,
              transferId: stockTransferDiscrepancies.transferId,
            })
            .from(stockTransferDiscrepancies)
            .where(eq(stockTransferDiscrepancies.id, id))
            .limit(1);
          if (!discMeta) {
            return { errorStatus: 404 as const, error: "Transfer discrepancy not found." };
          }

          // Lock parent transfer before discrepancy row to keep deterministic lock ordering
          const [lockedTransfer] = await tx
            .select()
            .from(stockTransfers)
            .where(eq(stockTransfers.id, discMeta.transferId))
            .for("update");
          if (!lockedTransfer) {
            return { errorStatus: 404 as const, error: "Parent stock transfer not found." };
          }
          if (lockedTransfer.status !== "discrepancy_hold") {
            return {
              errorStatus: 409 as const,
              error: `Cannot resolve discrepancy while transfer is in "${lockedTransfer.status}" status.`,
            };
          }

          const [lockedDisc] = await tx
            .select()
            .from(stockTransferDiscrepancies)
            .where(eq(stockTransferDiscrepancies.id, id))
            .for("update");
          if (!lockedDisc) {
            return { errorStatus: 404 as const, error: "Transfer discrepancy not found." };
          }
          if (lockedDisc.status !== "open") {
            return {
              errorStatus: 409 as const,
              error: `Discrepancy is already resolved with status "${lockedDisc.status}".`,
            };
          }

          if (
            lockedDisc.discrepancyType === "over_received_in_transit" &&
            data.action !== "recounted"
          ) {
            return {
              errorStatus: 409 as const,
              error: `Over-received discrepancies can only be resolved with "recounted".`,
            };
          }

          const now = new Date();
          let appliedDelta = 0;

          if (data.action === "found_and_received") {
            if (!lockedDisc.transferLineId) {
              return {
                errorStatus: 409 as const,
                error: "Transfer discrepancy is missing its linked transfer line.",
              };
            }
            const [lockedLine] = await tx
              .select()
              .from(stockTransferLines)
              .where(eq(stockTransferLines.id, lockedDisc.transferLineId))
              .for("update");
            if (!lockedLine) {
              return {
                errorStatus: 404 as const,
                error: "Referenced stock transfer line not found.",
              };
            }
            const maxAllowedCredit = Math.max(
              0,
              lockedLine.dispatchedUnits - lockedLine.receivedUnits
            );
            if (maxAllowedCredit === 0 || lockedDisc.varianceUnits > maxAllowedCredit) {
              return {
                errorStatus: 409 as const,
                error: `Cannot credit ${lockedDisc.varianceUnits} units via found_and_received: only ${maxAllowedCredit} unreceived dispatched units remain (dispatched ${lockedLine.dispatchedUnits}, received ${lockedLine.receivedUnits}).`,
              };
            }

            const creditUnits = lockedDisc.varianceUnits;
            appliedDelta = creditUnits;
            await adjustLocationStockTx(tx, {
              locationId: lockedTransfer.destinationLocationId,
              productId: lockedDisc.productId,
              qtyDelta: creditUnits,
            });

            await tx.insert(stockMovements).values({
              id: generateUuidV7(),
              productId: lockedDisc.productId,
              locationId: lockedTransfer.destinationLocationId,
              qtyDelta: creditUnits,
              unitCostCents: lockedDisc.unitCostCents,
              reason: "transfer_in",
              refId: lockedTransfer.id,
              folded: false,
            });

            await tx
              .update(stockTransferLines)
              .set({
                receivedUnits: lockedLine.receivedUnits + creditUnits,
                damagedUnits:
                  lockedDisc.discrepancyType === "damaged_in_transit"
                    ? Math.max(0, lockedLine.damagedUnits - creditUnits)
                    : lockedLine.damagedUnits,
              })
              .where(eq(stockTransferLines.id, lockedLine.id));
          } else if (data.action === "recounted") {
            if (data.recountedUnits === undefined) {
              return {
                errorStatus: 400 as const,
                error: 'Resolution action "recounted" requires recountedUnits.',
              };
            }
            if (!lockedDisc.transferLineId) {
              return {
                errorStatus: 409 as const,
                error: "Transfer discrepancy is missing its linked transfer line for recount.",
              };
            }
            const [lockedLine] = await tx
              .select()
              .from(stockTransferLines)
              .where(eq(stockTransferLines.id, lockedDisc.transferLineId))
              .for("update");
            if (!lockedLine) {
              return {
                errorStatus: 404 as const,
                error: "Referenced stock transfer line not found.",
              };
            }

            const delta = data.recountedUnits - lockedLine.receivedUnits;
            appliedDelta = delta;
            if (delta !== 0) {
              try {
                await adjustLocationStockTx(tx, {
                  locationId: lockedTransfer.destinationLocationId,
                  productId: lockedDisc.productId,
                  qtyDelta: delta,
                  allowNegative: false,
                });
              } catch (err) {
                if (err instanceof InsufficientLocationStockError) {
                  throw new TransferHttpError(
                    409,
                    `Recount delta (${delta} units) would reduce destination stock below zero (available: ${err.availableUnits} units).`
                  );
                }
                throw err;
              }

              await tx.insert(stockMovements).values({
                id: generateUuidV7(),
                productId: lockedDisc.productId,
                locationId: lockedTransfer.destinationLocationId,
                qtyDelta: delta,
                unitCostCents: lockedDisc.unitCostCents,
                reason: delta > 0 ? "transfer_in" : "count_adj",
                refId: lockedTransfer.id,
                folded: false,
              });
            }

            await tx
              .update(stockTransferLines)
              .set({ receivedUnits: data.recountedUnits })
              .where(eq(stockTransferLines.id, lockedLine.id));
          } else if (data.action === "written_off_transit_shrink") {
            // Release the unreceived transit-out hold (+varianceUnits) before posting the confirmed
            // transfer_shrink (-varianceUnits) so global live stock does not double-count the loss.
            await tx.insert(stockMovements).values([
              {
                id: generateUuidV7(),
                productId: lockedDisc.productId,
                locationId: lockedTransfer.sourceLocationId,
                qtyDelta: lockedDisc.varianceUnits,
                unitCostCents: lockedDisc.unitCostCents,
                reason: "transfer_out",
                refId: lockedTransfer.id,
                folded: false,
              },
              {
                id: generateUuidV7(),
                productId: lockedDisc.productId,
                locationId: lockedTransfer.sourceLocationId,
                qtyDelta: -lockedDisc.varianceUnits,
                unitCostCents: lockedDisc.unitCostCents,
                reason: "transfer_shrink",
                refId: lockedTransfer.id,
                folded: false,
              },
            ]);
          }

          await tx
            .update(stockTransferDiscrepancies)
            .set({
              status: data.action,
              resolutionNote: data.resolutionNote.trim(),
              resolvedBy: actorName,
              resolvedByUserId: actorUserId,
              resolvedAt: now,
            })
            .where(eq(stockTransferDiscrepancies.id, lockedDisc.id));

          const remainingOpen = await tx
            .select({
              id: stockTransferDiscrepancies.id,
              discrepancyType: stockTransferDiscrepancies.discrepancyType,
              exposureCents: stockTransferDiscrepancies.exposureCents,
            })
            .from(stockTransferDiscrepancies)
            .where(
              and(
                eq(stockTransferDiscrepancies.transferId, lockedTransfer.id),
                eq(stockTransferDiscrepancies.status, "open")
              )
            );

          const openCount = remainingOpen.length;
          const openExposureCents = remainingOpen.reduce(
            (sum, d) =>
              sum +
              (d.discrepancyType === "damaged_in_transit" || d.discrepancyType === "short_in_transit"
                ? Number(d.exposureCents ?? 0)
                : 0),
            0
          );

          await tx
            .update(stockTransfers)
            .set({
              discrepancyCount: openCount,
              shrinkExposureCents: openExposureCents,
              updatedAt: now,
            })
            .where(eq(stockTransfers.id, lockedTransfer.id));

          await tx.insert(auditLogs).values({
            actor: actorName,
            actorUserId,
            action: "transfer_discrepancy_resolved",
            entityType: "stock_transfer_discrepancy",
            entityId: lockedDisc.id,
            detailsJson: {
              transferId: lockedTransfer.id,
              transferNumber: lockedTransfer.transferNumber,
              discrepancyType: lockedDisc.discrepancyType,
              action: data.action,
              varianceUnits: lockedDisc.varianceUnits,
              recountedUnits: data.recountedUnits ?? null,
              appliedDelta,
              resolutionNote: data.resolutionNote.trim(),
              remainingOpenCount: openCount,
              remainingExposureCents: openExposureCents,
            },
          });

          const lowStockEval =
            data.action === "found_and_received" ||
            data.action === "written_off_transit_shrink" ||
            (data.action === "recounted" && appliedDelta !== 0)
              ? await evaluateLowStockAlertsForProductsTx(
                  tx,
                  [lockedDisc.productId],
                  "transfer",
                  lockedTransfer.transferNumber
                )
              : null;

          const detail = await loadTransferDetail(tx, lockedTransfer.id);
          const updatedDisc = detail?.discrepancies.find((d) => d.id === lockedDisc.id) ?? null;
          return {
            errorStatus: null,
            discrepancy: updatedDisc,
            detail: detail!,
            lowStockEval,
            resolvedAction: data.action,
            appliedDelta,
          };
        });
      } catch (err) {
        if (err instanceof TransferHttpError) {
          return reply.status(err.statusCode).send({ error: err.message });
        }
        throw err;
      }

      if (outcome.errorStatus) {
        return reply.status(outcome.errorStatus).send({ error: outcome.error });
      }

      if (outcome.lowStockEval && outcome.detail) {
        const nowIso = new Date().toISOString();
        const isDestUpdate =
          outcome.resolvedAction === "found_and_received" ||
          outcome.resolvedAction === "recounted";
        for (const snap of outcome.lowStockEval.stockSnapshots) {
          emitStockUpdated({
            productId: snap.productId,
            sku: snap.sku,
            productName: snap.productName,
            unitMode: snap.unitMode,
            qtyDelta: isDestUpdate ? (outcome.appliedDelta ?? 0) : 0,
            newStockUnits: snap.currentStockUnits,
            reorderPointUnits: snap.reorderPointUnits,
            locationId: isDestUpdate
              ? outcome.detail.transfer.destinationLocationId
              : outcome.detail.transfer.sourceLocationId,
            locationCode: isDestUpdate
              ? (outcome.detail.transfer.destinationLocationCode ?? null)
              : (outcome.detail.transfer.sourceLocationCode ?? null),
            triggerSource: "transfer",
            triggerRef: outcome.detail.transfer.transferNumber,
            timestamp: nowIso,
          });
        }
        publishLowStockEvalEvents(outcome.lowStockEval);
      }

      return {
        discrepancy: outcome.discrepancy,
        ...outcome.detail,
      };
    }
  );

  // 11. Hard-Gated Stock Transfer Close (Owner & Manager only; 409 if any discrepancy remains open)
  app.post("/api/transfers/:id/close", { preHandler: managerRoles }, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!UuidSchema.safeParse(id).success) {
      return reply.status(400).send({ error: "Invalid stock transfer ID format." });
    }
    const actorName = req.authUser!.fullName;
    const actorUserId = req.authUser!.id;

    const outcome = await db.transaction(async (tx) => {
      const [lockedTransfer] = await tx
        .select()
        .from(stockTransfers)
        .where(eq(stockTransfers.id, id))
        .for("update");
      if (!lockedTransfer) {
        return { errorStatus: 404 as const, error: "Stock transfer not found." };
      }
      if (
        lockedTransfer.status !== "discrepancy_hold" &&
        lockedTransfer.status !== "partially_received"
      ) {
        return {
          errorStatus: 409 as const,
          error: `Cannot close transfer in "${lockedTransfer.status}" status.`,
        };
      }

      const openDiscs = await tx
        .select({
          id: stockTransferDiscrepancies.id,
          exposureCents: stockTransferDiscrepancies.exposureCents,
        })
        .from(stockTransferDiscrepancies)
        .where(
          and(
            eq(stockTransferDiscrepancies.transferId, id),
            eq(stockTransferDiscrepancies.status, "open")
          )
        )
        .for("update");

      if (openDiscs.length > 0) {
        const openExposure = openDiscs.reduce((s, d) => s + Number(d.exposureCents ?? 0), 0);
        return {
          errorStatus: 409 as const,
          error: `Transfer close blocked: ${openDiscs.length} open transit discrepancy(ies) remain unresolved ($${(openExposure / 100).toFixed(2)} USD exposure).`,
        };
      }

      const now = new Date();
      await tx
        .update(stockTransfers)
        .set({
          status: "closed",
          discrepancyCount: 0,
          shrinkExposureCents: 0,
          closedBy: actorName,
          closedByUserId: actorUserId,
          closedAt: now,
          updatedAt: now,
        })
        .where(eq(stockTransfers.id, lockedTransfer.id));

      await tx.insert(auditLogs).values({
        actor: actorName,
        actorUserId,
        action: "transfer_close",
        entityType: "stock_transfer",
        entityId: lockedTransfer.id,
        detailsJson: {
          transferNumber: lockedTransfer.transferNumber,
          previousStatus: lockedTransfer.status,
        },
      });

      const detail = await loadTransferDetail(tx, lockedTransfer.id);
      return { errorStatus: null, detail: detail! };
    });

    if (outcome.errorStatus) {
      return reply.status(outcome.errorStatus).send({ error: outcome.error });
    }
    return outcome.detail;
  });
}
