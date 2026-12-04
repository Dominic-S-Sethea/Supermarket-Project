import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { FeedbackCategory, FeedbackItemDto, FeedbackPriority } from "@supermarket/shared/dtos";
import { ArrowLeft, ChevronDown, MessageSquarePlus, Sparkles, X } from "lucide-react";
import { apiPost } from "../../api";
import { useAIVisualEditor } from "../../hooks/useAIVisualEditor";
import { playSoundEvent } from "../../utils/soundEngine";

type PanelTab = "visual" | "feedback";

const PANEL_POS_STORAGE_KEY = "pm-ai-edit-panel-pos";

interface PanelPosition {
  x: number;
  y: number;
}

function clampPanelPosition(x: number, y: number, width = 390): PanelPosition {
  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const safeW = Math.min(Math.max(width || 390, 260), Math.max(260, vw - 16));
  const maxX = Math.max(8, vw - safeW - 8);
  const maxY = Math.max(8, vh - 88);
  return {
    x: Math.round(Math.max(8, Math.min(x, maxX))),
    y: Math.round(Math.max(8, Math.min(y, maxY))),
  };
}

function readStoredPanelPosition(): PanelPosition | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(PANEL_POS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { x?: unknown; y?: unknown };
    if (
      typeof parsed?.x === "number" &&
      Number.isFinite(parsed.x) &&
      typeof parsed?.y === "number" &&
      Number.isFinite(parsed.y)
    ) {
      return clampPanelPosition(parsed.x, parsed.y);
    }
  } catch {
    // Ignore storage errors
  }
  return null;
}

function writeStoredPanelPosition(pos: PanelPosition | null): void {
  if (typeof window === "undefined") return;
  try {
    if (!pos) {
      window.localStorage.removeItem(PANEL_POS_STORAGE_KEY);
    } else {
      window.localStorage.setItem(PANEL_POS_STORAGE_KEY, JSON.stringify(pos));
    }
  } catch {
    // Ignore storage errors
  }
}

const CATEGORY_OPTIONS: ReadonlyArray<{ value: FeedbackCategory; label: string }> = [
  { value: "bug", label: "Bug Report" },
  { value: "ui_polish", label: "UI/UX Polish" },
  { value: "feature_idea", label: "Feature Idea" },
  { value: "qa_task", label: "QA Scenario" },
  { value: "opinion", label: "Store Opinion" },
];

const PRIORITY_OPTIONS: ReadonlyArray<{ value: FeedbackPriority; label: string }> = [
  { value: "low", label: "Low" },
  { value: "normal", label: "Normal" },
  { value: "high", label: "High" },
  { value: "urgent", label: "Urgent" },
];

const QUICK_PROMPTS = [
  "Make more compact",
  "Rounded corners 20px & elevated",
  "Spacious & subtle border",
  "Highlight with indigo accent",
];

export function AIEditPanel() {
  const {
    canEdit,
    isOpen,
    activeTab,
    interactionMode,
    setInteractionMode,
    executionMode,
    setExecutionMode,
    aiSourceMode,
    setAiSourceMode,
    selectedComponentId,
    selectedDefinition,
    selectedParentId,
    selectParentComponent,
    overrides,
    annotations,
    clearAnnotations,
    activeProposal,
    previewMode,
    setPreviewMode,
    revisions,
    promptDraft,
    setPromptDraft,
    loading,
    applying,
    error,
    statusBanner,
    submitPrompt,
    refineWithPrompt,
    applyCurrentProposal,
    discardCurrentProposal,
    rollbackToRevision,
    resetSelectedComponent,
    closeEditor,
  } = useAIVisualEditor();

  const [historyOpen, setHistoryOpen] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [panelTab, setPanelTab] = useState<PanelTab>("visual");

  const [feedbackComment, setFeedbackComment] = useState("");
  const [feedbackTitle, setFeedbackTitle] = useState("");
  const [feedbackCategory, setFeedbackCategory] = useState<FeedbackCategory>("ui_polish");
  const [feedbackPriority, setFeedbackPriority] = useState<FeedbackPriority>("normal");
  const [submittingFeedback, setSubmittingFeedback] = useState(false);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [feedbackConfirmation, setFeedbackConfirmation] = useState<FeedbackItemDto | null>(null);
  const feedbackTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  const panelRef = useRef<HTMLElement | null>(null);
  const [panelPosition, setPanelPosition] = useState<PanelPosition | null>(() =>
    readStoredPanelPosition(),
  );
  const [panelCollapsed, setPanelCollapsed] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const latestPosRef = useRef<PanelPosition | null>(panelPosition);
  latestPosRef.current = panelPosition;
  const dragStateRef = useRef<{
    pointerStartX: number;
    pointerStartY: number;
    originX: number;
    originY: number;
    width: number;
  } | null>(null);

  const plannerId = useId();
  const execModeId = useId();
  const commentId = useId();
  const titleId = useId();
  const categoryId = useId();
  const priorityId = useId();

  useEffect(() => {
    if (!isDragging) return;
    const handlePointerMove = (event: { clientX: number; clientY: number }) => {
      const drag = dragStateRef.current;
      if (!drag) return;
      const next = clampPanelPosition(
        drag.originX + (event.clientX - drag.pointerStartX),
        drag.originY + (event.clientY - drag.pointerStartY),
        drag.width,
      );
      latestPosRef.current = next;
      setPanelPosition(next);
    };
    const finishDrag = () => {
      if (!dragStateRef.current) return;
      dragStateRef.current = null;
      setIsDragging(false);
      writeStoredPanelPosition(latestPosRef.current);
    };
    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", finishDrag);
    window.addEventListener("pointercancel", finishDrag);
    window.addEventListener("mousemove", handlePointerMove);
    window.addEventListener("mouseup", finishDrag);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", finishDrag);
      window.removeEventListener("pointercancel", finishDrag);
      window.removeEventListener("mousemove", handlePointerMove);
      window.removeEventListener("mouseup", finishDrag);
    };
  }, [isDragging]);

  useEffect(() => {
    const onResize = () => {
      setPanelPosition((prev) => {
        if (!prev) return null;
        const clamped = clampPanelPosition(
          prev.x,
          prev.y,
          panelRef.current?.getBoundingClientRect().width || 390,
        );
        latestPosRef.current = clamped;
        return clamped;
      });
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  if (!canEdit || !isOpen) return null;

  const hasSavedOverride = selectedComponentId ? Boolean(overrides[selectedComponentId]) : false;
  const capturedRoute = `?tab=${encodeURIComponent(activeTab)}`;

  const diffRows = activeProposal
    ? activeProposal.operations.map((op) => ({
        property: op.property,
        before: String(activeProposal.before_props[op.property] ?? "default"),
        after: String(activeProposal.after_props[op.property] ?? "default"),
      }))
    : [];

  const switchToFeedbackTab = (focusTextarea = false) => {
    setPanelTab("feedback");
    setFeedbackError(null);
    if (focusTextarea) {
      window.requestAnimationFrame(() => feedbackTextareaRef.current?.focus());
    }
  };

  const handleSubmitFeedback = async (e?: FormEvent) => {
    e?.preventDefault();
    if (submittingFeedback) return;
    const clean = feedbackComment.trim();
    if (!clean) {
      setFeedbackError("Describe what should be noted or improved.");
      return;
    }
    setSubmittingFeedback(true);
    setFeedbackError(null);
    try {
      const res = await apiPost<{ item: FeedbackItemDto; opinion: FeedbackItemDto }>(
        "/api/v1/feedback",
        {
          title: feedbackTitle.trim() ? feedbackTitle.trim() : null,
          prompt: clean,
          full_prompt: clean,
          category: feedbackCategory,
          priority: feedbackPriority,
          source_view: activeTab,
          source_route: capturedRoute,
          department_scope: selectedDefinition?.label ?? activeTab,
          client_meta_json: {
            component_id: selectedComponentId ?? null,
            annotations_count: annotations.length,
          },
        },
      );
      setFeedbackConfirmation(res.item ?? res.opinion);
      setFeedbackComment("");
      setFeedbackTitle("");
      try {
        playSoundEvent("task_created");
      } catch {
        // ignore audio errors
      }
    } catch (err) {
      setFeedbackError(err instanceof Error ? err.message : "Failed saving feedback");
    } finally {
      setSubmittingFeedback(false);
    }
  };

  const handleFeedbackKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      void handleSubmitFeedback();
    }
  };

  const measurePanelOrigin = (): { originX: number; originY: number; width: number } => {
    const rect = panelRef.current?.getBoundingClientRect();
    if (rect && rect.width > 0) {
      return { originX: rect.left, originY: rect.top, width: rect.width };
    }
    const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
    const width = Math.min(390, Math.max(260, vw - 24));
    return {
      originX: panelPosition?.x ?? Math.max(16, vw - width - 16),
      originY: panelPosition?.y ?? 66,
      width,
    };
  };

  const beginPanelDrag = (
    clientX: number,
    clientY: number,
    target: EventTarget | null,
  ) => {
    if (dragStateRef.current) return;
    if (
      target instanceof HTMLElement &&
      target.closest("button, a, input, select, textarea")
    ) {
      return;
    }
    const { originX, originY, width } = measurePanelOrigin();
    const initialClamped = clampPanelPosition(originX, originY, width);
    dragStateRef.current = {
      pointerStartX: clientX,
      pointerStartY: clientY,
      originX: initialClamped.x,
      originY: initialClamped.y,
      width,
    };
    latestPosRef.current = initialClamped;
    setPanelPosition(initialClamped);
    setIsDragging(true);
  };

  const handleHeaderPointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== undefined && event.button !== 0) return;
    beginPanelDrag(event.clientX, event.clientY, event.target);
  };

  const handleHeaderMouseDown = (event: ReactMouseEvent<HTMLButtonElement>) => {
    if (event.button !== undefined && event.button !== 0) return;
    beginPanelDrag(event.clientX, event.clientY, event.target);
  };

  const handleDragHandleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (
      event.key !== "ArrowLeft" &&
      event.key !== "ArrowRight" &&
      event.key !== "ArrowUp" &&
      event.key !== "ArrowDown"
    ) {
      return;
    }
    event.preventDefault();
    const step = event.shiftKey ? 48 : 24;
    const { originX, originY, width } = measurePanelOrigin();
    const dx = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0;
    const dy = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0;
    const next = clampPanelPosition(originX + dx, originY + dy, width);
    latestPosRef.current = next;
    setPanelPosition(next);
    writeStoredPanelPosition(next);
  };

  const isDockedLeft =
    panelPosition !== null &&
    panelPosition.x <
      Math.max(80, ((typeof window !== "undefined" ? window.innerWidth : 1280) - 390) / 2);

  const handleToggleDockSide = () => {
    if (isDockedLeft) {
      latestPosRef.current = null;
      setPanelPosition(null);
      writeStoredPanelPosition(null);
    } else {
      const { originY, width } = measurePanelOrigin();
      const leftPos = clampPanelPosition(16, originY || 66, width);
      latestPosRef.current = leftPos;
      setPanelPosition(leftPos);
      writeStoredPanelPosition(leftPos);
    }
  };

  const resetPanelDock = () => {
    latestPosRef.current = null;
    setPanelPosition(null);
    writeStoredPanelPosition(null);
  };

  return (
    <aside
      ref={panelRef}
      data-ai-editor-ui="true"
      data-testid="ai-visual-editor-panel"
      className={`pm-ai-edit-panel${panelPosition ? " is-floating" : ""}${panelCollapsed ? " is-collapsed" : ""}${isDragging ? " is-dragging" : ""}`}
      style={
        panelPosition
          ? { left: `${panelPosition.x}px`, top: `${panelPosition.y}px` }
          : undefined
      }
      aria-label="Edit with AI inspector"
    >
      <div className="pm-ai-panel-drag-handle">
        <button
          type="button"
          className="pm-ai-panel-title-row"
          data-testid="ai-edit-panel-drag-handle"
          aria-label="Move Edit with AI panel (drag or use arrow keys; double-click to reset dock)"
          title="Drag to move panel (double-click to reset right dock)"
          style={{
            border: 0,
            background: "transparent",
            padding: 0,
            textAlign: "left",
            font: "inherit",
            color: "inherit",
            cursor: "grab",
          }}
          onPointerDown={handleHeaderPointerDown}
          onMouseDown={handleHeaderMouseDown}
          onKeyDown={handleDragHandleKeyDown}
          onDoubleClick={resetPanelDock}
        >
          <span className="pm-ai-panel-grip" aria-hidden="true">
            <span />
            <span />
            <span />
            <span />
            <span />
            <span />
          </span>
          <span style={{ minWidth: 0, display: "block" }}>
            <strong style={{ fontSize: "14px", display: "block" }}>Edit with AI (Owner)</strong>
            <small style={{ color: "var(--pm-text-muted, var(--ink-muted))", fontSize: "11px" }}>
              {selectedDefinition
                ? `${selectedDefinition.label} (${selectedDefinition.componentId})`
                : "Hover & click any non-POS component"}
            </small>
          </span>
        </button>
        <div className="pm-ai-panel-header-actions">
          <button
            type="button"
            className="pm-icon-button"
            data-testid="ai-edit-panel-dock-toggle"
            aria-label={isDockedLeft ? "Move panel to right side" : "Move panel to left side"}
            title={isDockedLeft ? "Move panel to right side" : "Move panel to left side"}
            onClick={handleToggleDockSide}
          >
            <span
              style={{
                display: "inline-flex",
                transform: isDockedLeft ? "rotate(180deg)" : "rotate(0deg)",
              }}
            >
              <ArrowLeft size={14} aria-hidden="true" />
            </span>
          </button>
          <button
            type="button"
            className="pm-icon-button"
            data-testid="ai-edit-panel-collapse-toggle"
            aria-expanded={!panelCollapsed}
            aria-label={panelCollapsed ? "Expand Edit with AI panel" : "Collapse Edit with AI panel"}
            title={panelCollapsed ? "Expand panel" : "Collapse panel to click behind it"}
            onClick={() => setPanelCollapsed((prev) => !prev)}
          >
            <span
              style={{
                display: "inline-flex",
                transform: panelCollapsed ? "rotate(0deg)" : "rotate(180deg)",
              }}
            >
              <ChevronDown size={14} aria-hidden="true" />
            </span>
          </button>
          <button
            type="button"
            className="pm-icon-button"
            aria-label="Close Edit with AI panel"
            onClick={closeEditor}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      </div>

      {!panelCollapsed && (
        <>
          <div className="pm-ai-tab-switcher" role="tablist" aria-label="Edit with AI mode">
            <button
              type="button"
              role="tab"
              aria-selected={panelTab === "visual"}
              data-testid="ai-edit-tab-visual"
              className={`pm-ai-tab-btn${panelTab === "visual" ? " is-active" : ""}`}
              onClick={() => setPanelTab("visual")}
            >
              <Sparkles size={13} aria-hidden="true" />
              <span>Visual Edit</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={panelTab === "feedback"}
              data-testid="ai-edit-tab-feedback"
              className={`pm-ai-tab-btn${panelTab === "feedback" ? " is-active" : ""}`}
              onClick={() => switchToFeedbackTab(false)}
            >
              <MessageSquarePlus size={13} aria-hidden="true" />
              <span>Feedback</span>
            </button>
          </div>

          {selectedDefinition ? (
            <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center" }}>
              {selectedParentId ? (
                <button type="button" className="pm-ai-chip" onClick={selectParentComponent}>
                  ↑ Select Parent
                </button>
              ) : null}
              <button
                type="button"
                className="pm-ai-chip"
                onClick={() =>
                  setInteractionMode(interactionMode === "annotate" ? "select" : "annotate")
                }
              >
                {interactionMode === "annotate"
                  ? "Stop Annotating"
                  : annotations.length > 0
                    ? `Annotate (${annotations.length})`
                    : "Annotate Region"}
              </button>
              {panelTab === "visual" ? (
                <button
                  type="button"
                  data-testid="ai-edit-quick-feedback"
                  className="pm-ai-chip"
                  onClick={() => switchToFeedbackTab(true)}
                >
                  Comment / Feedback
                </button>
              ) : null}
              {hasSavedOverride ? (
                <button
                  type="button"
                  className="pm-ai-chip"
                  disabled={applying}
                  onClick={() => void resetSelectedComponent()}
                >
                  Reset Default
                </button>
              ) : null}
            </div>
          ) : null}

          {panelTab === "visual" ? (
            <>
              <div className="pm-ai-panel-section">
                <div style={{ display: "grid", gap: "6px" }}>
                  <label htmlFor={plannerId} style={{ fontSize: "11px", color: "var(--pm-text-muted, var(--ink-muted))" }}>
                    AI Planner
                    <select
                      id={plannerId}
                      value={aiSourceMode}
                      onChange={(e) => setAiSourceMode(e.target.value as typeof aiSourceMode)}
                    >
                      <option value="auto">Auto (Gemini + Local Fallback)</option>
                      <option value="gemini">Gemini Flash Visual Planner</option>
                      <option value="local">Deterministic Local Parser</option>
                    </select>
                  </label>

                  <label htmlFor={execModeId} style={{ fontSize: "11px", color: "var(--pm-text-muted, var(--ink-muted))" }}>
                    Execution Mode
                    <select
                      id={execModeId}
                      value={executionMode}
                      onChange={(e) => setExecutionMode(e.target.value as typeof executionMode)}
                    >
                      <option value="preview_approve">Preview &amp; Approve (Default)</option>
                      <option value="auto_apply">Auto-Apply + Ctrl+Z Undo</option>
                    </select>
                  </label>
                </div>
              </div>

              <div className="pm-ai-panel-section">
                <label htmlFor="ai-visual-prompt-input" style={{ fontSize: "11.5px", fontWeight: 600 }}>
                  Describe your visual change
                </label>
                <textarea
                  id="ai-visual-prompt-input"
                  ref={textareaRef}
                  rows={3}
                  disabled={!selectedComponentId || loading || applying}
                  value={promptDraft}
                  onChange={(e) => setPromptDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                      e.preventDefault();
                      if (activeProposal && activeProposal.status === "proposed") {
                        void refineWithPrompt(promptDraft);
                      } else {
                        void submitPrompt();
                      }
                    }
                  }}
                  placeholder={
                    selectedDefinition
                      ? `e.g. "Make ${selectedDefinition.label} more compact with 20px rounded corners"`
                      : "Click a registered component on the page first..."
                  }
                />

                {annotations.length > 0 ? (
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: "11px", color: "var(--pm-text-muted)" }}>
                    <span>{annotations.length} annotation(s) attached</span>
                    <button type="button" className="pm-ai-chip" onClick={clearAnnotations}>
                      Clear
                    </button>
                  </div>
                ) : null}

                <div className="pm-ai-chip-row">
                  {QUICK_PROMPTS.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      className="pm-ai-chip"
                      disabled={!selectedComponentId || loading}
                      onClick={() => {
                        setPromptDraft(chip);
                        void submitPrompt(chip);
                      }}
                    >
                      {chip}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  data-testid="ai-visual-editor-submit"
                  className="pm-primary-button"
                  disabled={!selectedComponentId || !promptDraft.trim() || loading || applying}
                  onClick={() => {
                    if (activeProposal && activeProposal.status === "proposed") {
                      void refineWithPrompt(promptDraft);
                    } else {
                      void submitPrompt();
                    }
                  }}
                >
                  {loading
                    ? "Generating Preview..."
                    : activeProposal && activeProposal.status === "proposed"
                      ? "Refine Preview"
                      : "Generate Preview"}
                </button>
              </div>

              {error ? (
                <div role="alert" className="pm-inline-error" style={{ fontSize: "12px", margin: 0 }}>
                  {error}
                </div>
              ) : null}

              {statusBanner ? (
                <div
                  role="status"
                  style={{
                    padding: "8px 10px",
                    borderRadius: "8px",
                    border: "1px solid var(--pm-accent, var(--accent-primary))",
                    background: "color-mix(in srgb, var(--pm-accent, var(--accent-primary)) 12%, transparent)",
                    fontSize: "12px",
                  }}
                >
                  {statusBanner}
                </div>
              ) : null}

              {activeProposal && activeProposal.status === "proposed" ? (
                <div className="pm-ai-panel-section" data-testid="ai-visual-editor-proposal">
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" }}>
                    <strong style={{ fontSize: "12px" }}>Live Preview</strong>
                    <div className="pm-filter-tabs" role="group" aria-label="Preview state">
                      <button
                        type="button"
                        className={previewMode === "before" ? "is-active" : ""}
                        onClick={() => setPreviewMode("before")}
                      >
                        Before
                      </button>
                      <button
                        type="button"
                        className={previewMode === "after" ? "is-active" : ""}
                        onClick={() => setPreviewMode("after")}
                      >
                        After
                      </button>
                    </div>
                  </div>

                  <p style={{ margin: 0, fontSize: "12px", color: "var(--pm-text-secondary, var(--pm-text))" }}>
                    {activeProposal.summary}
                  </p>

                  {activeProposal.warnings.length > 0 ? (
                    <div style={{ fontSize: "11px", color: "var(--pm-warning, #f59e0b)" }}>
                      {activeProposal.warnings.map((w, i) => (
                        <div key={i}>• {w}</div>
                      ))}
                    </div>
                  ) : null}

                  {diffRows.length > 0 ? (
                    <table className="pm-ai-diff-table">
                      <thead>
                        <tr>
                          <th>Property</th>
                          <th>Before</th>
                          <th>After</th>
                        </tr>
                      </thead>
                      <tbody>
                        {diffRows.map((row) => (
                          <tr key={row.property}>
                            <td>
                              <code>{row.property}</code>
                            </td>
                            <td>{row.before}</td>
                            <td>
                              <strong>{row.after}</strong>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : null}

                  <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginTop: "4px" }}>
                    {activeProposal.edit_type === "config" && activeProposal.operations.length > 0 ? (
                      <button
                        type="button"
                        data-testid="ai-visual-editor-apply"
                        className="pm-button pm-button-small pm-button-primary"
                        disabled={applying}
                        onClick={() => void applyCurrentProposal()}
                      >
                        {applying ? "Applying..." : "Apply Changes"}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="pm-button pm-button-small pm-button-secondary"
                      onClick={() => textareaRef.current?.focus()}
                    >
                      Refine
                    </button>
                    <button
                      type="button"
                      className="pm-button pm-button-small pm-button-quiet"
                      onClick={() => void discardCurrentProposal()}
                    >
                      Discard
                    </button>
                  </div>
                </div>
              ) : null}

              {selectedComponentId ? (
                <div className="pm-ai-panel-section">
                  <button
                    type="button"
                    className="pm-ai-chip"
                    style={{ justifySelf: "start" }}
                    onClick={() => setHistoryOpen((v) => !v)}
                  >
                    {historyOpen ? "Hide Revision History ▴" : `Revision History (${revisions.length}) ▾`}
                  </button>

                  {historyOpen ? (
                    revisions.length === 0 ? (
                      <small style={{ color: "var(--pm-text-muted)", fontSize: "11px" }}>
                        No saved revisions for this component yet.
                      </small>
                    ) : (
                      <div style={{ display: "grid", gap: "6px", maxHeight: "180px", overflowY: "auto" }}>
                        {revisions.map((rev) => (
                          <div
                            key={rev.revision_id}
                            style={{
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "center",
                              gap: "6px",
                              fontSize: "11px",
                              padding: "6px 8px",
                              borderRadius: "6px",
                              border: "1px solid var(--pm-border, var(--border-hairline))",
                            }}
                          >
                            <div style={{ minWidth: 0 }}>
                              <strong>rev #{rev.revision_number}</strong>
                              {rev.is_active ? " · active" : ""}
                              <div style={{ color: "var(--pm-text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                {rev.summary}
                              </div>
                            </div>
                            {!rev.is_active ? (
                              <button
                                type="button"
                                className="pm-ai-chip"
                                disabled={applying}
                                onClick={() => void rollbackToRevision(rev.revision_id)}
                              >
                                Rollback
                              </button>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    )
                  ) : null}
                </div>
              ) : null}
            </>
          ) : (
            <form
              className="pm-ai-feedback-form"
              data-testid="ai-edit-feedback-panel"
              onSubmit={(e) => void handleSubmitFeedback(e)}
              noValidate
            >
              <div
                className={`pm-ai-feedback-target${selectedDefinition || selectedComponentId ? "" : " is-empty"}`}
                data-testid="ai-edit-feedback-target"
              >
                <span className="pm-ai-feedback-eyebrow">Target Element</span>
                {selectedDefinition || selectedComponentId ? (
                  <>
                    <strong style={{ fontSize: "12.5px", color: "var(--pm-text)" }}>
                      {selectedDefinition?.label ?? selectedComponentId}
                    </strong>
                    <div className="pm-ai-feedback-meta-row">
                      <code>{selectedComponentId}</code>
                      <span>{capturedRoute}</span>
                    </div>
                  </>
                ) : (
                  <p style={{ margin: 0, fontSize: "11.5px", color: "var(--pm-text-muted)" }}>
                    Click a non-POS component on the view or submit general feedback for{" "}
                    <code>{capturedRoute}</code>.
                  </p>
                )}
              </div>

              <div className="pm-ai-panel-section">
                <div className="pm-ai-feedback-field">
                  <label htmlFor={commentId}>Comment or feedback details</label>
                  <textarea
                    id={commentId}
                    ref={feedbackTextareaRef}
                    data-testid="ai-edit-feedback-comment"
                    rows={4}
                    disabled={submittingFeedback}
                    value={feedbackComment}
                    onChange={(e) => {
                      setFeedbackComment(e.target.value);
                      setFeedbackError(null);
                    }}
                    onKeyDown={handleFeedbackKeyDown}
                    placeholder="Describe what should be polished or improved..."
                  />
                </div>

                <div className="pm-ai-feedback-row-2">
                  <div className="pm-ai-feedback-field">
                    <label htmlFor={categoryId}>Category</label>
                    <select
                      id={categoryId}
                      disabled={submittingFeedback}
                      value={feedbackCategory}
                      onChange={(e) => setFeedbackCategory(e.target.value as FeedbackCategory)}
                    >
                      {CATEGORY_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="pm-ai-feedback-field">
                    <label htmlFor={priorityId}>Priority</label>
                    <select
                      id={priorityId}
                      disabled={submittingFeedback}
                      value={feedbackPriority}
                      onChange={(e) => setFeedbackPriority(e.target.value as FeedbackPriority)}
                    >
                      {PRIORITY_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="pm-ai-feedback-field">
                  <label htmlFor={titleId}>Title (optional)</label>
                  <input
                    id={titleId}
                    type="text"
                    maxLength={90}
                    disabled={submittingFeedback}
                    value={feedbackTitle}
                    onChange={(e) => setFeedbackTitle(e.target.value)}
                    placeholder="Auto-generated from first line if blank"
                  />
                </div>

                {feedbackError ? (
                  <p role="alert" className="pm-inline-error" style={{ fontSize: "12px", margin: 0 }}>
                    {feedbackError}
                  </p>
                ) : null}

                <div className="pm-ai-feedback-submit-row">
                  <span style={{ fontSize: "11px", color: "var(--pm-text-muted)" }}>Ctrl+Enter</span>
                  <button
                    type="submit"
                    data-testid="ai-edit-feedback-submit"
                    className="pm-primary-button"
                    disabled={submittingFeedback}
                  >
                    {submittingFeedback ? "Submitting…" : "Save Feedback"}
                  </button>
                </div>
              </div>

              {feedbackConfirmation ? (
                <div
                  role="status"
                  data-testid="ai-edit-feedback-confirmation"
                  className="pm-ai-feedback-confirm"
                >
                  <span className="pm-badge-pill">Saved to Store Feedback Vault</span>
                  <strong style={{ fontSize: "12.5px" }}>{feedbackConfirmation.title}</strong>
                </div>
              ) : null}
            </form>
          )}
        </>
      )}
    </aside>
  );
}
