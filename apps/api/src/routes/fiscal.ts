import type { FiscalJournalEntryDto } from "@supermarket/shared";
import { and, asc, desc, eq, gte, lte, sql, type SQL } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db, fiscalJournalEntries } from "../db/index.js";
import { requireRole } from "../plugins/auth.js";
import { verifyRegisterFiscalChains } from "../services/fiscal.js";

function parseDateBounds(q: { from?: string; to?: string }): {
  fromDate?: Date;
  toDate?: Date;
  error?: string;
} {
  let fromDate: Date | undefined;
  let toDate: Date | undefined;
  if (q.from?.trim()) {
    const t = Date.parse(q.from.trim());
    if (!Number.isFinite(t)) return { error: "Invalid 'from' date parameter." };
    fromDate = new Date(t);
  }
  if (q.to?.trim()) {
    const raw = q.to.trim();
    const t = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T23:59:59.999Z` : raw);
    if (!Number.isFinite(t)) return { error: "Invalid 'to' date parameter." };
    toDate = new Date(t);
  }
  if (fromDate && toDate && fromDate.getTime() > toDate.getTime()) {
    return { error: "'from' date must be before or equal to 'to' date." };
  }
  return { fromDate, toDate };
}

export async function fiscalRoutes(app: FastifyInstance) {
  const fiscalReadRoles = [requireRole(["owner", "manager", "accountant"])];

  app.get("/api/fiscal/journal", { preHandler: fiscalReadRoles }, async (req, reply) => {
    const q = req.query as {
      registerCode?: string;
      from?: string;
      to?: string;
      limit?: string;
    };

    const range = parseDateBounds(q);
    if (range.error) return reply.status(400).send({ error: range.error });

    let limit = 100;
    if (q.limit !== undefined && q.limit !== "") {
      const parsedLimit = Number(q.limit);
      if (!Number.isFinite(parsedLimit) || parsedLimit < 1) {
        return reply.status(400).send({ error: "Invalid 'limit' query parameter." });
      }
      limit = Math.min(500, Math.max(1, Math.trunc(parsedLimit)));
    }

    const conds: SQL[] = [];
    const registerFilter = q.registerCode?.trim();
    if (registerFilter && registerFilter !== "all") {
      conds.push(eq(fiscalJournalEntries.registerCode, registerFilter));
    }
    if (range.fromDate) conds.push(gte(fiscalJournalEntries.soldAt, range.fromDate));
    if (range.toDate) conds.push(lte(fiscalJournalEntries.soldAt, range.toDate));
    const whereClause = conds.length > 0 ? and(...conds) : undefined;

    const [rows, countRes, regRows] = await Promise.all([
      db
        .select()
        .from(fiscalJournalEntries)
        .where(whereClause)
        .orderBy(desc(fiscalJournalEntries.createdAt), desc(fiscalJournalEntries.fiscalSeq))
        .limit(limit),
      db
        .select({ total: sql<number>`count(*)::int` })
        .from(fiscalJournalEntries)
        .where(whereClause),
      db
        .selectDistinct({ registerCode: fiscalJournalEntries.registerCode })
        .from(fiscalJournalEntries)
        .orderBy(asc(fiscalJournalEntries.registerCode)),
    ]);

    const entries: FiscalJournalEntryDto[] = rows.map((r) => ({
      id: r.id,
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
      soldAt: r.soldAt instanceof Date ? r.soldAt.toISOString() : String(r.soldAt),
      storeTaxId: r.storeTaxId,
      prevEntryHash: r.prevEntryHash,
      entryHash: r.entryHash,
      fiscalSignature: r.fiscalSignature,
      fiscalSignatureShort: r.fiscalSignature.slice(0, 16),
      createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : String(r.createdAt),
    }));

    return {
      totalCount: Number(countRes[0]?.total ?? entries.length),
      registers: regRows.map((r) => r.registerCode),
      entries,
    };
  });

  app.get("/api/fiscal/verify", { preHandler: fiscalReadRoles }, async (req) => {
    const q = req.query as { registerCode?: string };
    const registerCode = q.registerCode?.trim();
    return verifyRegisterFiscalChains(
      registerCode && registerCode !== "all" ? registerCode : undefined
    );
  });
}
