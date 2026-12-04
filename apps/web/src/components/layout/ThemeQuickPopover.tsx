import { useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { ArrowRight, ChevronDown, Sparkles, X } from "lucide-react";
import { THEME_PRESETS, isLightColor, useTheme } from "../../theme/ThemeProvider";
import {
  isTopOverlayLock,
  registerOverlayLock,
  unregisterOverlayLock,
} from "../AccessibleDialog";
import { ThemeColorEditor } from "../theme/ThemeColorEditor";

export interface ThemeQuickPopoverProps {
  open?: boolean;
  onClose: () => void;
  onOpenAppearance?: () => void;
}

const FOCUSABLE_SELECTOR = [
  'button:not(:disabled):not([tabindex="-1"])',
  'input:not(:disabled):not([type="hidden"]):not([tabindex="-1"])',
  'select:not(:disabled):not([tabindex="-1"])',
  '[href]:not([tabindex="-1"])',
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

export function ThemeQuickPopover({
  open = true,
  onClose,
  onOpenAppearance,
}: ThemeQuickPopoverProps) {
  const {
    theme,
    primaryColor,
    secondaryColor,
    themeColors,
    setTheme,
  } = useTheme();

  const [themeOpen, setThemeOpen] = useState(false);
  const [colorOpen, setColorOpen] = useState(false);
  const [themeMounted, setThemeMounted] = useState(false);
  const [colorMounted, setColorMounted] = useState(false);
  const [colorDirty, setColorDirty] = useState(false);
  const [dismissNote, setDismissNote] = useState(false);

  const overlayRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const firstTriggerRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;

    const previouslyFocused =
      typeof document !== "undefined" && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    const overlayId = Symbol("theme-quick-popover");
    registerOverlayLock(overlayId, overlayRef.current, { lockScroll: false });

    const focusTimer = window.setTimeout(() => {
      firstTriggerRef.current?.focus();
    }, 0);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (!isTopOverlayLock(overlayId)) return;
      const container = panelRef.current;
      if (!container) return;

      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }

      if (event.key === "Tab") {
        const focusables = Array.from(
          container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
        ).filter(
          (el) =>
            !el.hasAttribute("disabled") &&
            el.getAttribute("aria-hidden") !== "true" &&
            !el.closest("[hidden], [aria-hidden='true'], [inert]"),
        );
        if (focusables.length === 0) {
          event.preventDefault();
          container.focus();
          return;
        }
        const first = focusables[0]!;
        const last = focusables[focusables.length - 1]!;
        const active = document.activeElement as HTMLElement | null;
        if (event.shiftKey) {
          if (!active || active === first || !container.contains(active)) {
            event.preventDefault();
            last.focus();
          }
        } else if (!active || active === last || !container.contains(active)) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener("keydown", handleKeyDown);
      unregisterOverlayLock(overlayId);
      if (previouslyFocused && previouslyFocused.isConnected) {
        previouslyFocused.focus();
      }
    };
  }, [open]);

  if (!open) return null;

  const activePreset =
    THEME_PRESETS.find((item) => item.id === theme) ?? THEME_PRESETS[0]!;

  const handleBackdropClick = () => {
    if (colorDirty) {
      setDismissNote(true);
      return;
    }
    onClose();
  };

  const handleOpenAppearance = () => {
    onClose();
    if (onOpenAppearance) {
      onOpenAppearance();
    } else if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("smos:navigate-appearance"));
    }
  };

  const popoverNode = (
    <div ref={overlayRef} data-supermarket-popover-overlay="true">
      <div
        className="pm-popover-backdrop"
        aria-hidden="true"
        onClick={handleBackdropClick}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label="Appearance settings"
        tabIndex={-1}
        className="pm-theme-menu"
        style={{
          position: "fixed",
          top: 64,
          zIndex: 81,
          margin: 0,
          padding: 0,
          color: "var(--pm-text)",
          maxHeight: "min(90dvh, calc(100vh - 84px))",
        }}
      >
        <header className="pm-menu-header">
          <div>
            <h2>Appearance</h2>
          </div>

          <button
            type="button"
            className="pm-icon-button"
            onClick={onClose}
            aria-label="Close appearance settings"
          >
            <X size={15} aria-hidden="true" />
          </button>
        </header>

        {/* Slow-motion drop-down 1: Theme selector */}
        <div className={`pm-popover-section${themeOpen ? " is-open" : ""}`}>
          <button
            ref={firstTriggerRef}
            type="button"
            className="pm-popover-trigger"
            aria-expanded={themeOpen}
            onClick={() => {
              const next = !themeOpen;
              setThemeOpen(next);
              if (next) setThemeMounted(true);
            }}
          >
            <span className="pm-popover-trigger-left">
              <span
                className="pm-popover-swatch-dot"
                style={{
                  background: `linear-gradient(135deg, ${primaryColor} 0%, ${secondaryColor} 100%)`,
                }}
              />
              <span>Theme · {activePreset.name}</span>
            </span>
            <span
              className="pm-slow-dropdown-chevron"
              style={{ width: 26, height: 26 }}
              aria-hidden="true"
            >
              <ChevronDown size={14} />
            </span>
          </button>

          <div
            aria-hidden={!themeOpen}
            inert={themeOpen ? undefined : true}
            className={`pm-slow-dropdown-drawer${themeOpen ? " is-open" : ""}`}
          >
            <div className="pm-slow-dropdown-inner">
              {themeMounted ? (
                <div
                  className="pm-theme-preset-list"
                  style={{ maxHeight: 300, overflowY: "auto" }}
                >
                {THEME_PRESETS.map((preset) => {
                  const savedOverride = themeColors[preset.id];
                  const effectivePrimary =
                    savedOverride?.primary ?? preset.primaryColor;
                  const effectiveSecondary =
                    savedOverride?.secondary ?? preset.accent;
                  const isSwatchLight = savedOverride?.primary
                    ? isLightColor(effectivePrimary)
                    : Boolean(preset.isLight);
                  const hasCustom = Boolean(
                    savedOverride?.primary || savedOverride?.secondary,
                  );

                  return (
                    <button
                      type="button"
                      key={preset.id}
                      aria-pressed={theme === preset.id}
                      className={`pm-theme-preset${
                        theme === preset.id ? " is-selected" : ""
                      }`}
                      onClick={() => setTheme(preset.id)}
                    >
                      <span
                        className={`pm-theme-preview${isSwatchLight ? " is-light" : ""}`}
                        style={
                          {
                            "--preview-accent": effectiveSecondary,
                            ...(savedOverride?.primary
                              ? { background: effectivePrimary }
                              : {}),
                          } as CSSProperties
                        }
                      >
                        <i />
                        <i />
                        <i style={{ background: effectiveSecondary }} />
                      </span>

                      <span>
                        <strong
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 6,
                          }}
                        >
                          <span>{preset.name}</span>
                          {hasCustom ? (
                            <span
                              className="pm-theme-custom-dot"
                              title={`Customized (${effectivePrimary} / ${effectiveSecondary})`}
                              aria-label="Customized colors"
                              style={{ background: effectiveSecondary }}
                            />
                          ) : null}
                        </strong>
                      </span>

                      {theme === preset.id ? (
                        <Sparkles size={13} aria-hidden="true" />
                      ) : null}
                    </button>
                  );
                })}
              </div>
              ) : null}
            </div>
          </div>
        </div>

        {/* Slow-motion drop-down 2: Color selector */}
        <div className={`pm-popover-section${colorOpen ? " is-open" : ""}`}>
          <button
            type="button"
            className="pm-popover-trigger"
            aria-expanded={colorOpen}
            onClick={() => {
              const next = !colorOpen;
              setColorOpen(next);
              if (next) setColorMounted(true);
            }}
          >
            <span className="pm-popover-trigger-left">
              <span
                className="pm-popover-swatch-dot"
                style={{
                  background: `linear-gradient(135deg, ${primaryColor} 50%, ${secondaryColor} 50%)`,
                }}
              />
              <span>
                Colors · {primaryColor} / {secondaryColor}
              </span>
            </span>
            <span
              className="pm-slow-dropdown-chevron"
              style={{ width: 26, height: 26 }}
              aria-hidden="true"
            >
              <ChevronDown size={14} />
            </span>
          </button>

          <div
            aria-hidden={!colorOpen}
            inert={colorOpen ? undefined : true}
            className={`pm-slow-dropdown-drawer${colorOpen ? " is-open" : ""}`}
          >
            <div className="pm-slow-dropdown-inner">
              {colorMounted ? (
                <div style={{ padding: "0 12px 12px" }}>
                  <ThemeColorEditor
                    variant="compact"
                    onDirtyChange={(dirty) => {
                      setColorDirty(dirty);
                      if (!dirty) setDismissNote(false);
                    }}
                  />
                  {dismissNote ? (
                    <div className="pm-color-feedback is-error" role="status">
                      Unapplied color. Press Apply to keep it, or Escape to discard and close.
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>
        </div>

        <div
          className="pm-menu-note"
          style={{
            borderTop: "1px solid var(--pm-border)",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <button
            type="button"
            className="pm-text-button"
            onClick={handleOpenAppearance}
          >
            Open Appearance
            <ArrowRight size={12} aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );

  if (typeof document !== "undefined" && document.body) {
    return createPortal(popoverNode, document.body);
  }
  return popoverNode;
}

export default ThemeQuickPopover;
