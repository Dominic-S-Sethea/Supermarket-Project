import { describe, expect, it } from "vitest";
import { evaluateThreeWayMatch } from "../threeWayMatch.js";

const WATER_ID = "01950000-0000-7000-8000-000000000101";
const NOODLE_ID = "01950000-0000-7000-8000-000000000102";
const BEEF_ID = "01950000-0000-7000-8000-000000000103";

describe("3-Way AP Invoice Matching Engine (evaluateThreeWayMatch)", () => {
  it("flags 100 ordered / 90 received / 100 invoiced @ $1.00 as billed_exceeds_received ($10.00 exposure) with NO false price_overcharge", () => {
    const result = evaluateThreeWayMatch({
      hasPo: true,
      poLines: [
        {
          productId: WATER_ID,
          poOrderedUnits: 100,
          poUnitCostCents: 100,
          grnReceivedUnits: 90,
          priorInvoicedUnits: 0,
          unitMode: "each",
        },
      ],
      lines: [
        {
          lineIndex: 0,
          productId: WATER_ID,
          sku: "WTR-500",
          productName: "Mineral Water 500ml",
          invoicedQtyUnits: 100,
          invoicedUnitCostCents: 100,
          unitMode: "each",
        },
      ],
    });

    expect(result.matchStatus).toBe("discrepancy_hold");
    expect(result.paymentStatus).toBe("blocked_discrepancy");
    expect(result.totalBilledCents).toBe(10_000);
    expect(result.blockingCount).toBe(1);
    expect(result.warningCount).toBe(0);
    expect(result.discrepancyCount).toBe(1);
    expect(result.discrepancyExposureCents).toBe(1_000);
    expect(result.discrepancies).toHaveLength(1);
    expect(result.discrepancies[0]).toMatchObject({
      discrepancyType: "billed_exceeds_received",
      severity: "blocking",
      poOrderedUnits: 100,
      grnReceivedUnits: 90,
      invoicedUnits: 100,
      exposureCents: 1_000,
    });
    expect(result.discrepancies.some((d) => d.discrepancyType === "price_overcharge")).toBe(false);
    expect(result.lineResults[0]).toMatchObject({
      matchedUnits: 90,
      lineMatchStatus: "qty_mismatch",
    });
  });

  it("clears clean 3-way match (100 ordered / 100 received / 100 invoiced) to matched + pending_review", () => {
    const result = evaluateThreeWayMatch({
      hasPo: true,
      poLines: [
        {
          productId: WATER_ID,
          poOrderedUnits: 100,
          poUnitCostCents: 100,
          grnReceivedUnits: 100,
          priorInvoicedUnits: 0,
          unitMode: "each",
        },
      ],
      lines: [
        {
          productId: WATER_ID,
          sku: "WTR-500",
          invoicedQtyUnits: 100,
          invoicedUnitCostCents: 100,
        },
      ],
    });

    expect(result.matchStatus).toBe("matched");
    expect(result.paymentStatus).toBe("pending_review");
    expect(result.totalBilledCents).toBe(10_000);
    expect(result.blockingCount).toBe(0);
    expect(result.warningCount).toBe(0);
    expect(result.discrepancyCount).toBe(0);
    expect(result.discrepancyExposureCents).toBe(0);
    expect(result.lineResults[0]?.lineMatchStatus).toBe("matched");
    expect(result.lineResults[0]?.matchedUnits).toBe(100);
  });

  it("allows small rounding variance within 1% / 2c tolerance and blocks price_overcharge > 1%", () => {
    // Within 1% tolerance: PO 1000c, invoiced 1010c (diff = 10c == threshold 10c) -> matched
    const withinTol = evaluateThreeWayMatch({
      hasPo: true,
      poLines: [
        {
          productId: WATER_ID,
          poOrderedUnits: 50,
          poUnitCostCents: 1000,
          grnReceivedUnits: 50,
          unitMode: "each",
        },
      ],
      lines: [
        {
          productId: WATER_ID,
          invoicedQtyUnits: 50,
          invoicedUnitCostCents: 1010,
        },
      ],
    });
    expect(withinTol.matchStatus).toBe("matched");
    expect(withinTol.paymentStatus).toBe("pending_review");

    // Over 1% tolerance: PO 1000c, invoiced 1015c (diff = 15c > 10c) on 50 units -> 750c exposure
    const overcharge = evaluateThreeWayMatch({
      hasPo: true,
      poLines: [
        {
          productId: WATER_ID,
          poOrderedUnits: 50,
          poUnitCostCents: 1000,
          grnReceivedUnits: 50,
          unitMode: "each",
        },
      ],
      lines: [
        {
          productId: WATER_ID,
          sku: "WTR-CASE",
          invoicedQtyUnits: 50,
          invoicedUnitCostCents: 1015,
        },
      ],
    });

    expect(overcharge.matchStatus).toBe("discrepancy_hold");
    expect(overcharge.paymentStatus).toBe("blocked_discrepancy");
    expect(overcharge.blockingCount).toBe(1);
    expect(overcharge.discrepancyExposureCents).toBe(750);
    expect(overcharge.discrepancies[0]).toMatchObject({
      discrepancyType: "price_overcharge",
      severity: "blocking",
      exposureCents: 750,
    });
    expect(overcharge.lineResults[0]?.lineMatchStatus).toBe("price_mismatch");
  });

  it("evaluates combined 90/100 short shipment + price overcharge with ZERO double-counting", () => {
    // PO: 100 @ 100c ($100.00). GRN: 90 received ($90.00 at PO price).
    // Invoice: 100 @ 120c ($120.00 total billed).
    // Total variance vs received PO value = $120.00 - $90.00 = $30.00 (3000c):
    //   - billed_exceeds_received: 10 unreceived units @ invoiced 120c = 1200c
    //   - price_overcharge: 90 matched units * (120c - 100c) = 1800c
    //   Sum = 1200c + 1800c = 3000c (never double-counts the 10 unreceived units!)
    const result = evaluateThreeWayMatch({
      hasPo: true,
      poLines: [
        {
          productId: WATER_ID,
          poOrderedUnits: 100,
          poUnitCostCents: 100,
          grnReceivedUnits: 90,
          priorInvoicedUnits: 0,
          unitMode: "each",
        },
      ],
      lines: [
        {
          productId: WATER_ID,
          sku: "WTR-500",
          invoicedQtyUnits: 100,
          invoicedUnitCostCents: 120,
        },
      ],
    });

    expect(result.totalBilledCents).toBe(12_000);
    expect(result.blockingCount).toBe(2);
    expect(result.discrepancyCount).toBe(2);
    expect(result.discrepancyExposureCents).toBe(3_000);
    expect(result.lineResults[0]).toMatchObject({
      matchedUnits: 90,
      lineMatchStatus: "qty_and_price_mismatch",
    });

    const qtyDisc = result.discrepancies.find((d) => d.discrepancyType === "billed_exceeds_received");
    const priceDisc = result.discrepancies.find((d) => d.discrepancyType === "price_overcharge");
    expect(qtyDisc?.exposureCents).toBe(1_200);
    expect(priceDisc?.exposureCents).toBe(1_800);
  });

  it("flags zero GRN receipts as no_goods_received and sets lineMatchStatus to no_grn_receipt", () => {
    const result = evaluateThreeWayMatch({
      hasPo: true,
      poLines: [
        {
          productId: WATER_ID,
          poOrderedUnits: 48,
          poUnitCostCents: 150,
          grnReceivedUnits: 0,
          unitMode: "each",
        },
      ],
      lines: [
        {
          productId: WATER_ID,
          sku: "WTR-500",
          invoicedQtyUnits: 48,
          invoicedUnitCostCents: 150,
        },
      ],
    });

    expect(result.matchStatus).toBe("discrepancy_hold");
    expect(result.paymentStatus).toBe("blocked_discrepancy");
    expect(result.blockingCount).toBe(1);
    expect(result.discrepancyExposureCents).toBe(7_200);
    expect(result.discrepancies[0]).toMatchObject({
      discrepancyType: "no_goods_received",
      severity: "blocking",
      exposureCents: 7_200,
    });
    expect(result.lineResults[0]?.lineMatchStatus).toBe("no_grn_receipt");
    expect(result.lineResults[0]?.matchedUnits).toBe(0);
  });

  it("detects duplicate split billing when prior non-rejected invoices already cover GRN received qty", () => {
    const result = evaluateThreeWayMatch({
      hasPo: true,
      poLines: [
        {
          productId: WATER_ID,
          poOrderedUnits: 100,
          poUnitCostCents: 100,
          grnReceivedUnits: 100,
          priorInvoicedUnits: 100,
          unitMode: "each",
        },
      ],
      lines: [
        {
          productId: WATER_ID,
          sku: "WTR-500",
          invoicedQtyUnits: 30,
          invoicedUnitCostCents: 100,
        },
      ],
    });

    expect(result.matchStatus).toBe("discrepancy_hold");
    expect(result.paymentStatus).toBe("blocked_discrepancy");
    expect(result.blockingCount).toBe(1);
    expect(result.discrepancyExposureCents).toBe(3_000);
    expect(result.discrepancies[0]).toMatchObject({
      discrepancyType: "duplicate_billing",
      severity: "blocking",
      priorInvoicedUnits: 100,
      grnReceivedUnits: 100,
      invoicedUnits: 30,
      exposureCents: 3_000,
    });
    expect(result.lineResults[0]?.matchedUnits).toBe(0);
  });

  it("emits missing_po when an invoice has no linked PO", () => {
    const result = evaluateThreeWayMatch({
      hasPo: false,
      poLines: [],
      lines: [
        {
          productId: WATER_ID,
          sku: "WTR-500",
          invoicedQtyUnits: 24,
          invoicedUnitCostCents: 125,
        },
      ],
    });

    expect(result.matchStatus).toBe("discrepancy_hold");
    expect(result.paymentStatus).toBe("blocked_discrepancy");
    expect(result.totalBilledCents).toBe(3_000);
    expect(result.blockingCount).toBe(1);
    expect(result.discrepancyExposureCents).toBe(3_000);
    expect(result.discrepancies[0]).toMatchObject({
      discrepancyType: "missing_po",
      severity: "blocking",
      exposureCents: 3_000,
    });
  });

  it("emits unmatched_po_line for invoiced items absent from the linked PO", () => {
    const result = evaluateThreeWayMatch({
      hasPo: true,
      poLines: [
        {
          productId: WATER_ID,
          poOrderedUnits: 100,
          poUnitCostCents: 100,
          grnReceivedUnits: 100,
        },
      ],
      lines: [
        {
          productId: WATER_ID,
          invoicedQtyUnits: 100,
          invoicedUnitCostCents: 100,
        },
        {
          productId: NOODLE_ID,
          sku: "NDL-001",
          invoicedQtyUnits: 12,
          invoicedUnitCostCents: 250,
        },
      ],
    });

    expect(result.matchStatus).toBe("discrepancy_hold");
    expect(result.paymentStatus).toBe("blocked_discrepancy");
    expect(result.blockingCount).toBe(1);
    expect(result.discrepancyExposureCents).toBe(3_000);
    expect(result.discrepancies[0]).toMatchObject({
      discrepancyType: "unmatched_po_line",
      productId: NOODLE_ID,
      severity: "blocking",
      exposureCents: 3_000,
    });
    expect(result.lineResults[1]?.lineMatchStatus).toBe("unmatched_po_line");
  });

  it("treats price_undercharge as a non-blocking warning and allows pending_review", () => {
    const result = evaluateThreeWayMatch({
      hasPo: true,
      poLines: [
        {
          productId: WATER_ID,
          poOrderedUnits: 100,
          poUnitCostCents: 100,
          grnReceivedUnits: 100,
        },
      ],
      lines: [
        {
          productId: WATER_ID,
          sku: "WTR-500",
          invoicedQtyUnits: 100,
          invoicedUnitCostCents: 85,
        },
      ],
    });

    expect(result.matchStatus).toBe("matched");
    expect(result.paymentStatus).toBe("pending_review");
    expect(result.blockingCount).toBe(0);
    expect(result.warningCount).toBe(1);
    expect(result.discrepancyCount).toBe(1);
    expect(result.discrepancyExposureCents).toBe(0);
    expect(result.discrepancies[0]).toMatchObject({
      discrepancyType: "price_undercharge",
      severity: "warning",
      exposureCents: 0,
    });
    expect(result.lineResults[0]?.lineMatchStatus).toBe("price_mismatch");
  });

  it("scales measured weight_g products per 1,000g (kg) without 1000x exposure inflation", () => {
    // 10 kg ordered @ $5.00/kg (500c/kg), 8 kg received, 10 kg invoiced @ $5.50/kg (550c/kg)
    // Excess = 2,000g (2 kg) @ 550c/kg = 1,100c
    // Matched = 8,000g (8 kg) * +50c/kg overcharge = 400c
    // Total exposure = 1,500c (total billed $55.00 - received at PO cost $40.00 = $15.00)
    const result = evaluateThreeWayMatch({
      hasPo: true,
      poLines: [
        {
          productId: BEEF_ID,
          poOrderedUnits: 10_000,
          poUnitCostCents: 500,
          grnReceivedUnits: 8_000,
          unitMode: "weight_g",
        },
      ],
      lines: [
        {
          productId: BEEF_ID,
          sku: "MEAT-BEEF",
          invoicedQtyUnits: 10_000,
          invoicedUnitCostCents: 550,
          unitMode: "weight_g",
        },
      ],
    });

    expect(result.totalBilledCents).toBe(5_500);
    expect(result.blockingCount).toBe(2);
    expect(result.discrepancyExposureCents).toBe(1_500);
    const qtyDisc = result.discrepancies.find((d) => d.discrepancyType === "billed_exceeds_received");
    const priceDisc = result.discrepancies.find((d) => d.discrepancyType === "price_overcharge");
    expect(qtyDisc?.exposureCents).toBe(1_100);
    expect(priceDisc?.exposureCents).toBe(400);
  });

  it("flags billed_exceeds_ordered when over-delivery is received and billed above PO quantity", () => {
    const result = evaluateThreeWayMatch({
      hasPo: true,
      poLines: [
        {
          productId: WATER_ID,
          poOrderedUnits: 100,
          poUnitCostCents: 100,
          grnReceivedUnits: 120,
          unitMode: "each",
        },
      ],
      lines: [
        {
          productId: WATER_ID,
          sku: "WTR-500",
          invoicedQtyUnits: 120,
          invoicedUnitCostCents: 100,
          unitMode: "each",
        },
      ],
    });

    expect(result.matchStatus).toBe("discrepancy_hold");
    expect(result.paymentStatus).toBe("blocked_discrepancy");
    expect(result.blockingCount).toBe(1);
    expect(result.discrepancyExposureCents).toBe(2_000);
    expect(result.discrepancies[0]).toMatchObject({
      discrepancyType: "billed_exceeds_ordered",
      severity: "blocking",
      exposureCents: 2_000,
    });
  });

  it("detects blocking price_overcharge when lineTotalCents exceeds qty * invoicedUnitCostCents + 1 (P0-3)", () => {
    // Vendor submits invoicedUnitCostCents == PO cost (100c), but inflates lineTotalCents to 12,000c (effective 120c/unit)
    const result = evaluateThreeWayMatch({
      hasPo: true,
      poLines: [
        {
          productId: WATER_ID,
          poOrderedUnits: 100,
          poUnitCostCents: 100,
          grnReceivedUnits: 100,
          unitMode: "each",
        },
      ],
      lines: [
        {
          productId: WATER_ID,
          sku: "WTR-500",
          invoicedQtyUnits: 100,
          invoicedUnitCostCents: 100,
          lineTotalCents: 12_000,
          unitMode: "each",
        },
      ],
    });

    expect(result.matchStatus).toBe("discrepancy_hold");
    expect(result.paymentStatus).toBe("blocked_discrepancy");
    expect(result.totalBilledCents).toBe(12_000);
    expect(result.blockingCount).toBe(1);
    expect(result.discrepancyExposureCents).toBe(2_000);
    expect(result.discrepancies).toHaveLength(1);
    expect(result.discrepancies[0]).toMatchObject({
      discrepancyType: "price_overcharge",
      severity: "blocking",
      exposureCents: 2_000,
    });
    expect(result.lineResults[0]?.lineMatchStatus).toBe("price_mismatch");
  });

  it("derives effective unit cost from lineTotalCents without double-counting unit cost + line total variance (P0-3)", () => {
    // PO: 100 @ 100c ($100.00). GRN: 100 received.
    // Invoice: qty 100, declared unit cost 110c, lineTotalCents 12,500c (effective 125c/unit).
    // Exposure must be 2,500c (12,500 - 10,000), NOT 1,000c + 1,500c + 2,500c.
    const result = evaluateThreeWayMatch({
      hasPo: true,
      poLines: [
        {
          productId: WATER_ID,
          poOrderedUnits: 100,
          poUnitCostCents: 100,
          grnReceivedUnits: 100,
          unitMode: "each",
        },
      ],
      lines: [
        {
          productId: WATER_ID,
          sku: "WTR-500",
          invoicedQtyUnits: 100,
          invoicedUnitCostCents: 110,
          lineTotalCents: 12_500,
          unitMode: "each",
        },
      ],
    });

    expect(result.matchStatus).toBe("discrepancy_hold");
    expect(result.paymentStatus).toBe("blocked_discrepancy");
    expect(result.blockingCount).toBe(1);
    expect(result.discrepancyExposureCents).toBe(2_500);

    // Combined short shipment (90 received / 100 invoiced) + inflated lineTotalCents (12,000c -> 120c/unit)
    // Excess 10 units @ 120c = 1,200c; matched 90 units * (120c - 100c) = 1,800c -> total 3,000c (12,000 - 9,000)
    const combined = evaluateThreeWayMatch({
      hasPo: true,
      poLines: [
        {
          productId: WATER_ID,
          poOrderedUnits: 100,
          poUnitCostCents: 100,
          grnReceivedUnits: 90,
          unitMode: "each",
        },
      ],
      lines: [
        {
          productId: WATER_ID,
          sku: "WTR-500",
          invoicedQtyUnits: 100,
          invoicedUnitCostCents: 100,
          lineTotalCents: 12_000,
          unitMode: "each",
        },
      ],
    });

    expect(combined.blockingCount).toBe(2);
    expect(combined.discrepancyExposureCents).toBe(3_000);
    expect(
      combined.discrepancies.find((d) => d.discrepancyType === "billed_exceeds_received")?.exposureCents
    ).toBe(1_200);
    expect(
      combined.discrepancies.find((d) => d.discrepancyType === "price_overcharge")?.exposureCents
    ).toBe(1_800);
  });

  it("handles measured weight_g inflated lineTotalCents, 1c rounding tolerance, and undercharge cleanly (P0-3)", () => {
    // 10,000g (10 kg) @ 500c/kg = 5,000c expected, billed 6,000c -> 1,000c overcharge
    const weighedOvercharge = evaluateThreeWayMatch({
      hasPo: true,
      poLines: [
        {
          productId: BEEF_ID,
          poOrderedUnits: 10_000,
          poUnitCostCents: 500,
          grnReceivedUnits: 10_000,
          unitMode: "weight_g",
        },
      ],
      lines: [
        {
          productId: BEEF_ID,
          sku: "MEAT-BEEF",
          invoicedQtyUnits: 10_000,
          invoicedUnitCostCents: 500,
          lineTotalCents: 6_000,
          unitMode: "weight_g",
        },
      ],
    });
    expect(weighedOvercharge.matchStatus).toBe("discrepancy_hold");
    expect(weighedOvercharge.blockingCount).toBe(1);
    expect(weighedOvercharge.discrepancyExposureCents).toBe(1_000);

    // Within 1c rounding tolerance -> matched
    const withinOneCent = evaluateThreeWayMatch({
      hasPo: true,
      poLines: [
        {
          productId: WATER_ID,
          poOrderedUnits: 100,
          poUnitCostCents: 100,
          grnReceivedUnits: 100,
          unitMode: "each",
        },
      ],
      lines: [
        {
          productId: WATER_ID,
          sku: "WTR-500",
          invoicedQtyUnits: 100,
          invoicedUnitCostCents: 100,
          lineTotalCents: 10_001,
          unitMode: "each",
        },
      ],
    });
    expect(withinOneCent.matchStatus).toBe("matched");
    expect(withinOneCent.blockingCount).toBe(0);

    // Undercharged lineTotalCents (< expected - 1) must never report blocking price_overcharge
    const undercharge = evaluateThreeWayMatch({
      hasPo: true,
      poLines: [
        {
          productId: WATER_ID,
          poOrderedUnits: 100,
          poUnitCostCents: 100,
          grnReceivedUnits: 100,
          unitMode: "each",
        },
      ],
      lines: [
        {
          productId: WATER_ID,
          sku: "WTR-500",
          invoicedQtyUnits: 100,
          invoicedUnitCostCents: 100,
          lineTotalCents: 8_500,
          unitMode: "each",
        },
      ],
    });
    expect(undercharge.blockingCount).toBe(0);
    expect(undercharge.discrepancyExposureCents).toBe(0);
    expect(undercharge.discrepancies.some((d) => d.discrepancyType === "price_overcharge")).toBe(
      false
    );
  });

  it("handles fractional measured weight_g/volume_ml +/-1c boundary and rematch idempotency (P0-3 probe)", () => {
    // 333g @ 500c/kg = Math.round(166.5) = 167c expected
    const minusOneCent = evaluateThreeWayMatch({
      hasPo: true,
      poLines: [
        {
          productId: BEEF_ID,
          poOrderedUnits: 1_000,
          poUnitCostCents: 500,
          grnReceivedUnits: 1_000,
          unitMode: "weight_g",
        },
      ],
      lines: [
        {
          productId: BEEF_ID,
          invoicedQtyUnits: 333,
          invoicedUnitCostCents: 500,
          lineTotalCents: 166,
          unitMode: "weight_g",
        },
      ],
    });
    expect(minusOneCent.matchStatus).toBe("matched");
    expect(minusOneCent.blockingCount).toBe(0);

    const plusOneCent = evaluateThreeWayMatch({
      hasPo: true,
      poLines: [
        {
          productId: BEEF_ID,
          poOrderedUnits: 1_000,
          poUnitCostCents: 500,
          grnReceivedUnits: 1_000,
          unitMode: "volume_ml",
        },
      ],
      lines: [
        {
          productId: BEEF_ID,
          invoicedQtyUnits: 333,
          invoicedUnitCostCents: 500,
          lineTotalCents: 168,
          unitMode: "volume_ml",
        },
      ],
    });
    expect(plusOneCent.matchStatus).toBe("matched");
    expect(plusOneCent.blockingCount).toBe(0);

    const plusTwoCents = evaluateThreeWayMatch({
      hasPo: true,
      poLines: [
        {
          productId: BEEF_ID,
          poOrderedUnits: 1_000,
          poUnitCostCents: 500,
          grnReceivedUnits: 1_000,
          unitMode: "weight_g",
        },
      ],
      lines: [
        {
          productId: BEEF_ID,
          invoicedQtyUnits: 333,
          invoicedUnitCostCents: 500,
          lineTotalCents: 169,
          unitMode: "weight_g",
        },
      ],
    });
    expect(plusTwoCents.matchStatus).toBe("discrepancy_hold");
    expect(plusTwoCents.blockingCount).toBe(1);

    // Rematch idempotency: running twice with identical inputs yields identical result
    const secondRun = evaluateThreeWayMatch({
      hasPo: true,
      poLines: [
        {
          productId: BEEF_ID,
          poOrderedUnits: 1_000,
          poUnitCostCents: 500,
          grnReceivedUnits: 1_000,
          unitMode: "weight_g",
        },
      ],
      lines: [
        {
          productId: BEEF_ID,
          invoicedQtyUnits: 333,
          invoicedUnitCostCents: 500,
          lineTotalCents: 169,
          unitMode: "weight_g",
        },
      ],
    });
    expect(secondRun).toEqual(plusTwoCents);
  });

  it("reports exact overcharge exposure without rounding inflation on +50c lineTotalCents (P0-3 regression)", () => {
    // 100 units @ 100c PO, billed lineTotalCents = 10,050c (+50c overcharge): exposure must be 50c, not 100c from rounded effective unit cost!
    const halfCentPerUnit = evaluateThreeWayMatch({
      hasPo: true,
      poLines: [
        {
          productId: WATER_ID,
          poOrderedUnits: 100,
          poUnitCostCents: 100,
          grnReceivedUnits: 100,
          unitMode: "each",
        },
      ],
      lines: [
        {
          productId: WATER_ID,
          invoicedQtyUnits: 100,
          invoicedUnitCostCents: 100,
          lineTotalCents: 10_050,
          unitMode: "each",
        },
      ],
    });
    expect(halfCentPerUnit.matchStatus).toBe("discrepancy_hold");
    expect(halfCentPerUnit.discrepancyExposureCents).toBe(50);
  });

  it("reports positive exposure on invoicedQtyUnits = 0 with positive lineTotalCents (P0-3 regression)", () => {
    const zeroQtyPositiveTotal = evaluateThreeWayMatch({
      hasPo: true,
      poLines: [
        {
          productId: WATER_ID,
          poOrderedUnits: 100,
          poUnitCostCents: 100,
          grnReceivedUnits: 100,
          unitMode: "each",
        },
      ],
      lines: [
        {
          productId: WATER_ID,
          invoicedQtyUnits: 0,
          invoicedUnitCostCents: 100,
          lineTotalCents: 500,
          unitMode: "each",
        },
      ],
    });
    expect(zeroQtyPositiveTotal.matchStatus).toBe("discrepancy_hold");
    expect(zeroQtyPositiveTotal.discrepancyExposureCents).toBe(500);
  });

  it("does not emit a spurious 0c price_overcharge alongside no_goods_received when grnReceivedUnits = 0 (P0-3 regression)", () => {
    const zeroGrnInflatedTotal = evaluateThreeWayMatch({
      hasPo: true,
      poLines: [
        {
          productId: WATER_ID,
          poOrderedUnits: 100,
          poUnitCostCents: 100,
          grnReceivedUnits: 0,
          unitMode: "each",
        },
      ],
      lines: [
        {
          productId: WATER_ID,
          invoicedQtyUnits: 100,
          invoicedUnitCostCents: 100,
          lineTotalCents: 12_000,
          unitMode: "each",
        },
      ],
    });
    expect(zeroGrnInflatedTotal.blockingCount).toBe(1);
    expect(zeroGrnInflatedTotal.discrepancyExposureCents).toBe(12_000);
    expect(zeroGrnInflatedTotal.discrepancies.map((d) => d.discrepancyType)).toEqual([
      "no_goods_received",
    ]);
  });
});
