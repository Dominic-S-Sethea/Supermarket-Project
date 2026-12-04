import { describe, expect, it } from "vitest";
import { evaluateTransferReceipt } from "../stockTransferMatch.js";

const WATER_ID = "01950000-0000-7000-8000-000000000301";

describe("P1-2 (DBF-5): Multi-Location Stock Transfer Discrepancy Engine (evaluateTransferReceipt)", () => {
  it("flags over_received_in_transit when received + damaged > dispatched even if received <= dispatched", () => {
    const res = evaluateTransferReceipt([
      {
        lineId: "l-over-combo",
        productId: WATER_ID,
        sku: "WTR-500",
        dispatchedUnits: 100,
        receivedUnits: 95,
        damagedUnits: 10,
        unitCostCents: 100,
        unitMode: "each",
      },
    ]);

    expect(res.transferStatus).toBe("discrepancy_hold");
    expect(res.canClose).toBe(false);
    expect(res.discrepancyCount).toBe(2);
    expect(res.shrinkExposureCents).toBe(1_000);

    const damaged = res.discrepancies.find((d) => d.discrepancyType === "damaged_in_transit");
    const over = res.discrepancies.find((d) => d.discrepancyType === "over_received_in_transit");
    expect(damaged).toMatchObject({ varianceUnits: 10, exposureCents: 1_000 });
    expect(over).toMatchObject({ varianceUnits: 5, exposureCents: 0 });
  });

  it("flags over_received_in_transit when received > dispatched with 0 damaged", () => {
    const res = evaluateTransferReceipt([
      {
        lineId: "l-over-pure",
        productId: WATER_ID,
        sku: "WTR-500",
        dispatchedUnits: 50,
        receivedUnits: 56,
        damagedUnits: 0,
        unitCostCents: 200,
        unitMode: "each",
      },
    ]);

    expect(res.transferStatus).toBe("discrepancy_hold");
    expect(res.canClose).toBe(false);
    expect(res.shrinkExposureCents).toBe(0);
    expect(res.discrepancies).toHaveLength(1);
    expect(res.discrepancies[0]).toMatchObject({
      discrepancyType: "over_received_in_transit",
      varianceUnits: 6,
      exposureCents: 0,
    });
  });

  it("does not emit short or over_received when received + damaged === dispatched", () => {
    const res = evaluateTransferReceipt([
      {
        lineId: "l-exact-damaged",
        productId: WATER_ID,
        sku: "WTR-500",
        dispatchedUnits: 100,
        receivedUnits: 92,
        damagedUnits: 8,
        unitCostCents: 100,
        unitMode: "each",
      },
    ]);

    expect(res.transferStatus).toBe("discrepancy_hold");
    expect(res.canClose).toBe(false);
    expect(res.discrepancyCount).toBe(1);
    expect(res.discrepancies[0]).toMatchObject({
      discrepancyType: "damaged_in_transit",
      varianceUnits: 8,
      exposureCents: 800,
    });
  });

  it("handles +1 overage boundary, received === 0 with damaged > dispatched, and weight_g exposure scaling", () => {
    // Boundary: received + damaged === dispatched + 1 -> damaged + over_received_in_transit(1)
    const plusOne = evaluateTransferReceipt([
      {
        lineId: "l-plus-one",
        productId: WATER_ID,
        dispatchedUnits: 100,
        receivedUnits: 93,
        damagedUnits: 8,
        unitCostCents: 250,
        unitMode: "each",
      },
    ]);
    expect(plusOne.transferStatus).toBe("discrepancy_hold");
    expect(plusOne.discrepancyCount).toBe(2);
    expect(plusOne.shrinkExposureCents).toBe(2_000);
    expect(plusOne.discrepancies.find((d) => d.discrepancyType === "over_received_in_transit")).toMatchObject({
      varianceUnits: 1,
      exposureCents: 0,
    });

    // Boundary: received === 0 && damaged > dispatched (weight_g per 1,000g)
    const allDamagedOver = evaluateTransferReceipt([
      {
        lineId: "l-all-damaged-over",
        productId: WATER_ID,
        dispatchedUnits: 1_000,
        receivedUnits: 0,
        damagedUnits: 1_500,
        unitCostCents: 600,
        unitMode: "weight_g",
      },
    ]);
    expect(allDamagedOver.transferStatus).toBe("discrepancy_hold");
    expect(allDamagedOver.discrepancyCount).toBe(2);
    expect(allDamagedOver.shrinkExposureCents).toBe(900);
    expect(allDamagedOver.discrepancies.find((d) => d.discrepancyType === "over_received_in_transit")).toMatchObject({
      varianceUnits: 500,
      exposureCents: 0,
    });
  });
});
