import { useState } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AiCopilotDrawer } from "../components/AiCopilotDrawer";
import { ThinkingBlock } from "../components/aiWorkspace/ThinkingBlock";
import { AIEditPanel } from "../components/aiVisualEditor/AIEditPanel";
import { AIEditFloatingBar, AIEditTopbarButton } from "../components/aiVisualEditor/AIEditToolbar";
import { AnnotationCanvas } from "../components/aiVisualEditor/AnnotationCanvas";
import { ComponentHighlighter } from "../components/aiVisualEditor/ComponentHighlighter";
import { FeedbackDrawer } from "../components/feedback/FeedbackDrawer";
import { GuidedNavigationOverlay } from "../components/guidedNavigation/GuidedNavigationOverlay";
import { VoiceNavigationButton } from "../components/guidedNavigation/VoiceNavigationButton";
import { ThinkingIndicator, ThinkingMotionStudio } from "../components/thinkingMotion";
import { AIVisualEditorProvider } from "../hooks/useAIVisualEditor";
import { GuidedNavigationProvider, useGuidedNavigation } from "../hooks/useGuidedNavigation";
import { UndoProvider } from "../hooks/useUndo";
import {
  DEFAULT_THINKING_MOTION_PREFERENCES,
  THINKING_CATALOG,
  resetThinkingMotionPreferences,
  resolveThinkingVariantForContext,
  snapshotSvgDataUri,
} from "../lib/thinkingMotion";
import { resolveNavigationIntent } from "../services/guidedNavigation/intentResolver";
import {
  isDestructiveOrMutatingElement,
  verifySafeClickTarget,
} from "../services/guidedNavigation/navigationController";
import {
  NAVIGATION_REGISTRY,
  SAFE_STEP_ACTIONS,
  SUPERMARKET_ROLE_TABS,
  validateNavigationRegistry,
} from "../services/guidedNavigation/navigationRegistry";
import { ThemeProvider } from "../theme/ThemeProvider";
import type { SupermarketTabId } from "../types/guidedNavigation";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  resetThinkingMotionPreferences();
});

describe("Wave 2 ux-modules: Thinking Motion V2 & AiCopilotDrawer", () => {
  it("provides 20 unique 2D/3D variants, valid SVG snapshots, and deterministic SupermarketOS context resolution", () => {
    expect(THINKING_CATALOG).toHaveLength(20);
    const ids = new Set(THINKING_CATALOG.map((item) => item.id));
    expect(ids.size).toBe(20);

    for (const item of THINKING_CATALOG) {
      const uri = snapshotSvgDataUri(item.id, 0.37, "dark");
      expect(uri.startsWith("data:image/svg+xml;utf8,")).toBe(true);
    }

    expect(
      resolveThinkingVariantForContext({
        placement: "chat",
        state: "thinking",
        prompt: "Check vendor margin erosion alerts and morning risk briefing",
        preferences: DEFAULT_THINKING_MOTION_PREFERENCES,
      }).variant,
    ).toBe("circuit-brain-seal");

    expect(
      resolveThinkingVariantForContext({
        placement: "chat",
        state: "tool-running",
        toolName: "get_supplier_scorecards",
        preferences: DEFAULT_THINKING_MOTION_PREFERENCES,
      }).variant,
    ).toBe("data-vortex");

    expect(
      resolveThinkingVariantForContext({
        placement: "chat",
        state: "thinking",
        isRetry: true,
        preferences: DEFAULT_THINKING_MOTION_PREFERENCES,
      }).variant,
    ).toBe("infinity-circuit");
  });

  it("renders ThinkingMotionStudio, ThinkingIndicator, and collapsible ThinkingBlock", () => {
    render(
      <ThemeProvider>
        <ThinkingMotionStudio compact />
        <div data-testid="standalone-thinking-indicator">
          <ThinkingIndicator placement="chat" state="thinking" showLabel showPauseControl />
        </div>
        <ThinkingBlock text={"• get_supplier_scorecards: 4 vendors checked"} active={false} seconds={2} />
      </ThemeProvider>,
    );

    expect(screen.getByTestId("thinking-motion-studio")).toBeInTheDocument();
    expect(
      within(screen.getByTestId("standalone-thinking-indicator")).getByText("Working on your request"),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "3D" }));
    expect(screen.queryByTestId("thinking-motion-option-neural-nexus")).not.toBeInTheDocument();
    expect(screen.getByTestId("thinking-motion-option-quantum-core")).toBeInTheDocument();

    const thinkingToggle = screen.getByRole("button", { name: /Thought for 2s/i });
    expect(thinkingToggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(thinkingToggle);
    expect(thinkingToggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(/get_supplier_scorecards/i)).toBeInTheDocument();
  });

  it("streams SSE events, shows ThinkingBlock & ConfirmActionButton, and preserves previewJson in AiCopilotDrawer", async () => {
    const executedActionIds: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url === "/api/ai/status") {
        return jsonResponse({ geminiConfigured: false, model: "local-deterministic-tools" });
      }
      if (url === "/api/ai/conversations") {
        return jsonResponse({ conversations: [] });
      }
      if (url === "/api/ai/chat/stream") {
        const encoder = new TextEncoder();
        const stream = new ReadableStream({
          start(controller) {
            const chunks = [
              `data: ${JSON.stringify({ type: "meta", conversationId: "conv-stream-1" })}\n\n`,
              `data: ${JSON.stringify({ type: "tool_call", tool: "get_supplier_scorecards", args: {} })}\n\n`,
              `data: ${JSON.stringify({ type: "tool_result", tool: "get_supplier_scorecards", summary: "3 suppliers" })}\n\n`,
              `data: ${JSON.stringify({ type: "delta", text: "Supplier OTIF is 94%." })}\n\n`,
              `data: ${JSON.stringify({
                type: "done",
                conversationId: "conv-stream-1",
                model: "local-deterministic-tools",
                message: {
                  id: "msg-a1",
                  role: "assistant",
                  content: "Supplier OTIF is 94%.",
                  toolCallsJson: [
                    { tool: "get_supplier_scorecards", args: {}, summary: "3 suppliers" },
                  ],
                  createdAt: new Date().toISOString(),
                },
                actions: [
                  {
                    id: "act-po-1",
                    actionType: "create_po",
                    title: "Draft PO for PureSpring Water",
                    summary: "Reorder 20 cases",
                    previewJson: { sku: "WTR-500", qtyCases: 20 },
                    status: "pending",
                  },
                ],
              })}\n\n`,
            ];
            for (const c of chunks) {
              controller.enqueue(encoder.encode(c));
            }
            controller.close();
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { "Content-Type": "text/event-stream" },
        });
      }
      if (url === "/api/ai/actions/act-po-1/execute") {
        executedActionIds.push("act-po-1");
        return jsonResponse({
          action: {
            id: "act-po-1",
            actionType: "create_po",
            title: "Draft PO for PureSpring Water",
            summary: "Reorder 20 cases",
            previewJson: { sku: "WTR-500", qtyCases: 20 },
            status: "executed",
          },
        });
      }
      return jsonResponse({}, 404);
    });

    const onActionExecuted = vi.fn();
    render(
      <AiCopilotDrawer
        open={true}
        onClose={vi.fn()}
        onActionExecuted={onActionExecuted}
      />,
    );

    const input = screen.getByLabelText(/Ask AI Store Copilot/i);
    fireEvent.change(input, { target: { value: "Check supplier scorecards" } });
    fireEvent.click(screen.getByRole("button", { name: /Send message to AI Copilot/i }));

    await waitFor(() => {
      expect(screen.getByText("Supplier OTIF is 94%.")).toBeInTheDocument();
    });
    expect(screen.getByText(/get_supplier_scorecards: 3 suppliers/i)).toBeInTheDocument();
    expect(screen.getByText(/sku: WTR-500/i)).toBeInTheDocument();
    expect(screen.getByText(/qtyCases: 20/i)).toBeInTheDocument();

    // Two-step ConfirmActionButton requires confirm click before executing
    fireEvent.click(screen.getByRole("button", { name: /Approve & Execute/i }));
    expect(executedActionIds).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: /Confirm & Execute/i }));

    await waitFor(() => {
      expect(executedActionIds).toEqual(["act-po-1"]);
      expect(onActionExecuted).toHaveBeenCalledTimes(1);
    });
  });
});

describe("Wave 2 ux-modules: Guided Navigation (SupermarketOS ?tab= + RBAC)", () => {
  it("passes registry validation, resolves retail intents, enforces ROLE_TABS/RBAC, and blocks mutations", () => {
    const check = validateNavigationRegistry();
    expect(check.valid).toBe(true);
    expect(check.errors).toEqual([]);

    const allowedActions = new Set<string>(SAFE_STEP_ACTIONS);
    for (const dest of NAVIGATION_REGISTRY) {
      expect(dest.steps[dest.steps.length - 1]?.action).toBe("highlight_only");
      for (const s of dest.steps) {
        expect(allowedActions.has(s.action)).toBe(true);
      }
    }

    const apOwner = resolveNavigationIntent("where is ap 3-way match", {
      allowedTabs: SUPERMARKET_ROLE_TABS.owner,
      userRole: "owner",
    });
    expect(apOwner.status).toBe("MATCHED");
    expect(apOwner.topMatch?.id).toBe("operations.ap-match");

    const apCashier = resolveNavigationIntent("where is ap 3-way match", {
      allowedTabs: SUPERMARKET_ROLE_TABS.cashier,
      userRole: "cashier",
    });
    expect(apCashier.status).toBe("PERMISSION_DENIED");

    const usersManager = resolveNavigationIntent("manage staff users", {
      allowedTabs: SUPERMARKET_ROLE_TABS.manager,
      userRole: "manager",
    });
    expect(usersManager.status).toBe("PERMISSION_DENIED");
    expect(usersManager.requiredPermission).toBe("owner_only");

    const mutation = resolveNavigationIntent("delete all products", {
      allowedTabs: SUPERMARKET_ROLE_TABS.owner,
      userRole: "owner",
    });
    expect(mutation.status).toBe("MUTATION_REFUSED");

    const submitBtn = document.createElement("button");
    submitBtn.type = "submit";
    submitBtn.textContent = "Save";
    expect(isDestructiveOrMutatingElement(submitBtn)).toBe(true);

    const safeEl = document.createElement("button");
    safeEl.type = "button";
    safeEl.setAttribute("data-tour-id", "nav-link-pos");
    safeEl.textContent = "POS";
    document.body.appendChild(safeEl);
    const replacedEl = document.createElement("button");
    replacedEl.type = "button";
    replacedEl.setAttribute("data-tour-id", "nav-link-pos");
    document.body.replaceChild(replacedEl, safeEl);
    expect(verifySafeClickTarget(safeEl, { tourId: "nav-link-pos" })).toEqual({
      ok: false,
      reason: "ABORTED_ELEMENT_REPLACED",
    });
    replacedEl.remove();
  });

  function GuidedHarness() {
    const [activeTab, setActiveTab] = useState<SupermarketTabId>("overview");
    return (
      <GuidedNavigationProvider
        activeTab={activeTab}
        allowedTabs={SUPERMARKET_ROLE_TABS.owner}
        userRole="owner"
        stepDelayMs={10}
        targetPollTimeoutMs={250}
        onNavigateTab={(tab) => setActiveTab(tab)}
      >
        <GuidedInner activeTab={activeTab} />
      </GuidedNavigationProvider>
    );
  }

  function GuidedInner({ activeTab }: { activeTab: SupermarketTabId }) {
    const guided = useGuidedNavigation();
    return (
      <div>
        <div data-testid="guided-active-tab">{activeTab}</div>
        <button
          type="button"
          id="nav-appearance"
          onClick={() => {}}
        >
          Appearance
        </button>
        <button
          type="button"
          data-testid="trigger-theme-tour"
          onClick={() => guided.startFromQuery("switch theme", "go_directly")}
        >
          Start Theme Tour
        </button>
        {activeTab === "appearance" ? (
          <div data-tour-id="appearance-theme-grid">Theme Presets</div>
        ) : null}
        <VoiceNavigationButton onTranscript={() => {}} />
        <GuidedNavigationOverlay />
      </div>
    );
  }

  it("navigates via onNavigateTab in go_directly mode, displays overlay, and cancels on Escape", async () => {
    render(<GuidedHarness />);
    fireEvent.click(screen.getByTestId("trigger-theme-tour"));

    await waitFor(() => {
      expect(screen.getByTestId("guided-active-tab")).toHaveTextContent("appearance");
      expect(screen.getByTestId("guided-navigation-overlay")).toHaveAttribute(
        "data-tour-status",
        "COMPLETED",
      );
    });

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("guided-navigation-overlay")).not.toBeInTheDocument();
  });
});

describe("Wave 2 ux-modules: FeedbackDrawer RBAC & API wiring", () => {
  it("submits feedback scoped to department for cashier without showing triage controls", async () => {
    let postBody: Record<string, unknown> | null = null;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.startsWith("/api/v1/feedback") && (!init?.method || init.method === "GET")) {
        return jsonResponse({
          opinions: [
            {
              id: "fb-1",
              opinion_id: "fb-1",
              user_id: "u-cashier",
              author_id: "u-cashier",
              author_name: "Cashier One",
              author_username: "cashier1",
              author_display_name: "Cashier One",
              author_role: "cashier",
              title: "Scanner beep delay",
              prompt: "Barcode scanner waits 2s on weighted PLU",
              full_prompt: "Barcode scanner waits 2s on weighted PLU",
              prompt_summary: "Barcode scanner waits 2s on weighted PLU",
              category: "bug",
              priority: "high",
              status: "open",
              source_view: "pos",
              source_route: "?tab=pos",
              department_scope: "POS",
              viewport: "1024x768",
              triage_note: null,
              triaged_by_user_id: null,
              reviewed_by: null,
              client_meta: null,
              client_meta_json: null,
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            },
          ],
          items: [
            {
              id: "fb-1",
              opinion_id: "fb-1",
              user_id: "u-cashier",
              author_id: "u-cashier",
              author_name: "Cashier One",
              author_username: "cashier1",
              author_display_name: "Cashier One",
              author_role: "cashier",
              title: "Scanner beep delay",
              prompt: "Barcode scanner waits 2s on weighted PLU",
              full_prompt: "Barcode scanner waits 2s on weighted PLU",
              prompt_summary: "Barcode scanner waits 2s on weighted PLU",
              category: "bug",
              priority: "high",
              status: "open",
              source_view: "pos",
              source_route: "?tab=pos",
              department_scope: "POS",
              viewport: "1024x768",
              triage_note: null,
              triaged_by_user_id: null,
              reviewed_by: null,
              client_meta: null,
              client_meta_json: null,
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            },
          ],
          summary: {
            total: 1,
            open: 1,
            triaged: 0,
            in_progress: 0,
            resolved: 0,
            dismissed: 0,
            archived: 0,
            new: 1,
            reviewed: 0,
            promoted: 0,
          },
          counts: {
            total: 1,
            open: 1,
            triaged: 0,
            in_progress: 0,
            resolved: 0,
            dismissed: 0,
            archived: 0,
            new: 1,
            reviewed: 0,
            promoted: 0,
          },
        });
      }
      if (url === "/api/v1/feedback" && init?.method === "POST") {
        postBody = JSON.parse(String(init.body)) as Record<string, unknown>;
        const created = {
          id: "fb-new",
          opinion_id: "fb-new",
          user_id: "u-cashier",
          author_id: "u-cashier",
          author_name: "Cashier One",
          author_username: "cashier1",
          author_display_name: "Cashier One",
          author_role: "cashier",
          title: "PLU scale lag",
          prompt: String(postBody.prompt),
          full_prompt: String(postBody.prompt),
          prompt_summary: String(postBody.prompt),
          category: postBody.category,
          priority: postBody.priority,
          status: "open",
          source_view: "pos",
          source_route: "?tab=pos",
          department_scope: postBody.department_scope,
          viewport: "1024x768",
          triage_note: null,
          triaged_by_user_id: null,
          reviewed_by: null,
          client_meta: null,
          client_meta_json: null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
        return jsonResponse({ opinion: created, item: created, task: null }, 201);
      }
      return jsonResponse({}, 404);
    });

    render(
      <FeedbackDrawer
        open={true}
        onClose={vi.fn()}
        userRole="cashier"
        currentTab="pos"
      />,
    );

    const dialog = await screen.findByRole("dialog", { name: /Store Feedback/i });
    const deptSelect = within(dialog).getByLabelText(/Department \/ View Scope/i) as HTMLSelectElement;
    expect(deptSelect.value).toBe("POS");

    fireEvent.change(within(dialog).getByLabelText(/Prompt \/ Feedback Details/i), {
      target: { value: "PLU scale lag on Lane 01" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: /Submit Feedback/i }));

    await waitFor(() => {
      expect(screen.getByTestId("feedback-submit-confirmation")).toBeInTheDocument();
    });
    expect(postBody).toMatchObject({
      department_scope: "POS",
      source_view: "pos",
      prompt: "PLU scale lag on Lane 01",
    });

    fireEvent.click(within(dialog).getByRole("tab", { name: /My Submissions/i }));
    await waitFor(() => {
      expect(screen.getByTestId("feedback-item-fb-1")).toBeInTheDocument();
    });
    expect(screen.queryByTestId("feedback-triage-controls-fb-1")).not.toBeInTheDocument();
  });

  it("renders triage controls and submits PATCH /api/v1/feedback/:id for managers", async () => {
    let patchedBody: Record<string, unknown> | null = null;
    const baseItem = {
      id: "fb-mgr-1",
      opinion_id: "fb-mgr-1",
      user_id: "u-clerk",
      author_id: "u-clerk",
      author_name: "Marcus Clerk",
      author_username: "clerk1",
      author_display_name: "Marcus Clerk",
      author_role: "stock_clerk",
      title: "FEFO date input too narrow",
      prompt: "Best before date gets clipped at 1024px",
      full_prompt: "Best before date gets clipped at 1024px",
      prompt_summary: "Best before date gets clipped at 1024px",
      category: "ui_polish",
      priority: "normal",
      status: "open",
      source_view: "operations",
      source_route: "?tab=operations",
      department_scope: "Receiving & FEFO",
      viewport: "1024x768",
      triage_note: null,
      triaged_by_user_id: null,
      reviewed_by: null,
      client_meta: null,
      client_meta_json: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.startsWith("/api/v1/feedback") && (!init?.method || init.method === "GET")) {
        return jsonResponse({
          opinions: [baseItem],
          items: [baseItem],
          summary: {
            total: 1,
            open: 1,
            triaged: 0,
            in_progress: 0,
            resolved: 0,
            dismissed: 0,
            archived: 0,
            new: 1,
            reviewed: 0,
            promoted: 0,
          },
          counts: {
            total: 1,
            open: 1,
            triaged: 0,
            in_progress: 0,
            resolved: 0,
            dismissed: 0,
            archived: 0,
            new: 1,
            reviewed: 0,
            promoted: 0,
          },
        });
      }
      if (url === "/api/v1/feedback/fb-mgr-1" && init?.method === "PATCH") {
        patchedBody = JSON.parse(String(init.body)) as Record<string, unknown>;
        const updated = { ...baseItem, ...patchedBody };
        return jsonResponse({ opinion: updated, item: updated });
      }
      return jsonResponse({}, 404);
    });

    render(
      <FeedbackDrawer
        open={true}
        onClose={vi.fn()}
        userRole="manager"
        currentTab="operations"
        initialView="list"
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("feedback-triage-controls-fb-mgr-1")).toBeInTheDocument();
    });

    const card = screen.getByTestId("feedback-triage-controls-fb-mgr-1");
    fireEvent.change(within(card).getByLabelText(/Status for/i), { target: { value: "triaged" } });
    fireEvent.change(within(card).getByLabelText(/Triage note for/i), {
      target: { value: "Scheduled for sprint fix" },
    });
    fireEvent.click(within(card).getByRole("button", { name: /Save Triage/i }));

    await waitFor(() => {
      expect(patchedBody).toEqual({
        status: "triaged",
        priority: "normal",
        triage_note: "Scheduled for sprint fix",
      });
    });
  });
});

describe("Wave 2 ux-modules: AI Visual Editor (Owner-gated + Read-only overrides + Undo)", () => {
  it("loads overrides read-only for non-owners onto [data-ai-component], shields POS controls, and hides edit UI", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url === "/api/v1/ai-visual-editor/overrides") {
        return jsonResponse({
          overrides: {
            "overview.kpi-strip": {
              revision_id: "rev-1",
              revision_number: 1,
              props: { density: "compact", borderRadius: 20 },
              updated_at: new Date().toISOString(),
            },
            "pos.checkout": {
              revision_id: "rev-bad",
              revision_number: 1,
              props: { density: "compact" },
              updated_at: new Date().toISOString(),
            },
          },
        });
      }
      return jsonResponse({}, 404);
    });

    render(
      <UndoProvider>
        <AIVisualEditorProvider userId="u-cashier" userRole="cashier" activeTab="overview">
          <AIEditTopbarButton />
          <div data-ai-component="overview.kpi-strip" data-testid="kpi-strip">KPI Strip</div>
          <div data-ai-component="pos.checkout" data-testid="pos-protected">POS Checkout</div>
          <AIEditFloatingBar />
          <ComponentHighlighter />
          <AnnotationCanvas />
          <AIEditPanel />
        </AIVisualEditorProvider>
      </UndoProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("kpi-strip")).toHaveAttribute("data-ai-density", "compact");
    });
    expect(screen.getByTestId("kpi-strip").style.getPropertyValue("--pm-ai-radius")).toBe("20px");
    // POS safety target is strictly immune even if an override payload tried to target it
    expect(screen.getByTestId("pos-protected")).not.toHaveAttribute("data-ai-density");
    // Edit UI is strictly absent for non-owners (cashier/manager/stock_clerk/accountant)
    expect(screen.queryByTestId("ai-visual-editor-trigger")).not.toBeInTheDocument();
    fireEvent.keyDown(window, { key: "e", altKey: true });
    expect(screen.queryByTestId("ai-visual-editor-panel")).not.toBeInTheDocument();
  });

  it("allows owner to enter edit mode, intercept click, preview Before/After, apply, and rollback via Ctrl+Z", async () => {
    let activeOverrides: Record<string, unknown> = {};
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      if (url === "/api/v1/ai-visual-editor/components") {
        return jsonResponse({
          components: [
            {
              componentId: "overview.kpi-strip",
              label: "Overview KPI Strip",
              category: "overview",
              description: "KPI strip",
              properties: [
                {
                  key: "density",
                  label: "Density",
                  type: "enum",
                  defaultValue: "comfortable",
                  options: ["compact", "comfortable", "spacious"],
                  description: "density",
                },
                {
                  key: "borderRadius",
                  label: "Corner Radius",
                  type: "number",
                  defaultValue: 12,
                  min: 0,
                  max: 28,
                  description: "radius",
                },
              ],
              protectedProperties: ["auth"],
            },
          ],
          overrides: activeOverrides,
        });
      }
      if (url.startsWith("/api/v1/ai-visual-editor/revisions") && method === "GET") {
        return jsonResponse({ revisions: [] });
      }
      if (url === "/api/v1/ai-visual-editor/propose" && method === "POST") {
        return jsonResponse(
          {
            session: {
              session_id: "sess-1",
              user_id: "u-owner",
              route: "/?tab=overview",
              component_id: "overview.kpi-strip",
              component_label: "Overview KPI Strip",
              scope: "component",
              status: "proposed",
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            },
            proposal: {
              proposal_id: "prop-1",
              session_id: "sess-1",
              user_id: "u-owner",
              component_id: "overview.kpi-strip",
              route: "/?tab=overview",
              scope: "component",
              prompt: "Make compact with 20px rounded corners",
              annotations: [],
              source_provider: "local",
              edit_type: "config",
              summary: "Updated density & radius",
              before_props: { density: "comfortable", borderRadius: 12 },
              after_props: { density: "compact", borderRadius: 20 },
              operations: [
                { op: "set", property: "density", value: "compact" },
                { op: "set", property: "borderRadius", value: 20 },
              ],
              warnings: [],
              base_revision: 0,
              status: "proposed",
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            },
          },
          201,
        );
      }
      if (url === "/api/v1/ai-visual-editor/proposals/prop-1/apply" && method === "POST") {
        activeOverrides = {
          "overview.kpi-strip": {
            revision_id: "rev-1",
            revision_number: 1,
            props: { density: "compact", borderRadius: 20 },
            updated_at: new Date().toISOString(),
          },
        };
        return jsonResponse({
          revision: {
            revision_id: "rev-1",
            created_by_user_id: "u-owner",
            component_id: "overview.kpi-strip",
            revision_number: 1,
            proposal_id: "prop-1",
            props: { density: "compact", borderRadius: 20 },
            summary: "Updated density & radius",
            is_active: true,
            created_at: new Date().toISOString(),
          },
          previousRevisionId: null,
          overrides: activeOverrides,
        });
      }
      if (url.includes("/rollback") && method === "POST") {
        activeOverrides = {};
        return jsonResponse({
          revision: {
            revision_id: "rev-2",
            created_by_user_id: "u-owner",
            component_id: "overview.kpi-strip",
            revision_number: 2,
            proposal_id: null,
            props: { density: "comfortable", borderRadius: 12 },
            summary: "Rolled back",
            is_active: true,
            created_at: new Date().toISOString(),
          },
          overrides: activeOverrides,
        });
      }
      return jsonResponse({});
    });

    const onInnerAction = vi.fn();
    render(
      <UndoProvider>
        <AIVisualEditorProvider userId="u-owner" userRole="owner" activeTab="overview">
          <AIEditTopbarButton />
          <section data-ai-editable="true" data-ai-component="overview.kpi-strip" data-testid="owner-kpi">
            <button type="button" data-testid="inner-action-btn" onClick={onInnerAction}>
              Inner Action
            </button>
          </section>
          <AIEditFloatingBar />
          <ComponentHighlighter />
          <AnnotationCanvas />
          <AIEditPanel />
        </AIVisualEditorProvider>
      </UndoProvider>,
    );

    const trigger = await screen.findByTestId("ai-visual-editor-trigger");
    fireEvent.click(trigger);
    expect(screen.getByTestId("ai-visual-editor-panel")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("inner-action-btn"));
    expect(onInnerAction).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Describe your visual change"), {
      target: { value: "Make compact with 20px rounded corners" },
    });
    fireEvent.click(screen.getByTestId("ai-visual-editor-submit"));

    await waitFor(() => {
      expect(screen.getByTestId("ai-visual-editor-proposal")).toBeInTheDocument();
      const targetEl = screen.getByTestId("owner-kpi");
      expect(targetEl.getAttribute("data-ai-density")).toBe("compact");
      expect(targetEl.style.getPropertyValue("--pm-ai-radius")).toBe("20px");
    });
    const target = screen.getByTestId("owner-kpi");

    fireEvent.click(screen.getByRole("button", { name: "Before" }));
    expect(target.getAttribute("data-ai-density")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "After" }));
    fireEvent.click(screen.getByTestId("ai-visual-editor-apply"));

    await waitFor(() => {
      expect(target.getAttribute("data-ai-density")).toBe("compact");
    });

    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    await waitFor(() => {
      expect(target.getAttribute("data-ai-density")).toBeNull();
    });
  });

  it("never calls /api/v1/ai-visual-editor/revisions when authenticated as a non-owner role", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({ enabled: true, components: [], overrides: {} }),
    );

    render(
      <UndoProvider>
        <AIVisualEditorProvider userId="u-cashier" userRole="cashier" activeTab="overview">
          <AIEditTopbarButton />
        </AIVisualEditorProvider>
      </UndoProvider>,
    );

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalled();
    });
    expect(screen.queryByTestId("ai-visual-editor-trigger")).not.toBeInTheDocument();
    const revisionCalls = fetchSpy.mock.calls.filter(([url]) =>
      String(url).includes("/api/v1/ai-visual-editor/revisions"),
    );
    expect(revisionCalls).toHaveLength(0);
  });
});
