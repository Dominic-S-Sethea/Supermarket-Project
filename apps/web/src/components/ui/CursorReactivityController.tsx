import { useEffect, useRef } from "react";
import type { MotionSpeedId } from "../../theme/ThemeProvider";

export interface CursorReactivityControllerProps {
  motionSpeed: MotionSpeedId;
}

const IGNORE_SELECTOR =
  "canvas, .pm-canvas-viewport, .pm-sidebar-resizer, .pm-hermes-resizer, .pm-switch, [data-cursor-ignore='true'], [data-pos-clarity='true'], [data-pos-active='true'], .pm-aive-overlay";

const PANEL_SELECTOR =
  ".pm-glass-panel, .pm-slow-dropdown-panel, .pm-auth-card, .pm-sidebar, .pm-topbar, .pm-slide-drawer, .pm-task-dialog, .pm-command-palette, .pm-theme-menu, .pm-project-switcher-menu, .pm-mywork-dropzone, .pm-kanban-column, .pm-settings-tabs, .pm-settings-card, .pm-state-card, .pm-appearance-rule-card, .pm-resolution-banner, .pm-widget-card, .pm-cap-row, .pm-cap-box, .pm-cap-banner, .pm-ab-panel, .pm-ab-modal, .pm-ab-trace-panel, .pm-ws-rail, .pm-ws-composer-box, .pm-ws-supporting-card, .pm-ws-review-card, .pm-ws-details-drawer, .pm-ws-disambig-card, .panel, .pos-receipt-panel, .login-card";

const TILT_CARD_SELECTOR =
  ".pm-bento-kpi-card, .pm-interactive-tile, .pm-project-item, .pm-appearance-theme-card, .pm-color-swatch-card, .pm-font-card, .pm-metric-card, .pm-kanban-card, .pm-ab-template-card, .pm-brand-mark, .pm-auth-logo-wrap, .kpi-tile, .briefing-bullet, .abc-cell, .did-card, .foundation-bar, .ai-starter-btn:not(:disabled)";

const CONTROL_SELECTOR =
  "button:not(:disabled):not(.pm-switch), a.pm-nav-link, [role='tab'], [role='button']:not([aria-disabled='true']), .pm-focus-row, .pm-review-row, .pm-task-row, .pm-workspace-switcher, .pm-nav-item, .pm-nav-link, .pm-nav-master-trigger, .pm-command-trigger, .pm-theme-menu-trigger, .pm-pill-option, .pm-settings-tab, .pm-search-chip, .pm-ab-lib-item, .pm-ab-trace-step-btn, .pm-ws-rail-item-btn, .pm-ws-continue-item, .quick-sku-btn:not(:disabled), .nav-btn";

const CLICK_RIPPLE_SELECTOR = [
  CONTROL_SELECTOR,
  TILT_CARD_SELECTOR,
  ".pm-slow-dropdown-trigger",
].join(", ");

const SIBLING_PROXIMITY_PX = 140;
const MAX_SIBLINGS_SCANNED = 16;
const MAX_CONCURRENT_RIPPLES = 6;
const RIPPLE_FALLBACK_MS = 950;

function clampNormalized(value: number): number {
  return Math.max(-1, Math.min(1, value));
}

function clearMotionOffsets(el: HTMLElement): void {
  el.style.setProperty("--pm-mag-x", "0");
  el.style.setProperty("--pm-mag-y", "0");
}

function resetElementState(el: HTMLElement): void {
  delete el.dataset.pmCursor;
  clearMotionOffsets(el);
}

function setElementIdle(el: HTMLElement): void {
  el.dataset.pmCursor = "idle";
  clearMotionOffsets(el);
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return Boolean(window.matchMedia("(prefers-reduced-motion: reduce)")?.matches);
}

/**
 * Global, zero-rerender pointer reactivity and click-ripple coordinator.
 * Drives `--pm-cursor-x/y`, `--pm-tilt-x/y`, `--pm-mag-x/y`, and sibling proximity
 * purely via CSS variables + `data-pm-cursor` attributes, automatically pausing in
 * reduced-motion mode or Adaptive POS Clarity Mode.
 */
export function CursorReactivityController({
  motionSpeed,
}: CursorReactivityControllerProps) {
  const fxLayerRef = useRef<HTMLDivElement | null>(null);
  const auraRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (typeof window === "undefined" || typeof document === "undefined") {
      return;
    }

    const rootEl = document.documentElement;
    const prevActive = new Set<HTMLElement>();
    const prevNear = new Set<HTMLElement>();
    const idleElements = new Set<HTMLElement>();
    const rippleTimers = new Set<number>();

    let rafId: number | null = null;
    let pendingPointer: {
      clientX: number;
      clientY: number;
      target: EventTarget | null;
      buttons: number;
    } | null = null;
    let disposed = false;

    const markIdle = (el: HTMLElement) => {
      setElementIdle(el);
      idleElements.add(el);
      if (idleElements.size > 48) {
        const oldest = idleElements.values().next().value;
        if (oldest) {
          idleElements.delete(oldest);
          resetElementState(oldest);
        }
      }
    };

    const clearAllTracked = () => {
      for (const el of prevActive) {
        if (!prevNear.has(el)) resetElementState(el);
      }
      for (const el of prevNear) {
        resetElementState(el);
      }
      for (const el of idleElements) {
        resetElementState(el);
      }
      prevActive.clear();
      prevNear.clear();
      idleElements.clear();
      if (auraRef.current) {
        delete auraRef.current.dataset.pmCursorVisible;
        auraRef.current.style.removeProperty("transform");
      }
      rootEl.style.removeProperty("--pm-global-cursor-x");
      rootEl.style.removeProperty("--pm-global-cursor-y");
    };

    const removeAllRipples = () => {
      const layer = fxLayerRef.current;
      if (!layer) return;
      const hosts = layer.querySelectorAll(".pm-click-ripple-host");
      hosts.forEach((node) => node.remove());
    };

    const mediaQuery =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)")
        : null;

    const isPosClarityRoot = () =>
      rootEl.dataset.posClarity === "true" || rootEl.dataset.posActive === "true";

    const isDisabled = () =>
      disposed ||
      motionSpeed === "reduced" ||
      Boolean(mediaQuery?.matches) ||
      isPosClarityRoot();

    const flushPointerMove = () => {
      rafId = null;
      if (!pendingPointer || isDisabled()) return;

      const { clientX, clientY, target, buttons } = pendingPointer;
      pendingPointer = null;

      const nextActive = new Set<HTMLElement>();
      const nextNear = new Set<HTMLElement>();
      const activeUpdates: Array<{
        el: HTMLElement;
        relX: number;
        relY: number;
        magX: string;
        magY: string;
      }> = [];
      const nearUpdates: Array<{
        el: HTMLElement;
        relX: number;
        relY: number;
      }> = [];

      if (target instanceof Element && !target.closest(IGNORE_SELECTOR)) {
        let node: Element | null = target;
        while (node && node !== document.body && node !== rootEl) {
          if (node instanceof HTMLElement) {
            const isPanel = node.matches(PANEL_SELECTOR);
            const isTilt = node.matches(TILT_CARD_SELECTOR);
            const isControl = node.matches(CONTROL_SELECTOR);

            if (isPanel || isTilt || isControl) {
              const rect = node.getBoundingClientRect();
              if (rect.width > 0 && rect.height > 0) {
                const relX = clientX - rect.left;
                const relY = clientY - rect.top;
                const nx = clampNormalized((relX / rect.width) * 2 - 1);
                const ny = clampNormalized((relY / rect.height) * 2 - 1);

                const applyMag =
                  !isTilt &&
                  isControl &&
                  !isPanel &&
                  buttons === 0 &&
                  rect.width <= 280 &&
                  rect.height <= 72;

                nextActive.add(node);
                activeUpdates.push({
                  el: node,
                  relX,
                  relY,
                  magX: applyMag ? nx.toFixed(3) : "0",
                  magY: applyMag ? ny.toFixed(3) : "0",
                });

                const parentEl: HTMLElement | null = node.parentElement;
                if ((isPanel || isTilt) && parentEl) {
                  const children: HTMLCollection = parentEl.children;
                  const limit = Math.min(children.length, MAX_SIBLINGS_SCANNED);
                  for (let i = 0; i < limit; i++) {
                    const sib: Element | undefined = children[i];
                    if (!(sib instanceof HTMLElement) || sib === node) continue;
                    if (nextActive.has(sib) || nextNear.has(sib)) continue;
                    if (!sib.matches(PANEL_SELECTOR) && !sib.matches(TILT_CARD_SELECTOR)) {
                      continue;
                    }
                    const sRect = sib.getBoundingClientRect();
                    if (sRect.width <= 0 || sRect.height <= 0) continue;
                    const dx = Math.max(sRect.left - clientX, 0, clientX - sRect.right);
                    const dy = Math.max(sRect.top - clientY, 0, clientY - sRect.bottom);
                    if (Math.hypot(dx, dy) <= SIBLING_PROXIMITY_PX) {
                      nextNear.add(sib);
                      nearUpdates.push({
                        el: sib,
                        relX: clientX - sRect.left,
                        relY: clientY - sRect.top,
                      });
                    }
                  }
                }
              }
            }
          }
          node = node.parentElement;
        }
      }

      for (const update of activeUpdates) {
        const { el, relX, relY, magX, magY } = update;
        el.style.setProperty("--pm-cursor-x", `${relX.toFixed(1)}px`);
        el.style.setProperty("--pm-cursor-y", `${relY.toFixed(1)}px`);
        el.dataset.pmCursor = "active";
        el.style.setProperty("--pm-mag-x", magX);
        el.style.setProperty("--pm-mag-y", magY);
        idleElements.delete(el);
      }

      for (const update of nearUpdates) {
        const { el, relX, relY } = update;
        el.style.setProperty("--pm-cursor-x", `${relX.toFixed(1)}px`);
        el.style.setProperty("--pm-cursor-y", `${relY.toFixed(1)}px`);
        el.dataset.pmCursor = "near";
        idleElements.delete(el);
      }

      for (const el of prevActive) {
        if (!nextActive.has(el) && !nextNear.has(el)) {
          markIdle(el);
        }
      }
      for (const el of prevNear) {
        if (!nextActive.has(el) && !nextNear.has(el)) {
          markIdle(el);
        }
      }

      prevActive.clear();
      for (const el of nextActive) prevActive.add(el);
      prevNear.clear();
      for (const el of nextNear) prevNear.add(el);
    };

    const onPointerMove = (event: PointerEvent) => {
      if (isDisabled()) return;
      if (event.pointerType === "touch") return;

      const aura = auraRef.current;
      if (aura) {
        aura.style.transform = `translate3d(${event.clientX}px, ${event.clientY}px, 0)`;
        if (aura.dataset.pmCursorVisible !== "true") {
          aura.dataset.pmCursorVisible = "true";
        }
      }

      pendingPointer = {
        clientX: event.clientX,
        clientY: event.clientY,
        target: event.target,
        buttons: event.buttons ?? 0,
      };

      if (rafId === null) {
        if (typeof window.requestAnimationFrame === "function") {
          rafId = window.requestAnimationFrame(flushPointerMove);
        } else {
          rafId = window.setTimeout(flushPointerMove, 0);
        }
      }
    };

    const onPointerDown = (event: PointerEvent) => {
      if (isDisabled()) return;
      if (event.pointerType === "touch") return;
      if (typeof event.button === "number" && event.button !== 0) return;

      const rawTarget = event.target;
      if (!(rawTarget instanceof Element)) return;
      if (rawTarget.closest(IGNORE_SELECTOR)) return;
      if (rawTarget.closest("input, textarea, select")) return;

      const hit = rawTarget.closest(CLICK_RIPPLE_SELECTOR);
      if (!(hit instanceof HTMLElement)) return;
      if (hit.matches("input, textarea, select, canvas, .pm-switch")) return;

      const layer = fxLayerRef.current;
      if (!layer) return;

      const rect = hit.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const activeHosts = layer.querySelectorAll(".pm-click-ripple-host");
      if (activeHosts.length >= MAX_CONCURRENT_RIPPLES) {
        activeHosts[0]?.remove();
      }

      const host = document.createElement("span");
      host.className = "pm-click-ripple-host";
      host.style.left = `${rect.left.toFixed(1)}px`;
      host.style.top = `${rect.top.toFixed(1)}px`;
      host.style.width = `${rect.width.toFixed(1)}px`;
      host.style.height = `${rect.height.toFixed(1)}px`;
      const radius = window.getComputedStyle(hit).borderRadius;
      if (radius) {
        host.style.borderRadius = radius;
      }

      const wave = document.createElement("span");
      wave.className = "pm-click-ripple-wave";
      const clickX = event.clientX - rect.left;
      const clickY = event.clientY - rect.top;
      const diameter = Math.max(64, Math.min(560, Math.max(rect.width, rect.height) * 2.2));
      wave.style.left = `${clickX.toFixed(1)}px`;
      wave.style.top = `${clickY.toFixed(1)}px`;
      wave.style.width = `${diameter.toFixed(1)}px`;
      wave.style.height = `${diameter.toFixed(1)}px`;

      host.appendChild(wave);
      layer.appendChild(host);

      let cleaned = false;
      const cleanupHost = () => {
        if (cleaned) return;
        cleaned = true;
        host.remove();
        window.clearTimeout(fallbackTimer);
        rippleTimers.delete(fallbackTimer);
      };

      const fallbackTimer = window.setTimeout(cleanupHost, RIPPLE_FALLBACK_MS);
      rippleTimers.add(fallbackTimer);
      wave.addEventListener("animationend", cleanupHost, { once: true });
      wave.addEventListener("animationcancel", cleanupHost, { once: true });
    };

    const onLeaveOrBlur = () => {
      if (rafId !== null) {
        if (typeof window.cancelAnimationFrame === "function") {
          window.cancelAnimationFrame(rafId);
        } else {
          window.clearTimeout(rafId);
        }
        rafId = null;
      }
      pendingPointer = null;
      clearAllTracked();
    };

    const onStateChange = () => {
      if (prefersReducedMotion() || motionSpeed === "reduced" || isPosClarityRoot()) {
        onLeaveOrBlur();
        removeAllRipples();
      }
    };

    const attrObserver =
      typeof MutationObserver === "function"
        ? new MutationObserver(onStateChange)
        : null;
    attrObserver?.observe(rootEl, {
      attributes: true,
      attributeFilter: ["data-pos-active", "data-pos-clarity"],
    });

    if (motionSpeed === "reduced" || Boolean(mediaQuery?.matches)) {
      clearAllTracked();
      removeAllRipples();
      return () => {
        disposed = true;
        attrObserver?.disconnect();
      };
    }

    if (isPosClarityRoot()) {
      clearAllTracked();
      removeAllRipples();
    }

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerdown", onPointerDown, { passive: true });
    rootEl.addEventListener("pointerleave", onLeaveOrBlur, { passive: true });
    window.addEventListener("blur", onLeaveOrBlur);
    if (mediaQuery && typeof mediaQuery.addEventListener === "function") {
      mediaQuery.addEventListener("change", onStateChange);
    }

    return () => {
      disposed = true;
      attrObserver?.disconnect();
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerdown", onPointerDown);
      rootEl.removeEventListener("pointerleave", onLeaveOrBlur);
      window.removeEventListener("blur", onLeaveOrBlur);
      if (mediaQuery && typeof mediaQuery.removeEventListener === "function") {
        mediaQuery.removeEventListener("change", onStateChange);
      }
      if (rafId !== null) {
        if (typeof window.cancelAnimationFrame === "function") {
          window.cancelAnimationFrame(rafId);
        } else {
          window.clearTimeout(rafId);
        }
      }
      for (const timer of rippleTimers) {
        window.clearTimeout(timer);
      }
      rippleTimers.clear();
      clearAllTracked();
      removeAllRipples();
    };
  }, [motionSpeed]);

  return (
    <div className="pm-cursor-fx-layer" ref={fxLayerRef} aria-hidden="true">
      <div className="pm-cursor-ambient-aura" ref={auraRef} />
    </div>
  );
}
