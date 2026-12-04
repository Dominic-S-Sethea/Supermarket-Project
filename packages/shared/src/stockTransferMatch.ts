import type { UnitMode } from "./dtos.js";
import { computeInventoryValueCents } from "./money.js";

/**
 * Pure, browser-safe Multi-Location Stock Transfer receiving discrepancy engine.
 * Zero Node.js or Zod runtime dependencies.
 * Guarantees zero double-counting between damaged-in-transit and short-in-transit units.
 */

export type TransferDiscrepancyType =
  | "short_in_transit"
  | "over_received_in_transit"
  | "damaged_in_transit";

export interface TransferLineMatchInput {
  lineId?: string;
  productId: string;
  sku?: string;
  productName?: string;
  dispatchedUnits: number;
  receivedUnits: number;
  damagedUnits?: number;
  unitCostCents: number;
  unitMode?: UnitMode | string | null;
}

export interface TransferDiscrepancyResult {
  lineId: string | null;
  productId: string;
  discrepancyType: TransferDiscrepancyType;
  varianceUnits: number;
  dispatchedUnits: number;
  receivedUnits: number;
  damagedUnits: number;
  unitCostCents: number;
  exposureCents: number;
  message: string;
}

export interface TransferReceiptMatchResult {
  transferStatus: "received_clean" | "discrepancy_hold";
  canClose: boolean;
  discrepancyCount: number;
  shrinkExposureCents: number;
  discrepancies: TransferDiscrepancyResult[];
}

function toSafeNonNegInt(val: number | undefined | null): number {
  if (typeof val !== "number" || !Number.isFinite(val)) return 0;
  return Math.max(0, Math.round(val));
}

/**
 * Evaluate blind-received transfer quantities against dispatched units per SKU.
 * - `damagedUnits > 0` emits `damaged_in_transit` for `damagedUnits`.
 * - `accountedUnits = receivedUnits + damagedUnits`.
 * - `accountedUnits < dispatchedUnits` emits `short_in_transit` for `dispatchedUnits - accountedUnits`.
 * - `accountedUnits > dispatchedUnits` emits `over_received_in_transit` (0 shrink exposure, blocks close for recount).
 */
export function evaluateTransferReceipt(
  lines: readonly TransferLineMatchInput[]
): TransferReceiptMatchResult {
  const discrepancies: TransferDiscrepancyResult[] = [];

  for (const line of lines) {
    const dispatchedUnits = toSafeNonNegInt(line.dispatchedUnits);
    const receivedUnits = toSafeNonNegInt(line.receivedUnits);
    const damagedUnits = toSafeNonNegInt(line.damagedUnits);
    const unitCostCents = toSafeNonNegInt(line.unitCostCents);
    const unitMode = line.unitMode ?? "each";
    const label = line.sku || line.productName || line.productId;
    const lineId = line.lineId ?? null;

    if (damagedUnits > 0) {
      const exposureCents = computeInventoryValueCents(damagedUnits, unitCostCents, unitMode);
      discrepancies.push({
        lineId,
        productId: line.productId,
        discrepancyType: "damaged_in_transit",
        varianceUnits: damagedUnits,
        dispatchedUnits,
        receivedUnits,
        damagedUnits,
        unitCostCents,
        exposureCents,
        message: `${label}: ${damagedUnits} units arrived damaged in transit.`,
      });
    }

    const accountedUnits = receivedUnits + damagedUnits;
    if (accountedUnits < dispatchedUnits) {
      const missingUnits = dispatchedUnits - accountedUnits;
      const exposureCents = computeInventoryValueCents(missingUnits, unitCostCents, unitMode);
      discrepancies.push({
        lineId,
        productId: line.productId,
        discrepancyType: "short_in_transit",
        varianceUnits: missingUnits,
        dispatchedUnits,
        receivedUnits,
        damagedUnits,
        unitCostCents,
        exposureCents,
        message: `${label}: short ${missingUnits} units in transit (dispatched ${dispatchedUnits}, received ${receivedUnits}, damaged ${damagedUnits}).`,
      });
    } else if (accountedUnits > dispatchedUnits) {
      const overUnits = accountedUnits - dispatchedUnits;
      discrepancies.push({
        lineId,
        productId: line.productId,
        discrepancyType: "over_received_in_transit",
        varianceUnits: overUnits,
        dispatchedUnits,
        receivedUnits,
        damagedUnits,
        unitCostCents,
        exposureCents: 0,
        message: `${label}: accounted ${accountedUnits} units (received ${receivedUnits}, damaged ${damagedUnits}) exceeds dispatched ${dispatchedUnits} by ${overUnits} units (recount required).`,
      });
    }
  }

  let shrinkExposureCents = 0;
  for (const disc of discrepancies) {
    if (disc.discrepancyType === "damaged_in_transit" || disc.discrepancyType === "short_in_transit") {
      shrinkExposureCents += disc.exposureCents;
    }
  }

  const discrepancyCount = discrepancies.length;
  return {
    transferStatus: discrepancyCount > 0 ? "discrepancy_hold" : "received_clean",
    canClose: discrepancyCount === 0,
    discrepancyCount,
    shrinkExposureCents,
    discrepancies,
  };
}
