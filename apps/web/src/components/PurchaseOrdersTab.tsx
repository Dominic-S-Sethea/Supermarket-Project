import { useCallback, useEffect, useRef, useState } from "react";
import type { UnitMode } from "@supermarket/shared/dtos";
import { computeInventoryValueCents, formatMoney } from "@supermarket/shared/money";
import {
  CheckCircle2,
  ClipboardCheck,
  FileText,
  PackageCheck,
  RefreshCw,
  Scale,
  Send,
  XCircle,
} from "lucide-react";
import { apiGet, apiPatch } from "../api";
import { ConfirmActionButton } from "./ConfirmActionButton";

interface PurchaseOrderRow {
  id: string;
  poNumber: string;
  supplierId: string;
  supplierName: string;
  status: string;
  totalCases: number;
  estimatedCostCents: number;
  createdBy: string;
  approvedBy: string | null;
  notes: string | null;
  createdAt: string;
  approvedAt: string | null;
}

interface PurchaseOrderLineDetail {
  id: string;
  productId: string;
  sku: string;
  productName: string;
  unitMode?: UnitMode;
  caseQty: number;
  orderedCases: number;
  receivedCases: number;
  remainingCases: number;
  orderedUnits?: number;
  receivedUnits?: number;
  remainingUnits?: number;
  unitCostCents: number;
  lineTotalCents: number;
}

interface PurchaseOrderDetailPayload {
  order: PurchaseOrderRow;
  lines: PurchaseOrderLineDetail[];
  grns: {
    id: string;
    invoiceNumber: string;
    deliveryNoteNumber?: string | null;
    receiptMode?: string;
    receivedBy: string;
    totalInvoiceCents: number;
    receivedAt: string;
  }[];
  variances: {
    id: string;
    varianceType: string;
    financialImpactCents: number;
    status: string;
  }[];
  apInvoices?: {
    id: string;
    invoiceNumber: string;
    invoiceDate: string;
    totalBilledCents: number;
    creditNoteCents: number;
    approvedPayableCents: number;
    matchStatus: string;
    paymentStatus: string;
    discrepancyCount: number;
    discrepancyExposureCents: number;
  }[];
}

export interface ReceiveAgainstPoDraft {
  poId: string;
  poNumber: string;
  supplierId: string;
  productId: string;
  sku: string;
  productName: string;
  caseQty: number;
  paidCases: number;
  looseUnits?: number;
  invoiceLineTotalCents: number;
}

export interface EnterApInvoiceDraft {
  poId: string;
  poNumber: string;
  supplierId: string;
}

const STATUS_TAG: Record<string, string> = {
  draft: "tag-neutral",
  approved: "tag-amber",
  sent: "tag-amber",
  partially_received: "tag-amber",
  received: "tag-green",
  cancelled: "tag-red",
};

export function PurchaseOrdersTab({
  canManage = true,
  canEnterApInvoice = false,
  onReceiveAgainstPo,
  onEnterApInvoice,
  onFeedback,
  onError,
}: {
  canManage?: boolean;
  canEnterApInvoice?: boolean;
  onReceiveAgainstPo?: (draft: ReceiveAgainstPoDraft) => void;
  onEnterApInvoice?: (draft: EnterApInvoiceDraft) => void;
  onFeedback: (msg: string) => void;
  onError: (msg: string) => void;
}) {
  const [orders, setOrders] = useState<PurchaseOrderRow[]>([]);
  const [selectedPoId, setSelectedPoId] = useState<string | null>(null);
  const [detail, setDetail] = useState<PurchaseOrderDetailPayload | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [loading, setLoading] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const loadOrders = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    try {
      const res = await apiGet<{ orders: PurchaseOrderRow[] }>("/api/purchasing/orders", signal);
      if (signal?.aborted) return;
      setOrders(res.orders);
      if (res.orders.length > 0) {
        setSelectedPoId((prev) => prev ?? res.orders[0].id);
      }
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        onErrorRef.current(
          err instanceof Error ? err.message : "Failed loading purchase orders."
        );
      }
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  const loadDetail = useCallback(async (poId: string, signal?: AbortSignal) => {
    setLoadingDetail(true);
    try {
      const res = await apiGet<PurchaseOrderDetailPayload>(
        `/api/purchasing/orders/${poId}`,
        signal
      );
      if (signal?.aborted) return;
      setDetail(res);
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        onErrorRef.current(
          err instanceof Error ? err.message : "Failed loading purchase order detail."
        );
      }
    } finally {
      if (!signal?.aborted) setLoadingDetail(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadOrders(controller.signal);
    return () => controller.abort();
  }, [loadOrders]);

  useEffect(() => {
    if (!selectedPoId) {
      setDetail(null);
      return;
    }
    const controller = new AbortController();
    void loadDetail(selectedPoId, controller.signal);
    return () => controller.abort();
  }, [selectedPoId, loadDetail]);

  const handleStatusChange = async (
    po: PurchaseOrderRow,
    nextStatus: "approved" | "sent" | "cancelled"
  ) => {
    if (!canManage || busyId) return;
    setBusyId(`${po.id}-${nextStatus}`);
    try {
      await apiPatch(`/api/purchasing/orders/${po.id}/status`, { status: nextStatus });
      onFeedback(`Purchase Order ${po.poNumber} marked as "${nextStatus}".`);
      await loadOrders();
      if (selectedPoId === po.id) await loadDetail(po.id);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Failed updating purchase order status.");
    } finally {
      setBusyId(null);
    }
  };

  const visibleOrders =
    statusFilter === "all" ? orders : orders.filter((o) => o.status === statusFilter);

  const openPoValueCents = orders
    .filter((o) => !["received", "cancelled"].includes(o.status))
    .reduce((sum, o) => sum + o.estimatedCostCents, 0);

  return (
    <div className="stack-md">
      <div className="kpi-strip">
        <div className="kpi-tile">
          <div className="kpi-label">Total Persistent POs</div>
          <div className="kpi-value mono">{orders.length}</div>
          <div className="kpi-sub">Latest 30 replenishment orders</div>
        </div>
        <div className="kpi-tile">
          <div className="kpi-label">Awaiting Receipt</div>
          <div className="kpi-value mono">
            {orders.filter((o) => ["draft", "approved", "sent", "partially_received"].includes(o.status)).length}
          </div>
          <div className="kpi-sub">Open on receiving dock</div>
        </div>
        <div className="kpi-tile">
          <div className="kpi-label">Open Commitment</div>
          <div className="kpi-value mono">{formatMoney(openPoValueCents)}</div>
          <div className="kpi-sub">Estimated vendor PO cost</div>
        </div>
        <div className="kpi-tile">
          <div className="kpi-label">Fully Received</div>
          <div className="kpi-value mono">
            {orders.filter((o) => o.status === "received").length}
          </div>
          <div className="kpi-sub">Closed against GRN</div>
        </div>
      </div>

      <div className="grid-asymmetric">
        <section className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">
                <FileText size={15} style={{ verticalAlign: "middle", marginRight: 6 }} />
                Purchase Order Register ({visibleOrders.length})
              </h2>
              <p className="panel-desc">
                Select any PO to inspect ordered vs. received cases, update status, or 1-click receive into GRN with automatic 3-way invoice matching.
              </p>
            </div>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <select
                id="po-status-filter"
                aria-label="Filter purchase orders by status"
                className="select"
                style={{ width: 155 }}
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                <option value="all">All Statuses</option>
                <option value="draft">Draft</option>
                <option value="approved">Approved</option>
                <option value="sent">Sent</option>
                <option value="partially_received">Partially Received</option>
                <option value="received">Received</option>
                <option value="cancelled">Cancelled</option>
              </select>
              <button
                type="button"
                className="btn btn-sm"
                disabled={loading}
                onClick={() => void loadOrders()}
              >
                <RefreshCw size={13} /> Refresh
              </button>
            </div>
          </div>

          {loading && orders.length === 0 ? (
            <div style={{ padding: "16px 0", color: "var(--ink-muted)" }}>
              Loading purchase orders...
            </div>
          ) : visibleOrders.length === 0 ? (
            <div className="banner banner-amber">
              No purchase orders match the selected filter. Create one from Forecasts &amp; Basket AI or the AI Store Copilot.
            </div>
          ) : (
            <div className="table-wrap" role="region" aria-label="Purchase orders list" tabIndex={0}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>PO Number</th>
                    <th>Supplier</th>
                    <th className="text-right">Cases</th>
                    <th className="text-right">Est. Cost</th>
                    <th>Status</th>
                    <th>Created</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleOrders.map((po) => {
                    const isSelected = po.id === selectedPoId;
                    return (
                      <tr
                        key={po.id}
                        style={{
                          cursor: "pointer",
                          background: isSelected ? "var(--accent-primary-soft)" : undefined,
                        }}
                        onClick={() => setSelectedPoId(po.id)}
                      >
                        <td className="mono" style={{ fontWeight: 700 }}>
                          <button
                            type="button"
                            className="table-row-btn mono"
                            aria-pressed={isSelected}
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedPoId(po.id);
                            }}
                          >
                            {po.poNumber}
                          </button>
                        </td>
                        <td>
                          <div style={{ fontWeight: 600 }}>{po.supplierName}</div>
                          <div style={{ fontSize: 11.5, color: "var(--ink-muted)" }}>
                            By {po.createdBy}
                          </div>
                        </td>
                        <td className="text-right mono">{po.totalCases}</td>
                        <td className="text-right mono">{formatMoney(po.estimatedCostCents)}</td>
                        <td>
                          <span className={`tag mono ${STATUS_TAG[po.status] ?? "tag-neutral"}`}>
                            {po.status}
                          </span>
                        </td>
                        <td className="mono" style={{ fontSize: 11.5 }}>
                          {new Date(po.createdAt).toLocaleDateString()}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">
                <ClipboardCheck size={15} style={{ verticalAlign: "middle", marginRight: 6 }} />
                {detail ? `${detail.order.poNumber} — Lifecycle & Receiving` : "Purchase Order Detail"}
              </h2>
              <p className="panel-desc">
                {detail
                  ? `${detail.order.supplierName} · Created by ${detail.order.createdBy}${detail.order.approvedBy ? ` · Approved by ${detail.order.approvedBy}` : ""}`
                  : "Pick a purchase order on the left to inspect lines and receive against it."}
              </p>
            </div>
          </div>

          {loadingDetail ? (
            <div style={{ padding: "16px 0", color: "var(--ink-muted)" }}>
              Loading PO line details...
            </div>
          ) : !detail ? (
            <div style={{ padding: "12px 0", color: "var(--ink-muted)" }}>
              Select a purchase order to inspect line items, linked GRNs, and variances.
            </div>
          ) : (
            <div className="stack-md" style={{ gap: 12 }}>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <span className={`tag mono ${STATUS_TAG[detail.order.status] ?? "tag-neutral"}`}>
                  Status: {detail.order.status}
                </span>
                <span className="tag tag-neutral mono">
                  Est: {formatMoney(detail.order.estimatedCostCents)}
                </span>
                {canEnterApInvoice &&
                  onEnterApInvoice &&
                  detail.order.status !== "cancelled" && (
                    <button
                      id="po-enter-ap-invoice-btn"
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() =>
                        onEnterApInvoice({
                          poId: detail.order.id,
                          poNumber: detail.order.poNumber,
                          supplierId: detail.order.supplierId,
                        })
                      }
                    >
                      <Scale size={13} aria-hidden="true" /> Enter Supplier Invoice (AP)
                    </button>
                  )}
                {canManage && detail.order.status === "draft" && (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={busyId !== null}
                    onClick={() => void handleStatusChange(detail.order, "approved")}
                  >
                    <CheckCircle2 size={13} /> Approve PO
                  </button>
                )}
                {canManage && detail.order.status === "approved" && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={busyId !== null}
                    onClick={() => void handleStatusChange(detail.order, "sent")}
                  >
                    <Send size={13} aria-hidden="true" /> Mark Sent to Vendor
                  </button>
                )}
                {canManage && ["draft", "approved", "sent"].includes(detail.order.status) && (
                  <ConfirmActionButton
                    label={
                      <>
                        <XCircle size={13} aria-hidden="true" /> Cancel PO
                      </>
                    }
                    confirmLabel="Confirm Cancel PO"
                    style={{ color: "var(--accent-crimson)" }}
                    disabled={busyId !== null}
                    onConfirm={() => handleStatusChange(detail.order, "cancelled")}
                  />
                )}
              </div>

              {detail.order.notes && (
                <div className="banner banner-amber" style={{ fontSize: 12.5 }}>
                  Note: {detail.order.notes}
                </div>
              )}

              <div className="table-wrap" role="region" aria-label="Purchase order line items" tabIndex={0}>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>SKU / Product</th>
                      <th className="text-right">Ordered</th>
                      <th className="text-right">Received</th>
                      <th className="text-right">Unit Cost</th>
                      <th>
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.lines.map((line) => {
                      const orderedUnits = line.orderedUnits ?? line.orderedCases * line.caseQty;
                      const receivedUnits = line.receivedUnits ?? line.receivedCases * line.caseQty;
                      const remainingUnits =
                        line.remainingUnits ?? Math.max(0, orderedUnits - receivedUnits);
                      return (
                        <tr key={line.id}>
                          <td>
                            <div style={{ fontWeight: 600 }}>{line.productName}</div>
                            <div className="mono" style={{ fontSize: 11.5, color: "var(--ink-muted)" }}>
                              {line.sku} · ×{line.caseQty} units/case
                            </div>
                          </td>
                          <td className="text-right mono">
                            <div>{line.orderedCases} cs</div>
                            <div style={{ fontSize: 11, color: "var(--ink-muted)" }}>
                              {orderedUnits} u
                            </div>
                          </td>
                          <td className="text-right mono">
                            <div>
                              {line.receivedCases} cs ({receivedUnits} / {orderedUnits} u)
                            </div>
                            {remainingUnits > 0 && (
                              <div style={{ fontSize: 11, color: "var(--accent-amber)" }}>
                                {remainingUnits} u remaining
                              </div>
                            )}
                          </td>
                          <td className="text-right mono">{formatMoney(line.unitCostCents)}</td>
                          <td className="text-right">
                            {remainingUnits > 0 &&
                            !["received", "cancelled"].includes(detail.order.status) ? (
                              canManage && onReceiveAgainstPo ? (
                                <button
                                  type="button"
                                  className="btn btn-primary btn-sm"
                                  onClick={() =>
                                    onReceiveAgainstPo({
                                      poId: detail.order.id,
                                      poNumber: detail.order.poNumber,
                                      supplierId: detail.order.supplierId,
                                      productId: line.productId,
                                      sku: line.sku,
                                      productName: line.productName,
                                      caseQty: line.caseQty,
                                      paidCases: Math.floor(remainingUnits / line.caseQty),
                                      looseUnits: remainingUnits % line.caseQty,
                                      invoiceLineTotalCents: computeInventoryValueCents(
                                        remainingUnits,
                                        line.unitCostCents,
                                        line.unitMode ?? "each"
                                      ),
                                    })
                                  }
                                >
                                  <PackageCheck size={13} /> Receive Against PO
                                </button>
                              ) : (
                                <span className="tag tag-amber">Open ({remainingUnits} u)</span>
                              )
                            ) : (
                              <span className="tag tag-green">Complete</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {detail.grns.length > 0 && (
                <div>
                  <h3 style={{ fontSize: 13, margin: "4px 0 8px" }}>
                    Linked Goods Receipts ({detail.grns.length})
                  </h3>
                  <div className="table-wrap" role="region" aria-label="Linked goods receipts" tabIndex={0}>
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Invoice #</th>
                          <th>Received By</th>
                          <th className="text-right">Total</th>
                          <th>Date</th>
                        </tr>
                      </thead>
                      <tbody>
                        {detail.grns.map((g) => (
                          <tr key={g.id}>
                            <td className="mono">{g.deliveryNoteNumber ?? g.invoiceNumber}</td>
                            <td>{g.receivedBy}</td>
                            <td className="text-right mono">
                              {g.receiptMode === "blind_dock"
                                ? "Blind Dock"
                                : formatMoney(g.totalInvoiceCents)}
                            </td>
                            <td className="mono" style={{ fontSize: 11.5 }}>
                              {new Date(g.receivedAt).toLocaleDateString()}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {detail.apInvoices && detail.apInvoices.length > 0 && (
                <div>
                  <h3 style={{ fontSize: 13, margin: "4px 0 8px" }}>
                    Linked AP Supplier Invoices ({detail.apInvoices.length})
                  </h3>
                  <div className="table-wrap" role="region" aria-label="Linked AP invoices" tabIndex={0}>
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Invoice #</th>
                          <th className="text-right">Billed</th>
                          <th className="text-right">Payable</th>
                          <th>Payment Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {detail.apInvoices.map((ap) => (
                          <tr key={ap.id}>
                            <td className="mono">{ap.invoiceNumber}</td>
                            <td className="text-right mono">{formatMoney(ap.totalBilledCents)}</td>
                            <td className="text-right mono">{formatMoney(ap.approvedPayableCents)}</td>
                            <td>
                              <span
                                className={`tag ${
                                  ap.paymentStatus === "blocked_discrepancy"
                                    ? "tag-red"
                                    : ap.paymentStatus === "approved_for_payment" ||
                                        ap.paymentStatus === "paid"
                                      ? "tag-green"
                                      : "tag-amber"
                                }`}
                              >
                                {ap.paymentStatus.replace(/_/g, " ")}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {detail.variances.length > 0 && (
                <div className="banner banner-amber" style={{ fontSize: 12.5 }}>
                  {detail.variances.length} 3-way dock variance(s) detected on this PO — inspect in Supplier OTIF &amp; 3-Way Match or resolve invoice holds in AP &amp; 3-Way Match.
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
