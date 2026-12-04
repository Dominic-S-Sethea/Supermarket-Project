import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ApproveApPaymentSchema,
  CreateGrnSchema,
  CreateSupplierInvoiceSchema,
  generateUuidV7,
  MarkApInvoicePaidSchema,
  ParseInvoiceSchema,
  RejectApInvoiceSchema,
  ResolveApDiscrepancySchema,
  type UserRole,
} from "@supermarket/shared";
import Fastify, { type FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const { selectQueue, fakeTx } = vi.hoisted(() => {
  process.env.DATABASE_URL_TEST =
    process.env.DATABASE_URL_TEST ||
    "postgres://supermarket:supermarket_dev_password@localhost:5433/supermarket_os_test";
  process.env.AUTH_SECRET =
    process.env.AUTH_SECRET || "unit-test-auth-secret-minimum-thirty-two-chars";
  const queue: unknown[][] = [];

  function createChainableQuery(result: unknown[]) {
    const chain: Record<string, unknown> = {
      from: () => chain,
      innerJoin: () => chain,
      leftJoin: () => chain,
      where: () => chain,
      orderBy: () => chain,
      groupBy: () => chain,
      limit: () => chain,
      for: () => chain,
      then: (
        onFulfilled?: (value: unknown[]) => unknown,
        onRejected?: (reason: unknown) => unknown
      ) => Promise.resolve(result).then(onFulfilled, onRejected),
    };
    return chain;
  }

  const tx = {
    select: () => createChainableQuery(queue.shift() ?? []),
    insert: () => ({
      values: () => ({
        returning: async () => [],
        then: (onFulfilled?: (value: unknown[]) => unknown) =>
          Promise.resolve([]).then(onFulfilled),
      }),
    }),
    update: () => ({
      set: () => ({
        where: () => ({
          returning: async () => [],
          then: (onFulfilled?: (value: unknown[]) => unknown) =>
            Promise.resolve([]).then(onFulfilled),
        }),
      }),
    }),
    delete: () => ({
      where: async () => [],
    }),
    execute: async () => ({ rows: [] }),
  };

  return {
    selectQueue: queue,
    fakeTx: tx,
  };
});

vi.mock("../db/index.js", async () => {
  const schema = await vi.importActual<typeof import("../db/schema.js")>("../db/schema.js");
  return {
    ...schema,
    pool: { end: async () => undefined },
    db: {
      ...fakeTx,
      transaction: async <T>(cb: (tx: typeof fakeTx) => Promise<T>) => cb(fakeTx),
    },
  };
});

import { apRoutes } from "../routes/ap.js";
import { exportRoutes } from "../routes/exports.js";
import { inventoryRoutes } from "../routes/inventory.js";

const dirname = path.dirname(fileURLToPath(import.meta.url));
const apiRoot = path.resolve(dirname, "../..");

const SUPPLIER_ID = "01950000-0000-7000-8000-000000000201";
const PO_ID = "01950000-0000-7000-8000-000000000202";
const PRODUCT_ID = "01950000-0000-7000-8000-000000000203";
const INVOICE_ID = "01950000-0000-7000-8000-000000000204";
const DISCREPANCY_ID = "01950000-0000-7000-8000-000000000205";

async function buildTestRoutesApp(): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  app.decorate("registeredRoutes", [] as { method: string; url: string }[]);
  app.decorateRequest("authUser", null);
  app.decorateRequest("sessionJti", null);
  app.addHook("onRequest", async (req) => {
    const roleHeader = req.headers["x-test-role"];
    if (typeof roleHeader === "string" && roleHeader.length > 0) {
      req.authUser = {
        id: "01950000-0000-7000-8000-000000000099",
        username: `test_${roleHeader}`,
        fullName: `Test ${roleHeader}`,
        role: roleHeader as UserRole,
      };
    }
  });
  await app.register(apRoutes);
  await app.register(inventoryRoutes);
  await app.register(exportRoutes);
  await app.ready();
  return app;
}

describe("AP 3-Way Match & Blind Receiving unit checks (DB-free)", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildTestRoutesApp();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    selectQueue.length = 0;
  });

  it("preserves CreateGrnSchema backwards-compatibility and supports blind dock looseUnits", () => {
    // Non-blind without invoiceNumber must fail
    const missingInv = CreateGrnSchema.safeParse({
      supplierId: SUPPLIER_ID,
      lines: [
        {
          productId: PRODUCT_ID,
          caseQty: 20,
          paidCases: 5,
          freeBonusCases: 0,
          invoiceLineTotalCents: 10_000,
        },
      ],
    });
    expect(missingInv.success).toBe(false);

    // Blind receipt without invoiceNumber or invoiceLineTotalCents, receiving only looseUnits, succeeds
    const blindLoose = CreateGrnSchema.safeParse({
      supplierId: SUPPLIER_ID,
      poId: PO_ID,
      blindReceipt: true,
      deliveryNoteNumber: "DN-1001",
      lines: [
        {
          productId: PRODUCT_ID,
          caseQty: 20,
          paidCases: 0,
          freeBonusCases: 0,
          looseUnits: 10,
        },
      ],
    });
    expect(blindLoose.success).toBe(true);
    if (blindLoose.success) {
      expect(blindLoose.data.lines[0]?.invoiceLineTotalCents).toBe(0);
      expect(blindLoose.data.lines[0]?.looseUnits).toBe(10);
    }

    // Zero cases AND zero looseUnits must still fail
    const emptyLine = CreateGrnSchema.safeParse({
      supplierId: SUPPLIER_ID,
      blindReceipt: true,
      lines: [
        {
          productId: PRODUCT_ID,
          caseQty: 20,
          paidCases: 0,
          freeBonusCases: 0,
          looseUnits: 0,
        },
      ],
    });
    expect(emptyLine.success).toBe(false);
  });

  it("validates AP & ParseInvoice schemas accurately", () => {
    expect(
      ParseInvoiceSchema.safeParse({
        fileName: "inv.txt",
        mimeType: "text/plain",
        textContent: "Supplier: Test",
        poId: PO_ID,
      }).success
    ).toBe(true);
    expect(
      ParseInvoiceSchema.safeParse({
        fileName: "inv.txt",
        mimeType: "text/plain",
        poId: "not-a-uuid",
      }).success
    ).toBe(false);

    expect(
      CreateSupplierInvoiceSchema.safeParse({
        supplierId: SUPPLIER_ID,
        poId: PO_ID,
        invoiceNumber: "SUP-2026-001",
        lines: [
          {
            productId: PRODUCT_ID,
            invoicedQtyUnits: 100,
            invoicedUnitCostCents: 100,
          },
        ],
      }).success
    ).toBe(true);

    expect(
      CreateSupplierInvoiceSchema.safeParse({
        supplierId: SUPPLIER_ID,
        invoiceNumber: "SUP-2026-001",
        invoiceDate: "2026/12/01",
        lines: [{ productId: PRODUCT_ID, invoicedQtyUnits: 1, invoicedUnitCostCents: 100 }],
      }).success
    ).toBe(false);

    // Override requires >= 8 char note
    expect(
      ResolveApDiscrepancySchema.safeParse({
        status: "overridden",
        resolutionNote: "short",
      }).success
    ).toBe(false);
    expect(
      ResolveApDiscrepancySchema.safeParse({
        status: "overridden",
        resolutionNote: "CFO approved variance due to seasonal surcharge",
      }).success
    ).toBe(true);

    // Credit note requires >= 2 char creditNoteNumber
    expect(
      ResolveApDiscrepancySchema.safeParse({
        status: "credit_note_applied",
        creditNoteNumber: "X",
      }).success
    ).toBe(false);
    expect(
      ResolveApDiscrepancySchema.safeParse({
        status: "credit_note_applied",
        creditNoteNumber: "CN-WATER-10",
        adjustmentCents: 1000,
      }).success
    ).toBe(true);

    expect(ApproveApPaymentSchema.safeParse({}).success).toBe(true);
    expect(MarkApInvoicePaidSchema.safeParse({ paymentReference: "X" }).success).toBe(false);
    expect(MarkApInvoicePaidSchema.safeParse({ paymentReference: "ACH-88991" }).success).toBe(true);
    expect(RejectApInvoiceSchema.safeParse({ reason: "Duplicate submission" }).success).toBe(true);
  });

  it("enforces RBAC on AP routes, approve-payment, mark-paid, override resolution, and AP CSV export", async () => {
    // Unauthenticated -> 401
    const unauth = await app.inject({ method: "GET", url: "/api/ap/invoices" });
    expect(unauth.statusCode).toBe(401);

    // stock_clerk and cashier blocked from AP register, approve-payment, and AP CSV export
    for (const blockedRole of ["stock_clerk", "cashier"]) {
      const listRes = await app.inject({
        method: "GET",
        url: "/api/ap/invoices",
        headers: { "x-test-role": blockedRole },
      });
      expect(listRes.statusCode).toBe(403);

      const csvRes = await app.inject({
        method: "GET",
        url: "/api/exports/ap-invoices.csv",
        headers: { "x-test-role": blockedRole },
      });
      expect(csvRes.statusCode).toBe(403);
    }

    // manager blocked from finance approval, mark-paid, AP CSV export, and discrepancy override
    const mgrApprove = await app.inject({
      method: "POST",
      url: `/api/ap/invoices/${INVOICE_ID}/approve-payment`,
      headers: { "x-test-role": "manager" },
      payload: {},
    });
    expect(mgrApprove.statusCode).toBe(403);

    const mgrMarkPaid = await app.inject({
      method: "POST",
      url: `/api/ap/invoices/${INVOICE_ID}/mark-paid`,
      headers: { "x-test-role": "manager" },
      payload: { paymentReference: "WIRE-100" },
    });
    expect(mgrMarkPaid.statusCode).toBe(403);

    selectQueue.push([], [{ total: 0 }]);
    const mgrCsv = await app.inject({
      method: "GET",
      url: "/api/exports/ap-invoices.csv",
      headers: { "x-test-role": "manager" },
    });
    expect(mgrCsv.statusCode).toBe(200);

    const mgrOverride = await app.inject({
      method: "PATCH",
      url: `/api/ap/discrepancies/${DISCREPANCY_ID}/resolve`,
      headers: { "x-test-role": "manager" },
      payload: {
        status: "overridden",
        resolutionNote: "Manager attempting unauthorized override",
      },
    });
    expect(mgrOverride.statusCode).toBe(403);

    // accountant can read AP invoices & export CSV cleanly
    selectQueue.push([], []);
    const accList = await app.inject({
      method: "GET",
      url: "/api/ap/invoices",
      headers: { "x-test-role": "accountant" },
    });
    expect(accList.statusCode).toBe(200);

    selectQueue.push([], [{ total: 0 }]);
    const accCsv = await app.inject({
      method: "GET",
      url: "/api/exports/ap-invoices.csv",
      headers: { "x-test-role": "accountant" },
    });
    expect(accCsv.statusCode).toBe(200);
    expect(accCsv.headers["content-type"]).toContain("text/csv");

    // accountant cannot post GRN or create POs
    const accGrn = await app.inject({
      method: "POST",
      url: "/api/purchasing/grn",
      headers: { "x-test-role": "accountant" },
      payload: {
        supplierId: SUPPLIER_ID,
        blindReceipt: true,
        poId: PO_ID,
        lines: [{ productId: PRODUCT_ID, caseQty: 20, paidCases: 1 }],
      },
    });
    expect(accGrn.statusCode).toBe(403);
  });

  it("enforces hard HTTP 409 gate on approve-payment when blocking discrepancies exist", async () => {
    selectQueue.push(
      [
        {
          id: INVOICE_ID,
          supplierId: SUPPLIER_ID,
          poId: PO_ID,
          invoiceNumber: "INV-HOLD-100",
          totalBilledCents: 10_000,
          creditNoteCents: 0,
          approvedPayableCents: 10_000,
          matchStatus: "discrepancy_hold",
          paymentStatus: "blocked_discrepancy",
          discrepancyCount: 1,
          discrepancyExposureCents: 1_000,
          enteredByUserId: generateUuidV7(),
        },
      ],
      [{ id: DISCREPANCY_ID, exposureCents: 1_000 }]
    );

    const res = await app.inject({
      method: "POST",
      url: `/api/ap/invoices/${INVOICE_ID}/approve-payment`,
      headers: { "x-test-role": "accountant" },
      payload: {},
    });
    expect(res.statusCode).toBe(409);
    const body = res.json() as { error: string };
    expect(body.error).toContain("1 open blocking discrepancy");
    expect(body.error).toContain("$10.00 USD");

    // Invalid UUIDs return 400
    const badUuid = await app.inject({
      method: "POST",
      url: "/api/ap/invoices/not-a-uuid/approve-payment",
      headers: { "x-test-role": "owner" },
      payload: {},
    });
    expect(badUuid.statusCode).toBe(400);
  });

  it("restricts stock_clerk to blind PO-linked GRNs and redacts wholesale costs from PO endpoints", async () => {
    // Non-blind GRN from stock_clerk -> 403
    const nonBlind = await app.inject({
      method: "POST",
      url: "/api/purchasing/grn",
      headers: { "x-test-role": "stock_clerk" },
      payload: {
        supplierId: SUPPLIER_ID,
        poId: PO_ID,
        blindReceipt: false,
        invoiceNumber: "SUP-INV-1",
        lines: [
          {
            productId: PRODUCT_ID,
            caseQty: 20,
            paidCases: 4,
            freeBonusCases: 0,
            looseUnits: 10,
            invoiceLineTotalCents: 9_000,
          },
        ],
      },
    });
    expect(nonBlind.statusCode).toBe(403);

    // Blind GRN without poId from stock_clerk -> 403
    const blindNoPo = await app.inject({
      method: "POST",
      url: "/api/purchasing/grn",
      headers: { "x-test-role": "stock_clerk" },
      payload: {
        supplierId: SUPPLIER_ID,
        blindReceipt: true,
        deliveryNoteNumber: "DN-90",
        lines: [{ productId: PRODUCT_ID, caseQty: 20, paidCases: 4, looseUnits: 10 }],
      },
    });
    expect(blindNoPo.statusCode).toBe(403);

    // PO list redacts estimatedCostCents for stock_clerk
    selectQueue.push([
      {
        id: PO_ID,
        poNumber: "PO-20261202-AAAAAA",
        supplierId: SUPPLIER_ID,
        supplierName: "Beverage Co",
        status: "approved",
        totalCases: 5,
        estimatedCostCents: 10_000,
        createdBy: "Manager",
        approvedBy: "Manager",
        notes: null,
        createdAt: new Date(),
        approvedAt: new Date(),
      },
    ]);
    const clerkOrders = await app.inject({
      method: "GET",
      url: "/api/purchasing/orders",
      headers: { "x-test-role": "stock_clerk" },
    });
    expect(clerkOrders.statusCode).toBe(200);
    const clerkOrderPayload = clerkOrders.json() as { orders: Record<string, unknown>[] };
    expect(clerkOrderPayload.orders[0]?.estimatedCostCents).toBeUndefined();

    // PO detail redacts all financial fields for stock_clerk and blocks non-open POs
    selectQueue.push([
      {
        id: PO_ID,
        poNumber: "PO-20261202-AAAAAA",
        supplierId: SUPPLIER_ID,
        supplierName: "Beverage Co",
        status: "received",
        totalCases: 5,
        estimatedCostCents: 10_000,
        createdBy: "Manager",
        approvedBy: "Manager",
        notes: null,
        createdAt: new Date(),
        approvedAt: new Date(),
      },
    ]);
    const clerkClosedDetail = await app.inject({
      method: "GET",
      url: `/api/purchasing/orders/${PO_ID}`,
      headers: { "x-test-role": "stock_clerk" },
    });
    expect(clerkClosedDetail.statusCode).toBe(403);

    selectQueue.push(
      [
        {
          id: PO_ID,
          poNumber: "PO-20261202-AAAAAA",
          supplierId: SUPPLIER_ID,
          supplierName: "Beverage Co",
          status: "approved",
          totalCases: 5,
          estimatedCostCents: 10_000,
          createdBy: "Manager",
          approvedBy: "Manager",
          notes: null,
          createdAt: new Date(),
          approvedAt: new Date(),
        },
      ],
      [
        {
          id: generateUuidV7(),
          productId: PRODUCT_ID,
          sku: "WTR-500",
          productName: "Water 500ml",
          unitMode: "each",
          caseQty: 20,
          orderedCases: 5,
          receivedCases: 4,
          receivedUnits: 90,
          unitCostCents: 100,
          lineTotalCents: 10_000,
        },
      ],
      [
        {
          id: generateUuidV7(),
          invoiceNumber: "DOCK-1",
          deliveryNoteNumber: "DN-1",
          receiptMode: "blind_dock",
          receivedBy: "Marcus Chen",
          totalInvoiceCents: 0,
          receivedAt: new Date(),
        },
      ],
      [
        {
          id: generateUuidV7(),
          varianceType: "short_delivery",
          financialImpactCents: 1_000,
          status: "open",
        },
      ]
    );
    const clerkOpenDetail = await app.inject({
      method: "GET",
      url: `/api/purchasing/orders/${PO_ID}`,
      headers: { "x-test-role": "stock_clerk" },
    });
    expect(clerkOpenDetail.statusCode).toBe(200);
    const detailBody = clerkOpenDetail.json() as {
      order: Record<string, unknown>;
      lines: Record<string, unknown>[];
      grns: Record<string, unknown>[];
      variances: Record<string, unknown>[];
      apInvoices?: unknown;
    };
    expect(detailBody.order.estimatedCostCents).toBeUndefined();
    expect(detailBody.lines[0]?.unitCostCents).toBeUndefined();
    expect(detailBody.lines[0]?.lineTotalCents).toBeUndefined();
    expect(detailBody.lines[0]?.orderedUnits).toBe(100);
    expect(detailBody.lines[0]?.receivedUnits).toBe(90);
    expect(detailBody.lines[0]?.remainingUnits).toBe(10);
    expect(detailBody.grns[0]?.totalInvoiceCents).toBeUndefined();
    expect(detailBody.variances[0]?.financialImpactCents).toBeUndefined();
    expect(detailBody.apInvoices).toBeUndefined();
  });

  it("verifies migration 0007, FOR UPDATE locks, app route registration, and OpenAPI entries", () => {
    const journal = JSON.parse(
      fs.readFileSync(path.join(apiRoot, "drizzle", "meta", "_journal.json"), "utf8")
    ) as { entries: { idx: number; tag: string }[] };
    expect(journal.entries.find((e) => e.tag === "0007_ap_three_way_match")?.idx).toBe(7);

    const sql0007 = fs.readFileSync(
      path.join(apiRoot, "drizzle", "0007_ap_three_way_match.sql"),
      "utf8"
    );
    for (const marker of [
      "received_units",
      "receipt_mode",
      "delivery_note_number",
      "loose_units",
      "supplier_invoices",
      "uq_supplier_invoices_supplier_number",
      "supplier_invoice_lines",
      "supplier_invoice_discrepancies",
    ]) {
      expect(sql0007).toContain(marker);
    }

    const apSrc = fs.readFileSync(path.join(apiRoot, "src", "routes", "ap.ts"), "utf8");
    expect(apSrc).toContain('.for("update")');
    expect(apSrc).toContain("reconcileBlockedApInvoicesForPoTx");

    const invSrc = fs.readFileSync(path.join(apiRoot, "src", "routes", "inventory.ts"), "utf8");
    expect(invSrc).toContain("reconcileBlockedApInvoicesForPoTx");
    expect(invSrc).toContain('receiptMode = isBlindDock ? "blind_dock" : "invoiced"');

    const appSrc = fs.readFileSync(path.join(apiRoot, "src", "app.ts"), "utf8");
    expect(appSrc).toContain("await app.register(apRoutes);");
    expect(appSrc).toContain("await app.register(mcpInternalRoutes);");

    const exportsSrc = fs.readFileSync(path.join(apiRoot, "src", "routes", "exports.ts"), "utf8");
    expect(exportsSrc).toContain('"/exports/ap-invoices.csv"');
    expect(exportsSrc).toContain('"/ap/invoices/{id}/approve-payment"');
  });
});
