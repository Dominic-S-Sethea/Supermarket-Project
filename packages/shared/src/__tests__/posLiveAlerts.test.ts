import { describe, expect, it } from "vitest";
import { classifyLowStockAlert } from "../lowStockAlerts.js";

describe("classifyLowStockAlert (Wave 3 shared classifier)", () => {
  it("returns shouldAlert: false when currentStockUnits exceeds reorderPointUnits", () => {
    const res = classifyLowStockAlert({
      currentStockUnits: 13,
      reorderPointUnits: 12,
      safetyStockUnits: 4,
      caseQty: 12,
      moqCases: 2,
      unitCostCents: 150,
    });
    expect(res).toEqual({
      shouldAlert: false,
      severity: null,
      suggestedOrderCases: 0,
      estimatedOrderCostCents: 0,
      deficitUnits: 0,
    });
  });

  it("classifies zero or negative stock as out_of_stock and clamps baseline stock to 0 for deficit math", () => {
    const zeroStock = classifyLowStockAlert({
      currentStockUnits: 0,
      reorderPointUnits: 12,
      targetStockUnits: 36,
      caseQty: 12,
      unitCostCents: 100,
    });
    expect(zeroStock).toEqual({
      shouldAlert: true,
      severity: "out_of_stock",
      suggestedOrderCases: 3,
      estimatedOrderCostCents: 3600,
      deficitUnits: 36,
    });

    const negativeStock = classifyLowStockAlert({
      currentStockUnits: -4,
      reorderPointUnits: 10,
      targetStockUnits: 24,
      caseQty: 12,
      unitCostCents: 200,
    });
    expect(negativeStock.shouldAlert).toBe(true);
    expect(negativeStock.severity).toBe("out_of_stock");
    expect(negativeStock.deficitUnits).toBe(24);
    expect(negativeStock.suggestedOrderCases).toBe(2);
    expect(negativeStock.estimatedOrderCostCents).toBe(4800);
  });

  it("classifies critical stock using safetyStockUnits or default 40% ROP threshold", () => {
    // Explicit safetyStockUnits = 8
    const explicitCrit = classifyLowStockAlert({
      currentStockUnits: 8,
      reorderPointUnits: 20,
      safetyStockUnits: 8,
      caseQty: 6,
      unitCostCents: 250,
    });
    expect(explicitCrit.shouldAlert).toBe(true);
    expect(explicitCrit.severity).toBe("critical");

    // Default critical threshold = Math.floor(25 * 0.4) = 10
    const defaultCrit = classifyLowStockAlert({
      currentStockUnits: 10,
      reorderPointUnits: 25,
      caseQty: 10,
      unitCostCents: 100,
    });
    expect(defaultCrit.severity).toBe("critical");

    // Even when ROP=1 and floor(0.4)=0, criticalThreshold is at least 1
    const minCrit = classifyLowStockAlert({
      currentStockUnits: 1,
      reorderPointUnits: 2,
      caseQty: 4,
      unitCostCents: 150,
    });
    expect(minCrit.severity).toBe("critical");
  });

  it("classifies stock above criticalThreshold and up to inclusive reorderPointUnits as low", () => {
    const atBoundary = classifyLowStockAlert({
      currentStockUnits: 12,
      reorderPointUnits: 12,
      safetyStockUnits: 4,
      caseQty: 12,
      unitCostCents: 125,
    });
    expect(atBoundary).toEqual({
      shouldAlert: true,
      severity: "low",
      suggestedOrderCases: 1,
      estimatedOrderCostCents: 1500,
      deficitUnits: 12,
    });
  });

  it("respects moqCases floor when mathematical case deficit is smaller than MOQ", () => {
    const res = classifyLowStockAlert({
      currentStockUnits: 19,
      reorderPointUnits: 20,
      targetStockUnits: 30,
      caseQty: 12,
      moqCases: 4,
      unitCostCents: 100,
    });
    expect(res.shouldAlert).toBe(true);
    expect(res.severity).toBe("low");
    expect(res.deficitUnits).toBe(13); // max(20+12, 30) - 19 = 32 - 19
    expect(res.suggestedOrderCases).toBe(4); // ceil(13/12)=2 -> raised to MOQ 4
    expect(res.estimatedOrderCostCents).toBe(4800);
  });

  it("scales estimatedOrderCostCents per-kg (weight_g) and per-L (volume_ml) without 1000x over-multiplication", () => {
    // Deli cheese tracked in grams (`weight_g`), $4.00/kg (`unitCostCents = 400`), 5 kg case (`caseQty = 5000`)
    const weightRes = classifyLowStockAlert({
      currentStockUnits: 1500,
      reorderPointUnits: 3000,
      targetStockUnits: 12_000,
      caseQty: 5000,
      unitCostCents: 400,
      unitMode: "weight_g",
    });
    expect(weightRes).toEqual({
      shouldAlert: true,
      severity: "low",
      suggestedOrderCases: 3, // 15,000g = 15 kg
      estimatedOrderCostCents: 6000, // 15 kg * $4.00/kg = $60.00
      deficitUnits: 10_500,
    });

    // Olive oil tracked in milliliters (`volume_ml`), $6.50/L (`unitCostCents = 650`), 2 L bottle (`caseQty = 2000`)
    const volRes = classifyLowStockAlert({
      currentStockUnits: 500,
      reorderPointUnits: 2000,
      targetStockUnits: 6000,
      caseQty: 2000,
      unitCostCents: 650,
      unitMode: "volume_ml",
    });
    expect(volRes.severity).toBe("critical");
    expect(volRes.suggestedOrderCases).toBe(3); // 6,000 ml = 6 L
    expect(volRes.estimatedOrderCostCents).toBe(3900); // 6 L * $6.50/L = $39.00
  });
});
