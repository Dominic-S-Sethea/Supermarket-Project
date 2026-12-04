import { describe, expect, it } from "vitest";
import {
  buildCanonicalFiscalPayload,
  computeStoredValueLiabilitySummary,
  evaluateTransferReceipt,
  maskStoredValueCode,
  normalizeStoredValueCode,
  verifyFiscalChainEntries,
  type FiscalChainEntry,
} from "../index.js";

function deterministicHex64(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}`.repeat(4);
}

function sha256Hex(payload: string): string {
  return deterministicHex64(`hash:${payload}`);
}

function hmacHex(entryHash: string, secret = "test-fiscal-secret-minimum-32-chars"): string {
  return deterministicHex64(`sig:${secret}:${entryHash}`);
}

function buildValidChain(registerCode = "REG-01", count = 3): FiscalChainEntry[] {
  const out: FiscalChainEntry[] = [];
  let prevHash = "GENESIS";
  for (let seq = 1; seq <= count; seq++) {
    const base = {
      registerCode,
      fiscalSeq: seq,
      saleId: `01950000-0000-7000-8000-00000000000${seq}`,
      receiptNo: `${registerCode}-000${seq}`,
      kind: seq === 3 ? "void" : "sale",
      originalSaleId: seq === 3 ? "01950000-0000-7000-8000-000000000002" : null,
      subtotalCents: seq === 3 ? -500 : 1000 * seq,
      discountCents: 0,
      taxCents: seq === 3 ? -45 : 91 * seq,
      totalCents: seq === 3 ? -500 : 1000 * seq,
      soldAtIso: `2026-12-03T10:0${seq}:00.000Z`,
      storeTaxId: "VAT-KH-100294812",
      prevEntryHash: prevHash,
    };
    const entryHash = sha256Hex(buildCanonicalFiscalPayload(base));
    const fiscalSignature = hmacHex(entryHash);
    out.push({ ...base, entryHash, fiscalSignature });
    prevHash = entryHash;
  }
  return out;
}

describe("Feature 4: Tamper-evident Fiscal Hash Chain (fiscalChain)", () => {
  it("produces deterministic canonical payloads and validates an intact multi-entry chain", () => {
    const chain = buildValidChain("REG-01", 3);
    const canonA = buildCanonicalFiscalPayload(chain[0]!);
    const canonB = buildCanonicalFiscalPayload({ ...chain[0]! });
    expect(canonA).toBe(canonB);

    const res = verifyFiscalChainEntries(
      chain,
      sha256Hex,
      (entryHash, sig) => sig === hmacHex(entryHash)
    );
    expect(res).toEqual({
      valid: true,
      checkedCount: 3,
      firstBrokenSeq: null,
      errors: [],
    });
  });

  it("detects tampered entry payload/hash, broken prevEntryHash, sequence gap, and bad signature", () => {
    // 1. Tampered payload (totalCents changed on seq 2)
    const tamperedPayload = buildValidChain("REG-01", 3);
    tamperedPayload[1] = { ...tamperedPayload[1]!, totalCents: 1 };
    const rTamper = verifyFiscalChainEntries(tamperedPayload, sha256Hex);
    expect(rTamper.valid).toBe(false);
    expect(rTamper.firstBrokenSeq).toBe(2);
    expect(rTamper.errors.some((e) => e.includes("entryHash mismatch"))).toBe(true);

    // 2. Broken prevEntryHash on seq 2
    const brokenLink = buildValidChain("REG-01", 3);
    brokenLink[1] = { ...brokenLink[1]!, prevEntryHash: "0".repeat(64) };
    const rLink = verifyFiscalChainEntries(brokenLink, sha256Hex);
    expect(rLink.valid).toBe(false);
    expect(rLink.firstBrokenSeq).toBe(2);
    expect(rLink.errors.some((e) => e.includes("prevEntryHash mismatch"))).toBe(true);

    // 3. Sequence gap (seq 1 -> seq 3)
    const baseGap = buildValidChain("REG-01", 3);
    const seqGap = [baseGap[0]!, baseGap[2]!];
    const rGap = verifyFiscalChainEntries(seqGap, sha256Hex);
    expect(rGap.valid).toBe(false);
    expect(rGap.firstBrokenSeq).toBe(2);
    expect(rGap.errors.some((e) => e.includes("Expected fiscalSeq 2"))).toBe(true);

    // 4. Tampered signature on seq 3
    const badSig = buildValidChain("REG-01", 3);
    badSig[2] = { ...badSig[2]!, fiscalSignature: "deadbeef" };
    const rSig = verifyFiscalChainEntries(
      badSig,
      sha256Hex,
      (entryHash, sig) => sig === hmacHex(entryHash)
    );
    expect(rSig.valid).toBe(false);
    expect(rSig.firstBrokenSeq).toBe(3);
    expect(rSig.errors.some((e) => e.includes("fiscalSignature verification failed"))).toBe(true);
  });
});

describe("Feature 5: Stored-Value Normalization, Masking & Liability Summary (storedValue)", () => {
  it("normalizes codes consistently across whitespace, dashes, and case, and masks last4 safely", () => {
    expect(normalizeStoredValueCode("  gc-ab12-cd34-ef56 ")).toBe("GCAB12CD34EF56");
    expect(normalizeStoredValueCode("GCAB12CD34EF56")).toBe("GCAB12CD34EF56");
    expect(maskStoredValueCode("EF56")).toBe("****-EF56");
    expect(maskStoredValueCode("gc-ab12-cd34-ef56")).toBe("****-EF56");
    expect(maskStoredValueCode("9")).toBe("****-***9");
  });

  it("computes deferred liability, redemptions, and breakage accurately across statuses", () => {
    const summary = computeStoredValueLiabilitySummary([
      { status: "active", initialBalanceCents: 2500, currentBalanceCents: 1000 },
      {
        status: "active",
        initialBalanceCents: 2000,
        currentBalanceCents: 3000,
        totalLoadedCents: 5000,
        totalRedeemedCents: 2000,
      },
      { status: "depleted", initialBalanceCents: 1500, currentBalanceCents: 0 },
      { status: "frozen", initialBalanceCents: 5000, currentBalanceCents: 3500 },
      { status: "expired", initialBalanceCents: 1000, currentBalanceCents: 400 },
    ]);

    expect(summary).toEqual({
      totalAccounts: 5,
      activeAccounts: 2,
      depletedAccounts: 1,
      frozenAccounts: 1,
      expiredAccounts: 1,
      totalIssuedCents: 15_000,
      totalRedeemedCents: 7_100,
      outstandingLiabilityCents: 7_500,
      breakageCents: 400,
    });
  });
});

describe("Feature 6: Multi-Location Stock Transfer Receiving Discrepancy Engine (evaluateTransferReceipt)", () => {
  const WATER_ID = "01950000-0000-7000-8000-000000000301";
  const BEEF_ID = "01950000-0000-7000-8000-000000000302";

  it("clears exact 100 dispatched / 100 received to received_clean with canClose: true", () => {
    const res = evaluateTransferReceipt([
      {
        lineId: "l1",
        productId: WATER_ID,
        sku: "WTR-500",
        dispatchedUnits: 100,
        receivedUnits: 100,
        damagedUnits: 0,
        unitCostCents: 100,
        unitMode: "each",
      },
    ]);

    expect(res.transferStatus).toBe("received_clean");
    expect(res.canClose).toBe(true);
    expect(res.discrepancyCount).toBe(0);
    expect(res.shrinkExposureCents).toBe(0);
    expect(res.discrepancies).toHaveLength(0);
  });

  it("flags 100 dispatched / 90 received as 1 short_in_transit (10 units) discrepancy_hold", () => {
    const res = evaluateTransferReceipt([
      {
        lineId: "l1",
        productId: WATER_ID,
        sku: "WTR-500",
        dispatchedUnits: 100,
        receivedUnits: 90,
        damagedUnits: 0,
        unitCostCents: 100,
        unitMode: "each",
      },
    ]);

    expect(res.transferStatus).toBe("discrepancy_hold");
    expect(res.canClose).toBe(false);
    expect(res.discrepancyCount).toBe(1);
    expect(res.shrinkExposureCents).toBe(1_000);
    expect(res.discrepancies[0]).toMatchObject({
      discrepancyType: "short_in_transit",
      varianceUnits: 10,
      exposureCents: 1_000,
    });
  });

  it("isolates 100 dispatched / 90 received / 4 damaged into 4 damaged + 6 short (10 total, ZERO double-counting)", () => {
    const res = evaluateTransferReceipt([
      {
        lineId: "l1",
        productId: WATER_ID,
        sku: "WTR-500",
        dispatchedUnits: 100,
        receivedUnits: 90,
        damagedUnits: 4,
        unitCostCents: 100,
        unitMode: "each",
      },
    ]);

    expect(res.transferStatus).toBe("discrepancy_hold");
    expect(res.canClose).toBe(false);
    expect(res.discrepancyCount).toBe(2);
    expect(res.shrinkExposureCents).toBe(1_000);
    const damaged = res.discrepancies.find((d) => d.discrepancyType === "damaged_in_transit");
    const short = res.discrepancies.find((d) => d.discrepancyType === "short_in_transit");
    expect(damaged).toMatchObject({ varianceUnits: 4, exposureCents: 400 });
    expect(short).toMatchObject({ varianceUnits: 6, exposureCents: 600 });
  });

  it("flags over_received_in_transit with 0 shrink exposure while blocking close for recount", () => {
    const res = evaluateTransferReceipt([
      {
        lineId: "l1",
        productId: WATER_ID,
        sku: "WTR-500",
        dispatchedUnits: 100,
        receivedUnits: 105,
        damagedUnits: 0,
        unitCostCents: 100,
        unitMode: "each",
      },
    ]);

    expect(res.transferStatus).toBe("discrepancy_hold");
    expect(res.canClose).toBe(false);
    expect(res.shrinkExposureCents).toBe(0);
    expect(res.discrepancies[0]).toMatchObject({
      discrepancyType: "over_received_in_transit",
      varianceUnits: 5,
      exposureCents: 0,
    });
  });

  it("scales measured weight_g products per 1,000g (kg) without 1000x shrink inflation", () => {
    // 10 kg (10,000g) @ 500c/kg ($5.00/kg), 8 kg received, 500g damaged -> 500g damaged (250c) + 1500g short (750c) = 1000c
    const res = evaluateTransferReceipt([
      {
        lineId: "l2",
        productId: BEEF_ID,
        sku: "MEAT-BEEF",
        dispatchedUnits: 10_000,
        receivedUnits: 8_000,
        damagedUnits: 500,
        unitCostCents: 500,
        unitMode: "weight_g",
      },
    ]);

    expect(res.transferStatus).toBe("discrepancy_hold");
    expect(res.shrinkExposureCents).toBe(1_000);
    const damaged = res.discrepancies.find((d) => d.discrepancyType === "damaged_in_transit");
    const short = res.discrepancies.find((d) => d.discrepancyType === "short_in_transit");
    expect(damaged).toMatchObject({ varianceUnits: 500, exposureCents: 250 });
    expect(short).toMatchObject({ varianceUnits: 1_500, exposureCents: 750 });
  });
});
