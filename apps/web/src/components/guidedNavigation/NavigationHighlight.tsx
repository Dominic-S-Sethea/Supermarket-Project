import type { CSSProperties } from "react";
import type { TargetBox } from "../../services/guidedNavigation/navigationController";

export interface NavigationHighlightProps {
  targetBox: TargetBox | null;
  stepNumber: number;
  totalSteps: number;
  instruction: string;
  destinationName: string;
  fasterTip?: string;
  isCompleted: boolean;
  isPracticeMode: boolean;
  practiceHintVisible: boolean;
}

export function NavigationHighlight({
  targetBox,
  stepNumber,
  totalSteps,
  instruction,
  destinationName,
  fasterTip,
  isCompleted,
  isPracticeMode,
  practiceHintVisible,
}: NavigationHighlightProps) {
  const showSpotlight = Boolean(
    targetBox && (!isPracticeMode || practiceHintVisible || isCompleted),
  );

  const ringStyle: CSSProperties | undefined =
    targetBox && showSpotlight
      ? {
          position: "fixed",
          top: `${Math.max(4, Math.round(targetBox.top - 6))}px`,
          left: `${Math.max(4, Math.round(targetBox.left - 6))}px`,
          width: `${Math.round(targetBox.width + 12)}px`,
          height: `${Math.round(targetBox.height + 12)}px`,
          borderRadius: "var(--pm-radius-sm, 8px)",
          border: isCompleted
            ? "2px solid var(--pm-success, var(--accent-green))"
            : "2px solid var(--pm-accent, var(--accent-primary))",
          boxShadow: isCompleted
            ? "0 0 0 4px rgba(121, 226, 174, 0.28), var(--pm-shadow-float, var(--shadow-md))"
            : "0 0 0 4px var(--pm-accent-glow, rgba(84, 200, 255, 0.25)), var(--pm-shadow-float, var(--shadow-md))",
          pointerEvents: "none",
          zIndex: 1205,
          transition: "all 220ms var(--pm-spring, cubic-bezier(0.16, 1, 0.3, 1))",
        }
      : undefined;

  return (
    <>
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="pm-visually-hidden"
        data-testid="guided-navigation-announcer"
      >
        {`${destinationName}. Step ${stepNumber} of ${totalSteps}: ${instruction}`}
      </div>

      {ringStyle ? (
        <div
          data-testid="guided-navigation-spotlight"
          aria-hidden="true"
          style={ringStyle}
        />
      ) : null}

      <aside
        role="region"
        aria-label="Guided navigation step"
        data-testid="guided-navigation-callout"
        style={{
          position: "fixed",
          top: "72px",
          right: "20px",
          maxWidth: "340px",
          padding: "12px 14px",
          borderRadius: "var(--pm-radius, 14px)",
          background: "var(--pm-glass-strong, var(--bg-surface))",
          border: "1px solid var(--pm-border-strong, var(--border-strong))",
          boxShadow: "var(--pm-shadow-float, var(--shadow-md))",
          color: "var(--pm-text, var(--ink-primary))",
          pointerEvents: "none",
          zIndex: 1208,
          display: "grid",
          gap: "6px",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "8px",
            fontSize: "11px",
            color: "var(--pm-text-muted, var(--ink-muted))",
            fontWeight: 600,
            textTransform: "uppercase",
            letterSpacing: "0.05em",
          }}
        >
          <span>{destinationName}</span>
          <span>
            {isCompleted
              ? "Arrived"
              : isPracticeMode
                ? `Practice ${stepNumber}/${totalSteps}`
                : `Step ${stepNumber}/${totalSteps}`}
          </span>
        </div>

        <strong style={{ fontSize: "13px", lineHeight: 1.4, color: "var(--pm-text, var(--ink-primary))" }}>
          {instruction}
        </strong>

        {isPracticeMode && !isCompleted ? (
          <small style={{ fontSize: "11.5px", color: "var(--pm-text-secondary, var(--ink-secondary))" }}>
            {practiceHintVisible
              ? "Hint: Follow the highlighted ring to complete this step."
              : "Your turn — click the control in the workspace (or click Show Hint below)."}
          </small>
        ) : null}

        {isCompleted && fasterTip ? (
          <small
            data-testid="guided-navigation-faster-tip"
            style={{
              fontSize: "11.5px",
              color: "var(--pm-accent-text, var(--accent-primary-ink))",
              borderTop: "1px solid var(--pm-border, var(--border-hairline))",
              paddingTop: "6px",
            }}
          >
            Tip: {fasterTip}
          </small>
        ) : null}
      </aside>
    </>
  );
}
