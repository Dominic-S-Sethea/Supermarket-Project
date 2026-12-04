import crypto from "node:crypto";
import {
  computeStoredValueLiabilitySummary,
  IssueStoredValueSchema,
  LookupStoredValueSchema,
  maskStoredValueCode,
  normalizeStoredValueCode,
  ReloadStoredValueSchema,
  type StoredValueAccountDto,
  type StoredValueAccountType,
  type StoredValueLedgerEntryDto,
  type StoredValueLedgerEntryType,
  type StoredValueStatus,
  UpdateStoredValueStatusSchema,
} from "@supermarket/shared";
import { and, asc, desc, eq, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { getPgErrorCode } from "../app.js";
import { env } from "../config/env.js";
import {
  auditLogs,
  customers,
  db,
  sales,
  storedValueAccounts,
  storedValueLedger,
  supervisorOverrides,
} from "../db/index.js";
import { escapeLikePattern } from "../lib/helpers.js";
import { requireRole } from "../plugins/auth.js";
import { createRateLimiter } from "../plugins/security.js";

type DbOrTx = Pick<typeof db, "select" | "insert" | "update" | "execute">;

class StoredValueTxError extends Error {
  constructor(
    public readonly status: 400 | 403 | 404 | 409,
    message: string
  ) {
    super(message);
  }
}

const UuidSchema = z.string().uuid();
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function generateRandomCodeBlock(len = 4): string {
  let out = "";
  for (let i = 0; i < len; i++) {
    out += CODE_ALPHABET[crypto.randomInt(0, CODE_ALPHABET.length)];
  }
  return out;
}

function generatePlaintextStoredValueCode(accountType: StoredValueAccountType): {
  issuedCode: string;
  codeLast4: string;
  codeHash: string;
} {
  const prefix =
    accountType === "gift_card" ? "GC" : accountType === "store_credit" ? "SC" : "VC";
  const b1 = generateRandomCodeBlock(4);
  const b2 = generateRandomCodeBlock(4);
  const b3 = generateRandomCodeBlock(4);
  const issuedCode = `${prefix}-${b1}-${b2}-${b3}`;
  return {
    issuedCode,
    codeLast4: b3,
    codeHash: hashStoredValueCode(issuedCode),
  };
}

export function hashStoredValueCodeWithSecret(code: string, secret: string): string {
  return crypto
    .createHmac("sha256", secret)
    .update(normalizeStoredValueCode(code))
    .digest("hex");
}

export function hashStoredValueCode(code: string): string {
  return hashStoredValueCodeWithSecret(code, env.authSecret);
}

export function getStoredValueCodeHashCandidates(code: string): string[] {
  const primary = hashStoredValueCodeWithSecret(code, env.authSecret);
  if (env.authSecretPrevious) {
    const previous = hashStoredValueCodeWithSecret(code, env.authSecretPrevious);
    if (previous !== primary) {
      return [primary, previous];
    }
  }
  return [primary];
}

function toIsoString(val: Date | string): string {
  return val instanceof Date ? val.toISOString() : String(val);
}

function toIsoStringOrNull(val: Date | string | null | undefined): string | null {
  if (!val) return null;
  return val instanceof Date ? val.toISOString() : String(val);
}

function toAccountDto(
  row: typeof storedValueAccounts.$inferSelect,
  customerName?: string | null
): StoredValueAccountDto {
  return {
    id: row.id,
    maskedCode: maskStoredValueCode(row.codeLast4),
    codeLast4: row.codeLast4,
    accountType: row.accountType as StoredValueAccountType,
    status: row.status as StoredValueStatus,
    currencyCode: row.currencyCode,
    initialBalanceCents: row.initialBalanceCents,
    currentBalanceCents: row.currentBalanceCents,
    customerId: row.customerId ?? null,
    customerName: customerName ?? null,
    issuedBy: row.issuedBy,
    issuedByUserId: row.issuedByUserId ?? null,
    issuedSaleId: row.issuedSaleId ?? null,
    expiresAt: toIsoStringOrNull(row.expiresAt),
    note: row.note ?? null,
    createdAt: toIsoString(row.createdAt),
    updatedAt: toIsoString(row.updatedAt),
  };
}

function isPastExpiration(expiresAt: Date | string | null | undefined): boolean {
  if (!expiresAt) return false;
  const ms = expiresAt instanceof Date ? expiresAt.getTime() : Date.parse(String(expiresAt));
  return Number.isFinite(ms) && ms <= Date.now();
}

export async function redeemStoredValueTx(
  tx: DbOrTx,
  params: {
    code: string;
    amountCents: number;
    expectedCurrencyCode: string;
    saleId: string;
    actorName: string;
    actorUserId: string;
  }
): Promise<
  | { ok: true; accountId: string; maskedCode: string; balanceAfterCents: number }
  | { ok: false; status: 400 | 404 | 409; message: string }
> {
  const candidates = getStoredValueCodeHashCandidates(params.code);
  const [acct] = await tx
    .select()
    .from(storedValueAccounts)
    .where(
      candidates.length > 1
        ? inArray(storedValueAccounts.codeHash, candidates)
        : eq(storedValueAccounts.codeHash, candidates[0]!)
    )
    .for("update");

  if (!acct) {
    return {
      ok: false,
      status: 404,
      message: "Stored-value gift card or voucher code not found.",
    };
  }

  const masked = maskStoredValueCode(acct.codeLast4);
  const expectedCurrency = params.expectedCurrencyCode.trim().toUpperCase();
  const accountCurrency = (acct.currencyCode || "USD").trim().toUpperCase();
  if (accountCurrency !== expectedCurrency) {
    return {
      ok: false,
      status: 409,
      message: `Stored-value account ${masked} currency (${accountCurrency}) does not match store primary currency (${expectedCurrency}).`,
    };
  }
  if (acct.status === "expired" || isPastExpiration(acct.expiresAt)) {
    return {
      ok: false,
      status: 409,
      message: `Stored-value account ${masked} is expired and cannot be redeemed.`,
    };
  }
  if (acct.status === "frozen") {
    return {
      ok: false,
      status: 409,
      message: `Stored-value account ${masked} is frozen and cannot be redeemed.`,
    };
  }
  if (acct.status === "depleted" || acct.currentBalanceCents <= 0) {
    return {
      ok: false,
      status: 409,
      message: `Stored-value account ${masked} has $0.00 remaining balance.`,
    };
  }
  if (params.amountCents <= 0) {
    return {
      ok: false,
      status: 400,
      message: "Stored-value redemption amount must be positive.",
    };
  }
  if (acct.currentBalanceCents < params.amountCents) {
    return {
      ok: false,
      status: 409,
      message: `Insufficient stored-value balance on ${masked}: available $${(
        acct.currentBalanceCents / 100
      ).toFixed(2)}, requested $${(params.amountCents / 100).toFixed(2)}.`,
    };
  }

  const nextBalance = acct.currentBalanceCents - params.amountCents;
  const nextStatus: StoredValueStatus = nextBalance === 0 ? "depleted" : "active";

  await tx
    .update(storedValueAccounts)
    .set({
      ...(acct.codeHash !== candidates[0] ? { codeHash: candidates[0] } : {}),
      currentBalanceCents: nextBalance,
      status: nextStatus,
      updatedAt: new Date(),
    })
    .where(eq(storedValueAccounts.id, acct.id));

  await tx.insert(storedValueLedger).values({
    accountId: acct.id,
    entryType: "redeem",
    amountCents: -params.amountCents,
    balanceAfterCents: nextBalance,
    saleId: params.saleId,
    actor: params.actorName,
    actorUserId: params.actorUserId,
    note: `POS tender redemption (${masked})`,
  });

  return {
    ok: true,
    accountId: acct.id,
    maskedCode: masked,
    balanceAfterCents: nextBalance,
  };
}

export async function reverseStoredValueForVoidTx(
  tx: DbOrTx,
  originalSaleId: string,
  voidSaleId: string,
  actorName: string,
  actorUserId: string
): Promise<{ reversedCount: number; reversedTotalCents: number }> {
  const redeemEntries = await tx
    .select({
      accountId: storedValueLedger.accountId,
      amountCents: storedValueLedger.amountCents,
    })
    .from(storedValueLedger)
    .where(
      and(
        eq(storedValueLedger.saleId, originalSaleId),
        eq(storedValueLedger.entryType, "redeem")
      )
    )
    .orderBy(asc(storedValueLedger.accountId));

  if (redeemEntries.length === 0) {
    return { reversedCount: 0, reversedTotalCents: 0 };
  }

  const restoreByAccount = new Map<string, number>();
  for (const row of redeemEntries) {
    const absAmount = Math.abs(Number(row.amountCents ?? 0));
    if (absAmount <= 0) continue;
    restoreByAccount.set(row.accountId, (restoreByAccount.get(row.accountId) ?? 0) + absAmount);
  }

  const accountIds = Array.from(restoreByAccount.keys()).sort();
  let reversedCount = 0;
  let reversedTotalCents = 0;

  for (const accountId of accountIds) {
    const restoreAmount = restoreByAccount.get(accountId) ?? 0;
    if (restoreAmount <= 0) continue;

    const [acct] = await tx
      .select()
      .from(storedValueAccounts)
      .where(eq(storedValueAccounts.id, accountId))
      .for("update");
    if (!acct) continue;

    const nextBalance = acct.currentBalanceCents + restoreAmount;
    const nextStatus: StoredValueStatus =
      acct.status === "depleted" && nextBalance > 0
        ? "active"
        : (acct.status as StoredValueStatus);

    await tx
      .update(storedValueAccounts)
      .set({
        currentBalanceCents: nextBalance,
        status: nextStatus,
        updatedAt: new Date(),
      })
      .where(eq(storedValueAccounts.id, acct.id));

    await tx.insert(storedValueLedger).values({
      accountId: acct.id,
      entryType: "void_reversal",
      amountCents: restoreAmount,
      balanceAfterCents: nextBalance,
      saleId: voidSaleId,
      actor: actorName,
      actorUserId,
      note: `Void reversal of sale ${originalSaleId}`,
    });

    await tx.insert(auditLogs).values({
      actor: actorName,
      actorUserId,
      action: "stored_value_void_reversal",
      entityType: "stored_value_account",
      entityId: acct.id,
      detailsJson: {
        maskedCode: maskStoredValueCode(acct.codeLast4),
        restoredCents: restoreAmount,
        balanceAfterCents: nextBalance,
        originalSaleId,
        voidSaleId,
      },
    });

    reversedCount += 1;
    reversedTotalCents += restoreAmount;
  }

  return { reversedCount, reversedTotalCents };
}

export async function issueStoreCreditRefundTx(
  tx: DbOrTx,
  params: {
    amountCents: number;
    saleId: string;
    customerId: string | null;
    currencyCode?: string;
    actorName: string;
    actorUserId: string;
    note?: string;
  }
): Promise<{
  accountId: string;
  maskedCode: string;
  issuedCode: string;
  amountCents: number;
}> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const { issuedCode, codeLast4, codeHash } = generatePlaintextStoredValueCode("store_credit");
    try {
      const [acct] = await tx
        .insert(storedValueAccounts)
        .values({
          codeHash,
          codeLast4,
          accountType: "store_credit",
          status: "active",
          currencyCode: params.currencyCode ?? "USD",
          initialBalanceCents: params.amountCents,
          currentBalanceCents: params.amountCents,
          customerId: params.customerId,
          issuedBy: params.actorName,
          issuedByUserId: params.actorUserId,
          issuedSaleId: params.saleId,
          note: params.note ?? "POS refund issued as store credit",
        })
        .returning();

      await tx.insert(storedValueLedger).values({
        accountId: acct.id,
        entryType: "refund_issue",
        amountCents: params.amountCents,
        balanceAfterCents: params.amountCents,
        saleId: params.saleId,
        actor: params.actorName,
        actorUserId: params.actorUserId,
        note: params.note ?? "POS refund store credit issuance",
      });

      const maskedCode = maskStoredValueCode(codeLast4);
      await tx.insert(auditLogs).values({
        actor: params.actorName,
        actorUserId: params.actorUserId,
        action: "stored_value_refund_issue",
        entityType: "stored_value_account",
        entityId: acct.id,
        detailsJson: {
          maskedCode,
          accountType: "store_credit",
          amountCents: params.amountCents,
          saleId: params.saleId,
        },
      });

      return {
        accountId: acct.id,
        maskedCode,
        issuedCode,
        amountCents: params.amountCents,
      };
    } catch (err) {
      if (getPgErrorCode(err) === "23505" && attempt < 4) continue;
      throw err;
    }
  }
  throw new Error("Failed to generate unique store credit code.");
}

export async function storedValueRoutes(app: FastifyInstance) {
  const financeOpsReadRoles = [requireRole(["owner", "manager", "accountant"])];
  const managerOwnerRoles = [requireRole(["owner", "manager"])];
  const lookupLimiter = createRateLimiter({
    keyPrefix: "stored_value_lookup",
    windowMs: 60_000,
    max: env.isTest ? 300 : 60,
  });

  // 1. Stored-Value Accounts Register & Deferred Liability Summary
  app.get("/api/stored-value/accounts", { preHandler: financeOpsReadRoles }, async (req, reply) => {
    const q = req.query as { status?: string; accountType?: string; search?: string };
    const conds: SQL[] = [];

    if (q.status && q.status !== "all") {
      if (!["active", "depleted", "frozen", "expired"].includes(q.status)) {
        return reply.status(400).send({ error: "Invalid stored-value status filter." });
      }
      conds.push(eq(storedValueAccounts.status, q.status));
    }
    if (q.accountType && q.accountType !== "all") {
      if (!["gift_card", "store_credit", "paper_voucher"].includes(q.accountType)) {
        return reply.status(400).send({ error: "Invalid stored-value accountType filter." });
      }
      conds.push(eq(storedValueAccounts.accountType, q.accountType));
    }
    if (q.search?.trim()) {
      const pat = `%${escapeLikePattern(q.search.trim().slice(0, 80))}%`;
      conds.push(
        or(
          ilike(storedValueAccounts.codeLast4, pat),
          ilike(storedValueAccounts.issuedBy, pat),
          ilike(customers.fullName, pat),
          ilike(storedValueAccounts.note, pat)
        )!
      );
    }

    const whereClause = conds.length > 0 ? and(...conds) : undefined;

    const [filteredRows, allAccountsForSummary, ledgerAggRows] = await Promise.all([
      db
        .select({
          account: storedValueAccounts,
          customerName: customers.fullName,
        })
        .from(storedValueAccounts)
        .leftJoin(customers, eq(storedValueAccounts.customerId, customers.id))
        .where(whereClause)
        .orderBy(desc(storedValueAccounts.createdAt))
        .limit(200),
      db
        .select({
          id: storedValueAccounts.id,
          status: storedValueAccounts.status,
          accountType: storedValueAccounts.accountType,
          initialBalanceCents: storedValueAccounts.initialBalanceCents,
          currentBalanceCents: storedValueAccounts.currentBalanceCents,
          expiresAt: storedValueAccounts.expiresAt,
        })
        .from(storedValueAccounts),
      db
        .select({
          accountId: storedValueLedger.accountId,
          loadedCents: sql<number>`coalesce(sum(case when ${storedValueLedger.entryType} in ('issue', 'reload', 'refund_issue') then ${storedValueLedger.amountCents} else 0 end), 0)::bigint`,
          redeemedCents: sql<number>`greatest(0, coalesce(sum(case when ${storedValueLedger.entryType} = 'redeem' then -${storedValueLedger.amountCents} when ${storedValueLedger.entryType} = 'void_reversal' then -${storedValueLedger.amountCents} else 0 end), 0))::bigint`,
        })
        .from(storedValueLedger)
        .groupBy(storedValueLedger.accountId),
    ]);

    const ledgerAggMap = new Map(
      ledgerAggRows.map((r) => [
        r.accountId,
        {
          loadedCents: Number(r.loadedCents ?? 0),
          redeemedCents: Number(r.redeemedCents ?? 0),
        },
      ])
    );

    const summary = computeStoredValueLiabilitySummary(
      allAccountsForSummary.map((a) => {
        const agg = ledgerAggMap.get(a.id);
        const effectiveStatus: StoredValueStatus =
          a.status === "active" && isPastExpiration(a.expiresAt)
            ? "expired"
            : (a.status as StoredValueStatus);
        return {
          status: effectiveStatus,
          accountType: a.accountType,
          initialBalanceCents: a.initialBalanceCents,
          currentBalanceCents: a.currentBalanceCents,
          ...(agg
            ? { totalLoadedCents: agg.loadedCents, totalRedeemedCents: agg.redeemedCents }
            : {}),
        };
      })
    );

    const accounts = filteredRows.map((r) => toAccountDto(r.account, r.customerName));
    return { summary, accounts };
  });

  // 2. Stored-Value Account Ledger History
  app.get(
    "/api/stored-value/accounts/:id/ledger",
    { preHandler: financeOpsReadRoles },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      if (!UuidSchema.safeParse(id).success) {
        return reply.status(400).send({ error: "Invalid stored-value account ID format." });
      }

      const [acctRow] = await db
        .select({
          account: storedValueAccounts,
          customerName: customers.fullName,
        })
        .from(storedValueAccounts)
        .leftJoin(customers, eq(storedValueAccounts.customerId, customers.id))
        .where(eq(storedValueAccounts.id, id))
        .limit(1);

      if (!acctRow) {
        return reply.status(404).send({ error: "Stored-value account not found." });
      }

      const ledgerRows = await db
        .select({
          entry: storedValueLedger,
          receiptNo: sales.receiptNo,
        })
        .from(storedValueLedger)
        .leftJoin(sales, eq(storedValueLedger.saleId, sales.id))
        .where(eq(storedValueLedger.accountId, id))
        .orderBy(desc(storedValueLedger.createdAt));

      const ledger: StoredValueLedgerEntryDto[] = ledgerRows.map((r) => ({
        id: r.entry.id,
        accountId: r.entry.accountId,
        entryType: r.entry.entryType as StoredValueLedgerEntryType,
        amountCents: r.entry.amountCents,
        balanceAfterCents: r.entry.balanceAfterCents,
        saleId: r.entry.saleId ?? null,
        receiptNo: r.receiptNo ?? null,
        actor: r.entry.actor,
        note: r.entry.note ?? null,
        createdAt: toIsoString(r.entry.createdAt),
      }));

      return {
        account: toAccountDto(acctRow.account, acctRow.customerName),
        ledger,
      };
    }
  );

  // 3. Cashier/Manager Stored-Value Balance Lookup (Rate-Limited, Keyed Hash)
  app.post(
    "/api/stored-value/lookup",
    { preHandler: [requireRole(["owner", "manager", "cashier"]), lookupLimiter] },
    async (req, reply) => {
      const parsed = LookupStoredValueSchema.safeParse(req.body);
      if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() });

      const candidates = getStoredValueCodeHashCandidates(parsed.data.code);
      const [acct] = await db
        .select()
        .from(storedValueAccounts)
        .where(
          candidates.length > 1
            ? inArray(storedValueAccounts.codeHash, candidates)
            : eq(storedValueAccounts.codeHash, candidates[0]!)
        )
        .limit(1);

      if (!acct) {
        return reply.status(404).send({ error: "Stored-value code not found." });
      }

      if (acct.codeHash !== candidates[0]) {
        await db
          .update(storedValueAccounts)
          .set({
            codeHash: candidates[0],
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(storedValueAccounts.id, acct.id),
              eq(storedValueAccounts.codeHash, acct.codeHash)
            )
          );
      }

      const effectiveStatus: StoredValueStatus =
        acct.status === "active" && isPastExpiration(acct.expiresAt)
          ? "expired"
          : (acct.status as StoredValueStatus);

      return {
        account: {
          id: acct.id,
          maskedCode: maskStoredValueCode(acct.codeLast4),
          accountType: acct.accountType as StoredValueAccountType,
          status: effectiveStatus,
          currentBalanceCents: acct.currentBalanceCents,
          currencyCode: acct.currencyCode,
          expiresAt: toIsoStringOrNull(acct.expiresAt),
        },
      };
    }
  );

  // 4. Issue New Gift Card, Store Credit, or Paper Voucher
  app.post(
    "/api/stored-value/accounts",
    { preHandler: [requireRole(["owner", "manager", "cashier"])] },
    async (req, reply) => {
      const parsed = IssueStoredValueSchema.safeParse(req.body);
      if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() });
      const data = parsed.data;
      const actor = req.authUser!;

      if (actor.role === "cashier" && data.accountType !== "gift_card") {
        return reply.status(403).send({
          error:
            "Cashiers may only issue gift cards; store credit and paper vouchers require manager or owner authorization.",
        });
      }
      if (actor.role === "cashier" && !data.issuedSaleId && !data.supervisorOverrideId) {
        return reply.status(403).send({
          error:
            "Cashiers cannot issue standalone gift cards without a settled POS issuedSaleId or an active supervisorOverrideId.",
        });
      }

      let customerName: string | null = null;
      if (data.customerId) {
        const [cust] = await db
          .select({ id: customers.id, fullName: customers.fullName })
          .from(customers)
          .where(eq(customers.id, data.customerId))
          .limit(1);
        if (!cust) {
          return reply.status(404).send({ error: "Referenced customerId not found." });
        }
        customerName = cust.fullName;
      }

      const expiresAtDate = data.expiresAt
        ? new Date(data.expiresAt)
        : data.validDays
          ? new Date(Date.now() + data.validDays * 86400_000)
          : null;

      for (let attempt = 0; attempt < 5; attempt++) {
        const { issuedCode, codeLast4, codeHash } = generatePlaintextStoredValueCode(
          data.accountType
        );
        try {
          const created = await db.transaction(async (tx) => {
            let linkedSaleId: string | null = null;
            let consumedOverrideId: string | null = null;

            if (data.issuedSaleId) {
              const [lockedSale] = await tx
                .select({
                  id: sales.id,
                  kind: sales.kind,
                  totalCents: sales.totalCents,
                })
                .from(sales)
                .where(eq(sales.id, data.issuedSaleId))
                .for("update");
              if (!lockedSale) {
                throw new StoredValueTxError(404, "Referenced issuedSaleId was not found.");
              }
              if (lockedSale.kind !== "sale") {
                throw new StoredValueTxError(
                  409,
                  "Referenced issuedSaleId must be a completed sale receipt."
                );
              }
              if (lockedSale.totalCents < data.initialBalanceCents) {
                throw new StoredValueTxError(
                  409,
                  `Sale total (${lockedSale.totalCents}c) is less than gift card initial balance (${data.initialBalanceCents}c).`
                );
              }
              const [voidRow] = await tx
                .select({ id: sales.id })
                .from(sales)
                .where(and(eq(sales.originalSaleId, data.issuedSaleId), eq(sales.kind, "void")))
                .limit(1);
              if (voidRow) {
                throw new StoredValueTxError(
                  409,
                  "Cannot issue stored-value card against a voided sale."
                );
              }
              const [alreadyLinked] = await tx
                .select({ id: storedValueAccounts.id })
                .from(storedValueAccounts)
                .where(eq(storedValueAccounts.issuedSaleId, data.issuedSaleId))
                .limit(1);
              if (alreadyLinked) {
                throw new StoredValueTxError(
                  409,
                  "Referenced issuedSaleId has already been used to issue a stored-value account."
                );
              }
              linkedSaleId = lockedSale.id;
            } else if (data.supervisorOverrideId) {
              const [ov] = await tx
                .select()
                .from(supervisorOverrides)
                .where(eq(supervisorOverrides.id, data.supervisorOverrideId))
                .for("update");
              if (!ov) {
                throw new StoredValueTxError(404, "Referenced supervisorOverrideId was not found.");
              }
              if (ov.actionType !== "stored_value_issue") {
                throw new StoredValueTxError(
                  403,
                  `Supervisor override actionType "${ov.actionType}" is not authorized for stored-value issuance.`
                );
              }
              if (ov.cashierUserId !== actor.id) {
                throw new StoredValueTxError(
                  403,
                  "Supervisor override token belongs to a different cashier session."
                );
              }
              if (ov.consumedAt !== null || ov.consumedBySaleId !== null) {
                throw new StoredValueTxError(
                  409,
                  "Supervisor override token has already been consumed."
                );
              }
              if (new Date(ov.expiresAt).getTime() <= Date.now()) {
                throw new StoredValueTxError(409, "Supervisor override token has expired.");
              }
              await tx
                .update(supervisorOverrides)
                .set({ consumedAt: new Date() })
                .where(eq(supervisorOverrides.id, ov.id));
              consumedOverrideId = ov.id;
            }

            const [acct] = await tx
              .insert(storedValueAccounts)
              .values({
                codeHash,
                codeLast4,
                accountType: data.accountType,
                status: "active",
                currencyCode: data.currencyCode,
                initialBalanceCents: data.initialBalanceCents,
                currentBalanceCents: data.initialBalanceCents,
                customerId: data.customerId ?? null,
                issuedBy: actor.fullName,
                issuedByUserId: actor.id,
                issuedSaleId: linkedSaleId,
                expiresAt: expiresAtDate,
                note: data.note ?? null,
              })
              .returning();

            await tx.insert(storedValueLedger).values({
              accountId: acct.id,
              entryType: "issue",
              amountCents: data.initialBalanceCents,
              balanceAfterCents: data.initialBalanceCents,
              saleId: linkedSaleId,
              actor: actor.fullName,
              actorUserId: actor.id,
              note: data.note ?? `Issued ${data.accountType}`,
            });

            await tx.insert(auditLogs).values({
              actor: actor.fullName,
              actorUserId: actor.id,
              action: "stored_value_issue",
              entityType: "stored_value_account",
              entityId: acct.id,
              detailsJson: {
                maskedCode: maskStoredValueCode(codeLast4),
                accountType: data.accountType,
                initialBalanceCents: data.initialBalanceCents,
                currencyCode: data.currencyCode,
                issuedSaleId: linkedSaleId,
                supervisorOverrideId: consumedOverrideId,
              },
            });

            return acct;
          });

          return reply.status(201).send({
            issuedCode,
            account: toAccountDto(created, customerName),
          });
        } catch (err) {
          if (err instanceof StoredValueTxError) {
            return reply.status(err.status).send({ error: err.message });
          }
          if (getPgErrorCode(err) === "23505" && attempt < 4) continue;
          throw err;
        }
      }

      return reply.status(500).send({ error: "Could not allocate unique stored-value code." });
    }
  );

  // 5. Reload Existing Stored-Value Account
  app.post(
    "/api/stored-value/accounts/:id/reload",
    { preHandler: managerOwnerRoles },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      if (!UuidSchema.safeParse(id).success) {
        return reply.status(400).send({ error: "Invalid stored-value account ID format." });
      }
      const parsed = ReloadStoredValueSchema.safeParse(req.body);
      if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() });
      const data = parsed.data;
      const actor = req.authUser!;

      const outcome = await db.transaction(async (tx) => {
        const [acct] = await tx
          .select()
          .from(storedValueAccounts)
          .where(eq(storedValueAccounts.id, id))
          .for("update");
        if (!acct) return { errorStatus: 404 as const, error: "Stored-value account not found." };
        if (acct.status === "frozen" || acct.status === "expired" || isPastExpiration(acct.expiresAt)) {
          return {
            errorStatus: 409 as const,
            error: `Cannot reload stored-value account in "${acct.status}" status.`,
          };
        }

        const nextBalance = acct.currentBalanceCents + data.amountCents;
        const [updated] = await tx
          .update(storedValueAccounts)
          .set({
            currentBalanceCents: nextBalance,
            status: "active",
            updatedAt: new Date(),
          })
          .where(eq(storedValueAccounts.id, id))
          .returning();

        await tx.insert(storedValueLedger).values({
          accountId: acct.id,
          entryType: "reload",
          amountCents: data.amountCents,
          balanceAfterCents: nextBalance,
          actor: actor.fullName,
          actorUserId: actor.id,
          note: data.note ?? "Balance reload",
        });

        await tx.insert(auditLogs).values({
          actor: actor.fullName,
          actorUserId: actor.id,
          action: "stored_value_reload",
          entityType: "stored_value_account",
          entityId: acct.id,
          detailsJson: {
            maskedCode: maskStoredValueCode(acct.codeLast4),
            amountCents: data.amountCents,
            balanceAfterCents: nextBalance,
            note: data.note ?? null,
          },
        });

        let customerName: string | null = null;
        if (updated.customerId) {
          const [cust] = await tx
            .select({ fullName: customers.fullName })
            .from(customers)
            .where(eq(customers.id, updated.customerId))
            .limit(1);
          customerName = cust?.fullName ?? null;
        }

        return { errorStatus: null, account: toAccountDto(updated, customerName) };
      });

      if (outcome.errorStatus) {
        return reply.status(outcome.errorStatus).send({ error: outcome.error });
      }
      return { account: outcome.account };
    }
  );

  // 6. Freeze, Unfreeze, or Expire Stored-Value Account
  app.patch(
    "/api/stored-value/accounts/:id/status",
    { preHandler: managerOwnerRoles },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      if (!UuidSchema.safeParse(id).success) {
        return reply.status(400).send({ error: "Invalid stored-value account ID format." });
      }
      const parsed = UpdateStoredValueStatusSchema.safeParse(req.body);
      if (!parsed.success) return reply.status(400).send({ error: parsed.error.flatten() });
      const data = parsed.data;
      const actor = req.authUser!;

      const outcome = await db.transaction(async (tx) => {
        const [acct] = await tx
          .select()
          .from(storedValueAccounts)
          .where(eq(storedValueAccounts.id, id))
          .for("update");
        if (!acct) return { errorStatus: 404 as const, error: "Stored-value account not found." };

        if (data.status === "active" && acct.currentBalanceCents <= 0) {
          return {
            errorStatus: 409 as const,
            error: "Cannot set a $0.00 depleted stored-value account to active; reload it first.",
          };
        }
        if (data.status === "active" && isPastExpiration(acct.expiresAt)) {
          return {
            errorStatus: 409 as const,
            error: "Cannot reactivate a stored-value account that is past its expiration date.",
          };
        }

        const [updated] = await tx
          .update(storedValueAccounts)
          .set({
            status: data.status,
            updatedAt: new Date(),
          })
          .where(eq(storedValueAccounts.id, id))
          .returning();

        if (data.status === "frozen" || data.status === "expired") {
          await tx.insert(storedValueLedger).values({
            accountId: acct.id,
            entryType: data.status === "frozen" ? "freeze" : "expire",
            amountCents: 0,
            balanceAfterCents: updated.currentBalanceCents,
            actor: actor.fullName,
            actorUserId: actor.id,
            note: data.note ?? `Account marked ${data.status}`,
          });
        }

        await tx.insert(auditLogs).values({
          actor: actor.fullName,
          actorUserId: actor.id,
          action: "stored_value_status_update",
          entityType: "stored_value_account",
          entityId: acct.id,
          detailsJson: {
            maskedCode: maskStoredValueCode(acct.codeLast4),
            previousStatus: acct.status,
            status: data.status,
            note: data.note ?? null,
          },
        });

        let customerName: string | null = null;
        if (updated.customerId) {
          const [cust] = await tx
            .select({ fullName: customers.fullName })
            .from(customers)
            .where(eq(customers.id, updated.customerId))
            .limit(1);
          customerName = cust?.fullName ?? null;
        }

        return { errorStatus: null, account: toAccountDto(updated, customerName) };
      });

      if (outcome.errorStatus) {
        return reply.status(outcome.errorStatus).send({ error: outcome.error });
      }
      return { account: outcome.account };
    }
  );
}
