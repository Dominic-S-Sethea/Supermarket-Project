import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  CreateGrnSchema,
  CreateInventoryLocationSchema,
  CreateStockTransferSchema,
  IssueStoredValueSchema,
  LookupStoredValueSchema,
  ReceiveStockTransferSchema,
  ReloadStoredValueSchema,
  ResolveTransferDiscrepancySchema,
  StockMovementReasonSchema,
  UpdateStoredValueStatusSchema,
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
  process.env.FISCAL_SIGNING_SECRET =
    process.env.FISCAL_SIGNING_SECRET || "unit-test-fiscal-secret-minimum-thirty-two-chars";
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
    selectDistinct: () => createChainableQuery(queue.shift() ?? []),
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

import { exportRoutes } from "../routes/exports.js";
import { fiscalRoutes } from "../routes/fiscal.js";
import { storedValueRoutes } from "../routes/storedValue.js";
import { transferRoutes } from "../routes/transfers.js";

const dirname = path.dirname(fileURLToPath(import.meta.url));
const apiRoot = path.resolve(dirname, "../..");

const LOC_SRC = "01950000-0000-7000-8000-000000000401";
const LOC_DST = "01950000-0000-7000-8000-000000000402";
const PROD_1 = "01950000-0000-7000-8000-000000000403";
const TRANSFER_ID = "01950000-0000-7000-8000-000000000404";
const TRANSFER_LINE_ID = "01950000-0000-7000-8000-000000000405";
const TRANSFER_DISC_ID = "01950000-0000-7000-8000-000000000406";
const ACCOUNT_ID = "01950000-0000-7000-8000-000000000407";

async function buildWave2RoutesApp(): Promise<FastifyInstance> {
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
  await app.register(fiscalRoutes);
  await app.register(storedValueRoutes);
  await app.register(transferRoutes);
  await app.register(exportRoutes);
  await app.ready();
  return app;
}

describe("Wave 2: Fiscal Chain, Stored-Value & Multi-Location Transfer Unit Checks (DB-free)", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildWave2RoutesApp();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    selectQueue.length = 0;
  });

  it("validates Wave 2 Zod schemas and backwards-compatible GRN/movement extensions", () => {
    expect(StockMovementReasonSchema.safeParse("transfer_out").success).toBe(true);
    expect(StockMovementReasonSchema.safeParse("transfer_in").success).toBe(true);
    expect(StockMovementReasonSchema.safeParse("transfer_shrink").success).toBe(true);

    expect(
      CreateGrnSchema.safeParse({
        supplierId: LOC_SRC,
        destinationLocationId: LOC_DST,
        blindReceipt: true,
        lines: [{ productId: PROD_1, caseQty: 12, paidCases: 1 }],
      }).success
    ).toBe(true);

    expect(
      IssueStoredValueSchema.safeParse({
        accountType: "gift_card",
        initialBalanceCents: 2500,
      }).success
    ).toBe(true);
    expect(
      IssueStoredValueSchema.safeParse({
        accountType: "gift_card",
        initialBalanceCents: 0,
      }).success
    ).toBe(false);
    expect(ReloadStoredValueSchema.safeParse({ amountCents: 500 }).success).toBe(true);
    expect(UpdateStoredValueStatusSchema.safeParse({ status: "frozen" }).success).toBe(true);
    expect(LookupStoredValueSchema.safeParse({ code: "GC-1234-5678-ABCD" }).success).toBe(true);

    expect(
      CreateInventoryLocationSchema.safeParse({
        code: "COOLER_A",
        name: "Walk-in Cooler A",
        locationType: "warehouse",
      }).success
    ).toBe(true);
    expect(
      CreateInventoryLocationSchema.safeParse({
        code: "bad code!",
        name: "Invalid",
      }).success
    ).toBe(false);

    // Same source and destination rejected
    expect(
      CreateStockTransferSchema.safeParse({
        sourceLocationId: LOC_SRC,
        destinationLocationId: LOC_SRC,
        lines: [{ productId: PROD_1, requestedUnits: 10 }],
      }).success
    ).toBe(false);

    // Duplicate productId rejected
    expect(
      CreateStockTransferSchema.safeParse({
        sourceLocationId: LOC_SRC,
        destinationLocationId: LOC_DST,
        lines: [
          { productId: PROD_1, requestedUnits: 10 },
          { productId: PROD_1, requestedUnits: 5 },
        ],
      }).success
    ).toBe(false);

    expect(
      ReceiveStockTransferSchema.safeParse({
        lines: [{ productId: PROD_1, receivedUnits: 90, damagedUnits: 4 }],
      }).success
    ).toBe(true);

    // Resolution note < 5 chars rejected
    expect(
      ResolveTransferDiscrepancySchema.safeParse({
        action: "written_off_transit_shrink",
        resolutionNote: "lost",
      }).success
    ).toBe(false);
    expect(
      ResolveTransferDiscrepancySchema.safeParse({
        action: "written_off_transit_shrink",
        resolutionNote: "Confirmed crushed carton on dock #2",
      }).success
    ).toBe(true);
  });

  it("enforces RBAC on Fiscal, Stored-Value, Locations, and CSV/JSON Exports", async () => {
    // Unauthenticated -> 401
    expect((await app.inject({ method: "GET", url: "/api/fiscal/verify" })).statusCode).toBe(401);

    // Fiscal routes: blocked for cashier & stock_clerk, allowed for accountant
    for (const role of ["cashier", "stock_clerk"]) {
      expect(
        (
          await app.inject({
            method: "GET",
            url: "/api/fiscal/journal",
            headers: { "x-test-role": role },
          })
        ).statusCode
      ).toBe(403);
      expect(
        (
          await app.inject({
            method: "GET",
            url: "/api/fiscal/verify",
            headers: { "x-test-role": role },
          })
        ).statusCode
      ).toBe(403);
    }

    selectQueue.push([], [{ total: 0 }], []);
    expect(
      (
        await app.inject({
          method: "GET",
          url: "/api/fiscal/journal",
          headers: { "x-test-role": "accountant" },
        })
      ).statusCode
    ).toBe(200);

    // Stored-value RBAC: cashier blocked from accounts register & issuing store_credit/paper_voucher & reload/freeze
    expect(
      (
        await app.inject({
          method: "GET",
          url: "/api/stored-value/accounts",
          headers: { "x-test-role": "cashier" },
        })
      ).statusCode
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/stored-value/accounts",
          headers: { "x-test-role": "cashier" },
          payload: { accountType: "store_credit", initialBalanceCents: 1000 },
        })
      ).statusCode
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/stored-value/accounts",
          headers: { "x-test-role": "cashier" },
          payload: { accountType: "paper_voucher", initialBalanceCents: 1000 },
        })
      ).statusCode
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: "POST",
          url: `/api/stored-value/accounts/${ACCOUNT_ID}/reload`,
          headers: { "x-test-role": "accountant" },
          payload: { amountCents: 500 },
        })
      ).statusCode
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: "PATCH",
          url: `/api/stored-value/accounts/${ACCOUNT_ID}/status`,
          headers: { "x-test-role": "cashier" },
          payload: { status: "frozen" },
        })
      ).statusCode
    ).toBe(403);

    // Locations POST is owner-only
    for (const nonOwner of ["manager", "accountant", "stock_clerk", "cashier"]) {
      expect(
        (
          await app.inject({
            method: "POST",
            url: "/api/locations",
            headers: { "x-test-role": nonOwner },
            payload: { code: "BAY_2", name: "Bay 2" },
          })
        ).statusCode
      ).toBe(403);
    }

    // Export endpoints: blocked for stock_clerk & cashier, allowed for accountant
    for (const exportPath of [
      "/api/exports/fiscal-journal.csv",
      "/api/exports/fiscal-journal.json",
      "/api/exports/stored-value-liability.csv",
      "/api/exports/stock-transfers.csv",
    ]) {
      expect(
        (
          await app.inject({
            method: "GET",
            url: exportPath,
            headers: { "x-test-role": "stock_clerk" },
          })
        ).statusCode
      ).toBe(403);
    }

    selectQueue.push([], [{ total: 0 }], []);
    const transferCsv = await app.inject({
      method: "GET",
      url: "/api/exports/stock-transfers.csv",
      headers: { "x-test-role": "accountant" },
    });
    expect(transferCsv.statusCode).toBe(200);
    expect(transferCsv.headers["content-type"]).toContain("text/csv");
  });

  it("enforces hard 409 gate on transfer close with open discrepancies and manager-only resolution", async () => {
    // stock_clerk and accountant cannot resolve transit discrepancies or force-close holds
    for (const role of ["stock_clerk", "accountant"]) {
      expect(
        (
          await app.inject({
            method: "PATCH",
            url: `/api/transfers/discrepancies/${TRANSFER_DISC_ID}/resolve`,
            headers: { "x-test-role": role },
            payload: {
              action: "found_and_received",
              resolutionNote: "Unauthorized close resolution",
            },
          })
        ).statusCode
      ).toBe(403);

      expect(
        (
          await app.inject({
            method: "POST",
            url: `/api/transfers/${TRANSFER_ID}/close`,
            headers: { "x-test-role": role },
            payload: {},
          })
        ).statusCode
      ).toBe(403);
    }

    // Hard 409 gate when open discrepancy exists on discrepancy_hold transfer
    selectQueue.push(
      [
        {
          id: TRANSFER_ID,
          transferNumber: "TRF-20261204-AAAA",
          sourceLocationId: LOC_SRC,
          destinationLocationId: LOC_DST,
          status: "discrepancy_hold",
          discrepancyCount: 1,
          shrinkExposureCents: 1_000,
        },
      ],
      [{ id: TRANSFER_DISC_ID, exposureCents: 1_000 }]
    );

    const closeRes = await app.inject({
      method: "POST",
      url: `/api/transfers/${TRANSFER_ID}/close`,
      headers: { "x-test-role": "manager" },
      payload: {},
    });
    expect(closeRes.statusCode).toBe(409);
    expect((closeRes.json() as { error: string }).error).toContain("Transfer close blocked");
    expect((closeRes.json() as { error: string }).error).toContain("$10.00 USD");

    // Invalid UUID returns 400
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/transfers/not-a-uuid/close",
          headers: { "x-test-role": "owner" },
        })
      ).statusCode
    ).toBe(400);
  });

  it("enforces blind-receive and cost/exposure redaction for stock_clerk on GET /api/transfers/:id", async () => {
    selectQueue.push(
      [
        {
          id: TRANSFER_ID,
          transferNumber: "TRF-20261204-BLIND",
          sourceLocationId: LOC_SRC,
          sourceLocationCode: "BACKROOM",
          sourceLocationName: "Backroom Warehouse",
          destinationLocationId: LOC_DST,
          destinationLocationCode: "SALES_FLOOR",
          destinationLocationName: "Main Sales Floor",
          status: "dispatched",
          discrepancyCount: 0,
          shrinkExposureCents: 0,
          notes: null,
          createdBy: "Priya Patel",
          dispatchedBy: "Priya Patel",
          dispatchedAt: new Date(),
          receivedBy: null,
          receivedAt: null,
          closedBy: null,
          closedAt: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ],
      [
        {
          id: TRANSFER_LINE_ID,
          transferId: TRANSFER_ID,
          productId: PROD_1,
          sku: "WTR-500",
          productName: "Mineral Water 500ml",
          unitMode: "each",
          requestedUnits: 100,
          dispatchedUnits: 100,
          receivedUnits: 0,
          damagedUnits: 0,
          unitCostCents: 100,
        },
      ],
      []
    );

    const clerkDetail = await app.inject({
      method: "GET",
      url: `/api/transfers/${TRANSFER_ID}`,
      headers: { "x-test-role": "stock_clerk" },
    });
    expect(clerkDetail.statusCode).toBe(200);
    const body = clerkDetail.json() as {
      transfer: Record<string, unknown>;
      lines: Record<string, unknown>[];
    };
    expect(body.transfer.shrinkExposureCents).toBeUndefined();
    expect(body.lines[0]?.unitCostCents).toBeUndefined();
    expect(body.lines[0]?.dispatchedUnits).toBeUndefined();
  });

  it("verifies migrations 0008-0010, advisory locks, keyed hashes, FOR UPDATE, and OpenAPI routes", () => {
    const journal = JSON.parse(
      fs.readFileSync(path.join(apiRoot, "drizzle", "meta", "_journal.json"), "utf8")
    ) as { entries: { idx: number; tag: string }[] };
    expect(journal.entries.find((e) => e.tag === "0008_fiscal_hash_chain")?.idx).toBe(8);
    expect(journal.entries.find((e) => e.tag === "0009_stored_value_ledger")?.idx).toBe(9);
    expect(journal.entries.find((e) => e.tag === "0010_multi_location_transfers")?.idx).toBe(10);

    const sql0008 = fs.readFileSync(
      path.join(apiRoot, "drizzle", "0008_fiscal_hash_chain.sql"),
      "utf8"
    );
    expect(sql0008).toContain("fiscal_journal_entries");
    expect(sql0008).toContain("uq_fiscal_journal_register_seq");

    const sql0009 = fs.readFileSync(
      path.join(apiRoot, "drizzle", "0009_stored_value_ledger.sql"),
      "utf8"
    );
    expect(sql0009).toContain("stored_value_accounts");
    expect(sql0009).toContain("stored_value_ledger");

    const sql0010 = fs.readFileSync(
      path.join(apiRoot, "drizzle", "0010_multi_location_transfers.sql"),
      "utf8"
    );
    for (const marker of [
      "inventory_locations",
      "SALES_FLOOR",
      "BACKROOM",
      "QUARANTINE",
      "location_stock_balances",
      "stock_transfers",
      "stock_transfer_lines",
      "stock_transfer_discrepancies",
    ]) {
      expect(sql0010).toContain(marker);
    }

    const fiscalSvc = fs.readFileSync(path.join(apiRoot, "src", "services", "fiscal.ts"), "utf8");
    expect(fiscalSvc).toContain("pg_advisory_xact_lock");

    const svSrc = fs.readFileSync(path.join(apiRoot, "src", "routes", "storedValue.ts"), "utf8");
    expect(svSrc).toContain('createHmac("sha256"');
    expect(svSrc).toContain('.for("update")');

    const posSrc = fs.readFileSync(path.join(apiRoot, "src", "routes", "pos.ts"), "utf8");
    expect(posSrc).toContain("appendFiscalJournalEntryTx");
    expect(posSrc).toContain("redeemStoredValueTx");
    expect(posSrc).toContain("reverseStoredValueForVoidTx");
    expect(posSrc).toContain("issueStoreCreditRefundTx");
    expect(posSrc).toContain("adjustLocationStockTx");

    const transfersSrc = fs.readFileSync(
      path.join(apiRoot, "src", "routes", "transfers.ts"),
      "utf8"
    );
    expect(transfersSrc).toContain('.for("update")');
    expect(transfersSrc).toContain("allowNegative: false");

    const appSrc = fs.readFileSync(path.join(apiRoot, "src", "app.ts"), "utf8");
    for (const reg of [
      "fiscalRoutes",
      "storedValueRoutes",
      "transferRoutes",
      "apRoutes",
      "mcpInternalRoutes",
    ]) {
      expect(appSrc).toContain(reg);
    }

    const exportsSrc = fs.readFileSync(path.join(apiRoot, "src", "routes", "exports.ts"), "utf8");
    for (const routePath of [
      '"/exports/fiscal-journal.csv"',
      '"/exports/fiscal-journal.json"',
      '"/exports/stored-value-liability.csv"',
      '"/exports/stock-transfers.csv"',
    ]) {
      expect(exportsSrc).toContain(routePath);
    }
  });
});
