import { and, desc, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import {
  auditLogs,
  db,
  pool,
  uiVisualOverrides,
  uiVisualProposals,
  uiVisualRevisions,
  userFeedback,
  userSessions,
  userUiPreferences,
} from "../db/index.js";
import { verifySessionToken } from "../plugins/auth.js";
import { resetRateLimits } from "../plugins/security.js";
import {
  getRegisteredComponent,
  isProtectedPosTarget,
  listRegisteredComponents,
  PROTECTED_PROPERTIES,
} from "../services/aiVisualEditor/componentRegistry.js";
import {
  compactOverridesForStorage,
  generateVisualEditProposal,
  normalizeComponentProps,
  sanitizeAnnotations,
  validatePatchOperations,
} from "../services/aiVisualEditor/proposalEngine.js";

let app: Awaited<ReturnType<typeof buildApp>>;
let ownerToken = "";
let managerToken = "";
let accountantToken = "";
let cashierToken = "";
let clerkToken = "";
let ownerUserId = "";
let managerUserId = "";
let cashierUserId = "";
let clerkUserId = "";

const createdSessionJtis: string[] = [];
const createdFeedbackIds: string[] = [];
const createdProposalIds: string[] = [];
const createdAuditIds: string[] = [];
const touchedPrefUsers: string[] = [];
const touchedVisualComponents = new Set<string>();

function authHeaders(token: string) {
  return { authorization: `Bearer ${token}` };
}

beforeAll(async () => {
  resetRateLimits();
  app = await buildApp(false);
  await app.ready();

  const logins = await Promise.all([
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

  for (const res of logins) {
    expect(res.statusCode).toBe(200);
  }

  const parsedLogins = logins.map(
    (r) => r.json() as { token: string; user: { id: string } }
  );
  ownerToken = parsedLogins[0]!.token;
  managerToken = parsedLogins[1]!.token;
  accountantToken = parsedLogins[2]!.token;
  cashierToken = parsedLogins[3]!.token;
  clerkToken = parsedLogins[4]!.token;

  ownerUserId = parsedLogins[0]!.user.id;
  managerUserId = parsedLogins[1]!.user.id;
  cashierUserId = parsedLogins[3]!.user.id;
  clerkUserId = parsedLogins[4]!.user.id;
  touchedPrefUsers.push(ownerUserId, managerUserId, cashierUserId, clerkUserId, parsedLogins[2]!.user.id);

  for (const tok of [ownerToken, managerToken, accountantToken, cashierToken, clerkToken]) {
    const jti = verifySessionToken(tok)?.jti;
    if (jti) createdSessionJtis.push(jti);
  }
});

afterAll(async () => {
  if (createdFeedbackIds.length > 0) {
    await db.delete(userFeedback).where(inArray(userFeedback.id, createdFeedbackIds));
  }
  if (touchedVisualComponents.size > 0) {
    const compList = Array.from(touchedVisualComponents);
    await db
      .delete(uiVisualOverrides)
      .where(inArray(uiVisualOverrides.componentId, compList));
    await db
      .delete(uiVisualRevisions)
      .where(inArray(uiVisualRevisions.componentId, compList));
  }
  if (createdProposalIds.length > 0) {
    await db
      .delete(uiVisualProposals)
      .where(inArray(uiVisualProposals.id, createdProposalIds));
  }
  if (touchedPrefUsers.length > 0) {
    await db
      .delete(userUiPreferences)
      .where(
        and(
          inArray(userUiPreferences.userId, touchedPrefUsers),
          inArray(userUiPreferences.prefKey, [
            "__user_settings__",
            "test_layout_page",
            "test_prefs_page",
          ])
        )
      );
  }
  if (createdAuditIds.length > 0) {
    await db.delete(auditLogs).where(inArray(auditLogs.id, createdAuditIds));
  }
  if (createdSessionJtis.length > 0) {
    await db.delete(userSessions).where(inArray(userSessions.jti, createdSessionJtis));
  }
  await app.close();
  await pool.end();
});

describe("AI Visual Editor registry & strict CSS property sanitizer", () => {
  it("registers the 10 SupermarketOS UI targets and blocks POS checkout lane safety targets", () => {
    const components = listRegisteredComponents();
    const ids = components.map((c) => c.componentId);
    expect(ids).toEqual([
      "shell.sidebar",
      "shell.topbar",
      "shell.main",
      "overview.kpi-strip",
      "overview.briefing",
      "catalog.table",
      "operations.panel",
      "loyalty.panel",
      "forecasting.panel",
      "copilot.drawer",
    ]);

    for (const blocked of [
      "pos.checkout",
      "pos.terminal",
      "pos.age_verification",
      "checkout.payment",
      "payment.modal",
    ]) {
      expect(isProtectedPosTarget(blocked)).toBe(true);
      expect(getRegisteredComponent(blocked)).toBeNull();
      const res = validatePatchOperations(blocked, {}, [
        { op: "set", property: "padding", value: 12 },
      ]);
      expect(res.valid).toBe(false);
    }
  });

  it("blocks all PROTECTED_PROPERTIES, prototype pollution, and CSS/XSS injection sequences", () => {
    for (const protectedProp of PROTECTED_PROPERTIES) {
      const res = validatePatchOperations("overview.kpi-strip", {}, [
        { op: "set", property: protectedProp, value: "injected" },
      ]);
      expect(res.valid).toBe(false);
      expect(res.errors[0]).toMatch(/protected|not editable/i);
    }

    const protoOp = JSON.parse(
      '[{"op":"set","property":"padding","value":12,"__proto__":{"polluted":true}}]'
    );
    const protoRes = validatePatchOperations("overview.kpi-strip", {}, protoOp);
    expect(protoRes.valid).toBe(false);

    for (const badVal of [
      "url(https://evil.example/x)",
      "expression(alert(1))",
      "@import 'evil.css'",
      "javascript:alert(1)",
      "<script>alert(1)</script>",
      "#112233; color:red",
      "#112233 { }",
    ]) {
      const res = validatePatchOperations("overview.kpi-strip", {}, [
        { op: "set", property: "accentColor", value: badVal },
      ]);
      expect(res.valid).toBe(false);
    }

    // Typed range, enum, boolean, and color validation
    expect(
      validatePatchOperations("overview.kpi-strip", {}, [
        { op: "set", property: "padding", value: 999 },
      ]).valid
    ).toBe(false);
    expect(
      validatePatchOperations("overview.kpi-strip", {}, [
        { op: "set", property: "padding", value: true },
      ]).valid
    ).toBe(false);
    expect(
      validatePatchOperations("overview.kpi-strip", {}, [
        { op: "set", property: "density", value: "ultra-wide" },
      ]).valid
    ).toBe(false);
    expect(
      validatePatchOperations("overview.kpi-strip", {}, [
        { op: "set", property: "showIcons", value: "yes" },
      ]).valid
    ).toBe(false);
    expect(
      validatePatchOperations("overview.kpi-strip", {}, [
        { op: "set", property: "accentColor", value: "#fff" },
      ]).valid
    ).toBe(false);

    // Valid operations pass and normalize/compact cleanly
    const validRes = validatePatchOperations("overview.kpi-strip", {}, [
      { op: "set", property: "density", value: "compact" },
      { op: "set", property: "padding", value: 10 },
      { op: "set", property: "accentColor", value: "#4F46E5" },
      { op: "set", property: "showIcons", value: false },
    ]);
    expect(validRes.valid).toBe(true);
    expect(validRes.afterProps.accentColor).toBe("#4f46e5");
    expect(validRes.afterProps.showIcons).toBe(false);

    const def = getRegisteredComponent("overview.kpi-strip")!;
    const compacted = compactOverridesForStorage(def, validRes.afterProps);
    expect(compacted).toEqual({
      density: "compact",
      padding: 10,
      accentColor: "#4f46e5",
      showIcons: false,
    });
    expect(
      normalizeComponentProps(def, { padding: 10, customCss: "body{display:none}" })
    ).not.toHaveProperty("customCss");

    const cleanAnns = sanitizeAnnotations([
      { id: "a1", type: "pin", x: 2, y: -1, text: "Nice card" },
      { id: "a2", type: "pin", x: 0.5, y: 0.5, text: "<script>alert(1)</script>" },
    ]);
    expect(cleanAnns[0]?.x).toBe(1);
    expect(cleanAnns[0]?.y).toBe(0);
    expect(cleanAnns[1]?.text).toBeUndefined();
  });

  it("uses deterministic keyword-to-patch proposal fallback when GEMINI_API_KEY is unset", async () => {
    expect(process.env.GEMINI_API_KEY ?? "").toBe("");
    const proposal = await generateVisualEditProposal({
      componentId: "overview.kpi-strip",
      beforeProps: {},
      prompt: "Make more compact with 18px rounded corners and indigo accent",
    });
    expect(proposal.sourceProvider).toBe("local");
    expect(proposal.editType).toBe("config");
    expect(proposal.afterProps.density).toBe("compact");
    expect(proposal.afterProps.borderRadius).toBe(18);
    expect(proposal.afterProps.accentColor).toBe("#4f46e5");

    const sourceReq = await generateVisualEditProposal({
      componentId: "catalog.table",
      beforeProps: {},
      prompt: "Add a new database column and API route for supplier EDI",
    });
    expect(sourceReq.editType).toBe("source_required");
    expect(sourceReq.operations).toEqual([]);
  });
});

describe("/api/ui-layout/:key user UI preferences API", () => {
  it("enforces auth, key regex validation, bounds, and per-user persistence across all 5 roles", async () => {
    const unauth = await app.inject({ method: "GET", url: "/api/ui-layout/__user_settings__" });
    expect(unauth.statusCode).toBe(401);

    const badKey = await app.inject({
      method: "GET",
      url: "/api/ui-layout/invalid.key!",
      headers: authHeaders(cashierToken),
    });
    expect(badKey.statusCode).toBe(400);

    const tooMany = Array.from({ length: 501 }, (_, i) => ({ id: `el-${i}` }));
    const overLimit = await app.inject({
      method: "PUT",
      url: "/api/ui-layout/test_layout_page",
      headers: authHeaders(cashierToken),
      payload: { elements: tooMany, is_locked: false },
    });
    expect(overLimit.statusCode).toBe(400);

    const hugePayload = {
      preferences: { blob: "x".repeat(66_000) },
    };
    const tooLarge = await app.inject({
      method: "POST",
      url: "/api/ui-layout/test_prefs_page",
      headers: authHeaders(cashierToken),
      payload: hugePayload,
    });
    expect(tooLarge.statusCode).toBe(400);

    // PUT via { elements, is_locked } by cashier
    const putRes = await app.inject({
      method: "PUT",
      url: "/api/ui-layout/__user_settings__",
      headers: authHeaders(cashierToken),
      payload: {
        is_locked: true,
        elements: [
          {
            id: "workspace-preferences-v1",
            type: "settings",
            label: "Workspace Preferences",
            x: 0,
            y: 0,
            width: 0,
            height: 0,
            zIndex: 0,
            locked: false,
            style: { themeState: { theme: "crystal" }, preferences: { fontScale: "compact" } },
          },
        ],
      },
    });
    expect(putRes.statusCode).toBe(200);
    expect(putRes.json().layout.page).toBe("__user_settings__");
    expect(putRes.json().layout.is_locked).toBe(true);
    expect(putRes.json().layout.elements).toHaveLength(1);

    // Isolated per-user: clerk does not see cashier's settings
    const clerkGet = await app.inject({
      method: "GET",
      url: "/api/ui-layout/__user_settings__",
      headers: authHeaders(clerkToken),
    });
    expect(clerkGet.statusCode).toBe(200);
    expect(clerkGet.json().layout).toBeNull();

    // POST via { preferences } by accountant
    const postPrefs = await app.inject({
      method: "POST",
      url: "/api/ui-layout/test_prefs_page",
      headers: authHeaders(accountantToken),
      payload: { preferences: { fontPreset: "inter-mono", highContrast: true } },
    });
    expect(postPrefs.statusCode).toBe(200);
    expect(postPrefs.json().layout.preferences).toEqual({
      fontPreset: "inter-mono",
      highContrast: true,
    });

    // DELETE resets user's key cleanly
    const delRes = await app.inject({
      method: "DELETE",
      url: "/api/ui-layout/__user_settings__",
      headers: authHeaders(cashierToken),
    });
    expect(delRes.statusCode).toBe(200);
    expect(delRes.json().deleted).toBe(true);

    const afterDel = await app.inject({
      method: "GET",
      url: "/api/ui-layout/__user_settings__",
      headers: authHeaders(cashierToken),
    });
    expect(afterDel.statusCode).toBe(200);
    expect(afterDel.json().layout).toBeNull();
  });
});

describe("/api/v1/feedback collection, triage RBAC & audit logging", () => {
  it("enforces role visibility, triage 403s, delete rules, and audit logs", async () => {
    const unauth = await app.inject({ method: "GET", url: "/api/v1/feedback" });
    expect(unauth.statusCode).toBe(401);

    // Cashier submits feedback with secret key in client_meta (must be redacted)
    const cashierPost = await app.inject({
      method: "POST",
      url: "/api/v1/feedback",
      headers: authHeaders(cashierToken),
      payload: {
        prompt: "POS barcode scanner confirmation sound is slightly quiet on lane 2",
        category: "ui_polish",
        priority: "high",
        source_view: "pos",
        department_scope: "Front End",
        viewport: "1024x768",
        client_meta: { apiKey: "secret-key-should-redact", lane: "REG-02" },
      },
    });
    expect(cashierPost.statusCode).toBe(201);
    const cashierItem = cashierPost.json().opinion;
    createdFeedbackIds.push(cashierItem.id);
    expect(cashierItem.status).toBe("open");
    expect(cashierItem.client_meta.apiKey).toBe("[REDACTED]");
    expect(cashierItem.client_meta.lane).toBe("REG-02");

    // Clerk submits feedback
    const clerkPost = await app.inject({
      method: "POST",
      url: "/api/v1/feedback",
      headers: authHeaders(clerkToken),
      payload: {
        full_prompt: "Receiving GRN table could show bonus cases badge clearly",
        category: "feature_idea",
        priority: "normal",
        source_route: "/operations",
      },
    });
    expect(clerkPost.statusCode).toBe(201);
    const clerkItem = clerkPost.json().opinion;
    createdFeedbackIds.push(clerkItem.id);

    // Verify audit_logs entry for feedback_created
    const [createdAudit] = await db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.action, "feedback_created"), eq(auditLogs.entityId, cashierItem.id)))
      .limit(1);
    expect(createdAudit).toBeDefined();
    if (createdAudit) createdAuditIds.push(createdAudit.id);

    // Cashier sees only own submissions; manager sees both
    const [cashierList, accountantList, managerList] = await Promise.all([
      app.inject({ method: "GET", url: "/api/v1/feedback", headers: authHeaders(cashierToken) }),
      app.inject({ method: "GET", url: "/api/v1/feedback", headers: authHeaders(accountantToken) }),
      app.inject({
        method: "GET",
        url: "/api/v1/feedback?q=barcode&status=open",
        headers: authHeaders(managerToken),
      }),
    ]);
    expect(cashierList.statusCode).toBe(200);
    expect(cashierList.json().opinions.some((o: { id: string }) => o.id === clerkItem.id)).toBe(
      false
    );
    expect(cashierList.json().items.some((o: { id: string }) => o.id === cashierItem.id)).toBe(
      true
    );
    expect(accountantList.json().items).toHaveLength(0);
    expect(managerList.statusCode).toBe(200);
    expect(managerList.json().summary.total).toBeGreaterThanOrEqual(1);
    expect(managerList.json().items.some((o: { id: string }) => o.id === cashierItem.id)).toBe(
      true
    );

    // Non-owner/manager roles get strict 403 on PATCH triage
    for (const tok of [cashierToken, clerkToken, accountantToken]) {
      const forbiddenPatch = await app.inject({
        method: "PATCH",
        url: `/api/v1/feedback/${cashierItem.id}`,
        headers: authHeaders(tok),
        payload: { status: "triaged", triage_note: "unauthorized" },
      });
      expect(forbiddenPatch.statusCode).toBe(403);
    }

    // Cashier cannot delete clerk's feedback
    const crossDelete = await app.inject({
      method: "DELETE",
      url: `/api/v1/feedback/${clerkItem.id}`,
      headers: authHeaders(cashierToken),
    });
    expect(crossDelete.statusCode).toBe(403);

    // Manager triages cashier's feedback -> writes audit_logs
    const managerPatch = await app.inject({
      method: "PATCH",
      url: `/api/v1/feedback/${cashierItem.id}`,
      headers: authHeaders(managerToken),
      payload: { status: "triaged", priority: "urgent", triage_note: "Queued for audio gain bump" },
    });
    expect(managerPatch.statusCode).toBe(200);
    expect(managerPatch.json().opinion.status).toBe("triaged");
    expect(managerPatch.json().opinion.triaged_by_user_id).toBe(managerUserId);

    const [patchAudit] = await db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.action, "feedback_updated"), eq(auditLogs.entityId, cashierItem.id)))
      .orderBy(desc(auditLogs.createdAt))
      .limit(1);
    expect(patchAudit).toBeDefined();
    if (patchAudit) createdAuditIds.push(patchAudit.id);

    // Author CANNOT delete their own item once triaged (no longer 'open')
    const triagedAuthorDel = await app.inject({
      method: "DELETE",
      url: `/api/v1/feedback/${cashierItem.id}`,
      headers: authHeaders(cashierToken),
    });
    expect(triagedAuthorDel.statusCode).toBe(403);

    // Clerk CAN delete their own still-open item
    const openAuthorDel = await app.inject({
      method: "DELETE",
      url: `/api/v1/feedback/${clerkItem.id}`,
      headers: authHeaders(clerkToken),
    });
    expect(openAuthorDel.statusCode).toBe(200);
    expect(openAuthorDel.json().deleted).toBe(true);

    // Owner CAN delete triaged item
    const ownerDel = await app.inject({
      method: "DELETE",
      url: `/api/v1/feedback/${cashierItem.id}`,
      headers: authHeaders(ownerToken),
    });
    expect(ownerDel.statusCode).toBe(200);

    const delAudits = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.action, "feedback_deleted"),
          inArray(auditLogs.entityId, [cashierItem.id, clerkItem.id])
        )
      );
    expect(delAudits.length).toBeGreaterThanOrEqual(2);
    for (const a of delAudits) createdAuditIds.push(a.id);
  });
});

describe("/api/v1/ai-visual-editor/* strict RBAC, store-wide overrides & revision lifecycle", () => {
  it("enforces owner-only mutations (403 for manager/accountant/clerk/cashier) and full override lifecycle", async () => {
    const componentId = "overview.kpi-strip";
    touchedVisualComponents.add(componentId);

    // Status, components & active overrides work for all 5 roles; revision history is owner-only
    for (const tok of [ownerToken, managerToken, accountantToken, clerkToken, cashierToken]) {
      const [st, comps, ovs, revs] = await Promise.all([
        app.inject({ method: "GET", url: "/api/v1/ai-visual-editor/status", headers: authHeaders(tok) }),
        app.inject({ method: "GET", url: "/api/v1/ai-visual-editor/components", headers: authHeaders(tok) }),
        app.inject({ method: "GET", url: "/api/v1/ai-visual-editor/overrides", headers: authHeaders(tok) }),
        app.inject({ method: "GET", url: "/api/v1/ai-visual-editor/revisions", headers: authHeaders(tok) }),
      ]);
      expect(st.statusCode).toBe(200);
      expect(st.json().componentCount).toBe(10);
      expect(comps.statusCode).toBe(200);
      expect(ovs.statusCode).toBe(200);
      expect(revs.statusCode).toBe(tok === ownerToken ? 200 : 403);
    }

    // Protected POS target rejected even for owner
    const posAttempt = await app.inject({
      method: "POST",
      url: "/api/v1/ai-visual-editor/propose",
      headers: authHeaders(ownerToken),
      payload: { componentId: "pos.checkout", prompt: "Make rounded" },
    });
    expect(posAttempt.statusCode).toBe(400);

    // Owner proposes visual change
    const proposeRes = await app.inject({
      method: "POST",
      url: "/api/v1/ai-visual-editor/propose",
      headers: authHeaders(ownerToken),
      payload: {
        componentId,
        route: "/overview",
        scope: "component",
        prompt: "Make compact with 20px rounded corners",
      },
    });
    expect(proposeRes.statusCode).toBe(201);
    const prop1 = proposeRes.json().proposal;
    createdProposalIds.push(prop1.proposal_id);
    expect(prop1.source_provider).toBe("local");
    expect(prop1.after_props.density).toBe("compact");
    expect(prop1.after_props.borderRadius).toBe(20);

    // Non-owner roles (including manager!) receive strict 403 on EVERY owner-only route
    for (const tok of [managerToken, accountantToken, clerkToken, cashierToken]) {
      const calls = await Promise.all([
        app.inject({
          method: "POST",
          url: "/api/v1/ai-visual-editor/propose",
          headers: authHeaders(tok),
          payload: { componentId, prompt: "compact" },
        }),
        app.inject({
          method: "GET",
          url: `/api/v1/ai-visual-editor/proposals/${prop1.proposal_id}`,
          headers: authHeaders(tok),
        }),
        app.inject({
          method: "POST",
          url: `/api/v1/ai-visual-editor/proposals/${prop1.proposal_id}/refine`,
          headers: authHeaders(tok),
          payload: { prompt: "indigo accent" },
        }),
        app.inject({
          method: "POST",
          url: `/api/v1/ai-visual-editor/proposals/${prop1.proposal_id}/apply`,
          headers: authHeaders(tok),
          payload: {},
        }),
        app.inject({
          method: "POST",
          url: `/api/v1/ai-visual-editor/proposals/${prop1.proposal_id}/discard`,
          headers: authHeaders(tok),
          payload: {},
        }),
        app.inject({
          method: "POST",
          url: `/api/v1/ai-visual-editor/revisions/default:${componentId}/rollback`,
          headers: authHeaders(tok),
          payload: {},
        }),
        app.inject({
          method: "POST",
          url: `/api/v1/ai-visual-editor/components/${componentId}/reset`,
          headers: authHeaders(tok),
          payload: {},
        }),
      ]);
      for (const r of calls) {
        expect(r.statusCode).toBe(403);
      }
    }

    // Owner fetches and refines proposal
    const getProp = await app.inject({
      method: "GET",
      url: `/api/v1/ai-visual-editor/proposals/${prop1.proposal_id}`,
      headers: authHeaders(ownerToken),
    });
    expect(getProp.statusCode).toBe(200);

    const refineRes = await app.inject({
      method: "POST",
      url: `/api/v1/ai-visual-editor/proposals/${prop1.proposal_id}/refine`,
      headers: authHeaders(ownerToken),
      payload: { prompt: "Add indigo accent" },
    });
    expect(refineRes.statusCode).toBe(201);
    const prop2 = refineRes.json().proposal;
    createdProposalIds.push(prop2.proposal_id);
    expect(prop2.after_props.density).toBe("compact");
    expect(prop2.after_props.borderRadius).toBe(20);
    expect(prop2.after_props.accentColor).toBe("#4f46e5");

    // Apply refined proposal
    const applyRes = await app.inject({
      method: "POST",
      url: `/api/v1/ai-visual-editor/proposals/${prop2.proposal_id}/apply`,
      headers: authHeaders(ownerToken),
      payload: { baseRevision: prop2.base_revision },
    });
    expect(applyRes.statusCode).toBe(200);
    const rev1 = applyRes.json().revision;
    expect(rev1.revision_number).toBe(1);
    expect(applyRes.json().overrides[componentId].props.accentColor).toBe("#4f46e5");

    // Store-wide override is immediately readable by cashier & manager
    const cashierOverrides = await app.inject({
      method: "GET",
      url: "/api/v1/ai-visual-editor/overrides",
      headers: authHeaders(cashierToken),
    });
    expect(cashierOverrides.statusCode).toBe(200);
    expect(cashierOverrides.json().overrides[componentId].props.borderRadius).toBe(20);

    // Propose & apply a second edit, then test stale baseRevision conflict & discard
    const prop3Res = await app.inject({
      method: "POST",
      url: "/api/v1/ai-visual-editor/propose",
      headers: authHeaders(ownerToken),
      payload: { componentId, prompt: "Hide icons" },
    });
    expect(prop3Res.statusCode).toBe(201);
    const prop3 = prop3Res.json().proposal;
    createdProposalIds.push(prop3.proposal_id);

    const staleApply = await app.inject({
      method: "POST",
      url: `/api/v1/ai-visual-editor/proposals/${prop3.proposal_id}/apply`,
      headers: authHeaders(ownerToken),
      payload: { baseRevision: 0 },
    });
    expect(staleApply.statusCode).toBe(409);

    const discardRes = await app.inject({
      method: "POST",
      url: `/api/v1/ai-visual-editor/proposals/${prop3.proposal_id}/discard`,
      headers: authHeaders(ownerToken),
      payload: {},
    });
    expect(discardRes.statusCode).toBe(200);
    expect(discardRes.json().discarded).toBe(true);

    // Rollback to default & reset check
    const rollbackDefault = await app.inject({
      method: "POST",
      url: `/api/v1/ai-visual-editor/revisions/default:${componentId}/rollback`,
      headers: authHeaders(ownerToken),
      payload: {},
    });
    expect(rollbackDefault.statusCode).toBe(200);
    expect(rollbackDefault.json().overrides[componentId]).toBeUndefined();

    // Rollback back to rev1 via UUID
    const rollbackRev1 = await app.inject({
      method: "POST",
      url: `/api/v1/ai-visual-editor/revisions/${rev1.revision_id}/rollback`,
      headers: authHeaders(ownerToken),
      payload: {},
    });
    expect(rollbackRev1.statusCode).toBe(200);
    expect(rollbackRev1.json().overrides[componentId].props.accentColor).toBe("#4f46e5");

    // Reset component clears override
    const resetRes = await app.inject({
      method: "POST",
      url: `/api/v1/ai-visual-editor/components/${componentId}/reset`,
      headers: authHeaders(ownerToken),
      payload: {},
    });
    expect(resetRes.statusCode).toBe(200);
    expect(resetRes.json().overrides[componentId]).toBeUndefined();

    // Verify audit logs recorded visual editor mutations
    const veAudits = await db
      .select()
      .from(auditLogs)
      .where(
        inArray(auditLogs.action, [
          "visual_editor_propose",
          "visual_editor_refine",
          "visual_editor_apply",
          "visual_editor_discard",
          "visual_editor_rollback",
          "visual_editor_reset",
        ])
      );
    expect(veAudits.length).toBeGreaterThanOrEqual(6);
    for (const a of veAudits) createdAuditIds.push(a.id);
  });
});
