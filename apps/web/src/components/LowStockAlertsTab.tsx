import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  LiveLowStockEventDto,
  LiveLowStockResolvedEventDto,
  LiveStockUpdateEventDto,
  LowStockAlertDto,
  UserRole,
} from "@supermarket/shared/dtos";
import { formatMoney } from "@supermarket/shared/money";

type LowStockAlertStatus = LowStockAlertDto["status"];
type LowStockSeverity = LowStockAlertDto["severity"];
import {
  Activity,
  AlertOctagon,
  BellOff,
  BellRing,
  Check,
  Download,
  Edit3,
  ExternalLink,
  RefreshCw,
  ScanSearch,
  ShoppingCart,
} from "lucide-react";
import { apiGet, apiPatch, apiPost } from "../api";

interface LowStockSummary {
  activeCount: number;
  openCount: number;
  acknowledgedCount: number;
  poCreatedCount: number;
  outOfStockCount: number;
  criticalCount: number;
  lowCount: number;
  totalEstimatedReorderCents: number | null;
}

interface SupplierGroupSummary {
  supplierId: string | null;
  supplierName: string;
  supplierCode: string | null;
  alertCount: number;
  totalSuggestedCases: number;
  totalEstimatedCostCents: number | null;
}

interface LowStockAlertsResponse {
  summary?: LowStockSummary;
  alerts: LowStockAlertDto[];
  groupedBySupplier?: SupplierGroupSummary[];
}

interface LiveFeedEntry {
  id: string;
  kind: "stock_updated" | "low_stock_alert" | "low_stock_resolved";
  sku: string;
  productName: string;
  qtyDelta: number | null;
  currentStockUnits: number;
  reorderPointUnits: number;
  severity?: LowStockSeverity;
  locationCode?: string | null;
  triggerSource: string;
  triggerRef: string | null;
  timestamp: string;
}

const SEVERITY_BADGE: Record<LowStockSeverity, { label: string; cls: string }> = {
  out_of_stock: { label: "Out of Stock", cls: "tag-red" },
  critical: { label: "Critical", cls: "tag-amber" },
  low: { label: "Low", cls: "tag-blue" },
};

const ALERT_STATUS_BADGE: Record<LowStockAlertStatus, { label: string; cls: string }> = {
  open: { label: "Open", cls: "tag-red" },
  acknowledged: { label: "Acknowledged", cls: "tag-amber" },
  po_created: { label: "PO Created", cls: "tag-green" },
  resolved: { label: "Resolved", cls: "tag-green" },
  snoozed: { label: "Snoozed", cls: "tag-neutral" },
};

function buildFallbackSummary(
  alerts: LowStockAlertDto[],
  showCosts: boolean
): LowStockSummary {
  let openCount = 0;
  let acknowledgedCount = 0;
  let poCreatedCount = 0;
  let outOfStockCount = 0;
  let criticalCount = 0;
  let lowCount = 0;
  let totalEstimatedReorderCents = 0;

  for (const row of alerts) {
    if (row.status === "open") openCount += 1;
    else if (row.status === "acknowledged") acknowledgedCount += 1;
    else if (row.status === "po_created") poCreatedCount += 1;

    if (row.status === "open" || row.status === "acknowledged" || row.status === "po_created") {
      if (row.severity === "out_of_stock") outOfStockCount += 1;
      else if (row.severity === "critical") criticalCount += 1;
      else if (row.severity === "low") lowCount += 1;

      if (showCosts && typeof row.estimatedOrderCostCents === "number") {
        totalEstimatedReorderCents += row.estimatedOrderCostCents;
      }
    }
  }

  return {
    activeCount: openCount + acknowledgedCount + poCreatedCount,
    openCount,
    acknowledgedCount,
    poCreatedCount,
    outOfStockCount,
    criticalCount,
    lowCount,
    totalEstimatedReorderCents: showCosts ? totalEstimatedReorderCents : null,
  };
}

function isSelectableForPo(status: LowStockAlertStatus): boolean {
  return status === "open" || status === "acknowledged";
}

export function LowStockAlertsTab({
  userRole,
  onFeedback,
  onError,
  onCountsChanged,
  onOpenPurchaseOrders,
}: {
  userRole: UserRole;
  onFeedback: (msg: string) => void;
  onError: (msg: string) => void;
  onCountsChanged?: () => void;
  onOpenPurchaseOrders?: () => void;
}) {
  const canOrder = userRole === "owner" || userRole === "manager";
  const showCosts = userRole !== "stock_clerk";

  const [alerts, setAlerts] = useState<LowStockAlertDto[]>([]);
  const [summary, setSummary] = useState<LowStockSummary | null>(null);
  const [groupedBySupplier, setGroupedBySupplier] = useState<SupplierGroupSummary[]>([]);
  const [knownSuppliers, setKnownSuppliers] = useState<{ id: string; name: string }[]>([]);

  const [statusFilter, setStatusFilter] = useState<string>("active");
  const [severityFilter, setSeverityFilter] = useState<string>("all");
  const [supplierFilter, setSupplierFilter] = useState<string>("all");

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [editingRopProductId, setEditingRopProductId] = useState<string | null>(null);
  const [ropDraftInput, setRopDraftInput] = useState<string>("");

  const [liveFeed, setLiveFeed] = useState<LiveFeedEntry[]>([]);
  const [streamStatus, setStreamStatus] = useState<"connecting" | "live" | "unsupported">(
    typeof EventSource !== "undefined" ? "connecting" : "unsupported"
  );

  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const onFeedbackRef = useRef(onFeedback);
  onFeedbackRef.current = onFeedback;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const onCountsChangedRef = useRef(onCountsChanged);
  onCountsChangedRef.current = onCountsChanged;

  const loadAlerts = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      try {
        const qs = new URLSearchParams();
        if (statusFilter) qs.set("status", statusFilter);
        if (severityFilter !== "all") qs.set("severity", severityFilter);
        if (supplierFilter !== "all") qs.set("supplierId", supplierFilter);

        const res = await apiGet<LowStockAlertsResponse>(
          `/api/inventory/low-stock-alerts?${qs.toString()}`,
          signal
        );
        if (signal?.aborted) return;

        setAlerts(res.alerts);
        setSummary(res.summary ?? buildFallbackSummary(res.alerts, showCosts));
        setGroupedBySupplier(res.groupedBySupplier ?? []);

        setKnownSuppliers((prev) => {
          const map = new Map(prev.map((s) => [s.id, s.name]));
          for (const row of res.alerts) {
            if (row.supplierId && row.supplierName) {
              map.set(row.supplierId, row.supplierName);
            }
          }
          return Array.from(map, ([id, name]) => ({ id, name })).sort((a, b) =>
            a.name.localeCompare(b.name)
          );
        });

        setSelectedIds((prev) => {
          const selectableIds = new Set(
            res.alerts.filter((a) => isSelectableForPo(a.status)).map((a) => a.id)
          );
          const next = new Set<string>();
          for (const id of prev) {
            if (selectableIds.has(id)) next.add(id);
          }
          return next;
        });
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          onErrorRef.current(
            err instanceof Error ? err.message : "Failed loading low-stock reorder alerts."
          );
        }
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [statusFilter, severityFilter, supplierFilter, showCosts]
  );

  const loadAlertsRef = useRef(loadAlerts);
  loadAlertsRef.current = loadAlerts;

  useEffect(() => {
    const controller = new AbortController();
    void loadAlerts(controller.signal);
    return () => controller.abort();
  }, [loadAlerts]);

  // Live Operating-Hours POS Stock Stream via shared App SSE bus or standalone EventSource fallback
  useEffect(() => {
    if (typeof EventSource === "undefined") {
      setStreamStatus("unsupported");
      return;
    }

    const pushFeedEntry = (entry: LiveFeedEntry) => {
      setLiveFeed((prev) => [entry, ...prev].slice(0, 10));
    };

    const handleStockUpdatedPayload = (data: LiveStockUpdateEventDto) => {
      setStreamStatus("live");
      pushFeedEntry({
        id: `stk-${data.productId}-${data.timestamp}-${Math.random().toString(36).slice(2, 6)}`,
        kind: "stock_updated",
        sku: data.sku,
        productName: data.productName,
        qtyDelta: data.qtyDelta,
        currentStockUnits: data.newStockUnits,
        reorderPointUnits: data.reorderPointUnits,
        locationCode: data.locationCode ?? null,
        triggerSource: data.triggerSource,
        triggerRef: data.triggerRef,
        timestamp: data.timestamp,
      });
    };

    const handleLowStockAlertPayload = (data: LiveLowStockEventDto) => {
      setStreamStatus("live");
      pushFeedEntry({
        id: `lsa-${data.alertId}-${data.timestamp}-${Math.random().toString(36).slice(2, 6)}`,
        kind: "low_stock_alert",
        sku: data.sku,
        productName: data.productName,
        qtyDelta: null,
        currentStockUnits: data.currentStockUnits,
        reorderPointUnits: data.reorderPointUnits,
        severity: data.severity,
        triggerSource: data.triggerSource,
        triggerRef: data.triggerRef,
        timestamp: data.timestamp,
      });
      void loadAlertsRef.current();
      onCountsChangedRef.current?.();
    };

    const handleLowStockResolvedPayload = (data: LiveLowStockResolvedEventDto) => {
      setStreamStatus("live");
      pushFeedEntry({
        id: `lsr-${data.alertId}-${data.timestamp}-${Math.random().toString(36).slice(2, 6)}`,
        kind: "low_stock_resolved",
        sku: data.sku,
        productName: data.productName,
        qtyDelta: null,
        currentStockUnits: data.currentStockUnits,
        reorderPointUnits: data.reorderPointUnits,
        triggerSource: data.triggerSource,
        triggerRef: data.triggerRef,
        timestamp: data.timestamp,
      });
      void loadAlertsRef.current();
      onCountsChangedRef.current?.();
    };

    const win = window as Window & {
      __smosStockStreamActive?: boolean;
      __smosStockStreamState?: "connecting" | "live";
    };
    if (win.__smosStockStreamActive) {
      setStreamStatus(win.__smosStockStreamState ?? "live");
      const onBusEvent = (evt: Event) => {
        const detail = (evt as CustomEvent<{ type?: string; data?: unknown }>).detail;
        if (!detail?.type) return;
        if (detail.type === "open" || detail.type === "connected") {
          setStreamStatus("live");
        } else if (detail.type === "error") {
          setStreamStatus("connecting");
        } else if (detail.type === "stock_updated" && detail.data) {
          handleStockUpdatedPayload(detail.data as LiveStockUpdateEventDto);
        } else if (detail.type === "low_stock_alert") {
          if (detail.data) {
            handleLowStockAlertPayload(detail.data as LiveLowStockEventDto);
          } else {
            void loadAlertsRef.current();
            onCountsChangedRef.current?.();
          }
        } else if (detail.type === "low_stock_resolved") {
          if (detail.data) {
            handleLowStockResolvedPayload(detail.data as LiveLowStockResolvedEventDto);
          } else {
            void loadAlertsRef.current();
            onCountsChangedRef.current?.();
          }
        }
      };
      window.addEventListener("smos:stock-stream", onBusEvent as EventListener);
      return () => {
        window.removeEventListener("smos:stock-stream", onBusEvent as EventListener);
      };
    }

    setStreamStatus("connecting");
    const es = new EventSource("/api/events/stock-stream");

    const onConnected = () => {
      setStreamStatus("live");
    };

    const onStockUpdated = (evt: Event) => {
      try {
        const data = JSON.parse((evt as MessageEvent<string>).data) as LiveStockUpdateEventDto;
        handleStockUpdatedPayload(data);
      } catch {
        // ignore malformed SSE JSON frame
      }
    };

    const onLowStockAlert = (evt: Event) => {
      try {
        const data = JSON.parse((evt as MessageEvent<string>).data) as LiveLowStockEventDto;
        handleLowStockAlertPayload(data);
      } catch {
        void loadAlertsRef.current();
        onCountsChangedRef.current?.();
      }
    };

    const onLowStockResolved = (evt: Event) => {
      try {
        const data = JSON.parse(
          (evt as MessageEvent<string>).data
        ) as LiveLowStockResolvedEventDto;
        handleLowStockResolvedPayload(data);
      } catch {
        void loadAlertsRef.current();
        onCountsChangedRef.current?.();
      }
    };

    const onOpen = () => {
      setStreamStatus("live");
    };

    const onStreamError = () => {
      setStreamStatus("connecting");
    };

    es.addEventListener("open", onOpen);
    es.addEventListener("connected", onConnected);
    es.addEventListener("stock_updated", onStockUpdated);
    es.addEventListener("low_stock_alert", onLowStockAlert);
    es.addEventListener("low_stock_resolved", onLowStockResolved);
    es.addEventListener("error", onStreamError);

    return () => {
      es.removeEventListener("open", onOpen);
      es.removeEventListener("connected", onConnected);
      es.removeEventListener("stock_updated", onStockUpdated);
      es.removeEventListener("low_stock_alert", onLowStockAlert);
      es.removeEventListener("low_stock_resolved", onLowStockResolved);
      es.removeEventListener("error", onStreamError);
      es.close();
    };
  }, []);

  const selectableAlerts = useMemo(
    () => alerts.filter((row) => isSelectableForPo(row.status)),
    [alerts]
  );

  const allSelectableChecked =
    selectableAlerts.length > 0 &&
    selectableAlerts.every((row) => selectedIds.has(row.id));

  const toggleSelectRow = (alertId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(alertId)) next.delete(alertId);
      else next.add(alertId);
      return next;
    });
  };

  const handleSelectAllOpen = () => {
    const openOrAck = alerts.filter((row) => row.status === "open" || row.status === "acknowledged");
    if (openOrAck.length === 0) return;
    setSelectedIds(new Set(openOrAck.map((row) => row.id)));
  };

  const handleToggleHeaderCheckbox = () => {
    if (allSelectableChecked) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(selectableAlerts.map((row) => row.id)));
    }
  };

  const handleCreatePosForSelected = async () => {
    if (!canOrder || busyAction || selectedIds.size === 0) return;
    const alertIds = Array.from(selectedIds);
    setBusyAction("create-pos");
    try {
      const res = await apiPost<{
        createdOrders: {
          poId: string;
          poNumber: string;
          supplierId: string;
          supplierName: string;
          lineCount: number;
          totalCases: number;
          estimatedCostCents: number;
        }[];
        updatedAlertIds: string[];
      }>("/api/inventory/low-stock-alerts/create-pos", { alertIds });

      setSelectedIds(new Set());
      const poSummary = res.createdOrders
        .map((o) => `${o.poNumber} (${o.supplierName}, ${o.totalCases} cs)`)
        .join("; ");
      onFeedbackRef.current(
        `Created ${res.createdOrders.length} approved Purchase Order(s) covering ${res.updatedAlertIds.length} alert(s): ${poSummary}.`
      );
      await loadAlerts();
      onCountsChangedRef.current?.();
    } catch (err) {
      onErrorRef.current(
        err instanceof Error ? err.message : "Failed creating supplier Purchase Order(s)."
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleScanAllSkus = async () => {
    if (!canOrder || busyAction) return;
    setBusyAction("scan");
    try {
      const res = await apiPost<{
        scannedCount: number;
        triggeredCount: number;
        resolvedCount: number;
      }>("/api/inventory/low-stock-alerts/scan", {});
      onFeedbackRef.current(
        `Scanned ${res.scannedCount.toLocaleString()} active SKUs: ${res.triggeredCount} alert(s) triggered/updated, ${res.resolvedCount} alert(s) auto-resolved.`
      );
      await loadAlerts();
      onCountsChangedRef.current?.();
    } catch (err) {
      onErrorRef.current(
        err instanceof Error ? err.message : "Failed scanning catalog reorder points."
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleUpdateAlertStatus = async (
    row: LowStockAlertDto,
    nextStatus: "acknowledged" | "snoozed"
  ) => {
    if (!canOrder || busyAction) return;
    setBusyAction(`${row.id}-${nextStatus}`);
    try {
      await apiPatch(`/api/inventory/low-stock-alerts/${row.id}`, {
        status: nextStatus,
      });
      onFeedbackRef.current(
        nextStatus === "acknowledged"
          ? `Acknowledged low-stock alert for ${row.sku}.`
          : `Snoozed low-stock alert for ${row.sku}.`
      );
      await loadAlerts();
      onCountsChangedRef.current?.();
    } catch (err) {
      onErrorRef.current(
        err instanceof Error ? err.message : "Failed updating low-stock alert status."
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleStartEditRop = (row: LowStockAlertDto) => {
    setEditingRopProductId(row.productId);
    setRopDraftInput(String(row.reorderPointUnits));
  };

  const handleSaveRop = async (row: LowStockAlertDto) => {
    if (!canOrder || busyAction) return;
    const parsed = Number(ropDraftInput.trim());
    if (ropDraftInput.trim() === "" || !Number.isInteger(parsed) || parsed < 0) {
      onErrorRef.current(`Reorder point for ${row.sku} must be a non-negative whole number.`);
      return;
    }

    setBusyAction(`rop-${row.productId}`);
    try {
      const res = await apiPatch<{
        sku: string;
        reorderPointUnits: number;
        lowStockAlertsTriggered: number;
        resolvedCount: number;
      }>(`/api/inventory/products/${row.productId}/reorder-threshold`, {
        reorderPointUnits: parsed,
      });
      setEditingRopProductId(null);
      onFeedbackRef.current(
        `Updated reorder point for ${res.sku} to ${res.reorderPointUnits} units${res.resolvedCount > 0 ? " (alert auto-resolved)" : ""}.`
      );
      await loadAlerts();
      onCountsChangedRef.current?.();
    } catch (err) {
      onErrorRef.current(
        err instanceof Error ? err.message : "Failed updating product reorder point."
      );
    } finally {
      setBusyAction(null);
    }
  };

  const effectiveSummary = summary ?? buildFallbackSummary(alerts, showCosts);

  return (
    <div className="stack-md" style={{ gap: 20 }}>
      {/* KPI Strip */}
      <div className="kpi-strip">
        <div className="kpi-tile">
          <div className="kpi-label">Out of Stock (0)</div>
          <div
            className="kpi-value mono"
            style={{
              color:
                effectiveSummary.outOfStockCount > 0
                  ? "var(--accent-crimson)"
                  : "var(--accent-green)",
            }}
          >
            {effectiveSummary.outOfStockCount}
          </div>
          <div className="kpi-sub">Immediate shelf stockouts</div>
        </div>

        <div className="kpi-tile">
          <div className="kpi-label">Critical Low</div>
          <div
            className="kpi-value mono"
            style={{
              color:
                effectiveSummary.criticalCount > 0
                  ? "var(--accent-amber)"
                  : "var(--accent-primary-ink)",
            }}
          >
            {effectiveSummary.criticalCount}
          </div>
          <div className="kpi-sub">At or below safety buffer</div>
        </div>

        <div className="kpi-tile">
          <div className="kpi-label">Low Stock (&lt;= ROP)</div>
          <div className="kpi-value mono" style={{ color: "var(--accent-blue)" }}>
            {effectiveSummary.lowCount}
          </div>
          <div className="kpi-sub">{effectiveSummary.openCount} awaiting buyer action</div>
        </div>

        <div className="kpi-tile">
          <div className="kpi-label">POs Ordered</div>
          <div className="kpi-value mono" style={{ color: "var(--accent-green)" }}>
            {effectiveSummary.poCreatedCount}
          </div>
          <div className="kpi-sub">Active alerts with approved PO</div>
        </div>

        {showCosts && (
          <div className="kpi-tile">
            <div className="kpi-label">Est. Reorder Spend</div>
            <div className="kpi-value mono" style={{ color: "var(--accent-primary-ink)" }}>
              {formatMoney(effectiveSummary.totalEstimatedReorderCents ?? 0)}
            </div>
            <div className="kpi-sub">Across {effectiveSummary.activeCount} active alerts</div>
          </div>
        )}
      </div>

      {/* Live Operating-Hours POS Stock Feed */}
      <section className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">
              <Activity
                size={15}
                aria-hidden="true"
                style={{ verticalAlign: "middle", marginRight: 6, color: "var(--accent-primary-ink)" }}
              />
              Live Operating-Hours POS Stock Feed
            </h2>
            <p className="panel-desc">
              Real-time stock depletions, GRN restocks, and ROP triggers streamed over{" "}
              <span className="mono">/api/events/stock-stream</span> without page refresh.
            </p>
          </div>
          <span
            id="low-stock-sse-status"
            className={`tag mono ${
              streamStatus === "live"
                ? "tag-green"
                : streamStatus === "connecting"
                  ? "tag-blue"
                  : "tag-neutral"
            }`}
          >
            {streamStatus === "live"
              ? "SSE Live"
              : streamStatus === "connecting"
                ? "Connecting SSE..."
                : "SSE Offline"}
          </span>
        </div>

        {liveFeed.length === 0 ? (
          <div style={{ color: "var(--ink-muted)", fontSize: 12.5 }}>
            Listening for real-time cashier POS checkouts, external webhook sales, transfers, and GRN receipts...
          </div>
        ) : (
          <div className="table-wrap" role="region" aria-label="Live operating-hours POS stock feed" tabIndex={0}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Event</th>
                  <th>SKU / Product</th>
                  <th className="text-right">Delta</th>
                  <th className="text-right">Live Stock / ROP</th>
                  <th>Source</th>
                  <th className="text-right">Time</th>
                </tr>
              </thead>
              <tbody>
                {liveFeed.map((evt) => (
                  <tr key={evt.id}>
                    <td>
                      {evt.kind === "low_stock_alert" ? (
                        <span className="tag tag-red">Low-Stock Trigger</span>
                      ) : evt.kind === "low_stock_resolved" ? (
                        <span className="tag tag-green">Auto-Resolved</span>
                      ) : (
                        <span className="tag tag-blue">Stock Update</span>
                      )}
                    </td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{evt.productName}</div>
                      <div className="mono" style={{ fontSize: 11.5, color: "var(--ink-muted)" }}>
                        {evt.sku}
                        {evt.locationCode ? ` · ${evt.locationCode}` : ""}
                      </div>
                    </td>
                    <td className="text-right mono" style={{ fontWeight: 700 }}>
                      {evt.qtyDelta === null ? (
                        "—"
                      ) : (
                        <span
                          style={{
                            color:
                              evt.qtyDelta < 0 ? "var(--accent-crimson)" : "var(--accent-green)",
                          }}
                        >
                          {evt.qtyDelta > 0 ? `+${evt.qtyDelta}` : evt.qtyDelta}
                        </span>
                      )}
                    </td>
                    <td className="text-right mono">
                      <strong>{evt.currentStockUnits}</strong> / {evt.reorderPointUnits}
                    </td>
                    <td className="mono" style={{ fontSize: 11.5 }}>
                      {evt.triggerSource}
                      {evt.triggerRef ? ` · ${evt.triggerRef}` : ""}
                    </td>
                    <td className="text-right mono" style={{ fontSize: 11.5, color: "var(--ink-muted)" }}>
                      {new Date(evt.timestamp).toLocaleTimeString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Purchaser Reorder Queue */}
      <section className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">
              <BellRing
                size={15}
                aria-hidden="true"
                style={{ verticalAlign: "middle", marginRight: 6, color: "var(--accent-crimson)" }}
              />
              Purchaser Low-Stock Reorder Queue ({alerts.length})
            </h2>
            <p className="panel-desc">
              {canOrder
                ? "Select open alerts to auto-generate supplier-grouped Purchase Orders, adjust reorder thresholds, or scan all 3,120 SKUs."
                : "Live visibility into items at or below reorder point (PO creation and threshold edits are restricted to Owner / Manager)."}
            </p>
          </div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <select
              id="low-stock-status-filter"
              aria-label="Filter low-stock alerts by status"
              className="select"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="active">Active (Open, Ack, PO Created)</option>
              <option value="open">Open Only</option>
              <option value="acknowledged">Acknowledged</option>
              <option value="po_created">PO Created</option>
              <option value="resolved">Resolved</option>
              <option value="snoozed">Snoozed</option>
              <option value="all">All Statuses</option>
            </select>

            <select
              id="low-stock-severity-filter"
              aria-label="Filter low-stock alerts by severity"
              className="select"
              value={severityFilter}
              onChange={(e) => setSeverityFilter(e.target.value)}
            >
              <option value="all">All Severities</option>
              <option value="out_of_stock">Out of Stock (0)</option>
              <option value="critical">Critical</option>
              <option value="low">Low (&lt;= ROP)</option>
            </select>

            <select
              id="low-stock-supplier-filter"
              aria-label="Filter low-stock alerts by supplier"
              className="select"
              value={supplierFilter}
              onChange={(e) => setSupplierFilter(e.target.value)}
            >
              <option value="all">All Suppliers</option>
              {knownSuppliers.map((sup) => (
                <option key={sup.id} value={sup.id}>
                  {sup.name}
                </option>
              ))}
            </select>

            {canOrder && (
              <button
                id="low-stock-scan-btn"
                type="button"
                className="btn btn-sm"
                disabled={busyAction !== null}
                onClick={() => void handleScanAllSkus()}
              >
                <ScanSearch size={13} aria-hidden="true" />{" "}
                {busyAction === "scan" ? "Scanning SKUs..." : "Scan All 3,120 SKUs Now"}
              </button>
            )}

            {showCosts && (
              <a
                id="export-low-stock-csv-link"
                className="btn btn-sm"
                href="/api/exports/low-stock-alerts.csv"
                download={`supermarket-os-low-stock-alerts-${new Date().toISOString().slice(0, 10)}.csv`}
              >
                <Download size={13} aria-hidden="true" /> Export CSV
              </a>
            )}

            <button
              type="button"
              className="btn btn-sm"
              disabled={loading}
              onClick={() => void loadAlerts()}
            >
              <RefreshCw size={13} aria-hidden="true" /> Refresh
            </button>
          </div>
        </div>

        {/* Supplier Batch Overview */}
        {groupedBySupplier.length > 0 && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 14 }}>
            {groupedBySupplier.map((grp) => (
              <span
                key={grp.supplierId ?? "unassigned"}
                className="tag tag-neutral mono"
                style={{ fontSize: 11.5 }}
              >
                {grp.supplierName}: {grp.alertCount} SKU{grp.alertCount === 1 ? "" : "s"} ·{" "}
                {grp.totalSuggestedCases} cs
                {showCosts && typeof grp.totalEstimatedCostCents === "number"
                  ? ` · ${formatMoney(grp.totalEstimatedCostCents)}`
                  : ""}
              </span>
            ))}
          </div>
        )}

        {/* Purchaser Selection & 1-Click Bulk PO Bar */}
        {canOrder && alerts.length > 0 && (
          <div
            className="triage-box"
            style={{
              display: "flex",
              gap: 10,
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              marginBottom: 14,
            }}
          >
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <button
                id="low-stock-select-all-open-btn"
                type="button"
                className="btn btn-sm"
                disabled={busyAction !== null || selectableAlerts.length === 0}
                onClick={handleSelectAllOpen}
              >
                Select All Open ({selectableAlerts.length})
              </button>
              {selectedIds.size > 0 && (
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busyAction !== null}
                  onClick={() => setSelectedIds(new Set())}
                >
                  Clear ({selectedIds.size})
                </button>
              )}
              <span className="mono" style={{ fontSize: 12, color: "var(--ink-secondary)" }}>
                {selectedIds.size} selected for PO generation
              </span>
            </div>

            <button
              id="low-stock-create-pos-btn"
              type="button"
              className="btn btn-primary"
              disabled={busyAction !== null || selectedIds.size === 0}
              onClick={() => void handleCreatePosForSelected()}
            >
              <ShoppingCart size={14} aria-hidden="true" />{" "}
              {busyAction === "create-pos"
                ? "Creating Supplier PO(s)..."
                : "Create Supplier PO(s) for Selected"}
            </button>
          </div>
        )}

        {loading && alerts.length === 0 ? (
          <div style={{ padding: "16px 0", color: "var(--ink-muted)" }}>
            Loading low-stock reorder alerts...
          </div>
        ) : alerts.length === 0 ? (
          <div className="banner banner-green">
            <AlertOctagon size={14} aria-hidden="true" style={{ marginRight: 6 }} />
            No low-stock alerts match the selected filter. All monitored SKUs are above reorder points.
          </div>
        ) : (
          <div className="table-wrap" role="region" aria-label="Low-stock reorder queue" tabIndex={0}>
            <table className="data-table">
              <thead>
                <tr>
                  {canOrder && (
                    <th style={{ width: 38 }}>
                      <input
                        id="low-stock-header-checkbox"
                        type="checkbox"
                        aria-label="Select all open or acknowledged low-stock alerts"
                        checked={allSelectableChecked}
                        disabled={selectableAlerts.length === 0 || busyAction !== null}
                        onChange={handleToggleHeaderCheckbox}
                      />
                    </th>
                  )}
                  <th>Severity</th>
                  <th>SKU / Product</th>
                  <th className="text-right">Stock / ROP</th>
                  <th className="text-right">Suggested Order</th>
                  <th>Primary Supplier</th>
                  {showCosts && <th className="text-right">Est. Cost</th>}
                  <th>Status / Linked PO</th>
                  {canOrder && <th className="text-right">Actions</th>}
                </tr>
              </thead>
              <tbody>
                {alerts.map((row) => {
                  const sevMeta = SEVERITY_BADGE[row.severity] ?? {
                    label: row.severity,
                    cls: "tag-neutral",
                  };
                  const statusMeta = ALERT_STATUS_BADGE[row.status] ?? {
                    label: row.status,
                    cls: "tag-neutral",
                  };
                  const selectable = isSelectableForPo(row.status);
                  const isChecked = selectedIds.has(row.id);
                  const isEditingRop = editingRopProductId === row.productId;

                  return (
                    <tr
                      key={row.id}
                      style={{
                        background: isChecked ? "var(--accent-primary-soft)" : undefined,
                      }}
                    >
                      {canOrder && (
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`Select alert for ${row.sku}`}
                            checked={isChecked}
                            disabled={!selectable || busyAction !== null}
                            onChange={() => toggleSelectRow(row.id)}
                          />
                        </td>
                      )}
                      <td>
                        <span className={`tag ${sevMeta.cls}`}>{sevMeta.label}</span>
                      </td>
                      <td>
                        <div style={{ fontWeight: 600 }}>{row.productName}</div>
                        <div className="mono" style={{ fontSize: 11.5, color: "var(--ink-muted)" }}>
                          {row.sku} · {row.triggerSource}
                          {row.triggerRef ? ` (${row.triggerRef})` : ""}
                        </div>
                      </td>
                      <td className="text-right mono">
                        {isEditingRop && canOrder ? (
                          <div style={{ display: "inline-flex", gap: 4, alignItems: "center" }}>
                            <label htmlFor={`rop-input-${row.productId}`} className="sr-only">
                              Reorder point units for {row.sku}
                            </label>
                            <input
                              id={`rop-input-${row.productId}`}
                              type="number"
                              min={0}
                              className="input mono"
                              style={{ width: 72, padding: "3px 6px", textAlign: "right" }}
                              value={ropDraftInput}
                              onChange={(e) => setRopDraftInput(e.target.value)}
                              disabled={busyAction !== null}
                            />
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              disabled={busyAction !== null}
                              onClick={() => void handleSaveRop(row)}
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              disabled={busyAction !== null}
                              onClick={() => setEditingRopProductId(null)}
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <div>
                            <strong
                              style={{
                                color:
                                  row.currentStockUnits <= 0
                                    ? "var(--accent-crimson)"
                                    : undefined,
                              }}
                            >
                              {row.currentStockUnits}
                            </strong>{" "}
                            / {row.reorderPointUnits}
                          </div>
                        )}
                      </td>
                      <td className="text-right mono" style={{ fontWeight: 700 }}>
                        {row.suggestedOrderCases} cs
                      </td>
                      <td>
                        {row.supplierName ? (
                          <span style={{ fontWeight: 600 }}>{row.supplierName}</span>
                        ) : (
                          <span className="tag tag-amber">Unassigned Supplier</span>
                        )}
                      </td>
                      {showCosts && (
                        <td className="text-right mono" style={{ fontWeight: 600 }}>
                          {typeof row.estimatedOrderCostCents === "number"
                            ? formatMoney(row.estimatedOrderCostCents)
                            : "—"}
                        </td>
                      )}
                      <td>
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                          <span className={`tag ${statusMeta.cls}`}>{statusMeta.label}</span>
                          {row.linkedPoNumber && (
                            <button
                              type="button"
                              className="btn btn-sm mono"
                              style={{ padding: "2px 8px", minHeight: 24, fontSize: 11.5 }}
                              disabled={!onOpenPurchaseOrders}
                              onClick={() => onOpenPurchaseOrders?.()}
                            >
                              {row.linkedPoNumber}
                              {onOpenPurchaseOrders && (
                                <ExternalLink size={11} aria-hidden="true" />
                              )}
                            </button>
                          )}
                        </div>
                      </td>
                      {canOrder && (
                        <td className="text-right">
                          <div style={{ display: "inline-flex", gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
                            <button
                              type="button"
                              className="btn btn-sm"
                              disabled={busyAction !== null}
                              onClick={() => handleStartEditRop(row)}
                            >
                              <Edit3 size={12} aria-hidden="true" /> Edit ROP
                            </button>
                            {row.status === "open" && (
                              <button
                                type="button"
                                className="btn btn-sm"
                                disabled={busyAction !== null}
                                onClick={() => void handleUpdateAlertStatus(row, "acknowledged")}
                              >
                                <Check size={12} aria-hidden="true" /> Acknowledge
                              </button>
                            )}
                            {(row.status === "open" || row.status === "acknowledged") && (
                              <button
                                type="button"
                                className="btn btn-sm"
                                disabled={busyAction !== null}
                                onClick={() => void handleUpdateAlertStatus(row, "snoozed")}
                              >
                                <BellOff size={12} aria-hidden="true" /> Snooze
                              </button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
