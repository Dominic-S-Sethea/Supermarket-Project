/**
 * Pure, browser-safe tamper-evident POS Fiscal Hash Chain engine.
 * Zero Node.js or Zod runtime dependencies.
 * Each register maintains a monotonic 1-based sequence chained via SHA-256 + HMAC signature.
 */

export interface FiscalCanonicalEntry {
  registerCode: string;
  fiscalSeq: number;
  saleId: string;
  receiptNo: string;
  kind: string;
  originalSaleId: string | null;
  subtotalCents: number;
  discountCents: number;
  taxCents: number;
  totalCents: number;
  soldAtIso: string;
  storeTaxId: string;
  prevEntryHash: string;
}

export interface FiscalChainEntry extends FiscalCanonicalEntry {
  entryHash: string;
  fiscalSignature?: string | null;
}

export interface FiscalChainVerificationResult {
  valid: boolean;
  checkedCount: number;
  firstBrokenSeq: number | null;
  errors: string[];
}

/**
 * Deterministic ordered JSON serialization of a fiscal journal entry for SHA-256 hashing.
 * Callers must pass normalized UTC ISO-8601 strings for `soldAtIso` on both write and verify.
 */
export function buildCanonicalFiscalPayload(entry: FiscalCanonicalEntry): string {
  return JSON.stringify({
    registerCode: entry.registerCode,
    fiscalSeq: entry.fiscalSeq,
    saleId: entry.saleId,
    receiptNo: entry.receiptNo,
    kind: entry.kind,
    originalSaleId: entry.originalSaleId ?? null,
    subtotalCents: entry.subtotalCents,
    discountCents: entry.discountCents,
    taxCents: entry.taxCents,
    totalCents: entry.totalCents,
    soldAtIso: entry.soldAtIso,
    storeTaxId: entry.storeTaxId,
    prevEntryHash: entry.prevEntryHash,
  });
}

/**
 * Verify monotonic 1-based sequence integrity, hash-chain linkage (`GENESIS` at seq 1),
 * canonical SHA-256 digest match, and optional cryptographic signature per register.
 */
export function verifyFiscalChainEntries(
  entries: readonly FiscalChainEntry[],
  computeHashFn: (canonicalPayload: string) => string,
  verifySigFn?: (entryHash: string, signature: string, entry: FiscalChainEntry) => boolean
): FiscalChainVerificationResult {
  if (entries.length === 0) {
    return {
      valid: true,
      checkedCount: 0,
      firstBrokenSeq: null,
      errors: [],
    };
  }

  const byRegister = new Map<string, FiscalChainEntry[]>();
  for (const entry of entries) {
    const list = byRegister.get(entry.registerCode);
    if (list) {
      list.push(entry);
    } else {
      byRegister.set(entry.registerCode, [entry]);
    }
  }

  let checkedCount = 0;
  let firstBrokenSeq: number | null = null;
  const errors: string[] = [];

  const recordBreak = (seq: number, message: string) => {
    if (firstBrokenSeq === null || seq < firstBrokenSeq) {
      firstBrokenSeq = seq;
    }
    errors.push(message);
  };

  for (const [registerCode, group] of byRegister.entries()) {
    const sorted = [...group].sort((a, b) => a.fiscalSeq - b.fiscalSeq);
    let expectedSeq = 1;
    let expectedPrevHash = "GENESIS";

    for (const entry of sorted) {
      checkedCount += 1;

      if (!Number.isInteger(entry.fiscalSeq) || entry.fiscalSeq !== expectedSeq) {
        const breakSeq = Number.isInteger(entry.fiscalSeq)
          ? Math.min(expectedSeq, entry.fiscalSeq)
          : expectedSeq;
        recordBreak(
          breakSeq,
          `[${registerCode}] Expected fiscalSeq ${expectedSeq} but found ${entry.fiscalSeq} (sale ${entry.saleId}).`
        );
      }

      if (entry.prevEntryHash !== expectedPrevHash) {
        recordBreak(
          entry.fiscalSeq,
          `[${registerCode} seq ${entry.fiscalSeq}] prevEntryHash mismatch (expected ${expectedPrevHash.slice(0, 12)}, got ${String(entry.prevEntryHash).slice(0, 12)}).`
        );
      }

      const canonical = buildCanonicalFiscalPayload(entry);
      const expectedHash = computeHashFn(canonical);
      if (entry.entryHash !== expectedHash) {
        recordBreak(
          entry.fiscalSeq,
          `[${registerCode} seq ${entry.fiscalSeq}] entryHash mismatch (tampered payload or mismatched hash).`
        );
      }

      if (verifySigFn) {
        const sig = typeof entry.fiscalSignature === "string" ? entry.fiscalSignature : "";
        if (!sig || !verifySigFn(entry.entryHash, sig, entry)) {
          recordBreak(
            entry.fiscalSeq,
            `[${registerCode} seq ${entry.fiscalSeq}] fiscalSignature verification failed.`
          );
        }
      }

      expectedSeq = Number.isInteger(entry.fiscalSeq) ? entry.fiscalSeq + 1 : expectedSeq + 1;
      expectedPrevHash = entry.entryHash;
    }
  }

  return {
    valid: errors.length === 0,
    checkedCount,
    firstBrokenSeq,
    errors,
  };
}
