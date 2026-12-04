import crypto from "node:crypto";
import { generateUuidV7, normalizeStoredValueCode } from "@supermarket/shared";
import { and, asc, eq, inArray, or } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.AUTH_SECRET =
    process.env.AUTH_SECRET || "p1-remediation-current-auth-secret-32chars!!";
  process.env.AUTH_SECRET_PREVIOUS =
    process.env.AUTH_SECRET_PREVIOUS || "p1-remediation-previous-auth-secret-32chars!";
});

import { buildApp } from "../app.js";
import { env } from "../config/env.js";
import {
  auditLogs,
  db,
  fiscalJournalEntries,
  goodsReceipts,
  grnLines,
  inventoryBatches,
  inventoryLocations,
  locationStockBalances,
  mcpOauthClients,
  mcpOauthCodes,
  mcpOauthTokens,
  pool,
  productBarcodes,
  products,
  promotions,
  purchaseOrderLines,
  purchaseOrders,
  saleLines,
  salePayments,
  sales,
  stockBaselines,
  stockMovements,
  stockTransferDiscrepancies,
  stockTransferLines,
  stockTransfers,
  storeSettings,
  storedValueAccounts,
  storedValueLedger,
  supplierInvoiceDiscrepancies,
  supplierInvoiceLines,
  supplierInvoices,
  suppliers,
  taxRates,
  userSessions,
  users,
} from "../db/index.js";
import { verifySessionToken } from "../plugins/auth.js";

const runTag = generateUuidV7().slice(-8);
const REGISTER_CODE = `REG-P1-${runTag}`;

let app: Awaited<ReturnType<typeof buildApp>>;
let ownerToken = "";
let managerToken = "";
let accountantToken = "";
let cashierToken = "";
let clerkToken = "";
let ownerUserId = "";
let storePrimaryCurrency = "USD";

let testProductId = "";
let testBarcode = "";
let testPackQty = 1;
let testPackLabel = "Single";
let testUnitPriceCents = 1000;
let testUnitCostCents = 100;
let testTaxRateBp = 0;
let testTaxInclusive = false;

let origBaselineQty = 0;
let origBatchSnapshots: { id: string; qtyRemaining: number; status: string }[] = [];
let origLocBalanceSnapshots: { id: string; quantity: number }[] = [];

let testSupplierId = "";
let srcLocationId = "";
let dstLocationId = "";
let testPromoId = "";
let testMcpClientId = "";

const createdSessionJtis: string[] = [];
const createdPoIds: string[] = [];
const createdGrnIds: string[] = [];
const createdInvoiceIds: string[] = [];
const createdTransferIds: string[] = [];
const createdStoredValueIds: string[] = [];
const createdSaleIds: string[] = [];
const createdTempUserIds: string[] = [];
const createdOauthTokenJtis: string[] = [];
const createdOauthCodeHashes: string[] = [];

const authHeaders = (token: string) => ({ authorization: `Bearer ${token}` });

function computeHmacCodeHash(code: string, secret: string): string {
  return crypto
    .createHmac("sha256", secret)
    .update(normalizeStoredValueCode(code))
    .digest("hex");
}

function buildSaleLine(qtyPacks = 1) {
  const lineSub = testUnitPriceCents * qtyPacks;
  const taxCents = testTaxInclusive
    ? Math.round((lineSub * testTaxRateBp) / (10_000 + testTaxRateBp))
    : Math.round((lineSub * testTaxRateBp) / 10_000);
  const lineTotalCents = testTaxInclusive ? lineSub : lineSub + taxCents;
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

async function createIsolatedPoAndGrn(suffix: string): Promise<string> {
  const poId = generateUuidV7();
  const grnId = generateUuidV7();
  createdPoIds.push(poId);
  createdGrnIds.push(grnId);

  await db.insert(purchaseOrders).values({
    id: poId,
    poNumber: `PO-P1-${suffix}-${runTag}`,
    supplierId: testSupplierId,
    status: "received",
    totalCases: 10,
    estimatedCostCents: 10_000,
    createdBy: "Owner",
  });

  await db.insert(purchaseOrderLines).values({
    poId,
    productId: testProductId,
    caseQty: 10,
    orderedCases: 10,
    receivedCases: 10,
    receivedUnits: 100,
    unitCostCents: 100,
    lineTotalCents: 10_000,
  });

  await db.insert(goodsReceipts).values({
    id: grnId,
    supplierId: testSupplierId,
    poId,
    receiptMode: "invoiced",
    invoiceNumber: `GRN-P1-${suffix}-${runTag}`,
    receivedBy: "Owner",
    totalInvoiceCents: 10_000,
  });

  await db.insert(grnLines).values({
    grnId,
    productId: testProductId,
    caseQty: 10,
    paidCases: 10,
    freeBonusCases: 0,
    looseUnits: 0,
    baseUnitsReceived: 100,
    invoiceLineTotalCents: 10_000,
    effectiveUnitCostCents: 100,
  });

  return poId;
}

beforeAll(async () => {
  app = await buildApp(false);
  await app.ready();

  const [ownerRes, mgrRes, accRes, cashRes, clerkRes] = await Promise.all([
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
      payload: { username: "accountant", pin: "4444", includeToken: true },
    }),
    app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: "cashier1", pin: "1234", includeToken: true },
    }),
    app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: { username: "clerk1", pin: "2222", includeToken: true },
    }),
  ]);

  expect(ownerRes.statusCode).toBe(200);
  expect(mgrRes.statusCode).toBe(200);
  expect(accRes.statusCode).toBe(200);
  expect(cashRes.statusCode).toBe(200);
  expect(clerkRes.statusCode).toBe(200);

  ownerToken = (ownerRes.json() as { token: string; user: { id: string } }).token;
  ownerUserId = (ownerRes.json() as { user: { id: string } }).user.id;
  managerToken = (mgrRes.json() as { token: string }).token;
  accountantToken = (accRes.json() as { token: string }).token;
  cashierToken = (cashRes.json() as { token: string }).token;
  clerkToken = (clerkRes.json() as { token: string }).token;

  for (const tok of [ownerToken, managerToken, accountantToken, cashierToken, clerkToken]) {
    const jti = verifySessionToken(tok)?.jti;
    if (jti) createdSessionJtis.push(jti);
  }

  const [settings] = await db.select().from(storeSettings).limit(1);
  storePrimaryCurrency = settings?.primaryCurrency ?? "USD";

  // Pick a seeded active product at offset 35 so we never insert/delete products during parallel tests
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
    .offset(35)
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

  // Temp locations for P1-2 transfer tests
  const [srcLoc] = await db
    .insert(inventoryLocations)
    .values({
      code: `P1_SRC_${runTag.toUpperCase()}`,
      name: `P1 Source ${runTag}`,
      locationType: "backroom",
      isPosSelling: false,
      active: true,
    })
    .returning();
  const [dstLoc] = await db
    .insert(inventoryLocations)
    .values({
      code: `P1_DST_${runTag.toUpperCase()}`,
      name: `P1 Dest ${runTag}`,
      locationType: "warehouse",
      isPosSelling: false,
      active: true,
    })
    .returning();
  srcLocationId = srcLoc.id;
  dstLocationId = dstLoc.id;

  await db.insert(locationStockBalances).values([
    { locationId: srcLocationId, productId: testProductId, quantity: 100 },
    { locationId: dstLocationId, productId: testProductId, quantity: 0 },
  ]);

  // Isolated Supplier for P1-1 AP tests
  testSupplierId = generateUuidV7();
  await db.insert(suppliers).values({
    id: testSupplierId,
    code: `SUP-P1-${runTag}`,
    name: `P1 Test Supplier ${runTag}`,
  });

  // Active promotion with minMarginGuardBp for P1-4
  const [promo] = await db
    .insert(promotions)
    .values({
      name: `P1 Margin Guard Promo ${runTag}`,
      promoType: "tier_price",
      rulesJson: { productId: testProductId, minQty: 2, promoPriceCents: 900 },
      priority: 10,
      combinable: false,
      minMarginGuardBp: 1850,
      startsAt: new Date(Date.now() - 86400_000),
      endsAt: new Date(Date.now() + 7 * 86400_000),
      active: true,
    })
    .returning();
  testPromoId = promo.id;

  // Temp MCP OAuth client for P1-5
  testMcpClientId = `mcp-p1-${runTag}`;
  await db.insert(mcpOauthClients).values({
    clientId: testMcpClientId,
    clientName: `P1 Test MCP Client ${runTag}`,
    redirectUrisJson: ["http://127.0.0.1:43123/callback"],
    grantTypesJson: ["authorization_code", "refresh_token"],
    tokenEndpointAuthMethod: "none",
  });
});

afterAll(async () => {
  try {
    // 1. Clean P1-5 MCP OAuth & temp users
    if (createdOauthTokenJtis.length > 0) {
      await db.delete(mcpOauthTokens).where(inArray(mcpOauthTokens.jti, createdOauthTokenJtis));
    }
    if (createdOauthCodeHashes.length > 0) {
      await db.delete(mcpOauthCodes).where(inArray(mcpOauthCodes.codeHash, createdOauthCodeHashes));
    }
    if (testMcpClientId) {
      await db.delete(mcpOauthClients).where(eq(mcpOauthClients.clientId, testMcpClientId));
    }
    if (createdTempUserIds.length > 0) {
      await db.delete(auditLogs).where(inArray(auditLogs.entityId, createdTempUserIds));
      await db.delete(auditLogs).where(inArray(auditLogs.actorUserId, createdTempUserIds));
      await db.delete(userSessions).where(inArray(userSessions.userId, createdTempUserIds));
      await db.delete(users).where(inArray(users.id, createdTempUserIds));
    }

    // 2. Clean P1-1 AP invoices
    if (createdInvoiceIds.length > 0) {
      const discs = await db
        .select({ id: supplierInvoiceDiscrepancies.id })
        .from(supplierInvoiceDiscrepancies)
        .where(inArray(supplierInvoiceDiscrepancies.supplierInvoiceId, createdInvoiceIds));
      const discIds = discs.map((d) => d.id);
      if (discIds.length > 0) {
        await db.delete(auditLogs).where(inArray(auditLogs.entityId, discIds));
      }
      await db
        .delete(supplierInvoiceDiscrepancies)
        .where(inArray(supplierInvoiceDiscrepancies.supplierInvoiceId, createdInvoiceIds));
      await db
        .delete(supplierInvoiceLines)
        .where(inArray(supplierInvoiceLines.supplierInvoiceId, createdInvoiceIds));
      await db.delete(auditLogs).where(inArray(auditLogs.entityId, createdInvoiceIds));
      await db.delete(supplierInvoices).where(inArray(supplierInvoices.id, createdInvoiceIds));
    }

    // 3. Clean P1-3 sales & stored-value
    if (createdSaleIds.length > 0) {
      await db
        .delete(fiscalJournalEntries)
        .where(
          or(
            inArray(fiscalJournalEntries.saleId, createdSaleIds),
            inArray(fiscalJournalEntries.originalSaleId, createdSaleIds)
          )
        );
      await db.delete(storedValueLedger).where(inArray(storedValueLedger.saleId, createdSaleIds));
      await db
        .delete(storedValueAccounts)
        .where(inArray(storedValueAccounts.issuedSaleId, createdSaleIds));
      await db.delete(stockMovements).where(inArray(stockMovements.refId, createdSaleIds));
      await db.delete(saleLines).where(inArray(saleLines.saleId, createdSaleIds));
      await db.delete(salePayments).where(inArray(salePayments.saleId, createdSaleIds));
      await db.delete(auditLogs).where(inArray(auditLogs.entityId, createdSaleIds));
      await db.delete(sales).where(inArray(sales.id, createdSaleIds));
    }
    if (createdStoredValueIds.length > 0) {
      await db.delete(auditLogs).where(inArray(auditLogs.entityId, createdStoredValueIds));
      await db
        .delete(storedValueLedger)
        .where(inArray(storedValueLedger.accountId, createdStoredValueIds));
      await db
        .delete(storedValueAccounts)
        .where(inArray(storedValueAccounts.id, createdStoredValueIds));
    }

    // 4. Clean P1-2 transfers & temp location balances
    if (createdTransferIds.length > 0) {
      const trDiscs = await db
        .select({ id: stockTransferDiscrepancies.id })
        .from(stockTransferDiscrepancies)
        .where(inArray(stockTransferDiscrepancies.transferId, createdTransferIds));
      const trDiscIds = trDiscs.map((d) => d.id);
      if (trDiscIds.length > 0) {
        await db.delete(auditLogs).where(inArray(auditLogs.entityId, trDiscIds));
      }
      await db.delete(auditLogs).where(inArray(auditLogs.entityId, createdTransferIds));
      await db.delete(stockMovements).where(inArray(stockMovements.refId, createdTransferIds));
      await db
        .delete(stockTransferDiscrepancies)
        .where(inArray(stockTransferDiscrepancies.transferId, createdTransferIds));
      await db
        .delete(stockTransferLines)
        .where(inArray(stockTransferLines.transferId, createdTransferIds));
      await db.delete(stockTransfers).where(inArray(stockTransfers.id, createdTransferIds));
    }

    const tempLocIds = [srcLocationId, dstLocationId].filter(Boolean);
    if (tempLocIds.length > 0) {
      await db
        .delete(locationStockBalances)
        .where(inArray(locationStockBalances.locationId, tempLocIds));
      await db.delete(inventoryLocations).where(inArray(inventoryLocations.id, tempLocIds));
    }

    if (testPromoId) {
      await db.delete(promotions).where(eq(promotions.id, testPromoId));
    }

    if (createdGrnIds.length > 0) {
      await db.delete(grnLines).where(inArray(grnLines.grnId, createdGrnIds));
      await db.delete(goodsReceipts).where(inArray(goodsReceipts.id, createdGrnIds));
    }
    if (createdPoIds.length > 0) {
      await db.delete(purchaseOrderLines).where(inArray(purchaseOrderLines.poId, createdPoIds));
      await db.delete(purchaseOrders).where(inArray(purchaseOrders.id, createdPoIds));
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

    await db
      .delete(auditLogs)
      .where(and(eq(auditLogs.entityId, "retention"), eq(auditLogs.actorUserId, ownerUserId)));

    if (createdSessionJtis.length > 0) {
      await db.delete(userSessions).where(inArray(userSessions.jti, createdSessionJtis));
    }
  } finally {
    await app.close();
    await pool.end();
  }
});

describe("Step 2 P1 Remediation Black-Box Tests (P1-1 through P1-5)", () => {
  describe("P1-1 (DBF-4): AP Discrepancy RBAC, Adjustment Bounds, Written-Off Transition & Reject Gate", () => {
    async function createOverchargedInvoice(suffix: string) {
      const poId = await createIsolatedPoAndGrn(suffix);
      const res = await app.inject({
        method: "POST",
        url: "/api/ap/invoices",
        headers: authHeaders(accountantToken),
        payload: {
          supplierId: testSupplierId,
          poId,
          invoiceNumber: `INV-P11-${suffix}-${runTag}`,
          lines: [
            {
              productId: testProductId,
              invoicedQtyUnits: 100,
              invoicedUnitCostCents: 120,
              lineTotalCents: 12_000,
            },
          ],
        },
      });
      expect(res.statusCode).toBe(201);
      const body = res.json() as {
        invoice: { id: string; matchStatus: string; paymentStatus: string };
        discrepancies: { id: string; exposureCents: number }[];
      };
      createdInvoiceIds.push(body.invoice.id);
      return body;
    }

    it("restricts written_off, short_pay_approved, credit_note_applied, and overridden to owner/accountant while allowing disputed for manager", async () => {
      const inv = await createOverchargedInvoice("RBAC");
      const discId = inv.discrepancies[0]!.id;

      for (const forbiddenPayload of [
        { status: "written_off", resolutionNote: "Manager writeoff attempt" },
        {
          status: "short_pay_approved",
          adjustmentCents: 2000,
          resolutionNote: "Manager short pay",
        },
        {
          status: "credit_note_applied",
          creditNoteNumber: "CN-MGR-1",
          adjustmentCents: 2000,
        },
        { status: "overridden", resolutionNote: "Manager override attempt" },
      ]) {
        const mgrRes = await app.inject({
          method: "PATCH",
          url: `/api/ap/discrepancies/${discId}/resolve`,
          headers: authHeaders(managerToken),
          payload: forbiddenPayload,
        });
        expect(mgrRes.statusCode).toBe(403);
      }

      const disputedRes = await app.inject({
        method: "PATCH",
        url: `/api/ap/discrepancies/${discId}/resolve`,
        headers: authHeaders(managerToken),
        payload: { status: "disputed", resolutionNote: "Escalated to supplier rep" },
      });
      expect(disputedRes.statusCode).toBe(200);
    });

    it("enforces adjustmentCents > 0 and >= exposureCents on short_pay_approved & credit_note_applied", async () => {
      const inv = await createOverchargedInvoice("ADJ");
      const discId = inv.discrepancies[0]!.id;
      expect(inv.discrepancies[0]!.exposureCents).toBe(2_000);

      // 0 adjustment or < exposureCents must fail with 400
      for (const badPayload of [
        { status: "short_pay_approved", adjustmentCents: 0, resolutionNote: "Zero deduction" },
        { status: "short_pay_approved", adjustmentCents: 1_000, resolutionNote: "Partial short" },
        { status: "credit_note_applied", creditNoteNumber: "CN-01", adjustmentCents: 0 },
        { status: "credit_note_applied", creditNoteNumber: "CN-02", adjustmentCents: 1_500 },
      ]) {
        const res = await app.inject({
          method: "PATCH",
          url: `/api/ap/discrepancies/${discId}/resolve`,
          headers: authHeaders(accountantToken),
          payload: badPayload,
        });
        expect(res.statusCode).toBe(400);
      }

      // >= exposureCents succeeds
      const okRes = await app.inject({
        method: "PATCH",
        url: `/api/ap/discrepancies/${discId}/resolve`,
        headers: authHeaders(accountantToken),
        payload: {
          status: "short_pay_approved",
          adjustmentCents: 2_000,
          resolutionNote: "Short pay full $20 variance",
        },
      });
      expect(okRes.statusCode).toBe(200);
      expect((okRes.json() as { invoice: { paymentStatus: string } }).invoice.paymentStatus).toBe(
        "pending_review"
      );

      // Warning discrepancy (0 exposure): omitting adjustmentCents (or 0) on short_pay_approved / credit_note_applied must fail with 400
      const warnPoId = await createIsolatedPoAndGrn("WARN");
      const underRes = await app.inject({
        method: "POST",
        url: "/api/ap/invoices",
        headers: authHeaders(accountantToken),
        payload: {
          supplierId: testSupplierId,
          poId: warnPoId,
          invoiceNumber: `INV-P11-WARN-${runTag}`,
          lines: [
            {
              productId: testProductId,
              invoicedQtyUnits: 100,
              invoicedUnitCostCents: 85,
              lineTotalCents: 8_500,
            },
          ],
        },
      });
      expect(underRes.statusCode).toBe(201);
      const underBody = underRes.json() as {
        invoice: { id: string };
        discrepancies: { id: string; exposureCents: number }[];
      };
      createdInvoiceIds.push(underBody.invoice.id);
      const warnDiscId = underBody.discrepancies[0]!.id;
      expect(underBody.discrepancies[0]!.exposureCents).toBe(0);

      const zeroWarnShort = await app.inject({
        method: "PATCH",
        url: `/api/ap/discrepancies/${warnDiscId}/resolve`,
        headers: authHeaders(accountantToken),
        payload: { status: "short_pay_approved", resolutionNote: "Missing adjustment" },
      });
      expect(zeroWarnShort.statusCode).toBe(400);

      const zeroWarnCredit = await app.inject({
        method: "PATCH",
        url: `/api/ap/discrepancies/${warnDiscId}/resolve`,
        headers: authHeaders(accountantToken),
        payload: { status: "credit_note_applied", creditNoteNumber: "CN-ZERO" },
      });
      expect(zeroWarnCredit.statusCode).toBe(400);
    });

    it("transitions written_off invoice to resolved_override and blocks manager from rejecting approved_for_payment invoices", async () => {
      const inv = await createOverchargedInvoice("WO");
      const discId = inv.discrepancies[0]!.id;

      const woRes = await app.inject({
        method: "PATCH",
        url: `/api/ap/discrepancies/${discId}/resolve`,
        headers: authHeaders(accountantToken),
        payload: {
          status: "written_off",
          resolutionNote: "Immaterial vendor surcharge written off by finance",
        },
      });
      expect(woRes.statusCode).toBe(200);
      const woBody = woRes.json() as {
        invoice: { matchStatus: string; paymentStatus: string };
      };
      expect(woBody.invoice.matchStatus).toBe("resolved_override");
      expect(woBody.invoice.paymentStatus).toBe("pending_review");

      const approveRes = await app.inject({
        method: "POST",
        url: `/api/ap/invoices/${inv.invoice.id}/approve-payment`,
        headers: authHeaders(ownerToken),
        payload: { note: "Approved for reject RBAC test" },
      });
      expect(approveRes.statusCode).toBe(200);

      // Manager cannot reject an approved_for_payment invoice (403)
      const mgrReject = await app.inject({
        method: "POST",
        url: `/api/ap/invoices/${inv.invoice.id}/reject`,
        headers: authHeaders(managerToken),
        payload: { reason: "Attempted manager post-approval reject" },
      });
      expect(mgrReject.statusCode).toBe(403);

      // Accountant CAN reject an approved_for_payment invoice (200)
      const accReject = await app.inject({
        method: "POST",
        url: `/api/ap/invoices/${inv.invoice.id}/reject`,
        headers: authHeaders(accountantToken),
        payload: { reason: "Accountant post-approval cancellation" },
      });
      expect(accReject.statusCode).toBe(200);
      expect((accReject.json() as { invoice: { paymentStatus: string } }).invoice.paymentStatus).toBe(
        "rejected"
      );
    });
  });

  describe("P1-2 (DBF-5): Stock Transfer Cap on Over-Receipt, Recount Delta & Found Bounds", () => {
    it("caps over-receipt initial credit at dispatchedUnits, enforces recountedUnits on recount with delta sync, and bounds found_and_received", async () => {
      // 1. Create & dispatch transfer for 20 units (SRC 100 -> 80, DST = 0)
      const createRes = await app.inject({
        method: "POST",
        url: "/api/transfers",
        headers: authHeaders(managerToken),
        payload: {
          sourceLocationId: srcLocationId,
          destinationLocationId: dstLocationId,
          lines: [{ productId: testProductId, requestedUnits: 20 }],
        },
      });
      expect(createRes.statusCode).toBe(201);
      const t1Id = (createRes.json() as { transfer: { id: string } }).transfer.id;
      createdTransferIds.push(t1Id);

      const dispRes = await app.inject({
        method: "POST",
        url: `/api/transfers/${t1Id}/dispatch`,
        headers: authHeaders(managerToken),
      });
      expect(dispRes.statusCode).toBe(200);

      // Receive 25 units (> 20 dispatched): destination credit must be capped at 20!
      const recvOverRes = await app.inject({
        method: "POST",
        url: `/api/transfers/${t1Id}/receive`,
        headers: authHeaders(managerToken),
        payload: {
          lines: [{ productId: testProductId, receivedUnits: 25, damagedUnits: 0 }],
        },
      });
      expect(recvOverRes.statusCode).toBe(200);
      const recvBody = recvOverRes.json() as {
        transfer: { status: string };
        lines: { receivedUnits: number; dispatchedUnits: number }[];
        discrepancies: { id: string; discrepancyType: string; varianceUnits: number }[];
      };
      expect(recvBody.transfer.status).toBe("discrepancy_hold");
      expect(recvBody.lines[0]?.receivedUnits).toBe(20);
      expect(recvBody.discrepancies.some((d) => d.discrepancyType === "over_received_in_transit")).toBe(
        true
      );

      const [dstBalAfterOver] = await db
        .select()
        .from(locationStockBalances)
        .where(
          and(
            eq(locationStockBalances.locationId, dstLocationId),
            eq(locationStockBalances.productId, testProductId)
          )
        );
      expect(dstBalAfterOver?.quantity).toBe(20);

      const overDiscId = recvBody.discrepancies.find(
        (d) => d.discrepancyType === "over_received_in_transit"
      )!.id;

      // Recount without recountedUnits -> 400
      const missingRecountRes = await app.inject({
        method: "PATCH",
        url: `/api/transfers/discrepancies/${overDiscId}/resolve`,
        headers: authHeaders(managerToken),
        payload: {
          action: "recounted",
          resolutionNote: "Missing recountedUnits field",
        },
      });
      expect(missingRecountRes.statusCode).toBe(400);

      // Recount with recountedUnits: 18 -> corrective -2 delta synced to DST (20 -> 18) & line.receivedUnits = 18
      const recountRes = await app.inject({
        method: "PATCH",
        url: `/api/transfers/discrepancies/${overDiscId}/resolve`,
        headers: authHeaders(managerToken),
        payload: {
          action: "recounted",
          recountedUnits: 18,
          resolutionNote: "Physical recount confirmed 18 good units",
        },
      });
      expect(recountRes.statusCode).toBe(200);
      const recountBody = recountRes.json() as {
        lines: { receivedUnits: number }[];
      };
      expect(recountBody.lines[0]?.receivedUnits).toBe(18);

      const [dstBalAfterRecount] = await db
        .select()
        .from(locationStockBalances)
        .where(
          and(
            eq(locationStockBalances.locationId, dstLocationId),
            eq(locationStockBalances.productId, testProductId)
          )
        );
      expect(dstBalAfterRecount?.quantity).toBe(18);

      // 2. Second transfer: dispatched 10, received 6, damaged 5 -> total accounted 11 > 10
      // damaged_in_transit variance=5; found_and_received must be rejected (409) because maxAllowedCredit = 10 - 6 = 4 < 5!
      const create2Res = await app.inject({
        method: "POST",
        url: "/api/transfers",
        headers: authHeaders(managerToken),
        payload: {
          sourceLocationId: srcLocationId,
          destinationLocationId: dstLocationId,
          lines: [{ productId: testProductId, requestedUnits: 10 }],
        },
      });
      expect(create2Res.statusCode).toBe(201);
      const t2Id = (create2Res.json() as { transfer: { id: string } }).transfer.id;
      createdTransferIds.push(t2Id);

      expect(
        (
          await app.inject({
            method: "POST",
            url: `/api/transfers/${t2Id}/dispatch`,
            headers: authHeaders(managerToken),
          })
        ).statusCode
      ).toBe(200);

      const recv2Res = await app.inject({
        method: "POST",
        url: `/api/transfers/${t2Id}/receive`,
        headers: authHeaders(managerToken),
        payload: {
          lines: [{ productId: testProductId, receivedUnits: 6, damagedUnits: 5 }],
        },
      });
      expect(recv2Res.statusCode).toBe(200);
      const recv2Body = recv2Res.json() as {
        discrepancies: { id: string; discrepancyType: string }[];
      };
      expect(
        recv2Body.discrepancies.some((d) => d.discrepancyType === "over_received_in_transit")
      ).toBe(true);
      const dmgDisc = recv2Body.discrepancies.find(
        (d) => d.discrepancyType === "damaged_in_transit"
      )!;

      const excessFoundRes = await app.inject({
        method: "PATCH",
        url: `/api/transfers/discrepancies/${dmgDisc.id}/resolve`,
        headers: authHeaders(managerToken),
        payload: {
          action: "found_and_received",
          resolutionNote: "Attempt to exceed dispatched units",
        },
      });
      expect(excessFoundRes.statusCode).toBe(409);
    });
  });

  describe("P1-3 (DBF-6/SEC-1): Stored-Value AUTH_SECRET_PREVIOUS Rotation & Lazy Re-Hash", () => {
    it("looks up and redeems stored-value accounts hashed with AUTH_SECRET_PREVIOUS and lazily re-hashes to AUTH_SECRET", async () => {
      const plainCode = `GC-P1R3-${runTag.slice(0, 4).toUpperCase()}-9K7M`;
      const prevSecret = env.authSecretPrevious;
      expect(prevSecret).toBeTruthy();

      const prevHash = computeHmacCodeHash(plainCode, prevSecret!);
      const currHash = computeHmacCodeHash(plainCode, env.authSecret);
      expect(prevHash).not.toBe(currHash);

      const line = buildSaleLine(1);
      const initialBal = line.lineTotalCents + 1000;

      const [acct] = await db
        .insert(storedValueAccounts)
        .values({
          codeHash: prevHash,
          codeLast4: "9K7M",
          accountType: "gift_card",
          status: "active",
          currencyCode: storePrimaryCurrency,
          initialBalanceCents: initialBal,
          currentBalanceCents: initialBal,
          issuedBy: "Owner",
          issuedByUserId: ownerUserId,
          note: `P1-3 secret rotation test ${runTag}`,
        })
        .returning();
      createdStoredValueIds.push(acct.id);

      // 1. Lookup succeeds with previous secret hash and lazily re-hashes to current secret
      const lookupRes = await app.inject({
        method: "POST",
        url: "/api/stored-value/lookup",
        headers: authHeaders(cashierToken),
        payload: { code: plainCode },
      });
      expect(lookupRes.statusCode).toBe(200);
      expect((lookupRes.json() as { account: { id: string } }).account.id).toBe(acct.id);

      const [afterLookup] = await db
        .select({ codeHash: storedValueAccounts.codeHash })
        .from(storedValueAccounts)
        .where(eq(storedValueAccounts.id, acct.id));
      expect(afterLookup?.codeHash).toBe(currHash);

      // 2. Revert codeHash to prevHash and verify POS redemption succeeds & lazily re-hashes to currHash
      await db
        .update(storedValueAccounts)
        .set({ codeHash: prevHash })
        .where(eq(storedValueAccounts.id, acct.id));

      const saleId = generateUuidV7();
      createdSaleIds.push(saleId);
      const saleRes = await app.inject({
        method: "POST",
        url: "/api/pos/sales",
        headers: authHeaders(cashierToken),
        payload: {
          id: saleId,
          registerCode: REGISTER_CODE,
          receiptNo: `P13-ROT-${saleId.slice(-6)}`,
          kind: "sale",
          soldAt: new Date().toISOString(),
          lines: [line],
          payments: [
            {
              id: generateUuidV7(),
              method: "voucher",
              amountCents: line.lineTotalCents,
              externalRef: plainCode,
            },
          ],
        },
      });
      expect(saleRes.statusCode).toBe(201);

      const [afterRedeem] = await db
        .select({
          codeHash: storedValueAccounts.codeHash,
          currentBalanceCents: storedValueAccounts.currentBalanceCents,
        })
        .from(storedValueAccounts)
        .where(eq(storedValueAccounts.id, acct.id));
      expect(afterRedeem?.codeHash).toBe(currHash);
      expect(afterRedeem?.currentBalanceCents).toBe(1000);
    });
  });

  describe("P1-4 (SEC-2): Redact minMarginGuardBp for cashier & stock_clerk", () => {
    it("nulls minMarginGuardBp on GET /api/meta and GET /api/promotions for cashier and stock_clerk while preserving it for owner/manager/accountant", async () => {
      for (const lowPrivToken of [cashierToken, clerkToken]) {
        const [metaRes, promoRes] = await Promise.all([
          app.inject({ method: "GET", url: "/api/meta", headers: authHeaders(lowPrivToken) }),
          app.inject({
            method: "GET",
            url: "/api/promotions",
            headers: authHeaders(lowPrivToken),
          }),
        ]);
        expect(metaRes.statusCode).toBe(200);
        expect(promoRes.statusCode).toBe(200);

        const metaPromos = (metaRes.json() as { promotions: { minMarginGuardBp: unknown }[] })
          .promotions;
        const listPromos = (promoRes.json() as { promotions: { minMarginGuardBp: unknown }[] })
          .promotions;
        expect(metaPromos.length).toBeGreaterThan(0);
        expect(listPromos.length).toBeGreaterThan(0);
        for (const p of [...metaPromos, ...listPromos]) {
          expect(p.minMarginGuardBp).toBeNull();
        }
      }

      for (const privToken of [ownerToken, managerToken, accountantToken]) {
        const [metaRes, promoRes] = await Promise.all([
          app.inject({ method: "GET", url: "/api/meta", headers: authHeaders(privToken) }),
          app.inject({ method: "GET", url: "/api/promotions", headers: authHeaders(privToken) }),
        ]);
        expect(metaRes.statusCode).toBe(200);
        expect(promoRes.statusCode).toBe(200);

        const metaHit = (
          metaRes.json() as { promotions: { id: string; minMarginGuardBp: number | null }[] }
        ).promotions.find((p) => p.id === testPromoId);
        const listHit = (
          promoRes.json() as { promotions: { id: string; minMarginGuardBp: number | null }[] }
        ).promotions.find((p) => p.id === testPromoId);
        expect(metaHit?.minMarginGuardBp).toBe(1850);
        expect(listHit?.minMarginGuardBp).toBe(1850);
      }
    });
  });

  describe("P1-5 (SEC-3): MCP OAuth Token/Code Revocation & Retention Purge", () => {
    async function seedActiveMcpArtifacts(userId: string, tag: string) {
      const tokenJti = `mcp-jti-${tag}-${generateUuidV7().slice(-6)}`;
      const codeHash = `mcp-code-${tag}-${generateUuidV7().slice(-6)}`;
      createdOauthTokenJtis.push(tokenJti);
      createdOauthCodeHashes.push(codeHash);

      await db.insert(mcpOauthTokens).values({
        jti: tokenJti,
        tokenHash: `hash-${tokenJti}`,
        tokenType: "access",
        familyId: `fam-${tag}`,
        clientId: testMcpClientId,
        userId,
        scopesJson: ["pos:read"],
        resource: "http://127.0.0.1:4100/mcp",
        expiresAt: new Date(Date.now() + 3600_000),
      });

      await db.insert(mcpOauthCodes).values({
        codeHash,
        clientId: testMcpClientId,
        userId,
        redirectUri: "http://127.0.0.1:43123/callback",
        codeChallenge: "challenge-xyz",
        codeChallengeMethod: "S256",
        scopesJson: ["pos:read"],
        resource: "http://127.0.0.1:4100/mcp",
        expiresAt: new Date(Date.now() + 600_000),
      });

      return { tokenJti, codeHash };
    }

    it("revokes active mcp_oauth_tokens and expires open mcp_oauth_codes on change-pin, revoke-sessions, and admin user update", async () => {
      const tempUsername = `temp_mcp_${runTag}`;
      const createRes = await app.inject({
        method: "POST",
        url: "/api/admin/users",
        headers: authHeaders(ownerToken),
        payload: {
          username: tempUsername,
          fullName: "Temp MCP OAuth User",
          role: "cashier",
          pin: "7391",
        },
      });
      expect(createRes.statusCode).toBe(201);
      const tempUserId = (createRes.json() as { user: { id: string } }).user.id;
      createdTempUserIds.push(tempUserId);

      const loginRes = await app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: { username: tempUsername, pin: "7391", includeToken: true },
      });
      expect(loginRes.statusCode).toBe(200);
      const tempUserToken = (loginRes.json() as { token: string }).token;

      // 1. Self change-pin revokes active MCP tokens & expires open codes
      const art1 = await seedActiveMcpArtifacts(tempUserId, "cp");
      const cpRes = await app.inject({
        method: "POST",
        url: "/api/auth/change-pin",
        headers: authHeaders(tempUserToken),
        payload: { currentPin: "7391", newPin: "8429" },
      });
      expect(cpRes.statusCode).toBe(200);

      const [tok1] = await db
        .select()
        .from(mcpOauthTokens)
        .where(eq(mcpOauthTokens.jti, art1.tokenJti));
      const [code1] = await db
        .select()
        .from(mcpOauthCodes)
        .where(eq(mcpOauthCodes.codeHash, art1.codeHash));
      expect(tok1?.revokedAt).not.toBeNull();
      expect(code1 ? new Date(code1.expiresAt).getTime() : Infinity).toBeLessThanOrEqual(
        Date.now() + 1000
      );

      // 2. Owner revoke-sessions revokes active MCP tokens & expires open codes
      const art2 = await seedActiveMcpArtifacts(tempUserId, "rev");
      const revRes = await app.inject({
        method: "POST",
        url: `/api/admin/users/${tempUserId}/revoke-sessions`,
        headers: authHeaders(ownerToken),
      });
      expect(revRes.statusCode).toBe(200);

      const [tok2] = await db
        .select()
        .from(mcpOauthTokens)
        .where(eq(mcpOauthTokens.jti, art2.tokenJti));
      const [code2] = await db
        .select()
        .from(mcpOauthCodes)
        .where(eq(mcpOauthCodes.codeHash, art2.codeHash));
      expect(tok2?.revokedAt).not.toBeNull();
      expect(code2 ? new Date(code2.expiresAt).getTime() : Infinity).toBeLessThanOrEqual(
        Date.now() + 1000
      );

      // 3. Owner PATCH /api/admin/users/:id (deactivation / PIN reset / role change) revokes active MCP tokens & expires open codes
      const art3 = await seedActiveMcpArtifacts(tempUserId, "patch");
      const patchRes = await app.inject({
        method: "PATCH",
        url: `/api/admin/users/${tempUserId}`,
        headers: authHeaders(ownerToken),
        payload: { active: false },
      });
      expect(patchRes.statusCode).toBe(200);

      const [tok3] = await db
        .select()
        .from(mcpOauthTokens)
        .where(eq(mcpOauthTokens.jti, art3.tokenJti));
      const [code3] = await db
        .select()
        .from(mcpOauthCodes)
        .where(eq(mcpOauthCodes.codeHash, art3.codeHash));
      expect(tok3?.revokedAt).not.toBeNull();
      expect(code3 ? new Date(code3.expiresAt).getTime() : Infinity).toBeLessThanOrEqual(
        Date.now() + 1000
      );
    });

    it("purges aged expired/revoked mcp_oauth_tokens and aged expired/consumed mcp_oauth_codes while preserving active rows", async () => {
      const agedCreatedAt = new Date(Date.now() - 45 * 86400_000);
      const agedExpiredAt = new Date(Date.now() - 40 * 86400_000);

      const agedRevokedJti = `mcp-aged-rev-${runTag}`;
      const agedActiveJti = `mcp-fresh-act-${runTag}`;
      const agedConsumedCode = `mcp-aged-code-${runTag}`;
      const freshOpenCode = `mcp-fresh-code-${runTag}`;

      createdOauthTokenJtis.push(agedRevokedJti, agedActiveJti);
      createdOauthCodeHashes.push(agedConsumedCode, freshOpenCode);

      await db.insert(mcpOauthTokens).values([
        {
          jti: agedRevokedJti,
          tokenHash: `hash-${agedRevokedJti}`,
          tokenType: "refresh",
          familyId: `fam-aged-${runTag}`,
          clientId: testMcpClientId,
          userId: ownerUserId,
          scopesJson: ["pos:read"],
          resource: "http://127.0.0.1:4100/mcp",
          expiresAt: agedExpiredAt,
          revokedAt: agedExpiredAt,
          createdAt: agedCreatedAt,
        },
        {
          jti: agedActiveJti,
          tokenHash: `hash-${agedActiveJti}`,
          tokenType: "access",
          familyId: `fam-fresh-${runTag}`,
          clientId: testMcpClientId,
          userId: ownerUserId,
          scopesJson: ["pos:read"],
          resource: "http://127.0.0.1:4100/mcp",
          expiresAt: new Date(Date.now() + 3600_000),
          createdAt: new Date(),
        },
      ]);

      await db.insert(mcpOauthCodes).values([
        {
          codeHash: agedConsumedCode,
          clientId: testMcpClientId,
          userId: ownerUserId,
          redirectUri: "http://127.0.0.1:43123/callback",
          codeChallenge: "ch-aged",
          codeChallengeMethod: "S256",
          scopesJson: ["pos:read"],
          resource: "http://127.0.0.1:4100/mcp",
          expiresAt: agedExpiredAt,
          consumedAt: agedExpiredAt,
          createdAt: agedCreatedAt,
        },
        {
          codeHash: freshOpenCode,
          clientId: testMcpClientId,
          userId: ownerUserId,
          redirectUri: "http://127.0.0.1:43123/callback",
          codeChallenge: "ch-fresh",
          codeChallengeMethod: "S256",
          scopesJson: ["pos:read"],
          resource: "http://127.0.0.1:4100/mcp",
          expiresAt: new Date(Date.now() + 600_000),
          createdAt: new Date(),
        },
      ]);

      const purgeRes = await app.inject({
        method: "POST",
        url: "/api/admin/retention/purge",
        headers: authHeaders(ownerToken),
        payload: { sessionRetentionDays: 30 },
      });
      expect(purgeRes.statusCode).toBe(200);
      const body = purgeRes.json() as {
        deletedMcpOauthTokens?: number;
        deletedMcpOauthCodes?: number;
      };
      expect(body.deletedMcpOauthTokens).toBeGreaterThanOrEqual(1);
      expect(body.deletedMcpOauthCodes).toBeGreaterThanOrEqual(1);

      const remainingTokens = await db
        .select({ jti: mcpOauthTokens.jti })
        .from(mcpOauthTokens)
        .where(inArray(mcpOauthTokens.jti, [agedRevokedJti, agedActiveJti]));
      expect(remainingTokens.map((t) => t.jti)).toEqual([agedActiveJti]);

      const remainingCodes = await db
        .select({ codeHash: mcpOauthCodes.codeHash })
        .from(mcpOauthCodes)
        .where(inArray(mcpOauthCodes.codeHash, [agedConsumedCode, freshOpenCode]));
      expect(remainingCodes.map((c) => c.codeHash)).toEqual([freshOpenCode]);
    });
  });
});
