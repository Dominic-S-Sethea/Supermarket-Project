import crypto from "node:crypto";
import {
  buildCanonicalFiscalPayload,
  type FiscalChainEntry,
  type FiscalChainVerificationDto,
  verifyFiscalChainEntries,
} from "@supermarket/shared";
import { asc, desc, eq, sql } from "drizzle-orm";
import { env } from "../config/env.js";
import { db, fiscalJournalEntries } from "../db/index.js";

type DbOrTx = Pick<typeof db, "execute" | "select" | "insert">;

export function computeFiscalEntryHash(canonicalPayload: string): string {
  return crypto.createHash("sha256").update(canonicalPayload).digest("hex");
}

export function computeFiscalSignature(entryHash: string): string {
  return crypto.createHmac("sha256", env.fiscalSigningSecret).update(entryHash).digest("hex");
}

export function verifyFiscalSignature(entryHash: string, signature: string): boolean {
  const expected = computeFiscalSignature(entryHash);
  const expectedBuf = Buffer.from(expected, "utf8");
  const actualBuf = Buffer.from(signature, "utf8");
  if (expectedBuf.length !== actualBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

export interface AppendFiscalSaleInput {
  id: string;
  registerCode: string;
  receiptNo: string;
  kind: string;
  originalSaleId: string | null;
  subtotalCents: number;
  discountCents: number;
  taxCents: number;
  totalCents: number;
  soldAt: Date | string;
}

export async function appendFiscalJournalEntryTx(
  tx: DbOrTx,
  sale: AppendFiscalSaleInput,
  storeSettings: { taxId: string }
): Promise<{
  fiscalSeq: number;
  entryHash: string;
  fiscalSignatureShort: string;
}> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('fiscal:' || ${sale.registerCode}))`);

  const [prior] = await tx
    .select({
      fiscalSeq: fiscalJournalEntries.fiscalSeq,
      entryHash: fiscalJournalEntries.entryHash,
    })
    .from(fiscalJournalEntries)
    .where(eq(fiscalJournalEntries.registerCode, sale.registerCode))
    .orderBy(desc(fiscalJournalEntries.fiscalSeq))
    .limit(1);

  const fiscalSeq = prior ? prior.fiscalSeq + 1 : 1;
  const prevEntryHash = prior?.entryHash ?? "GENESIS";
  const soldAtDate = sale.soldAt instanceof Date ? sale.soldAt : new Date(sale.soldAt);
  const soldAtIso = soldAtDate.toISOString();

  const canonicalPayload = buildCanonicalFiscalPayload({
    registerCode: sale.registerCode,
    fiscalSeq,
    saleId: sale.id,
    receiptNo: sale.receiptNo,
    kind: sale.kind,
    originalSaleId: sale.originalSaleId ?? null,
    subtotalCents: sale.subtotalCents,
    discountCents: sale.discountCents,
    taxCents: sale.taxCents,
    totalCents: sale.totalCents,
    soldAtIso,
    storeTaxId: storeSettings.taxId,
    prevEntryHash,
  });

  const entryHash = computeFiscalEntryHash(canonicalPayload);
  const fiscalSignature = computeFiscalSignature(entryHash);

  await tx.insert(fiscalJournalEntries).values({
    registerCode: sale.registerCode,
    fiscalSeq,
    saleId: sale.id,
    receiptNo: sale.receiptNo,
    kind: sale.kind,
    originalSaleId: sale.originalSaleId ?? null,
    subtotalCents: sale.subtotalCents,
    discountCents: sale.discountCents,
    taxCents: sale.taxCents,
    totalCents: sale.totalCents,
    soldAt: soldAtDate,
    storeTaxId: storeSettings.taxId,
    prevEntryHash,
    entryHash,
    fiscalSignature,
  });

  return {
    fiscalSeq,
    entryHash,
    fiscalSignatureShort: fiscalSignature.slice(0, 16),
  };
}

export async function verifyRegisterFiscalChains(
  registerCode?: string
): Promise<FiscalChainVerificationDto> {
  const rows = await db
    .select()
    .from(fiscalJournalEntries)
    .where(registerCode ? eq(fiscalJournalEntries.registerCode, registerCode) : undefined)
    .orderBy(asc(fiscalJournalEntries.registerCode), asc(fiscalJournalEntries.fiscalSeq));

  const byRegister = new Map<string, FiscalChainEntry[]>();
  for (const r of rows) {
    const soldAtIso = (r.soldAt instanceof Date ? r.soldAt : new Date(r.soldAt)).toISOString();
    const item: FiscalChainEntry = {
      registerCode: r.registerCode,
      fiscalSeq: r.fiscalSeq,
      saleId: r.saleId,
      receiptNo: r.receiptNo,
      kind: r.kind,
      originalSaleId: r.originalSaleId ?? null,
      subtotalCents: r.subtotalCents,
      discountCents: r.discountCents,
      taxCents: r.taxCents,
      totalCents: r.totalCents,
      soldAtIso,
      storeTaxId: r.storeTaxId,
      prevEntryHash: r.prevEntryHash,
      entryHash: r.entryHash,
      fiscalSignature: r.fiscalSignature,
    };
    const group = byRegister.get(r.registerCode);
    if (group) group.push(item);
    else byRegister.set(r.registerCode, [item]);
  }

  const brokenRegisters: FiscalChainVerificationDto["brokenRegisters"] = [];
  for (const [reg, group] of byRegister.entries()) {
    const res = verifyFiscalChainEntries(
      group,
      computeFiscalEntryHash,
      (hash, sig) => verifyFiscalSignature(hash, sig)
    );
    if (!res.valid) {
      brokenRegisters.push({
        registerCode: reg,
        firstBrokenSeq: res.firstBrokenSeq,
        errors: res.errors,
      });
    }
  }

  return {
    valid: brokenRegisters.length === 0,
    registersChecked: byRegister.size,
    totalEntries: rows.length,
    brokenRegisters,
  };
}
