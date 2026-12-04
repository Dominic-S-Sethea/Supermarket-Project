import { generateUuidV7 } from "@supermarket/shared";
import { and, asc, eq, inArray, or } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import {
  auditLogs,
  db,
  fiscalJournalEntries,
  goodsReceipts,
  grnLines,
  inventoryBatches,
  locationStockBalances,
  pool,
  productBarcodes,
  products,
  purchaseOrderLines,
  purchaseOrders,
  saleLines,
  salePayments,
  sales,
  stockBaselines,
  stockMovements,
  storeSettings,
  storedValueAccounts,
  storedValueLedger,
  supervisorOverrides,
  supplierInvoiceDiscrepancies,
  supplierInvoiceLines,
  supplierInvoices,
  suppliers,
  taxRates,
  userSessions,
} from "../db/index.js";
import { verifySessionToken } from "../plugins/auth.js";

const runTag = generateUuidV7().slice(-8);
const REGISTER_CODE = `REG-P0-${runTag}`;

let app: Awaited<ReturnType<typeof buildApp>>;
let ownerToken = "";
let managerToken = "";
let cashier1Token = "";
let cashier4Token = "";
let accountantToken = "";
let storePrimaryCurrency = "USD";

let testProductId = "";
let testBarcode = "";
let testPackQty = 1;
let testPackLabel = "Single";
let testUnitPriceCents = 1000;
let testUnitCostCents = 600;
let testTaxRateBp = 0;
let testTaxInclusive = false;

let origBaselineQty = 0;
let origBatchSnapshots: { id: string; qtyRemaining: number; status: string }[] = [];
let origLocBalanceSnapshots: { id: string; quantity: number }[] = [];

let testSupplierId = "";
let testPoId = "";
let testGrnId = "";

const createdSessionJtis: string[] = [];
const createdSaleIds: string[] = [];
const createdStoredValueIds: string[] = [];
const createdOverrideIds: string[] = [];
const createdInvoiceIds: string[] = [];

const authHeaders = (token: string) => ({ authorization: `Bearer ${token}` });

function computeLinePricing(qtyPacks = 1) {
  const lineSub = testUnitPriceCents * qtyPacks;
  const taxCents = testTaxInclusive
    ? Math.round((lineSub * testTaxRateBp) / (10_000 + testTaxRateBp))
    : Math.round((lineSub * testTaxRateBp) / 10_000);
  const lineTotalCents = testTaxInclusive ? lineSub : lineSub + taxCents;
  return { taxCents, lineTotalCents };
}

function buildSaleLine(qtyPacks = 1) {
  const { taxCents, lineTotalCents } = computeLinePricing(qtyPacks);
  return {
    id: generateUuidV7(),
    productId: testProductId,
    scannedBarcode: testBarcode,
    packLabel: testPackLabel,
    packQty: testPackQty,
    qtyPacks,
    unitPriceCents: testUnitPriceCents,
    unitCostCents: testUnitCostCents,
    discountCents: 0,
    taxRateBp: testTaxRateBp,
    taxCents,
    lineTotalCents,
  };
}

async function cleanupSalesByIds(saleIds: string[]) {
  if (saleIds.length === 0) return;

  const linkedAccounts = await db
    .select({ id: storedValueAccounts.id })
    .from(storedValueAccounts)
    .where(inArray(storedValueAccounts.issuedSaleId, saleIds));
  const ledgerLinkedAccounts = await db
    .select({ accountId: storedValueLedger.accountId })
    .from(storedValueLedger)
    .where(inArray(storedValueLedger.saleId, saleIds));
  const extraAccountIds = Array.from(
    new Set([
      ...linkedAccounts.map((a) => a.id),
      ...ledgerLinkedAccounts.map((l) => l.accountId),
    ])
  );

  await db
    .delete(fiscalJournalEntries)
    .where(
      or(
        inArray(fiscalJournalEntries.saleId, saleIds),
        inArray(fiscalJournalEntries.originalSaleId, saleIds)
      )
    );
  await db.delete(storedValueLedger).where(inArray(storedValueLedger.saleId, saleIds));
  await db.delete(storedValueAccounts).where(inArray(storedValueAccounts.issuedSaleId, saleIds));
  if (extraAccountIds.length > 0) {
    await db.delete(auditLogs).where(inArray(auditLogs.entityId, extraAccountIds));
  }
  await db.delete(stockMovements).where(inArray(stockMovements.refId, saleIds));
  await db.delete(saleLines).where(inArray(saleLines.saleId, saleIds));
  await db.delete(salePayments).where(inArray(salePayments.saleId, saleIds));
  await db.delete(auditLogs).where(inArray(auditLogs.entityId, saleIds));
  await db
    .delete(sales)
    .where(and(inArray(sales.id, saleIds), inArray(sales.kind, ["void", "refund"])));
  await db.delete(sales).where(inArray(sales.id, saleIds));
}

async function createGiftCardAsOwner(
  amountCents: number,
  currencyCode = storePrimaryCurrency
): Promise<{ id: string; issuedCode: string }> {
  const res = await app.inject({
    method: "POST",
    url: "/api/stored-value/accounts",
    headers: authHeaders(ownerToken),
    payload: {
      accountType: "gift_card",
      initialBalanceCents: amountCents,
      currencyCode,
      note: `P0 test card ${runTag}`,
    },
  });
  expect(res.statusCode).toBe(201);
  const body = res.json() as { issuedCode: string; account: { id: string } };
  createdStoredValueIds.push(body.account.id);
  return { id: body.account.id, issuedCode: body.issuedCode };
}

beforeAll(async () => {
  app = await buildApp(false);
  await app.ready();

  const [ownerRes, mgrRes, c1Res, c4Res, accRes] = await Promise.all([
    app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: "owner", pin: "1111", includeToken: true },
    }),
    app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: "manager", pin: "9999", includeToken: true },
    }),
    app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: "cashier1", pin: "1234", includeToken: true },
    }),
    app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: "cashier4", pin: "4567", includeToken: true },
    }),
    app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: "accountant", pin: "4444", includeToken: true },
    }),
  ]);

  expect(ownerRes.statusCode).toBe(200);
  expect(mgrRes.statusCode).toBe(200);
  expect(c1Res.statusCode).toBe(200);
  expect(c4Res.statusCode).toBe(200);
  expect(accRes.statusCode).toBe(200);

  ownerToken = (ownerRes.json() as { token: string }).token;
  managerToken = (mgrRes.json() as { token: string }).token;
  cashier1Token = (c1Res.json() as { token: string }).token;
  cashier4Token = (c4Res.json() as { token: string }).token;
  accountantToken = (accRes.json() as { token: string }).token;

  for (const tok of [ownerToken, managerToken, cashier1Token, cashier4Token, accountantToken]) {
    const jti = verifySessionToken(tok)?.jti;
    if (jti) createdSessionJtis.push(jti);
  }

  const [settings] = await db.select().from(storeSettings).limit(1);
  storePrimaryCurrency = settings?.primaryCurrency ?? "USD";

  // Use an existing seeded active non-recalled, non-age-checked "each" product at offset 10
  // so we never mutate the products table during parallel embeddings sync tests.
  const candidates = await db
    .select({
      id: products.id,
      avgCostCents: products.avgCostCents,
      taxRateBp: taxRates.rateBp,
      taxInclusive: taxRates.isInclusive,
    })
    .from(products)
    .innerJoin(taxRates, eq(products.taxRateId, taxRates.id))
    .where(
      and(
        eq(products.active, true),
        eq(products.recalled, false),
        eq(products.requiresAgeCheck, false),
        eq(products.unitMode, "each")
      )
    )
    .orderBy(asc(products.id))
    .offset(10)
    .limit(20);

  let picked = candidates[0]!;
  for (const c of candidates) {
    const [bc] = await db
      .select()
      .from(productBarcodes)
      .where(and(eq(productBarcodes.productId, c.id), eq(productBarcodes.packQty, 1)))
      .limit(1);
    if (bc && bc.sellPriceCents >= 50) {
      picked = c;
      testBarcode = bc.barcode;
      testPackQty = bc.packQty;
      testPackLabel = bc.packLabel;
      testUnitPriceCents = bc.sellPriceCents;
      break;
    }
  }
  expect(testBarcode).toBeTruthy();

  testProductId = picked.id;
  testUnitCostCents = picked.avgCostCents;
  testTaxRateBp = picked.taxRateBp;
  testTaxInclusive = picked.taxInclusive;

  const [baseRow] = await db
    .select()
    .from(stockBaselines)
    .where(eq(stockBaselines.productId, testProductId))
    .limit(1);
  origBaselineQty = baseRow?.quantity ?? 0;

  origBatchSnapshots = await db
    .select({
      id: inventoryBatches.id,
      qtyRemaining: inventoryBatches.qtyRemaining,
      status: inventoryBatches.status,
    })
    .from(inventoryBatches)
    .where(eq(inventoryBatches.productId, testProductId));

  origLocBalanceSnapshots = await db
    .select({
      id: locationStockBalances.id,
      quantity: locationStockBalances.quantity,
    })
    .from(locationStockBalances)
    .where(eq(locationStockBalances.productId, testProductId));

  // Setup isolated Supplier -> PO (100 units @ 100c) -> GRN (100 units received) for P0-3 AP tests
  testSupplierId = generateUuidV7();
  await db.insert(suppliers).values({
    id: testSupplierId,
    code: `SUP-P0-${runTag}`,
    name: `P0 Test Supplier ${runTag}`,
  });

  testPoId = generateUuidV7();
  await db.insert(purchaseOrders).values({
    id: testPoId,
    poNumber: `PO-P0-${runTag}`,
    supplierId: testSupplierId,
    status: "received",
    totalCases: 10,
    estimatedCostCents: 10_000,
    createdBy: "Owner",
  });

  await db.insert(purchaseOrderLines).values({
    poId: testPoId,
    productId: testProductId,
    caseQty: 10,
    orderedCases: 10,
    receivedCases: 10,
    receivedUnits: 100,
    unitCostCents: 100,
    lineTotalCents: 10_000,
  });

  testGrnId = generateUuidV7();
  await db.insert(goodsReceipts).values({
    id: testGrnId,
    supplierId: testSupplierId,
    poId: testPoId,
    receiptMode: "invoiced",
    invoiceNumber: `GRN-P0-${runTag}`,
    receivedBy: "Owner",
    totalInvoiceCents: 10_000,
  });

  await db.insert(grnLines).values({
    grnId: testGrnId,
    productId: testProductId,
    caseQty: 10,
    paidCases: 10,
    freeBonusCases: 0,
    looseUnits: 0,
    baseUnitsReceived: 100,
    invoiceLineTotalCents: 10_000,
    effectiveUnitCostCents: 100,
  });
});

afterAll(async () => {
  try {
    if (createdInvoiceIds.length > 0) {
      await db
        .delete(supplierInvoiceDiscrepancies)
        .where(inArray(supplierInvoiceDiscrepancies.supplierInvoiceId, createdInvoiceIds));
      await db
        .delete(supplierInvoiceLines)
        .where(inArray(supplierInvoiceLines.supplierInvoiceId, createdInvoiceIds));
      await db.delete(auditLogs).where(inArray(auditLogs.entityId, createdInvoiceIds));
      await db.delete(supplierInvoices).where(inArray(supplierInvoices.id, createdInvoiceIds));
    }

    await cleanupSalesByIds(createdSaleIds);

    if (createdStoredValueIds.length > 0) {
      await db.delete(auditLogs).where(inArray(auditLogs.entityId, createdStoredValueIds));
      await db
        .delete(storedValueLedger)
        .where(inArray(storedValueLedger.accountId, createdStoredValueIds));
      await db
        .delete(storedValueAccounts)
        .where(inArray(storedValueAccounts.id, createdStoredValueIds));
    }

    if (createdOverrideIds.length > 0) {
      await db.delete(auditLogs).where(inArray(auditLogs.entityId, createdOverrideIds));
      await db
        .delete(supervisorOverrides)
        .where(inArray(supervisorOverrides.id, createdOverrideIds));
    }

    if (testGrnId) {
      await db.delete(grnLines).where(eq(grnLines.grnId, testGrnId));
      await db.delete(goodsReceipts).where(eq(goodsReceipts.id, testGrnId));
    }
    if (testPoId) {
      await db.delete(purchaseOrderLines).where(eq(purchaseOrderLines.poId, testPoId));
      await db.delete(purchaseOrders).where(eq(purchaseOrders.id, testPoId));
    }
    if (testSupplierId) {
      await db.delete(suppliers).where(eq(suppliers.id, testSupplierId));
    }

    // Restore product stock snapshots
    if (testProductId) {
      await db
        .update(stockBaselines)
        .set({ quantity: origBaselineQty })
        .where(eq(stockBaselines.productId, testProductId));
      for (const b of origBatchSnapshots) {
        await db
          .update(inventoryBatches)
          .set({ qtyRemaining: b.qtyRemaining, status: b.status })
          .where(eq(inventoryBatches.id, b.id));
      }
      for (const lb of origLocBalanceSnapshots) {
        await db
          .update(locationStockBalances)
          .set({ quantity: lb.quantity })
          .where(eq(locationStockBalances.id, lb.id));
      }
    }

    if (createdSessionJtis.length > 0) {
      await db.delete(userSessions).where(inArray(userSessions.jti, createdSessionJtis));
    }
  } finally {
    await app.close();
    await pool.end();
  }
});

describe("Step 1 P0 Remediation Black-Box Tests (P0-1, P0-2, P0-3)", () => {
  describe("P0-1 (DBF-1): POS Void & Refund Tender Parity", () => {
    it("blocks voiding a voucher-paid sale with cash and succeeds with matching voucher + cash legs while restoring stored-value balance", async () => {
      const line1 = buildSaleLine(2);
      const svLeg = Math.floor(line1.lineTotalCents / 2);
      const cashLeg = line1.lineTotalCents - svLeg;

      const card = await createGiftCardAsOwner(svLeg);
      const saleId = generateUuidV7();
      const badVoidId = generateUuidV7();
      const goodVoidId = generateUuidV7();
      createdSaleIds.push(saleId, badVoidId, goodVoidId);

      const saleRes = await app.inject({
        method: "POST",
        url: "/api/pos/sales",
        headers: authHeaders(cashier1Token),
        payload: {
          id: saleId,
          registerCode: REGISTER_CODE,
          receiptNo: `P01-SPLIT-${saleId.slice(-6)}`,
          kind: "sale",
          soldAt: new Date().toISOString(),
          lines: [line1],
          payments: [
            { id: generateUuidV7(), method: "voucher", amountCents: svLeg, externalRef: card.issuedCode },
            { id: generateUuidV7(), method: "cash", amountCents: cashLeg },
          ],
        },
      });
      expect(saleRes.statusCode).toBe(201);

      // Gift card is depleted after full redemption
      const [afterSaleCard] = await db
        .select()
        .from(storedValueAccounts)
        .where(eq(storedValueAccounts.id, card.id));
      expect(afterSaleCard?.currentBalanceCents).toBe(0);
      expect(afterSaleCard?.status).toBe("depleted");

      // Attempt void laundering voucher into cash -> 400 rejected
      const badVoidRes = await app.inject({
        method: "POST",
        url: "/api/pos/sales",
        headers: authHeaders(ownerToken),
        payload: {
          id: badVoidId,
          registerCode: REGISTER_CODE,
          receiptNo: `P01-BADVOID-${badVoidId.slice(-6)}`,
          kind: "void",
          originalSaleId: saleId,
          soldAt: new Date().toISOString(),
          lines: [{ ...line1, id: generateUuidV7() }],
          payments: [{ id: generateUuidV7(), method: "cash", amountCents: line1.lineTotalCents }],
        },
      });
      expect(badVoidRes.statusCode).toBe(400);

      // Void with matching voucher + cash legs -> 201 and restores stored-value balance to active
      const goodVoidRes = await app.inject({
        method: "POST",
        url: "/api/pos/sales",
        headers: authHeaders(ownerToken),
        payload: {
          id: goodVoidId,
          registerCode: REGISTER_CODE,
          receiptNo: `P01-GOODVOID-${goodVoidId.slice(-6)}`,
          kind: "void",
          originalSaleId: saleId,
          soldAt: new Date().toISOString(),
          lines: [{ ...line1, id: generateUuidV7() }],
          payments: [
            { id: generateUuidV7(), method: "voucher", amountCents: svLeg },
            { id: generateUuidV7(), method: "cash", amountCents: cashLeg },
          ],
        },
      });
      expect(goodVoidRes.statusCode).toBe(201);

      const [restoredCard] = await db
        .select()
        .from(storedValueAccounts)
        .where(eq(storedValueAccounts.id, card.id));
      expect(restoredCard?.currentBalanceCents).toBe(svLeg);
      expect(restoredCard?.status).toBe("active");
    });

    it("rejects void when cash reversal leg exceeds original cash paid on a cash+card split sale", async () => {
      const saleId = generateUuidV7();
      const excessCashVoidId = generateUuidV7();
      createdSaleIds.push(saleId, excessCashVoidId);

      const line = buildSaleLine(2);
      const cashLeg = Math.floor(line.lineTotalCents / 2);
      const cardLeg = line.lineTotalCents - cashLeg;

      const saleRes = await app.inject({
        method: "POST",
        url: "/api/pos/sales",
        headers: authHeaders(cashier1Token),
        payload: {
          id: saleId,
          registerCode: REGISTER_CODE,
          receiptNo: `P01-CC-${saleId.slice(-6)}`,
          kind: "sale",
          soldAt: new Date().toISOString(),
          lines: [line],
          payments: [
            { id: generateUuidV7(), method: "cash", amountCents: cashLeg },
            { id: generateUuidV7(), method: "card", amountCents: cardLeg },
          ],
        },
      });
      expect(saleRes.statusCode).toBe(201);

      const badVoidRes = await app.inject({
        method: "POST",
        url: "/api/pos/sales",
        headers: authHeaders(ownerToken),
        payload: {
          id: excessCashVoidId,
          registerCode: REGISTER_CODE,
          receiptNo: `P01-CCVOID-${excessCashVoidId.slice(-6)}`,
          kind: "void",
          originalSaleId: saleId,
          soldAt: new Date().toISOString(),
          lines: [{ ...line, id: generateUuidV7() }],
          payments: [{ id: generateUuidV7(), method: "cash", amountCents: line.lineTotalCents }],
        },
      });
      expect(badVoidRes.statusCode).toBe(400);
    });

    it("blocks cash refund of card or voucher sales, rejects method='voucher' refunds, issues store_credit on stored-value refunds, and caps cumulative partial refunds per tender leg", async () => {
      // 1. Card-paid sale cannot be refunded via cash (400)
      const cardSaleId = generateUuidV7();
      const cardCashRefundId = generateUuidV7();
      createdSaleIds.push(cardSaleId, cardCashRefundId);

      const cardLine = buildSaleLine(1);
      const cardSaleRes = await app.inject({
        method: "POST",
        url: "/api/pos/sales",
        headers: authHeaders(cashier1Token),
        payload: {
          id: cardSaleId,
          registerCode: REGISTER_CODE,
          receiptNo: `P01-CARD-${cardSaleId.slice(-6)}`,
          kind: "sale",
          soldAt: new Date().toISOString(),
          lines: [cardLine],
          payments: [{ id: generateUuidV7(), method: "card", amountCents: cardLine.lineTotalCents }],
        },
      });
      expect(cardSaleRes.statusCode).toBe(201);

      const cardToCashRes = await app.inject({
        method: "POST",
        url: "/api/pos/sales",
        headers: authHeaders(ownerToken),
        payload: {
          id: cardCashRefundId,
          registerCode: REGISTER_CODE,
          receiptNo: `P01-C2C-${cardCashRefundId.slice(-6)}`,
          kind: "refund",
          originalSaleId: cardSaleId,
          soldAt: new Date().toISOString(),
          lines: [{ ...cardLine, id: generateUuidV7() }],
          payments: [{ id: generateUuidV7(), method: "cash", amountCents: cardLine.lineTotalCents }],
        },
      });
      expect(cardToCashRes.statusCode).toBe(400);

      // 2. Voucher-paid sale: cash refund -> 400, method='voucher' refund -> 400, store_credit refund -> 201 issuing new store_credit
      const svLine = buildSaleLine(1);
      const giftCard = await createGiftCardAsOwner(svLine.lineTotalCents);
      const svSaleId = generateUuidV7();
      const svCashRefundId = generateUuidV7();
      const svVoucherRefundId = generateUuidV7();
      const svCreditRefundId = generateUuidV7();
      createdSaleIds.push(svSaleId, svCashRefundId, svVoucherRefundId, svCreditRefundId);

      const svSaleRes = await app.inject({
        method: "POST",
        url: "/api/pos/sales",
        headers: authHeaders(cashier1Token),
        payload: {
          id: svSaleId,
          registerCode: REGISTER_CODE,
          receiptNo: `P01-SV-${svSaleId.slice(-6)}`,
          kind: "sale",
          soldAt: new Date().toISOString(),
          lines: [svLine],
          payments: [
            {
              id: generateUuidV7(),
              method: "voucher",
              amountCents: svLine.lineTotalCents,
              externalRef: giftCard.issuedCode,
            },
          ],
        },
      });
      expect(svSaleRes.statusCode).toBe(201);

      const svCashRefund = await app.inject({
        method: "POST",
        url: "/api/pos/sales",
        headers: authHeaders(ownerToken),
        payload: {
          id: svCashRefundId,
          registerCode: REGISTER_CODE,
          receiptNo: `P01-SVC-${svCashRefundId.slice(-6)}`,
          kind: "refund",
          originalSaleId: svSaleId,
          soldAt: new Date().toISOString(),
          lines: [{ ...svLine, id: generateUuidV7() }],
          payments: [{ id: generateUuidV7(), method: "cash", amountCents: svLine.lineTotalCents }],
        },
      });
      expect(svCashRefund.statusCode).toBe(400);

      const svVoucherRefund = await app.inject({
        method: "POST",
        url: "/api/pos/sales",
        headers: authHeaders(ownerToken),
        payload: {
          id: svVoucherRefundId,
          registerCode: REGISTER_CODE,
          receiptNo: `P01-SVV-${svVoucherRefundId.slice(-6)}`,
          kind: "refund",
          originalSaleId: svSaleId,
          soldAt: new Date().toISOString(),
          lines: [{ ...svLine, id: generateUuidV7() }],
          payments: [
            { id: generateUuidV7(), method: "voucher", amountCents: svLine.lineTotalCents },
          ],
        },
      });
      expect(svVoucherRefund.statusCode).toBe(400);

      const svCreditRefund = await app.inject({
        method: "POST",
        url: "/api/pos/sales",
        headers: authHeaders(ownerToken),
        payload: {
          id: svCreditRefundId,
          registerCode: REGISTER_CODE,
          receiptNo: `P01-SVSC-${svCreditRefundId.slice(-6)}`,
          kind: "refund",
          originalSaleId: svSaleId,
          soldAt: new Date().toISOString(),
          lines: [{ ...svLine, id: generateUuidV7() }],
          payments: [
            { id: generateUuidV7(), method: "store_credit", amountCents: svLine.lineTotalCents },
          ],
        },
      });
      expect(svCreditRefund.statusCode).toBe(201);
      const issuedCredits = (
        svCreditRefund.json() as {
          issuedStoreCredits?: { accountId: string; amountCents: number }[];
        }
      ).issuedStoreCredits;
      expect(issuedCredits?.length).toBe(1);
      expect(issuedCredits?.[0]?.amountCents).toBe(svLine.lineTotalCents);
      if (issuedCredits?.[0]?.accountId) {
        createdStoredValueIds.push(issuedCredits[0].accountId);
      }

      // 3. Cumulative partial refunds cap per tender leg
      const splitSaleId = generateUuidV7();
      const part1CashId = generateUuidV7();
      const part2OverCashId = generateUuidV7();
      const part2CardId = generateUuidV7();
      createdSaleIds.push(splitSaleId, part1CashId, part2OverCashId, part2CardId);

      const onePack = buildSaleLine(1);
      const splitLine = buildSaleLine(2);
      const cashOrigLeg = onePack.lineTotalCents;
      const cardOrigLeg = splitLine.lineTotalCents - cashOrigLeg;
      const splitSaleRes = await app.inject({
        method: "POST",
        url: "/api/pos/sales",
        headers: authHeaders(cashier1Token),
        payload: {
          id: splitSaleId,
          registerCode: REGISTER_CODE,
          receiptNo: `P01-PART-${splitSaleId.slice(-6)}`,
          kind: "sale",
          soldAt: new Date().toISOString(),
          lines: [splitLine],
          payments: [
            { id: generateUuidV7(), method: "cash", amountCents: cashOrigLeg },
            { id: generateUuidV7(), method: "card", amountCents: cardOrigLeg },
          ],
        },
      });
      expect(splitSaleRes.statusCode).toBe(201);

      // First partial refund: 1 pack via cash -> 201
      const part1Cash = await app.inject({
        method: "POST",
        url: "/api/pos/sales",
        headers: authHeaders(ownerToken),
        payload: {
          id: part1CashId,
          registerCode: REGISTER_CODE,
          receiptNo: `P01-P1-${part1CashId.slice(-6)}`,
          kind: "refund",
          originalSaleId: splitSaleId,
          soldAt: new Date().toISOString(),
          lines: [buildSaleLine(1)],
          payments: [{ id: generateUuidV7(), method: "cash", amountCents: cashOrigLeg }],
        },
      });
      expect(part1Cash.statusCode).toBe(201);

      // Second partial refund: 1 pack via cash -> 400 (0c cash remaining)
      const secondPackAmount = splitLine.lineTotalCents - onePack.lineTotalCents;
      const part2OverCash = await app.inject({
        method: "POST",
        url: "/api/pos/sales",
        headers: authHeaders(ownerToken),
        payload: {
          id: part2OverCashId,
          registerCode: REGISTER_CODE,
          receiptNo: `P01-P2BAD-${part2OverCashId.slice(-6)}`,
          kind: "refund",
          originalSaleId: splitSaleId,
          soldAt: new Date().toISOString(),
          lines: [{ ...buildSaleLine(1), lineTotalCents: secondPackAmount }],
          payments: [{ id: generateUuidV7(), method: "cash", amountCents: secondPackAmount }],
        },
      });
      expect(part2OverCash.statusCode).toBe(400);

      // Second partial refund: remaining via card -> 201
      const part2Card = await app.inject({
        method: "POST",
        url: "/api/pos/sales",
        headers: authHeaders(ownerToken),
        payload: {
          id: part2CardId,
          registerCode: REGISTER_CODE,
          receiptNo: `P01-P2OK-${part2CardId.slice(-6)}`,
          kind: "refund",
          originalSaleId: splitSaleId,
          soldAt: new Date().toISOString(),
          lines: [{ ...buildSaleLine(1), lineTotalCents: secondPackAmount }],
          payments: [{ id: generateUuidV7(), method: "card", amountCents: secondPackAmount }],
        },
      });
      expect(part2Card.statusCode).toBe(201);
    });
  });

  describe("P0-2 (DBF-2): Stored-Value Currency Parity & Issuance RBAC", () => {
    it("rejects POS redemption of stored-value account whose currencyCode !== storeSettings.primaryCurrency (409)", async () => {
      const foreignCurrency = storePrimaryCurrency.toUpperCase() === "KHR" ? "USD" : "KHR";
      const line = buildSaleLine(1);
      const foreignCard = await createGiftCardAsOwner(line.lineTotalCents, foreignCurrency);

      const saleId = generateUuidV7();
      createdSaleIds.push(saleId);

      const res = await app.inject({
        method: "POST",
        url: "/api/pos/sales",
        headers: authHeaders(cashier1Token),
        payload: {
          id: saleId,
          registerCode: REGISTER_CODE,
          receiptNo: `P02-FX-${saleId.slice(-6)}`,
          kind: "sale",
          soldAt: new Date().toISOString(),
          lines: [line],
          payments: [
            {
              id: generateUuidV7(),
              method: "voucher",
              amountCents: line.lineTotalCents,
              externalRef: foreignCard.issuedCode,
            },
          ],
        },
      });
      expect(res.statusCode).toBe(409);

      // Account balance must remain untouched after rollback
      const [acct] = await db
        .select()
        .from(storedValueAccounts)
        .where(eq(storedValueAccounts.id, foreignCard.id));
      expect(acct?.currentBalanceCents).toBe(line.lineTotalCents);
      expect(acct?.status).toBe("active");
    });

    it("restricts standalone stored-value issuance for cashiers unless linked to a valid settled sale or supervisor override, while allowing owner/manager standalone", async () => {
      // 1. Cashier without issuedSaleId or supervisorOverrideId -> 403
      const unlinkedRes = await app.inject({
        method: "POST",
        url: "/api/stored-value/accounts",
        headers: authHeaders(cashier1Token),
        payload: {
          accountType: "gift_card",
          initialBalanceCents: 1000,
          currencyCode: storePrimaryCurrency,
        },
      });
      expect(unlinkedRes.statusCode).toBe(403);

      // 2. Owner and manager standalone issuance -> 201
      const mgrRes = await app.inject({
        method: "POST",
        url: "/api/stored-value/accounts",
        headers: authHeaders(managerToken),
        payload: {
          accountType: "gift_card",
          initialBalanceCents: 1500,
          currencyCode: storePrimaryCurrency,
        },
      });
      expect(mgrRes.statusCode).toBe(201);
      createdStoredValueIds.push((mgrRes.json() as { account: { id: string } }).account.id);

      // 3. Cashier with valid settled issuedSaleId -> 201; reusing same issuedSaleId -> 409; higher amount than sale -> 409
      const settledSaleId = generateUuidV7();
      createdSaleIds.push(settledSaleId);
      const settledLine = buildSaleLine(1);
      const settledRes = await app.inject({
        method: "POST",
        url: "/api/pos/sales",
        headers: authHeaders(cashier1Token),
        payload: {
          id: settledSaleId,
          registerCode: REGISTER_CODE,
          receiptNo: `P02-SALE-${settledSaleId.slice(-6)}`,
          kind: "sale",
          soldAt: new Date().toISOString(),
          lines: [settledLine],
          payments: [
            { id: generateUuidV7(), method: "cash", amountCents: settledLine.lineTotalCents },
          ],
        },
      });
      expect(settledRes.statusCode).toBe(201);

      const overBalanceRes = await app.inject({
        method: "POST",
        url: "/api/stored-value/accounts",
        headers: authHeaders(cashier1Token),
        payload: {
          accountType: "gift_card",
          initialBalanceCents: settledLine.lineTotalCents + 500,
          currencyCode: storePrimaryCurrency,
          issuedSaleId: settledSaleId,
        },
      });
      expect(overBalanceRes.statusCode).toBe(409);

      const validLinkedRes = await app.inject({
        method: "POST",
        url: "/api/stored-value/accounts",
        headers: authHeaders(cashier1Token),
        payload: {
          accountType: "gift_card",
          initialBalanceCents: settledLine.lineTotalCents,
          currencyCode: storePrimaryCurrency,
          issuedSaleId: settledSaleId,
        },
      });
      expect(validLinkedRes.statusCode).toBe(201);
      const linkedBody = validLinkedRes.json() as { account: { id: string } };
      createdStoredValueIds.push(linkedBody.account.id);

      const reuseSaleRes = await app.inject({
        method: "POST",
        url: "/api/stored-value/accounts",
        headers: authHeaders(cashier1Token),
        payload: {
          accountType: "gift_card",
          initialBalanceCents: Math.max(1, Math.floor(settledLine.lineTotalCents / 2)),
          currencyCode: storePrimaryCurrency,
          issuedSaleId: settledSaleId,
        },
      });
      expect(reuseSaleRes.statusCode).toBe(409);

      // 4. Voided sale cannot be used as issuedSaleId -> 409
      const voidableSaleId = generateUuidV7();
      const voidSaleId = generateUuidV7();
      createdSaleIds.push(voidableSaleId, voidSaleId);
      const lineV = buildSaleLine(1);
      expect(
        (
          await app.inject({
            method: "POST",
            url: "/api/pos/sales",
            headers: authHeaders(cashier1Token),
            payload: {
              id: voidableSaleId,
              registerCode: REGISTER_CODE,
              receiptNo: `P02-VS-${voidableSaleId.slice(-6)}`,
              kind: "sale",
              soldAt: new Date().toISOString(),
              lines: [lineV],
              payments: [{ id: generateUuidV7(), method: "cash", amountCents: lineV.lineTotalCents }],
            },
          })
        ).statusCode
      ).toBe(201);
      expect(
        (
          await app.inject({
            method: "POST",
            url: "/api/pos/sales",
            headers: authHeaders(ownerToken),
            payload: {
              id: voidSaleId,
              registerCode: REGISTER_CODE,
              receiptNo: `P02-VV-${voidSaleId.slice(-6)}`,
              kind: "void",
              originalSaleId: voidableSaleId,
              soldAt: new Date().toISOString(),
              lines: [{ ...lineV, id: generateUuidV7() }],
              payments: [{ id: generateUuidV7(), method: "cash", amountCents: lineV.lineTotalCents }],
            },
          })
        ).statusCode
      ).toBe(201);

      const voidedSaleIssueRes = await app.inject({
        method: "POST",
        url: "/api/stored-value/accounts",
        headers: authHeaders(cashier1Token),
        payload: {
          accountType: "gift_card",
          initialBalanceCents: lineV.lineTotalCents,
          currencyCode: storePrimaryCurrency,
          issuedSaleId: voidableSaleId,
        },
      });
      expect(voidedSaleIssueRes.statusCode).toBe(409);

      // 5. Cashier with valid supervisorOverrideId (stored_value_issue) -> 201 and consumes override
      const ovRes = await app.inject({
        method: "POST",
        url: "/api/auth/verify-override",
        headers: authHeaders(cashier1Token),
        payload: {
          username: "manager",
          pin: "9999",
          actionType: "stored_value_issue",
          reason: "Customer exchange gift card",
          registerCode: REGISTER_CODE,
        },
      });
      expect(ovRes.statusCode).toBe(200);
      const ovId = (ovRes.json() as { overrideId: string }).overrideId;
      createdOverrideIds.push(ovId);

      // Different cashier cannot steal cashier1's override -> 403
      const wrongCashierRes = await app.inject({
        method: "POST",
        url: "/api/stored-value/accounts",
        headers: authHeaders(cashier4Token),
        payload: {
          accountType: "gift_card",
          initialBalanceCents: 1000,
          currencyCode: storePrimaryCurrency,
          supervisorOverrideId: ovId,
        },
      });
      expect(wrongCashierRes.statusCode).toBe(403);

      // Cashier1 consumes override -> 201
      const ovIssueRes = await app.inject({
        method: "POST",
        url: "/api/stored-value/accounts",
        headers: authHeaders(cashier1Token),
        payload: {
          accountType: "gift_card",
          initialBalanceCents: 1000,
          currencyCode: storePrimaryCurrency,
          supervisorOverrideId: ovId,
        },
      });
      expect(ovIssueRes.statusCode).toBe(201);
      createdStoredValueIds.push((ovIssueRes.json() as { account: { id: string } }).account.id);

      const [consumedOv] = await db
        .select()
        .from(supervisorOverrides)
        .where(eq(supervisorOverrides.id, ovId));
      expect(consumedOv?.consumedAt).not.toBeNull();

      // Reusing consumed override -> rejected (409)
      const replayOvRes = await app.inject({
        method: "POST",
        url: "/api/stored-value/accounts",
        headers: authHeaders(cashier1Token),
        payload: {
          accountType: "gift_card",
          initialBalanceCents: 1000,
          currencyCode: storePrimaryCurrency,
          supervisorOverrideId: ovId,
        },
      });
      expect(replayOvRes.statusCode).toBe(409);
    });
  });

  describe("P0-3 (DBF-3): AP 3-Way Match lineTotalCents Validation", () => {
    it("flags blocking price_overcharge / discrepancy_hold when POST /api/ap/invoices receives inflated lineTotalCents with matching unit cost", async () => {
      const res = await app.inject({
        method: "POST",
        url: "/api/ap/invoices",
        headers: authHeaders(accountantToken),
        payload: {
          supplierId: testSupplierId,
          poId: testPoId,
          invoiceNumber: `INV-P03-OVER-${runTag}`,
          lines: [
            {
              productId: testProductId,
              invoicedQtyUnits: 100,
              invoicedUnitCostCents: 100,
              lineTotalCents: 12_000,
            },
          ],
        },
      });
      expect(res.statusCode).toBe(201);
      const detail = res.json() as {
        invoice: {
          id: string;
          matchStatus: string;
          paymentStatus: string;
          totalBilledCents: number;
          discrepancyCount: number;
          discrepancyExposureCents: number;
        };
        discrepancies: { discrepancyType: string; severity: string; exposureCents: number }[];
      };
      createdInvoiceIds.push(detail.invoice.id);

      expect(detail.invoice.matchStatus).toBe("discrepancy_hold");
      expect(detail.invoice.paymentStatus).toBe("blocked_discrepancy");
      expect(detail.invoice.totalBilledCents).toBe(12_000);
      expect(detail.invoice.discrepancyCount).toBe(1);
      expect(detail.invoice.discrepancyExposureCents).toBe(2_000);
      expect(detail.discrepancies).toHaveLength(1);
      expect(detail.discrepancies[0]).toMatchObject({
        discrepancyType: "price_overcharge",
        severity: "blocking",
        exposureCents: 2_000,
      });
    });

    it("handles undercharged lineTotalCents (< qty * invoicedUnitCostCents - 1) cleanly on POST /api/ap/invoices", async () => {
      const res = await app.inject({
        method: "POST",
        url: "/api/ap/invoices",
        headers: authHeaders(accountantToken),
        payload: {
          supplierId: testSupplierId,
          poId: testPoId,
          invoiceNumber: `INV-P03-UNDER-${runTag}`,
          lines: [
            {
              productId: testProductId,
              invoicedQtyUnits: 100,
              invoicedUnitCostCents: 100,
              lineTotalCents: 8_500,
            },
          ],
        },
      });

      if (res.statusCode === 201) {
        const detail = res.json() as {
          invoice: {
            id: string;
            matchStatus: string;
            discrepancyCount: number;
            discrepancyExposureCents: number;
          };
          discrepancies: { discrepancyType: string }[];
        };
        createdInvoiceIds.push(detail.invoice.id);
        expect(detail.invoice.matchStatus).toBe("matched");
        expect(detail.invoice.discrepancyCount).toBe(0);
        expect(detail.invoice.discrepancyExposureCents).toBe(0);
        expect(detail.discrepancies.some((d) => d.discrepancyType === "price_overcharge")).toBe(
          false
        );
      } else {
        expect(res.statusCode).toBe(400);
      }
    });
  });
});
