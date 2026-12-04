import { describe, expect, it } from "vitest";
import {
  classifyUxUsabilityGrade,
  computeUxFrictionInsights,
  getUxFeatureDefinition,
  sanitizeTelemetryIdentifier,
  sanitizeTelemetryMetadata,
} from "../uxTelemetry.js";

describe("uxTelemetry shared engine (Wave 4A)", () => {
  it("classifies usability grades across exact friction score boundaries", () => {
    expect(classifyUxUsabilityGrade(0)).toBe("healthy");
    expect(classifyUxUsabilityGrade(14)).toBe("healthy");
    expect(classifyUxUsabilityGrade(15)).toBe("watch");
    expect(classifyUxUsabilityGrade(34)).toBe("watch");
    expect(classifyUxUsabilityGrade(35)).toBe("needs_improvement");
    expect(classifyUxUsabilityGrade(59)).toBe("needs_improvement");
    expect(classifyUxUsabilityGrade(60)).toBe("critical_friction");
    expect(classifyUxUsabilityGrade(100)).toBe("critical_friction");
  });

  it("ranks features worst-first, applies Laplace smoothing on low activity, and emits top 3 recommendations", () => {
    const insights = computeUxFrictionInsights({
      features: [
        {
          featureKey: "overview",
          visits: 50,
          interactions: 50,
          uniqueSessions: 20,
          uniqueUsers: 5,
          medianDwellMs: 12_000,
          rageClicks: 0,
          deadClicks: 1,
          uiErrors: 0,
          slowInteractions: 0,
          searchZeroResults: 0,
          flowAbandoned: 0,
          openFeedbackCount: 0,
        },
        {
          featureKey: "catalog",
          visits: 1,
          interactions: 1,
          uniqueSessions: 1,
          uniqueUsers: 1,
          medianDwellMs: 2_000,
          rageClicks: 0,
          deadClicks: 1,
          uiErrors: 0,
          slowInteractions: 0,
          searchZeroResults: 0,
          flowAbandoned: 0,
          openFeedbackCount: 0,
        },
        {
          featureKey: "pos",
          visits: 10,
          interactions: 10,
          uniqueSessions: 8,
          uniqueUsers: 4,
          medianDwellMs: 35_000,
          rageClicks: 3, // impact 15
          deadClicks: 1, // impact 2.5
          uiErrors: 2, // impact 8
          slowInteractions: 1, // impact 2
          searchZeroResults: 1, // impact 2
          flowAbandoned: 2, // impact 6
          openFeedbackCount: 1, // impact 3
        },
        {
          featureKey: "operations:ap",
          visits: 12,
          interactions: 8,
          uniqueSessions: 4,
          uniqueUsers: 2,
          medianDwellMs: 24_000,
          rageClicks: 0,
          deadClicks: 2, // impact 5
          uiErrors: 0,
          slowInteractions: 1, // impact 2
          searchZeroResults: 0,
          flowAbandoned: 1, // impact 3
          openFeedbackCount: 0,
        },
      ],
    });

    // Ranked worst frictionScore first: pos -> operations:ap -> catalog -> overview
    expect(insights.features.map((f) => f.featureKey)).toEqual([
      "pos",
      "operations:ap",
      "catalog",
      "overview",
    ]);

    const pos = insights.features[0];
    // (3*5 + 2*4 + 2*3 + 1*2.5 + 1*2 + 1*2 + 1*3) / 20 = 38.5 / 20 -> 192.5 -> capped at 100
    expect(pos.frictionScore).toBe(100);
    expect(pos.usabilityGrade).toBe("critical_friction");
    // Dominated by rageClicks (15), uiErrors (8), flowAbandoned (6) — capped at top 3
    expect(pos.recommendations).toHaveLength(3);
    expect(pos.recommendations[0]).toMatch(/rapid repeat clicks/i);
    expect(pos.recommendations[1]).toMatch(/UI\/API errors/i);
    expect(pos.recommendations[2]).toMatch(/abandoned flows/i);

    const ap = insights.features[1];
    // (2*3? No: flowAbandoned*3 + deadClicks*2.5 + slow*2 = 3 + 5 + 2 = 10) / 20 * 100 = 50 -> needs_improvement
    expect(ap.frictionScore).toBe(50);
    expect(ap.usabilityGrade).toBe("needs_improvement");
    expect(ap.recommendations.some((r) => /unresponsive clicks/i.test(r))).toBe(true);

    // Laplace smoothing denominator max(10, visits+interactions): 1 dead_click on 2 total actions = 2.5 / 10 * 100 = 25 (NOT 100!)
    const catalog = insights.features[2];
    expect(catalog.frictionScore).toBe(25);
    expect(catalog.usabilityGrade).toBe("watch");

    const overview = insights.features[3];
    expect(overview.frictionScore).toBe(3);
    expect(overview.usabilityGrade).toBe("healthy");
    expect(insights.overallHealthScore).toBeGreaterThanOrEqual(0);
    expect(insights.overallHealthScore).toBeLessThanOrEqual(100);
  });

  it("includes open feedback and search zero-result recommendations when they are top drivers", () => {
    const insights = computeUxFrictionInsights({
      features: [
        {
          featureKey: "operations:receiving",
          visits: 10,
          interactions: 5,
          uniqueSessions: 3,
          uniqueUsers: 2,
          medianDwellMs: 5_000,
          rageClicks: 0,
          deadClicks: 0,
          uiErrors: 0,
          slowInteractions: 1,
          searchZeroResults: 2,
          flowAbandoned: 0,
          openFeedbackCount: 2,
        },
      ],
    });

    const rec = insights.features[0];
    expect(rec.recommendations[0]).toMatch(/open staff feedback reports/i);
    expect(rec.recommendations[1]).toMatch(/zero-result searches/i);
    expect(rec.recommendations[2]).toMatch(/slow interaction/i);
  });

  it("scopes underutilizedFeatures strictly by roleFilter and excludes admin:ux-telemetry", () => {
    // Empty telemetry -> overallHealthScore = 100, healthy
    const empty = computeUxFrictionInsights({ features: [] });
    expect(empty.overallHealthScore).toBe(100);
    expect(empty.overallGrade).toBe("healthy");

    // Cashier visited catalog 10 times; pos & appearance have 0 visits (total >= 5)
    const cashierInsights = computeUxFrictionInsights({
      roleFilter: "cashier",
      features: [
        {
          featureKey: "catalog",
          visits: 10,
          interactions: 20,
          uniqueSessions: 3,
          uniqueUsers: 2,
          medianDwellMs: 4_000,
          rageClicks: 0,
          deadClicks: 0,
          uiErrors: 0,
          slowInteractions: 0,
          searchZeroResults: 0,
          flowAbandoned: 0,
          openFeedbackCount: 0,
        },
      ],
    });
    const cashierUnder = cashierInsights.underutilizedFeatures.map((u) => u.featureKey);
    expect(cashierUnder).toContain("pos");
    expect(cashierUnder).toContain("appearance");
    expect(cashierUnder).not.toContain("admin:users");
    expect(cashierUnder).not.toContain("operations:ap");
    expect(cashierUnder).not.toContain("admin:ux-telemetry");

    // Owner sees eligible zero-visit and low-adoption (<2% & visits <= 2) features
    const ownerInsights = computeUxFrictionInsights({
      roleFilter: "owner",
      features: [
        {
          featureKey: "pos",
          visits: 100,
          interactions: 200,
          uniqueSessions: 25,
          uniqueUsers: 5,
          medianDwellMs: 10_000,
          rageClicks: 0,
          deadClicks: 0,
          uiErrors: 0,
          slowInteractions: 0,
          searchZeroResults: 0,
          flowAbandoned: 0,
          openFeedbackCount: 0,
        },
        {
          featureKey: "forecasting",
          visits: 1, // < 2% of 101 and <= 2
          interactions: 0,
          uniqueSessions: 1,
          uniqueUsers: 1,
          medianDwellMs: 1_000,
          rageClicks: 0,
          deadClicks: 0,
          uiErrors: 0,
          slowInteractions: 0,
          searchZeroResults: 0,
          flowAbandoned: 0,
          openFeedbackCount: 0,
        },
      ],
    });
    const ownerKeys = ownerInsights.underutilizedFeatures.map((u) => u.featureKey);
    expect(ownerKeys).toContain("admin:users");
    expect(ownerKeys).toContain("forecasting");
    expect(ownerKeys).not.toContain("pos");
    expect(ownerKeys).not.toContain("admin:ux-telemetry");

    // Unknown feature fallback label
    expect(getUxFeatureDefinition("custom:flash_promo").label).toBe("Custom · Flash Promo");
  });

  it("scrubs ASCII control chars, credentials, tokens, emails, phones, PINs, prototype keys, and enforces 10-key / 1 KiB metadata caps", () => {
    expect(sanitizeTelemetryIdentifier("  \u0000\u0007Checkout   \nBtn \u007F ", 80)).toBe(
      "Checkout Btn"
    );
    expect(sanitizeTelemetryIdentifier("   \u0001\n ", 80)).toBeNull();
    expect(sanitizeTelemetryIdentifier("Authorization Bearer secret_token_xyz123456", 120)).toBe(
      "Authorization Bearer [REDACTED]"
    );
    expect(sanitizeTelemetryIdentifier("Key AIzaSyDummyGoogleKey1234567890", 120)).toBe(
      "Key [REDACTED_TOKEN]"
    );
    expect(sanitizeTelemetryIdentifier("pos_live_abcd1234efgh5678", 120)).toBe("[REDACTED_TOKEN]");
    expect(sanitizeTelemetryIdentifier("Token smos_at_abcd1234efgh5678", 120)).toBe(
      "Token [REDACTED_TOKEN]"
    );
    expect(sanitizeTelemetryIdentifier("Sess v1.key1234.payload_abcdef123456", 120)).toBe(
      "Sess [REDACTED_TOKEN]"
    );
    expect(sanitizeTelemetryIdentifier("Contact jane.doe@supermarket.local now", 120)).toBe(
      "Contact [REDACTED_EMAIL] now"
    );
    expect(sanitizeTelemetryIdentifier("Call +855 12 345 6789", 120)).toBe(
      "Call [REDACTED_PHONE]"
    );
    expect(sanitizeTelemetryIdentifier("1234", 80)).toBe("[REDACTED_PIN]");
    expect(sanitizeTelemetryIdentifier("very-long-control-identifier", 9)).toBe("very-long");

    const dirtyMeta: Record<string, unknown> = {
      apiKey: "pos_live_secret12345678",
      pin: "9999",
      customerPhone: "012-345-6789",
      email: "user@example.com",
      queryLength: 6,
      retryable: true,
      note: "Failed on Bearer abcdef123456",
      k4: 4,
      k5: 5,
      k6: 6,
      k7: 7,
      k8: 8,
      k9: 9,
      k10: 10,
      k11: 11,
    };
    Object.defineProperty(dirtyMeta, "__proto__", {
      value: { polluted: true },
      enumerable: true,
    });

    const sanitized = sanitizeTelemetryMetadata(dirtyMeta);
    expect(sanitized).not.toBeNull();
    expect(sanitized!["apiKey"]).toBe("[REDACTED]");
    expect(sanitized!["pin"]).toBe("[REDACTED]");
    expect(sanitized!["customerPhone"]).toBe("[REDACTED]");
    expect(sanitized!["email"]).toBe("[REDACTED]");
    expect(sanitized!["queryLength"]).toBe(6);
    expect(sanitized!["retryable"]).toBe(true);
    expect(sanitized!["note"]).toBe("Failed on Bearer [REDACTED]");
    expect(Object.keys(sanitized!)).toHaveLength(10);
    expect(Object.prototype.hasOwnProperty.call(sanitized!, "__proto__")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(sanitized!, "k11")).toBe(false);

    // 1 KiB payload budget cap
    const oversized = sanitizeTelemetryMetadata({
      a: "x".repeat(180),
      b: "x".repeat(180),
      c: "x".repeat(180),
      d: "x".repeat(180),
      e: "x".repeat(180),
      f: "x".repeat(180),
      g: "x".repeat(180),
    });
    expect(oversized).not.toBeNull();
    expect(new TextEncoder().encode(JSON.stringify(oversized)).byteLength).toBeLessThanOrEqual(
      1024
    );
  });
});
