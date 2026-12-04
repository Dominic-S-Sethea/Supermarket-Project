import { useEffect, useRef, type CSSProperties, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { trackUxEvent } from "../lib/uxTracker";

const FOCUSABLE_SELECTOR = [
  'a[href]:not([tabindex="-1"])',
  'button:not(:disabled):not([tabindex="-1"])',
  'input:not(:disabled):not([type="hidden"]):not([tabindex="-1"])',
  'select:not(:disabled):not([tabindex="-1"])',
  'textarea:not(:disabled):not([tabindex="-1"])',
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

interface OverlayEntry {
  id: symbol;
  overlay: HTMLElement | null;
  lockScroll: boolean;
}

let initialBodyOverflow = "";
let scrollLockCount = 0;
const overlayEntries: OverlayEntry[] = [];

interface BackgroundRestoreEntry {
  el: HTMLElement & { inert?: boolean };
  prevInert: boolean;
  prevAriaHidden: string | null;
}

const lockedBackgrounds = new Map<HTMLElement, BackgroundRestoreEntry>();

function isManagedOverlayElement(el: HTMLElement): boolean {
  return (
    el.dataset.supermarketDialogOverlay === "true" ||
    el.dataset.supermarketPopoverOverlay === "true"
  );
}

function unlockAllBackgrounds() {
  for (const entry of lockedBackgrounds.values()) {
    entry.el.inert = entry.prevInert;
    if (entry.prevAriaHidden === null) {
      entry.el.removeAttribute("aria-hidden");
    } else {
      entry.el.setAttribute("aria-hidden", entry.prevAriaHidden);
    }
  }
  lockedBackgrounds.clear();
}

function syncStackedOverlayInert() {
  if (typeof document === "undefined") return;
  if (overlayEntries.length === 0) {
    unlockAllBackgrounds();
    return;
  }
  for (const child of Array.from(document.body.children)) {
    if (!(child instanceof HTMLElement)) continue;
    if (isManagedOverlayElement(child)) continue;
    if (!lockedBackgrounds.has(child)) {
      const target = child as HTMLElement & { inert?: boolean };
      lockedBackgrounds.set(child, {
        el: target,
        prevInert: Boolean(target.inert),
        prevAriaHidden: target.getAttribute("aria-hidden"),
      });
      target.inert = true;
      target.setAttribute("aria-hidden", "true");
    }
  }
  const topIdx = overlayEntries.length - 1;
  overlayEntries.forEach((entry, idx) => {
    const overlay = entry.overlay as (HTMLElement & { inert?: boolean }) | null;
    if (!overlay) return;
    if (idx === topIdx) {
      overlay.inert = false;
      overlay.removeAttribute("aria-hidden");
    } else {
      overlay.inert = true;
      overlay.setAttribute("aria-hidden", "true");
    }
  });
}

export function registerOverlayLock(
  id: symbol,
  overlay: HTMLElement | null,
  options: { lockScroll?: boolean } = {},
): void {
  const lockScroll = Boolean(options.lockScroll);
  if (lockScroll && typeof document !== "undefined" && document.body) {
    if (scrollLockCount === 0) {
      initialBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
    }
    scrollLockCount += 1;
  }
  overlayEntries.push({ id, overlay, lockScroll });
  syncStackedOverlayInert();
}

export function unregisterOverlayLock(id: symbol): void {
  const stackIdx = overlayEntries.findIndex((d) => d.id === id);
  if (stackIdx >= 0) {
    const [removed] = overlayEntries.splice(stackIdx, 1);
    if (removed?.lockScroll && scrollLockCount > 0) {
      scrollLockCount -= 1;
      if (scrollLockCount === 0 && typeof document !== "undefined" && document.body) {
        document.body.style.overflow = initialBodyOverflow;
      }
    }
  }
  syncStackedOverlayInert();
}

export function isTopOverlayLock(id: symbol): boolean {
  return overlayEntries[overlayEntries.length - 1]?.id === id;
}

function isElementVisible(el: HTMLElement): boolean {
  if (el.hidden || el.getAttribute("aria-hidden") === "true") return false;
  if (el.closest("[hidden], [aria-hidden='true'], [inert]")) return false;
  if (typeof window !== "undefined" && typeof window.getComputedStyle === "function") {
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") return false;
  }
  return true;
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(isElementVisible);
}

interface DialogBaseProps {
  open: boolean;
  onClose: () => void;
  labelledBy?: string;
  ariaLabel?: string;
  describedBy?: string;
  initialFocusRef?: RefObject<HTMLElement | null>;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}

function AccessibleDialogSurface({
  open,
  onClose,
  labelledBy,
  ariaLabel,
  describedBy,
  initialFocusRef,
  overlayClassName,
  surfaceClassName,
  style,
  children,
}: DialogBaseProps & { overlayClassName: string; surfaceClassName: string }) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  const initialFocusRefLatest = useRef(initialFocusRef);
  const backdropMouseDownRef = useRef(false);
  const openedAtRef = useRef<number | null>(null);
  const labelledByRef = useRef(labelledBy);
  const ariaLabelRef = useRef(ariaLabel);
  onCloseRef.current = onClose;
  initialFocusRefLatest.current = initialFocusRef;
  labelledByRef.current = labelledBy;
  ariaLabelRef.current = ariaLabel;

  useEffect(() => {
    if (!open) return;

    openedAtRef.current = Date.now();
    const dialogId = Symbol("accessible-dialog");
    const overlayEl = overlayRef.current;

    const emitAbandonIfElapsed = () => {
      const openedAt = openedAtRef.current;
      if (openedAt === null) return;
      const elapsed = Date.now() - openedAt;
      if (elapsed < 1500) return;
      const targetId = labelledByRef.current || "dialog";
      const targetLabel = ariaLabelRef.current || labelledByRef.current || "Dialog";
      trackUxEvent({
        eventType: "flow_abandoned",
        targetId,
        targetLabel,
        durationMs: Math.min(3_600_000, elapsed),
      });
    };

    const previouslyFocused =
      typeof document !== "undefined" && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    registerOverlayLock(dialogId, overlayEl, { lockScroll: true });

    const focusTimer = window.setTimeout(() => {
      const container = surfaceRef.current;
      if (!container) return;
      if (container.contains(document.activeElement)) return;
      const preferred = initialFocusRefLatest.current?.current;
      if (
        preferred &&
        container.contains(preferred) &&
        !preferred.hasAttribute("disabled") &&
        isElementVisible(preferred)
      ) {
        preferred.focus();
        return;
      }
      const focusables = getFocusableElements(container);
      if (focusables.length > 0) {
        focusables[0].focus();
      } else {
        container.focus();
      }
    }, 0);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isTopOverlayLock(dialogId)) return;

      if (e.key === "Escape") {
        e.stopPropagation();
        emitAbandonIfElapsed();
        onCloseRef.current();
        return;
      }

      if (e.key === "Tab") {
        const container = surfaceRef.current;
        if (!container) return;
        const focusables = getFocusableElements(container);
        if (focusables.length === 0) {
          e.preventDefault();
          container.focus();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;

        if (e.shiftKey) {
          if (!active || active === first || !container.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else if (!active || active === last || !container.contains(active)) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    const handleOverlayMouseDown = (e: MouseEvent) => {
      backdropMouseDownRef.current = e.target === backdropRef.current;
    };
    const handleOverlayClick = (e: MouseEvent) => {
      if (e.target === backdropRef.current && backdropMouseDownRef.current) {
        backdropMouseDownRef.current = false;
        emitAbandonIfElapsed();
        onCloseRef.current();
      } else {
        backdropMouseDownRef.current = false;
      }
    };

    overlayEl?.addEventListener("mousedown", handleOverlayMouseDown);
    overlayEl?.addEventListener("click", handleOverlayClick);
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      openedAtRef.current = null;
      window.clearTimeout(focusTimer);
      overlayEl?.removeEventListener("mousedown", handleOverlayMouseDown);
      overlayEl?.removeEventListener("click", handleOverlayClick);
      document.removeEventListener("keydown", handleKeyDown);
      unregisterOverlayLock(dialogId);
      if (previouslyFocused && typeof previouslyFocused.focus === "function" && previouslyFocused.isConnected) {
        previouslyFocused.focus();
        if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
          window.requestAnimationFrame(() => {
            if (
              overlayEntries.length === 0 &&
              previouslyFocused.isConnected &&
              (!document.activeElement ||
                document.activeElement === document.body ||
                document.activeElement === document.documentElement)
            ) {
              previouslyFocused.focus();
            }
          });
        }
      }
    };
  }, [open]);

  if (!open) return null;

  const dialogNode = (
    <div
      ref={overlayRef}
      data-supermarket-dialog-overlay="true"
      className={overlayClassName}
    >
      <div
        ref={backdropRef}
        className="overlay-backdrop"
        aria-hidden="true"
      />
      <div
        ref={surfaceRef}
        className={surfaceClassName}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-label={!labelledBy ? ariaLabel : undefined}
        aria-describedby={describedBy}
        tabIndex={-1}
        style={style}
      >
        {children}
      </div>
    </div>
  );

  if (typeof document !== "undefined" && document.body) {
    return createPortal(dialogNode, document.body);
  }
  return dialogNode;
}

export function ModalDialog({ className, ...props }: DialogBaseProps) {
  return (
    <AccessibleDialogSurface
      {...props}
      overlayClassName="overlay centered"
      surfaceClassName={className ? `modal ${className}` : "modal"}
    />
  );
}

export function SlideDrawer({ className, ...props }: DialogBaseProps) {
  return (
    <AccessibleDialogSurface
      {...props}
      overlayClassName="overlay"
      surfaceClassName={className ? `drawer ${className}` : "drawer"}
    />
  );
}
