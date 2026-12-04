import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  UserRole,
  UxTelemetryDashboardDto,
  UxTelemetryEventType,
  UxUsabilityGrade,
} from "@supermarket/shared/dtos";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Compass,
  Download,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { apiDelete, apiGet } from "../api";
import { ConfirmActionButton } from "./ConfirmActionButton";

type FrictionFilterType =
  | "all"
  | "rage_click"
  | "dead_click"
  | "ui_error"
  | "slow_interaction"
  | "search_zero_results"
  | "flow_abandoned";

const PERIOD_OPTIONS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 7, label: "Last 7 days" },
  { value: 14, label: "Last 14 days" },
  { value: 30, label: "Last 30 days" },
  { value: 90, label: "Last 90 days" },
];

const ROLE_OPTIONS: ReadonlyArray<{ value: UserRole | "all"; label: string }> = [
  { value: "all", label: "All Roles" },
  { value: "owner", label: "Owner" },
  { value: "manager", label: "Manager" },
  { value: "cashier", label: "Cashier" },
  { value: "stock_clerk", label: "Stock Clerk" },
  { value: "accountant", label: "Accountant" },
];

const FRICTION_EVENT_OPTIONS: ReadonlyArray<{ value: FrictionFilterType; label: string }> = [
  { value: "all", label: "All Friction Signals" },
  { value: "rage_click", label: "Rage Click" },
  { value: "dead_click", label: "Dead Click" },
  { value: "ui_error", label: "UI / API Error" },
  { value: "slow_interaction", label: "Slow Interaction (>=200ms)" },
  { value: "search_zero_results", label: "Zero-Result Search" },
  { value: "flow_abandoned", label: "Flow Abandoned" },
];

const FEATURE_ROLE_SCOPE: Record<string, readonly UserRole[]> = {
  overview: ["owner", "manager", "accountant"],
  pos: ["owner", "manager", "cashier"],
  catalog: ["owner", "manager", "cashier", "stock_clerk"],
  "operations:receiving": ["owner", "manager", "stock_clerk"],
  "operations:ap": ["owner", "manager", "accountant"],
  "operations:orders": ["owner", "manager", "accountant"],
  "operations:transfers": ["owner", "manager", "stock_clerk", "accountant"],
  "operations:low-stock": ["owner", "manager", "stock_clerk", "accountant"],
  "operations:production": ["owner", "manager", "stock_clerk"],
  "operations:shelf": ["owner", "manager", "stock_clerk"],
  "operations:tasks": ["owner", "manager", "stock_clerk"],
  "operations:suppliers": ["owner", "manager", "accountant"],
  loyalty: ["owner", "manager", "accountant"],
  "loyalty:stored-value": ["owner", "manager", "accountant"],
  "shift-diagnostics": ["owner", "manager", "accountant"],
  "abc-lp": ["owner", "manager", "accountant"],
  forecasting: ["owner", "manager", "accountant"],
  "admin:users": ["owner"],
  "admin:settings": ["owner", "manager"],
  "admin:audit": ["owner", "manager", "accountant"],
  "admin:fiscal": ["owner", "manager", "accountant"],
  "admin:pos-connectors": ["owner", "manager", "accountant"],
  "admin:ux-telemetry": ["owner"],
  "admin:reconciliation": ["owner", "manager", "accountant"],
  "admin:pipeline": ["owner", "manager", "accountant"],
  appearance: ["owner", "manager", "cashier", "stock_clerk", "accountant"],
};

function gradeLabel(grade: UxUsabilityGrade): string {
  switch (grade) {
    case "critical_friction":
      return "Critical Friction";
    case "needs_improvement":
      return "Needs Improvement";
    case "watch":
      return "Watch";
    case "healthy":
      return "Healthy";
  }
}

function gradeTagClass(grade: UxUsabilityGrade): string {
  switch (grade) {
    case "critical_friction":
      return "tag-red";
    case "needs_improvement":
      return "tag-amber";
    case "watch":
      return "tag-blue";
    case "healthy":
      return "tag-green";
  }
}

function eventTypeLabel(eventType: UxTelemetryEventType): string {
  switch (eventType) {
    case "rage_click":
      return "Rage Click";
    case "dead_click":
      return "Dead Click";
    case "ui_error":
      return "UI / API Error";
    case "slow_interaction":
      return "Slow Interaction";
    case "search_zero_results":
      return "Zero-Result Search";
    case "flow_abandoned":
      return "Flow Abandoned";
    case "view_visit":
      return "View Visit";
    case "subtab_switch":
      return "Sub-Tab Switch";
    case "interaction":
      return "Interaction";
    case "dwell_exit":
      return "Dwell Exit";
  }
}

function eventTypeTagClass(eventType: UxTelemetryEventType): string {
  switch (eventType) {
    case "rage_click":
    case "ui_error":
      return "tag-red";
    case "dead_click":
    case "flow_abandoned":
      return "tag-amber";
    case "slow_interaction":
    case "search_zero_results":
      return "tag-blue";
    default:
      return "tag-neutral";
  }
}

function formatDwell(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "0s";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const totalSec = Math.round(ms / 1000);
  if (totalSec < 60) return `${totalSec}s`;
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
}

function formatRoleLabel(role: UserRole): string {
  switch (role) {
    case "stock_clerk":
      return "Stock Clerk";
    case "owner":
      return "Owner";
    case "manager":
      return "Manager";
    case "cashier":
      return "Cashier";
    case "accountant":
      return "Accountant";
  }
}

function formatTimestamp(iso: string): string {
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return iso;
  return new Date(parsed).toLocaleString();
}

export function UxTelemetryTab({
  userRole,
  onFeedback,
  onError,
}: {
  userRole: UserRole;
  onFeedback?: (msg: string) => void;
  onError?: (msg: string) => void;
}) {
  const isOwner = userRole === "owner";
  const [days, setDays] = useState<number>(30);
  const [roleFilter, setRoleFilter] = useState<UserRole | "all">("all");
  const [eventFilter, setEventFilter] = useState<FrictionFilterType>("all");
  const [dashboard, setDashboard] = useState<UxTelemetryDashboardDto | null>(null);
  const [loading, setLoading] = useState(isOwner);
  const [purging, setPurging] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const onFeedbackRef = useRef(onFeedback);
  onFeedbackRef.current = onFeedback;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const loadDashboard = useCallback(
    async (signal?: AbortSignal) => {
      if (!isOwner) return;
      setLoading(true);
      setLocalError(null);
      try {
        const qs = new URLSearchParams({
          days: String(days),
          role: roleFilter,
        });
        const res = await apiGet<UxTelemetryDashboardDto>(
          `/api/telemetry/summary?${qs.toString()}`,
          signal
        );
        if (signal?.aborted) return;
        setDashboard(res);
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          const msg =
            err instanceof Error ? err.message : "Failed loading UX behavior telemetry.";
          setLocalError(msg);
          onErrorRef.current?.(msg);
        }
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [isOwner, days, roleFilter]
  );

  useEffect(() => {
    if (!isOwner) {
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    void loadDashboard(controller.signal);
    return () => controller.abort();
  }, [isOwner, loadDashboard]);

  const handlePurgeOldTelemetry = async () => {
    if (!isOwner || purging) return;
    setPurging(true);
    setLocalError(null);
    try {
      const res = await apiDelete<{ deletedCount: number; olderThanDays: number }>(
        "/api/telemetry/events?olderThanDays=90"
      );
      onFeedbackRef.current?.(
        `Purged ${res.deletedCount.toLocaleString()} UX telemetry event${
          res.deletedCount === 1 ? "" : "s"
        } older than ${res.olderThanDays} days.`
      );
      await loadDashboard();
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Failed purging UX telemetry events.";
      setLocalError(msg);
      onErrorRef.current?.(msg);
    } finally {
      setPurging(false);
    }
  };

  const sortedFeatures = useMemo(() => {
    if (!dashboard) return [];
    return [...dashboard.features].sort((a, b) => {
      if (b.frictionScore !== a.frictionScore) return b.frictionScore - a.frictionScore;
      if (b.rawFrictionCount !== a.rawFrictionCount) {
        return b.rawFrictionCount - a.rawFrictionCount;
      }
      return b.visits - a.visits;
    });
  }, [dashboard]);

  const topNeedsImprovement = useMemo(() => {
    return (
      sortedFeatures.find(
        (f) =>
          f.usabilityGrade === "critical_friction" ||
          f.usabilityGrade === "needs_improvement"
      ) ??
      sortedFeatures.find((f) => f.frictionScore > 0 || f.rawFrictionCount > 0) ??
      null
    );
  }, [sortedFeatures]);

  const filteredRecentEvents = useMemo(() => {
    if (!dashboard) return [];
    if (eventFilter === "all") return dashboard.recentFrictionEvents;
    return dashboard.recentFrictionEvents.filter((ev) => ev.eventType === eventFilter);
  }, [dashboard, eventFilter]);

  const exportQuery = `days=${days}&role=${encodeURIComponent(roleFilter)}`;

  if (!isOwner) {
    return (
      <section className="panel" aria-label="UX Telemetry access restricted">
        <h2 className="panel-title">Owner Access Required</h2>
        <p className="panel-desc">
          UX behavior and usability friction telemetry statistics and exports are restricted to
          the store owner.
        </p>
      </section>
    );
  }

  return (
    <div className="stack-md">
      <section className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">
              <BarChart3
                size={16}
                aria-hidden="true"
                style={{ verticalAlign: "middle", marginRight: 6 }}
              />
              Privacy-First UX Behavior &amp; Friction Analytics
            </h2>
            <p className="panel-desc">
              Aggregates navigation depth, INP latency (&ge;200ms), rage/dead clicks, API errors,
              abandoned dialogs, and zero-result searches with automatic PII/credential scrubbing.
            </p>
          </div>
          <div className="toolbar" style={{ marginBottom: 0 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <label
                htmlFor="ux-telemetry-days-select"
                style={{ fontSize: 12, color: "var(--ink-secondary)" }}
              >
                Period
              </label>
              <select
                id="ux-telemetry-days-select"
                className="select"
                value={days}
                onChange={(e) => setDays(Number(e.target.value))}
              >
                {PERIOD_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <label
                htmlFor="ux-telemetry-role-select"
                style={{ fontSize: 12, color: "var(--ink-secondary)" }}
              >
                Role
              </label>
              <select
                id="ux-telemetry-role-select"
                className="select"
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value as UserRole | "all")}
              >
                {ROLE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <button
              id="ux-telemetry-refresh-btn"
              type="button"
              className="btn btn-sm"
              disabled={loading}
              onClick={() => void loadDashboard()}
            >
              <RefreshCw size={13} aria-hidden="true" />{" "}
              {loading ? "Loading..." : "Refresh"}
            </button>
            <a
              id="ux-telemetry-export-csv"
              className="btn btn-sm"
              href={`/api/exports/ux-telemetry.csv?${exportQuery}`}
              download
            >
              <Download size={13} aria-hidden="true" /> Export CSV
            </a>
            <a
              id="ux-telemetry-export-json"
              className="btn btn-sm"
              href={`/api/exports/ux-telemetry.json?${exportQuery}`}
              download
            >
              <Download size={13} aria-hidden="true" /> Export JSON
            </a>
            {isOwner ? (
              <ConfirmActionButton
                id="ux-telemetry-purge-btn"
                label={
                  <>
                    <Trash2 size={13} aria-hidden="true" /> Purge Old Telemetry (&gt;90d)
                  </>
                }
                confirmLabel="Confirm Purge (>90d)"
                confirmClassName="btn btn-danger btn-sm"
                disabled={purging || loading}
                onConfirm={handlePurgeOldTelemetry}
              />
            ) : null}
          </div>
        </div>

        {localError ? (
          <div className="banner banner-red" role="alert" style={{ marginTop: 12 }}>
            <span>{localError}</span>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setLocalError(null)}
            >
              Dismiss
            </button>
          </div>
        ) : null}

        {loading && !dashboard ? (
          <div style={{ padding: "18px 0", color: "var(--ink-secondary)" }}>
            Loading UX behavior telemetry &amp; friction insights...
          </div>
        ) : null}

        {dashboard ? (
          <div className="kpi-strip" style={{ marginTop: 14 }}>
            <article className="kpi-tile">
              <div className="kpi-label">Usability Health Score</div>
              <div className="kpi-value mono">{dashboard.overallHealthScore}/100</div>
              <div className="kpi-sub" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <span className={`tag ${gradeTagClass(dashboard.overallGrade)}`}>
                  {gradeLabel(dashboard.overallGrade)}
                </span>
                <span>{dashboard.windowDays}-day window</span>
              </div>
            </article>

            <article className="kpi-tile">
              <div className="kpi-label">Total Friction Signals</div>
              <div className="kpi-value mono">
                {dashboard.summary.totalFrictionEvents.toLocaleString()}
              </div>
              <div className="kpi-sub">
                {dashboard.summary.frictionRatePct.toFixed(1)}% rate ·{" "}
                {dashboard.summary.rageClicks} rage · {dashboard.summary.deadClicks} dead ·{" "}
                {dashboard.summary.uiErrors} errors
              </div>
            </article>

            <article className="kpi-tile">
              <div className="kpi-label">Tracked Visits / Interactions</div>
              <div className="kpi-value mono">
                {dashboard.summary.totalVisits.toLocaleString()} /{" "}
                {dashboard.summary.totalInteractions.toLocaleString()}
              </div>
              <div className="kpi-sub">
                {dashboard.summary.activeSessions} sessions · {dashboard.summary.activeUsers}{" "}
                users · {formatDwell(dashboard.summary.medianDwellMs)} median dwell
              </div>
            </article>

            <article className="kpi-tile">
              <div className="kpi-label">#1 Needs Improvement</div>
              <div
                className="kpi-value"
                style={{ fontSize: "1rem", lineHeight: 1.3, marginTop: 4 }}
              >
                {topNeedsImprovement ? topNeedsImprovement.label : "No Active Friction"}
              </div>
              <div className="kpi-sub">
                {topNeedsImprovement
                  ? `Score ${topNeedsImprovement.frictionScore} · ${topNeedsImprovement.rawFrictionCount} signal${
                      topNeedsImprovement.rawFrictionCount === 1 ? "" : "s"
                    }`
                  : "All tracked routes look healthy"}
              </div>
            </article>
          </div>
        ) : null}
      </section>

      {dashboard ? (
        <>
          <section className="panel">
            <div className="panel-header">
              <div>
                <h3 className="panel-title">
                  <AlertTriangle
                    size={15}
                    aria-hidden="true"
                    style={{ verticalAlign: "middle", marginRight: 6 }}
                  />
                  Feature Usability &amp; Friction Leaderboard ({sortedFeatures.length})
                </h3>
                <p className="panel-desc">
                  Sorted by weighted usability friction score (worst first) so engineering &amp;
                  store ops prioritize the highest-impact workflows.
                </p>
              </div>
            </div>

            {sortedFeatures.length === 0 ? (
              <div style={{ padding: "14px 0", color: "var(--ink-secondary)" }}>
                No feature behavior events recorded yet for this window and role filter.
              </div>
            ) : (
              <div
                className="table-wrap"
                role="region"
                aria-label="Feature usability and friction leaderboard"
                tabIndex={0}
              >
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Feature &amp; Role Scope</th>
                      <th className="text-right">Visits &amp; Median Dwell</th>
                      <th className="text-right">Interactions</th>
                      <th>Friction Breakdown</th>
                      <th>Friction Score &amp; Grade</th>
                      <th>Actionable Recommendations</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sortedFeatures.map((feat) => {
                      const roles = FEATURE_ROLE_SCOPE[feat.featureKey] ?? [];
                      return (
                        <tr key={feat.featureKey}>
                          <td>
                            <div style={{ fontWeight: 600, color: "var(--ink-primary)" }}>
                              {feat.label}
                            </div>
                            <div
                              className="mono"
                              style={{ fontSize: 11, color: "var(--ink-muted)", marginTop: 2 }}
                            >
                              {feat.featureKey}
                            </div>
                            {roles.length > 0 ? (
                              <div
                                style={{
                                  display: "flex",
                                  flexWrap: "wrap",
                                  gap: 4,
                                  marginTop: 6,
                                }}
                              >
                                {roles.map((r) => (
                                  <span key={r} className="tag tag-neutral">
                                    {formatRoleLabel(r)}
                                  </span>
                                ))}
                              </div>
                            ) : null}
                          </td>
                          <td className="text-right">
                            <div className="mono">{feat.visits.toLocaleString()} visits</div>
                            <div style={{ fontSize: 12, color: "var(--ink-secondary)" }}>
                              {formatDwell(feat.medianDwellMs)} dwell · {feat.uniqueUsers} staff
                            </div>
                          </td>
                          <td className="text-right mono">
                            {feat.interactions.toLocaleString()}
                          </td>
                          <td>
                            <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                              {feat.rageClicks > 0 ? (
                                <span className="tag tag-red">Rage: {feat.rageClicks}</span>
                              ) : null}
                              {feat.uiErrors > 0 ? (
                                <span className="tag tag-red">Errors: {feat.uiErrors}</span>
                              ) : null}
                              {feat.deadClicks > 0 ? (
                                <span className="tag tag-amber">Dead: {feat.deadClicks}</span>
                              ) : null}
                              {feat.flowAbandoned > 0 ? (
                                <span className="tag tag-amber">
                                  Abandoned: {feat.flowAbandoned}
                                </span>
                              ) : null}
                              {feat.slowInteractions > 0 ? (
                                <span className="tag tag-blue">
                                  Slow: {feat.slowInteractions}
                                </span>
                              ) : null}
                              {feat.searchZeroResults > 0 ? (
                                <span className="tag tag-blue">
                                  Zero Search: {feat.searchZeroResults}
                                </span>
                              ) : null}
                              {feat.openFeedbackCount > 0 ? (
                                <span className="tag tag-neutral">
                                  Feedback: {feat.openFeedbackCount}
                                </span>
                              ) : null}
                              {feat.rawFrictionCount === 0 ? (
                                <span className="tag tag-green">Clean</span>
                              ) : null}
                            </div>
                          </td>
                          <td>
                            <div className="mono" style={{ fontWeight: 700 }}>
                              {feat.frictionScore}/100 ({feat.frictionRatePct.toFixed(1)}%)
                            </div>
                            <div style={{ marginTop: 4 }}>
                              <span className={`tag ${gradeTagClass(feat.usabilityGrade)}`}>
                                {gradeLabel(feat.usabilityGrade)}
                              </span>
                            </div>
                          </td>
                          <td>
                            {feat.recommendations.length > 0 ? (
                              <ul
                                style={{
                                  margin: 0,
                                  paddingLeft: 16,
                                  fontSize: 12,
                                  color: "var(--ink-secondary)",
                                  display: "grid",
                                  gap: 4,
                                }}
                              >
                                {feat.recommendations.map((rec, idx) => (
                                  <li key={`${feat.featureKey}-rec-${idx}`}>{rec}</li>
                                ))}
                              </ul>
                            ) : (
                              <span style={{ fontSize: 12, color: "var(--ink-muted)" }}>
                                Operating cleanly; no usability interventions required.
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <div className="grid-2">
            <section className="panel">
              <div className="panel-header">
                <div>
                  <h3 className="panel-title">Top Element Friction Hotspots</h3>
                  <p className="panel-desc">
                    Specific controls and API targets driving repeat rage clicks, dead clicks, or
                    failures.
                  </p>
                </div>
              </div>
              {dashboard.hotspots.length === 0 ? (
                <div style={{ padding: "12px 0", color: "var(--ink-secondary)" }}>
                  No element friction hotspots recorded in this window.
                </div>
              ) : (
                <div
                  className="table-wrap"
                  role="region"
                  aria-label="Top element friction hotspots"
                  tabIndex={0}
                >
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Control / Target</th>
                        <th>Signal</th>
                        <th className="text-right">Hits</th>
                        <th className="text-right">Staff</th>
                        <th>Last Seen</th>
                      </tr>
                    </thead>
                    <tbody>
                      {dashboard.hotspots.map((spot, idx) => (
                        <tr
                          key={`${spot.featureKey}-${spot.eventType}-${spot.targetId ?? idx}`}
                        >
                          <td>
                            <div style={{ fontWeight: 600, color: "var(--ink-primary)" }}>
                              {spot.targetLabel || spot.targetId || "Unnamed control"}
                            </div>
                            <div style={{ fontSize: 11, color: "var(--ink-muted)" }}>
                              {spot.label}
                              {spot.targetId ? (
                                <span className="mono"> · #{spot.targetId}</span>
                              ) : null}
                              {spot.errorCode ? (
                                <span className="mono"> · {spot.errorCode}</span>
                              ) : null}
                            </div>
                          </td>
                          <td>
                            <span className={`tag ${eventTypeTagClass(spot.eventType)}`}>
                              {eventTypeLabel(spot.eventType)}
                            </span>
                          </td>
                          <td className="text-right mono">{spot.occurrences}</td>
                          <td className="text-right mono">{spot.affectedUsers}</td>
                          <td style={{ fontSize: 12, color: "var(--ink-secondary)" }}>
                            {formatTimestamp(spot.lastSeenAt)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="panel">
              <div className="panel-header">
                <div>
                  <h3 className="panel-title">Role Experience Breakdown</h3>
                  <p className="panel-desc">
                    Compares feature activity and friction rate across store operational roles.
                  </p>
                </div>
              </div>
              {dashboard.roleBreakdown.length === 0 ? (
                <div style={{ padding: "12px 0", color: "var(--ink-secondary)" }}>
                  No role telemetry recorded in this window.
                </div>
              ) : (
                <div
                  className="table-wrap"
                  role="region"
                  aria-label="Role experience breakdown"
                  tabIndex={0}
                >
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Role</th>
                        <th className="text-right">Staff</th>
                        <th className="text-right">Visits</th>
                        <th className="text-right">Interactions</th>
                        <th className="text-right">Friction</th>
                        <th>Top Feature</th>
                      </tr>
                    </thead>
                    <tbody>
                      {dashboard.roleBreakdown.map((rb) => (
                        <tr key={rb.role}>
                          <td>
                            <span className="tag tag-neutral">{formatRoleLabel(rb.role)}</span>
                          </td>
                          <td className="text-right mono">{rb.uniqueUsers}</td>
                          <td className="text-right mono">{rb.visits.toLocaleString()}</td>
                          <td className="text-right mono">{rb.interactions.toLocaleString()}</td>
                          <td className="text-right">
                            <span
                              className={`tag ${
                                rb.frictionRatePct >= 15
                                  ? "tag-red"
                                  : rb.frictionRatePct >= 5
                                    ? "tag-amber"
                                    : "tag-green"
                              }`}
                            >
                              {rb.frictionCount} ({rb.frictionRatePct.toFixed(1)}%)
                            </span>
                          </td>
                          <td style={{ fontSize: 12, color: "var(--ink-secondary)" }}>
                            {rb.topFeatureLabel || "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>

          <div className="grid-2">
            <section className="panel">
              <div className="panel-header">
                <div>
                  <h3 className="panel-title">
                    <Compass
                      size={15}
                      aria-hidden="true"
                      style={{ verticalAlign: "middle", marginRight: 6 }}
                    />
                    Underutilized / Undiscovered Features (
                    {dashboard.underutilizedFeatures.length})
                  </h3>
                  <p className="panel-desc">
                    Role-scoped modules with 0 or &lt;2% navigation share that may need clearer
                    entry points or staff onboarding.
                  </p>
                </div>
              </div>
              {dashboard.underutilizedFeatures.length === 0 ? (
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    padding: "12px 0",
                    color: "var(--ink-secondary)",
                  }}
                >
                  <CheckCircle2 size={16} aria-hidden="true" />
                  <span>All scoped platform modules show active staff discovery.</span>
                </div>
              ) : (
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fill, minmax(230px, 1fr))",
                    gap: 10,
                    marginTop: 10,
                  }}
                >
                  {dashboard.underutilizedFeatures.map((uf) => (
                    <article
                      key={uf.featureKey}
                      className="kpi-tile"
                      style={{ padding: 12 }}
                    >
                      <div style={{ fontWeight: 600, color: "var(--ink-primary)", fontSize: 13 }}>
                        {uf.label}
                      </div>
                      <div
                        className="mono"
                        style={{ fontSize: 11, color: "var(--ink-muted)", marginTop: 2 }}
                      >
                        {uf.featureKey} · {uf.visits} visits ({uf.adoptionPct.toFixed(1)}%)
                      </div>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginTop: 8 }}>
                        {uf.roles.map((r) => (
                          <span key={r} className="tag tag-neutral">
                            {formatRoleLabel(r)}
                          </span>
                        ))}
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>

            <section className="panel">
              <div className="panel-header">
                <div>
                  <h3 className="panel-title">
                    <Activity
                      size={15}
                      aria-hidden="true"
                      style={{ verticalAlign: "middle", marginRight: 6 }}
                    />
                    Daily Activity vs Friction Trend
                  </h3>
                  <p className="panel-desc">
                    Daily visits, active interactions, and friction spikes across the selected
                    reporting period.
                  </p>
                </div>
              </div>
              {dashboard.trend.length === 0 ? (
                <div style={{ padding: "12px 0", color: "var(--ink-secondary)" }}>
                  No daily telemetry buckets available yet.
                </div>
              ) : (
                <div
                  className="table-wrap"
                  role="region"
                  aria-label="Daily activity versus friction trend"
                  tabIndex={0}
                >
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Date (UTC)</th>
                        <th className="text-right">Visits</th>
                        <th className="text-right">Interactions</th>
                        <th className="text-right">Friction</th>
                        <th>Signal Mix</th>
                      </tr>
                    </thead>
                    <tbody>
                      {dashboard.trend.map((pt) => (
                        <tr key={pt.date}>
                          <td className="mono">{pt.date}</td>
                          <td className="text-right mono">{pt.visits}</td>
                          <td className="text-right mono">{pt.interactions}</td>
                          <td className="text-right">
                            <span
                              className={`tag ${
                                pt.frictionCount > 0 ? "tag-amber" : "tag-green"
                              }`}
                            >
                              {pt.frictionCount}
                            </span>
                          </td>
                          <td style={{ fontSize: 12, color: "var(--ink-secondary)" }}>
                            Rage {pt.rageClicks} · Dead {pt.deadClicks} · Err {pt.uiErrors} · Slow{" "}
                            {pt.slowInteractions}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>

          <section className="panel">
            <div className="panel-header">
              <div>
                <h3 className="panel-title">
                  Recent Friction Events ({filteredRecentEvents.length})
                </h3>
                <p className="panel-desc">
                  Latest redacted behavior signals (8-char session prefix only; zero staff names,
                  PINs, or search queries stored).
                </p>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <label
                  htmlFor="ux-telemetry-event-filter"
                  style={{ fontSize: 12, color: "var(--ink-secondary)" }}
                >
                  Signal Type
                </label>
                <select
                  id="ux-telemetry-event-filter"
                  className="select"
                  value={eventFilter}
                  onChange={(e) => setEventFilter(e.target.value as FrictionFilterType)}
                >
                  {FRICTION_EVENT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {filteredRecentEvents.length === 0 ? (
              <div style={{ padding: "12px 0", color: "var(--ink-secondary)" }}>
                No matching recent friction events found.
              </div>
            ) : (
              <div
                className="table-wrap"
                role="region"
                aria-label="Recent friction events log"
                tabIndex={0}
              >
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Occurred</th>
                      <th>Role</th>
                      <th>Session</th>
                      <th>Signal</th>
                      <th>Feature</th>
                      <th>Control / Target</th>
                      <th>Detail</th>
                      <th>Viewport</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRecentEvents.map((ev) => (
                      <tr key={ev.id}>
                        <td style={{ fontSize: 12, color: "var(--ink-secondary)" }}>
                          {formatTimestamp(ev.occurredAt)}
                        </td>
                        <td>
                          <span className="tag tag-neutral">
                            {formatRoleLabel(ev.userRole)}
                          </span>
                        </td>
                        <td className="mono" style={{ fontSize: 12 }}>
                          {ev.sessionKey.slice(0, 8)}
                        </td>
                        <td>
                          <span className={`tag ${eventTypeTagClass(ev.eventType)}`}>
                            {eventTypeLabel(ev.eventType)}
                          </span>
                        </td>
                        <td>
                          <div>{ev.featureLabel}</div>
                          <div className="mono" style={{ fontSize: 11, color: "var(--ink-muted)" }}>
                            {ev.featureKey}
                          </div>
                        </td>
                        <td>
                          <div>{ev.targetLabel || ev.targetId || "—"}</div>
                          {ev.targetId ? (
                            <div className="mono" style={{ fontSize: 11, color: "var(--ink-muted)" }}>
                              {ev.targetId}
                            </div>
                          ) : null}
                        </td>
                        <td className="mono" style={{ fontSize: 12 }}>
                          {[
                            ev.durationMs !== null ? `${ev.durationMs}ms` : null,
                            ev.statusCode !== null ? `HTTP ${ev.statusCode}` : null,
                            ev.errorCode ?? null,
                          ]
                            .filter(Boolean)
                            .join(" · ") || "—"}
                        </td>
                        <td>
                          <span className="tag tag-neutral">{ev.viewportClass}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}
