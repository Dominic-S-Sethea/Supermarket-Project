import type { CSSProperties } from "react";

export interface GuidedCursorProps {
  x: number;
  y: number;
  isClicking: boolean;
  visible: boolean;
}

export function GuidedCursor({ x, y, isClicking, visible }: GuidedCursorProps) {
  if (!visible) return null;

  const wrapperStyle: CSSProperties = {
    position: "fixed",
    top: 0,
    left: 0,
    transform: `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`,
    transition: "transform 280ms var(--pm-spring, cubic-bezier(0.16, 1, 0.3, 1))",
    pointerEvents: "none",
    zIndex: 1210,
    display: "inline-flex",
    alignItems: "flex-start",
    gap: "6px",
  };

  return (
    <div
      data-testid="guided-tutorial-cursor"
      aria-hidden="true"
      style={wrapperStyle}
    >
      {isClicking ? (
        <span
          data-testid="guided-cursor-ripple"
          style={{
            position: "absolute",
            top: "-14px",
            left: "-14px",
            width: "28px",
            height: "28px",
            borderRadius: "999px",
            border: "2px solid var(--pm-accent, var(--accent-primary))",
            background: "var(--pm-accent-soft, var(--accent-primary-soft))",
            boxShadow: "0 0 0 6px var(--pm-accent-glow, rgba(84, 200, 255, 0.2))",
            pointerEvents: "none",
          }}
        />
      ) : null}

      <svg
        width="24"
        height="24"
        viewBox="0 0 24 24"
        fill="none"
        style={{
          filter: "drop-shadow(0 4px 10px rgba(0, 0, 0, 0.45))",
          transform: isClicking ? "scale(0.9)" : "scale(1)",
          transition: "transform 120ms ease",
        }}
      >
        <path
          d="M4 3L11.5 20L14.2 13.8L20.5 11.2L4 3Z"
          fill="var(--pm-accent, var(--accent-primary))"
          stroke="var(--pm-canvas, var(--bg-canvas))"
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
      </svg>

      <span
        style={{
          marginTop: "12px",
          padding: "2px 8px",
          borderRadius: "999px",
          background: "var(--pm-accent, var(--accent-primary))",
          color: "var(--pm-accent-ink, var(--ink-on-accent))",
          border: "1px solid var(--pm-border-strong, var(--border-strong))",
          boxShadow: "var(--pm-shadow, var(--shadow-sm))",
          fontSize: "10.5px",
          fontWeight: 700,
          letterSpacing: "0.04em",
          textTransform: "uppercase",
          whiteSpace: "nowrap",
        }}
      >
        Guide
      </span>
    </div>
  );
}
