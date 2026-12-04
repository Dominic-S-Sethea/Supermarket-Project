import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { UserRole } from "@supermarket/shared/dtos";
import { useOptionalUndo } from "./useUndo";
import { visualEditorApi } from "../services/aiVisualEditor/visualEditorApi";
import type {
  ActiveComponentOverride,
  AnnotationItem,
  ComponentPropsMap,
  EditableComponentDefinition,
  EditorInteractionMode,
  ExecutionMode,
  ProposalGenerationMode,
  VisualEditProposalRecord,
  VisualEditRevisionRecord,
  VisualEditScope,
  VisualEditSessionRecord,
} from "../types/aiVisualEditor";
import "../components/aiVisualEditor/AIVisualEditor.css";

const PROTECTED_POS_PREFIXES = ["pos.", "pos_", "checkout.", "checkout_", "payment.", "payment_"];

export function isProtectedPosTarget(componentId: string): boolean {
  const lower = componentId.trim().toLowerCase();
  if (lower === "pos" || lower === "checkout") return true;
  return PROTECTED_POS_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

export function getAiComponentId(el: Element | null): string | null {
  if (!el) return null;
  const val = el.getAttribute("data-ai-component") ?? el.getAttribute("data-ai-component-id");
  if (!val) return null;
  return isProtectedPosTarget(val) ? null : val;
}

export function queryAiComponentElements(root: ParentNode = document): HTMLElement[] {
  return Array.from(
    root.querySelectorAll<HTMLElement>("[data-ai-component], [data-ai-component-id]"),
  );
}

export function findAiComponentElement(
  componentId: string,
  root: ParentNode = document,
): HTMLElement | null {
  const escaped =
    typeof CSS !== "undefined" && typeof CSS.escape === "function"
      ? CSS.escape(componentId)
      : componentId.replace(/["\\]/g, "\\$&");
  return root.querySelector<HTMLElement>(
    `[data-ai-component="${escaped}"], [data-ai-component-id="${escaped}"]`,
  );
}

export interface AIVisualEditorContextValue {
  enabled: boolean;
  canEdit: boolean;
  isOwner: boolean;
  isOpen: boolean;
  activeTab: string;
  interactionMode: EditorInteractionMode;
  executionMode: ExecutionMode;
  aiSourceMode: ProposalGenerationMode;
  components: EditableComponentDefinition[];
  overrides: Record<string, ActiveComponentOverride>;
  hoveredComponentId: string | null;
  selectedComponentId: string | null;
  selectedDefinition: EditableComponentDefinition | null;
  selectedParentId: string | null;
  scope: VisualEditScope;
  annotations: AnnotationItem[];
  activeSession: VisualEditSessionRecord | null;
  activeProposal: VisualEditProposalRecord | null;
  previewMode: "before" | "after";
  revisions: VisualEditRevisionRecord[];
  promptDraft: string;
  loading: boolean;
  applying: boolean;
  error: string | null;
  statusBanner: string | null;
  openEditor: (initialComponentId?: string) => void;
  closeEditor: () => void;
  toggleEditor: () => void;
  setInteractionMode: (mode: EditorInteractionMode) => void;
  setExecutionMode: (mode: ExecutionMode) => void;
  setAiSourceMode: (mode: ProposalGenerationMode) => void;
  setHoveredComponentId: (id: string | null) => void;
  selectComponent: (id: string) => void;
  selectParentComponent: () => void;
  setScope: (scope: VisualEditScope) => void;
  setPromptDraft: (value: string) => void;
  addAnnotation: (item: AnnotationItem) => void;
  undoAnnotation: () => void;
  clearAnnotations: () => void;
  setPreviewMode: (mode: "before" | "after") => void;
  submitPrompt: (overridePrompt?: string) => Promise<void>;
  refineWithPrompt: (followUpPrompt: string) => Promise<void>;
  applyCurrentProposal: () => Promise<void>;
  discardCurrentProposal: () => Promise<void>;
  rollbackToRevision: (revisionId: string) => Promise<void>;
  resetSelectedComponent: () => Promise<void>;
}

const AIVisualEditorContext = createContext<AIVisualEditorContextValue | null>(null);

const STYLE_VAR_CLEANUP = [
  "--pm-ai-padding",
  "--pm-ai-gap",
  "--pm-ai-radius",
  "--pm-ai-font-scale",
  "--pm-ai-accent",
  "--pm-ai-bg-tint",
  "--pm-ai-bar-height",
  "--pm-ai-sidebar-width",
  "--pm-ai-card-min-width",
];

const DATA_ATTR_CLEANUP = [
  "data-ai-overridden",
  "data-ai-padding-set",
  "data-ai-gap-set",
  "data-ai-radius-set",
  "data-ai-font-scale-set",
  "data-ai-bg-tint-set",
  "data-ai-sidebar-width-set",
  "data-ai-card-min-width-set",
  "data-ai-bar-height-set",
  "data-ai-density",
  "data-ai-surface",
  "data-ai-border",
  "data-ai-emphasis",
  "data-ai-sticky",
  "data-ai-striped",
  "data-ai-show-icons",
  "data-ai-label-pos",
];

function applyPropsToElement(
  el: HTMLElement,
  props: ComponentPropsMap | null,
  definition?: EditableComponentDefinition | null,
): void {
  if (!props && !el.hasAttribute("data-ai-overridden")) {
    return;
  }
  for (const cssVar of STYLE_VAR_CLEANUP) {
    el.style.removeProperty(cssVar);
  }
  for (const attr of DATA_ATTR_CLEANUP) {
    el.removeAttribute(attr);
  }
  if (!props) return;

  const defaults: Record<string, string | number | boolean> = {};
  if (definition) {
    for (const p of definition.properties) {
      defaults[p.key] = p.defaultValue;
    }
  }

  let hasAny = false;
  const changed = (key: string): boolean => {
    const val = props[key];
    if (val === undefined || val === "") return false;
    return definition ? val !== defaults[key] : true;
  };

  if (changed("padding") && typeof props.padding === "number") {
    el.style.setProperty("--pm-ai-padding", `${props.padding}px`);
    el.setAttribute("data-ai-padding-set", "true");
    hasAny = true;
  }
  if (changed("gap") && typeof props.gap === "number") {
    el.style.setProperty("--pm-ai-gap", `${props.gap}px`);
    el.setAttribute("data-ai-gap-set", "true");
    hasAny = true;
  }
  if (changed("borderRadius") && typeof props.borderRadius === "number") {
    el.style.setProperty("--pm-ai-radius", `${props.borderRadius}px`);
    el.setAttribute("data-ai-radius-set", "true");
    hasAny = true;
  }
  if (changed("fontScale") && typeof props.fontScale === "number") {
    el.style.setProperty("--pm-ai-font-scale", String(props.fontScale));
    el.setAttribute("data-ai-font-scale-set", "true");
    hasAny = true;
  }
  if (changed("accentColor") && typeof props.accentColor === "string") {
    el.style.setProperty("--pm-ai-accent", props.accentColor);
    hasAny = true;
  }
  if (changed("backgroundTint") && typeof props.backgroundTint === "string") {
    el.style.setProperty("--pm-ai-bg-tint", props.backgroundTint);
    el.setAttribute("data-ai-bg-tint-set", "true");
    hasAny = true;
  }
  if (changed("progressBarHeight") && typeof props.progressBarHeight === "number") {
    el.style.setProperty("--pm-ai-bar-height", `${props.progressBarHeight}px`);
    el.setAttribute("data-ai-bar-height-set", "true");
    hasAny = true;
  }
  if (changed("sidebarWidth") && typeof props.sidebarWidth === "number") {
    el.style.setProperty("--pm-ai-sidebar-width", `${props.sidebarWidth}px`);
    el.setAttribute("data-ai-sidebar-width-set", "true");
    hasAny = true;
  }
  if (changed("cardMinWidth") && typeof props.cardMinWidth === "number") {
    el.style.setProperty("--pm-ai-card-min-width", `${props.cardMinWidth}px`);
    el.setAttribute("data-ai-card-min-width-set", "true");
    hasAny = true;
  }
  if (changed("density") && typeof props.density === "string") {
    el.setAttribute("data-ai-density", props.density);
    hasAny = true;
  }
  if (changed("surfaceStyle") && typeof props.surfaceStyle === "string") {
    el.setAttribute("data-ai-surface", props.surfaceStyle);
    hasAny = true;
  }
  if (changed("borderStyle") && typeof props.borderStyle === "string") {
    el.setAttribute("data-ai-border", props.borderStyle);
    hasAny = true;
  }
  if (changed("emphasis") && typeof props.emphasis === "string") {
    el.setAttribute("data-ai-emphasis", props.emphasis);
    hasAny = true;
  }
  if (changed("headerSticky") && typeof props.headerSticky === "boolean") {
    el.setAttribute("data-ai-sticky", String(props.headerSticky));
    hasAny = true;
  }
  if (changed("stripedRows") && typeof props.stripedRows === "boolean") {
    el.setAttribute("data-ai-striped", String(props.stripedRows));
    hasAny = true;
  }
  if (changed("showIcons") && typeof props.showIcons === "boolean") {
    el.setAttribute("data-ai-show-icons", String(props.showIcons));
    hasAny = true;
  }
  if (changed("labelPosition") && typeof props.labelPosition === "string") {
    el.setAttribute("data-ai-label-pos", props.labelPosition);
    hasAny = true;
  }

  if (hasAny) {
    el.setAttribute("data-ai-overridden", "true");
  }
}

export interface AIVisualEditorProviderProps {
  children: ReactNode;
  userId?: string | null;
  userRole?: UserRole | string | null;
  activeTab?: string;
}

export function AIVisualEditorProvider({
  children,
  userId,
  userRole,
  activeTab = "overview",
}: AIVisualEditorProviderProps) {
  const undoCtx = useOptionalUndo();
  const isOwner = userRole === "owner";
  const canEdit = Boolean(userId) && isOwner;

  const [enabled, setEnabled] = useState(true);
  const [isOpen, setIsOpen] = useState(false);
  const [interactionMode, setInteractionMode] = useState<EditorInteractionMode>("select");
  const [executionMode, setExecutionMode] = useState<ExecutionMode>("preview_approve");
  const [aiSourceMode, setAiSourceMode] = useState<ProposalGenerationMode>("auto");

  const [components, setComponents] = useState<EditableComponentDefinition[]>([]);
  const [overrides, setOverrides] = useState<Record<string, ActiveComponentOverride>>({});
  const [hoveredComponentId, setHoveredComponentId] = useState<string | null>(null);
  const [selectedComponentId, setSelectedComponentId] = useState<string | null>(null);
  const [selectedParentId, setSelectedParentId] = useState<string | null>(null);
  const [scope, setScope] = useState<VisualEditScope>("component");
  const [annotations, setAnnotations] = useState<AnnotationItem[]>([]);
  const [activeSession, setActiveSession] = useState<VisualEditSessionRecord | null>(null);
  const [activeProposal, setActiveProposal] = useState<VisualEditProposalRecord | null>(null);
  const [previewMode, setPreviewMode] = useState<"before" | "after">("after");
  const [revisions, setRevisions] = useState<VisualEditRevisionRecord[]>([]);
  const [promptDraft, setPromptDraft] = useState("");
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);

  const componentMap = useMemo(
    () => new Map(components.map((c) => [c.componentId, c])),
    [components],
  );

  const selectedDefinition = useMemo(
    () => (selectedComponentId ? componentMap.get(selectedComponentId) ?? null : null),
    [componentMap, selectedComponentId],
  );

  // All authenticated roles load active overrides read-only; owners also load component schemas.
  useEffect(() => {
    if (!userId) {
      setComponents([]);
      setOverrides({});
      setIsOpen(false);
      setActiveProposal(null);
      setActiveSession(null);
      setSelectedComponentId(null);
      setHoveredComponentId(null);
      return;
    }

    const controller = new AbortController();
    let cancelled = false;

    if (isOwner) {
      void visualEditorApi
        .getComponents(controller.signal)
        .then((data) => {
          if (cancelled) return;
          setEnabled(true);
          setComponents(Array.isArray(data.components) ? data.components : []);
          setOverrides(data.overrides ?? {});
        })
        .catch((err) => {
          if (cancelled || (err as Error).name === "AbortError") return;
          const status = (err as { status?: number })?.status;
          if (status === 404) {
            setEnabled(false);
          }
        });
    } else {
      setIsOpen(false);
      void visualEditorApi
        .getOverrides(controller.signal)
        .then((data) => {
          if (cancelled) return;
          setEnabled(true);
          setComponents([]);
          setOverrides(data.overrides ?? {});
        })
        .catch((err) => {
          if (cancelled || (err as Error).name === "AbortError") return;
          const status = (err as { status?: number })?.status;
          if (status === 404) {
            setEnabled(false);
          }
        });
    }

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [isOwner, userId]);

  const syncAllDomOverrides = useCallback(() => {
    if (typeof document === "undefined") return;
    const elements = queryAiComponentElements(document);
    elements.forEach((el) => {
      const cid = getAiComponentId(el);
      if (!cid) {
        applyPropsToElement(el, null, null);
        return;
      }
      const def = componentMap.get(cid) ?? null;

      if (
        canEdit &&
        isOpen &&
        activeProposal &&
        activeProposal.component_id === cid &&
        activeProposal.status === "proposed"
      ) {
        const previewProps =
          previewMode === "after" ? activeProposal.after_props : activeProposal.before_props;
        applyPropsToElement(el, previewProps, def);
        return;
      }

      const saved = (overrides ?? {})[cid];
      applyPropsToElement(el, saved ? saved.props : null, def);
    });
  }, [activeProposal, canEdit, componentMap, isOpen, overrides, previewMode]);

  const hasActiveVisualOverrides = useMemo(
    () =>
      Object.keys(overrides ?? {}).length > 0 ||
      Boolean(canEdit && isOpen && activeProposal && activeProposal.status === "proposed"),
    [activeProposal, canEdit, isOpen, overrides],
  );

  useEffect(() => {
    syncAllDomOverrides();
    if (
      !hasActiveVisualOverrides ||
      typeof document === "undefined" ||
      typeof MutationObserver === "undefined"
    ) {
      return;
    }
    let rafId: number | null = null;
    const scheduleSync = () => {
      if (rafId !== null) return;
      if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          syncAllDomOverrides();
        });
      } else {
        syncAllDomOverrides();
      }
    };
    const isTargetAttrElement = (el: Element): boolean =>
      el.hasAttribute("data-ai-component") ||
      el.hasAttribute("data-ai-component-id") ||
      el.hasAttribute("data-ai-editable");

    const mutationTouchesEditable = (records: MutationRecord[]): boolean => {
      for (const rec of records) {
        if (
          rec.target instanceof Element &&
          (isTargetAttrElement(rec.target) ||
            rec.target.closest("[data-ai-component], [data-ai-component-id], [data-ai-editable]") !==
              null)
        ) {
          return true;
        }
        for (const node of Array.from(rec.addedNodes)) {
          if (
            node instanceof Element &&
            (isTargetAttrElement(node) ||
              node.querySelector("[data-ai-component], [data-ai-component-id], [data-ai-editable]") !==
                null)
          ) {
            return true;
          }
        }
      }
      return false;
    };
    const observer = new MutationObserver((records) => {
      if (mutationTouchesEditable(records)) {
        scheduleSync();
      }
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
    });
    return () => {
      observer.disconnect();
      if (
        rafId !== null &&
        typeof window !== "undefined" &&
        typeof window.cancelAnimationFrame === "function"
      ) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [activeTab, hasActiveVisualOverrides, syncAllDomOverrides]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const active = canEdit && isOpen && interactionMode === "select";
    document.body.classList.toggle("pm-ai-edit-selecting", active);
    return () => document.body.classList.remove("pm-ai-edit-selecting");
  }, [canEdit, interactionMode, isOpen]);

  const revisionsReqSeqRef = useRef(0);
  const refreshRevisions = useCallback(async (componentId: string) => {
    if (!canEdit) return;
    const seq = ++revisionsReqSeqRef.current;
    try {
      const data = await visualEditorApi.listRevisions(componentId);
      if (seq === revisionsReqSeqRef.current) {
        setRevisions(Array.isArray(data.revisions) ? data.revisions : []);
      }
    } catch {
      if (seq === revisionsReqSeqRef.current) {
        setRevisions([]);
      }
    }
  }, [canEdit]);

  const selectComponent = useCallback(
    (id: string) => {
      if (!canEdit || isProtectedPosTarget(id)) return;
      setSelectedComponentId(id);
      setError(null);
      setStatusBanner(null);
      setAnnotations([]);
      setActiveProposal((prev) => (prev && prev.component_id === id ? prev : null));
      if (typeof document !== "undefined") {
        const el = findAiComponentElement(id, document);
        const parentEl =
          el?.parentElement?.closest<HTMLElement>("[data-ai-component], [data-ai-component-id]") ??
          null;
        setSelectedParentId(getAiComponentId(parentEl));
      }
      if (interactionMode === "browse") {
        setInteractionMode("select");
      }
      void refreshRevisions(id);
    },
    [canEdit, interactionMode, refreshRevisions],
  );

  const selectParentComponent = useCallback(() => {
    if (selectedParentId) {
      selectComponent(selectedParentId);
    }
  }, [selectComponent, selectedParentId]);

  const openEditor = useCallback(
    (initialComponentId?: string) => {
      if (!enabled || !canEdit) return;
      setIsOpen(true);
      setInteractionMode("select");
      setError(null);
      if (initialComponentId) {
        selectComponent(initialComponentId);
      }
    },
    [canEdit, enabled, selectComponent],
  );

  const closeEditor = useCallback(() => {
    setIsOpen(false);
    setHoveredComponentId(null);
    setAnnotations([]);
    setError(null);
    setStatusBanner(null);
  }, []);

  const toggleEditor = useCallback(() => {
    if (!canEdit) return;
    if (isOpen) closeEditor();
    else openEditor();
  }, [canEdit, closeEditor, isOpen, openEditor]);

  useEffect(() => {
    if (!canEdit) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.altKey && event.key.toLowerCase() === "e") {
        event.preventDefault();
        toggleEditor();
        return;
      }
      if (!isOpen) return;
      if (event.key === "Escape") {
        if (interactionMode === "annotate") {
          setInteractionMode("select");
        } else {
          closeEditor();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [canEdit, closeEditor, interactionMode, isOpen, toggleEditor]);

  const applyProposalInternal = useCallback(
    async (proposal: VisualEditProposalRecord, descriptionPrefix?: string) => {
      if (!canEdit) return;
      setApplying(true);
      setError(null);
      try {
        const res = await visualEditorApi.applyProposal(
          proposal.proposal_id,
          proposal.base_revision,
        );
        setOverrides(res.overrides ?? {});
        setActiveProposal(null);
        setActiveSession(null);
        setAnnotations([]);
        setStatusBanner(descriptionPrefix ?? `Applied: ${proposal.summary}`);
        void refreshRevisions(proposal.component_id);

        const prevId = res.previousRevisionId ?? `default:${proposal.component_id}`;
        const appliedId = res.revision.revision_id;
        undoCtx?.pushAction({
          description: `AI Visual Edit: ${proposal.component_id}`,
          category: "general",
          undo: async () => {
            const rolled = await visualEditorApi.rollbackRevision(prevId);
            setOverrides(rolled.overrides ?? {});
            void refreshRevisions(proposal.component_id);
          },
          redo: async () => {
            const redone = await visualEditorApi.rollbackRevision(appliedId);
            setOverrides(redone.overrides ?? {});
            void refreshRevisions(proposal.component_id);
          },
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to apply visual edit");
      } finally {
        setApplying(false);
      }
    },
    [canEdit, refreshRevisions, undoCtx],
  );

  const submitPrompt = useCallback(
    async (overridePrompt?: string) => {
      if (!canEdit) return;
      if (!selectedComponentId) {
        setError("Select a component on the page first.");
        return;
      }
      const text = (overridePrompt ?? promptDraft).trim();
      if (!text) {
        setError("Describe the visual change you want to make.");
        return;
      }

      setLoading(true);
      setError(null);
      setStatusBanner(null);

      try {
        const route = `/?tab=${encodeURIComponent(activeTab)}`;
        const res = await visualEditorApi.propose({
          componentId: selectedComponentId,
          route,
          scope,
          prompt: text,
          annotations,
          mode: aiSourceMode,
        });
        setActiveSession(res.session);
        setActiveProposal(res.proposal);
        setPreviewMode("after");
        if (interactionMode === "annotate") {
          setInteractionMode("select");
        }

        if (
          executionMode === "auto_apply" &&
          res.proposal.status === "proposed" &&
          res.proposal.edit_type === "config" &&
          res.proposal.operations.length > 0
        ) {
          await applyProposalInternal(
            res.proposal,
            `Auto-applied (${res.proposal.summary}).`,
          );
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not generate visual edit proposal");
      } finally {
        setLoading(false);
      }
    },
    [
      activeTab,
      aiSourceMode,
      annotations,
      applyProposalInternal,
      canEdit,
      executionMode,
      interactionMode,
      promptDraft,
      scope,
      selectedComponentId,
    ],
  );

  const refineWithPrompt = useCallback(
    async (followUpPrompt: string) => {
      if (!canEdit || !activeProposal) return;
      const text = followUpPrompt.trim();
      if (!text) return;
      setLoading(true);
      setError(null);
      try {
        const res = await visualEditorApi.refineProposal(activeProposal.proposal_id, {
          prompt: text,
          annotations,
          mode: aiSourceMode,
        });
        setActiveProposal(res.proposal);
        setPreviewMode("after");
        if (
          executionMode === "auto_apply" &&
          res.proposal.status === "proposed" &&
          res.proposal.edit_type === "config" &&
          res.proposal.operations.length > 0
        ) {
          await applyProposalInternal(res.proposal, "Auto-applied refinement.");
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to refine proposal");
      } finally {
        setLoading(false);
      }
    },
    [activeProposal, aiSourceMode, annotations, applyProposalInternal, canEdit, executionMode],
  );

  const applyCurrentProposal = useCallback(async () => {
    if (!canEdit || !activeProposal) return;
    await applyProposalInternal(activeProposal);
  }, [activeProposal, applyProposalInternal, canEdit]);

  const discardCurrentProposal = useCallback(async () => {
    if (!canEdit || !activeProposal) return;
    setLoading(true);
    setError(null);
    try {
      await visualEditorApi.discardProposal(activeProposal.proposal_id);
      setActiveProposal(null);
      setActiveSession(null);
      setStatusBanner("Draft proposal discarded.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to discard proposal");
    } finally {
      setLoading(false);
    }
  }, [activeProposal, canEdit]);

  const rollbackToRevision = useCallback(
    async (revisionId: string) => {
      if (!canEdit) return;
      setApplying(true);
      setError(null);
      try {
        const res = await visualEditorApi.rollbackRevision(revisionId);
        setOverrides(res.overrides ?? {});
        setActiveProposal(null);
        setStatusBanner(res.revision.summary || "Rolled back revision.");
        if (selectedComponentId) {
          void refreshRevisions(selectedComponentId);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to roll back revision");
      } finally {
        setApplying(false);
      }
    },
    [canEdit, refreshRevisions, selectedComponentId],
  );

  const resetSelectedComponent = useCallback(async () => {
    if (!canEdit || !selectedComponentId) return;
    setApplying(true);
    setError(null);
    try {
      const res = await visualEditorApi.resetComponent(selectedComponentId);
      setOverrides(res.overrides ?? {});
      setActiveProposal(null);
      setAnnotations([]);
      setStatusBanner("Restored component to store default styling.");
      void refreshRevisions(selectedComponentId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reset component");
    } finally {
      setApplying(false);
    }
  }, [canEdit, refreshRevisions, selectedComponentId]);

  const addAnnotation = useCallback(
    (item: AnnotationItem) => setAnnotations((prev) => [...prev.slice(-23), item]),
    [],
  );
  const undoAnnotation = useCallback(
    () => setAnnotations((prev) => prev.slice(0, -1)),
    [],
  );
  const clearAnnotations = useCallback(() => setAnnotations([]), []);

  const value = useMemo<AIVisualEditorContextValue>(
    () => ({
      enabled,
      canEdit,
      isOwner,
      isOpen: canEdit && isOpen,
      activeTab,
      interactionMode,
      executionMode,
      aiSourceMode,
      components,
      overrides,
      hoveredComponentId,
      selectedComponentId,
      selectedDefinition,
      selectedParentId,
      scope,
      annotations,
      activeSession,
      activeProposal,
      previewMode,
      revisions,
      promptDraft,
      loading,
      applying,
      error,
      statusBanner,
      openEditor,
      closeEditor,
      toggleEditor,
      setInteractionMode,
      setExecutionMode,
      setAiSourceMode,
      setHoveredComponentId,
      selectComponent,
      selectParentComponent,
      setScope,
      setPromptDraft,
      addAnnotation,
      undoAnnotation,
      clearAnnotations,
      setPreviewMode,
      submitPrompt,
      refineWithPrompt,
      applyCurrentProposal,
      discardCurrentProposal,
      rollbackToRevision,
      resetSelectedComponent,
    }),
    [
      activeProposal,
      activeSession,
      activeTab,
      aiSourceMode,
      annotations,
      applyCurrentProposal,
      applying,
      canEdit,
      clearAnnotations,
      closeEditor,
      components,
      discardCurrentProposal,
      enabled,
      error,
      executionMode,
      hoveredComponentId,
      interactionMode,
      isOpen,
      isOwner,
      loading,
      openEditor,
      overrides,
      previewMode,
      promptDraft,
      refineWithPrompt,
      resetSelectedComponent,
      revisions,
      rollbackToRevision,
      scope,
      selectedComponentId,
      selectedDefinition,
      selectedParentId,
      selectComponent,
      selectParentComponent,
      statusBanner,
      submitPrompt,
      toggleEditor,
      undoAnnotation,
      addAnnotation,
    ],
  );

  return (
    <AIVisualEditorContext.Provider value={value}>
      {children}
    </AIVisualEditorContext.Provider>
  );
}

export function useAIVisualEditor(): AIVisualEditorContextValue {
  const ctx = useContext(AIVisualEditorContext);
  if (!ctx) {
    throw new Error("useAIVisualEditor must be used inside <AIVisualEditorProvider>");
  }
  return ctx;
}

export function useOptionalAIVisualEditor(): AIVisualEditorContextValue | null {
  return useContext(AIVisualEditorContext);
}
