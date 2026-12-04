import type {
  UserRole,
  UxTelemetryFeatureMetricDto,
  UxTelemetryUnderutilizedFeatureDto,
  UxUsabilityGrade,
  UxViewportClass,
} from "./dtos.js";

export const UX_TELEMETRY_EVENT_TYPES = [
  "view_visit",
  "subtab_switch",
  "interaction",
  "rage_click",
  "dead_click",
  "slow_interaction",
  "ui_error",
  "search_zero_results",
  "flow_abandoned",
  "dwell_exit",
] as const;

export const UX_VIEWPORT_CLASSES = ["mobile", "tablet", "desktop", "wide"] as const;

export const UX_USABILITY_GRADES = [
  "healthy",
  "watch",
  "needs_improvement",
  "critical_friction",
] as const;

export interface UxFeatureDefinition {
  featureKey: string;
  viewKey: string;
  subTab: string | null;
  label: string;
  roles: readonly UserRole[];
}

export const UX_PLATFORM_FEATURES: readonly UxFeatureDefinition[] = [
  {
    featureKey: "overview",
    viewKey: "overview",
    subTab: null,
    label: "Overview",
    roles: ["owner", "manager", "accountant"],
  },
  {
    featureKey: "pos",
    viewKey: "pos",
    subTab: null,
    label: "POS Terminal",
    roles: ["owner", "manager", "cashier"],
  },
  {
    featureKey: "catalog",
    viewKey: "catalog",
    subTab: null,
    label: "Catalog & Pricing",
    roles: ["owner", "manager", "cashier", "stock_clerk"],
  },
  {
    featureKey: "operations:receiving",
    viewKey: "operations",
    subTab: "receiving",
    label: "Operations · Receiving (GRN)",
    roles: ["owner", "manager", "stock_clerk"],
  },
  {
    featureKey: "operations:ap",
    viewKey: "operations",
    subTab: "ap",
    label: "Operations · Accounts Payable",
    roles: ["owner", "manager", "accountant"],
  },
  {
    featureKey: "operations:orders",
    viewKey: "operations",
    subTab: "orders",
    label: "Operations · Purchase Orders",
    roles: ["owner", "manager", "accountant"],
  },
  {
    featureKey: "operations:transfers",
    viewKey: "operations",
    subTab: "transfers",
    label: "Operations · Locations & Transfers",
    roles: ["owner", "manager", "stock_clerk", "accountant"],
  },
  {
    featureKey: "operations:low-stock",
    viewKey: "operations",
    subTab: "low-stock",
    label: "Operations · Low-Stock Alerts",
    roles: ["owner", "manager", "stock_clerk", "accountant"],
  },
  {
    featureKey: "operations:production",
    viewKey: "operations",
    subTab: "production",
    label: "Operations · Fresh Production",
    roles: ["owner", "manager", "stock_clerk"],
  },
  {
    featureKey: "operations:shelf",
    viewKey: "operations",
    subTab: "shelf",
    label: "Operations · Shelf Integrity",
    roles: ["owner", "manager", "stock_clerk"],
  },
  {
    featureKey: "operations:tasks",
    viewKey: "operations",
    subTab: "tasks",
    label: "Operations · Floor Tasks",
    roles: ["owner", "manager", "stock_clerk"],
  },
  {
    featureKey: "operations:suppliers",
    viewKey: "operations",
    subTab: "suppliers",
    label: "Operations · Suppliers",
    roles: ["owner", "manager", "accountant"],
  },
  {
    featureKey: "loyalty",
    viewKey: "loyalty",
    subTab: null,
    label: "Loyalty & Promotions",
    roles: ["owner", "manager", "accountant"],
  },
  {
    featureKey: "loyalty:stored-value",
    viewKey: "loyalty",
    subTab: "stored-value",
    label: "Loyalty · Gift Cards & Store Credit",
    roles: ["owner", "manager", "accountant"],
  },
  {
    featureKey: "shift-diagnostics",
    viewKey: "shift-diagnostics",
    subTab: null,
    label: "Shift & Loss Diagnostics",
    roles: ["owner", "manager", "accountant"],
  },
  {
    featureKey: "abc-lp",
    viewKey: "abc-lp",
    subTab: null,
    label: "ABC-XYZ & Loss Prevention",
    roles: ["owner", "manager", "accountant"],
  },
  {
    featureKey: "forecasting",
    viewKey: "forecasting",
    subTab: null,
    label: "Forecasting & Market Basket",
    roles: ["owner", "manager", "accountant"],
  },
  {
    featureKey: "admin:users",
    viewKey: "admin",
    subTab: "users",
    label: "Admin · Users",
    roles: ["owner"],
  },
  {
    featureKey: "admin:settings",
    viewKey: "admin",
    subTab: "settings",
    label: "Admin · Store Settings",
    roles: ["owner", "manager"],
  },
  {
    featureKey: "admin:audit",
    viewKey: "admin",
    subTab: "audit",
    label: "Admin · Audit Logs",
    roles: ["owner", "manager", "accountant"],
  },
  {
    featureKey: "admin:fiscal",
    viewKey: "admin",
    subTab: "fiscal",
    label: "Admin · Fiscal Journal",
    roles: ["owner", "manager", "accountant"],
  },
  {
    featureKey: "admin:pos-connectors",
    viewKey: "admin",
    subTab: "pos-connectors",
    label: "Admin · POS Connectors",
    roles: ["owner", "manager", "accountant"],
  },
  {
    featureKey: "admin:ux-telemetry",
    viewKey: "admin",
    subTab: "ux-telemetry",
    label: "Admin · UX Behavior & Friction",
    roles: ["owner"],
  },
  {
    featureKey: "admin:reconciliation",
    viewKey: "admin",
    subTab: "reconciliation",
    label: "Admin · Reconciliation",
    roles: ["owner", "manager", "accountant"],
  },
  {
    featureKey: "admin:pipeline",
    viewKey: "admin",
    subTab: "pipeline",
    label: "Admin · Analytics Pipeline",
    roles: ["owner", "manager", "accountant"],
  },
  {
    featureKey: "appearance",
    viewKey: "appearance",
    subTab: null,
    label: "Appearance & Preferences",
    roles: ["owner", "manager", "cashier", "stock_clerk", "accountant"],
  },
] as const;

const FEATURE_DEFINITION_MAP = new Map<string, UxFeatureDefinition>(
  UX_PLATFORM_FEATURES.map((def) => [def.featureKey, def])
);

function formatSlugSegment(segment: string): string {
  return segment
    .split(/[-_]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

export function getUxFeatureDefinition(featureKey: string): UxFeatureDefinition {
  const known = FEATURE_DEFINITION_MAP.get(featureKey);
  if (known) return known;
  const parts = featureKey.split(":").filter(Boolean);
  const viewKey = parts[0] || "unknown";
  const subTab = parts.length > 1 ? parts.slice(1).join(":") : null;
  const labelParts = parts.map(formatSlugSegment).filter(Boolean);
  return {
    featureKey,
    viewKey,
    subTab,
    label: labelParts.length > 0 ? labelParts.join(" · ") : "Unknown Feature",
    roles: [],
  };
}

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

const SENSITIVE_METADATA_KEY_RE =
  /(?:api[_-]?key|apikey|token|secret|password|passcode|pin|auth|cookie|credential|phone|email|card[_-]?number|voucher[_-]?code|gift[_-]?card)/i;

const FORBIDDEN_PROTOTYPE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function scrubTelemetryText(cleaned: string): string {
  let out = cleaned;
  out = out.replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{6,}/gi, "Bearer [REDACTED]");
  out = out.replace(/\bAIza[0-9A-Za-z_-]{10,}\b/g, "[REDACTED_TOKEN]");
  out = out.replace(/\bpos_live_[A-Za-z0-9_-]{8,}\b/gi, "[REDACTED_TOKEN]");
  out = out.replace(/\bsmos_(?:at|rt)_[A-Za-z0-9_-]{8,}\b/gi, "[REDACTED_TOKEN]");
  out = out.replace(/\bv1\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9._~+/=-]{8,}/g, "[REDACTED_TOKEN]");
  out = out.replace(
    /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]+)?\b/g,
    "[REDACTED_TOKEN]"
  );
  out = out.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[REDACTED_EMAIL]");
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

function utf8ByteLength(text: string): number {
  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(text).byteLength;
  }
  return encodeURIComponent(text).replace(/%[A-F\d]{2}/g, "U").length;
}

export function sanitizeTelemetryMetadata(
  raw: Record<string, unknown> | null | undefined
): Record<string, string | number | boolean | null> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;

  const result: Record<string, string | number | boolean | null> = {};
  let keyCount = 0;

  for (const [rawKey, rawVal] of Object.entries(raw)) {
    if (keyCount >= 10) break;
    if (FORBIDDEN_PROTOTYPE_KEYS.has(rawKey)) continue;

    const cleanKey = stripAsciiControlChars(rawKey).trim().slice(0, 64);
    if (!cleanKey || FORBIDDEN_PROTOTYPE_KEYS.has(cleanKey)) continue;

    let cleanVal: string | number | boolean | null;
    if (SENSITIVE_METADATA_KEY_RE.test(cleanKey)) {
      cleanVal = "[REDACTED]";
    } else if (rawVal === null || rawVal === undefined) {
      cleanVal = null;
    } else if (typeof rawVal === "boolean") {
      cleanVal = rawVal;
    } else if (typeof rawVal === "number") {
      cleanVal = Number.isFinite(rawVal) ? rawVal : null;
    } else if (typeof rawVal === "string") {
      cleanVal = sanitizeTelemetryIdentifier(rawVal, 200);
    } else {
      try {
        cleanVal = sanitizeTelemetryIdentifier(JSON.stringify(rawVal), 160);
      } catch {
        continue;
      }
    }

    const candidate = { ...result, [cleanKey]: cleanVal };
    if (utf8ByteLength(JSON.stringify(candidate)) > 1024) {
      continue;
    }
    result[cleanKey] = cleanVal;
    keyCount += 1;
  }

  return keyCount > 0 ? result : null;
}

export interface UxRawFeatureInput {
  featureKey: string;
  visits: number;
  interactions: number;
  uniqueSessions: number;
  uniqueUsers: number;
  medianDwellMs: number;
  rageClicks: number;
  deadClicks: number;
  uiErrors: number;
  slowInteractions: number;
  searchZeroResults: number;
  flowAbandoned: number;
  openFeedbackCount: number;
}

export interface UxFrictionInsightsInput {
  features: UxRawFeatureInput[];
  roleFilter?: UserRole | "all";
}

export interface UxFrictionInsightsResult {
  overallHealthScore: number;
  overallGrade: UxUsabilityGrade;
  features: UxTelemetryFeatureMetricDto[];
  underutilizedFeatures: UxTelemetryUnderutilizedFeatureDto[];
}

export function classifyUxUsabilityGrade(frictionScore: number): UxUsabilityGrade {
  if (frictionScore < 15) return "healthy";
  if (frictionScore < 35) return "watch";
  if (frictionScore < 60) return "needs_improvement";
  return "critical_friction";
}

function buildFeatureRecommendations(counts: {
  rageClicks: number;
  deadClicks: number;
  uiErrors: number;
  slowInteractions: number;
  searchZeroResults: number;
  flowAbandoned: number;
  openFeedbackCount: number;
}): string[] {
  const weighted: Array<{ impact: number; text: string }> = [];
  if (counts.rageClicks > 0) {
    weighted.push({
      impact: counts.rageClicks * 5,
      text: `Investigate ${counts.rageClicks} rapid repeat click${counts.rageClicks === 1 ? "" : "s"}; add immediate pending state and responsive targets.`,
    });
  }
  if (counts.uiErrors > 0) {
    weighted.push({
      impact: counts.uiErrors * 4,
      text: `Resolve ${counts.uiErrors} UI/API error${counts.uiErrors === 1 ? "" : "s"} interrupting operator workflows.`,
    });
  }
  if (counts.flowAbandoned > 0) {
    weighted.push({
      impact: counts.flowAbandoned * 3,
      text: `Simplify validation and step progression to prevent ${counts.flowAbandoned} abandoned flow${counts.flowAbandoned === 1 ? "" : "s"}.`,
    });
  }
  if (counts.openFeedbackCount > 0) {
    weighted.push({
      impact: counts.openFeedbackCount * 3,
      text: `Triage ${counts.openFeedbackCount} open staff feedback report${counts.openFeedbackCount === 1 ? "" : "s"} tied to this area.`,
    });
  }
  if (counts.deadClicks > 0) {
    weighted.push({
      impact: counts.deadClicks * 2.5,
      text: `Fix ${counts.deadClicks} unresponsive click${counts.deadClicks === 1 ? "" : "s"} where interactive affordances failed to trigger action.`,
    });
  }
  if (counts.slowInteractions > 0) {
    weighted.push({
      impact: counts.slowInteractions * 2,
      text: `Optimize ${counts.slowInteractions} slow interaction${counts.slowInteractions === 1 ? "" : "s"} (>200ms) causing visible UI latency.`,
    });
  }
  if (counts.searchZeroResults > 0) {
    weighted.push({
      impact: counts.searchZeroResults * 2,
      text: `Address ${counts.searchZeroResults} zero-result search${counts.searchZeroResults === 1 ? "" : "es"} with SKU/barcode hints or broader matching.`,
    });
  }

  return weighted
    .sort((a, b) => b.impact - a.impact)
    .slice(0, 3)
    .map((item) => item.text);
}

function nonNegInt(val: number): number {
  return Number.isFinite(val) ? Math.max(0, Math.round(val)) : 0;
}

export function computeUxFrictionInsights(
  input: UxFrictionInsightsInput
): UxFrictionInsightsResult {
  const roleFilter = input.roleFilter ?? "all";
  const featureMetrics: UxTelemetryFeatureMetricDto[] = [];
  const visitsByFeature = new Map<string, number>();

  let totalActivityWeight = 0;
  let weightedFrictionSum = 0;
  let totalPlatformVisits = 0;

  for (const row of input.features) {
    const def = getUxFeatureDefinition(row.featureKey);
    const visits = nonNegInt(row.visits);
    const interactions = nonNegInt(row.interactions);
    const uniqueSessions = nonNegInt(row.uniqueSessions);
    const uniqueUsers = nonNegInt(row.uniqueUsers);
    const medianDwellMs = nonNegInt(row.medianDwellMs);
    const rageClicks = nonNegInt(row.rageClicks);
    const deadClicks = nonNegInt(row.deadClicks);
    const uiErrors = nonNegInt(row.uiErrors);
    const slowInteractions = nonNegInt(row.slowInteractions);
    const searchZeroResults = nonNegInt(row.searchZeroResults);
    const flowAbandoned = nonNegInt(row.flowAbandoned);
    const openFeedbackCount = nonNegInt(row.openFeedbackCount);

    const rawFrictionCount =
      rageClicks +
      deadClicks +
      uiErrors +
      slowInteractions +
      searchZeroResults +
      flowAbandoned +
      openFeedbackCount;

    const weightedNumerator =
      rageClicks * 5 +
      uiErrors * 4 +
      flowAbandoned * 3 +
      deadClicks * 2.5 +
      slowInteractions * 2 +
      searchZeroResults * 2 +
      openFeedbackCount * 3;

    const denom = Math.max(10, visits + interactions);
    const frictionScore = Math.min(100, Math.round((weightedNumerator / denom) * 100));
    const frictionRatePct = Number(
      ((rawFrictionCount / Math.max(1, visits + interactions)) * 100).toFixed(1)
    );
    const usabilityGrade = classifyUxUsabilityGrade(frictionScore);
    const recommendations = buildFeatureRecommendations({
      rageClicks,
      deadClicks,
      uiErrors,
      slowInteractions,
      searchZeroResults,
      flowAbandoned,
      openFeedbackCount,
    });

    visitsByFeature.set(row.featureKey, (visitsByFeature.get(row.featureKey) ?? 0) + visits);
    totalPlatformVisits += visits;

    const weight = visits + interactions + rawFrictionCount;
    if (weight > 0) {
      totalActivityWeight += weight;
      weightedFrictionSum += frictionScore * weight;
    }

    featureMetrics.push({
      featureKey: row.featureKey,
      viewKey: def.viewKey,
      subTab: def.subTab,
      label: def.label,
      visits,
      interactions,
      uniqueSessions,
      uniqueUsers,
      medianDwellMs,
      rageClicks,
      deadClicks,
      uiErrors,
      slowInteractions,
      searchZeroResults,
      flowAbandoned,
      openFeedbackCount,
      rawFrictionCount,
      frictionScore,
      frictionRatePct,
      usabilityGrade,
      recommendations,
    });
  }

  featureMetrics.sort((a, b) => {
    if (b.frictionScore !== a.frictionScore) return b.frictionScore - a.frictionScore;
    if (b.rawFrictionCount !== a.rawFrictionCount) {
      return b.rawFrictionCount - a.rawFrictionCount;
    }
    if (b.visits !== a.visits) return b.visits - a.visits;
    return a.featureKey.localeCompare(b.featureKey);
  });

  const avgWeightedFriction =
    totalActivityWeight === 0 ? 0 : weightedFrictionSum / totalActivityWeight;
  const overallHealthScore =
    totalActivityWeight === 0 ? 100 : Math.max(0, Math.min(100, Math.round(100 - avgWeightedFriction)));
  const overallGrade = classifyUxUsabilityGrade(100 - overallHealthScore);

  const underutilizedFeatures: UxTelemetryUnderutilizedFeatureDto[] = [];
  for (const def of UX_PLATFORM_FEATURES) {
    if (def.featureKey === "admin:ux-telemetry") continue;
    if (roleFilter !== "all" && !def.roles.includes(roleFilter)) continue;

    const visits = visitsByFeature.get(def.featureKey) ?? 0;
    const adoptionPct =
      totalPlatformVisits > 0
        ? Number(((visits / totalPlatformVisits) * 100).toFixed(1))
        : 0;

    const isZeroUnderutilized = visits === 0 && totalPlatformVisits >= 5;
    const isLowAdoption =
      totalPlatformVisits > 0 && visits / totalPlatformVisits < 0.02 && visits <= 2;

    if (isZeroUnderutilized || isLowAdoption) {
      underutilizedFeatures.push({
        featureKey: def.featureKey,
        viewKey: def.viewKey,
        subTab: def.subTab,
        label: def.label,
        roles: [...def.roles],
        visits,
        adoptionPct,
      });
    }
  }

  underutilizedFeatures.sort((a, b) => {
    if (a.visits !== b.visits) return a.visits - b.visits;
    return a.label.localeCompare(b.label);
  });

  return {
    overallHealthScore,
    overallGrade,
    features: featureMetrics,
    underutilizedFeatures,
  };
}

export function isUxViewportClass(value: string): value is UxViewportClass {
  return (UX_VIEWPORT_CLASSES as readonly string[]).includes(value);
}
