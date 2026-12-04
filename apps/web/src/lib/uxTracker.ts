import type {
  UxTelemetryEventInput,
  UxTelemetryEventType,
  UxViewportClass,
} from "@supermarket/shared/dtos";

export interface StartUxTrackingOptions {
  initialTab: string;
  initialSubTab?: string | null;
}

export interface TrackUxEventPartial {
  eventType: UxTelemetryEventType;
  viewKey?: string;
  subTab?: string | null;
  featureKey?: string;
  targetId?: string | null;
  targetLabel?: string | null;
  durationMs?: number | null;
  statusCode?: number | null;
  errorCode?: string | null;
  metadata?: Record<string, unknown> | null;
  occurredAt?: string;
}

export interface UxTrackerDebugState {
  active: boolean;
  sessionKey: string | null;
  featureKey: string;
  viewKey: string;
  subTab: string | null;
  queueLength: number;
  queuedEvents: UxTelemetryEventInput[];
}

const MAX_QUEUE_SIZE = 100;
const AUTO_FLUSH_THRESHOLD = 20;
const FLUSH_BATCH_SIZE = 50;
const FLUSH_INTERVAL_MS = 8_000;
const RAGE_CLICK_WINDOW_MS = 900;
const RAGE_CLICK_THRESHOLD = 3;
const STATIC_DEAD_CLICK_WINDOW_MS = 1_200;
const INTERACTION_DEDUPE_WINDOW_MS = 150;
const SLOW_INTERACTION_THRESHOLD_MS = 200;

const SENSITIVE_ATTR_RE =
  /(password|passcode|\bpin\b|secret|token|apikey|api[_-]?key|gift[-_ ]?card|voucher|customer[-_ ]?(lookup|phone|search))/i;
const SENSITIVE_METADATA_KEY_RE =
  /(?:api[_-]?key|apikey|token|secret|password|passcode|pin|auth|cookie|credential|phone|email|card[_-]?number|voucher[_-]?code|gift[_-]?card)/i;
const INTERACTIVE_SELECTOR =
  "button, a, [role='button'], [role='tab'], input, select, textarea";
const CLICKABLE_INTERACTIVE_SELECTOR =
  "button:not(:disabled), a[href], [role='tab'], [role='button']:not([aria-disabled='true']), select";
const STATIC_SUSPECT_SELECTOR =
  "[aria-disabled='true'], [data-disabled='true'], .kpi-tile, .kpi-card, .tag, .badge";

let active = false;
let sessionKey: string | null = null;
let currentViewKey = "overview";
let currentSubTab: string | null = null;
let currentFeatureKey = "overview";
let viewEnteredAt = 0;

const eventQueue: UxTelemetryEventInput[] = [];
const inFlightControllers = new Set<AbortController>();

let lastClickTargetKey = "";
let rageClickTimestamps: number[] = [];
let lastStaticTargetKey = "";
let lastStaticClickAt = 0;
let lastInteractionTargetKey = "";
let lastInteractionAt = 0;

let flushTimerId: number | null = null;
let performanceObserver: PerformanceObserver | null = null;
let clickListenerAttached = false;
let visibilityListenerAttached = false;
let popStateListenerAttached = false;

let origPushState: History["pushState"] | null = null;
let origReplaceState: History["replaceState"] | null = null;
let wrappedPushState: History["pushState"] | null = null;
let wrappedReplaceState: History["replaceState"] | null = null;

function stripAsciiControlChars(value: string): string {
  let out = "";
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code >= 32 && code !== 127) {
      out += value[i];
    }
  }
  return out;
}

function scrubTelemetryText(cleaned: string): string {
  let out = cleaned;
  out = out.replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{6,}/gi, "Bearer [REDACTED]");
  out = out.replace(/\bAIza[0-9A-Za-z_-]{10,}\b/g, "[REDACTED_TOKEN]");
  out = out.replace(/\bpos_live_[A-Za-z0-9_-]{8,}\b/gi, "[REDACTED_TOKEN]");
  out = out.replace(
    /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]+)?\b/g,
    "[REDACTED_TOKEN]"
  );
  out = out.replace(
    /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
    "[REDACTED_EMAIL]"
  );
  out = out.replace(/\b(?:pin|passcode|otp)\s*[:=#]?\s*\d{3,10}\b/gi, "[REDACTED_PIN]");
  out = out.replace(/(^|[\s:;,(])(\+?\d[\d\s().-]{5,}\d)(?=$|[\s;,.?)])/g, (match, prefix, num) => {
    const digits = String(num).replace(/\D/g, "");
    return digits.length >= 7 ? `${prefix}[REDACTED_PHONE]` : match;
  });
  out = out.replace(/\b\d{7,}\b/g, "[REDACTED_NUM]");
  if (/^\d{4,6}$/.test(out)) {
    return "[REDACTED_PIN]";
  }
  return out;
}

export function sanitizeTelemetryIdentifier(
  raw: string | null | undefined,
  maxLen = 120
): string | null {
  if (typeof raw !== "string") return null;
  const normalized = stripAsciiControlChars(raw).replace(/\s+/g, " ").trim();
  if (!normalized) return null;
  const scrubbed = scrubTelemetryText(normalized).trim();
  if (!scrubbed) return null;
  const safeMax = Math.max(1, Math.round(maxLen));
  return scrubbed.length > safeMax ? scrubbed.slice(0, safeMax).trim() || null : scrubbed;
}

function sanitizeClientMetadata(
  raw: Record<string, unknown> | null | undefined
): Record<string, string | number | boolean | null> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out: Record<string, string | number | boolean | null> = {};
  let count = 0;

  for (const [rawKey, rawVal] of Object.entries(raw)) {
    if (count >= 10) break;
    if (rawKey === "__proto__" || rawKey === "constructor" || rawKey === "prototype") continue;
    const key = stripAsciiControlChars(rawKey).trim().slice(0, 64);
    if (!key) continue;

    if (SENSITIVE_METADATA_KEY_RE.test(key)) {
      out[key] = "[REDACTED]";
    } else if (rawVal === null || rawVal === undefined) {
      out[key] = null;
    } else if (typeof rawVal === "boolean") {
      out[key] = rawVal;
    } else if (typeof rawVal === "number") {
      out[key] = Number.isFinite(rawVal) ? rawVal : null;
    } else if (typeof rawVal === "string") {
      out[key] = sanitizeTelemetryIdentifier(rawVal, 120);
    } else {
      continue;
    }
    count += 1;
  }

  return count > 0 ? out : null;
}

function createSessionKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }
  const partA = Date.now().toString(36);
  const partB = Math.random().toString(36).slice(2, 12);
  return `ux-${partA}-${partB}`.padEnd(16, "0");
}

function normalizeViewKey(raw: string): string {
  const cleaned = raw.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "-");
  return (cleaned || "overview").slice(0, 60);
}

function normalizeSubTab(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "-");
  if (!cleaned) return null;
  return cleaned.slice(0, 60);
}

function buildFeatureKey(viewKey: string, subTab: string | null): string {
  const base = subTab ? `${viewKey}:${subTab}` : viewKey;
  return base.slice(0, 80);
}

function clampDurationMs(raw: number | null | undefined): number | null {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return null;
  return Math.min(3_600_000, Math.max(0, Math.round(raw)));
}

function detectViewportClass(): UxViewportClass {
  if (typeof window === "undefined") return "desktop";
  const width = window.innerWidth;
  if (!Number.isFinite(width) || width <= 0) return "desktop";
  if (width < 640) return "mobile";
  if (width < 1024) return "tablet";
  if (width < 1480) return "desktop";
  return "wide";
}

function detectThemeId(): string | null {
  if (typeof document === "undefined") return null;
  const root = document.documentElement;
  const raw = root.dataset.pmTheme || root.dataset.theme || null;
  return sanitizeTelemetryIdentifier(raw, 40);
}

function isSensitiveControl(el: Element): boolean {
  if (typeof HTMLInputElement !== "undefined" && el instanceof HTMLInputElement) {
    const inputType = el.type.toLowerCase();
    if (inputType === "password") return true;
    const auto = (el.getAttribute("autocomplete") || "").toLowerCase();
    if (auto.includes("password") || auto.includes("one-time-code")) return true;
  }

  const descriptor = [
    el.id,
    el.getAttribute("name") || "",
    el.getAttribute("data-testid") || "",
    el.getAttribute("aria-label") || "",
  ]
    .filter(Boolean)
    .join(" ");

  return SENSITIVE_ATTR_RE.test(descriptor);
}

function extractSafeTarget(el: Element): {
  targetId: string;
  targetLabel: string;
  targetKey: string;
} {
  const tagLower = el.tagName.toLowerCase();
  const isFormField =
    tagLower === "input" || tagLower === "textarea" || tagLower === "select";

  if (isSensitiveControl(el)) {
    const safeId =
      el.id && /pos-customer-lookup/i.test(el.id)
        ? "pos-customer-lookup"
        : isFormField
          ? "protected-input"
          : "protected-control";
    return {
      targetId: safeId,
      targetLabel: "Protected Input",
      targetKey: safeId,
    };
  }

  const rawId = el.id || el.getAttribute("data-testid") || tagLower;
  const targetId = sanitizeTelemetryIdentifier(rawId, 80) ?? tagLower;

  let rawLabel = el.getAttribute("aria-label") || "";
  if (!rawLabel && !isFormField && tagLower !== "select") {
    rawLabel = (el.textContent || "").slice(0, 120);
  }
  const targetLabel =
    sanitizeTelemetryIdentifier(rawLabel, 60) ?? (isFormField ? targetId : "control");

  return {
    targetId,
    targetLabel,
    targetKey: `${tagLower}:${targetId}`,
  };
}

function isDisabledElement(el: Element): boolean {
  if (el.hasAttribute("disabled")) return true;
  if (el.getAttribute("aria-disabled") === "true") return true;
  if (el.getAttribute("data-disabled") === "true") return true;
  return false;
}

async function flushQueue(keepalive: boolean): Promise<void> {
  if (!active || eventQueue.length === 0 || typeof fetch !== "function") {
    return;
  }

  const batch = eventQueue.splice(0, FLUSH_BATCH_SIZE);
  if (batch.length === 0) return;

  const controller = new AbortController();
  inFlightControllers.add(controller);

  try {
    await fetch("/api/telemetry/events", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ events: batch }),
      keepalive,
      signal: controller.signal,
    });
  } catch {
    // Swallow network, offline, and abort errors without throwing or logging
  } finally {
    inFlightControllers.delete(controller);
  }
}

function onDocumentClick(event: MouseEvent): void {
  if (!active) return;
  const rawTarget = event.target;
  if (!(rawTarget instanceof Element)) return;

  const interactiveEl = rawTarget.closest(INTERACTIVE_SELECTOR);
  const now = Date.now();

  if (interactiveEl) {
    const { targetId, targetLabel, targetKey } = extractSafeTarget(interactiveEl);

    if (lastClickTargetKey !== targetKey) {
      lastClickTargetKey = targetKey;
      rageClickTimestamps = [now];
    } else {
      rageClickTimestamps = rageClickTimestamps.filter(
        (ts) => now - ts <= RAGE_CLICK_WINDOW_MS
      );
      rageClickTimestamps.push(now);
      if (rageClickTimestamps.length > 5) {
        rageClickTimestamps = rageClickTimestamps.slice(-5);
      }
      if (rageClickTimestamps.length >= RAGE_CLICK_THRESHOLD) {
        trackUxEvent({
          eventType: "rage_click",
          targetId,
          targetLabel,
        });
        rageClickTimestamps = [];
      }
    }

    if (isDisabledElement(interactiveEl)) {
      trackUxEvent({
        eventType: "dead_click",
        targetId,
        targetLabel,
      });
      return;
    }

    if (interactiveEl.matches(CLICKABLE_INTERACTIVE_SELECTOR)) {
      if (
        lastInteractionTargetKey !== targetKey ||
        now - lastInteractionAt >= INTERACTION_DEDUPE_WINDOW_MS
      ) {
        lastInteractionTargetKey = targetKey;
        lastInteractionAt = now;
        trackUxEvent({
          eventType: "interaction",
          targetId,
          targetLabel,
        });
      }
    }
    return;
  }

  if (rawTarget.closest("label")) return;

  const suspectStatic = rawTarget.closest(STATIC_SUSPECT_SELECTOR);
  if (!suspectStatic) return;

  const { targetId, targetLabel, targetKey } = extractSafeTarget(suspectStatic);
  if (isDisabledElement(suspectStatic)) {
    trackUxEvent({
      eventType: "dead_click",
      targetId,
      targetLabel,
    });
    return;
  }

  if (
    lastStaticTargetKey === targetKey &&
    now - lastStaticClickAt <= STATIC_DEAD_CLICK_WINDOW_MS
  ) {
    lastStaticTargetKey = "";
    lastStaticClickAt = 0;
    trackUxEvent({
      eventType: "dead_click",
      targetId,
      targetLabel,
    });
  } else {
    lastStaticTargetKey = targetKey;
    lastStaticClickAt = now;
  }
}

function onVisibilityChange(): void {
  if (!active || typeof document === "undefined") return;
  if (document.visibilityState === "hidden" && eventQueue.length > 0) {
    void flushQueue(true);
  }
}

function syncRouteFromCurrentUrl(): void {
  if (!active || typeof window === "undefined") return;
  try {
    const params = new URLSearchParams(window.location.search);
    const urlTab = params.get("tab");
    const urlSub = params.get("sub");
    setUxTrackingRoute(urlTab || currentViewKey, urlSub);
  } catch {
    // ignore URL parsing errors
  }
}

function attachPerformanceObserver(): void {
  if (typeof PerformanceObserver === "undefined" || performanceObserver) return;
  try {
    const observer = new PerformanceObserver((list) => {
      if (!active) return;
      for (const entry of list.getEntries()) {
        const eventEntry = entry as PerformanceEntry & {
          interactionId?: number;
          target?: Element | null;
        };
        if (
          typeof eventEntry.interactionId === "number" &&
          eventEntry.interactionId > 0 &&
          eventEntry.duration >= SLOW_INTERACTION_THRESHOLD_MS
        ) {
          const targetInfo =
            eventEntry.target instanceof Element
              ? extractSafeTarget(eventEntry.target)
              : { targetId: null, targetLabel: null };
          trackUxEvent({
            eventType: "slow_interaction",
            targetId: targetInfo.targetId,
            targetLabel: targetInfo.targetLabel,
            durationMs: clampDurationMs(eventEntry.duration),
          });
        }
      }
    });
    observer.observe({
      type: "event",
      durationThreshold: SLOW_INTERACTION_THRESHOLD_MS,
      buffered: false,
    } as PerformanceObserverInit);
    performanceObserver = observer;
  } catch {
    performanceObserver = null;
  }
}

function attachHistoryHooks(): void {
  if (typeof window === "undefined" || !window.history || origPushState) return;
  try {
    origPushState = window.history.pushState;
    origReplaceState = window.history.replaceState;

    const nextPushState: History["pushState"] = function pushStateHook(
      ...args: Parameters<History["pushState"]>
    ) {
      origPushState?.apply(window.history, args);
      syncRouteFromCurrentUrl();
    };
    const nextReplaceState: History["replaceState"] = function replaceStateHook(
      ...args: Parameters<History["replaceState"]>
    ) {
      origReplaceState?.apply(window.history, args);
      syncRouteFromCurrentUrl();
    };

    wrappedPushState = nextPushState;
    wrappedReplaceState = nextReplaceState;
    window.history.pushState = nextPushState;
    window.history.replaceState = nextReplaceState;

    if (!popStateListenerAttached) {
      window.addEventListener("popstate", syncRouteFromCurrentUrl);
      popStateListenerAttached = true;
    }
  } catch {
    origPushState = null;
    origReplaceState = null;
    wrappedPushState = null;
    wrappedReplaceState = null;
  }
}

function detachHistoryHooks(): void {
  if (typeof window === "undefined") return;
  try {
    if (origPushState && window.history.pushState === wrappedPushState) {
      window.history.pushState = origPushState;
    }
    if (origReplaceState && window.history.replaceState === wrappedReplaceState) {
      window.history.replaceState = origReplaceState;
    }
  } catch {
    // ignore readonly history in restricted environments
  }
  origPushState = null;
  origReplaceState = null;
  wrappedPushState = null;
  wrappedReplaceState = null;

  if (popStateListenerAttached) {
    window.removeEventListener("popstate", syncRouteFromCurrentUrl);
    popStateListenerAttached = false;
  }
}

export function trackUxEvent(partial: TrackUxEventPartial): void {
  if (!active || !sessionKey) return;

  try {
    const resolvedViewKey = partial.viewKey
      ? normalizeViewKey(partial.viewKey)
      : currentViewKey;
    const resolvedSubTab =
      partial.subTab !== undefined ? normalizeSubTab(partial.subTab) : currentSubTab;
    const resolvedFeatureKey = partial.featureKey
      ? partial.featureKey.trim().slice(0, 80) || currentFeatureKey
      : buildFeatureKey(resolvedViewKey, resolvedSubTab);

    const statusCode =
      typeof partial.statusCode === "number" &&
      Number.isInteger(partial.statusCode) &&
      partial.statusCode >= 100 &&
      partial.statusCode <= 599
        ? partial.statusCode
        : null;

    const event: UxTelemetryEventInput = {
      sessionKey,
      eventType: partial.eventType,
      featureKey: resolvedFeatureKey,
      viewKey: resolvedViewKey,
      subTab: resolvedSubTab,
      targetId: sanitizeTelemetryIdentifier(partial.targetId, 80),
      targetLabel: sanitizeTelemetryIdentifier(partial.targetLabel, 80),
      durationMs: clampDurationMs(partial.durationMs),
      statusCode,
      errorCode: sanitizeTelemetryIdentifier(partial.errorCode, 48),
      viewportClass: detectViewportClass(),
      themeId: detectThemeId(),
      metadata: sanitizeClientMetadata(partial.metadata),
      occurredAt: partial.occurredAt ?? new Date().toISOString(),
    };

    if (eventQueue.length >= MAX_QUEUE_SIZE) {
      eventQueue.shift();
    }
    eventQueue.push(event);

    if (eventQueue.length >= AUTO_FLUSH_THRESHOLD) {
      void flushQueue(false);
    }
  } catch {
    // Telemetry must never disrupt application UX
  }
}

export function setUxTrackingRoute(viewKey: string, subTab?: string | null): void {
  if (!active) return;

  const nextViewKey = normalizeViewKey(viewKey);
  const nextSubTab = normalizeSubTab(subTab);
  const nextFeatureKey = buildFeatureKey(nextViewKey, nextSubTab);

  if (nextFeatureKey === currentFeatureKey) {
    return;
  }

  const prevViewKey = currentViewKey;
  const prevSubTab = currentSubTab;
  const prevFeatureKey = currentFeatureKey;
  const dwellMs = clampDurationMs(Date.now() - viewEnteredAt) ?? 0;

  trackUxEvent({
    eventType: "dwell_exit",
    viewKey: prevViewKey,
    subTab: prevSubTab,
    featureKey: prevFeatureKey,
    durationMs: dwellMs,
  });

  const isSubTabSwitch = nextViewKey === prevViewKey && nextSubTab !== prevSubTab;

  currentViewKey = nextViewKey;
  currentSubTab = nextSubTab;
  currentFeatureKey = nextFeatureKey;
  viewEnteredAt = Date.now();

  trackUxEvent({
    eventType: isSubTabSwitch ? "subtab_switch" : "view_visit",
    viewKey: nextViewKey,
    subTab: nextSubTab,
    featureKey: nextFeatureKey,
  });
}

export function startUxTracking({
  initialTab,
  initialSubTab = null,
}: StartUxTrackingOptions): void {
  if (active) return;

  active = true;
  sessionKey = createSessionKey();
  eventQueue.length = 0;
  lastClickTargetKey = "";
  rageClickTimestamps = [];
  lastStaticTargetKey = "";
  lastStaticClickAt = 0;
  lastInteractionTargetKey = "";
  lastInteractionAt = 0;

  currentViewKey = normalizeViewKey(initialTab);
  currentSubTab = normalizeSubTab(initialSubTab);
  currentFeatureKey = buildFeatureKey(currentViewKey, currentSubTab);
  viewEnteredAt = Date.now();

  if (typeof document !== "undefined") {
    if (!clickListenerAttached) {
      document.addEventListener("click", onDocumentClick, {
        passive: true,
        capture: true,
      });
      clickListenerAttached = true;
    }
    if (!visibilityListenerAttached) {
      document.addEventListener("visibilitychange", onVisibilityChange);
      visibilityListenerAttached = true;
    }
  }

  attachHistoryHooks();
  attachPerformanceObserver();

  if (typeof window !== "undefined" && flushTimerId === null) {
    flushTimerId = window.setInterval(() => {
      if (active && eventQueue.length > 0) {
        void flushQueue(false);
      }
    }, FLUSH_INTERVAL_MS);
  }

  trackUxEvent({
    eventType: "view_visit",
    viewKey: currentViewKey,
    subTab: currentSubTab,
    featureKey: currentFeatureKey,
  });
}

export function stopUxTracking(): void {
  active = false;
  sessionKey = null;
  eventQueue.length = 0;
  lastClickTargetKey = "";
  rageClickTimestamps = [];
  lastStaticTargetKey = "";
  lastStaticClickAt = 0;
  lastInteractionTargetKey = "";
  lastInteractionAt = 0;

  for (const controller of inFlightControllers) {
    controller.abort();
  }
  inFlightControllers.clear();

  if (typeof document !== "undefined") {
    if (clickListenerAttached) {
      document.removeEventListener("click", onDocumentClick, { capture: true });
      clickListenerAttached = false;
    }
    if (visibilityListenerAttached) {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      visibilityListenerAttached = false;
    }
  }

  if (performanceObserver) {
    try {
      performanceObserver.disconnect();
    } catch {
      // ignore disconnect errors
    }
    performanceObserver = null;
  }

  if (typeof window !== "undefined" && flushTimerId !== null) {
    window.clearInterval(flushTimerId);
    flushTimerId = null;
  }

  detachHistoryHooks();
}

export async function flushUxTelemetryForTest(): Promise<void> {
  await flushQueue(false);
}

export function getUxTrackerStateForTest(): UxTrackerDebugState {
  return {
    active,
    sessionKey,
    featureKey: currentFeatureKey,
    viewKey: currentViewKey,
    subTab: currentSubTab,
    queueLength: eventQueue.length,
    queuedEvents: [...eventQueue],
  };
}
