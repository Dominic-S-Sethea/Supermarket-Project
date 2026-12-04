import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  SupplierInvoiceDetailDto,
  SupplierInvoiceDiscrepancyDto,
  SupplierInvoicePaymentStatus,
  SupplierInvoiceSummaryDto,
  UnitMode,
  UserRole,
} from "@supermarket/shared/dtos";
import { computeInventoryValueCents, formatMoney } from "@supermarket/shared/money";
import {
  AlertOctagon,
  CheckCircle2,
  Download,
  FileText,
  Lock,
  Plus,
  RefreshCw,
  Scale,
  Search,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { apiGet, apiPatch, apiPost } from "../api";
import { ConfirmActionButton } from "./ConfirmActionButton";

export interface ApDraftFromPo {
  poId: string;
  poNumber: string;
  supplierId: string;
}

interface SupplierOption {
  id: string;
  name: string;
}

interface PurchaseOrderSummaryOption {
  id: string;
  poNumber: string;
  supplierId: string;
  supplierName: string;
  status: string;
}

interface PurchaseOrderDetailForAp {
  order: {
    id: string;
    poNumber: string;
    supplierId: string;
    supplierName: string;
    status: string;
  };
  lines: {
    id: string;
    productId: string;
    sku: string;
    productName: string;
    unitMode?: UnitMode;
    caseQty: number;
    orderedCases: number;
    receivedCases: number;
    orderedUnits?: number;
    receivedUnits?: number;
    unitCostCents: number;
  }[];
}

interface ApInvoicesSummary {
  totalCount: number;
  blockedCount: number;
  pendingReviewCount: number;
  approvedForPaymentCount: number;
  paidCount: number;
  disputedCount: number;
  rejectedCount: number;
  blockedExposureCents: number;
  unresolvedExposureCents: number;
  pendingReviewPayableCents: number;
  approvedPayableCents: number;
  paidTotalCents: number;
  totalBilledCents: number;
}

interface DraftInvoiceLine {
  key: string;
  productId: string;
  sku: string;
  productName: string;
  unitMode: UnitMode;
  poOrderedUnits: number | null;
  grnReceivedUnits: number | null;
  poUnitCostCents: number | null;
  invoicedQtyUnits: string;
  invoicedUnitCostUsd: string;
}

interface CatalogPick {
  id: string;
  sku: string;
  name: string;
  unitMode?: UnitMode;
  avgCostCents?: number;
  primarySellPriceCents?: number;
}

const PAYMENT_STATUS_BADGE: Record<SupplierInvoicePaymentStatus, { label: string; cls: string }> = {
  blocked_discrepancy: { label: "Blocked (Discrepancy)", cls: "tag-red" },
  pending_review: { label: "Pending Review", cls: "tag-blue" },
  approved_for_payment: { label: "Approved", cls: "tag-green" },
  paid: { label: "Paid", cls: "tag-green" },
  disputed: { label: "Disputed", cls: "tag-amber" },
  rejected: { label: "Rejected", cls: "tag-neutral" },
};

const MATCH_STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  matched: { label: "Matched", cls: "tag-green" },
  discrepancy_hold: { label: "Hold", cls: "tag-red" },
  resolved_override: { label: "Override", cls: "tag-amber" },
  pending: { label: "Pending", cls: "tag-neutral" },
};

const LINE_MATCH_BADGE: Record<string, { label: string; cls: string }> = {
  matched: { label: "Matched", cls: "tag-green" },
  qty_mismatch: { label: "Qty Mismatch", cls: "tag-red" },
  price_mismatch: { label: "Price Mismatch", cls: "tag-amber" },
  qty_and_price_mismatch: { label: "Qty & Price Mismatch", cls: "tag-red" },
  unmatched_po_line: { label: "Unmatched PO Line", cls: "tag-red" },
  no_grn_receipt: { label: "No GRN Receipt", cls: "tag-red" },
};

function generateInvoicePlaceholder(): string {
  return `INV-AP-${new Date().getFullYear()}-${String(Math.floor(10000 + Math.random() * 89999))}`;
}

function parseUsdToCents(raw: string): number | null {
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100);
}

function buildFallbackSummary(invoices: SupplierInvoiceSummaryDto[]): ApInvoicesSummary {
  const summary: ApInvoicesSummary = {
    totalCount: invoices.length,
    blockedCount: 0,
    pendingReviewCount: 0,
    approvedForPaymentCount: 0,
    paidCount: 0,
    disputedCount: 0,
    rejectedCount: 0,
    blockedExposureCents: 0,
    unresolvedExposureCents: 0,
    pendingReviewPayableCents: 0,
    approvedPayableCents: 0,
    paidTotalCents: 0,
    totalBilledCents: 0,
  };
  for (const inv of invoices) {
    if (inv.paymentStatus !== "rejected") {
      summary.totalBilledCents += inv.totalBilledCents;
    }
    if (inv.paymentStatus === "blocked_discrepancy") {
      summary.blockedCount += 1;
      summary.blockedExposureCents += inv.discrepancyExposureCents;
      summary.unresolvedExposureCents += inv.discrepancyExposureCents;
    } else if (inv.paymentStatus === "disputed") {
      summary.disputedCount += 1;
      summary.unresolvedExposureCents += inv.discrepancyExposureCents;
    } else if (inv.paymentStatus === "pending_review") {
      summary.pendingReviewCount += 1;
      summary.pendingReviewPayableCents += inv.approvedPayableCents;
    } else if (inv.paymentStatus === "approved_for_payment") {
      summary.approvedForPaymentCount += 1;
      summary.approvedPayableCents += inv.approvedPayableCents;
    } else if (inv.paymentStatus === "paid") {
      summary.paidCount += 1;
      summary.paidTotalCents += inv.approvedPayableCents;
    } else if (inv.paymentStatus === "rejected") {
      summary.rejectedCount += 1;
    }
  }
  return summary;
}

export function AccountsPayableTab({
  suppliers,
  userRole,
  draftFromPo,
  onDraftConsumed,
  onFeedback,
  onError,
}: {
  suppliers: SupplierOption[];
  userRole: UserRole;
  draftFromPo?: ApDraftFromPo | null;
  onDraftConsumed?: () => void;
  onFeedback: (msg: string) => void;
  onError: (msg: string) => void;
}) {
  const canApprovePayment = userRole === "owner" || userRole === "accountant";
  const canResolve = userRole === "owner" || userRole === "manager" || userRole === "accountant";

  const [invoices, setInvoices] = useState<SupplierInvoiceSummaryDto[]>([]);
  const [summary, setSummary] = useState<ApInvoicesSummary | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(null);
  const [detail, setDetail] = useState<SupplierInvoiceDetailDto | null>(null);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  // Invoice Entry Form state
  const [poOptions, setPoOptions] = useState<PurchaseOrderSummaryOption[]>([]);
  const [formSupplierId, setFormSupplierId] = useState<string>(suppliers[0]?.id ?? "");
  const [formPoId, setFormPoId] = useState<string>("");
  const [loadedPo, setLoadedPo] = useState<PurchaseOrderDetailForAp | null>(null);
  const [loadingPoLines, setLoadingPoLines] = useState(false);
  const [formInvoiceNumber, setFormInvoiceNumber] = useState<string>(generateInvoicePlaceholder);
  const [formInvoiceDate, setFormInvoiceDate] = useState<string>(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [formNotes, setFormNotes] = useState<string>("");
  const [draftLines, setDraftLines] = useState<DraftInvoiceLine[]>([]);

  // Lazy manual SKU picker (only queried if user opens line adder)
  const [showLineAdder, setShowLineAdder] = useState(false);
  const [skuSearch, setSkuSearch] = useState("");
  const [catalogPicks, setCatalogPicks] = useState<CatalogPick[]>([]);
  const [selectedCatalogProdId, setSelectedCatalogProdId] = useState("");

  // Discrepancy resolution inputs keyed by discrepancy id
  const [creditNotesByDiscId, setCreditNotesByDiscId] = useState<Record<string, string>>({});
  const [adjUsdByDiscId, setAdjUsdByDiscId] = useState<Record<string, string>>({});
  const [notesByDiscId, setNotesByDiscId] = useState<Record<string, string>>({});
  const [paymentReference, setPaymentReference] = useState<string>("");

  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const onFeedbackRef = useRef(onFeedback);
  onFeedbackRef.current = onFeedback;
  const onDraftConsumedRef = useRef(onDraftConsumed);
  onDraftConsumedRef.current = onDraftConsumed;

  const availableSuppliers = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of suppliers) map.set(s.id, s.name);
    for (const po of poOptions) {
      if (!map.has(po.supplierId)) map.set(po.supplierId, po.supplierName);
    }
    return Array.from(map, ([id, name]) => ({ id, name }));
  }, [suppliers, poOptions]);

  useEffect(() => {
    if (!formSupplierId && availableSuppliers.length > 0) {
      setFormSupplierId(availableSuppliers[0].id);
    }
  }, [formSupplierId, availableSuppliers]);

  const loadInvoices = useCallback(
    async (filter = statusFilter, signal?: AbortSignal) => {
      setLoadingList(true);
      try {
        const qs =
          filter && filter !== "all" ? `?paymentStatus=${encodeURIComponent(filter)}` : "";
        const res = await apiGet<{
          summary?: ApInvoicesSummary;
          invoices: SupplierInvoiceSummaryDto[];
        }>(`/api/ap/invoices${qs}`, signal);
        if (signal?.aborted) return;
        setInvoices(res.invoices);
        setSummary(res.summary ?? buildFallbackSummary(res.invoices));
        if (res.invoices.length > 0) {
          setSelectedInvoiceId((prev) =>
            prev && res.invoices.some((i) => i.id === prev) ? prev : res.invoices[0].id
          );
        } else {
          setSelectedInvoiceId(null);
          setDetail(null);
        }
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          onErrorRef.current(
            err instanceof Error ? err.message : "Failed loading AP supplier invoices."
          );
        }
      } finally {
        if (!signal?.aborted) setLoadingList(false);
      }
    },
    [statusFilter]
  );

  const loadDetail = useCallback(async (invoiceId: string, signal?: AbortSignal) => {
    setLoadingDetail(true);
    try {
      const res = await apiGet<SupplierInvoiceDetailDto>(
        `/api/ap/invoices/${invoiceId}`,
        signal
      );
      if (signal?.aborted) return;
      setDetail(res);
      setPaymentReference(res.invoice.paymentReference ?? "");
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        onErrorRef.current(
          err instanceof Error ? err.message : "Failed loading AP invoice details."
        );
      }
    } finally {
      if (!signal?.aborted) setLoadingDetail(false);
    }
  }, []);

  const loadPoOptions = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await apiGet<{ orders: PurchaseOrderSummaryOption[] }>(
        "/api/purchasing/orders",
        signal
      );
      if (!signal?.aborted) {
        setPoOptions(res.orders.filter((o) => o.status !== "cancelled"));
      }
    } catch {
      // PO list is auxiliary for invoice entry; keep AP register functional even if unavailable
    }
  }, []);

  const loadPoIntoForm = useCallback(async (poId: string, signal?: AbortSignal) => {
    if (!poId) {
      setLoadedPo(null);
      setDraftLines([]);
      return;
    }
    setLoadingPoLines(true);
    try {
      const res = await apiGet<PurchaseOrderDetailForAp>(`/api/purchasing/orders/${poId}`, signal);
      if (signal?.aborted) return;
      setLoadedPo(res);
      setFormSupplierId(res.order.supplierId);
      setDraftLines(
        res.lines.map((l) => {
          const orderedUnits = l.orderedUnits ?? l.orderedCases * l.caseQty;
          const receivedUnits = l.receivedUnits ?? l.receivedCases * l.caseQty;
          return {
            key: `po-${l.id}`,
            productId: l.productId,
            sku: l.sku,
            productName: l.productName,
            unitMode: l.unitMode ?? "each",
            poOrderedUnits: orderedUnits,
            grnReceivedUnits: receivedUnits,
            poUnitCostCents: l.unitCostCents,
            invoicedQtyUnits: String(Math.max(1, orderedUnits)),
            invoicedUnitCostUsd: (l.unitCostCents / 100).toFixed(2),
          };
        })
      );
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        onErrorRef.current(
          err instanceof Error ? err.message : "Failed loading Purchase Order lines."
        );
      }
    } finally {
      if (!signal?.aborted) setLoadingPoLines(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadInvoices(statusFilter, controller.signal);
    return () => controller.abort();
  }, [statusFilter, loadInvoices]);

  useEffect(() => {
    const controller = new AbortController();
    void loadPoOptions(controller.signal);
    return () => controller.abort();
  }, [loadPoOptions]);

  useEffect(() => {
    if (!selectedInvoiceId) {
      setDetail(null);
      return;
    }
    const controller = new AbortController();
    void loadDetail(selectedInvoiceId, controller.signal);
    return () => controller.abort();
  }, [selectedInvoiceId, loadDetail]);

  useEffect(() => {
    if (!draftFromPo) return;
    setFormSupplierId(draftFromPo.supplierId);
    setFormPoId(draftFromPo.poId);
    setShowLineAdder(false);
    void loadPoIntoForm(draftFromPo.poId);
    onDraftConsumedRef.current?.();
  }, [draftFromPo, loadPoIntoForm]);

  // Lazy product lookup ONLY when the user explicitly opens the manual line adder
  useEffect(() => {
    if (!showLineAdder) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const qs = new URLSearchParams({ page: "1", pageSize: "20" });
          if (skuSearch.trim()) qs.set("search", skuSearch.trim());
          const res = await apiGet<{ items: CatalogPick[] }>(
            `/api/products?${qs.toString()}`,
            controller.signal
          );
          if (controller.signal.aborted) return;
          setCatalogPicks(res.items);
          if (res.items.length > 0) {
            setSelectedCatalogProdId((prev) =>
              res.items.some((p) => p.id === prev) ? prev : res.items[0].id
            );
          }
        } catch (err) {
          if ((err as Error).name !== "AbortError") {
            onErrorRef.current(
              err instanceof Error ? err.message : "Failed searching catalog products."
            );
          }
        }
      })();
    }, 150);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [showLineAdder, skuSearch]);

  const handleSelectPo = (nextPoId: string) => {
    setFormPoId(nextPoId);
    if (!nextPoId) {
      setLoadedPo(null);
      setDraftLines([]);
      setShowLineAdder(true);
      return;
    }
    setShowLineAdder(false);
    void loadPoIntoForm(nextPoId);
  };

  const handleSelectSupplier = (nextSupplierId: string) => {
    setFormSupplierId(nextSupplierId);
    if (loadedPo && loadedPo.order.supplierId !== nextSupplierId) {
      setFormPoId("");
      setLoadedPo(null);
      setDraftLines([]);
    }
  };

  const handleAddManualLine = () => {
    const prod = catalogPicks.find((p) => p.id === selectedCatalogProdId);
    if (!prod) {
      onErrorRef.current("Select a catalog product before adding a line.");
      return;
    }
    const matchingPoLine = loadedPo?.lines.find((l) => l.productId === prod.id);
    const defaultCostCents =
      matchingPoLine?.unitCostCents ?? prod.avgCostCents ?? 0;
    const defaultQty = matchingPoLine
      ? matchingPoLine.orderedUnits ?? matchingPoLine.orderedCases * matchingPoLine.caseQty
      : 1;
    setDraftLines((prev) => [
      ...prev,
      {
        key: `man-${prod.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        productId: prod.id,
        sku: prod.sku,
        productName: prod.name,
        unitMode: prod.unitMode ?? matchingPoLine?.unitMode ?? "each",
        poOrderedUnits: matchingPoLine
          ? matchingPoLine.orderedUnits ?? matchingPoLine.orderedCases * matchingPoLine.caseQty
          : null,
        grnReceivedUnits: matchingPoLine
          ? matchingPoLine.receivedUnits ?? matchingPoLine.receivedCases * matchingPoLine.caseQty
          : null,
        poUnitCostCents: matchingPoLine ? matchingPoLine.unitCostCents : null,
        invoicedQtyUnits: String(Math.max(1, defaultQty)),
        invoicedUnitCostUsd: (defaultCostCents / 100).toFixed(2),
      },
    ]);
  };

  const handleUpdateDraftLine = (
    key: string,
    patch: Partial<Pick<DraftInvoiceLine, "invoicedQtyUnits" | "invoicedUnitCostUsd">>
  ) => {
    setDraftLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  };

  const handleRemoveDraftLine = (key: string) => {
    setDraftLines((prev) => prev.filter((l) => l.key !== key));
  };

  const draftTotalCents = useMemo(() => {
    return draftLines.reduce((sum, l) => {
      const qty = Math.max(0, Math.trunc(Number(l.invoicedQtyUnits) || 0));
      const costCents = parseUsdToCents(l.invoicedUnitCostUsd) ?? 0;
      return sum + computeInventoryValueCents(qty, costCents, l.unitMode);
    }, 0);
  }, [draftLines]);

  const handleCreateInvoice = async () => {
    if (busyAction) return;
    if (!formSupplierId) {
      onErrorRef.current("Select a supplier before submitting an AP invoice.");
      return;
    }
    if (!formInvoiceNumber.trim()) {
      onErrorRef.current("Enter the supplier invoice number.");
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(formInvoiceDate)) {
      onErrorRef.current("Enter a valid invoice date (YYYY-MM-DD).");
      return;
    }
    if (draftLines.length === 0) {
      onErrorRef.current("Add at least one invoice line item.");
      return;
    }

    const payloadLines: {
      productId: string;
      invoicedQtyUnits: number;
      invoicedUnitCostCents: number;
    }[] = [];
    for (const line of draftLines) {
      const qty = Math.trunc(Number(line.invoicedQtyUnits));
      const costCents = parseUsdToCents(line.invoicedUnitCostUsd);
      if (!Number.isInteger(qty) || qty < 1) {
        onErrorRef.current(`Invoiced quantity for ${line.sku} must be at least 1 unit.`);
        return;
      }
      if (costCents === null) {
        onErrorRef.current(`Invoiced unit cost for ${line.sku} must be a valid USD amount.`);
        return;
      }
      payloadLines.push({
        productId: line.productId,
        invoicedQtyUnits: qty,
        invoicedUnitCostCents: costCents,
      });
    }

    setBusyAction("create-invoice");
    try {
      const created = await apiPost<SupplierInvoiceDetailDto>("/api/ap/invoices", {
        supplierId: formSupplierId,
        poId: formPoId || undefined,
        invoiceNumber: formInvoiceNumber.trim(),
        invoiceDate: formInvoiceDate,
        notes: formNotes.trim() || undefined,
        lines: payloadLines,
      });
      setSelectedInvoiceId(created.invoice.id);
      setDetail(created);
      setFormInvoiceNumber(generateInvoicePlaceholder());
      setFormNotes("");
      onFeedbackRef.current(
        created.invoice.paymentStatus === "blocked_discrepancy"
          ? `Supplier invoice ${created.invoice.invoiceNumber} logged on 3-Way Match HOLD (${created.invoice.discrepancyCount} discrepancy, ${formatMoney(created.invoice.discrepancyExposureCents)} exposure).`
          : `Supplier invoice ${created.invoice.invoiceNumber} matched cleanly (${formatMoney(created.invoice.approvedPayableCents)}) and queued for Finance payment approval.`
      );
      if (statusFilter !== "all" && statusFilter !== created.invoice.paymentStatus) {
        setStatusFilter("all");
      } else {
        await loadInvoices(statusFilter);
      }
    } catch (err) {
      onErrorRef.current(err instanceof Error ? err.message : "Failed submitting supplier invoice.");
    } finally {
      setBusyAction(null);
    }
  };

  const applyUpdatedDetail = async (updated: SupplierInvoiceDetailDto, message: string) => {
    setDetail(updated);
    setSelectedInvoiceId(updated.invoice.id);
    setPaymentReference(updated.invoice.paymentReference ?? "");
    onFeedbackRef.current(message);
    await loadInvoices(statusFilter);
  };

  const handleRematch = async (invoiceId: string) => {
    if (busyAction) return;
    setBusyAction("rematch");
    try {
      const updated = await apiPost<SupplierInvoiceDetailDto>(
        `/api/ap/invoices/${invoiceId}/rematch`,
        {}
      );
      await applyUpdatedDetail(
        updated,
        `Re-ran 3-way match on ${updated.invoice.invoiceNumber}: status is now "${updated.invoice.paymentStatus.replace(/_/g, " ")}".`
      );
    } catch (err) {
      onErrorRef.current(err instanceof Error ? err.message : "Failed re-running 3-way match.");
    } finally {
      setBusyAction(null);
    }
  };

  const handleResolveDiscrepancy = async (
    disc: SupplierInvoiceDiscrepancyDto,
    action: "disputed" | "credit_note_applied" | "short_pay_approved" | "overridden"
  ) => {
    if (busyAction || !canResolve) return;
    if (action === "overridden" && !canApprovePayment) {
      onErrorRef.current("Only Store Owner or Accountant may authorize a discrepancy override.");
      return;
    }
    const creditNoteNumber = (creditNotesByDiscId[disc.id] ?? "").trim();
    const rawAdj = adjUsdByDiscId[disc.id] ?? (disc.exposureCents / 100).toFixed(2);
    const adjustmentCents = parseUsdToCents(rawAdj);
    const resolutionNote = (notesByDiscId[disc.id] ?? "").trim();

    if (action === "credit_note_applied") {
      if (creditNoteNumber.length < 2) {
        onErrorRef.current("Enter a credit note number (at least 2 characters).");
        return;
      }
      if (adjustmentCents === null) {
        onErrorRef.current("Enter a valid non-negative USD credit adjustment.");
        return;
      }
    }
    if (action === "short_pay_approved") {
      if (resolutionNote.length < 3) {
        onErrorRef.current("Short-pay approval requires a note of at least 3 characters.");
        return;
      }
      if (adjustmentCents === null) {
        onErrorRef.current("Enter a valid non-negative USD short-pay deduction.");
        return;
      }
    }
    if (action === "overridden" && resolutionNote.length < 8) {
      onErrorRef.current("Authorize Override requires a reason note of at least 8 characters.");
      return;
    }

    setBusyAction(`disc-${disc.id}-${action}`);
    try {
      const payload: {
        status: typeof action;
        creditNoteNumber?: string;
        adjustmentCents?: number;
        resolutionNote?: string;
      } = { status: action };
      if (action === "credit_note_applied") {
        payload.creditNoteNumber = creditNoteNumber;
        payload.adjustmentCents = adjustmentCents ?? disc.exposureCents;
      } else if (action === "short_pay_approved") {
        payload.adjustmentCents = adjustmentCents ?? disc.exposureCents;
      }
      if (resolutionNote) {
        payload.resolutionNote = resolutionNote;
      }

      const res = await apiPatch<SupplierInvoiceDetailDto>(
        `/api/ap/discrepancies/${disc.id}/resolve`,
        payload
      );
      await applyUpdatedDetail(
        res,
        `Updated discrepancy on ${res.invoice.invoiceNumber} (${action.replace(/_/g, " ")}); payable is ${formatMoney(res.invoice.approvedPayableCents)}.`
      );
    } catch (err) {
      onErrorRef.current(err instanceof Error ? err.message : "Failed resolving discrepancy.");
    } finally {
      setBusyAction(null);
    }
  };

  const handleApprovePayment = async (invoiceId: string) => {
    if (busyAction || !canApprovePayment) return;
    setBusyAction("approve");
    try {
      const updated = await apiPost<SupplierInvoiceDetailDto>(
        `/api/ap/invoices/${invoiceId}/approve-payment`,
        {}
      );
      await applyUpdatedDetail(
        updated,
        `Approved ${updated.invoice.invoiceNumber} (${formatMoney(updated.invoice.approvedPayableCents)}) for vendor payment.`
      );
    } catch (err) {
      onErrorRef.current(err instanceof Error ? err.message : "Failed approving AP invoice.");
    } finally {
      setBusyAction(null);
    }
  };

  const handleMarkPaid = async (invoiceId: string) => {
    if (busyAction || !canApprovePayment) return;
    if (paymentReference.trim().length < 2) {
      onErrorRef.current("Enter a payment reference (at least 2 characters) before marking paid.");
      return;
    }
    setBusyAction("mark-paid");
    try {
      const updated = await apiPost<SupplierInvoiceDetailDto>(
        `/api/ap/invoices/${invoiceId}/mark-paid`,
        { paymentReference: paymentReference.trim() }
      );
      await applyUpdatedDetail(
        updated,
        `Marked ${updated.invoice.invoiceNumber} as PAID (Ref: ${updated.invoice.paymentReference}).`
      );
    } catch (err) {
      onErrorRef.current(err instanceof Error ? err.message : "Failed marking invoice paid.");
    } finally {
      setBusyAction(null);
    }
  };

  const handleRejectInvoice = async (invoiceId: string) => {
    if (busyAction || !canResolve) return;
    setBusyAction("reject");
    try {
      const updated = await apiPost<SupplierInvoiceDetailDto>(
        `/api/ap/invoices/${invoiceId}/reject`,
        {}
      );
      await applyUpdatedDetail(
        updated,
        `Rejected supplier invoice ${updated.invoice.invoiceNumber}.`
      );
    } catch (err) {
      onErrorRef.current(err instanceof Error ? err.message : "Failed rejecting invoice.");
    } finally {
      setBusyAction(null);
    }
  };

  const effectiveSummary = summary ?? buildFallbackSummary(invoices);
  const inv = detail?.invoice ?? null;
  const isBlockedHold =
    inv?.paymentStatus === "blocked_discrepancy" || inv?.paymentStatus === "disputed";
  const canEditDiscrepancies = Boolean(
    inv &&
      canResolve &&
      !["paid", "rejected", "approved_for_payment"].includes(inv.paymentStatus)
  );
  const filteredPoOptions = poOptions.filter(
    (po) => !formSupplierId || po.supplierId === formSupplierId || po.id === formPoId
  );

  return (
    <div className="stack-md" style={{ gap: 20 }}>
      {/* AP KPI Strip */}
      <div className="kpi-strip">
        <div className="kpi-tile">
          <div className="kpi-label">Blocked on Discrepancy</div>
          <div
            className="kpi-value mono"
            style={{
              color:
                effectiveSummary.blockedCount > 0
                  ? "var(--accent-crimson)"
                  : "var(--accent-primary-ink)",
            }}
          >
            {effectiveSummary.blockedCount}
          </div>
          <div className="kpi-sub">
            {effectiveSummary.disputedCount > 0
              ? `${effectiveSummary.disputedCount} disputed`
              : "Hard-locked from vendor payment"}
          </div>
        </div>
        <div className="kpi-tile">
          <div className="kpi-label">Unresolved Exposure</div>
          <div
            className="kpi-value mono"
            style={{
              color:
                effectiveSummary.unresolvedExposureCents > 0
                  ? "var(--accent-crimson)"
                  : "var(--accent-green)",
            }}
          >
            {formatMoney(effectiveSummary.unresolvedExposureCents)}
          </div>
          <div className="kpi-sub">Open qty / price variance holds</div>
        </div>
        <div className="kpi-tile">
          <div className="kpi-label">Ready for Finance Approval</div>
          <div
            className="kpi-value mono"
            style={{ color: "var(--accent-blue)" }}
          >
            {effectiveSummary.pendingReviewCount}
          </div>
          <div className="kpi-sub">
            {formatMoney(effectiveSummary.pendingReviewPayableCents)} matched &amp; awaiting sign-off
          </div>
        </div>
        <div className="kpi-tile">
          <div className="kpi-label">Approved Payable</div>
          <div
            className="kpi-value mono"
            style={{ color: "var(--accent-green)" }}
          >
            {formatMoney(effectiveSummary.approvedPayableCents)}
          </div>
          <div className="kpi-sub">
            {effectiveSummary.approvedForPaymentCount} approved · {effectiveSummary.paidCount} paid ({formatMoney(effectiveSummary.paidTotalCents)})
          </div>
        </div>
      </div>

      {/* Enter Supplier Invoice (3-Way Match) */}
      <section className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">
              <Scale
                size={15}
                aria-hidden="true"
                style={{ verticalAlign: "middle", marginRight: 6, color: "var(--accent-primary-ink)" }}
              />
              Enter Supplier Invoice (3-Way Match)
            </h2>
            <p className="panel-desc">
              Match supplier bills against Purchase Order price/qty and cumulative Warehouse GRN dock receipts before releasing funds.
            </p>
          </div>
          {loadedPo && (
            <span className="tag tag-violet mono">
              Linked PO: {loadedPo.order.poNumber} ({loadedPo.order.status})
            </span>
          )}
        </div>

        <div className="stack-md" style={{ gap: 12 }}>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="ap-supplier-select">Supplier</label>
              <select
                id="ap-supplier-select"
                className="select"
                value={formSupplierId}
                onChange={(e) => handleSelectSupplier(e.target.value)}
                disabled={busyAction !== null}
              >
                {availableSuppliers.length === 0 ? (
                  <option value="">No suppliers available</option>
                ) : (
                  availableSuppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))
                )}
              </select>
            </div>

            <div className="field">
              <label htmlFor="ap-po-select">Purchase Order (Optional — 3-Way Match)</label>
              <select
                id="ap-po-select"
                className="select"
                value={formPoId}
                onChange={(e) => handleSelectPo(e.target.value)}
                disabled={busyAction !== null || loadingPoLines}
              >
                <option value="">No PO (Unlinked — triggers Missing PO hold)</option>
                {filteredPoOptions.map((po) => (
                  <option key={po.id} value={po.id}>
                    {po.poNumber} — {po.supplierName} ({po.status})
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label htmlFor="ap-invoice-number-input">Supplier Invoice #</label>
              <input
                id="ap-invoice-number-input"
                className="input mono"
                value={formInvoiceNumber}
                onChange={(e) => setFormInvoiceNumber(e.target.value)}
                disabled={busyAction !== null}
                placeholder="e.g. INV-2026-10045"
              />
            </div>

            <div className="field">
              <label htmlFor="ap-invoice-date-input">Invoice Date</label>
              <input
                id="ap-invoice-date-input"
                className="input mono"
                type="date"
                value={formInvoiceDate}
                onChange={(e) => setFormInvoiceDate(e.target.value)}
                disabled={busyAction !== null}
              />
            </div>
          </div>

          <div className="field">
            <label htmlFor="ap-invoice-notes-input">Invoice Notes (Optional)</label>
            <input
              id="ap-invoice-notes-input"
              className="input"
              value={formNotes}
              onChange={(e) => setFormNotes(e.target.value)}
              disabled={busyAction !== null}
              placeholder="Carrier ref, payment terms note, or discrepancy context..."
            />
          </div>

          {loadingPoLines ? (
            <div style={{ color: "var(--ink-muted)", fontSize: 13 }}>
              Loading Purchase Order lines &amp; warehouse GRN receipt totals...
            </div>
          ) : draftLines.length > 0 ? (
            <div className="table-wrap" role="region" aria-label="Supplier invoice entry lines" tabIndex={0}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Product</th>
                    <th className="text-right">Ordered Units</th>
                    <th className="text-right">Warehouse GRN Received</th>
                    <th className="text-right">PO Unit Cost</th>
                    <th className="text-right">Invoiced Qty (units)</th>
                    <th className="text-right">Invoiced Unit Cost ($)</th>
                    <th className="text-right">Line Total</th>
                    <th>
                      <span className="sr-only">Remove line</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {draftLines.map((line) => {
                    const qty = Math.max(0, Math.trunc(Number(line.invoicedQtyUnits) || 0));
                    const costCents = parseUsdToCents(line.invoicedUnitCostUsd) ?? 0;
                    const lineTotalCents = computeInventoryValueCents(qty, costCents, line.unitMode);
                    return (
                      <tr key={line.key}>
                        <td>
                          <div style={{ fontWeight: 600 }}>{line.productName}</div>
                          <div className="mono" style={{ fontSize: 11.5, color: "var(--ink-muted)" }}>
                            {line.sku}
                          </div>
                        </td>
                        <td className="text-right mono">
                          {line.poOrderedUnits !== null ? `${line.poOrderedUnits} u` : "—"}
                        </td>
                        <td className="text-right mono">
                          {line.grnReceivedUnits !== null ? `${line.grnReceivedUnits} u` : "—"}
                        </td>
                        <td className="text-right mono">
                          {line.poUnitCostCents !== null ? formatMoney(line.poUnitCostCents) : "—"}
                        </td>
                        <td className="text-right">
                          <input
                            type="number"
                            min={1}
                            className="input mono"
                            aria-label={`Invoiced quantity units for ${line.sku}`}
                            style={{ width: 96, padding: "4px 8px", textAlign: "right" }}
                            value={line.invoicedQtyUnits}
                            onChange={(e) =>
                              handleUpdateDraftLine(line.key, { invoicedQtyUnits: e.target.value })
                            }
                            disabled={busyAction !== null}
                          />
                        </td>
                        <td className="text-right">
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            className="input mono"
                            aria-label={`Invoiced unit cost USD for ${line.sku}`}
                            style={{ width: 105, padding: "4px 8px", textAlign: "right" }}
                            value={line.invoicedUnitCostUsd}
                            onChange={(e) =>
                              handleUpdateDraftLine(line.key, {
                                invoicedUnitCostUsd: e.target.value,
                              })
                            }
                            disabled={busyAction !== null}
                          />
                        </td>
                        <td className="text-right mono" style={{ fontWeight: 700 }}>
                          {formatMoney(lineTotalCents)}
                        </td>
                        <td className="text-right">
                          <button
                            type="button"
                            className="btn btn-sm"
                            aria-label={`Remove line ${line.sku}`}
                            onClick={() => handleRemoveDraftLine(line.key)}
                            disabled={busyAction !== null}
                          >
                            <Trash2 size={12} aria-hidden="true" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="banner banner-amber" style={{ fontSize: 12.5 }}>
              Select a Purchase Order above to auto-load lines, or add a product line manually below.
            </div>
          )}

          <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", justifyContent: "space-between" }}>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <button
                type="button"
                id="ap-toggle-line-adder-btn"
                className="btn btn-sm"
                onClick={() => setShowLineAdder((v) => !v)}
                disabled={busyAction !== null}
              >
                <Plus size={13} aria-hidden="true" />{" "}
                {showLineAdder ? "Hide Product Picker" : "Add Line Item"}
              </button>
              <span className="mono" style={{ fontSize: 13, fontWeight: 700 }}>
                Total Billed: {formatMoney(draftTotalCents)}
              </span>
            </div>

            <button
              id="ap-submit-invoice-btn"
              type="button"
              className="btn btn-primary"
              disabled={busyAction !== null || draftLines.length === 0 || !formSupplierId}
              onClick={() => void handleCreateInvoice()}
            >
              {busyAction === "create-invoice"
                ? "Running 3-Way Match..."
                : "Submit Supplier Invoice & Run 3-Way Match"}
            </button>
          </div>

          {showLineAdder && (
            <div className="triage-box stack-sm" style={{ gap: 8 }}>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <div className="search-box" style={{ flex: "1 1 220px" }}>
                  <Search size={14} className="search-icon" aria-hidden="true" />
                  <input
                    id="ap-manual-sku-search"
                    aria-label="Search SKU or product to add"
                    className="input"
                    placeholder="Search SKU or product name..."
                    value={skuSearch}
                    onChange={(e) => setSkuSearch(e.target.value)}
                  />
                </div>
                <select
                  id="ap-manual-product-select"
                  aria-label="Select product for invoice line"
                  className="select"
                  style={{ flex: "2 1 260px" }}
                  value={selectedCatalogProdId}
                  onChange={(e) => setSelectedCatalogProdId(e.target.value)}
                >
                  {catalogPicks.length === 0 ? (
                    <option value="">No matching products</option>
                  ) : (
                    catalogPicks.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.sku} — {p.name}
                      </option>
                    ))
                  )}
                </select>
                <button
                  type="button"
                  id="ap-add-selected-line-btn"
                  className="btn btn-sm"
                  disabled={!selectedCatalogProdId}
                  onClick={handleAddManualLine}
                >
                  <Plus size={13} aria-hidden="true" /> Add Line
                </button>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Split Register + 3-Way Match & Payment Approval Detail */}
      <div className="grid-asymmetric">
        <section className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">
                <FileText size={15} aria-hidden="true" style={{ verticalAlign: "middle", marginRight: 6 }} />
                AP Invoice Register ({invoices.length})
              </h2>
              <p className="panel-desc">
                Select an invoice to inspect 3-way match results, resolve discrepancies, or authorize vendor payment.
              </p>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <select
                id="ap-status-filter"
                aria-label="Filter supplier invoices by payment status"
                className="select"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                <option value="all">All Statuses</option>
                <option value="blocked_discrepancy">Blocked on Discrepancy</option>
                <option value="pending_review">Pending Review</option>
                <option value="approved_for_payment">Approved for Payment</option>
                <option value="paid">Paid</option>
                <option value="disputed">Disputed</option>
                <option value="rejected">Rejected</option>
              </select>
              <a
                id="export-ap-csv-link"
                className="btn btn-sm"
                href="/api/exports/ap-invoices.csv"
                download={`supermarket-os-ap-invoices-${new Date().toISOString().slice(0, 10)}.csv`}
              >
                <Download size={13} aria-hidden="true" /> Export AP CSV
              </a>
              <button
                type="button"
                className="btn btn-sm"
                disabled={loadingList}
                onClick={() => void loadInvoices(statusFilter)}
              >
                <RefreshCw size={13} aria-hidden="true" /> Refresh
              </button>
            </div>
          </div>

          {loadingList && invoices.length === 0 ? (
            <div style={{ padding: "16px 0", color: "var(--ink-muted)" }}>
              Loading AP supplier invoices...
            </div>
          ) : invoices.length === 0 ? (
            <div className="banner banner-amber">
              No supplier invoices match the selected filter. Enter one above to run 3-way matching.
            </div>
          ) : (
            <div className="table-wrap" role="region" aria-label="Accounts payable invoice register" tabIndex={0}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Invoice #</th>
                    <th>Supplier / PO</th>
                    <th className="text-right">Billed / Payable</th>
                    <th>Match</th>
                    <th>Payment Status</th>
                  </tr>
                </thead>
                <tbody>
                  {invoices.map((row) => {
                    const isSelected = row.id === selectedInvoiceId;
                    const payBadge = PAYMENT_STATUS_BADGE[row.paymentStatus] ?? {
                      label: row.paymentStatus,
                      cls: "tag-neutral",
                    };
                    const matchBadge = MATCH_STATUS_BADGE[row.matchStatus] ?? {
                      label: row.matchStatus,
                      cls: "tag-neutral",
                    };
                    return (
                      <tr
                        key={row.id}
                        style={{
                          cursor: "pointer",
                          background: isSelected ? "var(--accent-primary-soft)" : undefined,
                        }}
                        onClick={() => setSelectedInvoiceId(row.id)}
                      >
                        <td className="mono" style={{ fontWeight: 700 }}>
                          <button
                            type="button"
                            className="table-row-btn mono"
                            aria-pressed={isSelected}
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedInvoiceId(row.id);
                            }}
                          >
                            {row.invoiceNumber}
                          </button>
                          <div style={{ fontSize: 11, fontWeight: 500, color: "var(--ink-muted)" }}>
                            {row.invoiceDate}
                          </div>
                        </td>
                        <td>
                          <div style={{ fontWeight: 600 }}>{row.supplierName}</div>
                          <div className="mono" style={{ fontSize: 11.5, color: "var(--ink-muted)" }}>
                            {row.poNumber ?? "No PO"}
                          </div>
                        </td>
                        <td className="text-right mono">
                          <div>{formatMoney(row.totalBilledCents)}</div>
                          {row.creditNoteCents > 0 && (
                            <div style={{ fontSize: 11, color: "var(--accent-green)" }}>
                              Pay {formatMoney(row.approvedPayableCents)}
                            </div>
                          )}
                        </td>
                        <td>
                          <span className={`tag ${matchBadge.cls}`}>{matchBadge.label}</span>
                          {row.discrepancyCount > 0 && (
                            <div className="mono" style={{ fontSize: 11, color: "var(--accent-crimson)", marginTop: 2 }}>
                              {row.discrepancyCount} hold ({formatMoney(row.discrepancyExposureCents)})
                            </div>
                          )}
                        </td>
                        <td>
                          <span className={`tag ${payBadge.cls}`}>{payBadge.label}</span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Detail & Payment Gate */}
        <section className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">
                <ShieldAlert size={15} aria-hidden="true" style={{ verticalAlign: "middle", marginRight: 6 }} />
                {inv
                  ? `${inv.invoiceNumber} — 3-Way Match & Payment Gate`
                  : "3-Way Match & Payment Approval Detail"}
              </h2>
              <p className="panel-desc">
                {inv
                  ? `${inv.supplierName} · ${inv.poNumber ? `PO ${inv.poNumber}` : "No PO"} · Entered by ${inv.enteredBy}`
                  : "Select an invoice on the left to review 3-way match status, discrepancies, and payment release."}
              </p>
            </div>
          </div>

          {loadingDetail ? (
            <div style={{ padding: "16px 0", color: "var(--ink-muted)" }}>
              Loading 3-way match detail...
            </div>
          ) : !detail || !inv ? (
            <div style={{ padding: "12px 0", color: "var(--ink-muted)" }}>
              Select an invoice from the AP Invoice Register to inspect line-by-line 3-way match results.
            </div>
          ) : (
            <div className="stack-md" style={{ gap: 14 }}>
              {inv.paymentStatus === "blocked_discrepancy" && (
                <div className="banner banner-red" role="alert">
                  <span>
                    <AlertOctagon
                      size={14}
                      aria-hidden="true"
                      style={{ verticalAlign: "middle", marginRight: 6 }}
                    />
                    <strong>Payment Blocked — 3-Way Match Discrepancy Hold:</strong>{" "}
                    {inv.discrepancyCount} blocking discrepancy(ies) totaling{" "}
                    <strong className="mono">{formatMoney(inv.discrepancyExposureCents)}</strong>{" "}
                    exposure must be resolved before payment can be approved.
                  </span>
                </div>
              )}

              {inv.paymentStatus === "disputed" && (
                <div className="banner banner-amber" role="alert">
                  <span>
                    <strong>Disputed Hold:</strong> Discrepancy is marked disputed with vendor (
                    <strong className="mono">{formatMoney(inv.discrepancyExposureCents)}</strong>{" "}
                    exposure). Apply credit note, short-pay, or re-match after GRN receipt.
                  </span>
                </div>
              )}

              {(inv.paymentStatus === "approved_for_payment" || inv.paymentStatus === "paid") && (
                <div className="banner banner-green" role="status">
                  <span>
                    <strong>
                      {inv.paymentStatus === "paid" ? "Settled / Paid:" : "Approved for Payment:"}
                    </strong>{" "}
                    Approved payable <strong className="mono">{formatMoney(inv.approvedPayableCents)}</strong>
                    {inv.approvedBy ? ` · Approved by ${inv.approvedBy}` : ""}
                    {inv.paymentReference ? ` · Ref: ${inv.paymentReference}` : ""}
                  </span>
                </div>
              )}

              <div className="totals-box">
                <div className="total-row">
                  <span>Total Supplier Billed</span>
                  <span className="mono">{formatMoney(inv.totalBilledCents)}</span>
                </div>
                <div className="total-row">
                  <span>Credit Notes / Short-Pay Adjustments</span>
                  <span className="mono" style={{ color: "var(--accent-green)" }}>
                    -{formatMoney(inv.creditNoteCents)}
                  </span>
                </div>
                <div className="total-row">
                  <span>Open Blocking Exposure</span>
                  <span
                    className="mono"
                    style={{
                      color:
                        inv.discrepancyExposureCents > 0
                          ? "var(--accent-crimson)"
                          : "var(--ink-secondary)",
                    }}
                  >
                    {formatMoney(inv.discrepancyExposureCents)}
                  </span>
                </div>
                <div className="total-row grand">
                  <span>Approved Payable</span>
                  <span className="mono">{formatMoney(inv.approvedPayableCents)}</span>
                </div>
              </div>

              {/* 3-Way Match Line Comparison Table */}
              <div>
                <h3 style={{ fontSize: 13, margin: "0 0 8px" }}>
                  3-Way Match Comparison ({detail.lines.length} lines)
                </h3>
                <div className="table-wrap" role="region" aria-label="Three-way match line comparison" tabIndex={0}>
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Product</th>
                        <th className="text-right">PO Ordered</th>
                        <th className="text-right">GRN Received</th>
                        <th className="text-right">Supplier Invoiced</th>
                        <th className="text-right">PO vs Inv Cost</th>
                        <th>Line Verdict</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.lines.map((line) => {
                        const verdict = LINE_MATCH_BADGE[line.lineMatchStatus] ?? {
                          label: line.lineMatchStatus,
                          cls: "tag-neutral",
                        };
                        return (
                          <tr key={line.id}>
                            <td>
                              <div style={{ fontWeight: 600 }}>{line.productName}</div>
                              <div className="mono" style={{ fontSize: 11.5, color: "var(--ink-muted)" }}>
                                {line.sku}
                              </div>
                            </td>
                            <td className="text-right mono">{line.poOrderedUnits} u</td>
                            <td className="text-right mono">
                              {line.grnReceivedUnits} u
                              {line.priorInvoicedUnits > 0 && (
                                <div style={{ fontSize: 11, color: "var(--ink-muted)" }}>
                                  Prior inv: {line.priorInvoicedUnits} u
                                </div>
                              )}
                            </td>
                            <td className="text-right mono" style={{ fontWeight: 700 }}>
                              {line.invoicedQtyUnits} u
                            </td>
                            <td className="text-right mono">
                              {formatMoney(line.poUnitCostCents)} →{" "}
                              <strong>{formatMoney(line.invoicedUnitCostCents)}</strong>
                            </td>
                            <td>
                              <span className={`tag ${verdict.cls}`}>{verdict.label}</span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Discrepancies Action Cards */}
              {detail.discrepancies.length > 0 && (
                <div className="stack-sm" style={{ gap: 10 }}>
                  <h3 style={{ fontSize: 13, margin: 0 }}>
                    Discrepancies ({detail.discrepancies.length})
                  </h3>
                  {detail.discrepancies.map((disc) => {
                    const isUnresolved = disc.status === "open" || disc.status === "disputed";
                    return (
                      <div key={disc.id} className="triage-box stack-sm" style={{ gap: 8 }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                            <span className={`tag ${disc.severity === "blocking" ? "tag-red" : "tag-amber"}`}>
                              {disc.discrepancyType.replace(/_/g, " ")}
                            </span>
                            <span className={`tag ${isUnresolved ? "tag-amber" : "tag-green"}`}>
                              {disc.status.replace(/_/g, " ")}
                            </span>
                            {disc.sku && (
                              <span className="mono" style={{ fontSize: 11.5, color: "var(--ink-muted)" }}>
                                {disc.sku}
                              </span>
                            )}
                          </div>
                          <span className="mono" style={{ fontWeight: 700, fontSize: 12.5 }}>
                            Exposure: {formatMoney(disc.exposureCents)}
                            {disc.adjustmentCents > 0
                              ? ` · Adj: -${formatMoney(disc.adjustmentCents)}`
                              : ""}
                          </span>
                        </div>

                        <div style={{ fontSize: 12.5 }}>{disc.message}</div>

                        {(disc.creditNoteNumber || disc.resolutionNote || disc.resolvedBy) && (
                          <div style={{ fontSize: 11.5, color: "var(--ink-muted)" }}>
                            {disc.creditNoteNumber ? `Credit Note #${disc.creditNoteNumber} · ` : ""}
                            {disc.resolutionNote ? `${disc.resolutionNote} ` : ""}
                            {disc.resolvedBy ? `(${disc.resolvedBy})` : ""}
                          </div>
                        )}

                        {isUnresolved && canEditDiscrepancies && (
                          <div className="stack-sm" style={{ gap: 8, paddingTop: 4 }}>
                            <div className="form-grid">
                              <div className="field">
                                <label htmlFor={`ap-cn-${disc.id}`}>Credit Note #</label>
                                <input
                                  id={`ap-cn-${disc.id}`}
                                  className="input mono"
                                  placeholder="e.g. CN-2026-10"
                                  value={creditNotesByDiscId[disc.id] ?? ""}
                                  onChange={(e) =>
                                    setCreditNotesByDiscId((prev) => ({
                                      ...prev,
                                      [disc.id]: e.target.value,
                                    }))
                                  }
                                  disabled={busyAction !== null}
                                />
                              </div>
                              <div className="field">
                                <label htmlFor={`ap-adj-${disc.id}`}>Adjustment ($ USD)</label>
                                <input
                                  id={`ap-adj-${disc.id}`}
                                  className="input mono"
                                  type="number"
                                  min={0}
                                  step="0.01"
                                  value={
                                    adjUsdByDiscId[disc.id] ??
                                    (disc.exposureCents / 100).toFixed(2)
                                  }
                                  onChange={(e) =>
                                    setAdjUsdByDiscId((prev) => ({
                                      ...prev,
                                      [disc.id]: e.target.value,
                                    }))
                                  }
                                  disabled={busyAction !== null}
                                />
                              </div>
                            </div>
                            <div className="field">
                              <label htmlFor={`ap-note-${disc.id}`}>
                                Resolution / Override Note
                              </label>
                              <input
                                id={`ap-note-${disc.id}`}
                                className="input"
                                placeholder="Short-pay reason, dispute ref, or override justification (>= 8 chars)..."
                                value={notesByDiscId[disc.id] ?? ""}
                                onChange={(e) =>
                                  setNotesByDiscId((prev) => ({
                                    ...prev,
                                    [disc.id]: e.target.value,
                                  }))
                                }
                                disabled={busyAction !== null}
                              />
                            </div>
                            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                              {disc.status !== "disputed" && (
                                <button
                                  type="button"
                                  className="btn btn-amber btn-sm"
                                  disabled={busyAction !== null}
                                  onClick={() => void handleResolveDiscrepancy(disc, "disputed")}
                                >
                                  Dispute
                                </button>
                              )}
                              {canApprovePayment && (
                                <>
                                  <button
                                    type="button"
                                    className="btn btn-primary btn-sm"
                                    disabled={busyAction !== null}
                                    onClick={() =>
                                      void handleResolveDiscrepancy(disc, "credit_note_applied")
                                    }
                                  >
                                    Apply Credit Note
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-sm"
                                    disabled={busyAction !== null}
                                    onClick={() =>
                                      void handleResolveDiscrepancy(disc, "short_pay_approved")
                                    }
                                  >
                                    Short-Pay Approved
                                  </button>
                                  <ConfirmActionButton
                                    label="Authorize Override"
                                    confirmLabel="Confirm Override"
                                    className="btn btn-danger btn-sm"
                                    confirmClassName="btn btn-danger btn-sm"
                                    disabled={busyAction !== null}
                                    onConfirm={() => handleResolveDiscrepancy(disc, "overridden")}
                                  />
                                </>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Linked GRNs */}
              {detail.linkedGrns.length > 0 && (
                <div>
                  <h3 style={{ fontSize: 13, margin: "0 0 8px" }}>
                    Warehouse Dock Receipts ({detail.linkedGrns.length})
                  </h3>
                  <div className="table-wrap" role="region" aria-label="Linked goods receipts" tabIndex={0}>
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Mode</th>
                          <th>Doc / Delivery #</th>
                          <th>Received By</th>
                          <th>Date</th>
                        </tr>
                      </thead>
                      <tbody>
                        {detail.linkedGrns.map((g) => (
                          <tr key={g.id}>
                            <td>
                              <span className={`tag ${g.receiptMode === "blind_dock" ? "tag-blue" : "tag-neutral"}`}>
                                {g.receiptMode === "blind_dock" ? "Blind Dock" : "Invoiced GRN"}
                              </span>
                            </td>
                            <td className="mono">{g.deliveryNoteNumber ?? g.invoiceNumber}</td>
                            <td>{g.receivedBy}</td>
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

              {/* Finance Payment Approval Gate */}
              <div className="triage-box stack-sm" style={{ gap: 10 }}>
                <strong style={{ fontSize: 13 }}>Finance Payment Approval Gate</strong>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                  {!["paid", "rejected", "approved_for_payment"].includes(inv.paymentStatus) && (
                    <button
                      id="ap-rematch-btn"
                      type="button"
                      className="btn btn-sm"
                      disabled={busyAction !== null}
                      onClick={() => void handleRematch(inv.id)}
                    >
                      <RefreshCw size={13} aria-hidden="true" />{" "}
                      {busyAction === "rematch" ? "Re-Matching..." : "Re-Run 3-Way Match"}
                    </button>
                  )}

                  {isBlockedHold && (
                    <button
                      id="ap-approve-payment-locked-btn"
                      type="button"
                      className="btn btn-sm"
                      disabled
                      aria-disabled="true"
                    >
                      <Lock size={13} aria-hidden="true" /> Payment Blocked — Resolve Discrepancies First
                    </button>
                  )}

                  {inv.paymentStatus === "pending_review" &&
                    (canApprovePayment ? (
                      <button
                        id="ap-approve-payment-btn"
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={busyAction !== null}
                        onClick={() => void handleApprovePayment(inv.id)}
                      >
                        <CheckCircle2 size={13} aria-hidden="true" />{" "}
                        {busyAction === "approve" ? "Approving..." : "Approve for Payment"}
                      </button>
                    ) : (
                      <span className="tag tag-amber">
                        Pending Finance Approval (Owner / Accountant only)
                      </span>
                    ))}

                  {inv.paymentStatus === "approved_for_payment" &&
                    (canApprovePayment ? (
                      <>
                        <input
                          id="ap-payment-reference-input"
                          aria-label="Payment reference"
                          className="input mono"
                          style={{ minWidth: 190, padding: "5px 9px" }}
                          placeholder="Bank / ACH / Check Ref #..."
                          value={paymentReference}
                          onChange={(e) => setPaymentReference(e.target.value)}
                          disabled={busyAction !== null}
                        />
                        <button
                          id="ap-mark-paid-btn"
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={busyAction !== null}
                          onClick={() => void handleMarkPaid(inv.id)}
                        >
                          {busyAction === "mark-paid" ? "Recording..." : "Mark Paid"}
                        </button>
                      </>
                    ) : (
                      <span className="tag tag-green">
                        Approved for Payment — Awaiting Finance Settlement
                      </span>
                    ))}

                  {inv.paymentStatus !== "paid" &&
                    inv.paymentStatus !== "rejected" &&
                    canResolve && (
                      <ConfirmActionButton
                        id="ap-reject-invoice-btn"
                        label="Reject Invoice"
                        confirmLabel="Confirm Reject Invoice"
                        style={{ color: "var(--accent-crimson)" }}
                        disabled={busyAction !== null}
                        onConfirm={() => handleRejectInvoice(inv.id)}
                      />
                    )}
                </div>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
