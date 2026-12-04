import { generateUuidV7 } from "@supermarket/shared";
import { and, eq, inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import {
  auditLogs,
  db,
  pool,
  storeSettings,
  storedValueAccounts,
  userSessions,
  userUiPreferences,
} from "../db/index.js";
import { verifySessionToken } from "../plugins/auth.js";

const runTag = generateUuidV7().slice(-8);

let app: Awaited<ReturnType<typeof buildApp>>;
let ownerToken = "";
let ownerUserId = "";
let storePrimaryCurrency = "USD";

const createdSessionJtis: string[] = [];
const createdStoredValueIds: string[] = [];
const createdLayoutKeys: string[] = [];

const authHeaders = (token: string) => ({ authorization: `Bearer ${token}` });

beforeAll(async () => {
  app = await buildApp(false);
  await app.ready();

  const ownerRes = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { username: "owner", pin: "1111", includeToken: true },
  });
  expect(ownerRes.statusCode).toBe(200);
  const body = ownerRes.json() as { token: string; user: { id: string } };
  ownerToken = body.token;
  ownerUserId = body.user.id;
  const jti = verifySessionToken(ownerToken)?.jti;
  if (jti) createdSessionJtis.push(jti);

  const [settings] = await db.select().from(storeSettings).limit(1);
  storePrimaryCurrency = settings?.primaryCurrency ?? "USD";
});

afterAll(async () => {
  try {
    if (createdStoredValueIds.length > 0) {
      await db.delete(auditLogs).where(inArray(auditLogs.entityId, createdStoredValueIds));
      await db
        .delete(storedValueAccounts)
        .where(inArray(storedValueAccounts.id, createdStoredValueIds));
    }
    if (createdLayoutKeys.length > 0) {
      await db
        .delete(userUiPreferences)
        .where(
          and(
            eq(userUiPreferences.userId, ownerUserId),
            inArray(userUiPreferences.prefKey, createdLayoutKeys)
          )
        );
    }
    if (createdSessionJtis.length > 0) {
      await db.delete(userSessions).where(inArray(userSessions.jti, createdSessionJtis));
    }
  } finally {
    await app.close();
    await pool.end();
  }
});

describe("Step 5 P2 Remediation Black-Box Tests (P2-2, P2-6, P2-8, P2-17)", () => {
  it("P2-2: enforces all 5 migration-0011 CHECK constraints in supermarket_os_test", async () => {
    const expected = [
      "chk_ui_visual_overrides_rev_pos",
      "chk_ui_visual_proposals_valid",
      "chk_ui_visual_revisions_rev_pos",
      "chk_user_feedback_valid",
      "chk_user_ui_preferences_key_valid",
    ];
    const res = await db.execute(sql`
      SELECT conname
      FROM pg_constraint
      WHERE conname IN (
        'chk_user_ui_preferences_key_valid',
        'chk_user_feedback_valid',
        'chk_ui_visual_overrides_rev_pos',
        'chk_ui_visual_proposals_valid',
        'chk_ui_visual_revisions_rev_pos'
      )
      ORDER BY conname
    `);
    const found = res.rows.map((r) => String((r as { conname: string }).conname)).sort();
    expect(found).toEqual(expected);
  });

  it("P2-6: classifies past-expiry active stored-value accounts as expired in summary and blocks reactivation (409)", async () => {
    const beforeRes = await app.inject({
      method: "GET",
      url: "/api/stored-value/accounts",
      headers: authHeaders(ownerToken),
    });
    expect(beforeRes.statusCode).toBe(200);
    const beforeSummary = (
      beforeRes.json() as {
        summary: {
          activeAccounts: number;
          expiredAccounts: number;
          outstandingLiabilityCents: number;
          breakageCents: number;
        };
      }
    ).summary;

    const expiredCodeHash = `p26-exp-${runTag}-${generateUuidV7().slice(-6)}`;
    const [acct] = await db
      .insert(storedValueAccounts)
      .values({
        codeHash: expiredCodeHash,
        codeLast4: "EXP1",
        accountType: "gift_card",
        status: "active",
        currencyCode: storePrimaryCurrency,
        initialBalanceCents: 1500,
        currentBalanceCents: 1500,
        issuedBy: "Owner",
        issuedByUserId: ownerUserId,
        expiresAt: new Date(Date.now() - 86400_000),
        note: `P2-6 expired summary test ${runTag}`,
      })
      .returning();
    createdStoredValueIds.push(acct.id);

    const afterRes = await app.inject({
      method: "GET",
      url: "/api/stored-value/accounts",
      headers: authHeaders(ownerToken),
    });
    expect(afterRes.statusCode).toBe(200);
    const afterSummary = (
      afterRes.json() as {
        summary: {
          activeAccounts: number;
          expiredAccounts: number;
          outstandingLiabilityCents: number;
          breakageCents: number;
        };
      }
    ).summary;

    expect(afterSummary.expiredAccounts).toBe(beforeSummary.expiredAccounts + 1);
    expect(afterSummary.breakageCents).toBe(beforeSummary.breakageCents + 1500);
    expect(afterSummary.activeAccounts).toBe(beforeSummary.activeAccounts);
    expect(afterSummary.outstandingLiabilityCents).toBe(beforeSummary.outstandingLiabilityCents);

    // Attempting to reactivate a past-expiration account must return 409
    const reactivateRes = await app.inject({
      method: "PATCH",
      url: `/api/stored-value/accounts/${acct.id}/status`,
      headers: authHeaders(ownerToken),
      payload: { status: "active", note: "Attempt reactivation past expiry" },
    });
    expect(reactivateRes.statusCode).toBe(409);
  });

  it("P2-8: rejects combined elements + preferences payload > 64 KiB on PUT /api/ui-layout/:key (400)", async () => {
    const layoutKey = `p28_layout_${runTag}`;
    createdLayoutKeys.push(layoutKey);

    const elementsBlock = [
      {
        id: "el-1",
        type: "panel",
        label: "Big Element",
        x: 0,
        y: 0,
        width: 100,
        height: 100,
        zIndex: 1,
        locked: false,
        style: { blob: "x".repeat(40_000) },
      },
    ];
    const prefsBlock = { bigPref: "y".repeat(30_000) };

    const oversizedRes = await app.inject({
      method: "PUT",
      url: `/api/ui-layout/${layoutKey}`,
      headers: authHeaders(ownerToken),
      payload: {
        elements: elementsBlock,
        preferences: prefsBlock,
      },
    });
    expect(oversizedRes.statusCode).toBe(400);

    const validRes = await app.inject({
      method: "PUT",
      url: `/api/ui-layout/${layoutKey}`,
      headers: authHeaders(ownerToken),
      payload: {
        elements: [{ id: "el-ok", type: "panel", label: "Ok", x: 0, y: 0, width: 10, height: 10, zIndex: 1, locked: false }],
        preferences: { compact: true },
      },
    });
    expect(validRes.statusCode).toBe(200);

    const delRes = await app.inject({
      method: "DELETE",
      url: `/api/ui-layout/${layoutKey}`,
      headers: authHeaders(ownerToken),
    });
    expect(delRes.statusCode).toBe(200);
  });

  it("P2-17: exposes split supermarket_sse_active_streams stream labels on /api/metrics", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/metrics",
      headers: authHeaders(ownerToken),
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('supermarket_sse_active_streams{stream="ai_copilot"}');
    expect(res.body).toContain('supermarket_sse_active_streams{stream="stock_events"}');
  });
});
