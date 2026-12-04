import type { UnitMode } from "./dtos.js";
import { computeInventoryValueCents } from "./money.js";

export type LowStockSeverity = "out_of_stock" | "critical" | "low";

export type LowStockAlertStatus = "open" | "acknowledged" | "po_created" | "resolved" | "snoozed";

export interface LowStockEvalInput {
  currentStockUnits: number;
  reorderPointUnits: number;
  safetyStockUnits?: number | null;
  targetStockUnits?: number | null;
  caseQty: number;
  moqCases?: number | null;
  unitCostCents: number;
  unitMode?: UnitMode | string | null;
}

export interface LowStockEvalResult {
  shouldAlert: boolean;
  severity: LowStockSeverity | null;
  suggestedOrderCases: number;
  estimatedOrderCostCents: number;
  deficitUnits: number;
}

/**
 * Pure deterministic low-stock classifier and suggested-order calculator.
 * Uses computeInventoryValueCents so weight_g and volume_ml SKUs scale per-kg/per-L accurately.
 */
export function classifyLowStockAlert(input: LowStockEvalInput): LowStockEvalResult {
  const reorderPointUnits = Math.max(0, Math.round(input.reorderPointUnits));
  const currentStockUnits = input.currentStockUnits;

  if (currentStockUnits > reorderPointUnits) {
    return {
      shouldAlert: false,
      severity: null,
      suggestedOrderCases: 0,
      estimatedOrderCostCents: 0,
      deficitUnits: 0,
    };
  }

  const safetyStockUnits = Math.max(0, Math.round(input.safetyStockUnits ?? 0));
  const criticalThreshold = Math.max(
    1,
    safetyStockUnits > 0 ? safetyStockUnits : Math.floor(reorderPointUnits * 0.4)
  );

  const severity: LowStockSeverity =
    currentStockUnits <= 0
      ? "out_of_stock"
      : currentStockUnits <= criticalThreshold
        ? "critical"
        : "low";

  const effectiveCaseQty = Math.max(1, Math.round(input.caseQty));
  const targetStock = Math.max(
    reorderPointUnits + effectiveCaseQty,
    input.targetStockUnits != null && Number.isFinite(input.targetStockUnits)
      ? Math.round(input.targetStockUnits)
      : reorderPointUnits * 2
  );
  const deficitUnits = Math.max(1, Math.round(targetStock - Math.max(0, currentStockUnits)));
  const effectiveMoq = input.moqCases != null && input.moqCases >= 1 ? Math.round(input.moqCases) : 1;
  const suggestedOrderCases = Math.max(effectiveMoq, Math.ceil(deficitUnits / effectiveCaseQty));
  const estimatedOrderCostCents = computeInventoryValueCents(
    suggestedOrderCases * effectiveCaseQty,
    Math.max(0, Math.round(input.unitCostCents)),
    input.unitMode ?? "each"
  );

  return {
    shouldAlert: true,
    severity,
    suggestedOrderCases,
    estimatedOrderCostCents,
    deficitUnits,
  };
}
