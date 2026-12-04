import type { UnitMode } from "./dtos.js";
import { computeEffectiveUnitCostCents, computeInventoryValueCents } from "./money.js";

/**
 * Pure, browser-safe 3-way AP invoice matching engine (PO vs. GRN vs. Supplier Invoice).
 * Zero Node.js or Zod runtime dependencies.
 * All monetary amounts are integer cents; measured SKUs (weight_g / volume_ml) scale per 1,000 base units.
 */

export type ApDiscrepancyType =
  | "billed_exceeds_received"
  | "billed_exceeds_ordered"
  | "no_goods_received"
  | "price_overcharge"
  | "price_undercharge"
  | "unmatched_po_line"
  | "duplicate_billing"
  | "missing_po";

export type ApDiscrepancySeverity = "blocking" | "warning";

export type ApLineMatchStatus =
  | "matched"
  | "qty_mismatch"
  | "price_mismatch"
  | "qty_and_price_mismatch"
  | "unmatched_po_line"
  | "no_grn_receipt";

export interface ThreeWayMatchPoLineInput {
  productId: string;
  poOrderedUnits: number;
  poUnitCostCents: number;
  /** Cumulative billable base units received across all GRNs on the PO (paid_cases * case_qty + loose_units). */
  grnReceivedUnits: number;
  /** Cumulative units already invoiced across other non-rejected AP invoices on the PO. */
  priorInvoicedUnits?: number;
  unitMode?: UnitMode | string | null;
}

export interface ThreeWayMatchLineInput {
  lineId?: string;
  lineIndex?: number;
  productId: string;
  sku?: string;
  productName?: string;
  invoicedQtyUnits: number;
  invoicedUnitCostCents: number;
  lineTotalCents?: number;
  unitMode?: UnitMode | string | null;
}

export interface ThreeWayMatchInput {
  hasPo: boolean;
  totalBilledCents?: number;
  poLines: ThreeWayMatchPoLineInput[];
  lines: ThreeWayMatchLineInput[];
  /** Relative unit price tolerance in basis points (default: 100 = 1.00%). */
  priceToleranceBp?: number;
  /** Minimum absolute unit price tolerance in cents (default: 2c). */
  priceToleranceMinCents?: number;
}

export interface ThreeWayMatchDiscrepancy {
  lineIndex: number | null;
  lineId: string | null;
  productId: string | null;
  discrepancyType: ApDiscrepancyType;
  severity: ApDiscrepancySeverity;
  poOrderedUnits: number;
  grnReceivedUnits: number;
  priorInvoicedUnits: number;
  invoicedUnits: number;
  poUnitCostCents: number;
  invoicedUnitCostCents: number;
  exposureCents: number;
  message: string;
}

export interface ThreeWayMatchLineResult {
  lineIndex: number;
  lineId: string | null;
  productId: string;
  unitMode: UnitMode | string;
  poOrderedUnits: number;
  grnReceivedUnits: number;
  priorInvoicedUnits: number;
  invoicedQtyUnits: number;
  matchedUnits: number;
  poUnitCostCents: number;
  invoicedUnitCostCents: number;
  lineTotalCents: number;
  lineMatchStatus: ApLineMatchStatus;
  discrepancies: ThreeWayMatchDiscrepancy[];
}

export interface ThreeWayMatchResult {
  matchStatus: "matched" | "discrepancy_hold";
  paymentStatus: "pending_review" | "blocked_discrepancy";
  totalBilledCents: number;
  blockingCount: number;
  warningCount: number;
  discrepancyCount: number;
  discrepancyExposureCents: number;
  lineResults: ThreeWayMatchLineResult[];
  discrepancies: ThreeWayMatchDiscrepancy[];
}

function toSafeNonNegInt(val: number | undefined | null): number {
  if (typeof val !== "number" || !Number.isFinite(val)) return 0;
  return Math.max(0, Math.round(val));
}

function resolveLineTotalCents(line: ThreeWayMatchLineInput, unitMode: UnitMode | string): number {
  if (typeof line.lineTotalCents === "number" && Number.isFinite(line.lineTotalCents)) {
    return Math.max(0, Math.round(line.lineTotalCents));
  }
  return computeInventoryValueCents(
    toSafeNonNegInt(line.invoicedQtyUnits),
    toSafeNonNegInt(line.invoicedUnitCostCents),
    unitMode
  );
}

/**
 * Evaluate deterministic 3-way AP matching across PO ordered qty/cost, cumulative GRN receipts,
 * cumulative prior non-rejected AP invoices, and current supplier invoice lines.
 * Guarantees zero double-counting between quantity excess and unit price overcharges.
 */
export function evaluateThreeWayMatch(input: ThreeWayMatchInput): ThreeWayMatchResult {
  const priceToleranceBp =
    typeof input.priceToleranceBp === "number" && Number.isFinite(input.priceToleranceBp)
      ? Math.max(0, input.priceToleranceBp)
      : 100;
  const priceToleranceMinCents =
    typeof input.priceToleranceMinCents === "number" && Number.isFinite(input.priceToleranceMinCents)
      ? Math.max(0, Math.round(input.priceToleranceMinCents))
      : 2;

  const computedLinesTotal = input.lines.reduce((sum, l) => {
    const mode = l.unitMode ?? "each";
    return sum + resolveLineTotalCents(l, mode);
  }, 0);

  const totalBilledCents =
    typeof input.totalBilledCents === "number" && Number.isFinite(input.totalBilledCents)
      ? Math.max(0, Math.round(input.totalBilledCents))
      : computedLinesTotal;

  if (!input.hasPo) {
    const missingPoDisc: ThreeWayMatchDiscrepancy = {
      lineIndex: null,
      lineId: null,
      productId: null,
      discrepancyType: "missing_po",
      severity: "blocking",
      poOrderedUnits: 0,
      grnReceivedUnits: 0,
      priorInvoicedUnits: 0,
      invoicedUnits: input.lines.reduce((s, l) => s + toSafeNonNegInt(l.invoicedQtyUnits), 0),
      poUnitCostCents: 0,
      invoicedUnitCostCents: 0,
      exposureCents: totalBilledCents,
      message: "Supplier invoice has no linked Purchase Order; finance authorization or PO linkage required.",
    };

    const lineResults: ThreeWayMatchLineResult[] = input.lines.map((line, idx) => {
      const unitMode = line.unitMode ?? "each";
      const invoicedQtyUnits = toSafeNonNegInt(line.invoicedQtyUnits);
      const invoicedUnitCostCents = toSafeNonNegInt(line.invoicedUnitCostCents);
      return {
        lineIndex: line.lineIndex ?? idx,
        lineId: line.lineId ?? null,
        productId: line.productId,
        unitMode,
        poOrderedUnits: 0,
        grnReceivedUnits: 0,
        priorInvoicedUnits: 0,
        invoicedQtyUnits,
        matchedUnits: 0,
        poUnitCostCents: 0,
        invoicedUnitCostCents,
        lineTotalCents: resolveLineTotalCents(line, unitMode),
        lineMatchStatus: "unmatched_po_line",
        discrepancies: [],
      };
    });

    return {
      matchStatus: "discrepancy_hold",
      paymentStatus: "blocked_discrepancy",
      totalBilledCents,
      blockingCount: 1,
      warningCount: 0,
      discrepancyCount: 1,
      discrepancyExposureCents: totalBilledCents,
      lineResults,
      discrepancies: [missingPoDisc],
    };
  }

  const poLineMap = new Map<string, ThreeWayMatchPoLineInput>();
  const runningPriorInvoicedMap = new Map<string, number>();
  for (const pl of input.poLines) {
    poLineMap.set(pl.productId, pl);
    runningPriorInvoicedMap.set(pl.productId, toSafeNonNegInt(pl.priorInvoicedUnits));
  }

  const allDiscrepancies: ThreeWayMatchDiscrepancy[] = [];
  const lineResults: ThreeWayMatchLineResult[] = [];

  for (let idx = 0; idx < input.lines.length; idx++) {
    const line = input.lines[idx];
    const lineIndex = line.lineIndex ?? idx;
    const lineId = line.lineId ?? null;
    const poLine = poLineMap.get(line.productId);
    const unitMode = line.unitMode ?? poLine?.unitMode ?? "each";
    const invoicedQtyUnits = toSafeNonNegInt(line.invoicedQtyUnits);
    const invoicedUnitCostCents = toSafeNonNegInt(line.invoicedUnitCostCents);
    const expectedLineTotalCents = computeInventoryValueCents(
      invoicedQtyUnits,
      invoicedUnitCostCents,
      unitMode
    );
    const hasExplicitLineTotal =
      typeof line.lineTotalCents === "number" && Number.isFinite(line.lineTotalCents);
    const lineTotalCents = resolveLineTotalCents(line, unitMode);
    const lineTotalOvercharge =
      hasExplicitLineTotal && lineTotalCents > expectedLineTotalCents + 1;
    const effectiveInvoicedUnitCostCents =
      hasExplicitLineTotal &&
      invoicedQtyUnits > 0 &&
      Math.abs(lineTotalCents - expectedLineTotalCents) > 1
        ? computeEffectiveUnitCostCents(lineTotalCents, invoicedQtyUnits, 0, unitMode)
        : invoicedUnitCostCents;
    const label = line.sku || line.productName || line.productId;

    if (!poLine) {
      const disc: ThreeWayMatchDiscrepancy = {
        lineIndex,
        lineId,
        productId: line.productId,
        discrepancyType: "unmatched_po_line",
        severity: "blocking",
        poOrderedUnits: 0,
        grnReceivedUnits: 0,
        priorInvoicedUnits: 0,
        invoicedUnits: invoicedQtyUnits,
        poUnitCostCents: 0,
        invoicedUnitCostCents,
        exposureCents: lineTotalCents,
        message: `${label}: billed ${invoicedQtyUnits} units not present on linked Purchase Order.`,
      };
      allDiscrepancies.push(disc);
      lineResults.push({
        lineIndex,
        lineId,
        productId: line.productId,
        unitMode,
        poOrderedUnits: 0,
        grnReceivedUnits: 0,
        priorInvoicedUnits: 0,
        invoicedQtyUnits,
        matchedUnits: 0,
        poUnitCostCents: 0,
        invoicedUnitCostCents,
        lineTotalCents,
        lineMatchStatus: "unmatched_po_line",
        discrepancies: [disc],
      });
      continue;
    }

    const poOrderedUnits = toSafeNonNegInt(poLine.poOrderedUnits);
    const poUnitCostCents = toSafeNonNegInt(poLine.poUnitCostCents);
    const grnReceivedUnits = toSafeNonNegInt(poLine.grnReceivedUnits);
    const priorInvoicedUnits = runningPriorInvoicedMap.get(line.productId) ?? 0;
    const cumulativeInvoicedUnits = priorInvoicedUnits + invoicedQtyUnits;
    runningPriorInvoicedMap.set(line.productId, cumulativeInvoicedUnits);

    const lineDiscrepancies: ThreeWayMatchDiscrepancy[] = [];
    let hasQtyMismatch = false;
    let hasPriceMismatch = false;

    // 1. Quantity verification against cumulative GRN receipts & PO ordered qty
    if (grnReceivedUnits === 0) {
      hasQtyMismatch = true;
      lineDiscrepancies.push({
        lineIndex,
        lineId,
        productId: line.productId,
        discrepancyType: "no_goods_received",
        severity: "blocking",
        poOrderedUnits,
        grnReceivedUnits,
        priorInvoicedUnits,
        invoicedUnits: invoicedQtyUnits,
        poUnitCostCents,
        invoicedUnitCostCents: effectiveInvoicedUnitCostCents,
        exposureCents: hasExplicitLineTotal
          ? lineTotalCents
          : computeInventoryValueCents(invoicedQtyUnits, effectiveInvoicedUnitCostCents, unitMode),
        message: `${label}: supplier billed ${invoicedQtyUnits} units with 0 GRN units received at dock.`,
      });
    } else if (cumulativeInvoicedUnits > grnReceivedUnits) {
      hasQtyMismatch = true;
      const excessOverReceived = Math.min(invoicedQtyUnits, cumulativeInvoicedUnits - grnReceivedUnits);
      const discType: ApDiscrepancyType =
        priorInvoicedUnits >= grnReceivedUnits ? "duplicate_billing" : "billed_exceeds_received";
      const excessExposureCents =
        hasExplicitLineTotal && invoicedQtyUnits > 0
          ? excessOverReceived === invoicedQtyUnits
            ? lineTotalCents
            : Math.round((lineTotalCents * excessOverReceived) / invoicedQtyUnits)
          : computeInventoryValueCents(excessOverReceived, effectiveInvoicedUnitCostCents, unitMode);
      lineDiscrepancies.push({
        lineIndex,
        lineId,
        productId: line.productId,
        discrepancyType: discType,
        severity: "blocking",
        poOrderedUnits,
        grnReceivedUnits,
        priorInvoicedUnits,
        invoicedUnits: invoicedQtyUnits,
        poUnitCostCents,
        invoicedUnitCostCents: effectiveInvoicedUnitCostCents,
        exposureCents: excessExposureCents,
        message:
          discType === "duplicate_billing"
            ? `${label}: duplicate billing of ${excessOverReceived} units (prior invoiced ${priorInvoicedUnits} already covers GRN ${grnReceivedUnits}).`
            : `${label}: cumulative invoiced ${cumulativeInvoicedUnits} units exceeds GRN received ${grnReceivedUnits} by ${excessOverReceived} units.`,
      });
    } else if (cumulativeInvoicedUnits > poOrderedUnits && grnReceivedUnits >= cumulativeInvoicedUnits) {
      hasQtyMismatch = true;
      const excessOverOrdered = Math.min(invoicedQtyUnits, cumulativeInvoicedUnits - poOrderedUnits);
      const excessExposureCents =
        hasExplicitLineTotal && invoicedQtyUnits > 0
          ? excessOverOrdered === invoicedQtyUnits
            ? lineTotalCents
            : Math.round((lineTotalCents * excessOverOrdered) / invoicedQtyUnits)
          : computeInventoryValueCents(excessOverOrdered, effectiveInvoicedUnitCostCents, unitMode);
      lineDiscrepancies.push({
        lineIndex,
        lineId,
        productId: line.productId,
        discrepancyType: "billed_exceeds_ordered",
        severity: "blocking",
        poOrderedUnits,
        grnReceivedUnits,
        priorInvoicedUnits,
        invoicedUnits: invoicedQtyUnits,
        poUnitCostCents,
        invoicedUnitCostCents: effectiveInvoicedUnitCostCents,
        exposureCents: excessExposureCents,
        message: `${label}: cumulative invoiced ${cumulativeInvoicedUnits} units exceeds PO ordered ${poOrderedUnits} by ${excessOverOrdered} units.`,
      });
    }

    // 2. Price verification strictly over matched (received & unbilled) units so qty overbilling and price variance never double-count
    const matchedUnits = Math.max(0, Math.min(invoicedQtyUnits, grnReceivedUnits - priorInvoicedUnits));
    const costDiff = effectiveInvoicedUnitCostCents - poUnitCostCents;
    const threshold = Math.max(
      priceToleranceMinCents,
      Math.round((poUnitCostCents * priceToleranceBp) / 10_000)
    );
    const poPriceMismatch = poUnitCostCents > 0 && Math.abs(costDiff) > threshold;

    if (grnReceivedUnits > 0 && (lineTotalOvercharge || poPriceMismatch)) {
      hasPriceMismatch = true;
      if (lineTotalOvercharge || costDiff > 0) {
        let poOverchargeExposure = 0;
        let lineTotalMatchedExposure = 0;
        if (invoicedQtyUnits === 0 && lineTotalOvercharge) {
          lineTotalMatchedExposure = Math.max(0, lineTotalCents - expectedLineTotalCents);
        } else if (matchedUnits > 0) {
          if (hasExplicitLineTotal && invoicedQtyUnits > 0) {
            const matchedBilledCents =
              matchedUnits === invoicedQtyUnits
                ? lineTotalCents
                : Math.round((lineTotalCents * matchedUnits) / invoicedQtyUnits);
            if (poUnitCostCents > 0) {
              const matchedPoCostCents = computeInventoryValueCents(
                matchedUnits,
                poUnitCostCents,
                unitMode
              );
              poOverchargeExposure = Math.max(0, matchedBilledCents - matchedPoCostCents);
            }
            if (lineTotalOvercharge) {
              const matchedExpectedLineCents =
                matchedUnits === invoicedQtyUnits
                  ? expectedLineTotalCents
                  : computeInventoryValueCents(matchedUnits, invoicedUnitCostCents, unitMode);
              lineTotalMatchedExposure = Math.max(0, matchedBilledCents - matchedExpectedLineCents);
            }
          } else if (costDiff > 0) {
            poOverchargeExposure = computeInventoryValueCents(matchedUnits, costDiff, unitMode);
          }
        }
        lineDiscrepancies.push({
          lineIndex,
          lineId,
          productId: line.productId,
          discrepancyType: "price_overcharge",
          severity: "blocking",
          poOrderedUnits,
          grnReceivedUnits,
          priorInvoicedUnits,
          invoicedUnits: invoicedQtyUnits,
          poUnitCostCents,
          invoicedUnitCostCents: effectiveInvoicedUnitCostCents,
          exposureCents: Math.max(poOverchargeExposure, lineTotalMatchedExposure),
          message:
            lineTotalOvercharge && costDiff <= threshold
              ? `${label}: billed line total ${lineTotalCents}c exceeds qty × unit cost ${expectedLineTotalCents}c (+${lineTotalCents - expectedLineTotalCents}c).`
              : `${label}: invoiced unit cost ${effectiveInvoicedUnitCostCents}c exceeds PO cost ${poUnitCostCents}c by +${costDiff}c across ${matchedUnits} matched units.`,
        });
      } else {
        lineDiscrepancies.push({
          lineIndex,
          lineId,
          productId: line.productId,
          discrepancyType: "price_undercharge",
          severity: "warning",
          poOrderedUnits,
          grnReceivedUnits,
          priorInvoicedUnits,
          invoicedUnits: invoicedQtyUnits,
          poUnitCostCents,
          invoicedUnitCostCents: effectiveInvoicedUnitCostCents,
          exposureCents: 0,
          message: `${label}: invoiced unit cost ${effectiveInvoicedUnitCostCents}c is below PO cost ${poUnitCostCents}c (${costDiff}c savings).`,
        });
      }
    }

    let lineMatchStatus: ApLineMatchStatus = "matched";
    if (grnReceivedUnits === 0) {
      lineMatchStatus = "no_grn_receipt";
    } else if (hasQtyMismatch && hasPriceMismatch) {
      lineMatchStatus = "qty_and_price_mismatch";
    } else if (hasQtyMismatch) {
      lineMatchStatus = "qty_mismatch";
    } else if (hasPriceMismatch) {
      lineMatchStatus = "price_mismatch";
    }

    allDiscrepancies.push(...lineDiscrepancies);
    lineResults.push({
      lineIndex,
      lineId,
      productId: line.productId,
      unitMode,
      poOrderedUnits,
      grnReceivedUnits,
      priorInvoicedUnits,
      invoicedQtyUnits,
      matchedUnits,
      poUnitCostCents,
      invoicedUnitCostCents,
      lineTotalCents,
      lineMatchStatus,
      discrepancies: lineDiscrepancies,
    });
  }

  let blockingCount = 0;
  let warningCount = 0;
  let discrepancyExposureCents = 0;
  for (const disc of allDiscrepancies) {
    if (disc.severity === "blocking") {
      blockingCount += 1;
      discrepancyExposureCents += disc.exposureCents;
    } else {
      warningCount += 1;
    }
  }

  return {
    matchStatus: blockingCount > 0 ? "discrepancy_hold" : "matched",
    paymentStatus: blockingCount > 0 ? "blocked_discrepancy" : "pending_review",
    totalBilledCents,
    blockingCount,
    warningCount,
    discrepancyCount: allDiscrepancies.length,
    discrepancyExposureCents,
    lineResults,
    discrepancies: allDiscrepancies,
  };
}
