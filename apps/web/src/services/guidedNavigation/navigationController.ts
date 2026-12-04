import type {
  GuidedStepDefinition,
  GuidedStepLocator,
  GuidedUiContext,
  NavigationDestination,
} from "./navigationRegistry";

const DESTRUCTIVE_TEXT_OR_ATTR_PATTERN =
  /\b(?:delete|remove|destroy|purge|reset|revoke|approve|deny|reject|sign\s*out|log\s*out)\b/i;

function escapeAttrValue(value: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
    return CSS.escape(value);
  }
  return value.replace(/["\\]/g, "\\$&");
}

export function resolveStepElement(
  locator: GuidedStepLocator,
  root: ParentNode = document,
): HTMLElement | null {
  if (locator.tourId) {
    const el = root.querySelector<HTMLElement>(
      `[data-tour-id="${escapeAttrValue(locator.tourId)}"]`,
    );
    if (el) return el;
  }
  if (locator.testId) {
    const el = root.querySelector<HTMLElement>(
      `[data-testid="${escapeAttrValue(locator.testId)}"]`,
    );
    if (el) return el;
  }
  if (locator.elementId) {
    const el = root.querySelector<HTMLElement>(
      `#${escapeAttrValue(locator.elementId)}`,
    );
    if (el) return el;
  }
  if (locator.ariaLabel) {
    const el = root.querySelector<HTMLElement>(
      `[aria-label="${escapeAttrValue(locator.ariaLabel)}"]`,
    );
    if (el) return el;
  }
  return null;
}

/**
 * Hard safety check: returns true if an element is a form submit or destructive/mutating button.
 * The guided controller refuses to programmatically `.click()` any element where this returns true.
 */
export function isDestructiveOrMutatingElement(el: HTMLElement): boolean {
  if (el.getAttribute("data-destructive") === "true") return true;
  if (el instanceof HTMLButtonElement && el.type === "submit") return true;
  if (el instanceof HTMLInputElement && (el.type === "submit" || el.type === "reset")) {
    return true;
  }
  if (el.getAttribute("role") === "switch") return true;
  if (el.getAttribute("role") === "tab") return false;

  const ariaLabel = el.getAttribute("aria-label") ?? "";
  if (DESTRUCTIVE_TEXT_OR_ATTR_PATTERN.test(ariaLabel)) return true;

  const tagName = el.tagName.toLowerCase();
  if (tagName === "button" || tagName === "a") {
    const text = (el.textContent ?? "").trim();
    if (DESTRUCTIVE_TEXT_OR_ATTR_PATTERN.test(text)) return true;
  }

  return false;
}

/**
 * TOCTOU element-identity guard: confirms the element captured at the start of cursor movement
 * is still the exact same connected DOM node and has not been swapped for a destructive control.
 */
export function verifySafeClickTarget(
  capturedElement: HTMLElement | null,
  locator: GuidedStepLocator,
  root: ParentNode = document,
):
  | { ok: true; element: HTMLElement }
  | { ok: false; reason: "TARGET_NOT_FOUND" | "ABORTED_ELEMENT_REPLACED" | "MUTATION_BLOCKED" } {
  const currentElement = resolveStepElement(locator, root);
  if (!currentElement || !currentElement.isConnected) {
    return { ok: false, reason: "TARGET_NOT_FOUND" };
  }
  if (capturedElement && capturedElement !== currentElement) {
    return { ok: false, reason: "ABORTED_ELEMENT_REPLACED" };
  }
  if (isDestructiveOrMutatingElement(currentElement)) {
    return { ok: false, reason: "MUTATION_BLOCKED" };
  }
  return { ok: true, element: currentElement };
}

export function buildEffectiveSteps(
  destination: NavigationDestination,
  ctx: GuidedUiContext,
): GuidedStepDefinition[] {
  const filtered = destination.steps.filter((step) => {
    if (step.viewport === "mobile" && !ctx.isMobileViewport) return false;
    if (step.viewport === "desktop" && ctx.isMobileViewport) return false;
    if (step.skipIf && step.skipIf(ctx)) return false;
    return true;
  });

  if (filtered.length > 0) {
    return filtered;
  }

  const finalStep = destination.steps[destination.steps.length - 1];
  return finalStep ? [finalStep] : [];
}

export function isReducedMotionPreferred(): boolean {
  if (typeof document !== "undefined") {
    const motionAttr = document.documentElement.dataset.pmMotion;
    if (motionAttr === "reduced") return true;
  }
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    try {
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        return true;
      }
    } catch {
      // ignore matchMedia error
    }
  }
  return false;
}

export interface TargetBox {
  top: number;
  left: number;
  width: number;
  height: number;
  centerX: number;
  centerY: number;
}

export function measureElementBox(el: HTMLElement): TargetBox {
  const rect = el.getBoundingClientRect();
  const width = Math.max(rect.width, 24);
  const height = Math.max(rect.height, 24);
  const top = rect.top;
  const left = rect.left;
  return {
    top,
    left,
    width,
    height,
    centerX: left + width / 2,
    centerY: top + height / 2,
  };
}
