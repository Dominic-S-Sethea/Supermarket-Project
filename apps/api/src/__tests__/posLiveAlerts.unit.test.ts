import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  BulkCreatePoFromAlertsSchema,
  CreatePosConnectorSchema,
  ExternalPosBatchSchema,
  ExternalPosSaleEventSchema,
  SimulatePosConnectorSaleSchema,
  UpdateLowStockAlertSchema,
  UpdatePosConnectorStatusSchema,
  UpdateReorderThresholdSchema,
  type UserRole,
} from "@supermarket/shared";
import Fastify, { type FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const { selectQueue, insertCapture, fakeTx } = vi.hoisted(() => {
  process.env.DATABASE_URL_TEST =
    process.env.DATABASE_URL_TEST ||
    "postgres://supermarket:supermarket_dev_password@localhost:5433/supermarket_os_test";
  process.env.AUTH_SECRET =
    process.env.AUTH_SECRET || "unit-test-auth-secret-minimum-thirty-two-chars";
  process.env.FISCAL_SIGNING_SECRET =
    process.env.FISCAL_SIGNING_SECRET || "unit-test-fiscal-secret-minimum-thirty-two-chars";

  const queue: unknown[][] = [];
  const capturedInserts: Record<string, unknown>[] = [];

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
      values: (vals: Record<string, unknown>) => {
        capturedInserts.push(vals);
        const returningRow = {
          id: "01950000-0000-7000-8000-000000000555",
          lastHeartbeatAt: null,
          lastSaleAt: null,
          totalEventsIngested: 0,
          failedEventsCount: 0,
          createdAt: new Date("2026-12-04T07:00:00.000Z"),
          updatedAt: new Date("2026-12-04T07:00:00.000Z"),
          ...vals,
        };
        return {
          returning: async () => [returningRow],
          then: (onFulfilled?: (value: unknown[]) => unknown) =>
            Promise.resolve([returningRow]).then(onFulfilled),
        };
      },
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
    insertCapture: capturedInserts,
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
import { liveEventRoutes } from "../routes/liveEvents.js";
import { lowStockAlertRoutes } from "../routes/lowStockAlerts.js";
import { hashPosApiKey, posConnectorRoutes } from "../routes/posConnectors.js";

const dirname = path.dirname(fileURLToPath(import.meta.url));
const apiRoot = path.resolve(dirname, "../..");

const PROD_1 = "01950000-0000-7000-8000-000000000501";
const ALERT_1 = "01950000-0000-7000-8000-000000000502";
const SUP_1 = "01950000-0000-7000-8000-000000000503";
const LOC_1 = "01950000-0000-7000-8000-000000000504";
const CONNECTOR_1 = "01950000-0000-7000-8000-000000000505";
const EVENT_1 = "01950000-0000-7000-8000-000000000506";

async function buildWave3RoutesApp(): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  app.decorate("allowedOrigins", new Set<string>(["http://localhost:5173"]));
  app.decorate("registeredRoutes", [] as { method: string; url: string }[]);
  app.decorateRequest("authUser", null);
  app.decorateRequest("sessionJti", null);
  app.decorateRequest("correlationId", "test-corr-id");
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
  await app.register(posConnectorRoutes);
  await app.register(lowStockAlertRoutes);
  await app.register(liveEventRoutes);
  await app.register(exportRoutes);
  await app.ready();
  return app;
}

describe("Wave 3: Live Cashier POS Connectors, SSE Stock Bus & Low-Stock Auto-Alerts (DB-free)", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildWave3RoutesApp();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    selectQueue.length = 0;
    insertCapture.length = 0;
  });

  it("validates Wave 3 Zod schemas across POS connectors, external webhooks, and alert actions", () => {
    expect(
      CreatePosConnectorSchema.safeParse({
        name: "Lane 1 Square POS",
        code: "LANE_01-SQ",
        provider: "square",
        locationId: LOC_1,
      }).success
    ).toBe(true);
    expect(
      CreatePosConnectorSchema.safeParse({
        name: "Invalid",
        code: "bad code!",
        provider: "square",
      }).success
    ).toBe(false);

    expect(UpdatePosConnectorStatusSchema.safeParse({ status: "paused" }).success).toBe(true);
    expect(UpdatePosConnectorStatusSchema.safeParse({ status: "deleted" }).success).toBe(false);

    // Line must specify barcode or sku, qty >= 1
    expect(
      ExternalPosSaleEventSchema.safeParse({
        externalReceiptId: "SQ-1001",
        eventType: "sale",
        registerCode: "REG-SQ-1",
        lines: [{ barcode: "8850001234567", qty: 3 }],
      }).success
    ).toBe(true);
    expect(
      ExternalPosSaleEventSchema.safeParse({
        externalReceiptId: "SQ-1002",
        lines: [{ qty: 1 }],
      }).success
    ).toBe(false);
    expect(
      ExternalPosBatchSchema.safeParse({
        events: [
          {
            externalReceiptId: "B-1",
            lines: [{ sku: "WTR-500", qty: 2 }],
          },
        ],
      }).success
    ).toBe(true);

    expect(
      SimulatePosConnectorSaleSchema.safeParse({
        productId: PROD_1,
        qty: 3,
      }).success
    ).toBe(true);
    expect(SimulatePosConnectorSaleSchema.safeParse({ qty: 3 }).success).toBe(false);

    expect(
      UpdateReorderThresholdSchema.safeParse({
        reorderPointUnits: 20,
        targetStockUnits: 60,
      }).success
    ).toBe(true);
    expect(
      UpdateReorderThresholdSchema.safeParse({ reorderPointUnits: -1 }).success
    ).toBe(false);

    expect(
      UpdateLowStockAlertSchema.safeParse({
        status: "acknowledged",
        note: "Queued for weekly beverage supplier run",
      }).success
    ).toBe(true);
    expect(
      BulkCreatePoFromAlertsSchema.safeParse({ alertIds: [ALERT_1] }).success
    ).toBe(true);
    expect(BulkCreatePoFromAlertsSchema.safeParse({ alertIds: [] }).success).toBe(false);
  });

  it("hashes POS API keys via keyed HMAC-SHA256, returns plaintext key once on create, and gates external ingestion", async () => {
    const rawKey = "pos_live_0123456789abcdef0123456789abcdef0123456789abcdef";
    const expectedHash = crypto
      .createHmac("sha256", process.env.AUTH_SECRET!)
      .update(rawKey)
      .digest("hex");
    expect(hashPosApiKey(`  ${rawKey}  `)).toBe(expectedHash);
    expect(hashPosApiKey(rawKey)).not.toBe(rawKey);
    expect(hashPosApiKey(rawKey)).toMatch(/^[0-9a-f]{64}$/);

    // Missing header -> 401
    const missingHeartbeat = await app.inject({
      method: "POST",
      url: "/api/integrations/pos/heartbeat",
    });
    expect(missingHeartbeat.statusCode).toBe(401);

    const missingSale = await app.inject({
      method: "POST",
      url: "/api/integrations/pos/sales",
      payload: { externalReceiptId: "R-1", lines: [{ sku: "WTR-500", qty: 1 }] },
    });
    expect(missingSale.statusCode).toBe(401);

    // Unknown API key -> 401
    selectQueue.push([]);
    const unknownKeyRes = await app.inject({
      method: "POST",
      url: "/api/integrations/pos/heartbeat",
      headers: { "x-pos-api-key": rawKey },
    });
    expect(unknownKeyRes.statusCode).toBe(401);

    // Paused connector -> 403
    selectQueue.push([
      {
        id: CONNECTOR_1,
        name: "Paused Lane",
        code: "LANE-PAUSED",
        provider: "square",
        status: "paused",
        apiKeyHash: expectedHash,
        apiKeyPrefix: rawKey.slice(0, 14),
        locationId: null,
        lastHeartbeatAt: null,
        lastSaleAt: null,
        totalEventsIngested: 0,
        failedEventsCount: 0,
        createdBy: "Manager",
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]);
    const pausedRes = await app.inject({
      method: "POST",
      url: "/api/integrations/pos/heartbeat",
      headers: { "x-pos-api-key": rawKey },
    });
    expect(pausedRes.statusCode).toBe(403);

    // Active connector -> 200 heartbeat
    selectQueue.push([
      {
        id: CONNECTOR_1,
        name: "Active Lane",
        code: "LANE-ACTIVE",
        provider: "square",
        status: "active",
        apiKeyHash: expectedHash,
        apiKeyPrefix: rawKey.slice(0, 14),
        locationId: null,
        lastHeartbeatAt: null,
        lastSaleAt: null,
        totalEventsIngested: 0,
        failedEventsCount: 0,
        createdBy: "Manager",
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]);
    const activeHeartbeat = await app.inject({
      method: "POST",
      url: "/api/integrations/pos/heartbeat",
      headers: { "x-pos-api-key": rawKey },
    });
    expect(activeHeartbeat.statusCode).toBe(200);
    expect(activeHeartbeat.json()).toMatchObject({
      ok: true,
      connectorCode: "LANE-ACTIVE",
    });

    // Manager creates connector -> returns plaintext pos_live_... once while storing ONLY HMAC hash
    const createdRes = await app.inject({
      method: "POST",
      url: "/api/pos-connectors",
      headers: { "x-test-role": "manager" },
      payload: {
        name: "Checkout Lane 9",
        code: "LANE_09",
        provider: "loyverse",
      },
    });
    expect(createdRes.statusCode).toBe(201);
    const createdBody = createdRes.json() as {
      apiKey: string;
      connector: Record<string, unknown>;
    };
    expect(createdBody.apiKey).toMatch(/^pos_live_[0-9a-f]{48}$/);
    expect(createdBody.connector.apiKeyPrefix).toBe(createdBody.apiKey.slice(0, 14));
    expect(createdBody.connector).not.toHaveProperty("apiKeyHash");

    const connectorInsert = insertCapture.find((vals) => typeof vals.apiKeyHash === "string");
    expect(connectorInsert).toBeDefined();
    expect(connectorInsert!.apiKeyHash).toBe(hashPosApiKey(createdBody.apiKey));
    expect(connectorInsert!.apiKeyHash).not.toBe(createdBody.apiKey);
  });

  it("enforces RBAC on POS connectors, low-stock alerts, bulk PO creation, SSE auth, and CSV exports", async () => {
    const blockedWrites: {
      method: "POST" | "PATCH";
      url: string;
      role: UserRole;
      body: Record<string, unknown>;
    }[] =
      [
        {
          method: "POST",
          url: "/api/pos-connectors",
          role: "cashier",
          body: { name: "X", code: "X_1", provider: "square" },
        },
        {
          method: "POST",
          url: "/api/pos-connectors",
          role: "stock_clerk",
          body: { name: "X", code: "X_1", provider: "square" },
        },
        {
          method: "POST",
          url: "/api/pos-connectors",
          role: "accountant",
          body: { name: "X", code: "X_1", provider: "square" },
        },
        {
          method: "POST",
          url: `/api/pos-connectors/${CONNECTOR_1}/rotate-key`,
          role: "accountant",
          body: {},
        },
        {
          method: "PATCH",
          url: `/api/pos-connectors/${CONNECTOR_1}/status`,
          role: "stock_clerk",
          body: { status: "paused" },
        },
        {
          method: "POST",
          url: `/api/pos-connectors/${CONNECTOR_1}/test-sale`,
          role: "cashier",
          body: { productId: PROD_1, qty: 1 },
        },
        {
          method: "POST",
          url: `/api/pos-connectors/events/${EVENT_1}/replay`,
          role: "accountant",
          body: {},
        },
        {
          method: "PATCH",
          url: `/api/inventory/products/${PROD_1}/reorder-threshold`,
          role: "stock_clerk",
          body: { reorderPointUnits: 20 },
        },
        {
          method: "PATCH",
          url: `/api/inventory/low-stock-alerts/${ALERT_1}`,
          role: "accountant",
          body: { status: "acknowledged" },
        },
        {
          method: "POST",
          url: "/api/inventory/low-stock-alerts/create-pos",
          role: "stock_clerk",
          body: { alertIds: [ALERT_1] },
        },
        {
          method: "POST",
          url: "/api/inventory/low-stock-alerts/create-pos",
          role: "accountant",
          body: { alertIds: [ALERT_1] },
        },
        {
          method: "POST",
          url: "/api/inventory/low-stock-alerts/scan",
          role: "stock_clerk",
          body: {},
        },
      ];

    for (const tc of blockedWrites) {
      const res = await app.inject({
        method: tc.method,
        url: tc.url,
        headers: { "x-test-role": tc.role },
        payload: tc.body,
      });
      expect(res.statusCode).toBe(403);
    }

    // Read RBAC + SSE Auth
    expect(
      (
        await app.inject({
          method: "GET",
          url: "/api/pos-connectors",
          headers: { "x-test-role": "cashier" },
        })
      ).statusCode
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: "GET",
          url: "/api/pos-connectors",
          headers: { "x-test-role": "stock_clerk" },
        })
      ).statusCode
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: "GET",
          url: "/api/pos-connectors",
          headers: { "x-test-role": "accountant" },
        })
      ).statusCode
    ).toBe(200);

    expect(
      (
        await app.inject({
          method: "GET",
          url: "/api/inventory/low-stock-alerts",
          headers: { "x-test-role": "cashier" },
        })
      ).statusCode
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: "GET",
          url: "/api/exports/low-stock-alerts.csv",
          headers: { "x-test-role": "stock_clerk" },
        })
      ).statusCode
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: "GET",
          url: "/api/events/stock-stream",
        })
      ).statusCode
    ).toBe(401);
  });

  it("redacts wholesale reorder costs from stock_clerk on GET /api/inventory/low-stock-alerts and blocks PO creation for po_created alerts", async () => {
    const sampleRow = {
      id: ALERT_1,
      productId: PROD_1,
      sku: "WTR-500",
      productName: "PureSpring Mineral Water 500ml",
      unitMode: "each",
      aisleLocation: "A2",
      targetStockUnits: 48,
      supplierId: SUP_1,
      supplierName: "PureSpring Beverage Co.",
      supplierCode: "PURESPRING",
      linkedPoId: null,
      linkedPoNumber: null,
      severity: "critical",
      status: "open",
      currentStockUnits: 4,
      reorderPointUnits: 15,
      suggestedOrderCases: 2,
      estimatedOrderCostCents: 4800,
      triggerSource: "external_pos",
      triggerRef: "EXT-001",
      acknowledgedBy: null,
      resolvedAt: null,
      createdAt: new Date("2026-12-04T07:00:00.000Z"),
      updatedAt: new Date("2026-12-04T07:00:00.000Z"),
    };

    // 1. stock_clerk gets strictly redacted null cost fields
    selectQueue.push([sampleRow], [sampleRow]);
    const clerkRes = await app.inject({
      method: "GET",
      url: "/api/inventory/low-stock-alerts",
      headers: { "x-test-role": "stock_clerk" },
    });
    expect(clerkRes.statusCode).toBe(200);
    const clerkBody = clerkRes.json() as {
      summary: { totalEstimatedReorderCents: number | null };
      alerts: { estimatedOrderCostCents: number | null }[];
      groupedBySupplier: { totalEstimatedCostCents: number | null }[];
    };
    expect(clerkBody.summary.totalEstimatedReorderCents).toBeNull();
    expect(clerkBody.alerts[0].estimatedOrderCostCents).toBeNull();
    expect(clerkBody.groupedBySupplier[0].totalEstimatedCostCents).toBeNull();

    // 2. manager gets full integer cost estimates
    selectQueue.push([sampleRow], [sampleRow]);
    const managerRes = await app.inject({
      method: "GET",
      url: "/api/inventory/low-stock-alerts",
      headers: { "x-test-role": "manager" },
    });
    expect(managerRes.statusCode).toBe(200);
    const managerBody = managerRes.json() as {
      summary: { totalEstimatedReorderCents: number | null };
      alerts: { estimatedOrderCostCents: number | null }[];
      groupedBySupplier: { totalEstimatedCostCents: number | null }[];
    };
    expect(managerBody.summary.totalEstimatedReorderCents).toBe(4800);
    expect(managerBody.alerts[0].estimatedOrderCostCents).toBe(4800);
    expect(managerBody.groupedBySupplier[0].totalEstimatedCostCents).toBe(4800);

    // 3. Duplicate PO creation from po_created alert returns 409 Conflict
    selectQueue.push([
      {
        id: ALERT_1,
        productId: PROD_1,
        status: "po_created",
      },
    ]);
    const conflictPoRes = await app.inject({
      method: "POST",
      url: "/api/inventory/low-stock-alerts/create-pos",
      headers: { "x-test-role": "manager" },
      payload: { alertIds: [ALERT_1] },
    });
    expect(conflictPoRes.statusCode).toBe(409);
  });

  it("verifies migration 0012, logger x-pos-api-key redaction, SSE safety, OpenAPI paths, and preserved app.ts registrations", () => {
    const migrationSql = fs.readFileSync(
      path.join(apiRoot, "drizzle/0012_pos_connectors_and_low_stock_alerts.sql"),
      "utf8"
    );
    expect(migrationSql).toContain("reorder_point_units");
    expect(migrationSql).toContain("target_stock_units");
    expect(migrationSql).toContain("CREATE TABLE IF NOT EXISTS \"pos_connectors\"");
    expect(migrationSql).toContain("CREATE TABLE IF NOT EXISTS \"pos_sync_events\"");
    expect(migrationSql).toContain("uq_pos_sync_events_connector_receipt");
    expect(migrationSql).toContain("CREATE TABLE IF NOT EXISTS \"low_stock_alerts\"");
    expect(migrationSql).toContain("uq_low_stock_alerts_active_product");

    const journal = JSON.parse(
      fs.readFileSync(path.join(apiRoot, "drizzle/meta/_journal.json"), "utf8")
    ) as { entries: { idx: number; tag: string }[] };
    expect(
      journal.entries.some(
        (e) => e.idx === 12 && e.tag === "0012_pos_connectors_and_low_stock_alerts"
      )
    ).toBe(true);

    const appSource = fs.readFileSync(path.join(apiRoot, "src/app.ts"), "utf8");
    expect(appSource).toContain("req.headers['x-pos-api-key']");
    expect(appSource).toContain("req.headers['x-pos-signature']");
    expect(appSource).toContain("app.register(posConnectorRoutes)");
    expect(appSource).toContain("app.register(lowStockAlertRoutes)");
    expect(appSource).toContain("app.register(liveEventRoutes)");
    // Preserved 0006 MCP, Wave 1 AP, Wave 2, and concurrent 0011 registrations
    expect(appSource).toContain("app.register(mcpInternalRoutes)");
    expect(appSource).toContain("app.register(apRoutes)");
    expect(appSource).toContain("app.register(fiscalRoutes)");
    expect(appSource).toContain("app.register(storedValueRoutes)");
    expect(appSource).toContain("app.register(transferRoutes)");
    expect(appSource).toContain("app.register(uiPreferencesRoutes)");
    expect(appSource).toContain("app.register(feedbackRoutes)");
    expect(appSource).toContain("app.register(aiVisualEditorRoutes)");

    const liveEventsSource = fs.readFileSync(
      path.join(apiRoot, "src/routes/liveEvents.ts"),
      "utf8"
    );
    expect(liveEventsSource).toContain("registerActiveSseResponse");
    expect(liveEventsSource).toContain("keepAliveTimer.unref");
    expect(liveEventsSource).toContain(
      'const redactCosts = user.role === "cashier" || user.role === "stock_clerk"'
    );

    const exportsSource = fs.readFileSync(path.join(apiRoot, "src/routes/exports.ts"), "utf8");
    expect(exportsSource).toContain("/exports/low-stock-alerts.csv");
    expect(exportsSource).toContain("/inventory/low-stock-alerts");
    expect(exportsSource).toContain("/inventory/low-stock-alerts/create-pos");
    expect(exportsSource).toContain("/inventory/low-stock-alerts/scan");
    expect(exportsSource).toContain("/events/stock-stream");
  });
});
