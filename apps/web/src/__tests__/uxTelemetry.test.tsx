import type { UxTelemetryDashboardDto } from "@supermarket/shared/dtos";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UxTelemetryTab } from "../components/UxTelemetryTab";
import { clearRecentClientErrors, reportClientError } from "../lib/telemetry";
import {
  flushUxTelemetryForTest,
  getUxTrackerStateForTest,
  setUxTrackingRoute,
  startUxTracking,
  stopUxTracking,
  trackUxEvent,
} from "../lib/uxTracker";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeDashboard(overrides: Partial<UxTelemetryDashboardDto> = {}): UxTelemetryDashboardDto {
  return {
    windowDays: 30,
    roleFilter: "all",
    generatedAt: "2026-12-04T15:00:00.000Z",
    overallHealthScore: 68,
    overallGrade: "watch",
    summary: {
      totalEvents: 120,
      totalVisits: 45,
      totalInteractions: 61,
      totalFrictionEvents: 14,
      frictionRatePct: 13.2,
      activeSessions: 12,
      activeUsers: 5,
      medianDwellMs: 14_000,
      rageClicks: 4,
      deadClicks: 3,
      uiErrors: 3,
      slowInteractions: 2,
      searchZeroResults: 1,
      flowAbandoned: 1,
    },
    features: [
      {
        featureKey: "overview",
        viewKey: "overview",
        subTab: null,
        label: "Overview",
        visits: 25,
        interactions: 35,
        uniqueSessions: 8,
        uniqueUsers: 3,
        medianDwellMs: 18_000,
        rageClicks: 0,
        deadClicks: 0,
        uiErrors: 0,
        slowInteractions: 0,
        searchZeroResults: 0,
        flowAbandoned: 0,
        openFeedbackCount: 0,
        rawFrictionCount: 0,
        frictionScore: 0,
        frictionRatePct: 0,
        usabilityGrade: "healthy",
        recommendations: [],
      },
      {
        featureKey: "pos",
        viewKey: "pos",
        subTab: null,
        label: "POS Terminal",
        visits: 20,
        interactions: 26,
        uniqueSessions: 6,
        uniqueUsers: 2,
        medianDwellMs: 42_000,
        rageClicks: 4,
        deadClicks: 3,
        uiErrors: 3,
        slowInteractions: 2,
        searchZeroResults: 1,
        flowAbandoned: 1,
        openFeedbackCount: 1,
        rawFrictionCount: 15,
        frictionScore: 75,
        frictionRatePct: 30.4,
        usabilityGrade: "critical_friction",
        recommendations: [
          "Investigate 4 rapid repeat clicks; add immediate pending state and responsive targets.",
          "Resolve 3 UI/API errors interrupting operator workflows.",
        ],
      },
    ],
    hotspots: [
      {
        featureKey: "pos",
        label: "POS Terminal",
        eventType: "rage_click",
        targetId: "pos-checkout-btn",
        targetLabel: "Checkout",
        errorCode: null,
        occurrences: 4,
        affectedUsers: 2,
        lastSeenAt: "2026-12-04T14:59:00.000Z",
      },
    ],
    roleBreakdown: [
      {
        role: "cashier",
        visits: 20,
        interactions: 26,
        frictionCount: 11,
        frictionRatePct: 23.9,
        uniqueUsers: 2,
        topFeatureKey: "pos",
        topFeatureLabel: "POS Terminal",
      },
    ],
    trend: [
      {
        date: "2026-12-04",
        visits: 45,
        interactions: 61,
        frictionCount: 14,
        uiErrors: 3,
        rageClicks: 4,
        deadClicks: 3,
        slowInteractions: 2,
      },
    ],
    underutilizedFeatures: [
      {
        featureKey: "forecasting",
        viewKey: "forecasting",
        subTab: null,
        label: "Forecasting & Market Basket",
        roles: ["owner", "manager", "accountant"],
        visits: 0,
        adoptionPct: 0,
      },
    ],
    recentFrictionEvents: [
      {
        id: "ev-1",
        sessionKey: "w4sess12",
        userRole: "cashier",
        eventType: "rage_click",
        featureKey: "pos",
        featureLabel: "POS Terminal",
        viewKey: "pos",
        subTab: null,
        targetId: "pos-checkout-btn",
        targetLabel: "Checkout",
        durationMs: null,
        statusCode: null,
        errorCode: null,
        viewportClass: "desktop",
        themeId: "crystal",
        occurredAt: "2026-12-04T14:59:00.000Z",
      },
    ],
    ...overrides,
  };
}

describe("Wave 4 UI: uxTracker & UxTelemetryTab", () => {
  beforeEach(() => {
    stopUxTracking();
    clearRecentClientErrors();
    window.history.replaceState(null, "", "/");
  });

  afterEach(() => {
    stopUxTracking();
    clearRecentClientErrors();
    vi.restoreAllMocks();
  });

  it("uxTracker stays silent when stopped, captures rage/dead clicks, route dwell transitions, and client errors, then flushes batch and aborts cleanly on stop", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse({ accepted: 6 }, 202));

    // 1. Stopped state -> strict no-op
    trackUxEvent({
      eventType: "interaction",
      targetId: "ignored-btn",
    });
    expect(getUxTrackerStateForTest().active).toBe(false);
    expect(getUxTrackerStateForTest().queueLength).toBe(0);
    await flushUxTelemetryForTest();
    expect(fetchSpy).not.toHaveBeenCalled();

    // 2. Start tracking
    startUxTracking({ initialTab: "overview" });
    expect(getUxTrackerStateForTest().active).toBe(true);
    expect(getUxTrackerStateForTest().featureKey).toBe("overview");

    // 3. Rage click (3 rapid clicks on same button) + Dead click (disabled button)
    const activeBtn = document.createElement("button");
    activeBtn.id = "pos-checkout-btn";
    activeBtn.textContent = "Checkout";
    document.body.appendChild(activeBtn);

    const disabledBtn = document.createElement("button");
    disabledBtn.id = "ap-approve-locked";
    disabledBtn.disabled = true;
    disabledBtn.textContent = "Approve Locked";
    document.body.appendChild(disabledBtn);

    fireEvent.click(activeBtn);
    fireEvent.click(activeBtn);
    fireEvent.click(activeBtn);
    fireEvent.click(disabledBtn);

    // 4. Route transitions -> dwell_exit + view_visit, then dwell_exit + subtab_switch
    setUxTrackingRoute("operations", "ap");
    setUxTrackingRoute("operations", "transfers");

    // 5. Client error hook -> ui_error
    reportClientError("CheckoutPanel", new Error("Simulated failure"));

    const queuedTypes = getUxTrackerStateForTest().queuedEvents.map((e) => e.eventType);
    expect(queuedTypes).toContain("view_visit");
    expect(queuedTypes).toContain("rage_click");
    expect(queuedTypes).toContain("dead_click");
    expect(queuedTypes).toContain("dwell_exit");
    expect(queuedTypes).toContain("subtab_switch");
    expect(queuedTypes).toContain("ui_error");

    const rageEvent = getUxTrackerStateForTest().queuedEvents.find(
      (e) => e.eventType === "rage_click"
    );
    expect(rageEvent?.targetId).toBe("pos-checkout-btn");

    const deadEvent = getUxTrackerStateForTest().queuedEvents.find(
      (e) => e.eventType === "dead_click"
    );
    expect(deadEvent?.targetId).toBe("ap-approve-locked");

    // 6. Flush queued batch to POST /api/telemetry/events
    await flushUxTelemetryForTest();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [reqUrl, reqInit] = fetchSpy.mock.calls[0];
    expect(String(reqUrl)).toBe("/api/telemetry/events");
    expect(reqInit?.method).toBe("POST");
    const sentPayload = JSON.parse(String(reqInit?.body)) as { events: unknown[] };
    expect(sentPayload.events.length).toBeGreaterThanOrEqual(6);
    expect(getUxTrackerStateForTest().queueLength).toBe(0);

    // 7. Enqueue more events then call stopUxTracking() -> cleared synchronously with zero POSTs
    trackUxEvent({ eventType: "interaction", targetId: "post-flush-btn" });
    expect(getUxTrackerStateForTest().queueLength).toBe(1);
    stopUxTracking();
    expect(getUxTrackerStateForTest().active).toBe(false);
    expect(getUxTrackerStateForTest().queueLength).toBe(0);
    await flushUxTelemetryForTest();
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    activeBtn.remove();
    disabledBtn.remove();
  });

  it("UxTelemetryTab renders KPIs, worst-first leaderboard, hotspots, underutilized features, filter reloads, and owner-only purge", async () => {
    const requestedUrls: string[] = [];
    let deleteUrlCalled: string | null = null;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      requestedUrls.push(`${init?.method ?? "GET"} ${url}`);
      if (url.startsWith("/api/telemetry/events") && init?.method === "DELETE") {
        deleteUrlCalled = url;
        return jsonResponse({ deletedCount: 12, olderThanDays: 90 });
      }
      if (url.startsWith("/api/telemetry/summary")) {
        const parsed = new URL(url, "http://localhost");
        return jsonResponse(
          makeDashboard({
            windowDays: Number(parsed.searchParams.get("days") ?? "30"),
            roleFilter: (parsed.searchParams.get("role") ?? "all") as UxTelemetryDashboardDto["roleFilter"],
          })
        );
      }
      return jsonResponse({}, 404);
    });

    const onFeedback = vi.fn<(msg: string) => void>();
    render(<UxTelemetryTab userRole="owner" onFeedback={onFeedback} onError={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText("68/100")).toBeInTheDocument();
    });

    expect(screen.getByText("#pos-checkout-btn", { exact: false })).toBeInTheDocument();
    expect(screen.getByText("Forecasting & Market Basket")).toBeInTheDocument();

    // Leaderboard sorts POS Terminal (critical_friction, 75) BEFORE Overview (healthy, 0)
    const leaderboard = screen.getByRole("region", {
      name: /Feature usability and friction leaderboard/i,
    });
    const rows = within(leaderboard).getAllByRole("row");
    expect(rows[1].textContent).toContain("POS Terminal");
    expect(rows[1].textContent).toContain("Critical Friction");
    expect(rows[1].textContent).toContain("Investigate 4 rapid repeat clicks");
    expect(rows[2].textContent).toContain("Overview");
    expect(rows[2].textContent).toContain("Healthy");

    // Export links reflect current filter
    expect(document.getElementById("ux-telemetry-export-csv")?.getAttribute("href")).toBe(
      "/api/exports/ux-telemetry.csv?days=30&role=all"
    );
    expect(document.getElementById("ux-telemetry-export-json")?.getAttribute("href")).toBe(
      "/api/exports/ux-telemetry.json?days=30&role=all"
    );

    // Filter changes trigger reload with updated query & export hrefs
    fireEvent.change(screen.getByLabelText("Period"), { target: { value: "7" } });
    fireEvent.change(screen.getByLabelText("Role"), { target: { value: "cashier" } });

    await waitFor(() => {
      expect(requestedUrls).toContain("GET /api/telemetry/summary?days=7&role=cashier");
      expect(document.getElementById("ux-telemetry-export-csv")?.getAttribute("href")).toBe(
        "/api/exports/ux-telemetry.csv?days=7&role=cashier"
      );
    });

    // Owner confirms two-step Purge Old Telemetry (>90d)
    const purgeBtn = document.getElementById("ux-telemetry-purge-btn")!;
    expect(purgeBtn).toBeInTheDocument();
    fireEvent.click(purgeBtn);
    const confirmPurgeBtn = await screen.findByRole("button", { name: /Confirm Purge/i });
    fireEvent.click(confirmPurgeBtn);

    await waitFor(() => {
      expect(deleteUrlCalled).toBe("/api/telemetry/events?olderThanDays=90");
      expect(onFeedback).toHaveBeenCalledWith(
        expect.stringContaining("Purged 12 UX telemetry events")
      );
    });
  });

  it("UxTelemetryTab blocks non-owner roles (manager, cashier) from loading statistics or rendering exports/purge", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(makeDashboard()));

    const { rerender } = render(
      <UxTelemetryTab userRole="manager" onFeedback={vi.fn()} onError={vi.fn()} />
    );

    expect(screen.getByText("Owner Access Required")).toBeInTheDocument();
    expect(document.getElementById("ux-telemetry-export-csv")).toBeNull();
    expect(document.getElementById("ux-telemetry-export-json")).toBeNull();
    expect(document.getElementById("ux-telemetry-purge-btn")).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();

    rerender(<UxTelemetryTab userRole="cashier" onFeedback={vi.fn()} onError={vi.fn()} />);
    expect(screen.getByText("Owner Access Required")).toBeInTheDocument();
    expect(document.getElementById("ux-telemetry-export-csv")).toBeNull();
    expect(document.getElementById("ux-telemetry-export-json")).toBeNull();
    expect(document.getElementById("ux-telemetry-purge-btn")).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
