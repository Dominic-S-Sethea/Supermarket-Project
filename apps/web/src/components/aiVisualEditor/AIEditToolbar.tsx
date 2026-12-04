import { Sparkles } from "lucide-react";
import { useAIVisualEditor } from "../../hooks/useAIVisualEditor";

export function AIEditTopbarButton() {
  const { enabled, canEdit, isOpen, toggleEditor, overrides } = useAIVisualEditor();
  if (!enabled || !canEdit) return null;

  const overrideCount = Object.keys(overrides).length;

  return (
    <button
      type="button"
      data-ai-editor-ui="true"
      data-testid="ai-visual-editor-trigger"
      className={`pm-ai-edit-trigger${isOpen ? " is-active" : ""}`}
      onClick={toggleEditor}
      aria-pressed={isOpen}
      title="Edit UI components with AI (Alt+E)"
    >
      <Sparkles size={14} aria-hidden="true" />
      <span>Edit with AI</span>
      {isOpen ? (
        <span className="pm-ai-edit-pulse" aria-hidden="true" />
      ) : overrideCount > 0 ? (
        <span
          style={{
            fontSize: "10px",
            padding: "1px 6px",
            borderRadius: "999px",
            background: "color-mix(in srgb, var(--pm-accent, var(--accent-primary)) 20%, transparent)",
          }}
        >
          {overrideCount}
        </span>
      ) : null}
    </button>
  );
}

export function AIEditFloatingBar() {
  const {
    canEdit,
    isOpen,
    interactionMode,
    setInteractionMode,
    executionMode,
    setExecutionMode,
    selectedComponentId,
    selectedDefinition,
    closeEditor,
  } = useAIVisualEditor();

  if (!canEdit || !isOpen) return null;

  return (
    <div
      data-ai-editor-ui="true"
      data-testid="ai-visual-editor-floating-bar"
      className="pm-ai-floating-bar"
      role="toolbar"
      aria-label="Edit with AI controls"
    >
      <strong style={{ padding: "0 6px", fontSize: "11.5px" }}>
        {selectedDefinition ? selectedDefinition.label : "Click any UI block"}
      </strong>
      <span style={{ opacity: 0.4 }}>|</span>
      <button
        type="button"
        className={`pm-ai-mode-btn${interactionMode === "select" ? " is-active" : ""}`}
        onClick={() => setInteractionMode("select")}
      >
        Select
      </button>
      <button
        type="button"
        className={`pm-ai-mode-btn${interactionMode === "annotate" ? " is-active" : ""}`}
        disabled={!selectedComponentId}
        onClick={() => setInteractionMode("annotate")}
        title={selectedComponentId ? "Draw annotations on selected component" : "Select a component first"}
      >
        Annotate
      </button>
      <button
        type="button"
        className={`pm-ai-mode-btn${interactionMode === "browse" ? " is-active" : ""}`}
        onClick={() => setInteractionMode("browse")}
        title="Interact with store controls normally while keeping panel open"
      >
        Browse
      </button>
      <span style={{ opacity: 0.4 }}>|</span>
      <button
        type="button"
        className={`pm-ai-mode-btn${executionMode === "auto_apply" ? " is-active" : ""}`}
        onClick={() =>
          setExecutionMode(
            executionMode === "preview_approve" ? "auto_apply" : "preview_approve",
          )
        }
        title="Toggle execution mode: Preview & Approve vs Auto-Apply + Ctrl+Z Undo"
      >
        {executionMode === "auto_apply" ? "Auto-Apply" : "Preview"}
      </button>
      <button
        type="button"
        className="pm-ai-mode-btn"
        onClick={closeEditor}
        aria-label="Exit Edit with AI"
        title="Exit Edit with AI (Esc)"
      >
        Exit
      </button>
    </div>
  );
}
