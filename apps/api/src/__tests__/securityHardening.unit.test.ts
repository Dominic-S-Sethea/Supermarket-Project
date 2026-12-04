import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { generateUuidV7, type UserRole } from "@supermarket/shared";
import Fastify, { type FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const { selectQueue, executeQueue, updateQueue } = vi.hoisted(() => {
  process.env.DATABASE_URL_TEST =
    process.env.DATABASE_URL_TEST ||
    "postgres://supermarket:supermarket_dev_password@localhost:5433/supermarket_os_test";
  process.env.AUTH_SECRET =
    process.env.AUTH_SECRET || "unit-test-current-auth-secret-minimum-thirty-two-chars";
  process.env.AUTH_SECRET_PREVIOUS =
    process.env.AUTH_SECRET_PREVIOUS || "unit-test-previous-auth-secret-minimum-thirty-two-chars";
  process.env.FISCAL_SIGNING_SECRET =
    process.env.FISCAL_SIGNING_SECRET || "unit-test-fiscal-secret-minimum-thirty-two-chars";

  return {
    selectQueue: [] as unknown[][],
    executeQueue: [] as { rows: Record<string, unknown>[] }[],
    updateQueue: [] as unknown[][],
  };
});

vi.mock("../db/index.js", async () => {
  const schema = await vi.importActual<typeof import("../db/schema.js")>("../db/schema.js");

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

  const fakeTx = {
    select: () => createChainableQuery(selectQueue.shift() ?? []),
    selectDistinct: () => createChainableQuery(selectQueue.shift() ?? []),
    insert: () => ({
      values: () => ({
        onConflictDoNothing: () => ({
          returning: async () => [],
        }),
        returning: async () => [],
        then: (onFulfilled?: (value: unknown[]) => unknown) =>
          Promise.resolve([]).then(onFulfilled),
      }),
    }),
    update: () => ({
      set: () => ({
        where: () => ({
          returning: async () => updateQueue.shift() ?? [],
          then: (onFulfilled?: (value: unknown[]) => unknown) =>
            Promise.resolve(updateQueue.shift() ?? []).then(onFulfilled),
        }),
      }),
    }),
    delete: () => ({
      where: async () => [],
    }),
    execute: async () => executeQueue.shift() ?? { rows: [] },
  };

  return {
    ...schema,
    pool: { end: async () => undefined },
    db: {
      ...fakeTx,
      transaction: async <T>(cb: (tx: typeof fakeTx) => Promise<T>) => cb(fakeTx),
    },
  };
});

vi.mock("../services/payments.js", () => ({
  getOrCreateStoreSettings: async () => ({
    id: "default",
    storeName: "SupermarketOS Test",
    primaryCurrency: "USD",
    storeTimezone: "Asia/Phnom_Penh",
    loyaltyEarnRatePerDollar: 1,
    taxInclusivePricing: false,
    receiptFooterText: "Thank you",
    updatedAt: new Date("2026-12-01T00:00:00.000Z"),
  }),
}));

import { aiVisualEditorRoutes } from "../routes/aiVisualEditor.js";
import { liveEventRoutes } from "../routes/liveEvents.js";
import { posRoutes } from "../routes/pos.js";
import { hashPosApiKeyWithSecret, posConnectorRoutes } from "../routes/posConnectors.js";

const CASHIER_1 = "01950000-0000-7000-8000-000000000101";
const CASHIER_2 = "01950000-0000-7000-8000-000000000102";
const MANAGER_1 = "01950000-0000-7000-8000-000000000103";
const OWNER_1 = "01950000-0000-7000-8000-000000000104";

const dirname = path.dirname(fileURLToPath(import.meta.url));
const apiRoot = path.resolve(dirname, "../..");

async function buildSecurityApp(): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  app.decorate("registeredRoutes", [] as { method: string; url: string }[]);
  app.decorate("allowedOrigins", new Set(["http://localhost:5173"]));
  app.decorateRequest("authUser", null);
  app.decorateRequest("sessionJti", null);
  app.decorateRequest("correlationId", "unit-corr-id");
  app.addHook("onRequest", async (req) => {
    const roleHeader = req.headers["x-test-role"];
    if (typeof roleHeader === "string" && roleHeader.length > 0) {
      const userIdHeader = req.headers["x-test-user-id"];
      const userId =
        typeof userIdHeader === "string" && userIdHeader.length > 0 ? userIdHeader : OWNER_1;
      req.authUser = {
        id: userId,
        username: `test_${roleHeader}`,
        fullName: `Test ${roleHeader}`,
        role: roleHeader as UserRole,
      };
    }
  });
  await app.register(posRoutes);
  await app.register(aiVisualEditorRoutes);
  await app.register(liveEventRoutes);
  await app.register(posConnectorRoutes);
  await app.ready();
  return app;
}

describe("Security Hardening & RBAC Remediation Unit Checks (DB-free)", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildSecurityApp();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    selectQueue.length = 0;
    executeQueue.length = 0;
    updateQueue.length = 0;
  });

  it("redacts minMarginGuardBp for cashiers on /api/pos/bootstrap and scopes minNetUnitCentsByProduct", async () => {
    const scopedProdId = generateUuidV7();
    const otherProdId = generateUuidV7();
    const catId = generateUuidV7();
    const taxId = generateUuidV7();
    const vRow = {
      p_ver: "2:2026-12-01:0:1200",
      b_ver: "2:500:1",
      pr_ver: "2:2026-11-01:2026-12-31:1500",
      t_ver: "1",
      c_ver: "1",
      r_ver: "",
      s_ver: "2026-12-01",
    };

    const seedBootstrapQueries = () => {
      executeQueue.push({ rows: [vRow] });
      selectQueue.push(
        [
          {
            id: scopedProdId,
            sku: "SKU-1",
            name: "Milk",
            brand: "Farm",
            categoryId: catId,
            taxRateId: taxId,
            baseUnitLabel: "ea",
            unitMode: "each",
            pluCode: null,
            defaultTareGrams: 0,
            netContentAmount: null,
            netContentUnit: null,
            allergens: [],
            recalled: false,
            recallReason: null,
            requiresAgeCheck: false,
            aisleLocation: "A1",
            avgCostCents: 600,
          },
          {
            id: otherProdId,
            sku: "SKU-2",
            name: "Bread",
            brand: "Mill",
            categoryId: catId,
            taxRateId: taxId,
            baseUnitLabel: "ea",
            unitMode: "each",
            pluCode: null,
            defaultTareGrams: 0,
            netContentAmount: null,
            netContentUnit: null,
            allergens: [],
            recalled: false,
            recallReason: null,
            requiresAgeCheck: false,
            aisleLocation: "A2",
            avgCostCents: 600,
          },
        ],
        [],
        [
          {
            id: generateUuidV7(),
            name: "Scoped Dairy Promo",
            promoType: "percent_off",
            priority: 1,
            combinable: false,
            minMarginGuardBp: 2000,
            startsAt: null,
            endsAt: null,
            daypartStartHour: null,
            daypartEndHour: null,
            active: true,
            rulesJson: { productIds: [scopedProdId], percentOff: 15 },
          },
          {
            id: generateUuidV7(),
            name: "Storewide Promo",
            promoType: "percent_off",
            priority: 2,
            combinable: false,
            minMarginGuardBp: 1500,
            startsAt: null,
            endsAt: null,
            daypartStartHour: null,
            daypartEndHour: null,
            active: true,
            rulesJson: { percentOff: 10 },
          },
        ],
        [],
        [],
        []
      );
    };

    seedBootstrapQueries();
    const cashierRes = await app.inject({
      method: "GET",
      url: "/api/pos/bootstrap",
      headers: { "x-test-role": "cashier", "x-test-user-id": CASHIER_1 },
    });
    expect(cashierRes.statusCode).toBe(200);
    const cashierJson = cashierRes.json() as {
      products: Array<Record<string, unknown>>;
      promotions: Array<{
        name: string;
        minMarginGuardBp: number | null;
        rulesJson: { minNetUnitCentsByProduct?: Record<string, number> };
      }>;
    };
    expect("avgCostCents" in (cashierJson.products[0] ?? {})).toBe(false);
    expect(cashierJson.promotions[0]?.minMarginGuardBp).toBeNull();
    expect(cashierJson.promotions[0]?.rulesJson.minNetUnitCentsByProduct?.[scopedProdId]).toBe(750);
    expect(cashierJson.promotions[0]?.rulesJson.minNetUnitCentsByProduct?.[otherProdId]).toBeUndefined();
    expect(cashierJson.promotions[1]?.minMarginGuardBp).toBeNull();
    expect(cashierJson.promotions[1]?.rulesJson.minNetUnitCentsByProduct).toBeUndefined();

    seedBootstrapQueries();
    const managerRes = await app.inject({
      method: "GET",
      url: "/api/pos/bootstrap",
      headers: { "x-test-role": "manager", "x-test-user-id": MANAGER_1 },
    });
    expect(managerRes.statusCode).toBe(200);
    const managerJson = managerRes.json() as typeof cashierJson;
    expect(managerJson.promotions[0]?.minMarginGuardBp).toBe(2000);
    expect(managerJson.promotions[1]?.minMarginGuardBp).toBe(1500);
    expect(managerRes.headers.etag).not.toBe(cashierRes.headers.etag);
  });

  it("enforces fingerprint & cashier ownership on idempotent POST /api/pos/sales replays", async () => {
    const saleId = generateUuidV7();
    const prodId = generateUuidV7();
    const basePayload = {
      id: saleId,
      registerCode: "REG-01",
      shiftId: null,
      receiptNo: "REG-01-MATCH",
      kind: "sale" as const,
      soldAt: new Date().toISOString(),
      lines: [
        {
          id: generateUuidV7(),
          productId: prodId,
          scannedBarcode: "8850000000012",
          packLabel: "Single",
          packQty: 1,
          qtyPacks: 1,
          unitPriceCents: 500,
          discountCents: 0,
          taxRateBp: 0,
          taxCents: 0,
          lineTotalCents: 500,
        },
      ],
      payments: [{ id: generateUuidV7(), method: "cash" as const, amountCents: 500 }],
    };

    const existingRecord = {
      id: saleId,
      receiptNo: "REG-01-MATCH",
      kind: "sale",
      registerCode: "REG-01",
      cashierUserId: CASHIER_1,
      totalCents: 500,
      fiscalSeq: 12,
      fiscalSignature: "abcdef1234567890abcdef",
    };

    // Different cashier replaying the UUID gets 403
    selectQueue.push([existingRecord]);
    const crossCashier = await app.inject({
      method: "POST",
      url: "/api/pos/sales",
      headers: { "x-test-role": "cashier", "x-test-user-id": CASHIER_2 },
      payload: basePayload,
    });
    expect(crossCashier.statusCode).toBe(403);

    // Same cashier with tampered receiptNo gets 409
    selectQueue.push([existingRecord]);
    const tamperedReceipt = await app.inject({
      method: "POST",
      url: "/api/pos/sales",
      headers: { "x-test-role": "cashier", "x-test-user-id": CASHIER_1 },
      payload: { ...basePayload, receiptNo: "REG-01-SPOOFED" },
    });
    expect(tamperedReceipt.statusCode).toBe(409);

    // Exact match returns 200 duplicate
    selectQueue.push([existingRecord]);
    const validRetry = await app.inject({
      method: "POST",
      url: "/api/pos/sales",
      headers: { "x-test-role": "cashier", "x-test-user-id": CASHIER_1 },
      payload: basePayload,
    });
    expect(validRetry.statusCode).toBe(200);
    expect(validRetry.json().duplicate).toBe(true);
  });

  it("redacts expectedCashCents and varianceCents on cashier Z-report close", async () => {
    const shiftRow = {
      id: generateUuidV7(),
      registerCode: "REG-01",
      cashierName: "Cashier One",
      cashierUserId: CASHIER_1,
      openingFloatCents: 30000,
      cashDropsCents: 0,
      blindCountedCashCents: 31000,
      expectedCashCents: 32000,
      varianceCents: -1000,
      zReportNo: "Z-100001-AAAA",
      openedAt: new Date("2026-12-01T08:00:00.000Z"),
      closedAt: new Date("2026-12-01T16:00:00.000Z"),
    };

    selectQueue.push([shiftRow], [{ totalDrops: 0 }], [{ cashNet: 2000 }]);
    updateQueue.push([shiftRow]);
    const cashierClose = await app.inject({
      method: "POST",
      url: "/api/pos/shifts/close",
      headers: { "x-test-role": "cashier", "x-test-user-id": CASHIER_1 },
      payload: { registerCode: "REG-01", blindCountedCashCents: 31000 },
    });
    expect(cashierClose.statusCode).toBe(200);
    const cashierBody = cashierClose.json() as Record<string, unknown>;
    expect(cashierBody.blindCountedCashCents).toBe(31000);
    expect("expectedCashCents" in cashierBody).toBe(false);
    expect("varianceCents" in cashierBody).toBe(false);

    selectQueue.push([shiftRow], [{ totalDrops: 0 }], [{ cashNet: 2000 }]);
    updateQueue.push([shiftRow]);
    const managerClose = await app.inject({
      method: "POST",
      url: "/api/pos/shifts/close",
      headers: { "x-test-role": "manager", "x-test-user-id": MANAGER_1 },
      payload: { registerCode: "REG-01", blindCountedCashCents: 31000 },
    });
    expect(managerClose.statusCode).toBe(200);
    expect(managerClose.json().expectedCashCents).toBe(32000);
    expect(managerClose.json().varianceCents).toBe(-1000);
  });

  it("blocks cross-cashier parked-basket DELETE and restricts visual editor revisions to owner", async () => {
    const basketId = generateUuidV7();
    selectQueue.push([
      {
        id: basketId,
        holdCode: "HOLD-42",
        status: "parked",
        cashierUserId: CASHIER_1,
      },
    ]);
    const deniedDelete = await app.inject({
      method: "DELETE",
      url: `/api/pos/parked-baskets/${basketId}`,
      headers: { "x-test-role": "cashier", "x-test-user-id": CASHIER_2 },
    });
    expect(deniedDelete.statusCode).toBe(403);

    for (const nonOwnerRole of ["manager", "accountant", "stock_clerk", "cashier"]) {
      const deniedRev = await app.inject({
        method: "GET",
        url: "/api/v1/ai-visual-editor/revisions",
        headers: { "x-test-role": nonOwnerRole },
      });
      expect(deniedRev.statusCode).toBe(403);
    }

    selectQueue.push([]);
    const ownerRev = await app.inject({
      method: "GET",
      url: "/api/v1/ai-visual-editor/revisions",
      headers: { "x-test-role": "owner", "x-test-user-id": OWNER_1 },
    });
    expect(ownerRev.statusCode).toBe(200);
  });

  it("supports AUTH_SECRET_PREVIOUS fallback for POS connectors and logs pg_trgm fallback warning", async () => {
    const oldSecret = process.env.AUTH_SECRET_PREVIOUS!;
    const rawKey = "pos_live_rotated_key_123456";
    const legacyHash = hashPosApiKeyWithSecret(rawKey, oldSecret);

    selectQueue.push([
      {
        id: generateUuidV7(),
        code: "REG-EXT-1",
        name: "External Lane 1",
        provider: "custom",
        status: "active",
        apiKeyPrefix: rawKey.slice(0, 12),
        apiKeyHash: legacyHash,
        locationId: null,
        totalEventsIngested: 0,
        lastHeartbeatAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]);
    updateQueue.push([]);

    const rotatedRes = await app.inject({
      method: "POST",
      url: "/api/integrations/pos/heartbeat",
      headers: { "x-pos-api-key": rawKey },
    });
    expect(rotatedRes.statusCode).toBe(200);
    expect(rotatedRes.json().connectorCode).toBe("REG-EXT-1");

    const applySrc = fs.readFileSync(path.join(apiRoot, "src", "db", "applyConstraints.ts"), "utf8");
    expect(applySrc).toContain("RAISE WARNING 'pg_trgm extension unavailable:");
  });

  it("enforces per-user SSE connection cap (429) on /api/events/stock-stream and cleans up on close", async () => {
    const address = await app.listen({ port: 0, host: "127.0.0.1" });
    const baseUrl = address.startsWith("http") ? address : `http://127.0.0.1:${app.server.address() && typeof app.server.address() === "object" ? (app.server.address() as { port: number }).port : 0}`;

    const openStreams: http.ClientRequest[] = [];
    const responses: http.IncomingMessage[] = [];
    const openStream = () =>
      new Promise<{ status: number; req: http.ClientRequest; res: http.IncomingMessage }>((resolve, reject) => {
        const req = http.get(
          `${baseUrl}/api/events/stock-stream`,
          { headers: { "x-test-role": "cashier", "x-test-user-id": CASHIER_1 } },
          (res) => {
            res.once("data", () => resolve({ status: res.statusCode ?? 0, req, res }));
            if (res.statusCode && res.statusCode >= 400) {
              res.resume();
              resolve({ status: res.statusCode, req, res });
            }
          }
        );
        req.on("error", reject);
      });

    try {
      for (let i = 0; i < 5; i++) {
        const conn = await openStream();
        expect(conn.status).toBe(200);
        openStreams.push(conn.req);
        responses.push(conn.res);
      }

      const sixth = await openStream();
      expect(sixth.status).toBe(429);
      sixth.req.destroy();
    } finally {
      for (const r of responses) r.destroy();
      for (const req of openStreams) req.destroy();
    }
  });
});
