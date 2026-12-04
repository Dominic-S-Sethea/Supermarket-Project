import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  IngestUxTelemetryBatchSchema,
  PurgeUxTelemetrySchema,
  UxTelemetryQuerySchema,
  type UserRole,
} from "@supermarket/shared";
import Fastify, { type FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const { selectQueue, insertCapture, fakeTx } = vi.hoisted(() => {
  process.env.DATABASE_URL_TEST =
    process.env.DATABASE_URL_TEST ||
    "postgres://supermarket:supermarket_dev_password@127.0.0.1:5433/supermarket_os_test";
  process.env.AUTH_SECRET =
    process.env.AUTH_SECRET || "unit-test-auth-secret-minimum-thirty-two-chars";
  process.env.FISCAL_SIGNING_SECRET =
    process.env.FISCAL_SIGNING_SECRET || "unit-test-fiscal-secret-minimum-thirty-two-chars";

  const queue: unknown[][] = [];
  const capturedInserts: unknown[] = [];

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
      values: (vals: unknown) => {
        capturedInserts.push(vals);
        const list = Array.isArray(vals) ? vals : [vals];
        return {
          returning: async () => list,
          then: (onFulfilled?: (value: unknown[]) => unknown) =>
            Promise.resolve(list).then(onFulfilled),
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
      where: () => ({
        returning: async () => [{ id: "deleted-row-1" }],
        then: (onFulfilled?: (value: unknown[]) => unknown) =>
          Promise.resolve([{ id: "deleted-row-1" }]).then(onFulfilled),
      }),
      returning: async () => [{ id: "deleted-row-1" }, { id: "deleted-row-2" }],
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
import { telemetryRoutes } from "../routes/telemetry.js";

const dirname = path.dirname(fileURLToPath(import.meta.url));
const apiRoot = path.resolve(dirname, "../..");

async function buildWave4TelemetryApp(): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  app.decorate("allowedOrigins", new Set<string>(["http://localhost:5173"]));
  app.decorate("registeredRoutes", [] as { method: string; url: string }[]);
  app.decorateRequest("authUser", null);
  app.decorateRequest("sessionJti", null);
  app.decorateRequest("correlationId", "test-ux-corr-id");
  app.addHook("onRequest", async (req) => {
    const roleHeader = req.headers["x-test-role"];
    if (typeof roleHeader === "string" && roleHeader.length > 0) {
      req.authUser = {
        id: "01950000-0000-7000-8000-000000000888",
        username: `test_${roleHeader}`,
        fullName: `Test ${roleHeader}`,
        role: roleHeader as UserRole,
      };
    }
  });
  await app.register(telemetryRoutes);
  await app.register(exportRoutes);
  await app.ready();
  return app;
}

describe("Wave 4: UX Telemetry Ingestion, Friction Analytics, Purge & Export Unit Tests (DB-free)", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildWave4TelemetryApp();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    selectQueue.length = 0;
    insertCapture.length = 0;
  });

  it("validates Wave 4 Zod schemas and rejects invalid bounds", () => {
    const validEvent = {
      sessionKey: "sess-1234567890",
      eventType: "rage_click",
      featureKey: "pos",
      viewKey: "pos",
      targetId: "pos-checkout-btn",
      targetLabel: "Checkout",
      durationMs: 320,
      statusCode: 409,
      viewportClass: "desktop",
      metadata: { queryLength: 5 },
    };

    expect(IngestUxTelemetryBatchSchema.safeParse({ events: [validEvent] }).success).toBe(true);
    expect(IngestUxTelemetryBatchSchema.safeParse({ events: [] }).success).toBe(false);
    expect(
      IngestUxTelemetryBatchSchema.safeParse({
        events: Array.from({ length: 51 }, () => validEvent),
      }).success
    ).toBe(false);
    expect(
      IngestUxTelemetryBatchSchema.safeParse({
        events: [{ ...validEvent, featureKey: "bad feature!" }],
      }).success
    ).toBe(false);
    expect(
      IngestUxTelemetryBatchSchema.safeParse({
        events: [{ ...validEvent, durationMs: -5 }],
      }).success
    ).toBe(false);
    expect(
      IngestUxTelemetryBatchSchema.safeParse({
        events: [{ ...validEvent, statusCode: 999 }],
      }).success
    ).toBe(false);

    expect(UxTelemetryQuerySchema.safeParse({ days: 30, role: "cashier" }).success).toBe(true);
    expect(UxTelemetryQuerySchema.safeParse({ days: 0 }).success).toBe(false);
    expect(UxTelemetryQuerySchema.safeParse({ days: 91 }).success).toBe(false);

    expect(PurgeUxTelemetrySchema.safeParse({ olderThanDays: 0 }).success).toBe(true);
    expect(PurgeUxTelemetrySchema.safeParse({ olderThanDays: 365 }).success).toBe(true);
    expect(PurgeUxTelemetrySchema.safeParse({ olderThanDays: -1 }).success).toBe(false);
    expect(PurgeUxTelemetrySchema.safeParse({ olderThanDays: 366 }).success).toBe(false);
  });

  it("enforces strict 401/403 RBAC across ingest, summary, owner-only purge, and exports", async () => {
    // 1. Unauthenticated -> 401 on all telemetry endpoints
    for (const reqSpec of [
      {
        method: "POST" as const,
        url: "/api/telemetry/events",
        payload: {
          events: [
            {
              sessionKey: "sess-unauth-1234",
              eventType: "view_visit",
              featureKey: "overview",
              viewKey: "overview",
            },
          ],
        },
      },
      { method: "GET" as const, url: "/api/telemetry/summary" },
      { method: "DELETE" as const, url: "/api/telemetry/events?olderThanDays=90" },
      { method: "GET" as const, url: "/api/exports/ux-telemetry.csv" },
      { method: "GET" as const, url: "/api/exports/ux-telemetry.json" },
    ]) {
      const res = await app.inject(reqSpec);
      expect(res.statusCode).toBe(401);
    }

    // 2. All non-owner roles (manager, cashier, stock_clerk, accountant) -> 403 on summary, exports & purge
    const nonOwnerRoles: UserRole[] = ["manager", "cashier", "stock_clerk", "accountant"];
    for (const role of nonOwnerRoles) {
      expect(
        (
          await app.inject({
            method: "GET",
            url: "/api/telemetry/summary",
            headers: { "x-test-role": role },
          })
        ).statusCode
      ).toBe(403);

      expect(
        (
          await app.inject({
            method: "GET",
            url: "/api/exports/ux-telemetry.csv",
            headers: { "x-test-role": role },
          })
        ).statusCode
      ).toBe(403);

      expect(
        (
          await app.inject({
            method: "GET",
            url: "/api/exports/ux-telemetry.json",
            headers: { "x-test-role": role },
          })
        ).statusCode
      ).toBe(403);

      expect(
        (
          await app.inject({
            method: "DELETE",
            url: "/api/telemetry/events?olderThanDays=90",
            headers: { "x-test-role": role },
          })
        ).statusCode
      ).toBe(403);
    }

    // 3. Non-owner roles can still emit write-only UX events (202, returns count only), while only owner reads summary (200)
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/telemetry/events",
          headers: { "x-test-role": "manager" },
          payload: {
            events: [
              {
                sessionKey: "sess-mgr-ingest-1",
                eventType: "view_visit",
                featureKey: "overview",
                viewKey: "overview",
              },
            ],
          },
        })
      ).statusCode
    ).toBe(202);

    expect(
      (
        await app.inject({
          method: "GET",
          url: "/api/telemetry/summary?days=14&role=all",
          headers: { "x-test-role": "owner" },
        })
      ).statusCode
    ).toBe(200);

    // 4. Owner purge succeeds (200) with audit log
    const purgeRes = await app.inject({
      method: "DELETE",
      url: "/api/telemetry/events?olderThanDays=90",
      headers: { "x-test-role": "owner" },
    });
    expect(purgeRes.statusCode).toBe(200);
    expect(purgeRes.json()).toEqual({ deletedCount: 1, olderThanDays: 90 });
    expect(insertCapture.some((v) => (v as { action?: string }).action === "ux_telemetry_purge")).toBe(
      true
    );
  });

  it("binds userId/userRole from auth session on ingest, scrubs PII/credentials, and masks sessionKey in summary", async () => {
    const ingestRes = await app.inject({
      method: "POST",
      url: "/api/telemetry/events",
      headers: { "x-test-role": "cashier" },
      payload: {
        events: [
          {
            sessionKey: "w4-unit-session-abcdef1234",
            eventType: "rage_click",
            featureKey: "pos",
            viewKey: "pos",
            targetId: "btn-Bearer secretToken123456",
            targetLabel: "Pay user@store.local +855 12 345 6789",
            metadata: {
              secretToken: "pos_live_shouldneverleak1234",
              phone: "012-345-6789",
              queryLength: 4,
            },
            // Attempted clock spoof far in future -> should clamp within +5m
            occurredAt: "2099-01-01T00:00:00.000Z",
          },
        ],
      },
    });
    expect(ingestRes.statusCode).toBe(202);
    expect(ingestRes.json()).toEqual({ accepted: 1 });

    const insertedBatch = insertCapture[0] as Array<Record<string, unknown>>;
    expect(insertedBatch).toHaveLength(1);
    const row = insertedBatch[0];
    expect(row.userId).toBe("01950000-0000-7000-8000-000000000888");
    expect(row.userRole).toBe("cashier");
    expect(String(row.targetId)).not.toContain("secretToken123456");
    expect(String(row.targetLabel)).toContain("[REDACTED_EMAIL]");
    expect(String(row.targetLabel)).toContain("[REDACTED_PHONE]");
    expect(row.metadataJson).toEqual({
      secretToken: "[REDACTED]",
      phone: "[REDACTED]",
      queryLength: 4,
    });
    expect((row.occurredAt as Date).getTime()).toBeLessThan(Date.now() + 10 * 60_000);

    // Populate the 8 concurrent summary queries to verify masked sessionKey prefix & zero raw user IDs
    selectQueue.push(
      [
        {
          totalEvents: 12,
          totalVisits: 5,
          totalInteractions: 5,
          activeSessions: 1,
          activeUsers: 1,
          medianDwellMs: 4200,
          rageClicks: 2,
          deadClicks: 0,
          uiErrors: 0,
          slowInteractions: 0,
          searchZeroResults: 0,
          flowAbandoned: 0,
        },
      ],
      [
        {
          featureKey: "pos",
          visits: 5,
          interactions: 5,
          uniqueSessions: 1,
          uniqueUsers: 1,
          medianDwellMs: 4200,
          rageClicks: 2,
          deadClicks: 0,
          uiErrors: 0,
          slowInteractions: 0,
          searchZeroResults: 0,
          flowAbandoned: 0,
        },
      ],
      [{ sourceView: "pos", openCount: 1 }],
      [
        {
          featureKey: "pos",
          eventType: "rage_click",
          targetId: "pos-pay-btn",
          targetLabel: "Charge",
          errorCode: null,
          occurrences: 2,
          affectedUsers: 1,
          lastSeenAt: new Date("2026-12-04T15:00:00.000Z"),
        },
      ],
      [],
      [{ role: "cashier", visits: 5, interactions: 5, frictionCount: 2, uniqueUsers: 1 }],
      [{ role: "cashier", featureKey: "pos", visits: 5, frictionCount: 2 }],
      [
        {
          id: "01950000-0000-7000-8000-000000000999",
          sessionKey: "w4-unit-session-full-secret-suffix",
          userRole: "cashier",
          eventType: "rage_click",
          featureKey: "pos",
          viewKey: "pos",
          subTab: null,
          targetId: "pos-pay-btn",
          targetLabel: "Charge",
          durationMs: null,
          statusCode: null,
          errorCode: null,
          viewportClass: "desktop",
          themeId: "crystal",
          occurredAt: new Date("2026-12-04T15:00:00.000Z"),
        },
      ]
    );

    const summaryRes = await app.inject({
      method: "GET",
      url: "/api/telemetry/summary?days=30&role=all",
      headers: { "x-test-role": "owner" },
    });
    expect(summaryRes.statusCode).toBe(200);
    const body = summaryRes.json() as {
      recentFrictionEvents: Array<{ sessionKey: string; userId?: unknown }>;
      features: Array<{ featureKey: string; openFeedbackCount: number }>;
    };
    expect(body.features[0].featureKey).toBe("pos");
    expect(body.features[0].openFeedbackCount).toBe(1);
    expect(body.recentFrictionEvents[0].sessionKey).toBe("w4-unit-");
    expect(body.recentFrictionEvents[0]).not.toHaveProperty("userId");

    // Export CSV & JSON for owner succeed cleanly
    for (let i = 0; i < 8; i++) selectQueue.push([]);
    const csvRes = await app.inject({
      method: "GET",
      url: "/api/exports/ux-telemetry.csv?days=30&role=all",
      headers: { "x-test-role": "owner" },
    });
    expect(csvRes.statusCode).toBe(200);
    expect(csvRes.headers["content-disposition"]).toContain("supermarket-os-ux-telemetry-");

    for (let i = 0; i < 8; i++) selectQueue.push([]);
    const jsonRes = await app.inject({
      method: "GET",
      url: "/api/exports/ux-telemetry.json?days=30&role=all",
      headers: { "x-test-role": "owner" },
    });
    expect(jsonRes.statusCode).toBe(200);
    expect(jsonRes.headers["content-disposition"]).toContain("supermarket-os-ux-telemetry-");
  });

  it("verifies migration 0013, app.ts registration, admin.ts retention purge, and exports.ts OpenAPI docs", () => {
    const migrationSql = fs.readFileSync(
      path.join(apiRoot, "drizzle/0013_ux_behavior_telemetry.sql"),
      "utf8"
    );
    expect(migrationSql).toContain('CREATE TABLE IF NOT EXISTS "ux_telemetry_events"');
    expect(migrationSql).toContain('CONSTRAINT "chk_ux_telemetry_events_valid"');
    expect(migrationSql).toContain("idx_ux_telemetry_occurred");
    expect(migrationSql).toContain("idx_ux_telemetry_feature_time");
    expect(migrationSql).toContain("idx_ux_telemetry_event_type_time");
    expect(migrationSql).toContain("idx_ux_telemetry_role_time");
    expect(migrationSql).toContain("idx_ux_telemetry_user_time");

    const journal = JSON.parse(
      fs.readFileSync(path.join(apiRoot, "drizzle/meta/_journal.json"), "utf8")
    ) as { entries: { idx: number; tag: string }[] };
    expect(
      journal.entries.some((e) => e.idx === 13 && e.tag === "0013_ux_behavior_telemetry")
    ).toBe(true);

    const appSource = fs.readFileSync(path.join(apiRoot, "src/app.ts"), "utf8");
    expect(appSource).toContain("app.register(telemetryRoutes)");
    expect(appSource).toContain("app.register(mcpInternalRoutes)");
    expect(appSource).toContain("app.register(posConnectorRoutes)");
    expect(appSource).toContain("app.register(uiPreferencesRoutes)");

    const adminSource = fs.readFileSync(path.join(apiRoot, "src/routes/admin.ts"), "utf8");
    expect(adminSource).toContain("telemetryRetentionDays");
    expect(adminSource).toContain("deletedTelemetryEvents");

    const exportsSource = fs.readFileSync(path.join(apiRoot, "src/routes/exports.ts"), "utf8");
    expect(exportsSource).toContain('"/telemetry/events"');
    expect(exportsSource).toContain('"/telemetry/summary"');
    expect(exportsSource).toContain('"/exports/ux-telemetry.csv"');
    expect(exportsSource).toContain('"/exports/ux-telemetry.json"');
  });
});
