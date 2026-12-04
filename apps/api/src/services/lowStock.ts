import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import {
  classifyLowStockAlert,
  unitCostDivisor,
  type LiveLowStockEventDto,
  type LiveLowStockResolvedEventDto,
  type LowStockAlertStatus,
  type LowStockSeverity,
  type LowStockTriggerSource,
  type UnitMode,
} from "@supermarket/shared";
import {
  analyticsDemandForecasts,
  lowStockAlerts,
  products,
  supplierProducts,
  suppliers,
  type db as dbClient,
} from "../db/index.js";
import { emitLowStockAlert, emitLowStockResolved } from "../lib/liveEvents.js";
import { getLiveStockForProductsTx } from "../lib/stockLedger.js";

type DbOrTx = Pick<typeof dbClient, "execute" | "select" | "update" | "insert">;

export interface LowStockProductSnapshot {
  productId: string;
  sku: string;
  productName: string;
  unitMode: UnitMode;
  currentStockUnits: number;
  reorderPointUnits: number;
}

export interface LowStockEvaluationResult {
  triggered: LiveLowStockEventDto[];
  resolved: LiveLowStockResolvedEventDto[];
  stockSnapshots: LowStockProductSnapshot[];
  lowStockAlertsTriggered: number;
  resolvedCount: number;
}

const DEFAULT_REORDER_POINT_UNITS = 12;

function normalizeUnitMode(mode: string | null | undefined): UnitMode {
  if (mode === "weight_g" || mode === "volume_ml") return mode;
  return "each";
}

function severityRank(severity: string | null | undefined): number {
  if (severity === "out_of_stock") return 3;
  if (severity === "critical") return 2;
  if (severity === "low") return 1;
  return 0;
}

function isLowStockAlertStatus(value: string): value is LowStockAlertStatus {
  return (
    value === "open" ||
    value === "acknowledged" ||
    value === "po_created" ||
    value === "resolved" ||
    value === "snoozed"
  );
}

/**
 * Evaluates live inventory against effective reorder points for the given product IDs inside an open transaction,
 * upserting/escalating active low_stock_alerts rows and auto-resolving any alert whose stock exceeds ROP.
 */
export async function evaluateLowStockAlertsForProductsTx(
  tx: DbOrTx,
  productIds: string[],
  triggerSource: LowStockTriggerSource,
  triggerRef?: string | null
): Promise<LowStockEvaluationResult> {
  const uniqueIds = Array.from(new Set(productIds.filter((id) => Boolean(id)))).sort();
  if (uniqueIds.length === 0) {
    return {
      triggered: [],
      resolved: [],
      stockSnapshots: [],
      lowStockAlertsTriggered: 0,
      resolvedCount: 0,
    };
  }

  const liveStockMap = await getLiveStockForProductsTx(tx, uniqueIds);

  const productRows = await tx
    .select({
      id: products.id,
      sku: products.sku,
      name: products.name,
      unitMode: products.unitMode,
      avgCostCents: products.avgCostCents,
      reorderPointUnits: products.reorderPointUnits,
      targetStockUnits: products.targetStockUnits,
      active: products.active,
    })
    .from(products)
    .where(inArray(products.id, uniqueIds))
    .orderBy(asc(products.id));

  if (productRows.length === 0) {
    return {
      triggered: [],
      resolved: [],
      stockSnapshots: [],
      lowStockAlertsTriggered: 0,
      resolvedCount: 0,
    };
  }

  const forecastRows = await tx
    .select({
      productId: analyticsDemandForecasts.productId,
      reorderPointUnits: analyticsDemandForecasts.reorderPointUnits,
      safetyStockUnits: analyticsDemandForecasts.safetyStockUnits,
      caseQty: analyticsDemandForecasts.caseQty,
    })
    .from(analyticsDemandForecasts)
    .where(inArray(analyticsDemandForecasts.productId, uniqueIds));

  const forecastMap = new Map(forecastRows.map((row) => [row.productId, row]));

  const supplierRows = await tx
    .select({
      productId: supplierProducts.productId,
      supplierId: supplierProducts.supplierId,
      supplierName: suppliers.name,
      caseQty: supplierProducts.caseQty,
      caseCostCents: supplierProducts.caseCostCents,
      moqCases: supplierProducts.moqCases,
      isPrimary: supplierProducts.isPrimary,
    })
    .from(supplierProducts)
    .innerJoin(suppliers, eq(supplierProducts.supplierId, suppliers.id))
    .where(inArray(supplierProducts.productId, uniqueIds))
    .orderBy(desc(supplierProducts.isPrimary), asc(supplierProducts.id));

  const supplierMap = new Map<string, (typeof supplierRows)[number]>();
  for (const row of supplierRows) {
    if (!supplierMap.has(row.productId)) {
      supplierMap.set(row.productId, row);
    }
  }

  const existingActiveRows = await tx
    .select()
    .from(lowStockAlerts)
    .where(
      and(
        inArray(lowStockAlerts.productId, uniqueIds),
        sql`${lowStockAlerts.status} IN ('open', 'acknowledged', 'po_created')`
      )
    )
    .orderBy(asc(lowStockAlerts.productId))
    .for("update");

  const activeAlertMap = new Map(existingActiveRows.map((row) => [row.productId, row]));

  const triggered: LiveLowStockEventDto[] = [];
  const resolved: LiveLowStockResolvedEventDto[] = [];
  const stockSnapshots: LowStockProductSnapshot[] = [];
  const now = new Date();
  const normalizedRef = triggerRef ?? null;

  for (const prod of productRows) {
    const unitMode = normalizeUnitMode(prod.unitMode);
    const currentStockUnits = liveStockMap.get(prod.id) ?? 0;
    const forecast = forecastMap.get(prod.id);
    const sup = supplierMap.get(prod.id);

    const effectiveRop = Math.max(
      0,
      Math.round(
        prod.reorderPointUnits ?? forecast?.reorderPointUnits ?? DEFAULT_REORDER_POINT_UNITS
      )
    );
    const effectiveSafety = Math.max(0, Math.round(forecast?.safetyStockUnits ?? 0));
    const effectiveCaseQty = Math.max(1, sup?.caseQty ?? forecast?.caseQty ?? 1);
    const effectiveMoqCases = Math.max(1, sup?.moqCases ?? 1);
    const unitCostCents =
      prod.avgCostCents > 0
        ? prod.avgCostCents
        : sup && sup.caseCostCents > 0
          ? Math.round((sup.caseCostCents * unitCostDivisor(unitMode)) / effectiveCaseQty)
          : 0;

    stockSnapshots.push({
      productId: prod.id,
      sku: prod.sku,
      productName: prod.name,
      unitMode,
      currentStockUnits,
      reorderPointUnits: effectiveRop,
    });

    const evalResult = classifyLowStockAlert({
      currentStockUnits,
      reorderPointUnits: effectiveRop,
      safetyStockUnits: effectiveSafety,
      targetStockUnits: prod.targetStockUnits,
      caseQty: effectiveCaseQty,
      moqCases: effectiveMoqCases,
      unitCostCents,
      unitMode,
    });

    const existing = activeAlertMap.get(prod.id);

    if (!evalResult.shouldAlert || evalResult.severity === null) {
      if (existing) {
        await tx
          .update(lowStockAlerts)
          .set({
            status: "resolved",
            currentStockUnits,
            reorderPointUnits: effectiveRop,
            resolvedAt: now,
            updatedAt: now,
          })
          .where(eq(lowStockAlerts.id, existing.id));

        const resolvedIso = now.toISOString();
        resolved.push({
          alertId: existing.id,
          productId: prod.id,
          sku: prod.sku,
          productName: prod.name,
          currentStockUnits,
          reorderPointUnits: effectiveRop,
          triggerSource,
          triggerRef: normalizedRef,
          resolvedAt: resolvedIso,
          timestamp: resolvedIso,
        });
      }
      continue;
    }

    if (!prod.active) {
      continue;
    }

    const nextSeverity: LowStockSeverity = evalResult.severity;
    const effectiveSupplierId = sup?.supplierId ?? existing?.supplierId ?? null;

    if (existing) {
      const escalated = severityRank(nextSeverity) > severityRank(existing.severity);
      const stockDropped = currentStockUnits < existing.currentStockUnits;
      const existingStatus: LowStockAlertStatus = isLowStockAlertStatus(existing.status)
        ? existing.status
        : "open";
      const nextStatus: LowStockAlertStatus =
        escalated && existingStatus === "acknowledged" ? "open" : existingStatus;

      await tx
        .update(lowStockAlerts)
        .set({
          supplierId: effectiveSupplierId,
          severity: nextSeverity,
          status: nextStatus,
          currentStockUnits,
          reorderPointUnits: effectiveRop,
          suggestedOrderCases: evalResult.suggestedOrderCases,
          estimatedOrderCostCents: evalResult.estimatedOrderCostCents,
          triggerSource: escalated || stockDropped ? triggerSource : existing.triggerSource,
          triggerRef: escalated || stockDropped ? normalizedRef : existing.triggerRef,
          acknowledgedBy: nextStatus === "open" ? null : existing.acknowledgedBy,
          updatedAt: now,
        })
        .where(eq(lowStockAlerts.id, existing.id));

      if (escalated || (existingStatus === "open" && stockDropped)) {
        triggered.push({
          alertId: existing.id,
          productId: prod.id,
          sku: prod.sku,
          productName: prod.name,
          unitMode,
          severity: nextSeverity,
          status: nextStatus,
          currentStockUnits,
          reorderPointUnits: effectiveRop,
          suggestedOrderCases: evalResult.suggestedOrderCases,
          estimatedOrderCostCents: evalResult.estimatedOrderCostCents,
          supplierId: effectiveSupplierId,
          supplierName: sup?.supplierName ?? null,
          triggerSource,
          triggerRef: normalizedRef,
          timestamp: now.toISOString(),
        });
      }
      continue;
    }

    const [upserted] = await tx
      .insert(lowStockAlerts)
      .values({
        productId: prod.id,
        supplierId: effectiveSupplierId,
        severity: nextSeverity,
        status: "open",
        currentStockUnits,
        reorderPointUnits: effectiveRop,
        suggestedOrderCases: evalResult.suggestedOrderCases,
        estimatedOrderCostCents: evalResult.estimatedOrderCostCents,
        triggerSource,
        triggerRef: normalizedRef,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: lowStockAlerts.productId,
        targetWhere: sql`${lowStockAlerts.status} IN ('open', 'acknowledged', 'po_created')`,
        set: {
          supplierId: effectiveSupplierId,
          severity: nextSeverity,
          currentStockUnits,
          reorderPointUnits: effectiveRop,
          suggestedOrderCases: evalResult.suggestedOrderCases,
          estimatedOrderCostCents: evalResult.estimatedOrderCostCents,
          triggerSource,
          triggerRef: normalizedRef,
          updatedAt: now,
        },
      })
      .returning({
        id: lowStockAlerts.id,
        status: lowStockAlerts.status,
      });

    if (upserted) {
      const alertStatus: LowStockAlertStatus = isLowStockAlertStatus(upserted.status)
        ? upserted.status
        : "open";
      triggered.push({
        alertId: upserted.id,
        productId: prod.id,
        sku: prod.sku,
        productName: prod.name,
        unitMode,
        severity: nextSeverity,
        status: alertStatus,
        currentStockUnits,
        reorderPointUnits: effectiveRop,
        suggestedOrderCases: evalResult.suggestedOrderCases,
        estimatedOrderCostCents: evalResult.estimatedOrderCostCents,
        supplierId: effectiveSupplierId,
        supplierName: sup?.supplierName ?? null,
        triggerSource,
        triggerRef: normalizedRef,
        timestamp: now.toISOString(),
      });
    }
  }

  return {
    triggered,
    resolved,
    stockSnapshots,
    lowStockAlertsTriggered: triggered.length,
    resolvedCount: resolved.length,
  };
}

/**
 * Emits low_stock_alert and low_stock_resolved events onto liveStockEvents.
 * Call strictly AFTER the enclosing database transaction commits.
 */
export function publishLowStockEvalEvents(evalResult: LowStockEvaluationResult): void {
  for (const alertEvt of evalResult.triggered) {
    emitLowStockAlert(alertEvt);
  }
  for (const resolvedEvt of evalResult.resolved) {
    emitLowStockResolved(resolvedEvt);
  }
}
