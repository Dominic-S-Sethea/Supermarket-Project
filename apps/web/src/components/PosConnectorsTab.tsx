import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  InventoryLocationDto,
  PosConnectorDto,
  PosConnectorHealth,
  PosConnectorProvider,
  PosSyncEventDto,
  PosSyncEventStatus,
  PosSyncEventType,
  UserRole,
} from "@supermarket/shared/dtos";
import {
  Activity,
  Copy,
  Pause,
  Play,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
} from "lucide-react";
import { apiGet, apiPatch, apiPost } from "../api";
import { ConfirmActionButton } from "./ConfirmActionButton";

interface PosConnectorsSummary {
  totalConnectors: number;
  activeConnectors: number;
  onlineConnectors: number;
  totalEventsIngested: number;
  deadLetterEvents: number;
  totalLowStockTriggered: number;
}

interface ConnectorsListResponse {
  summary?: PosConnectorsSummary;
  connectors: PosConnectorDto[];
  recentEvents?: PosSyncEventDto[];
}

interface ProductSearchRow {
  id: string;
  sku: string;
  name: string;
  liveStockUnits?: number;
  currentStockUnits?: number;
}

interface TestSaleSnapshot {
  productId: string;
  sku: string;
  productName: string;
  currentStockUnits: number;
  reorderPointUnits: number;
}

interface TestSaleResponse {
  outcome: string;
  duplicate?: boolean;
  externalReceiptId?: string;
  totalUnitsDelta?: number;
  lowStockAlertsTriggered?: number;
  resolvedAlertsCount?: number;
  stockSnapshots?: TestSaleSnapshot[];
}

const PROVIDER_LABELS: Record<PosConnectorProvider, string> = {
  generic_webhook: "Generic Webhook",
  loyverse: "Loyverse POS",
  square: "Square POS",
  odoo_pos: "Odoo POS",
  custom_rest: "Custom REST",
};

function healthTagClass(health: PosConnectorHealth): string {
  switch (health) {
    case "online":
      return "tag-green";
    case "idle":
      return "tag-blue";
    case "paused":
      return "tag-amber";
    case "revoked":
      return "tag-red";
  }
}

function healthLabel(health: PosConnectorHealth): string {
  switch (health) {
    case "online":
      return "Online";
    case "idle":
      return "Idle";
    case "paused":
      return "Paused";
    case "revoked":
      return "Revoked";
  }
}

function eventStatusTagClass(status: PosSyncEventStatus): string {
  switch (status) {
    case "processed":
      return "tag-green";
    case "duplicate":
      return "tag-neutral";
    case "dead_letter":
    case "failed":
      return "tag-red";
  }
}

export function PosConnectorsTab({
  userRole,
  onFeedback,
  onError,
}: {
  userRole: UserRole;
  onFeedback?: (msg: string) => void;
  onError?: (msg: string) => void;
}) {
  const canManage = userRole === "owner" || userRole === "manager";
  const [summary, setSummary] = useState<PosConnectorsSummary | null>(null);
  const [connectors, setConnectors] = useState<PosConnectorDto[]>([]);
  const [recentEvents, setRecentEvents] = useState<PosSyncEventDto[]>([]);
  const [locations, setLocations] = useState<InventoryLocationDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [eventStatusFilter, setEventStatusFilter] = useState<"all" | PosSyncEventStatus>("all");

  // Issued API Key Banner (shown once on create or rotate)
  const [issuedKeyState, setIssuedKeyState] = useState<{
    apiKey: string;
    connector: PosConnectorDto;
    mode: "created" | "rotated";
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);

  // Register Connector Form
  const [nameInput, setNameInput] = useState("");
  const [codeInput, setCodeInput] = useState("");
  const [providerInput, setProviderInput] = useState<PosConnectorProvider>("generic_webhook");
  const [locationIdInput, setLocationIdInput] = useState("");

  // Simulate External POS Checkout
  const [simConnectorId, setSimConnectorId] = useState("");
  const [simSkuSearch, setSimSkuSearch] = useState("");
  const [simProducts, setSimProducts] = useState<ProductSearchRow[]>([]);
  const [simProductId, setSimProductId] = useState("");
  const [simManualCode, setSimManualCode] = useState("");
  const [simQty, setSimQty] = useState(2);
  const [simEventType, setSimEventType] = useState<PosSyncEventType>("sale");
  const [simResult, setSimResult] = useState<TestSaleResponse | null>(null);

  const onFeedbackRef = useRef(onFeedback);
  onFeedbackRef.current = onFeedback;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const loadConnectors = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setLocalError(null);
    try {
      const [connRes, locRes] = await Promise.allSettled([
        apiGet<ConnectorsListResponse>("/api/pos-connectors", signal),
        apiGet<{ locations?: InventoryLocationDto[] }>("/api/locations", signal),
      ]);
      if (signal?.aborted) return;

      if (connRes.status === "fulfilled") {
        const list = connRes.value.connectors ?? [];
        setConnectors(list);
        setRecentEvents(connRes.value.recentEvents ?? []);
        setSummary(connRes.value.summary ?? null);
        setSimConnectorId((curr) => {
          if (curr && list.some((c) => c.id === curr && c.status === "active")) return curr;
          return list.find((c) => c.status === "active")?.id ?? "";
        });
      } else {
        throw connRes.reason;
      }

      if (locRes.status === "fulfilled") {
        setLocations((locRes.value.locations ?? []).filter((loc) => loc.active));
      }
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        const msg = err instanceof Error ? err.message : "Failed loading POS connectors.";
        setLocalError(msg);
        onErrorRef.current?.(msg);
      }
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadConnectors(controller.signal);
    return () => controller.abort();
  }, [loadConnectors]);

  useEffect(() => {
    if (!canManage) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const qs = new URLSearchParams({ limit: "15" });
        if (simSkuSearch.trim()) qs.set("search", simSkuSearch.trim());
        const res = await apiGet<{ items?: ProductSearchRow[]; products?: ProductSearchRow[] }>(
          `/api/products?${qs.toString()}`,
          controller.signal
        );
        if (controller.signal.aborted) return;
        const rows = res.items ?? res.products ?? [];
        setSimProducts(rows);
        setSimProductId((curr) => {
          if (curr && rows.some((r) => r.id === curr)) return curr;
          return rows[0]?.id ?? "";
        });
      } catch {
        // ignore product search abort/errors while typing
      }
    }, 150);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [canManage, simSkuSearch]);

  const handleCopyKey = async (text: string) => {
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        setCopiedKey(true);
        setTimeout(() => setCopiedKey(false), 2500);
      }
    } catch {
      onErrorRef.current?.("Clipboard copy blocked by browser; copy the key manually.");
    }
  };

  const handleCreateConnector = async () => {
    if (!canManage || busyKey) return;
    const trimmedName = nameInput.trim();
    const trimmedCode = codeInput.trim().toUpperCase();
    if (trimmedName.length < 2 || trimmedCode.length < 2) {
      const msg = "Enter a terminal name (min 2 chars) and connector code (min 2 chars).";
      setLocalError(msg);
      onErrorRef.current?.(msg);
      return;
    }

    setBusyKey("create");
    setLocalError(null);
    setCopiedKey(false);
    try {
      const res = await apiPost<{ connector: PosConnectorDto; apiKey: string }>(
        "/api/pos-connectors",
        {
          name: trimmedName,
          code: trimmedCode,
          provider: providerInput,
          locationId: locationIdInput || null,
        }
      );
      setIssuedKeyState({ apiKey: res.apiKey, connector: res.connector, mode: "created" });
      setNameInput("");
      setCodeInput("");
      setSimConnectorId(res.connector.id);
      onFeedbackRef.current?.(
        `Registered POS connector "${res.connector.name}" (${res.connector.code}). Copy the one-time API key now.`
      );
      await loadConnectors();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed registering POS connector.";
      setLocalError(msg);
      onErrorRef.current?.(msg);
    } finally {
      setBusyKey(null);
    }
  };

  const handleRotateKey = async (connector: PosConnectorDto) => {
    if (!canManage || busyKey) return;
    setBusyKey(`rotate-${connector.id}`);
    setLocalError(null);
    setCopiedKey(false);
    try {
      const res = await apiPost<{ connector: PosConnectorDto; apiKey: string }>(
        `/api/pos-connectors/${connector.id}/rotate-key`,
        {}
      );
      setIssuedKeyState({ apiKey: res.apiKey, connector: res.connector, mode: "rotated" });
      onFeedbackRef.current?.(
        `Rotated API key for ${res.connector.code}. Old credentials are now revoked.`
      );
      await loadConnectors();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed rotating connector key.";
      setLocalError(msg);
      onErrorRef.current?.(msg);
    } finally {
      setBusyKey(null);
    }
  };

  const handleSetStatus = async (
    connector: PosConnectorDto,
    nextStatus: "active" | "paused" | "revoked"
  ) => {
    if (!canManage || busyKey) return;
    setBusyKey(`status-${connector.id}`);
    setLocalError(null);
    try {
      await apiPatch<{ connector: PosConnectorDto }>(
        `/api/pos-connectors/${connector.id}/status`,
        { status: nextStatus }
      );
      onFeedbackRef.current?.(`Connector ${connector.code} status set to ${nextStatus}.`);
      await loadConnectors();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed updating connector status.";
      setLocalError(msg);
      onErrorRef.current?.(msg);
    } finally {
      setBusyKey(null);
    }
  };

  const handleSimulateCheckout = async () => {
    if (!canManage || busyKey) return;
    if (!simConnectorId) {
      setLocalError("Select an active POS connector first.");
      return;
    }
    const manualSku = simManualCode.trim();
    if (!manualSku && !simProductId) {
      setLocalError("Select a SKU or enter a SKU/barcode to simulate.");
      return;
    }

    setBusyKey("simulate");
    setLocalError(null);
    setSimResult(null);
    try {
      const payload = manualSku
        ? { sku: manualSku, qty: Math.max(1, Math.round(simQty)), eventType: simEventType }
        : { productId: simProductId, qty: Math.max(1, Math.round(simQty)), eventType: simEventType };

      const res = await apiPost<TestSaleResponse>(
        `/api/pos-connectors/${simConnectorId}/test-sale`,
        payload
      );
      setSimResult(res);
      onFeedbackRef.current?.(
        `Simulated ${simEventType} (${res.externalReceiptId ?? "event"}): delta ${res.totalUnitsDelta ?? 0} units, ${res.lowStockAlertsTriggered ?? 0} alert(s) triggered.`
      );
      await loadConnectors();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed simulating external POS checkout.";
      setLocalError(msg);
      onErrorRef.current?.(msg);
    } finally {
      setBusyKey(null);
    }
  };

  const handleReplayEvent = async (evt: PosSyncEventDto) => {
    if (!canManage || busyKey) return;
    setBusyKey(`replay-${evt.id}`);
    setLocalError(null);
    try {
      const res = await apiPost<TestSaleResponse>(
        `/api/pos-connectors/events/${evt.id}/replay`,
        {}
      );
      onFeedbackRef.current?.(
        `Replayed receipt ${evt.externalReceiptId}: ${res.outcome} (${res.lowStockAlertsTriggered ?? 0} alert(s) triggered).`
      );
      await loadConnectors();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed replaying POS sync event.";
      setLocalError(msg);
      onErrorRef.current?.(msg);
    } finally {
      setBusyKey(null);
    }
  };

  const filteredEvents = useMemo(() => {
    if (eventStatusFilter === "all") return recentEvents;
    return recentEvents.filter((e) => e.status === eventStatusFilter);
  }, [recentEvents, eventStatusFilter]);

  const activeConnectors = connectors.filter((c) => c.status === "active");
  const kpiActive = summary?.activeConnectors ?? activeConnectors.length;
  const kpiOnline =
    summary?.onlineConnectors ?? connectors.filter((c) => c.health === "online").length;
  const kpiIngested =
    summary?.totalEventsIngested ?? connectors.reduce((s, c) => s + c.totalEventsIngested, 0);
  const kpiDeadLetter =
    summary?.deadLetterEvents ??
    recentEvents.filter((e) => e.status === "dead_letter" || e.status === "failed").length;
  const kpiLowStock =
    summary?.totalLowStockTriggered ??
    recentEvents.reduce((s, e) => s + e.lowStockAlertsTriggered, 0);

  const sampleWebhookOrigin =
    typeof window !== "undefined" ? window.location.origin : "http://127.0.0.1:4000";

  return (
    <div className="stack-md" style={{ gap: 20 }}>
      <div className="kpi-strip">
        <div className="kpi-tile">
          <div className="kpi-label">Active POS Terminals</div>
          <div className="kpi-value mono">{kpiActive}</div>
          <div className="kpi-sub">
            {kpiOnline} online · {connectors.length} registered
          </div>
        </div>
        <div className="kpi-tile">
          <div className="kpi-label">Live Events Ingested</div>
          <div className="kpi-value mono">{kpiIngested}</div>
          <div className="kpi-sub">Idempotent FEFO sales, voids &amp; refunds</div>
        </div>
        <div className="kpi-tile">
          <div className="kpi-label">Dead-Letter Errors</div>
          <div
            className="kpi-value mono"
            style={{ color: kpiDeadLetter > 0 ? "var(--accent-crimson)" : undefined }}
          >
            {kpiDeadLetter}
          </div>
          <div className="kpi-sub">Replayable once missing barcode/SKU is added</div>
        </div>
        <div className="kpi-tile">
          <div className="kpi-label">Low-Stock Alerts Triggered</div>
          <div className="kpi-value mono">{kpiLowStock}</div>
          <div className="kpi-sub">Emitted live over /api/events/stock-stream</div>
        </div>
      </div>

      {localError && (
        <div className="banner banner-red" role="alert">
          <span>{localError}</span>
          <button type="button" className="btn btn-sm" onClick={() => setLocalError(null)}>
            Dismiss
          </button>
        </div>
      )}

      {issuedKeyState && (
        <section
          id="pos-connector-issued-key-banner"
          className="panel"
          style={{ borderLeft: "4px solid var(--accent-green, #15803d)" }}
          aria-live="polite"
        >
          <div className="panel-header">
            <div>
              <h2 className="panel-title">
                One-Time POS Gateway API Key ({issuedKeyState.mode === "created" ? "Created" : "Rotated"}:{" "}
                <span className="mono">{issuedKeyState.connector.code}</span>)
              </h2>
              <p className="panel-desc">
                Store this secret in your POS register or webhook middleware now. SupermarketOS stores only an HMAC-SHA256 hash and will never show this key again.
              </p>
            </div>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setIssuedKeyState(null)}
            >
              Dismiss
            </button>
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              flexWrap: "wrap",
              padding: "10px 12px",
              borderRadius: 8,
              background: "var(--surface-2)",
              marginBottom: 12,
            }}
          >
            <code
              id="pos-connector-issued-key-value"
              className="mono"
              style={{ fontWeight: 700, fontSize: 13.5, wordBreak: "break-all" }}
            >
              {issuedKeyState.apiKey}
            </code>
            <button
              id="pos-connector-copy-key-btn"
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => void handleCopyKey(issuedKeyState.apiKey)}
            >
              <Copy size={13} aria-hidden="true" /> {copiedKey ? "Copied" : "Copy Key"}
            </button>
          </div>

          <div className="grid-asymmetric" style={{ gap: 12 }}>
            <div>
              <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
                Webhook Endpoint (curl):
              </div>
              <pre
                className="mono"
                style={{
                  fontSize: 11.5,
                  padding: 10,
                  borderRadius: 8,
                  background: "var(--surface-2)",
                  overflowX: "auto",
                  margin: 0,
                }}
              >{`curl -X POST ${sampleWebhookOrigin}/api/integrations/pos/sales \\
  -H "Content-Type: application/json" \\
  -H "X-POS-API-Key: ${issuedKeyState.apiKey}" \\
  -d '{"externalReceiptId":"EXT-1001","eventType":"sale","registerCode":"${issuedKeyState.connector.code}","lines":[{"sku":"<SKU>","qty":2}]}'`}</pre>
            </div>
            <div>
              <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
                PowerShell Webhook Snippet:
              </div>
              <pre
                className="mono"
                style={{
                  fontSize: 11.5,
                  padding: 10,
                  borderRadius: 8,
                  background: "var(--surface-2)",
                  overflowX: "auto",
                  margin: 0,
                }}
              >{`$headers = @{ "X-POS-API-Key" = "${issuedKeyState.apiKey}" }
$body = @{ externalReceiptId = "EXT-1001"; registerCode = "${issuedKeyState.connector.code}"; lines = @(@{ sku = "<SKU>"; qty = 2 }) } | ConvertTo-Json -Depth 4
Invoke-RestMethod -Method Post -Uri "${sampleWebhookOrigin}/api/integrations/pos/sales" -Headers $headers -ContentType "application/json" -Body $body`}</pre>
            </div>
          </div>
        </section>
      )}

      {canManage && (
        <div className="grid-asymmetric" style={{ gap: 16 }}>
          <section className="panel">
            <div className="panel-header">
              <div>
                <h2 className="panel-title">
                  <Plus size={15} aria-hidden="true" style={{ verticalAlign: "middle", marginRight: 6 }} />
                  Register External Cashier POS
                </h2>
                <p className="panel-desc">
                  Connect Square, Loyverse, Odoo POS, or custom checkout lanes directly to SupermarketOS live inventory and low-stock auto-alerts.
                </p>
              </div>
            </div>
            <form
              className="stack-md"
              style={{ gap: 10 }}
              onSubmit={(e) => {
                e.preventDefault();
                void handleCreateConnector();
              }}
            >
              <div className="field">
                <label htmlFor="pos-connector-name-input">Terminal / Lane Name</label>
                <input
                  id="pos-connector-name-input"
                  className="input"
                  type="text"
                  placeholder="Front Express Register 02"
                  minLength={2}
                  maxLength={100}
                  value={nameInput}
                  onChange={(e) => setNameInput(e.target.value)}
                  required
                />
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                <div className="field">
                  <label htmlFor="pos-connector-code-input">Connector Code</label>
                  <input
                    id="pos-connector-code-input"
                    className="input mono"
                    type="text"
                    placeholder="EXT-LANE-02"
                    minLength={2}
                    maxLength={40}
                    value={codeInput}
                    onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
                    required
                  />
                </div>
                <div className="field">
                  <label htmlFor="pos-connector-provider-select">POS Provider</label>
                  <select
                    id="pos-connector-provider-select"
                    className="select"
                    value={providerInput}
                    onChange={(e) => setProviderInput(e.target.value as PosConnectorProvider)}
                  >
                    {(Object.keys(PROVIDER_LABELS) as PosConnectorProvider[]).map((p) => (
                      <option key={p} value={p}>
                        {PROVIDER_LABELS[p]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="field">
                <label htmlFor="pos-connector-location-select">Inventory Deduction Location (Optional)</label>
                <select
                  id="pos-connector-location-select"
                  className="select"
                  value={locationIdInput}
                  onChange={(e) => setLocationIdInput(e.target.value)}
                >
                  <option value="">Default Selling Location (Sales Floor)</option>
                  {locations.map((loc) => (
                    <option key={loc.id} value={loc.id}>
                      {loc.code} — {loc.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <button
                  id="register-pos-connector-btn"
                  type="submit"
                  className="btn btn-primary"
                  disabled={busyKey !== null}
                >
                  <Plus size={14} aria-hidden="true" />{" "}
                  {busyKey === "create" ? "Issuing Key..." : "Issue POS Connector Key"}
                </button>
              </div>
            </form>
          </section>

          <section id="simulate-pos-checkout-panel" className="panel">
            <div className="panel-header">
              <div>
                <h2 className="panel-title">
                  <Send size={15} aria-hidden="true" style={{ verticalAlign: "middle", marginRight: 6 }} />
                  Simulate External POS Checkout
                </h2>
                <p className="panel-desc">
                  Fire a real checkout event through the ingestion pipeline to verify FEFO stock depletion, low-stock threshold triggering, and SSE alerts.
                </p>
              </div>
            </div>
            <div className="stack-md" style={{ gap: 10 }}>
              <div className="field">
                <label htmlFor="sim-connector-select">Active POS Connector</label>
                <select
                  id="sim-connector-select"
                  className="select"
                  value={simConnectorId}
                  onChange={(e) => setSimConnectorId(e.target.value)}
                >
                  {activeConnectors.length === 0 ? (
                    <option value="">Register or activate a connector first</option>
                  ) : (
                    activeConnectors.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.code} — {c.name}
                      </option>
                    ))
                  )}
                </select>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                <div className="field">
                  <label htmlFor="sim-sku-search-input">Search SKU / Product</label>
                  <input
                    id="sim-sku-search-input"
                    className="input"
                    type="text"
                    placeholder="Type SKU or name..."
                    value={simSkuSearch}
                    onChange={(e) => setSimSkuSearch(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="sim-product-select">Pick Product</label>
                  <select
                    id="sim-product-select"
                    className="select"
                    value={simProductId}
                    onChange={(e) => setSimProductId(e.target.value)}
                  >
                    {simProducts.length === 0 ? (
                      <option value="">No matching SKUs</option>
                    ) : (
                      simProducts.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.sku} — {p.name}
                          {p.liveStockUnits != null ? ` (${p.liveStockUnits})` : ""}
                        </option>
                      ))
                    )}
                  </select>
                </div>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1.4fr 0.8fr 0.8fr", gap: 10 }}>
                <div className="field">
                  <label htmlFor="sim-manual-sku-input">Or Explicit SKU (Optional)</label>
                  <input
                    id="sim-manual-sku-input"
                    className="input mono"
                    type="text"
                    placeholder="Override SKU (leave blank to use picker)"
                    value={simManualCode}
                    onChange={(e) => setSimManualCode(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="sim-event-type-select">Event Type</label>
                  <select
                    id="sim-event-type-select"
                    className="select"
                    value={simEventType}
                    onChange={(e) => setSimEventType(e.target.value as PosSyncEventType)}
                  >
                    <option value="sale">Sale (-stock)</option>
                    <option value="refund">Refund (+stock)</option>
                    <option value="void">Void (+stock)</option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="sim-qty-input">Qty Units</label>
                  <input
                    id="sim-qty-input"
                    className="input mono"
                    type="number"
                    min={1}
                    max={10000}
                    value={simQty}
                    onChange={(e) => setSimQty(Math.max(1, Number(e.target.value) || 1))}
                  />
                </div>
              </div>
              <div>
                <button
                  id="simulate-pos-checkout-btn"
                  type="button"
                  className="btn btn-amber"
                  disabled={busyKey !== null || activeConnectors.length === 0}
                  onClick={() => void handleSimulateCheckout()}
                >
                  <Send size={14} aria-hidden="true" />{" "}
                  {busyKey === "simulate" ? "Sending Event..." : "Run Test POS Event"}
                </button>
              </div>
              {simResult && (
                <div id="sim-pos-result-banner" className="banner banner-green" role="status">
                  <div>
                    <strong>{simResult.outcome.toUpperCase()}</strong>{" "}
                    <span className="mono">{simResult.externalReceiptId}</span> · Delta{" "}
                    <strong className="mono">{simResult.totalUnitsDelta ?? 0}</strong> units ·{" "}
                    <strong className="mono">{simResult.lowStockAlertsTriggered ?? 0}</strong> low-stock alert(s) triggered
                    {(simResult.stockSnapshots ?? []).map((snap) => (
                      <div key={snap.productId} className="mono" style={{ fontSize: 12, marginTop: 2 }}>
                        {snap.sku} ({snap.productName}): {snap.currentStockUnits} on hand (ROP {snap.reorderPointUnits})
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">
              <Radio size={15} aria-hidden="true" style={{ verticalAlign: "middle", marginRight: 6 }} />
              External POS Connectors ({connectors.length})
            </h2>
            <p className="panel-desc">
              Webhook terminals pushing real-time sales and triggering immediate low-stock evaluation across store locations.
            </p>
          </div>
          <button
            id="pos-connectors-refresh-btn"
            type="button"
            className="btn btn-sm"
            disabled={loading}
            onClick={() => void loadConnectors()}
          >
            <RefreshCw size={13} aria-hidden="true" /> Refresh
          </button>
        </div>

        <div className="table-wrap" role="region" aria-label="External POS connectors" tabIndex={0}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Terminal / Code</th>
                <th>Provider</th>
                <th>Location</th>
                <th>Key Prefix</th>
                <th>Health</th>
                <th className="text-right">Events / Errors</th>
                <th>Last Activity</th>
                {canManage && <th className="text-right">Controls</th>}
              </tr>
            </thead>
            <tbody>
              {connectors.length === 0 ? (
                <tr>
                  <td colSpan={canManage ? 8 : 7} style={{ color: "var(--ink-muted)" }}>
                    {loading ? "Loading external POS connectors..." : "No external POS connectors registered yet."}
                  </td>
                </tr>
              ) : (
                connectors.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <div style={{ fontWeight: 600 }}>{c.name}</div>
                      <div className="mono" style={{ fontSize: 11.5, color: "var(--ink-muted)" }}>
                        {c.code}
                      </div>
                    </td>
                    <td>{PROVIDER_LABELS[c.provider] ?? c.provider}</td>
                    <td className="mono">
                      {c.locationCode ? `${c.locationCode}` : "SALES_FLOOR (default)"}
                    </td>
                    <td className="mono">{c.apiKeyPrefix}...</td>
                    <td>
                      <span className={`tag ${healthTagClass(c.health)}`}>
                        {healthLabel(c.health)}
                      </span>
                    </td>
                    <td className="text-right mono">
                      {c.totalEventsIngested} /{" "}
                      <span style={{ color: c.failedEventsCount > 0 ? "var(--accent-crimson)" : undefined }}>
                        {c.failedEventsCount}
                      </span>
                    </td>
                    <td style={{ fontSize: 12 }}>
                      {c.lastSaleAt
                        ? `Sale ${new Date(c.lastSaleAt).toLocaleString()}`
                        : c.lastHeartbeatAt
                          ? `Ping ${new Date(c.lastHeartbeatAt).toLocaleString()}`
                          : "No traffic yet"}
                    </td>
                    {canManage && (
                      <td className="text-right">
                        <div style={{ display: "inline-flex", gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
                          {c.status !== "revoked" && (
                            <>
                              <ConfirmActionButton
                                id={`rotate-pos-connector-${c.id}`}
                                label="Rotate Key"
                                confirmLabel="Confirm Rotate"
                                className="btn btn-sm"
                                confirmClassName="btn btn-amber btn-sm"
                                disabled={busyKey !== null}
                                onConfirm={() => void handleRotateKey(c)}
                              />
                              <button
                                id={`toggle-pos-connector-${c.id}`}
                                type="button"
                                className="btn btn-sm"
                                disabled={busyKey !== null}
                                onClick={() =>
                                  void handleSetStatus(c, c.status === "active" ? "paused" : "active")
                                }
                              >
                                {c.status === "active" ? (
                                  <>
                                    <Pause size={12} aria-hidden="true" /> Pause
                                  </>
                                ) : (
                                  <>
                                    <Play size={12} aria-hidden="true" /> Activate
                                  </>
                                )}
                              </button>
                              <ConfirmActionButton
                                id={`revoke-pos-connector-${c.id}`}
                                label="Revoke"
                                confirmLabel="Confirm Revoke"
                                className="btn btn-sm btn-danger"
                                disabled={busyKey !== null}
                                onConfirm={() => void handleSetStatus(c, "revoked")}
                              />
                            </>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">
              <Activity size={15} aria-hidden="true" style={{ verticalAlign: "middle", marginRight: 6 }} />
              Recent External POS Sync Events ({filteredEvents.length})
            </h2>
            <p className="panel-desc">
              Audit log of webhook sales, deduplicated retries, and dead-letter events ready for 1-click replay.
            </p>
          </div>
          <div style={{ display: "inline-flex", gap: 8, alignItems: "center" }}>
            <label htmlFor="pos-sync-event-status-filter" className="sr-only">
              Filter sync events by status
            </label>
            <select
              id="pos-sync-event-status-filter"
              className="select"
              value={eventStatusFilter}
              onChange={(e) => setEventStatusFilter(e.target.value as "all" | PosSyncEventStatus)}
            >
              <option value="all">All Statuses</option>
              <option value="processed">Processed</option>
              <option value="duplicate">Duplicate</option>
              <option value="dead_letter">Dead-Letter</option>
              <option value="failed">Failed</option>
            </select>
          </div>
        </div>

        <div className="table-wrap" role="region" aria-label="External POS sync events" tabIndex={0}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Connector</th>
                <th>External Receipt #</th>
                <th>Event</th>
                <th className="text-right">Lines / Units Delta</th>
                <th className="text-right">Alerts Triggered</th>
                <th>Status</th>
                {canManage && <th className="text-right">Action</th>}
              </tr>
            </thead>
            <tbody>
              {filteredEvents.length === 0 ? (
                <tr>
                  <td colSpan={canManage ? 8 : 7} style={{ color: "var(--ink-muted)" }}>
                    {loading ? "Loading sync events..." : "No matching POS sync events found."}
                  </td>
                </tr>
              ) : (
                filteredEvents.map((evt) => {
                  const canReplay =
                    canManage && (evt.status === "dead_letter" || evt.status === "failed");
                  return (
                    <tr key={evt.id}>
                      <td style={{ fontSize: 12 }}>
                        {new Date(evt.processedAt ?? evt.createdAt).toLocaleString()}
                      </td>
                      <td className="mono">{evt.connectorCode ?? evt.connectorId.slice(0, 8)}</td>
                      <td>
                        <div className="mono" style={{ fontWeight: 600 }}>
                          {evt.externalReceiptId}
                        </div>
                        {evt.errorMessage && (
                          <div
                            style={{
                              fontSize: 11.5,
                              color: "var(--accent-crimson)",
                              display: "flex",
                              alignItems: "center",
                              gap: 4,
                              marginTop: 2,
                            }}
                          >
                            <ShieldAlert size={12} aria-hidden="true" />
                            <span>{evt.errorMessage}</span>
                          </div>
                        )}
                      </td>
                      <td>
                        <span className="tag tag-neutral mono">{evt.eventType}</span>
                      </td>
                      <td className="text-right mono">
                        {evt.linesCount} line(s) · {evt.totalUnitsDelta}
                      </td>
                      <td className="text-right mono">
                        {evt.lowStockAlertsTriggered > 0 ? (
                          <span className="tag tag-amber">{evt.lowStockAlertsTriggered}</span>
                        ) : (
                          "0"
                        )}
                      </td>
                      <td>
                        <span className={`tag ${eventStatusTagClass(evt.status)}`}>{evt.status}</span>
                      </td>
                      {canManage && (
                        <td className="text-right">
                          {canReplay ? (
                            <button
                              id={`replay-pos-event-${evt.id}`}
                              type="button"
                              className="btn btn-sm btn-amber"
                              disabled={busyKey !== null}
                              onClick={() => void handleReplayEvent(evt)}
                            >
                              <RotateCcw size={12} aria-hidden="true" /> Replay
                            </button>
                          ) : (
                            <span style={{ color: "var(--ink-muted)", fontSize: 12 }}>—</span>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
