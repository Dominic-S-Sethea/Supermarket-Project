import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import type {
  FeedbackCategory,
  FeedbackItemDto,
  FeedbackListResponseDto,
  FeedbackPriority,
  FeedbackStatus,
  FeedbackSummaryDto,
  UserRole,
} from "@supermarket/shared/dtos";
import { MessageSquarePlus, RefreshCw, ShieldCheck, Trash2, X } from "lucide-react";
import { apiDelete, apiGet, apiPatch, apiPost } from "../../api";
import { playSoundEvent } from "../../utils/soundEngine";
import { SlideDrawer } from "../AccessibleDialog";
import { ConfirmActionButton } from "../ConfirmActionButton";
import "./FeedbackDrawer.css";

export const SUPERMARKET_DEPARTMENTS = [
  "POS",
  "Catalog",
  "Receiving & FEFO",
  "AP 3-Way Match",
  "Loyalty",
  "Forecasting",
  "Analytics",
  "Appearance",
] as const;

export type SupermarketDepartmentScope = (typeof SUPERMARKET_DEPARTMENTS)[number];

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

const TRIAGE_STATUS_OPTIONS: ReadonlyArray<{ value: FeedbackStatus; label: string }> = [
  { value: "open", label: "Open" },
  { value: "triaged", label: "Triaged" },
  { value: "in_progress", label: "In Progress" },
  { value: "resolved", label: "Resolved" },
  { value: "dismissed", label: "Dismissed" },
  { value: "archived", label: "Archived" },
];

const MAX_CUSTOM_CATEGORY_LEN = 29;
const MIN_PROMPT_HEIGHT_PX = 160;
const MAX_PROMPT_HEIGHT_PX = 760;

function defaultDepartmentForTab(currentTab: string): SupermarketDepartmentScope {
  switch (currentTab) {
    case "pos":
      return "POS";
    case "catalog":
      return "Catalog";
    case "operations":
      return "Receiving & FEFO";
    case "loyalty":
      return "Loyalty";
    case "forecasting":
      return "Forecasting";
    case "appearance":
      return "Appearance";
    default:
      return "Analytics";
  }
}

function formatDateTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}

export interface FeedbackDrawerProps {
  open: boolean;
  onClose: () => void;
  userRole: UserRole | string;
  currentTab: string;
  initialView?: "submit" | "list";
}

interface TriageDraft {
  status: FeedbackStatus;
  priority: FeedbackPriority;
  triage_note: string;
}

export function FeedbackDrawer({
  open,
  onClose,
  userRole,
  currentTab,
  initialView = "submit",
}: FeedbackDrawerProps) {
  const titleId = useId();
  const promptInputId = useId();
  const customCategoryInputId = useId();
  const cardTitleInputId = useId();
  const departmentSelectId = useId();
  const searchInputId = useId();
  const statusFilterId = useId();

  const canTriage = userRole === "owner" || userRole === "manager";

  const [drawerView, setDrawerView] = useState<"submit" | "list">(initialView);
  const [prompt, setPrompt] = useState("");
  const [cardTitle, setCardTitle] = useState("");
  const [departmentScope, setDepartmentScope] = useState<SupermarketDepartmentScope>(() =>
    defaultDepartmentForTab(currentTab),
  );
  const [category, setCategory] = useState<FeedbackCategory>("ui_polish");
  const [isCustomCategory, setIsCustomCategory] = useState(false);
  const [customCategory, setCustomCategory] = useState("");
  const [priority, setPriority] = useState<FeedbackPriority>("normal");
  const [promptHeightPx, setPromptHeightPx] = useState<number | null>(null);
  const promptTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [submitSuccessItem, setSubmitSuccessItem] = useState<FeedbackItemDto | null>(null);

  const [items, setItems] = useState<FeedbackItemDto[]>([]);
  const [summary, setSummary] = useState<FeedbackSummaryDto | null>(null);
  const [loadingList, setLoadingList] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [mineOnly, setMineOnly] = useState(false);

  const [triageDrafts, setTriageDrafts] = useState<Record<string, TriageDraft>>({});
  const [busyItemId, setBusyItemId] = useState<string | null>(null);

  const [viewport, setViewport] = useState<{ width: number; height: number }>(() => ({
    width: typeof window !== "undefined" ? window.innerWidth : 1280,
    height: typeof window !== "undefined" ? window.innerHeight : 720,
  }));

  useEffect(() => {
    setDepartmentScope(defaultDepartmentForTab(currentTab));
  }, [currentTab]);

  useEffect(() => {
    if (!open) return;
    setDrawerView(initialView);
    const handleResize = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    };
    handleResize();
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, [initialView, open]);

  const loadSubmissions = useCallback(
    async (signal?: AbortSignal) => {
      setLoadingList(true);
      setListError(null);
      try {
        const params = new URLSearchParams();
        if (statusFilter) params.set("status", statusFilter);
        if (searchQuery.trim()) params.set("q", searchQuery.trim());
        if (canTriage && mineOnly) params.set("mine", "true");
        const qs = params.toString();
        const data = await apiGet<FeedbackListResponseDto>(
          `/api/v1/feedback${qs ? `?${qs}` : ""}`,
          signal,
        );
        const list = data.items ?? data.opinions ?? [];
        setItems(list);
        setSummary(data.summary ?? data.counts ?? null);
        setTriageDrafts((prev) => {
          const next = { ...prev };
          for (const item of list) {
            next[item.id] = {
              status: item.status,
              priority: item.priority,
              triage_note: item.triage_note ?? "",
            };
          }
          return next;
        });
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          setListError(err instanceof Error ? err.message : "Failed loading feedback submissions");
        }
      } finally {
        setLoadingList(false);
      }
    },
    [canTriage, mineOnly, searchQuery, statusFilter],
  );

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void loadSubmissions(controller.signal);
    return () => controller.abort();
  }, [loadSubmissions, open]);

  const viewportLabel = `${viewport.width}x${viewport.height}`;
  const capturedRoute = useMemo(() => {
    const cleanTab = currentTab || "overview";
    return `?tab=${encodeURIComponent(cleanTab)}`;
  }, [currentTab]);

  const handleSubmit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (submitting) return;

    const trimmedPrompt = prompt.trim();
    if (!trimmedPrompt) {
      setValidationError("Please enter feedback, bug steps, or a retail workflow suggestion.");
      return;
    }

    const trimmedCustomTag = customCategory.trim();
    if (isCustomCategory) {
      if (!trimmedCustomTag) {
        setValidationError("Enter a short custom category tag (under 30 characters).");
        return;
      }
      if (trimmedCustomTag.length >= 30) {
        setValidationError("Custom category tag must be less than 30 characters.");
        return;
      }
    }

    setValidationError(null);
    setSubmitting(true);
    try {
      const clientMeta: Record<string, unknown> = {
        platform:
          typeof navigator !== "undefined" && navigator.platform ? navigator.platform : "web",
        language:
          typeof navigator !== "undefined" && navigator.language ? navigator.language : "en",
        ...(isCustomCategory ? { custom_category: trimmedCustomTag } : {}),
      };

      const res = await apiPost<{ opinion: FeedbackItemDto; item: FeedbackItemDto }>(
        "/api/v1/feedback",
        {
          title: cardTitle.trim() ? cardTitle.trim() : null,
          prompt: trimmedPrompt,
          full_prompt: trimmedPrompt,
          category: isCustomCategory ? "opinion" : category,
          priority,
          source_view: currentTab,
          source_route: capturedRoute,
          department_scope: departmentScope,
          viewport: viewportLabel,
          client_meta_json: clientMeta,
        },
      );

      const created = res.item ?? res.opinion;
      setSubmitSuccessItem(created);
      setPrompt("");
      setCardTitle("");
      if (isCustomCategory) setCustomCategory("");
      try {
        playSoundEvent("task_created");
      } catch {
        // ignore audio errors in headless environments
      }
      void loadSubmissions();
    } catch (err) {
      setValidationError(err instanceof Error ? err.message : "Failed submitting feedback");
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveTriage = async (itemId: string) => {
    if (!canTriage || busyItemId) return;
    const draft = triageDrafts[itemId];
    if (!draft) return;

    setBusyItemId(itemId);
    setListError(null);
    try {
      const res = await apiPatch<{ opinion: FeedbackItemDto; item: FeedbackItemDto }>(
        `/api/v1/feedback/${encodeURIComponent(itemId)}`,
        {
          status: draft.status,
          priority: draft.priority,
          triage_note: draft.triage_note.trim() ? draft.triage_note.trim() : null,
        },
      );
      const updated = res.item ?? res.opinion;
      setItems((prev) => prev.map((it) => (it.id === itemId ? updated : it)));
    } catch (err) {
      setListError(err instanceof Error ? err.message : "Failed saving triage update");
    } finally {
      setBusyItemId(null);
    }
  };

  const handleDeleteItem = async (itemId: string) => {
    if (busyItemId) return;
    setBusyItemId(itemId);
    setListError(null);
    try {
      await apiDelete(`/api/v1/feedback/${encodeURIComponent(itemId)}`);
      setItems((prev) => prev.filter((it) => it.id !== itemId));
      setSummary((prev) => (prev ? { ...prev, total: Math.max(0, prev.total - 1) } : prev));
    } catch (err) {
      setListError(err instanceof Error ? err.message : "Failed deleting feedback item");
    } finally {
      setBusyItemId(null);
    }
  };

  const handleResizePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startY = event.clientY;
    const measured =
      promptTextareaRef.current?.getBoundingClientRect().height || promptHeightPx || 220;
    const baseHeight = Math.max(
      MIN_PROMPT_HEIGHT_PX,
      Math.min(MAX_PROMPT_HEIGHT_PX, Math.round(measured)),
    );
    setPromptHeightPx(baseHeight);

    const onMove = (moveEvent: PointerEvent) => {
      const next = Math.max(
        MIN_PROMPT_HEIGHT_PX,
        Math.min(MAX_PROMPT_HEIGHT_PX, Math.round(baseHeight + (moveEvent.clientY - startY))),
      );
      setPromptHeightPx(next);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp, { once: true });
  };

  const handleResizeKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    const current =
      promptHeightPx ??
      Math.round(promptTextareaRef.current?.getBoundingClientRect().height || 220);
    const delta = event.key === "ArrowDown" ? 24 : -24;
    setPromptHeightPx(
      Math.max(MIN_PROMPT_HEIGHT_PX, Math.min(MAX_PROMPT_HEIGHT_PX, current + delta)),
    );
  };

  const handleTextareaKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      void handleSubmit();
    }
  };

  const totalCount = summary?.total ?? items.length;

  return (
    <SlideDrawer
      open={open}
      onClose={onClose}
      labelledBy={titleId}
      initialFocusRef={promptTextareaRef}
      className="pm-feedback-drawer"
    >
      <header className="pm-hermes-header pm-feedback-header">
        <div style={{ minWidth: 0, display: "grid", gap: "2px" }}>
          <h2 id={titleId} style={{ margin: 0, fontSize: "17px", color: "var(--pm-text, var(--ink-primary))" }}>
            Store Feedback &amp; QA Vault
          </h2>
          <span className="pm-eyebrow" style={{ marginBottom: 0 }}>
            SupermarketOS · {departmentScope}
          </span>
        </div>

        <button
          type="button"
          className="pm-icon-button"
          aria-label="Close Feedback drawer"
          onClick={onClose}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </header>

      <div className="pm-feedback-tabs" role="tablist" aria-label="Feedback drawer views">
        <button
          type="button"
          role="tab"
          aria-selected={drawerView === "submit"}
          className={`pm-feedback-tab-btn${drawerView === "submit" ? " is-active" : ""}`}
          onClick={() => setDrawerView("submit")}
        >
          Submit Feedback
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={drawerView === "list"}
          className={`pm-feedback-tab-btn${drawerView === "list" ? " is-active" : ""}`}
          onClick={() => setDrawerView("list")}
        >
          {canTriage ? `All Feedback & Triage (${totalCount})` : `My Submissions (${totalCount})`}
        </button>
      </div>

      <div className="pm-feedback-body">
        {drawerView === "submit" ? (
          <form className="pm-feedback-form" onSubmit={(e) => void handleSubmit(e)}>
            <div className="pm-field pm-field-wide pm-feedback-prompt-field">
              <label htmlFor={promptInputId}>
                <span>Prompt / Feedback Details</span>
              </label>
              <textarea
                ref={promptTextareaRef}
                id={promptInputId}
                data-feedback-prompt="true"
                className="pm-feedback-prompt-textarea"
                rows={8}
                style={
                  promptHeightPx !== null
                    ? { height: `${promptHeightPx}px`, flex: "none" }
                    : undefined
                }
                value={prompt}
                onChange={(event) => {
                  setPrompt(event.target.value);
                  setValidationError(null);
                }}
                onKeyDown={handleTextareaKeyDown}
                placeholder="Describe a POS issue, FEFO batch workflow idea, AP variance note, or UI polish request… (Ctrl+Enter to submit)"
              />
              <div
                role="slider"
                aria-orientation="vertical"
                aria-label="Resize prompt input height"
                aria-valuemin={MIN_PROMPT_HEIGHT_PX}
                aria-valuemax={MAX_PROMPT_HEIGHT_PX}
                aria-valuenow={promptHeightPx ?? 220}
                tabIndex={0}
                className="pm-feedback-resize-handle"
                title="Drag or press Up/Down arrows to adjust height"
                onPointerDown={handleResizePointerDown}
                onKeyDown={handleResizeKeyDown}
              />
            </div>

            <div className="pm-form-grid">
              <label className="pm-field" htmlFor={departmentSelectId}>
                <span>Department / View Scope</span>
                <select
                  id={departmentSelectId}
                  value={departmentScope}
                  onChange={(event) =>
                    setDepartmentScope(event.target.value as SupermarketDepartmentScope)
                  }
                >
                  {SUPERMARKET_DEPARTMENTS.map((dept) => (
                    <option key={dept} value={dept}>
                      {dept}
                    </option>
                  ))}
                </select>
              </label>

              <label className="pm-field" htmlFor={cardTitleInputId}>
                <span>Title (optional)</span>
                <input
                  id={cardTitleInputId}
                  type="text"
                  value={cardTitle}
                  maxLength={90}
                  onChange={(event) => setCardTitle(event.target.value)}
                  placeholder="Auto-generated from first line if blank"
                />
              </label>
            </div>

            <div className="pm-feedback-section">
              <span className="pm-feedback-label">Category</span>
              <div className="pm-pill-group" role="group" aria-label="Feedback category">
                {CATEGORY_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={!isCustomCategory && category === opt.value}
                    className={`pm-pill-option${!isCustomCategory && category === opt.value ? " is-active" : ""}`}
                    onClick={() => {
                      setIsCustomCategory(false);
                      setCategory(opt.value);
                      setValidationError(null);
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
                <button
                  type="button"
                  aria-pressed={isCustomCategory}
                  className={`pm-pill-option${isCustomCategory ? " is-active" : ""}`}
                  onClick={() => {
                    setIsCustomCategory(true);
                    setValidationError(null);
                  }}
                >
                  Custom
                </button>
              </div>
              {isCustomCategory && (
                <div className="pm-feedback-custom-tag-row">
                  <input
                    id={customCategoryInputId}
                    type="text"
                    aria-label="Custom category tag"
                    maxLength={MAX_CUSTOM_CATEGORY_LEN}
                    value={customCategory}
                    onChange={(event) => {
                      setCustomCategory(event.target.value.slice(0, MAX_CUSTOM_CATEGORY_LEN));
                      setValidationError(null);
                    }}
                    placeholder="Write a short tag (under 30 chars)…"
                  />
                  <span className="pm-feedback-custom-counter">
                    {customCategory.length}/{MAX_CUSTOM_CATEGORY_LEN}
                  </span>
                </div>
              )}
            </div>

            <div className="pm-feedback-section">
              <span className="pm-feedback-label">Priority</span>
              <div className="pm-pill-group" role="group" aria-label="Feedback priority">
                {PRIORITY_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={priority === opt.value}
                    className={`pm-pill-option${priority === opt.value ? " is-active" : ""}`}
                    onClick={() => setPriority(opt.value)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {validationError && (
              <p className="pm-inline-error" role="alert" style={{ margin: 0 }}>
                {validationError}
              </p>
            )}

            <div className="pm-feedback-submit-row">
              <span className="pm-feedback-hint">
                View: <code>{currentTab}</code> · Ctrl+Enter to submit
              </span>
              <div style={{ display: "flex", gap: "8px" }}>
                <button type="button" className="pm-button pm-button-quiet" onClick={onClose}>
                  Cancel
                </button>
                <button
                  type="submit"
                  className="pm-button pm-button-primary"
                  disabled={submitting}
                >
                  <MessageSquarePlus size={14} aria-hidden="true" />
                  <span>{submitting ? "Submitting…" : "Submit Feedback"}</span>
                </button>
              </div>
            </div>

            {submitSuccessItem && (
              <div className="pm-feedback-confirm-bubble" role="status" data-testid="feedback-submit-confirmation">
                <div className="pm-feedback-confirm-top">
                  <span className="pm-badge-pill">Feedback Saved</span>
                  <span className="pm-feedback-confirm-time">
                    {submitSuccessItem.department_scope ?? departmentScope}
                  </span>
                </div>
                <strong className="pm-feedback-confirm-title">{submitSuccessItem.title}</strong>
                <p className="pm-feedback-confirm-summary">{submitSuccessItem.prompt_summary}</p>
                <div className="pm-feedback-confirm-actions">
                  <button
                    type="button"
                    className="pm-button pm-button-secondary pm-button-small"
                    onClick={() => setDrawerView("list")}
                  >
                    {canTriage ? "Open Triage Queue" : "View My Submissions"}
                  </button>
                </div>
              </div>
            )}
          </form>
        ) : (
          <div style={{ display: "grid", gap: "12px" }}>
            <div className="pm-feedback-vault-toolbar">
              <label className="pm-field" htmlFor={searchInputId} style={{ flex: "1 1 180px" }}>
                <span className="pm-visually-hidden">Search feedback</span>
                <input
                  id={searchInputId}
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search title, note, department…"
                />
              </label>

              <label className="pm-field" htmlFor={statusFilterId} style={{ minWidth: "130px" }}>
                <span className="pm-visually-hidden">Filter by status</span>
                <select
                  id={statusFilterId}
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                >
                  <option value="">All Statuses</option>
                  {TRIAGE_STATUS_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>

              {canTriage && (
                <button
                  type="button"
                  aria-pressed={mineOnly}
                  className={`pm-pill-option${mineOnly ? " is-active" : ""}`}
                  onClick={() => setMineOnly((m) => !m)}
                >
                  Mine Only
                </button>
              )}

              <button
                type="button"
                className="pm-button pm-button-small"
                aria-label="Refresh feedback list"
                onClick={() => void loadSubmissions()}
                disabled={loadingList}
              >
                <RefreshCw size={13} aria-hidden="true" />
              </button>
            </div>

            <div className="pm-feedback-hint" style={{ display: "flex", alignItems: "center", gap: "6px" }}>
              {canTriage ? (
                <>
                  <ShieldCheck size={14} aria-hidden="true" />
                  <span>Manager &amp; Owner triage controls enabled.</span>
                </>
              ) : (
                <span>Showing your own submissions. Store managers &amp; owners triage requests.</span>
              )}
            </div>

            {listError && (
              <p className="pm-inline-error" role="alert" style={{ margin: 0 }}>
                {listError}
              </p>
            )}

            {loadingList && items.length === 0 ? (
              <p className="pm-feedback-hint">Loading feedback submissions…</p>
            ) : items.length === 0 ? (
              <p className="pm-feedback-hint">No feedback submissions match the current filter.</p>
            ) : (
              <div style={{ display: "grid", gap: "10px" }}>
                {items.map((item) => {
                  const draft = triageDrafts[item.id] ?? {
                    status: item.status,
                    priority: item.priority,
                    triage_note: item.triage_note ?? "",
                  };
                  const canDelete = canTriage || item.status === "open";
                  return (
                    <article
                      key={item.id}
                      className="pm-feedback-vault-card"
                      data-testid={`feedback-item-${item.id}`}
                    >
                      <div className="pm-feedback-confirm-top">
                        <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center" }}>
                          <span className="pm-badge-pill">{item.status}</span>
                          <span className="pm-vault-badge">{item.priority}</span>
                          <span className="pm-vault-badge">{item.category}</span>
                          {item.department_scope && (
                            <span className="pm-vault-route-chip">{item.department_scope}</span>
                          )}
                        </div>
                        <span className="pm-feedback-confirm-time">
                          {formatDateTime(item.created_at)}
                        </span>
                      </div>

                      <strong className="pm-feedback-confirm-title">{item.title}</strong>
                      <p className="pm-feedback-confirm-summary">{item.prompt}</p>
                      <div className="pm-feedback-hint">
                        By {item.author_name} ({item.author_role})
                        {item.source_view ? ` · View: ${item.source_view}` : ""}
                      </div>

                      {item.triage_note && !canTriage && (
                        <div className="pm-vault-triage-note">
                          <strong>Manager Triage Note:</strong> {item.triage_note}
                        </div>
                      )}

                      {canTriage && (
                        <div className="pm-feedback-triage-grid" data-testid={`feedback-triage-controls-${item.id}`}>
                          <div className="pm-feedback-triage-row">
                            <label className="pm-field">
                              <span>Status</span>
                              <select
                                aria-label={`Status for ${item.title}`}
                                value={draft.status}
                                onChange={(e) =>
                                  setTriageDrafts((prev) => ({
                                    ...prev,
                                    [item.id]: {
                                      ...draft,
                                      status: e.target.value as FeedbackStatus,
                                    },
                                  }))
                                }
                              >
                                {TRIAGE_STATUS_OPTIONS.map((opt) => (
                                  <option key={opt.value} value={opt.value}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                            </label>

                            <label className="pm-field">
                              <span>Priority</span>
                              <select
                                aria-label={`Priority for ${item.title}`}
                                value={draft.priority}
                                onChange={(e) =>
                                  setTriageDrafts((prev) => ({
                                    ...prev,
                                    [item.id]: {
                                      ...draft,
                                      priority: e.target.value as FeedbackPriority,
                                    },
                                  }))
                                }
                              >
                                {PRIORITY_OPTIONS.map((opt) => (
                                  <option key={opt.value} value={opt.value}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                            </label>
                          </div>

                          <label className="pm-field">
                            <span>Triage Note</span>
                            <input
                              type="text"
                              aria-label={`Triage note for ${item.title}`}
                              value={draft.triage_note}
                              maxLength={1000}
                              onChange={(e) =>
                                setTriageDrafts((prev) => ({
                                  ...prev,
                                  [item.id]: {
                                    ...draft,
                                    triage_note: e.target.value,
                                  },
                                }))
                              }
                              placeholder="Optional resolution or triage note…"
                            />
                          </label>

                          <div style={{ display: "flex", gap: "8px", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap" }}>
                            <button
                              type="button"
                              className="pm-button pm-button-primary pm-button-small"
                              disabled={busyItemId !== null}
                              onClick={() => void handleSaveTriage(item.id)}
                            >
                              {busyItemId === item.id ? "Saving…" : "Save Triage"}
                            </button>

                            {canDelete && (
                              <ConfirmActionButton
                                label={
                                  <>
                                    <Trash2 size={12} aria-hidden="true" /> Delete
                                  </>
                                }
                                confirmLabel="Confirm Delete"
                                className="pm-button pm-button-small"
                                confirmClassName="btn btn-danger btn-sm"
                                disabled={busyItemId !== null}
                                onConfirm={() => handleDeleteItem(item.id)}
                              />
                            )}
                          </div>
                        </div>
                      )}

                      {!canTriage && canDelete && (
                        <div style={{ display: "flex", justifyContent: "flex-end" }}>
                          <ConfirmActionButton
                            label={
                              <>
                                <Trash2 size={12} aria-hidden="true" /> Withdraw Open Item
                              </>
                            }
                            confirmLabel="Confirm Withdraw"
                            className="pm-button pm-button-small"
                            confirmClassName="btn btn-danger btn-sm"
                            disabled={busyItemId !== null}
                            onConfirm={() => handleDeleteItem(item.id)}
                          />
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </SlideDrawer>
  );
}
