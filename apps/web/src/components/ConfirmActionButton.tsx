import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from "react";

/**
 * Accessible inline two-step confirmation button to prevent accidental single-click
 * execution of irreversible operations (PO cancel, FEFO write-off, user deactivation, etc.).
 * Preserves keyboard focus across trigger <-> confirm/cancel transitions and supports Escape dismissal (FE-15).
 */
export function ConfirmActionButton({
  id,
  label,
  confirmLabel = "Confirm",
  ariaLabel,
  confirmAriaLabel,
  className = "btn btn-sm",
  confirmClassName = "btn btn-danger btn-sm",
  style,
  disabled = false,
  onConfirm,
}: {
  id?: string;
  label: ReactNode;
  confirmLabel?: string;
  ariaLabel?: string;
  confirmAriaLabel?: string;
  className?: string;
  confirmClassName?: string;
  style?: CSSProperties;
  disabled?: boolean;
  onConfirm: () => void | Promise<void>;
}) {
  const [confirming, setConfirming] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const confirmBtnRef = useRef<HTMLButtonElement>(null);
  const groupRef = useRef<HTMLSpanElement>(null);
  const restoreFocusOnExitRef = useRef(false);

  useEffect(() => {
    if (!confirming) {
      if (restoreFocusOnExitRef.current) {
        restoreFocusOnExitRef.current = false;
        triggerRef.current?.focus();
      }
      return;
    }
    confirmBtnRef.current?.focus();
    const timer = window.setTimeout(() => {
      if (groupRef.current && groupRef.current.contains(document.activeElement)) {
        restoreFocusOnExitRef.current = true;
      }
      setConfirming(false);
    }, 6_000);
    return () => window.clearTimeout(timer);
  }, [confirming]);

  const handleConfirmGroupKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      restoreFocusOnExitRef.current = true;
      setConfirming(false);
    }
  };

  if (confirming) {
    return (
      <span
        ref={groupRef}
        style={{ display: "inline-flex", gap: 4, alignItems: "center" }}
      >
        <button
          ref={confirmBtnRef}
          id={id ? `${id}-confirm` : undefined}
          type="button"
          className={confirmClassName}
          aria-label={confirmAriaLabel ?? (ariaLabel ? `Confirm ${ariaLabel}` : confirmLabel)}
          disabled={disabled}
          onKeyDown={handleConfirmGroupKeyDown}
          onClick={() => {
            restoreFocusOnExitRef.current = false;
            setConfirming(false);
            void onConfirm();
          }}
        >
          {confirmLabel}
        </button>
        <button
          type="button"
          className="btn btn-sm"
          disabled={disabled}
          onKeyDown={handleConfirmGroupKeyDown}
          onClick={() => {
            restoreFocusOnExitRef.current = true;
            setConfirming(false);
          }}
        >
          Cancel
        </button>
      </span>
    );
  }

  return (
    <button
      ref={triggerRef}
      id={id}
      type="button"
      className={className}
      aria-label={ariaLabel}
      style={style}
      disabled={disabled}
      onClick={() => setConfirming(true)}
    >
      {label}
    </button>
  );
}
