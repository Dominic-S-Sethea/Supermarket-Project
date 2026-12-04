import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import type { UnitMode, UserRole } from "@supermarket/shared/dtos";
import { computeEffectiveUnitCostCents, formatBp, formatMoney } from "@supermarket/shared/money";
import {
  AlertTriangle,
  ArrowLeftRight,
  Award,
  BellRing,
  Check,
  ChefHat,
  ClipboardList,
  FileText,
  FileUp,
  Ghost,
  PackageCheck,
  Percent,
  Scale,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import { apiGet, apiPost } from "../api";
import type { ApDraftFromPo } from "../components/AccountsPayableTab";
import { ConfirmActionButton } from "../components/ConfirmActionButton";
import { PageHeading } from "../components/PageHeading";
import type { ReceiveAgainstPoDraft } from "../components/PurchaseOrdersTab";
import { SubTabBar, type SubTabItem } from "../components/SubTabBar";
import { readQueryParam, syncQueryParam } from "../lib/urlSync";

const AccountsPayableTab = lazy(() =>
  import("../components/AccountsPayableTab").then((m) => ({ default: m.AccountsPayableTab }))
);
const FloorTasksTab = lazy(() =>
  import("../components/FloorTasksTab").then((m) => ({ default: m.FloorTasksTab }))
);
const FreshProductionTab = lazy(() =>
  import("../components/FreshProductionTab").then((m) => ({ default: m.FreshProductionTab }))
);
const LocationsTransfersTab = lazy(() =>
  import("../components/LocationsTransfersTab").then((m) => ({ default: m.LocationsTransfersTab }))
);
const LowStockAlertsTab = lazy(() =>
  import("../components/LowStockAlertsTab").then((m) => ({ default: m.LowStockAlertsTab }))
);
const PurchaseOrdersTab = lazy(() =>
  import("../components/PurchaseOrdersTab").then((m) => ({ default: m.PurchaseOrdersTab }))
);
const ShelfIntegrityTab = lazy(() =>
  import("../components/ShelfIntegrityTab").then((m) => ({ default: m.ShelfIntegrityTab }))
);
const SupplierMatchTab = lazy(() =>
  import("../components/SupplierMatchTab").then((m) => ({ default: m.SupplierMatchTab }))
);

interface MarginAlert {
  id: string;
  productId: string;
  sku: string;
  name: string;
  brand: string;
  previousCostCents: number;
  newCostCents: number;
  currentSellPriceCents: number;
  resultingMarginBp: number;
  minMarginBp: number;
  suggestedSellPriceCents: number;
}

interface ExpiryBatch {
  batchId: string;
  productId: string;
  sku: string;
  name: string;
  brand: string;
  departmentName: string;
  aisleLocation: string;
  lotCode: string;
  bestBeforeDate: string;
  qtyRemaining: number;
  unitCostCents?: number;
  atRiskCostCents?: number;
  daysLeft: number;
  status: string;
}

interface SupplierOption {
  id: string;
  name: string;
}

interface ProductPick {
  id: string;
  sku: string;
  name: string;
  unitMode?: UnitMode;
  avgCostCents?: number;
  primarySellPriceCents: number;
}

interface BlindDockPoOption {
  id: string;
  poNumber: string;
  supplierId: string;
  supplierName: string;
  status: string;
  totalCases: number;
}

interface BlindDockPoLine {
  id: string;
  productId: string;
  sku: string;
  productName: string;
  caseQty: number;
  orderedCases: number;
  receivedCases: number;
  orderedUnits: number;
  receivedUnits: number;
  remainingUnits: number;
  remainingCases: number;
}

interface BlindDockPoDetail {
  order: BlindDockPoOption;
  lines: BlindDockPoLine[];
}

interface ParsedInvoiceResponse {
  mode: string;
  model: string;
  note: string | null;
  supplierId: string | null;
  supplierName: string;
  invoiceNumber: string;
  lines: {
    description: string;
    caseQty: number;
    paidCases: number;
    freeBonusCases: number;
    invoiceLineTotalCents: number;
    bestBeforeDate: string;
    matchedProductId: string | null;
    matchedSku: string | null;
    matchedName: string | null;
    currentAvgCostCents: number;
    effectiveUnitCostCents: number;
    costDeltaPct: number;
    matchConfidence: number;
  }[];
  triage: {
    model: string;
    summary: string;
    recommendedAction: string;
    questions: { label: string; probability: number; confidence: number; verdict: string }[];
  };
}

type OpsSubTab =
  | "receiving"
  | "production"
  | "orders"
  | "ap"
  | "low-stock"
  | "transfers"
  | "shelf"
  | "tasks"
  | "suppliers";

function getAllowedOpsSubTabs(userRole: UserRole): OpsSubTab[] {
  if (userRole === "owner" || userRole === "manager") {
    return [
      "receiving",
      "production",
      "orders",
      "ap",
      "low-stock",
      "transfers",
      "shelf",
      "tasks",
      "suppliers",
    ];
  }
  if (userRole === "accountant") {
    return ["ap", "orders", "low-stock", "transfers", "suppliers"];
  }
  return ["receiving", "production", "low-stock", "transfers", "shelf", "tasks"];
}

function resolveOpsSubTab(userRole: UserRole): OpsSubTab {
  const allowed = getAllowedOpsSubTabs(userRole);
  const fromUrl = readQueryParam("sub") as OpsSubTab | null;
  return fromUrl && allowed.includes(fromUrl) ? fromUrl : allowed[0];
}

export function OperationsView({
  suppliers,
  userRole = "owner",
  onCountsChanged,
  onCatalogChanged,
}: {
  suppliers: SupplierOption[];
  userRole?: UserRole;
  onCountsChanged?: () => void;
  onCatalogChanged?: () => void;
}) {
  const canManage = userRole === "owner" || userRole === "manager";
  const isAccountant = userRole === "accountant";
  const isStockClerk = userRole === "stock_clerk";
  const canSeeReceiving = canManage || isStockClerk;
  const canSeeExpiry = canManage || isStockClerk;
  const canSeeOrders = canManage || isAccountant;
  const canSeeAp = canManage || isAccountant;
  const canSeeLowStock = canManage || isStockClerk || isAccountant;
  const canSeeTransfers = canManage || isStockClerk || isAccountant;
  const canSeeSuppliers = canManage || isAccountant;
  const invoiceFileInputRef = useRef<HTMLInputElement>(null);

  const [subTab, setSubTab] = useState<OpsSubTab>(() => resolveOpsSubTab(userRole));
  const [apDraftFromPo, setApDraftFromPo] = useState<ApDraftFromPo | null>(null);

  const [marginAlerts, setMarginAlerts] = useState<MarginAlert[]>([]);
  const [expiryBatches, setExpiryBatches] = useState<ExpiryBatch[]>([]);
  const [horizonDays, setHorizonDays] = useState(45);
  const [loading, setLoading] = useState(canSeeExpiry);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [skuSearch, setSkuSearch] = useState("");
  const [productOptions, setProductOptions] = useState<ProductPick[]>([]);
  const [selectedProdId, setSelectedProdId] = useState("");
  const pinnedProductRef = useRef<ProductPick | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Manager/Owner GRN Bonus-Case & Blind Dock Receiving Form
  const [linkedPo, setLinkedPo] = useState<{ id: string; poNumber: string } | null>(null);
  const [supplierId, setSupplierId] = useState(suppliers[0]?.id ?? "");
  const [blindReceipt, setBlindReceipt] = useState(false);
  const [invoiceNo, setInvoiceNo] = useState(
    `INV-${new Date().getFullYear()}-${String(Math.floor(10000 + Math.random() * 89999))}`
  );
  const [caseQty, setCaseQty] = useState(24);
  const [paidCases, setPaidCases] = useState(10);
  const [freeBonusCases, setFreeBonusCases] = useState(1);
  const [looseUnits, setLooseUnits] = useState(0);
  const [invoiceTotalUsd, setInvoiceTotalUsd] = useState("288.00");
  const [bestBefore, setBestBefore] = useState(
    new Date(Date.now() + 180 * 86400_000).toISOString().slice(0, 10)
  );
  const [scanningInvoice, setScanningInvoice] = useState(false);
  const [scannedInvoice, setScannedInvoice] = useState<ParsedInvoiceResponse | null>(null);

  // Stock Clerk Blind Warehouse Dock Receipt state (ZERO wholesale cost fields!)
  const [clerkPoList, setClerkPoList] = useState<BlindDockPoOption[]>([]);
  const [selectedClerkPoId, setSelectedClerkPoId] = useState("");
  const [clerkPoDetail, setClerkPoDetail] = useState<BlindDockPoDetail | null>(null);
  const [loadingClerkPos, setLoadingClerkPos] = useState(false);
  const [selectedClerkLineId, setSelectedClerkLineId] = useState("");
  const [clerkCases, setClerkCases] = useState(0);
  const [clerkLooseUnits, setClerkLooseUnits] = useState(0);
  const [clerkDeliveryNote, setClerkDeliveryNote] = useState(
    `DN-${new Date().getFullYear()}-${String(Math.floor(10000 + Math.random() * 89999))}`
  );
  const [clerkBestBefore, setClerkBestBefore] = useState(
    new Date(Date.now() + 180 * 86400_000).toISOString().slice(0, 10)
  );

  const selectSubTab = (next: OpsSubTab) => {
    setSubTab(next);
    syncQueryParam("sub", next, { push: true });
  };

  useEffect(() => {
    setSubTab(resolveOpsSubTab(userRole));
    const onPopState = () => setSubTab(resolveOpsSubTab(userRole));
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [userRole]);

  // Keep supplier selection hydrated once metadata arrives asynchronously
  useEffect(() => {
    if (!supplierId && suppliers.length > 0) {
      setSupplierId(suppliers[0].id);
    }
  }, [suppliers, supplierId]);

  const loadMarginAlerts = useCallback(async (signal?: AbortSignal) => {
    if (!canManage) {
      setMarginAlerts([]);
      return;
    }
    try {
      const ma = await apiGet<{ alerts: MarginAlert[] }>("/api/inventory/margin-alerts", signal);
      if (!signal?.aborted) setMarginAlerts(ma.alerts);
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        setErrorMsg(err instanceof Error ? err.message : "Failed loading margin alerts");
      }
    }
  }, [canManage]);

  const loadExpiryBatches = useCallback(async (days = horizonDays, signal?: AbortSignal) => {
    if (!canSeeExpiry) {
      setExpiryBatches([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const exp = await apiGet<{ items: ExpiryBatch[] }>(
        `/api/inventory/expiry-alerts?days=${days}`,
        signal
      );
      if (!signal?.aborted) setExpiryBatches(exp.items);
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        setErrorMsg(err instanceof Error ? err.message : "Failed loading FEFO expiry batches");
      }
    } finally {
      if (!signal?.aborted) {
        setLoading(false);
      }
    }
  }, [horizonDays, canSeeExpiry]);

  const loadClerkOpenPos = useCallback(async (signal?: AbortSignal) => {
    if (!isStockClerk) return;
    setLoadingClerkPos(true);
    try {
      const res = await apiGet<{ orders: BlindDockPoOption[] }>("/api/purchasing/orders", signal);
      if (signal?.aborted) return;
      setClerkPoList(res.orders);
      if (res.orders.length > 0) {
        setSelectedClerkPoId((prev) =>
          prev && res.orders.some((o) => o.id === prev) ? prev : res.orders[0].id
        );
      } else {
        setSelectedClerkPoId("");
        setClerkPoDetail(null);
      }
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        setErrorMsg(err instanceof Error ? err.message : "Failed loading open dock purchase orders");
      }
    } finally {
      if (!signal?.aborted) setLoadingClerkPos(false);
    }
  }, [isStockClerk]);

  const loadClerkPoDetail = useCallback(async (poId: string, signal?: AbortSignal) => {
    if (!isStockClerk || !poId) {
      setClerkPoDetail(null);
      return;
    }
    try {
      const res = await apiGet<BlindDockPoDetail>(`/api/purchasing/orders/${poId}`, signal);
      if (signal?.aborted) return;
      setClerkPoDetail(res);
      const firstOpen =
        res.lines.find((l) => l.remainingUnits > 0) ?? res.lines[0] ?? null;
      if (firstOpen) {
        setSelectedClerkLineId(firstOpen.id);
        setClerkCases(Math.floor(firstOpen.remainingUnits / firstOpen.caseQty));
        setClerkLooseUnits(firstOpen.remainingUnits % firstOpen.caseQty);
      } else {
        setSelectedClerkLineId("");
        setClerkCases(0);
        setClerkLooseUnits(0);
      }
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        setErrorMsg(err instanceof Error ? err.message : "Failed loading dock PO details");
      }
    }
  }, [isStockClerk]);

  const refreshAfterMutation = async () => {
    await Promise.all([
      loadMarginAlerts(),
      loadExpiryBatches(horizonDays),
      loadClerkOpenPos(),
    ]);
    onCountsChanged?.();
  };

  useEffect(() => {
    if (!canManage) return;
    const controller = new AbortController();
    void loadMarginAlerts(controller.signal);
    return () => controller.abort();
  }, [canManage, loadMarginAlerts]);

  useEffect(() => {
    if (!canSeeExpiry) {
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    void loadExpiryBatches(horizonDays, controller.signal);
    return () => controller.abort();
  }, [canSeeExpiry, horizonDays, loadExpiryBatches]);

  useEffect(() => {
    if (!isStockClerk) return;
    const controller = new AbortController();
    void loadClerkOpenPos(controller.signal);
    return () => controller.abort();
  }, [isStockClerk, loadClerkOpenPos]);

  useEffect(() => {
    if (!isStockClerk || !selectedClerkPoId) {
      setClerkPoDetail(null);
      return;
    }
    const controller = new AbortController();
    void loadClerkPoDetail(selectedClerkPoId, controller.signal);
    return () => controller.abort();
  }, [isStockClerk, selectedClerkPoId, loadClerkPoDetail]);

  // Searchable 3,120-SKU picker for GRN receiving (manager/owner only; NEVER accountant)
  useEffect(() => {
    if (!canManage) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const qs = new URLSearchParams({ page: "1", pageSize: "20" });
          if (skuSearch.trim()) qs.set("search", skuSearch.trim());
          const res = await apiGet<{ items: ProductPick[] }>(
            `/api/products?${qs.toString()}`,
            controller.signal
          );
          if (controller.signal.aborted) return;
          const pinned = pinnedProductRef.current;
          const merged =
            pinned && !res.items.some((i) => i.id === pinned.id)
              ? [pinned, ...res.items]
              : res.items;
          setProductOptions(merged);
          if (merged.length > 0) {
            setSelectedProdId((prev) =>
              merged.some((i) => i.id === prev) ? prev : merged[0].id
            );
          }
        } catch (err) {
          if ((err as Error).name !== "AbortError") {
            setErrorMsg(err instanceof Error ? err.message : "Failed searching SKUs");
          }
        }
      })();
    }, 150);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [skuSearch, canManage]);

  const selectedProd = productOptions.find((p) => p.id === selectedProdId) ?? null;
  const selectedUnitMode: UnitMode = selectedProd?.unitMode ?? "each";
  const selectedCostUnitLabel =
    selectedUnitMode === "weight_g" ? "kg" : selectedUnitMode === "volume_ml" ? "L" : "unit";
  const paidUnits = paidCases * caseQty + looseUnits;
  const freeUnits = freeBonusCases * caseQty;
  const parsedInvoice = Number(invoiceTotalUsd);
  const invoiceCents =
    !blindReceipt && Number.isFinite(parsedInvoice) && parsedInvoice >= 0
      ? Math.round(parsedInvoice * 100)
      : 0;
  const effectiveUnitCost = computeEffectiveUnitCostCents(
    invoiceCents,
    paidUnits,
    freeUnits,
    selectedUnitMode
  );
  const paidOnlyCost = computeEffectiveUnitCostCents(invoiceCents, paidUnits, 0, selectedUnitMode);

  const selectedClerkLine =
    clerkPoDetail?.lines.find((l) => l.id === selectedClerkLineId) ??
    clerkPoDetail?.lines[0] ??
    null;
  const clerkReceivingUnits = selectedClerkLine
    ? clerkCases * selectedClerkLine.caseQty + clerkLooseUnits
    : 0;

  const handleApplySuggestedPrice = async (alertId: string, sku: string) => {
    if (busyAction || !canManage) return;
    setErrorMsg(null);
    setBusyAction(`price-${alertId}`);
    try {
      const res = await apiPost<{ newSellPriceCents: number; updatedPackTiers?: number }>(
        `/api/inventory/margin-alerts/${alertId}/apply-price`,
        {}
      );
      setFeedback(
        `Updated ${sku} shelf price to ${formatMoney(res.newSellPriceCents)} (scaled ${res.updatedPackTiers ?? 1} barcode tiers) and resolved alert.`
      );
      onCatalogChanged?.();
      await refreshAfterMutation();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed updating price");
    } finally {
      setBusyAction(null);
    }
  };

  const handleBatchAction = async (
    batchId: string,
    action: "clearance" | "write_off",
    sku: string
  ) => {
    if (busyAction || !canManage) return;
    setErrorMsg(null);
    setBusyAction(`batch-${batchId}-${action}`);
    try {
      await apiPost(`/api/inventory/batches/${batchId}/action`, {
        action,
        discountPct: 30,
      });
      setFeedback(
        action === "clearance"
          ? `Marked batch for ${sku} as 30% Clearance Markdown.`
          : `Wrote off expired ${sku} batch to immutable spoilage ledger.`
      );
      onCatalogChanged?.();
      await refreshAfterMutation();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed updating batch");
    } finally {
      setBusyAction(null);
    }
  };

  const handlePostGrn = async () => {
    if (busyAction || !canManage) return;
    setErrorMsg(null);
    if (!supplierId || !selectedProdId) {
      setErrorMsg("Select both a supplier and a product before posting a GRN.");
      return;
    }
    if (!blindReceipt && !invoiceNo.trim()) {
      setErrorMsg("Enter a supplier invoice number before posting a GRN.");
      return;
    }
    if (!blindReceipt && (!Number.isFinite(parsedInvoice) || parsedInvoice < 0)) {
      setErrorMsg("Invoice total must be a valid non-negative USD amount.");
      return;
    }
    if (paidUnits + freeUnits <= 0) {
      setErrorMsg("Paid cases, loose units, or free bonus cases must total greater than 0.");
      return;
    }
    setBusyAction("grn");
    try {
      const res = await apiPost<{
        grnId: string;
        receiptMode?: string;
        invoiceNumber?: string;
        marginAlertsTriggered?: number;
        variancesCreated?: number;
        variancesDetected?: number;
        apInvoicesReconciled?: { clearedCount?: number };
      }>("/api/purchasing/grn", {
        poId: linkedPo?.id,
        supplierId,
        blindReceipt,
        deliveryNoteNumber: blindReceipt ? invoiceNo.trim() || undefined : undefined,
        invoiceNumber: blindReceipt ? undefined : invoiceNo.trim(),
        lines: [
          {
            productId: selectedProdId,
            caseQty,
            paidCases,
            freeBonusCases,
            looseUnits,
            invoiceLineTotalCents: blindReceipt ? 0 : invoiceCents,
            bestBeforeDate: bestBefore || undefined,
          },
        ],
      });
      const linkedLabel = linkedPo ? ` against ${linkedPo.poNumber}` : "";
      setLinkedPo(null);
      pinnedProductRef.current = null;
      setLooseUnits(0);
      setInvoiceNo(
        `INV-${new Date().getFullYear()}-${String(Math.floor(10000 + Math.random() * 89999))}`
      );
      const varianceCount = res.variancesCreated ?? res.variancesDetected ?? 0;
      const clearedCount = res.apInvoicesReconciled?.clearedCount ?? 0;
      setFeedback(
        blindReceipt
          ? `Posted Blind Dock Receipt${linkedLabel} (${res.invoiceNumber ?? "DOCK"}, +${paidUnits + freeUnits} base units added to ledger).${clearedCount ? ` Auto-cleared ${clearedCount} blocked AP invoice(s).` : ""}`
          : `Posted GRN${linkedLabel} (+${paidUnits + freeUnits} base units added to ledger, effective cost ${formatMoney(effectiveUnitCost)}/${selectedCostUnitLabel}). Margin alerts: ${res.marginAlertsTriggered ?? 0}${varianceCount ? `, 3-way variances detected: ${varianceCount}` : ""}${clearedCount ? `, auto-cleared AP holds: ${clearedCount}` : ""}.`
      );
      await refreshAfterMutation();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed posting GRN");
    } finally {
      setBusyAction(null);
    }
  };

  const handlePostBlindClerkGrn = async () => {
    if (busyAction || !isStockClerk) return;
    setErrorMsg(null);
    if (!clerkPoDetail || !selectedClerkLine) {
      setErrorMsg("Select an open Purchase Order and line item before posting a dock receipt.");
      return;
    }
    if (clerkReceivingUnits <= 0) {
      setErrorMsg("Enter at least 1 received case or loose unit.");
      return;
    }
    setBusyAction("blind-grn");
    try {
      const res = await apiPost<{
        grnId: string;
        receiptMode: string;
        invoiceNumber: string;
        apInvoicesReconciled?: { clearedCount?: number };
      }>("/api/purchasing/grn", {
        poId: clerkPoDetail.order.id,
        supplierId: clerkPoDetail.order.supplierId,
        blindReceipt: true,
        deliveryNoteNumber: clerkDeliveryNote.trim() || undefined,
        lines: [
          {
            productId: selectedClerkLine.productId,
            caseQty: selectedClerkLine.caseQty,
            paidCases: clerkCases,
            freeBonusCases: 0,
            looseUnits: clerkLooseUnits,
            bestBeforeDate: clerkBestBefore || undefined,
          },
        ],
      });
      setClerkDeliveryNote(
        `DN-${new Date().getFullYear()}-${String(Math.floor(10000 + Math.random() * 89999))}`
      );
      const clearedCount = res.apInvoicesReconciled?.clearedCount ?? 0;
      setFeedback(
        `Posted Blind Dock Receipt ${res.invoiceNumber} against ${clerkPoDetail.order.poNumber} (+${clerkReceivingUnits} physical units recorded).${clearedCount ? ` Auto-cleared ${clearedCount} blocked AP invoice(s).` : ""}`
      );
      await refreshAfterMutation();
      if (selectedClerkPoId) {
        await loadClerkPoDetail(selectedClerkPoId);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed posting blind dock receipt");
    } finally {
      setBusyAction(null);
    }
  };

  const handleReceiveAgainstPo = (draft: ReceiveAgainstPoDraft) => {
    const pinnedPick: ProductPick = {
      id: draft.productId,
      sku: draft.sku,
      name: draft.productName,
      primarySellPriceCents: 0,
    };
    pinnedProductRef.current = pinnedPick;
    setProductOptions((prev) =>
      prev.some((p) => p.id === draft.productId) ? prev : [pinnedPick, ...prev]
    );
    setLinkedPo({ id: draft.poId, poNumber: draft.poNumber });
    setSupplierId(draft.supplierId);
    setSelectedProdId(draft.productId);
    setSkuSearch(draft.sku);
    setCaseQty(draft.caseQty);
    setPaidCases(draft.paidCases);
    setLooseUnits(draft.looseUnits ?? 0);
    setFreeBonusCases(0);
    setInvoiceTotalUsd((draft.invoiceLineTotalCents / 100).toFixed(2));
    setErrorMsg(null);
    setFeedback(
      `Loaded ${draft.poNumber} (${draft.sku} — ${draft.productName}, ${draft.paidCases} cs${draft.looseUnits ? ` + ${draft.looseUnits} loose` : ""}) into the GRN Receiving form for 3-way PO matching.`
    );
    selectSubTab("receiving");
  };

  const handleInvoiceFileUpload = async (file: File) => {
    setErrorMsg(null);
    setScanningInvoice(true);
    try {
      const lowerName = file.name.toLowerCase();
      const isText =
        file.type.startsWith("text/") ||
        lowerName.endsWith(".txt") ||
        lowerName.endsWith(".csv");
      if (isText) {
        const textContent = await file.text();
        const res = await apiPost<ParsedInvoiceResponse>("/api/ai/grn/parse-invoice", {
          fileName: file.name,
          mimeType: lowerName.endsWith(".csv") ? "text/csv" : file.type || "text/plain",
          textContent,
        });
        setScannedInvoice(res);
      } else {
        const buf = await file.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let binary = "";
        for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
        const base64Data = btoa(binary);
        const res = await apiPost<ParsedInvoiceResponse>("/api/ai/grn/parse-invoice", {
          fileName: file.name,
          mimeType: file.type || "image/png",
          base64Data,
        });
        setScannedInvoice(res);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed scanning supplier invoice");
    } finally {
      setScanningInvoice(false);
    }
  };

  const handleSampleInvoiceScan = async () => {
    setErrorMsg(null);
    setScanningInvoice(true);
    try {
      const sampleProd = productOptions[0];
      const sampleText = [
        `Supplier: ${suppliers[0]?.name ?? "Summit Brewing & Beer Supply"}`,
        `Invoice: INV-2026-99142`,
        `Date: ${new Date().toISOString().slice(0, 10)}`,
        `${sampleProd?.sku ?? "BEER-0001"} ${sampleProd?.name ?? "Heineken Original"} | 24 | 10 | 1 | 315.00 | ${new Date(Date.now() + 150 * 86400_000).toISOString().slice(0, 10)}`,
      ].join("\n");
      const res = await apiPost<ParsedInvoiceResponse>("/api/ai/grn/parse-invoice", {
        fileName: "sample-distributor-invoice.txt",
        mimeType: "text/plain",
        textContent: sampleText,
      });
      setScannedInvoice(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed scanning sample invoice");
    } finally {
      setScanningInvoice(false);
    }
  };

  const applyScannedLineToGrn = (line: ParsedInvoiceResponse["lines"][number]) => {
    if (!scannedInvoice) return;
    if (scannedInvoice.supplierId) setSupplierId(scannedInvoice.supplierId);
    setBlindReceipt(false);
    setInvoiceNo(scannedInvoice.invoiceNumber);
    if (line.matchedProductId) {
      setSelectedProdId(line.matchedProductId);
      setSkuSearch(line.matchedSku ?? "");
    }
    setCaseQty(line.caseQty);
    setPaidCases(line.paidCases);
    setFreeBonusCases(line.freeBonusCases);
    setLooseUnits(0);
    setInvoiceTotalUsd((line.invoiceLineTotalCents / 100).toFixed(2));
    setBestBefore(line.bestBeforeDate);
    setFeedback(
      `Loaded ${line.matchedSku ?? line.description} from AI Invoice Scanner into the GRN form.`
    );
  };

  const totalAtRiskCents = expiryBatches.reduce((s, b) => s + (b.atRiskCostCents ?? 0), 0);

  const subTabs: SubTabItem<OpsSubTab>[] = isAccountant
    ? [
        {
          id: "ap",
          elementId: "ops-subtab-ap",
          panelId: "ops-panel-ap",
          label: (
            <>
              <Scale size={14} aria-hidden="true" /> AP &amp; 3-Way Match
            </>
          ),
        },
        {
          id: "orders",
          elementId: "ops-subtab-orders",
          panelId: "ops-panel-orders",
          label: (
            <>
              <FileText size={14} aria-hidden="true" /> Purchase Orders
            </>
          ),
        },
        {
          id: "low-stock",
          elementId: "ops-subtab-low-stock",
          panelId: "ops-panel-low-stock",
          label: (
            <>
              <BellRing size={14} aria-hidden="true" /> Low-Stock Alerts
            </>
          ),
        },
        {
          id: "transfers",
          elementId: "ops-subtab-transfers",
          panelId: "ops-panel-transfers",
          label: (
            <>
              <ArrowLeftRight size={14} aria-hidden="true" /> Locations &amp; Transfers
            </>
          ),
        },
        {
          id: "suppliers",
          elementId: "ops-subtab-suppliers",
          panelId: "ops-panel-suppliers",
          label: (
            <>
              <Award size={14} aria-hidden="true" /> Supplier OTIF &amp; 3-Way Match
            </>
          ),
        },
      ]
    : [
        ...(canSeeReceiving
          ? [
              {
                id: "receiving" as const,
                elementId: "ops-subtab-receiving",
                panelId: "ops-panel-receiving",
                label: (
                  <>
                    <PackageCheck size={14} aria-hidden="true" /> Receiving &amp; FEFO
                  </>
                ),
              },
              {
                id: "production" as const,
                elementId: "ops-subtab-production",
                panelId: "ops-panel-production",
                label: (
                  <>
                    <ChefHat size={14} aria-hidden="true" /> Bakery &amp; Deli BOM
                  </>
                ),
              },
            ]
          : []),
        ...(canSeeOrders
          ? [
              {
                id: "orders" as const,
                elementId: "ops-subtab-orders",
                panelId: "ops-panel-orders",
                label: (
                  <>
                    <FileText size={14} aria-hidden="true" /> Purchase Orders
                  </>
                ),
              },
            ]
          : []),
        ...(canSeeAp
          ? [
              {
                id: "ap" as const,
                elementId: "ops-subtab-ap",
                panelId: "ops-panel-ap",
                label: (
                  <>
                    <Scale size={14} aria-hidden="true" /> AP &amp; 3-Way Match
                  </>
                ),
              },
            ]
          : []),
        ...(canSeeLowStock
          ? [
              {
                id: "low-stock" as const,
                elementId: "ops-subtab-low-stock",
                panelId: "ops-panel-low-stock",
                label: (
                  <>
                    <BellRing size={14} aria-hidden="true" /> Low-Stock Alerts
                  </>
                ),
              },
            ]
          : []),
        ...(canSeeTransfers
          ? [
              {
                id: "transfers" as const,
                elementId: "ops-subtab-transfers",
                panelId: "ops-panel-transfers",
                label: (
                  <>
                    <ArrowLeftRight size={14} aria-hidden="true" /> Locations &amp; Transfers
                  </>
                ),
              },
            ]
          : []),
        ...(canSeeReceiving
          ? [
              {
                id: "shelf" as const,
                elementId: "ops-subtab-shelf",
                panelId: "ops-panel-shelf",
                label: (
                  <>
                    <Ghost size={14} aria-hidden="true" /> Shelf Integrity &amp; 07:30 Tags
                  </>
                ),
              },
              {
                id: "tasks" as const,
                elementId: "ops-subtab-tasks",
                panelId: "ops-panel-tasks",
                label: (
                  <>
                    <ClipboardList size={14} aria-hidden="true" /> Daily Floor Tasks
                  </>
                ),
              },
            ]
          : []),
        ...(canSeeSuppliers
          ? [
              {
                id: "suppliers" as const,
                elementId: "ops-subtab-suppliers",
                panelId: "ops-panel-suppliers",
                label: (
                  <>
                    <Award size={14} aria-hidden="true" /> Supplier OTIF &amp; 3-Way Match
                  </>
                ),
              },
            ]
          : []),
      ];

  return (
    <div>
      <header className="page-header">
        <PageHeading
          lead={isAccountant ? "Accounts Payable," : "Receiving (GRN),"}
          accent={isAccountant ? "3-Way Match & Finance" : "FEFO & Operations"}
          subtitle={
            canManage
              ? "Protect your 1–3% supermarket net profit across receiving, purchase orders, AP 3-way invoice matching, vendor OTIF scorecards, and FEFO expiry control."
              : isAccountant
                ? "Verify supplier invoices against Purchase Orders and Warehouse GRN dock receipts, resolve price/qty holds, and release approved payments."
                : "Log Blind Warehouse Dock Receipts (cases & loose units only), monitor FEFO Best-Before batches, and complete daily floor checks."
          }
        />
        <SubTabBar
          ariaLabel="Operations sections"
          activeId={subTab}
          onSelect={selectSubTab}
          tabs={subTabs}
        />
      </header>

      {!canManage && (
        <div className="banner banner-amber" role="status" style={{ marginBottom: 14 }}>
          <span>
            {isAccountant ? (
              <>
                Signed in as <strong className="mono">{userRole}</strong>: AP &amp; 3-Way Match invoice review, discrepancy resolution, payment approvals, and read-only Purchase Order &amp; Supplier OTIF inspection are enabled.
              </>
            ) : (
              <>
                Signed in as <strong className="mono">{userRole}</strong>: Blind Warehouse Dock Receiving (physical case &amp; loose-unit counts only), FEFO expiry monitoring, bakery &amp; deli production batch logging, phantom stock blind counts, 07:30 shelf tag batch printing, and daily floor checklist completion are enabled.
              </>
            )}
          </span>
        </div>
      )}

      {errorMsg && (
        <div className="banner banner-red" role="alert" style={{ marginBottom: 14 }}>
          <span>{errorMsg}</span>
          <button type="button" className="btn btn-sm" onClick={() => setErrorMsg(null)}>
            Dismiss
          </button>
        </div>
      )}

      {feedback && (
        <div className="banner banner-green" role="status" style={{ marginBottom: 16 }}>
          <span>{feedback}</span>
          <button type="button" className="btn btn-sm" onClick={() => setFeedback(null)}>
            Dismiss
          </button>
        </div>
      )}

      <div
        role="tabpanel"
        id={`ops-panel-${subTab}`}
        aria-labelledby={`ops-subtab-${subTab}`}
      >
        {subTab === "ap" && canSeeAp ? (
          <Suspense fallback={<div className="panel">Loading AP &amp; 3-Way Match...</div>}>
            <AccountsPayableTab
              suppliers={suppliers}
              userRole={userRole}
              draftFromPo={apDraftFromPo}
              onDraftConsumed={() => setApDraftFromPo(null)}
              onFeedback={(msg) => {
                setErrorMsg(null);
                setFeedback(msg);
              }}
              onError={(msg) => setErrorMsg(msg)}
            />
          </Suspense>
        ) : subTab === "low-stock" && canSeeLowStock ? (
          <Suspense fallback={<div className="panel">Loading Low-Stock Alerts...</div>}>
            <LowStockAlertsTab
              userRole={userRole}
              onFeedback={(msg) => {
                setErrorMsg(null);
                setFeedback(msg);
              }}
              onError={(msg) => setErrorMsg(msg)}
              onCountsChanged={onCountsChanged}
              onOpenPurchaseOrders={canManage ? () => selectSubTab("orders") : undefined}
            />
          </Suspense>
        ) : subTab === "transfers" && canSeeTransfers ? (
          <Suspense fallback={<div className="panel">Loading Locations &amp; Transfers...</div>}>
            <LocationsTransfersTab
              userRole={userRole}
              onFeedback={(msg) => {
                setErrorMsg(null);
                setFeedback(msg);
                if (canSeeReceiving) {
                  onCountsChanged?.();
                }
              }}
              onError={(msg) => setErrorMsg(msg)}
            />
          </Suspense>
        ) : subTab === "production" && canSeeReceiving ? (
          <Suspense fallback={<div className="panel">Loading Bakery &amp; Deli BOM Production...</div>}>
            <FreshProductionTab
              onFeedback={(msg) => {
                setErrorMsg(null);
                setFeedback(msg);
                onCountsChanged?.();
              }}
              onError={(msg) => setErrorMsg(msg)}
            />
          </Suspense>
        ) : subTab === "orders" && canSeeOrders ? (
          <Suspense fallback={<div className="panel">Loading Purchase Orders...</div>}>
            <PurchaseOrdersTab
              canManage={canManage}
              canEnterApInvoice={canSeeAp}
              onReceiveAgainstPo={handleReceiveAgainstPo}
              onEnterApInvoice={(draft) => {
                setApDraftFromPo(draft);
                selectSubTab("ap");
              }}
              onFeedback={(msg) => {
                setErrorMsg(null);
                setFeedback(msg);
              }}
              onError={(msg) => setErrorMsg(msg)}
            />
          </Suspense>
        ) : subTab === "suppliers" && canSeeSuppliers ? (
          <Suspense fallback={<div className="panel">Loading Supplier Scorecards...</div>}>
            <SupplierMatchTab
              canManage={canManage}
              onFeedback={(msg) => {
                setErrorMsg(null);
                setFeedback(msg);
              }}
              onError={(msg) => setErrorMsg(msg)}
            />
          </Suspense>
        ) : subTab === "shelf" && canSeeReceiving ? (
          <Suspense fallback={<div className="panel">Loading Shelf Integrity...</div>}>
            <ShelfIntegrityTab
              canManage={canManage}
              onCatalogChanged={onCatalogChanged}
              onFeedback={(msg) => {
                setErrorMsg(null);
                setFeedback(msg);
                onCountsChanged?.();
              }}
              onError={(msg) => setErrorMsg(msg)}
            />
          </Suspense>
        ) : subTab === "tasks" && canSeeReceiving ? (
          <Suspense fallback={<div className="panel">Loading Floor Tasks...</div>}>
            <FloorTasksTab
              onFeedback={(msg) => {
                setErrorMsg(null);
                setFeedback(msg);
              }}
              onError={(msg) => setErrorMsg(msg)}
            />
          </Suspense>
        ) : canSeeReceiving ? (
          <>
            {isStockClerk && (
              <section className="panel" style={{ marginBottom: 20 }}>
                <div className="panel-header">
                  <div>
                    <h2 className="panel-title">
                      <PackageCheck size={15} aria-hidden="true" style={{ verticalAlign: "middle", marginRight: 6 }} />
                      Blind Warehouse Dock Receipt
                    </h2>
                    <p className="panel-desc">
                      Count incoming cartons and loose units against an approved Purchase Order. Supplier pricing and invoices are handled separately by Finance.
                    </p>
                  </div>
                </div>

                {loadingClerkPos && clerkPoList.length === 0 ? (
                  <div style={{ color: "var(--ink-muted)", padding: "8px 0" }}>
                    Loading open approved Purchase Orders...
                  </div>
                ) : clerkPoList.length === 0 ? (
                  <div className="banner banner-amber">
                    No open approved Purchase Orders are awaiting dock delivery right now.
                  </div>
                ) : (
                  <div className="stack-md" style={{ gap: 12 }}>
                    <div className="form-grid">
                      <div className="field">
                        <label htmlFor="blind-grn-po-select">Open Approved PO</label>
                        <select
                          id="blind-grn-po-select"
                          className="select"
                          value={selectedClerkPoId}
                          onChange={(e) => setSelectedClerkPoId(e.target.value)}
                          disabled={busyAction !== null}
                        >
                          {clerkPoList.map((po) => (
                            <option key={po.id} value={po.id}>
                              {po.poNumber} — {po.supplierName} ({po.totalCases} cs · {po.status})
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="field">
                        <label htmlFor="blind-grn-delivery-note-input">Delivery Note #</label>
                        <input
                          id="blind-grn-delivery-note-input"
                          className="input mono"
                          value={clerkDeliveryNote}
                          onChange={(e) => setClerkDeliveryNote(e.target.value)}
                          disabled={busyAction !== null}
                          placeholder="e.g. DN-2026-10042"
                        />
                      </div>
                    </div>

                    {clerkPoDetail && clerkPoDetail.lines.length > 0 && (
                      <>
                        <div className="field">
                          <label htmlFor="blind-grn-line-select">PO Line Item</label>
                          <select
                            id="blind-grn-line-select"
                            className="select"
                            value={selectedClerkLine?.id ?? ""}
                            onChange={(e) => {
                              const nextLine = clerkPoDetail.lines.find(
                                (l) => l.id === e.target.value
                              );
                              setSelectedClerkLineId(e.target.value);
                              if (nextLine) {
                                setClerkCases(
                                  Math.floor(nextLine.remainingUnits / nextLine.caseQty)
                                );
                                setClerkLooseUnits(nextLine.remainingUnits % nextLine.caseQty);
                              }
                            }}
                            disabled={busyAction !== null}
                          >
                            {clerkPoDetail.lines.map((line) => (
                              <option key={line.id} value={line.id}>
                                {line.sku} — {line.productName} (Ordered {line.orderedUnits} u · Received {line.receivedUnits} u · Remaining {line.remainingUnits} u)
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="form-grid">
                          <div className="field">
                            <label htmlFor="blind-grn-cases-input">
                              Full Cases Received (×{selectedClerkLine?.caseQty ?? 1} u/cs)
                            </label>
                            <input
                              id="blind-grn-cases-input"
                              type="number"
                              min={0}
                              className="input mono"
                              value={clerkCases}
                              onChange={(e) =>
                                setClerkCases(Math.max(0, Math.trunc(Number(e.target.value) || 0)))
                              }
                              disabled={busyAction !== null}
                            />
                          </div>
                          <div className="field">
                            <label htmlFor="blind-grn-loose-units-input">Loose Units Received</label>
                            <input
                              id="blind-grn-loose-units-input"
                              type="number"
                              min={0}
                              className="input mono"
                              value={clerkLooseUnits}
                              onChange={(e) =>
                                setClerkLooseUnits(
                                  Math.max(0, Math.trunc(Number(e.target.value) || 0))
                                )
                              }
                              disabled={busyAction !== null}
                            />
                          </div>
                          <div className="field">
                            <label htmlFor="blind-grn-best-before-input">
                              Carton Best-Before Date (FEFO Batch)
                            </label>
                            <input
                              id="blind-grn-best-before-input"
                              type="date"
                              className="input mono"
                              value={clerkBestBefore}
                              onChange={(e) => setClerkBestBefore(e.target.value)}
                              disabled={busyAction !== null}
                            />
                          </div>
                        </div>

                        {selectedClerkLine && (
                          <div className="totals-box">
                            <div className="total-row">
                              <span>PO Ordered Quantity</span>
                              <span className="mono">
                                {selectedClerkLine.orderedUnits} units ({selectedClerkLine.orderedCases} cs × {selectedClerkLine.caseQty})
                              </span>
                            </div>
                            <div className="total-row">
                              <span>Previously Logged at Dock</span>
                              <span className="mono">{selectedClerkLine.receivedUnits} units</span>
                            </div>
                            <div className="total-row" style={{ color: "var(--accent-primary-ink)", fontWeight: 700 }}>
                              <span>Physical Units Being Logged</span>
                              <span className="mono">
                                +{clerkReceivingUnits} units ({clerkCases} cs + {clerkLooseUnits} loose)
                              </span>
                            </div>
                          </div>
                        )}

                        <button
                          id="post-blind-grn-btn"
                          type="button"
                          className="btn btn-primary"
                          disabled={busyAction !== null || clerkReceivingUnits <= 0}
                          onClick={() => void handlePostBlindClerkGrn()}
                        >
                          {busyAction === "blind-grn"
                            ? "Posting Blind Dock Receipt..."
                            : "Post Blind Dock Receipt"}
                        </button>
                      </>
                    )}
                  </div>
                )}
              </section>
            )}

            {canManage && (
              <>
                {/* Multimodal AI Invoice -> GRN Scanner */}
                <section className="panel" style={{ marginBottom: 20 }}>
                  <div className="panel-header">
                    <div>
                      <h2 className="panel-title">
                        <Sparkles size={15} style={{ verticalAlign: "middle", marginRight: 6, color: "var(--accent-primary-ink)" }} />
                        Multimodal AI Supplier Invoice → GRN Scanner
                      </h2>
                      <p className="panel-desc">
                        Upload a distributor invoice image, PDF, CSV, or delivery note to extract paid + free bonus cases, match SKUs, and run calibrated cost-creep triage.
                      </p>
                    </div>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      <button
                        type="button"
                        id="upload-invoice-btn"
                        className="btn btn-sm"
                        disabled={scanningInvoice}
                        onClick={() => invoiceFileInputRef.current?.click()}
                      >
                        <FileUp size={13} aria-hidden="true" /> {scanningInvoice ? "Scanning..." : "Upload Invoice (PNG/PDF/CSV/TXT)"}
                      </button>
                      <input
                        ref={invoiceFileInputRef}
                        type="file"
                        accept=".png,.jpg,.jpeg,.webp,.pdf,.txt,.csv"
                        hidden
                        aria-hidden="true"
                        tabIndex={-1}
                        disabled={scanningInvoice}
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          e.target.value = "";
                          if (file) void handleInvoiceFileUpload(file);
                        }}
                      />
                      <button
                        type="button"
                        id="scan-sample-invoice-btn"
                        className="btn btn-primary btn-sm"
                        disabled={scanningInvoice}
                        onClick={() => void handleSampleInvoiceScan()}
                      >
                        <Sparkles size={13} /> Try Sample Invoice
                      </button>
                    </div>
                  </div>

                  {scannedInvoice && (
                    <div className="stack-md" style={{ gap: 12 }}>
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                        <span className="tag tag-green mono">{scannedInvoice.model}</span>
                        <span className="tag tag-neutral">
                          {scannedInvoice.supplierName} · {scannedInvoice.invoiceNumber}
                        </span>
                        {scannedInvoice.note && (
                          <span className="tag tag-amber">{scannedInvoice.note}</span>
                        )}
                      </div>

                      <div className="table-wrap" role="region" aria-label="Scanned supplier invoice lines" tabIndex={0}>
                        <table className="data-table">
                          <thead>
                            <tr>
                              <th>Extracted Item → Catalog Match</th>
                              <th className="text-right">Paid + Bonus</th>
                              <th className="text-right">Line Total</th>
                              <th className="text-right">Eff. Unit Cost</th>
                              <th className="text-right">Cost Delta</th>
                              <th>
                                <span className="sr-only">Actions</span>
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            {scannedInvoice.lines.map((l, idx) => (
                              <tr key={`${l.description}-${idx}`}>
                                <td>
                                  <div style={{ fontWeight: 600 }}>
                                    {l.matchedSku ? `${l.matchedSku} — ${l.matchedName}` : l.description}
                                  </div>
                                  <div style={{ fontSize: 11.5, color: "var(--ink-muted)" }}>
                                    Confidence {Math.round(l.matchConfidence * 100)}% · BBD {l.bestBeforeDate}
                                  </div>
                                </td>
                                <td className="text-right mono">
                                  {l.paidCases} + {l.freeBonusCases} free (×{l.caseQty})
                                </td>
                                <td className="text-right mono">{formatMoney(l.invoiceLineTotalCents)}</td>
                                <td className="text-right mono">{formatMoney(l.effectiveUnitCostCents)}</td>
                                <td className="text-right">
                                  <span className={`tag mono ${l.costDeltaPct > 8 ? "tag-red" : "tag-green"}`}>
                                    {l.costDeltaPct > 0 ? `+${l.costDeltaPct}%` : `${l.costDeltaPct}%`}
                                  </span>
                                </td>
                                <td className="text-right">
                                  <button
                                    type="button"
                                    className="btn btn-primary btn-sm"
                                    onClick={() => applyScannedLineToGrn(l)}
                                  >
                                    Load into GRN Form
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      <div className="triage-box">
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                          <strong style={{ fontSize: 12.5 }}>
                            Calibrated Invoice Discrepancy Triage ({scannedInvoice.triage.model})
                          </strong>
                          <span className="mono" style={{ fontSize: 11.5, color: "var(--ink-secondary)" }}>
                            {scannedInvoice.triage.summary}
                          </span>
                        </div>
                        <div style={{ fontSize: 12.5, color: "var(--ink-primary)", marginTop: 4 }}>
                          {scannedInvoice.triage.recommendedAction}
                        </div>
                      </div>
                    </div>
                  )}
                </section>

                <div className="grid-asymmetric">
                  {/* Margin Erosion Alerts */}
                  <section className="panel">
                    <div className="panel-header">
                      <div>
                        <h2 className="panel-title">
                          <AlertTriangle size={15} style={{ verticalAlign: "middle", marginRight: 6, color: "var(--accent-crimson)" }} />
                          Active Vendor Margin-Erosion Alerts ({marginAlerts.length})
                        </h2>
                        <p className="panel-desc">
                          Triggered automatically on Goods Receipt when a distributor cost increase compresses tax-exclusive net margin below category floor.
                        </p>
                      </div>
                    </div>

                    {loading && marginAlerts.length === 0 ? (
                      <div style={{ color: "var(--ink-muted)", padding: "12px 0" }}>
                        Loading margin alerts...
                      </div>
                    ) : marginAlerts.length === 0 ? (
                      <div className="banner banner-green">
                        All product retail prices currently meet target margin floors!
                      </div>
                    ) : (
                      <div className="table-wrap" role="region" aria-label="Vendor margin erosion alerts" tabIndex={0}>
                        <table className="data-table">
                          <thead>
                            <tr>
                              <th>SKU / Product</th>
                              <th className="text-right">Old → New Cost</th>
                              <th className="text-right">Current Price</th>
                              <th className="text-right">Compressed Margin</th>
                              <th className="text-right">Suggested Price</th>
                              <th>
                                <span className="sr-only">Actions</span>
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            {marginAlerts.map((a) => (
                              <tr key={a.id}>
                                <td>
                                  <div style={{ fontWeight: 600 }}>{a.name}</div>
                                  <div className="mono" style={{ fontSize: 11.5, color: "var(--ink-muted)" }}>
                                    {a.sku} · Floor {formatBp(a.minMarginBp)}
                                  </div>
                                </td>
                                <td className="text-right mono">
                                  {formatMoney(a.previousCostCents)} →{" "}
                                  <strong style={{ color: "var(--accent-crimson)" }}>
                                    {formatMoney(a.newCostCents)}
                                  </strong>
                                </td>
                                <td className="text-right mono">{formatMoney(a.currentSellPriceCents)}</td>
                                <td className="text-right">
                                  <span className="tag tag-red mono">{formatBp(a.resultingMarginBp)}</span>
                                </td>
                                <td className="text-right mono" style={{ fontWeight: 700, color: "var(--accent-primary-ink)" }}>
                                  {formatMoney(a.suggestedSellPriceCents)}
                                </td>
                                <td className="text-right">
                                  <button
                                    type="button"
                                    className="btn btn-primary btn-sm"
                                    disabled={busyAction !== null}
                                    onClick={() => void handleApplySuggestedPrice(a.id, a.sku)}
                                  >
                                    <Check size={13} />{" "}
                                    {busyAction === `price-${a.id}` ? "Applying..." : "Apply Price"}
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </section>

                  {/* Bonus-Case GRN Receiving Builder */}
                  <section className="panel">
                    <div className="panel-header">
                      <div>
                        <h2 className="panel-title">
                          <PackageCheck size={15} style={{ verticalAlign: "middle", marginRight: 6 }} />
                          Receive Goods (GRN + Free Bonus Cases)
                        </h2>
                        <p className="panel-desc">
                          Supports distributor &ldquo;Buy 10 Cases Get 1 Free&rdquo; rebates, loose units, blind dock receipts, and true effective MWAC.
                        </p>
                      </div>
                    </div>

                    <div className="stack-md" style={{ gap: 11 }}>
                      {linkedPo && (
                        <div className="banner banner-amber" style={{ padding: "8px 12px" }}>
                          <span>
                            Linked to Purchase Order <strong className="mono">{linkedPo.poNumber}</strong> (3-way match active)
                          </span>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => setLinkedPo(null)}
                          >
                            Unlink PO
                          </button>
                        </div>
                      )}

                      <label className="pm-checkbox-row">
                        <input
                          id="grn-blind-receipt-toggle"
                          type="checkbox"
                          className="pm-checkbox-input"
                          checked={blindReceipt}
                          onChange={(e) => setBlindReceipt(e.target.checked)}
                          disabled={busyAction !== null}
                        />
                        Blind Dock Receipt (Invoice Later in AP)
                      </label>

                      <div className="field">
                        <label htmlFor="grn-supplier-select">
                          {blindReceipt ? "Supplier & Delivery Note # (Optional)" : "Supplier & Invoice #"}
                        </label>
                        <div className="form-grid">
                          <select
                            id="grn-supplier-select"
                            aria-label="Supplier"
                            className="select"
                            value={supplierId}
                            onChange={(e) => setSupplierId(e.target.value)}
                            disabled={busyAction !== null}
                          >
                            {suppliers.length === 0 ? (
                              <option value="">Loading suppliers...</option>
                            ) : (
                              suppliers.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.name}
                                </option>
                              ))
                            )}
                          </select>
                          <input
                            id="grn-invoice-input"
                            aria-label={blindReceipt ? "Delivery note number" : "Supplier invoice number"}
                            className="input mono"
                            value={invoiceNo}
                            onChange={(e) => setInvoiceNo(e.target.value)}
                            disabled={busyAction !== null}
                            placeholder={blindReceipt ? "Delivery Note # (optional)" : "Supplier Invoice #"}
                          />
                        </div>
                      </div>

                      <div className="field">
                        <label htmlFor="grn-sku-search">Search &amp; Select Any of 3,120+ SKUs</label>
                        <div className="search-box" style={{ maxWidth: "100%", marginBottom: 6 }}>
                          <Search size={14} className="search-icon" aria-hidden="true" />
                          <input
                            id="grn-sku-search"
                            className="input"
                            placeholder="Filter by SKU, brand, product, or barcode..."
                            value={skuSearch}
                            onChange={(e) => setSkuSearch(e.target.value)}
                          />
                        </div>
                        <select
                          id="grn-product-select"
                          aria-label="Select product SKU for goods receipt"
                          className="select"
                          value={selectedProdId}
                          onChange={(e) => setSelectedProdId(e.target.value)}
                          disabled={busyAction !== null}
                        >
                          {productOptions.length === 0 ? (
                            <option value="">No matching SKUs found</option>
                          ) : (
                            productOptions.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.sku} — {p.name}
                                {typeof p.avgCostCents === "number" ? ` (Cost ${formatMoney(p.avgCostCents)})` : ""}
                              </option>
                            ))
                          )}
                        </select>
                      </div>

                      <div className="form-grid">
                        <div className="field">
                          <label htmlFor="grn-case-qty">Units per Case</label>
                          <input
                            id="grn-case-qty"
                            className="input mono"
                            type="number"
                            min={1}
                            value={caseQty}
                            onChange={(e) => setCaseQty(Math.max(1, Math.trunc(Number(e.target.value) || 1)))}
                            disabled={busyAction !== null}
                          />
                        </div>
                        <div className="field">
                          <label htmlFor="grn-invoice-total">
                            {blindReceipt ? "Invoice Total (Deferred to AP)" : "Invoice Line Total ($)"}
                          </label>
                          <input
                            id="grn-invoice-total"
                            className="input mono"
                            value={blindReceipt ? "" : invoiceTotalUsd}
                            placeholder={blindReceipt ? "Invoiced later in AP" : undefined}
                            onChange={(e) => setInvoiceTotalUsd(e.target.value)}
                            disabled={busyAction !== null || blindReceipt}
                          />
                        </div>
                        <div className="field">
                          <label htmlFor="grn-paid-cases">Paid Cases</label>
                          <input
                            id="grn-paid-cases"
                            className="input mono"
                            type="number"
                            min={0}
                            value={paidCases}
                            onChange={(e) => setPaidCases(Math.max(0, Math.trunc(Number(e.target.value) || 0)))}
                            disabled={busyAction !== null}
                          />
                        </div>
                        <div className="field">
                          <label htmlFor="grn-free-cases">Free Bonus Cases</label>
                          <input
                            id="grn-free-cases"
                            className="input mono"
                            type="number"
                            min={0}
                            value={freeBonusCases}
                            onChange={(e) => setFreeBonusCases(Math.max(0, Math.trunc(Number(e.target.value) || 0)))}
                            disabled={busyAction !== null}
                          />
                        </div>
                        <div className="field">
                          <label htmlFor="grn-loose-units">Loose Units</label>
                          <input
                            id="grn-loose-units"
                            className="input mono"
                            type="number"
                            min={0}
                            value={looseUnits}
                            onChange={(e) => setLooseUnits(Math.max(0, Math.trunc(Number(e.target.value) || 0)))}
                            disabled={busyAction !== null}
                          />
                        </div>
                        <div className="field">
                          <label htmlFor="grn-best-before">Carton Best-Before Date (FEFO Batch)</label>
                          <input
                            id="grn-best-before"
                            className="input mono"
                            type="date"
                            value={bestBefore}
                            onChange={(e) => setBestBefore(e.target.value)}
                            disabled={busyAction !== null}
                          />
                        </div>
                      </div>

                      <div className="totals-box">
                        <div className="total-row">
                          <span>Total Base Units Added</span>
                          <strong className="mono">
                            +{paidUnits + freeUnits} ({paidCases} cs + {looseUnits} loose paid + {freeUnits} bonus)
                          </strong>
                        </div>
                        {blindReceipt ? (
                          <div className="total-row" style={{ color: "var(--accent-primary-ink)", fontWeight: 700 }}>
                            <span>Blind Dock Cost Basis</span>
                            <span>PO / Current MWAC (Invoice matched later in AP)</span>
                          </div>
                        ) : (
                          <>
                            <div className="total-row">
                              <span>Invoice Cost / Paid {selectedCostUnitLabel}</span>
                              <span className="mono">{formatMoney(paidOnlyCost)}</span>
                            </div>
                            <div className="total-row" style={{ color: "var(--accent-primary-ink)", fontWeight: 700 }}>
                              <span>True Effective Cost / {selectedCostUnitLabel} (incl. Free Cases)</span>
                              <span className="mono">{formatMoney(effectiveUnitCost)}</span>
                            </div>
                          </>
                        )}
                      </div>

                      <button
                        id="post-grn-btn"
                        type="button"
                        className="btn btn-primary"
                        disabled={busyAction !== null || !supplierId || !selectedProdId}
                        onClick={() => void handlePostGrn()}
                      >
                        {busyAction === "grn"
                          ? "Posting GRN..."
                          : blindReceipt
                            ? "Post Blind Dock Receipt to Stock Ledger"
                            : "Post GRN to Stock Ledger & Check Margin"}
                      </button>
                    </div>
                  </section>
                </div>
              </>
            )}

            {/* FEFO Best-Before Expiry Console */}
            <section className="panel">
              <div className="panel-header">
                <div>
                  <h2 className="panel-title">
                    FEFO Packaged Best-Before Expiry Action Queue ({expiryBatches.length} Batches
                    {canManage && (
                      <>
                        {" "}· <span className="mono">{formatMoney(totalAtRiskCents)}</span> at risk
                      </>
                    )}
                    )
                  </h2>
                  <p className="panel-desc">
                    Spot slow-moving beer, beverages, snacks, and noodles approaching Best-Before date early enough to recover cash via clearance discounts.
                  </p>
                </div>
                <select
                  aria-label="FEFO expiry alert horizon"
                  className="select"
                  value={horizonDays}
                  onChange={(e) => setHorizonDays(Number(e.target.value))}
                >
                  <option value={14}>Expiring within 14 days</option>
                  <option value={30}>Expiring within 30 days</option>
                  <option value={45}>Expiring within 45 days</option>
                  <option value={60}>Expiring within 60 days</option>
                </select>
              </div>

              <div className="table-wrap" role="region" aria-label="FEFO expiry alerts table" tabIndex={0}>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Days Left</th>
                      <th>Product &amp; Aisle</th>
                      <th>Lot / Best-Before</th>
                      <th>Status</th>
                      <th className="text-right">Remaining Qty</th>
                      {canManage && <th className="text-right">At-Risk Cost</th>}
                      {canManage && <th className="text-right">Action</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {loading && expiryBatches.length === 0 ? (
                      <tr>
                        <td colSpan={canManage ? 7 : 5}>Loading FEFO expiry batches...</td>
                      </tr>
                    ) : expiryBatches.length === 0 ? (
                      <tr>
                        <td
                          colSpan={canManage ? 7 : 5}
                          style={{ textAlign: "center", color: "var(--ink-muted)", padding: "20px 12px" }}
                        >
                          No packaged batches expiring within {horizonDays} days.
                        </td>
                      </tr>
                    ) : (
                      expiryBatches.slice(0, 35).map((b) => (
                        <tr key={b.batchId}>
                          <td>
                            <span
                              className={`tag mono ${
                                b.daysLeft <= 14 ? "tag-red" : b.daysLeft <= 30 ? "tag-amber" : "tag-neutral"
                              }`}
                            >
                              {b.daysLeft}d
                            </span>
                          </td>
                          <td>
                            <div style={{ fontWeight: 600 }}>{b.name}</div>
                            <div style={{ fontSize: 11.5, color: "var(--ink-muted)" }}>
                              {b.sku} · {b.departmentName} · Aisle {b.aisleLocation}
                            </div>
                          </td>
                          <td className="mono">
                            <div>{b.bestBeforeDate}</div>
                            <div style={{ fontSize: 11, color: "var(--ink-muted)" }}>{b.lotCode}</div>
                          </td>
                          <td>
                            <span className={`tag ${b.status === "clearance" ? "tag-amber" : "tag-blue"}`}>
                              {b.status}
                            </span>
                          </td>
                          <td className="text-right mono">{b.qtyRemaining}</td>
                          {canManage && (
                            <td className="text-right mono" style={{ fontWeight: 600 }}>
                              {typeof b.atRiskCostCents === "number" ? formatMoney(b.atRiskCostCents) : "—"}
                            </td>
                          )}
                          {canManage && (
                            <td className="text-right">
                              <div style={{ display: "inline-flex", gap: 6 }}>
                                {b.status !== "clearance" && (
                                  <button
                                    type="button"
                                    className="btn btn-amber btn-sm"
                                    disabled={busyAction !== null}
                                    onClick={() => void handleBatchAction(b.batchId, "clearance", b.sku)}
                                  >
                                    <Percent size={12} /> 30% Clearance
                                  </button>
                                )}
                                <ConfirmActionButton
                                  label={
                                    <>
                                      <Trash2 size={12} /> Write Off
                                    </>
                                  }
                                  confirmLabel="Confirm Write Off"
                                  ariaLabel={`Write off expired batch ${b.lotCode}`}
                                  confirmAriaLabel={`Confirm write off expired batch ${b.lotCode}`}
                                  disabled={busyAction !== null}
                                  onConfirm={() => handleBatchAction(b.batchId, "write_off", b.sku)}
                                />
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
          </>
        ) : null}
      </div>
    </div>
  );
}
