import { useOptionalUndo } from "../../hooks/useUndo";

export function UndoToastHUD() {
  const undoCtx = useOptionalUndo();
  const lastFeedback = undoCtx?.lastFeedback ?? null;

  if (!lastFeedback || lastFeedback.type === "action") {
    return null;
  }

  return (
    <aside
      className="pm-undo-hud"
      aria-label="Undo and Redo confirmation"
    >
      <div
        role="status"
        aria-live="polite"
        className="pm-undo-hud-pill"
        data-feedback-type={lastFeedback.type}
      >
        <span>{lastFeedback.type === "undo" ? "↶ " : "↷ "}</span>
        <span className="pm-undo-hud-text">{lastFeedback.message}</span>
      </div>
    </aside>
  );
}
