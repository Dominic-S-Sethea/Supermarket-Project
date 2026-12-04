import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  InventoryLocationDto,
  InventoryLocationType,
  StockTransferDetailDto,
  StockTransferDiscrepancyDto,
  StockTransferDiscrepancyStatus,
  StockTransferStatus,
  StockTransferSummaryDto,
  UnitMode,
  UserRole,
} from "@supermarket/shared/dtos";
import { formatMoney } from "@supermarket/shared/money";
import {
  AlertOctagon,
  ArrowLeftRight,
  ArrowRight,
  Boxes,
  CheckCircle2,
  Download,
  Lock,
  MapPin,
  PackageCheck,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  Trash2,
  Truck,
} from "lucide-react";
import { ApiError, apiGet, apiPatch, apiPost } from "../api";
import { ConfirmActionButton } from "./ConfirmActionButton";

interface RestockPullItem {
  productId: string;
  sku: string;
  name: string;
  brand: string;
  aisleLocation: string;
  unitMode: UnitMode;
  baseUnitLabel: string;
  salesFloorUnits: number;
  backroomUnits: number;
  minShelfUnits: number;
  recommendedPullUnits: number;
  avgCostCents?: number;
}

interface RestockPullsResponse {
  salesFloorLocationId: string | null;
  backroomLocationId: string | null;
  pulls: RestockPullItem[];
}

interface LocationBalanceRow {
  id: string;
  locationId: string;
  locationCode: string;
  locationName: string;
  locationType: InventoryLocationType;
  isPosSelling: boolean;
  productId: string;
  sku: string;
  productName: string;
  brand: string;
  unitMode: UnitMode;
  baseUnitLabel: string;
  aisleLocation: string;
  quantity: number;
  minShelfUnits: number;
  updatedAt: string;
  avgCostCents?: number;
  stockValueCents?: number;
}

interface TransferRegisterSummary {
  totalCount: number;
  draftCount: number;
  dispatchedCount: number;
  partiallyReceivedCount: number;
  discrepancyHoldCount: number;
  closedCount: number;
  cancelledCount: number;
  openShrinkExposureCents?: number;
}

interface ProductPick {
  id: string;
  sku: string;
  name: string;
  unitMode?: UnitMode;
  baseUnitLabel?: string;
  avgCostCents?: number;
}

interface DraftTransferLine {
  productId: string;
  sku: string;
  productName: string;
  requestedUnits: number;
}

const TRANSFER_STATUS_BADGE: Record<StockTransferStatus, { label: string; cls: string }> = {
  draft: { label: "Draft", cls: "tag-neutral" },
  dispatched: { label: "Dispatched", cls: "tag-blue" },
  partially_received: { label: "Partially Received", cls: "tag-amber" },
  discrepancy_hold: { label: "Discrepancy Hold", cls: "tag-red" },
  closed: { label: "Closed", cls: "tag-green" },
  cancelled: { label: "Cancelled", cls: "tag-neutral" },
};

const DISCREPANCY_STATUS_BADGE: Record<
  StockTransferDiscrepancyStatus,
  { label: string; cls: string }
> = {
  open: { label: "Open Hold", cls: "tag-red" },
  found_and_received: { label: "Found & Received", cls: "tag-green" },
  written_off_transit_shrink: { label: "Transit Shrink Written Off", cls: "tag-amber" },
  recounted: { label: "Recounted", cls: "tag-blue" },
};

const LOCATION_TYPE_BADGE: Record<InventoryLocationType, { label: string; cls: string }> = {
  sales_floor: { label: "POS Selling Floor", cls: "tag-green" },
  backroom: { label: "Backroom Stock", cls: "tag-blue" },
  quarantine: { label: "Quarantine / Hold", cls: "tag-red" },
  warehouse: { label: "Warehouse", cls: "tag-violet" },
};

function buildFallbackSummary(
  transfers: StockTransferSummaryDto[],
  showCosts: boolean
): TransferRegisterSummary {
  const summary: TransferRegisterSummary = {
    totalCount: transfers.length,
    draftCount: 0,
    dispatchedCount: 0,
    partiallyReceivedCount: 0,
    discrepancyHoldCount: 0,
    closedCount: 0,
    cancelledCount: 0,
  };
  let openShrinkExposureCents = 0;
  for (const t of transfers) {
    if (t.status === "draft") summary.draftCount += 1;
    else if (t.status === "dispatched") summary.dispatchedCount += 1;
    else if (t.status === "partially_received") {
      summary.partiallyReceivedCount += 1;
      openShrinkExposureCents += Number(t.shrinkExposureCents ?? 0);
    } else if (t.status === "discrepancy_hold") {
      summary.discrepancyHoldCount += 1;
      openShrinkExposureCents += Number(t.shrinkExposureCents ?? 0);
    } else if (t.status === "closed") summary.closedCount += 1;
    else if (t.status === "cancelled") summary.cancelledCount += 1;
  }
  if (showCosts) {
    summary.openShrinkExposureCents = openShrinkExposureCents;
  }
  return summary;
}

export function LocationsTransfersTab({
  userRole,
  onFeedback,
  onError,
}: {
  userRole: UserRole;
  onFeedback: (msg: string) => void;
  onError: (msg: string) => void;
}) {
  const canResolveHold = userRole === "owner" || userRole === "manager";
  const canCreateOrReceive =
    userRole === "owner" || userRole === "manager" || userRole === "stock_clerk";
  const canCreateLocation = userRole === "owner";
  const showCosts = userRole !== "stock_clerk";
  const isStockClerk = userRole === "stock_clerk";

  const [locations, setLocations] = useState<InventoryLocationDto[]>([]);
  const [pulls, setPulls] = useState<RestockPullItem[]>([]);
  const [backroomLocId, setBackroomLocId] = useState<string | null>(null);
  const [salesFloorLocId, setSalesFloorLocId] = useState<string | null>(null);
  const [pullQtyByProd, setPullQtyByProd] = useState<Record<string, string>>({});

  const [transfers, setTransfers] = useState<StockTransferSummaryDto[]>([]);
  const [summary, setSummary] = useState<TransferRegisterSummary | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [selectedTransferId, setSelectedTransferId] = useState<string | null>(null);
  const [detail, setDetail] = useState<StockTransferDetailDto | null>(null);

  const [loadingList, setLoadingList] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  // Create Stock Transfer Form state (ops/clerk only; never accountant)
  const [sourceLocationId, setSourceLocationId] = useState("");
  const [destinationLocationId, setDestinationLocationId] = useState("");
  const [skuSearch, setSkuSearch] = useState("");
  const [productOptions, setProductOptions] = useState<ProductPick[]>([]);
  const [selectedProductId, setSelectedProductId] = useState("");
  const [requestedUnitsInput, setRequestedUnitsInput] = useState("10");
  const [draftLines, setDraftLines] = useState<DraftTransferLine[]>([]);
  const [transferNotes, setTransferNotes] = useState("");

  // Blind Receive form state
  const [receiveUnitsByProd, setReceiveUnitsByProd] = useState<Record<string, string>>({});
  const [damagedUnitsByProd, setDamagedUnitsByProd] = useState<Record<string, string>>({});
  const [receiveNotes, setReceiveNotes] = useState("");

  // Discrepancy resolution notes keyed by discrepancy id
  const [resolutionNotesByDisc, setResolutionNotesByDisc] = useState<Record<string, string>>({});

  // Optional New Location form (Owner only) & Location Balances inspector
  const [showAddLocation, setShowAddLocation] = useState(false);
  const [newLocCode, setNewLocCode] = useState("");
  const [newLocName, setNewLocName] = useState("");
  const [newLocType, setNewLocType] = useState<InventoryLocationType>("backroom");
  const [newLocPosSelling, setNewLocPosSelling] = useState(false);

  const [showBalances, setShowBalances] = useState(false);
  const [balancesLocationId, setBalancesLocationId] = useState("all");
  const [balancesSearch, setBalancesSearch] = useState("");
  const [balances, setBalances] = useState<LocationBalanceRow[]>([]);
  const [loadingBalances, setLoadingBalances] = useState(false);

  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const onFeedbackRef = useRef(onFeedback);
  onFeedbackRef.current = onFeedback;

  const activeLocations = useMemo(
    () => locations.filter((loc) => loc.active),
    [locations]
  );

  // Sync default Source -> Destination locations once loaded
  useEffect(() => {
    if (activeLocations.length === 0) return;
    const defaultBackroom =
      activeLocations.find((l) => l.code === "BACKROOM") ?? activeLocations[0];
    const defaultFloor =
      activeLocations.find((l) => l.code === "SALES_FLOOR" && l.id !== defaultBackroom.id) ??
      activeLocations.find((l) => l.id !== defaultBackroom.id) ??
      defaultBackroom;

    setSourceLocationId((prev) =>
      prev && activeLocations.some((l) => l.id === prev) ? prev : defaultBackroom.id
    );
    setDestinationLocationId((prev) =>
      prev && activeLocations.some((l) => l.id === prev) ? prev : defaultFloor.id
    );
  }, [activeLocations]);

  const loadLocations = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await apiGet<{ locations: InventoryLocationDto[] }>("/api/locations", signal);
      if (!signal?.aborted) {
        setLocations(res.locations);
      }
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        onErrorRef.current(
          err instanceof Error ? err.message : "Failed loading inventory locations."
        );
      }
    }
  }, []);

  const loadPulls = useCallback(
    async (signal?: AbortSignal) => {
      if (!canCreateOrReceive) {
        setPulls([]);
        return;
      }
      try {
        const res = await apiGet<RestockPullsResponse>("/api/locations/restock-pulls", signal);
        if (signal?.aborted) return;
        setPulls(res.pulls);
        setBackroomLocId(res.backroomLocationId);
        setSalesFloorLocId(res.salesFloorLocationId);
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          onErrorRef.current(
            err instanceof Error ? err.message : "Failed loading backroom restock pull queue."
          );
        }
      }
    },
    [canCreateOrReceive]
  );

  const loadTransfers = useCallback(
    async (filter = statusFilter, signal?: AbortSignal) => {
      setLoadingList(true);
      try {
        const qs = filter && filter !== "all" ? `?status=${encodeURIComponent(filter)}` : "";
        const res = await apiGet<{
          summary?: TransferRegisterSummary;
          transfers: StockTransferSummaryDto[];
        }>(`/api/transfers${qs}`, signal);
        if (signal?.aborted) return;
        setTransfers(res.transfers);
        setSummary(res.summary ?? buildFallbackSummary(res.transfers, showCosts));
        if (res.transfers.length > 0) {
          setSelectedTransferId((prev) =>
            prev && res.transfers.some((t) => t.id === prev) ? prev : res.transfers[0].id
          );
        } else {
          setSelectedTransferId(null);
          setDetail(null);
        }
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          onErrorRef.current(
            err instanceof Error ? err.message : "Failed loading stock transfers."
          );
        }
      } finally {
        if (!signal?.aborted) setLoadingList(false);
      }
    },
    [statusFilter, showCosts]
  );

  const syncReceiveInputsFromDetail = useCallback(
    (nextDetail: StockTransferDetailDto) => {
      if (nextDetail.transfer.status !== "dispatched") return;
      const nextRecv: Record<string, string> = {};
      const nextDmg: Record<string, string> = {};
      for (const line of nextDetail.lines) {
        // Blind count for stock_clerk: NEVER pre-fill expected quantities
        nextRecv[line.productId] = isStockClerk
          ? ""
          : String(line.dispatchedUnits ?? line.requestedUnits ?? "");
        nextDmg[line.productId] = "0";
      }
      setReceiveUnitsByProd(nextRecv);
      setDamagedUnitsByProd(nextDmg);
      setReceiveNotes("");
    },
    [isStockClerk]
  );

  const loadTransferDetail = useCallback(
    async (transferId: string, signal?: AbortSignal) => {
      setLoadingDetail(true);
      try {
        const res = await apiGet<StockTransferDetailDto>(
          `/api/transfers/${transferId}`,
          signal
        );
        if (signal?.aborted) return;
        setDetail(res);
        syncReceiveInputsFromDetail(res);
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          onErrorRef.current(
            err instanceof Error ? err.message : "Failed loading stock transfer details."
          );
        }
      } finally {
        if (!signal?.aborted) setLoadingDetail(false);
      }
    },
    [syncReceiveInputsFromDetail]
  );

  const loadBalances = useCallback(
    async (signal?: AbortSignal) => {
      if (!showBalances) return;
      setLoadingBalances(true);
      try {
        const qs = new URLSearchParams({ limit: "100", positiveOnly: "true" });
        if (balancesLocationId !== "all") qs.set("locationId", balancesLocationId);
        if (balancesSearch.trim()) qs.set("search", balancesSearch.trim());
        const res = await apiGet<{ balances: LocationBalanceRow[] }>(
          `/api/locations/balances?${qs.toString()}`,
          signal
        );
        if (!signal?.aborted) setBalances(res.balances);
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          onErrorRef.current(
            err instanceof Error ? err.message : "Failed loading location stock balances."
          );
        }
      } finally {
        if (!signal?.aborted) setLoadingBalances(false);
      }
    },
    [showBalances, balancesLocationId, balancesSearch]
  );

  useEffect(() => {
    const controller = new AbortController();
    void Promise.all([
      loadLocations(controller.signal),
      loadPulls(controller.signal),
    ]);
    return () => controller.abort();
  }, [loadLocations, loadPulls]);

  useEffect(() => {
    const controller = new AbortController();
    void loadTransfers(statusFilter, controller.signal);
    return () => controller.abort();
  }, [statusFilter, loadTransfers]);

  useEffect(() => {
    if (!selectedTransferId) {
      setDetail(null);
      return;
    }
    const controller = new AbortController();
    void loadTransferDetail(selectedTransferId, controller.signal);
    return () => controller.abort();
  }, [selectedTransferId, loadTransferDetail]);

  useEffect(() => {
    if (!showBalances) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void loadBalances(controller.signal);
    }, 150);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [showBalances, loadBalances]);

  // Searchable SKU picker for Create Stock Transfer (ops/clerk only; NEVER accountant)
  useEffect(() => {
    if (!canCreateOrReceive) return;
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
          setProductOptions(res.items);
          if (res.items.length > 0) {
            setSelectedProductId((prev) =>
              res.items.some((p) => p.id === prev) ? prev : res.items[0].id
            );
          } else {
            setSelectedProductId("");
          }
        } catch (err) {
          if ((err as Error).name === "AbortError") return;
          if (err instanceof ApiError && err.status === 404 && !skuSearch.trim()) {
            return;
          }
          onErrorRef.current(
            err instanceof Error ? err.message : "Failed searching catalog SKUs."
          );
        }
      })();
    }, 150);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [skuSearch, canCreateOrReceive]);

  const refreshAll = async () => {
    await Promise.all([
      loadLocations(),
      loadPulls(),
      loadTransfers(statusFilter),
      ...(showBalances ? [loadBalances()] : []),
    ]);
  };

  const applyUpdatedTransferDetail = async (
    updated: StockTransferDetailDto,
    message: string
  ) => {
    setDetail(updated);
    setSelectedTransferId(updated.transfer.id);
    syncReceiveInputsFromDetail(updated);
    onFeedbackRef.current(message);
    if (statusFilter !== "all" && statusFilter !== updated.transfer.status) {
      setStatusFilter("all");
      await Promise.all([loadLocations(), loadPulls(), ...(showBalances ? [loadBalances()] : [])]);
    } else {
      await refreshAll();
    }
  };

  const handleOneClickRestock = async (pull: RestockPullItem) => {
    if (busyAction || !canCreateOrReceive) return;
    const srcId =
      backroomLocId ?? locations.find((l) => l.code === "BACKROOM")?.id ?? "";
    const dstId =
      salesFloorLocId ?? locations.find((l) => l.code === "SALES_FLOOR")?.id ?? "";
    if (!srcId || !dstId || srcId === dstId) {
      onErrorRef.current("BACKROOM and SALES_FLOOR locations must both be active.");
      return;
    }

    const rawQty = pullQtyByProd[pull.productId];
    const qty =
      rawQty !== undefined && rawQty.trim() !== ""
        ? Math.trunc(Number(rawQty))
        : pull.recommendedPullUnits;
    if (!Number.isInteger(qty) || qty < 1) {
      onErrorRef.current(`Enter a whole pull quantity of at least 1 unit for ${pull.sku}.`);
      return;
    }

    setBusyAction(`restock-${pull.productId}`);
    let createdDraft: StockTransferDetailDto | null = null;
    try {
      createdDraft = await apiPost<StockTransferDetailDto>("/api/transfers", {
        sourceLocationId: srcId,
        destinationLocationId: dstId,
        notes: `Backroom shelf restock pull (${pull.sku})`,
        lines: [{ productId: pull.productId, requestedUnits: qty }],
      });
      const dispatched = await apiPost<StockTransferDetailDto>(
        `/api/transfers/${createdDraft.transfer.id}/dispatch`,
        {}
      );
      await applyUpdatedTransferDetail(
        dispatched,
        `Created & dispatched restock transfer ${dispatched.transfer.transferNumber} (${qty} units of ${pull.sku}: BACKROOM → SALES_FLOOR).`
      );
    } catch (err) {
      if (createdDraft) {
        setSelectedTransferId(createdDraft.transfer.id);
        setDetail(createdDraft);
        await refreshAll();
      }
      onErrorRef.current(
        err instanceof Error ? err.message : "Failed creating & dispatching restock transfer."
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleAddDraftLine = () => {
    const prod = productOptions.find((p) => p.id === selectedProductId);
    if (!prod) {
      onErrorRef.current("Select a product SKU before adding a transfer line.");
      return;
    }
    const qty = Math.trunc(Number(requestedUnitsInput));
    if (!Number.isInteger(qty) || qty < 1) {
      onErrorRef.current("Requested units must be a whole number of at least 1.");
      return;
    }
    setDraftLines((prev) => {
      const existing = prev.find((l) => l.productId === prod.id);
      if (existing) {
        return prev.map((l) =>
          l.productId === prod.id
            ? { ...l, requestedUnits: l.requestedUnits + qty }
            : l
        );
      }
      return [
        ...prev,
        {
          productId: prod.id,
          sku: prod.sku,
          productName: prod.name,
          requestedUnits: qty,
        },
      ];
    });
  };

  const handleCreateTransfer = async () => {
    if (busyAction || !canCreateOrReceive) return;
    if (!sourceLocationId || !destinationLocationId) {
      onErrorRef.current("Select both a source location and a destination location.");
      return;
    }
    if (sourceLocationId === destinationLocationId) {
      onErrorRef.current("Source and destination locations must be different.");
      return;
    }

    let linesToSubmit: { productId: string; requestedUnits: number }[] = [];
    if (draftLines.length > 0) {
      for (const l of draftLines) {
        if (!Number.isInteger(l.requestedUnits) || l.requestedUnits < 1) {
          onErrorRef.current(`Requested units for ${l.sku} must be at least 1.`);
          return;
        }
      }
      linesToSubmit = draftLines.map((l) => ({
        productId: l.productId,
        requestedUnits: l.requestedUnits,
      }));
    } else {
      const qty = Math.trunc(Number(requestedUnitsInput));
      if (!selectedProductId) {
        onErrorRef.current("Select a SKU or add at least one transfer line.");
        return;
      }
      if (!Number.isInteger(qty) || qty < 1) {
        onErrorRef.current("Requested units must be a whole number of at least 1.");
        return;
      }
      linesToSubmit = [{ productId: selectedProductId, requestedUnits: qty }];
    }

    setBusyAction("create-transfer");
    try {
      const created = await apiPost<StockTransferDetailDto>("/api/transfers", {
        sourceLocationId,
        destinationLocationId,
        notes: transferNotes.trim() || undefined,
        lines: linesToSubmit,
      });
      setDraftLines([]);
      setTransferNotes("");
      await applyUpdatedTransferDetail(
        created,
        `Created draft stock transfer ${created.transfer.transferNumber} (${created.lines.length} line${created.lines.length === 1 ? "" : "s"}).`
      );
    } catch (err) {
      onErrorRef.current(
        err instanceof Error ? err.message : "Failed creating stock transfer."
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleDispatchTransfer = async (transferId: string) => {
    if (busyAction || !canCreateOrReceive) return;
    setBusyAction("dispatch");
    try {
      const updated = await apiPost<StockTransferDetailDto>(
        `/api/transfers/${transferId}/dispatch`,
        {}
      );
      await applyUpdatedTransferDetail(
        updated,
        `Dispatched transfer ${updated.transfer.transferNumber}; stock debited from ${updated.transfer.sourceLocationCode ?? "source"} and now in transit.`
      );
    } catch (err) {
      onErrorRef.current(
        err instanceof Error ? err.message : "Failed dispatching stock transfer."
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleReceiveTransfer = async (transferDetail: StockTransferDetailDto) => {
    if (busyAction || !canCreateOrReceive) return;
    const payloadLines: {
      productId: string;
      receivedUnits: number;
      damagedUnits: number;
    }[] = [];

    for (const line of transferDetail.lines) {
      const rawRecv = (receiveUnitsByProd[line.productId] ?? "").trim();
      const rawDmg = (damagedUnitsByProd[line.productId] ?? "0").trim();
      const receivedUnits = rawRecv === "" ? NaN : Number(rawRecv);
      const damagedUnits = rawDmg === "" ? 0 : Number(rawDmg);

      if (!Number.isInteger(receivedUnits) || receivedUnits < 0) {
        onErrorRef.current(
          `Enter a valid non-negative whole received count for ${line.sku}.`
        );
        return;
      }
      if (!Number.isInteger(damagedUnits) || damagedUnits < 0) {
        onErrorRef.current(
          `Enter a valid non-negative whole damaged count for ${line.sku}.`
        );
        return;
      }
      payloadLines.push({
        productId: line.productId,
        receivedUnits,
        damagedUnits,
      });
    }

    setBusyAction("receive");
    try {
      const updated = await apiPost<StockTransferDetailDto>(
        `/api/transfers/${transferDetail.transfer.id}/receive`,
        {
          notes: receiveNotes.trim() || undefined,
          lines: payloadLines,
        }
      );
      const msg =
        updated.transfer.status === "discrepancy_hold"
          ? `Received ${updated.transfer.transferNumber} onto DISCREPANCY HOLD (${updated.transfer.discrepancyCount} transit variance${updated.transfer.discrepancyCount === 1 ? "" : "s"} detected).`
          : `Received ${updated.transfer.transferNumber} cleanly and closed transfer.`;
      await applyUpdatedTransferDetail(updated, msg);
    } catch (err) {
      onErrorRef.current(
        err instanceof Error ? err.message : "Failed recording transfer receipt."
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleResolveDiscrepancy = async (
    disc: StockTransferDiscrepancyDto,
    action: "found_and_received" | "written_off_transit_shrink" | "recounted"
  ) => {
    if (busyAction || !canResolveHold) return;
    const note = (resolutionNotesByDisc[disc.id] ?? "").trim();
    if (note.length < 5) {
      onErrorRef.current(
        "Resolution note must be at least 5 characters before resolving a transit discrepancy."
      );
      return;
    }

    setBusyAction(`disc-${disc.id}-${action}`);
    try {
      const res = await apiPatch<StockTransferDetailDto>(
        `/api/transfers/discrepancies/${disc.id}/resolve`,
        { action, resolutionNote: note }
      );
      await applyUpdatedTransferDetail(
        {
          transfer: res.transfer,
          lines: res.lines,
          discrepancies: res.discrepancies,
        },
        `Resolved transit discrepancy (${action.replace(/_/g, " ")}) on ${res.transfer.transferNumber}.`
      );
    } catch (err) {
      onErrorRef.current(
        err instanceof Error ? err.message : "Failed resolving transfer discrepancy."
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleCloseTransfer = async (transferId: string) => {
    if (busyAction || !canResolveHold) return;
    setBusyAction("close");
    try {
      const closed = await apiPost<StockTransferDetailDto>(
        `/api/transfers/${transferId}/close`,
        {}
      );
      await applyUpdatedTransferDetail(
        closed,
        `Closed stock transfer ${closed.transfer.transferNumber}.`
      );
    } catch (err) {
      onErrorRef.current(
        err instanceof Error ? err.message : "Failed closing stock transfer."
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateLocation = async () => {
    if (busyAction || !canCreateLocation) return;
    const code = newLocCode.trim().toUpperCase();
    const name = newLocName.trim();
    if (code.length < 2 || !/^[A-Z0-9_-]+$/.test(code)) {
      onErrorRef.current("Location code must be >= 2 alphanumeric, - or _ characters.");
      return;
    }
    if (name.length < 2) {
      onErrorRef.current("Location name must be at least 2 characters.");
      return;
    }

    setBusyAction("create-location");
    try {
      const res = await apiPost<{ location: InventoryLocationDto }>("/api/locations", {
        code,
        name,
        locationType: newLocType,
        isPosSelling: newLocPosSelling,
      });
      setNewLocCode("");
      setNewLocName("");
      setNewLocPosSelling(false);
      setShowAddLocation(false);
      onFeedbackRef.current(`Created inventory location ${res.location.code} (${res.location.name}).`);
      await loadLocations();
    } catch (err) {
      onErrorRef.current(
        err instanceof Error ? err.message : "Failed creating inventory location."
      );
    } finally {
      setBusyAction(null);
    }
  };

  const effectiveSummary = summary ?? buildFallbackSummary(transfers, showCosts);
  const trf = detail?.transfer ?? null;
  const openDiscCount =
    detail?.discrepancies.filter((d) => d.status === "open").length ??
    trf?.discrepancyCount ??
    0;
  const hasOpenDiscrepancies = openDiscCount > 0;
  const isHoldStatus =
    trf?.status === "discrepancy_hold" || trf?.status === "partially_received";

  return (
    <div className="stack-md" style={{ gap: 20 }}>
      {/* KPI Strip */}
      <div className="kpi-strip">
        <div className="kpi-tile">
          <div className="kpi-label">Active Locations</div>
          <div className="kpi-value mono" style={{ color: "var(--accent-primary-ink)" }}>
            {activeLocations.length}
          </div>
          <div className="kpi-sub">
            {activeLocations.length > 0
              ? activeLocations.map((l) => l.code).join(" · ")
              : "Loading store zones..."}
          </div>
        </div>

        <div className="kpi-tile">
          <div className="kpi-label">Backroom Shelf Pulls</div>
          <div
            className="kpi-value mono"
            style={{
              color:
                canCreateOrReceive && pulls.length > 0
                  ? "var(--accent-amber)"
                  : "var(--accent-primary-ink)",
            }}
          >
            {canCreateOrReceive ? pulls.length : "—"}
          </div>
          <div className="kpi-sub">
            {canCreateOrReceive
              ? "Low shelf SKUs with BACKROOM stock"
              : "Managed by Store Ops & Clerk"}
          </div>
        </div>

        <div className="kpi-tile">
          <div className="kpi-label">Dispatched In-Transit</div>
          <div className="kpi-value mono" style={{ color: "var(--accent-blue)" }}>
            {effectiveSummary.dispatchedCount}
          </div>
          <div className="kpi-sub">
            {effectiveSummary.draftCount} draft · {effectiveSummary.closedCount} closed
          </div>
        </div>

        <div className="kpi-tile">
          <div className="kpi-label">Discrepancy Hold Transfers</div>
          <div
            className="kpi-value mono"
            style={{
              color:
                effectiveSummary.discrepancyHoldCount > 0
                  ? "var(--accent-crimson)"
                  : "var(--accent-green)",
            }}
          >
            {effectiveSummary.discrepancyHoldCount}
          </div>
          <div className="kpi-sub">
            {showCosts
              ? `Open shrink exposure: ${formatMoney(effectiveSummary.openShrinkExposureCents ?? 0)}`
              : "Hard-locked until manager resolution"}
          </div>
        </div>
      </div>

      {/* Location Zone Summary + Optional Owner Add / Balances Drawer */}
      <section className="panel">
        <div className="panel-header">
          <div>
            <h2 className="panel-title">
              <MapPin
                size={15}
                aria-hidden="true"
                style={{ verticalAlign: "middle", marginRight: 6, color: "var(--accent-primary-ink)" }}
              />
              Store Inventory Zones ({activeLocations.length})
            </h2>
            <p className="panel-desc">
              POS checkouts deplete <span className="mono">SALES_FLOOR</span>, dock GRNs receive into{" "}
              <span className="mono">BACKROOM</span>, and transfers preserve zone-by-zone custody.
            </p>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button
              id="toggle-location-balances-btn"
              type="button"
              className="btn btn-sm"
              onClick={() => setShowBalances((v) => !v)}
            >
              <Boxes size={13} aria-hidden="true" />{" "}
              {showBalances ? "Hide Zone Balances" : "Inspect Zone Balances"}
            </button>
            {canCreateLocation && (
              <button
                id="toggle-add-location-btn"
                type="button"
                className="btn btn-sm"
                onClick={() => setShowAddLocation((v) => !v)}
              >
                <Plus size={13} aria-hidden="true" />{" "}
                {showAddLocation ? "Cancel New Zone" : "Add Location"}
              </button>
            )}
          </div>
        </div>

        {locations.length > 0 && (
          <div className="kpi-strip" style={{ marginBottom: showAddLocation || showBalances ? 14 : 0 }}>
            {locations.map((loc) => {
              const typeBadge = LOCATION_TYPE_BADGE[loc.locationType] ?? {
                label: loc.locationType,
                cls: "tag-neutral",
              };
              return (
                <div key={loc.id} className="kpi-tile">
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                    <span className="mono" style={{ fontWeight: 700, fontSize: 13 }}>
                      {loc.code}
                    </span>
                    <span className={`tag ${typeBadge.cls}`}>{typeBadge.label}</span>
                  </div>
                  <div style={{ fontSize: 12.5, fontWeight: 600, marginTop: 4 }}>{loc.name}</div>
                  <div className="kpi-sub mono">
                    {(loc.skuCount ?? 0).toLocaleString()} SKUs · {(loc.totalUnits ?? 0).toLocaleString()} u
                    {showCosts && typeof loc.totalValueCents === "number"
                      ? ` · ${formatMoney(loc.totalValueCents)}`
                      : ""}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {showAddLocation && canCreateLocation && (
          <div className="triage-box stack-sm" style={{ gap: 10, marginBottom: showBalances ? 14 : 0 }}>
            <strong style={{ fontSize: 13 }}>Create New Inventory Location (Owner)</strong>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="new-loc-code-input">Location Code</label>
                <input
                  id="new-loc-code-input"
                  className="input mono"
                  placeholder="e.g. CHILLER_BACK"
                  value={newLocCode}
                  onChange={(e) => setNewLocCode(e.target.value)}
                  disabled={busyAction !== null}
                />
              </div>
              <div className="field">
                <label htmlFor="new-loc-name-input">Location Name</label>
                <input
                  id="new-loc-name-input"
                  className="input"
                  placeholder="e.g. Backroom Walk-In Cooler"
                  value={newLocName}
                  onChange={(e) => setNewLocName(e.target.value)}
                  disabled={busyAction !== null}
                />
              </div>
              <div className="field">
                <label htmlFor="new-loc-type-select">Zone Type</label>
                <select
                  id="new-loc-type-select"
                  className="select"
                  value={newLocType}
                  onChange={(e) => setNewLocType(e.target.value as InventoryLocationType)}
                  disabled={busyAction !== null}
                >
                  <option value="backroom">Backroom</option>
                  <option value="sales_floor">Sales Floor</option>
                  <option value="quarantine">Quarantine</option>
                  <option value="warehouse">Warehouse</option>
                </select>
              </div>
              <div className="field" style={{ justifyContent: "flex-end" }}>
                <label
                  htmlFor="new-loc-pos-checkbox"
                  style={{ display: "inline-flex", alignItems: "center", gap: 8, cursor: "pointer" }}
                >
                  <input
                    id="new-loc-pos-checkbox"
                    type="checkbox"
                    checked={newLocPosSelling}
                    onChange={(e) => setNewLocPosSelling(e.target.checked)}
                    disabled={busyAction !== null}
                  />
                  POS Selling Zone
                </label>
              </div>
            </div>
            <div>
              <button
                id="create-location-submit-btn"
                type="button"
                className="btn btn-primary btn-sm"
                disabled={busyAction !== null}
                onClick={() => void handleCreateLocation()}
              >
                {busyAction === "create-location" ? "Creating..." : "Create Location"}
              </button>
            </div>
          </div>
        )}

        {showBalances && (
          <div className="triage-box stack-sm" style={{ gap: 10 }}>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <select
                aria-label="Filter balances by location"
                className="select"
                value={balancesLocationId}
                onChange={(e) => setBalancesLocationId(e.target.value)}
              >
                <option value="all">All Locations</option>
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.code} — {l.name}
                  </option>
                ))}
              </select>
              <div className="search-box" style={{ flex: "1 1 220px" }}>
                <Search size={14} className="search-icon" aria-hidden="true" />
                <input
                  aria-label="Search location stock balances"
                  className="input"
                  placeholder="Filter by SKU, product, or zone..."
                  value={balancesSearch}
                  onChange={(e) => setBalancesSearch(e.target.value)}
                />
              </div>
            </div>
            <div className="table-wrap" role="region" aria-label="Zone stock balances" tabIndex={0}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Location</th>
                    <th>SKU / Product</th>
                    <th className="text-right">Qty On Hand</th>
                    {showCosts && <th className="text-right">Unit Cost</th>}
                    {showCosts && <th className="text-right">Zone Value</th>}
                  </tr>
                </thead>
                <tbody>
                  {loadingBalances && balances.length === 0 ? (
                    <tr>
                      <td colSpan={showCosts ? 5 : 3}>Loading zone balances...</td>
                    </tr>
                  ) : balances.length === 0 ? (
                    <tr>
                      <td colSpan={showCosts ? 5 : 3} style={{ color: "var(--ink-muted)", textAlign: "center" }}>
                        No positive location stock balances match this filter.
                      </td>
                    </tr>
                  ) : (
                    balances.slice(0, 40).map((b) => (
                      <tr key={b.id}>
                        <td className="mono">{b.locationCode}</td>
                        <td>
                          <div style={{ fontWeight: 600 }}>{b.productName}</div>
                          <div className="mono" style={{ fontSize: 11.5, color: "var(--ink-muted)" }}>
                            {b.sku} · Aisle {b.aisleLocation}
                          </div>
                        </td>
                        <td className="text-right mono" style={{ fontWeight: 700 }}>
                          {b.quantity} {b.baseUnitLabel}
                        </td>
                        {showCosts && (
                          <td className="text-right mono">
                            {typeof b.avgCostCents === "number" ? formatMoney(b.avgCostCents) : "—"}
                          </td>
                        )}
                        {showCosts && (
                          <td className="text-right mono">
                            {typeof b.stockValueCents === "number" ? formatMoney(b.stockValueCents) : "—"}
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* Backroom-to-Shelf Pull Queue + Create Stock Transfer Form (ops & clerk only; NEVER accountant) */}
      {canCreateOrReceive && (
        <div className="grid-asymmetric">
          {/* Backroom-to-Shelf Pull Queue */}
          <section className="panel">
            <div className="panel-header">
              <div>
                <h2 className="panel-title">
                  <PackageCheck
                    size={15}
                    aria-hidden="true"
                    style={{ verticalAlign: "middle", marginRight: 6, color: "var(--accent-primary-ink)" }}
                  />
                  Backroom-to-Shelf Pull Queue ({pulls.length})
                </h2>
                <p className="panel-desc">
                  SKUs running low on <span className="mono">SALES_FLOOR</span> with available{" "}
                  <span className="mono">BACKROOM</span> stock ready for 1-click replenishment.
                </p>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                disabled={busyAction !== null}
                onClick={() => void loadPulls()}
              >
                <RefreshCw size={13} aria-hidden="true" /> Refresh
              </button>
            </div>

            {pulls.length === 0 ? (
              <div className="banner banner-green">
                Sales floor shelves are well stocked relative to backroom reserves.
              </div>
            ) : (
              <div className="table-wrap" role="region" aria-label="Backroom to shelf pull queue" tabIndex={0}>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>SKU / Product</th>
                      <th className="text-right">Floor / Min</th>
                      <th className="text-right">Backroom</th>
                      <th className="text-right">Pull Qty</th>
                      <th className="text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pulls.map((pull) => {
                      const rawPullQty = pullQtyByProd[pull.productId] ?? String(pull.recommendedPullUnits);
                      return (
                        <tr key={pull.productId}>
                          <td>
                            <div style={{ fontWeight: 600 }}>{pull.name}</div>
                            <div className="mono" style={{ fontSize: 11.5, color: "var(--ink-muted)" }}>
                              {pull.sku} · Aisle {pull.aisleLocation}
                              {showCosts && typeof pull.avgCostCents === "number"
                                ? ` · ${formatMoney(pull.avgCostCents)}`
                                : ""}
                            </div>
                          </td>
                          <td className="text-right mono">
                            <span
                              className={`tag mono ${
                                pull.salesFloorUnits === 0 ? "tag-red" : "tag-amber"
                              }`}
                            >
                              {pull.salesFloorUnits} / {pull.minShelfUnits}
                            </span>
                          </td>
                          <td className="text-right mono" style={{ fontWeight: 700 }}>
                            {pull.backroomUnits}
                          </td>
                          <td className="text-right">
                            <input
                              type="number"
                              min={1}
                              max={pull.backroomUnits}
                              aria-label={`Restock pull units for ${pull.sku}`}
                              className="input mono"
                              style={{ width: 78, padding: "4px 8px", textAlign: "right" }}
                              value={rawPullQty}
                              onChange={(e) =>
                                setPullQtyByProd((prev) => ({
                                  ...prev,
                                  [pull.productId]: e.target.value,
                                }))
                              }
                              disabled={busyAction !== null}
                            />
                          </td>
                          <td className="text-right">
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              disabled={busyAction !== null}
                              onClick={() => void handleOneClickRestock(pull)}
                            >
                              <Send size={12} aria-hidden="true" />{" "}
                              {busyAction === `restock-${pull.productId}`
                                ? "Dispatching..."
                                : "Create & Dispatch Restock Transfer"}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Create Stock Transfer Form */}
          <section className="panel">
            <div className="panel-header">
              <div>
                <h2 className="panel-title">
                  <ArrowLeftRight
                    size={15}
                    aria-hidden="true"
                    style={{ verticalAlign: "middle", marginRight: 6, color: "var(--accent-primary-ink)" }}
                  />
                  Create Stock Transfer
                </h2>
                <p className="panel-desc">
                  Stage a draft inter-zone transfer (<span className="mono">Source → Destination</span>), then dispatch to debit source custody.
                </p>
              </div>
            </div>

            <div className="stack-md" style={{ gap: 12 }}>
              <div className="form-grid">
                <div className="field">
                  <label htmlFor="transfer-source-select">Source Location</label>
                  <select
                    id="transfer-source-select"
                    className="select"
                    value={sourceLocationId}
                    onChange={(e) => setSourceLocationId(e.target.value)}
                    disabled={busyAction !== null}
                  >
                    {activeLocations.length === 0 ? (
                      <option value="">Loading locations...</option>
                    ) : (
                      activeLocations.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.code} — {l.name}
                        </option>
                      ))
                    )}
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="transfer-destination-select">Destination Location</label>
                  <select
                    id="transfer-destination-select"
                    className="select"
                    value={destinationLocationId}
                    onChange={(e) => setDestinationLocationId(e.target.value)}
                    disabled={busyAction !== null}
                  >
                    {activeLocations.length === 0 ? (
                      <option value="">Loading locations...</option>
                    ) : (
                      activeLocations.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.code} — {l.name}
                        </option>
                      ))
                    )}
                  </select>
                </div>
              </div>

              <div className="field">
                <label htmlFor="transfer-sku-search">Search SKU or Product</label>
                <div className="search-box" style={{ maxWidth: "100%", marginBottom: 6 }}>
                  <Search size={14} className="search-icon" aria-hidden="true" />
                  <input
                    id="transfer-sku-search"
                    className="input"
                    placeholder="Search SKU, product name, or barcode..."
                    value={skuSearch}
                    onChange={(e) => setSkuSearch(e.target.value)}
                    disabled={busyAction !== null}
                  />
                </div>
                <select
                  id="transfer-product-select"
                  aria-label="Select SKU for transfer"
                  className="select"
                  value={selectedProductId}
                  onChange={(e) => setSelectedProductId(e.target.value)}
                  disabled={busyAction !== null}
                >
                  {productOptions.length === 0 ? (
                    <option value="">No matching SKUs</option>
                  ) : (
                    productOptions.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.sku} — {p.name}
                        {showCosts && typeof p.avgCostCents === "number"
                          ? ` (Cost ${formatMoney(p.avgCostCents)})`
                          : ""}
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div className="form-grid">
                <div className="field">
                  <label htmlFor="transfer-requested-units">Requested Units</label>
                  <input
                    id="transfer-requested-units"
                    type="number"
                    min={1}
                    className="input mono"
                    value={requestedUnitsInput}
                    onChange={(e) => setRequestedUnitsInput(e.target.value)}
                    disabled={busyAction !== null}
                  />
                </div>
                <div className="field">
                  <label htmlFor="transfer-notes-input">Notes (Optional)</label>
                  <input
                    id="transfer-notes-input"
                    className="input"
                    placeholder="Pallet tag, morning pull, quarantine reason..."
                    value={transferNotes}
                    onChange={(e) => setTransferNotes(e.target.value)}
                    disabled={busyAction !== null}
                  />
                </div>
              </div>

              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <button
                  id="transfer-add-line-btn"
                  type="button"
                  className="btn btn-sm"
                  disabled={busyAction !== null || !selectedProductId}
                  onClick={handleAddDraftLine}
                >
                  <Plus size={13} aria-hidden="true" /> Add Line
                </button>
                <button
                  id="transfer-create-submit-btn"
                  type="button"
                  className="btn btn-primary"
                  disabled={
                    busyAction !== null ||
                    !sourceLocationId ||
                    !destinationLocationId ||
                    (draftLines.length === 0 && !selectedProductId)
                  }
                  onClick={() => void handleCreateTransfer()}
                >
                  {busyAction === "create-transfer" ? "Creating Draft..." : "Create Draft Transfer"}
                </button>
              </div>

              {draftLines.length > 0 && (
                <div className="table-wrap" role="region" aria-label="Staged stock transfer lines" tabIndex={0}>
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>SKU / Product</th>
                        <th className="text-right">Requested Units</th>
                        <th>
                          <span className="sr-only">Remove</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {draftLines.map((dl) => (
                        <tr key={dl.productId}>
                          <td>
                            <div style={{ fontWeight: 600 }}>{dl.productName}</div>
                            <div className="mono" style={{ fontSize: 11.5, color: "var(--ink-muted)" }}>
                              {dl.sku}
                            </div>
                          </td>
                          <td className="text-right mono">{dl.requestedUnits} u</td>
                          <td className="text-right">
                            <button
                              type="button"
                              className="btn btn-sm"
                              aria-label={`Remove transfer line ${dl.sku}`}
                              onClick={() =>
                                setDraftLines((prev) =>
                                  prev.filter((item) => item.productId !== dl.productId)
                                )
                              }
                            >
                              <Trash2 size={12} aria-hidden="true" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      {/* Split Transfer Register + Detail / Discrepancy Hold Panel */}
      <div className="grid-asymmetric">
        <section className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">
                <Truck
                  size={15}
                  aria-hidden="true"
                  style={{ verticalAlign: "middle", marginRight: 6 }}
                />
                Stock Transfer Register ({transfers.length})
              </h2>
              <p className="panel-desc">
                Select a transfer to dispatch, blind-receive at destination, or resolve transit discrepancy holds.
              </p>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <select
                id="transfer-status-filter"
                aria-label="Filter stock transfers by status"
                className="select"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                <option value="all">All Statuses</option>
                <option value="draft">Draft</option>
                <option value="dispatched">Dispatched</option>
                <option value="discrepancy_hold">Discrepancy Hold</option>
                <option value="closed">Closed</option>
              </select>
              {showCosts && (
                <a
                  id="export-transfers-csv-link"
                  className="btn btn-sm"
                  href="/api/exports/stock-transfers.csv"
                  download={`supermarket-os-stock-transfers-${new Date().toISOString().slice(0, 10)}.csv`}
                >
                  <Download size={13} aria-hidden="true" /> Export CSV
                </a>
              )}
              <button
                type="button"
                className="btn btn-sm"
                disabled={loadingList}
                onClick={() => void refreshAll()}
              >
                <RefreshCw size={13} aria-hidden="true" /> Refresh
              </button>
            </div>
          </div>

          {loadingList && transfers.length === 0 ? (
            <div style={{ padding: "16px 0", color: "var(--ink-muted)" }}>
              Loading stock transfers...
            </div>
          ) : transfers.length === 0 ? (
            <div className="banner banner-amber">
              No stock transfers match the selected status filter.
            </div>
          ) : (
            <div className="table-wrap" role="region" aria-label="Stock transfer register" tabIndex={0}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Transfer #</th>
                    <th>Route</th>
                    <th>Status</th>
                    <th>Discrepancies</th>
                  </tr>
                </thead>
                <tbody>
                  {transfers.map((row) => {
                    const isSelected = row.id === selectedTransferId;
                    const badge = TRANSFER_STATUS_BADGE[row.status] ?? {
                      label: row.status,
                      cls: "tag-neutral",
                    };
                    return (
                      <tr
                        key={row.id}
                        style={{
                          cursor: "pointer",
                          background: isSelected ? "var(--accent-primary-soft)" : undefined,
                        }}
                        onClick={() => setSelectedTransferId(row.id)}
                      >
                        <td className="mono" style={{ fontWeight: 700 }}>
                          <button
                            type="button"
                            className="table-row-btn mono"
                            aria-pressed={isSelected}
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedTransferId(row.id);
                            }}
                          >
                            {row.transferNumber}
                          </button>
                          <div style={{ fontSize: 11, fontWeight: 500, color: "var(--ink-muted)" }}>
                            {row.createdBy}
                          </div>
                        </td>
                        <td>
                          <div className="mono" style={{ fontWeight: 600, fontSize: 12 }}>
                            {row.sourceLocationCode ?? "SRC"}{" "}
                            <ArrowRight
                              size={11}
                              aria-hidden="true"
                              style={{ verticalAlign: "middle" }}
                            />{" "}
                            {row.destinationLocationCode ?? "DST"}
                          </div>
                          {row.notes && (
                            <div style={{ fontSize: 11, color: "var(--ink-muted)" }}>
                              {row.notes}
                            </div>
                          )}
                        </td>
                        <td>
                          <span className={`tag ${badge.cls}`}>{badge.label}</span>
                        </td>
                        <td>
                          {row.discrepancyCount > 0 ? (
                            <span className="tag tag-red mono">
                              {row.discrepancyCount} hold
                              {showCosts && typeof row.shrinkExposureCents === "number"
                                ? ` (${formatMoney(row.shrinkExposureCents)})`
                                : ""}
                            </span>
                          ) : (
                            <span style={{ color: "var(--ink-muted)", fontSize: 12 }}>None</span>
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

        {/* Detail Panel */}
        <section className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">
                <ShieldAlert
                  size={15}
                  aria-hidden="true"
                  style={{ verticalAlign: "middle", marginRight: 6 }}
                />
                {trf
                  ? `${trf.transferNumber} — Custody & Receive Gate`
                  : "Transfer Custody & Discrepancy Detail"}
              </h2>
              <p className="panel-desc">
                {trf
                  ? `${trf.sourceLocationCode ?? trf.sourceLocationName ?? "Source"} → ${trf.destinationLocationCode ?? trf.destinationLocationName ?? "Destination"} · Created by ${trf.createdBy}`
                  : "Select a transfer from the register to dispatch, blind-receive, or resolve discrepancies."}
              </p>
            </div>
            {trf && (
              <span
                className={`tag ${(TRANSFER_STATUS_BADGE[trf.status] ?? { cls: "tag-neutral" }).cls}`}
              >
                {(TRANSFER_STATUS_BADGE[trf.status] ?? { label: trf.status }).label}
              </span>
            )}
          </div>

          {loadingDetail ? (
            <div style={{ padding: "16px 0", color: "var(--ink-muted)" }}>
              Loading transfer custody detail...
            </div>
          ) : !detail || !trf ? (
            <div style={{ padding: "12px 0", color: "var(--ink-muted)" }}>
              Select a stock transfer on the left to inspect its lines and transit status.
            </div>
          ) : (
            <div className="stack-md" style={{ gap: 14 }}>
              {trf.status === "discrepancy_hold" && (
                <div className="banner banner-red" role="alert">
                  <span>
                    <AlertOctagon
                      size={14}
                      aria-hidden="true"
                      style={{ verticalAlign: "middle", marginRight: 6 }}
                    />
                    <strong>Discrepancy Hold — Transfer Close Blocked:</strong>{" "}
                    {openDiscCount} unresolved transit variance(s) (
                    {Array.from(
                      new Set(
                        detail.discrepancies
                          .filter((d) => d.status === "open")
                          .map((d) => d.discrepancyType)
                      )
                    ).join(", ") || "variance"}
                    )
                    {showCosts && typeof trf.shrinkExposureCents === "number"
                      ? ` totaling ${formatMoney(trf.shrinkExposureCents)} shrink exposure`
                      : ""}
                    .
                  </span>
                </div>
              )}

              {trf.status === "closed" && (
                <div className="banner banner-green" role="status">
                  <span>
                    <strong>Transfer Closed:</strong> Custody reconciled
                    {trf.closedBy ? ` · Closed by ${trf.closedBy}` : ""}.
                  </span>
                </div>
              )}

              {/* Custody Timeline & Exposure Summary */}
              <div className="totals-box">
                <div className="total-row">
                  <span>Route</span>
                  <span className="mono">
                    {trf.sourceLocationCode ?? "SRC"} → {trf.destinationLocationCode ?? "DST"}
                  </span>
                </div>
                {trf.dispatchedBy && (
                  <div className="total-row">
                    <span>Dispatched By</span>
                    <span>{trf.dispatchedBy}</span>
                  </div>
                )}
                {trf.receivedBy && (
                  <div className="total-row">
                    <span>Received By</span>
                    <span>{trf.receivedBy}</span>
                  </div>
                )}
                {showCosts && (
                  <div className="total-row">
                    <span>Open Transit Shrink Exposure</span>
                    <span
                      className="mono"
                      style={{
                        color:
                          (trf.shrinkExposureCents ?? 0) > 0
                            ? "var(--accent-crimson)"
                            : "var(--ink-secondary)",
                        fontWeight: 700,
                      }}
                    >
                      {formatMoney(trf.shrinkExposureCents ?? 0)}
                    </span>
                  </div>
                )}
              </div>

              {/* Dispatched: Blind Receive Form for Ops / Clerk */}
              {trf.status === "dispatched" && canCreateOrReceive ? (
                <div className="triage-box stack-sm" style={{ gap: 10 }}>
                  <strong style={{ fontSize: 13 }}>
                    {isStockClerk
                      ? "Blind Receiving Count (Expected Quantities Hidden)"
                      : "Receive In-Transit Transfer"}
                  </strong>
                  {isStockClerk && (
                    <div className="banner banner-amber" style={{ fontSize: 12 }}>
                      Count physical good units and damaged units independently. Expected{" "}
                      <span className="mono">dispatchedUnits</span> and unit costs are hidden for blind verification.
                    </div>
                  )}

                  <div className="table-wrap" role="region" aria-label="Blind receive transfer lines" tabIndex={0}>
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Product</th>
                          {!isStockClerk && <th className="text-right">Dispatched</th>}
                          <th className="text-right">Received Good</th>
                          <th className="text-right">Damaged</th>
                          {showCosts && <th className="text-right">Unit Cost</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {detail.lines.map((line) => (
                          <tr key={line.id}>
                            <td>
                              <div style={{ fontWeight: 600 }}>{line.productName}</div>
                              <div className="mono" style={{ fontSize: 11.5, color: "var(--ink-muted)" }}>
                                {line.sku}
                              </div>
                            </td>
                            {!isStockClerk && (
                              <td className="text-right mono">
                                {line.dispatchedUnits ?? line.requestedUnits} u
                              </td>
                            )}
                            <td className="text-right">
                              <input
                                id={`receive-units-${line.productId}`}
                                aria-label={`Received units for ${line.sku}`}
                                type="number"
                                min={0}
                                className="input mono"
                                style={{ width: 92, padding: "4px 8px", textAlign: "right" }}
                                placeholder="Count"
                                value={receiveUnitsByProd[line.productId] ?? ""}
                                onChange={(e) =>
                                  setReceiveUnitsByProd((prev) => ({
                                    ...prev,
                                    [line.productId]: e.target.value,
                                  }))
                                }
                                disabled={busyAction !== null}
                              />
                            </td>
                            <td className="text-right">
                              <input
                                id={`damaged-units-${line.productId}`}
                                aria-label={`Damaged units for ${line.sku}`}
                                type="number"
                                min={0}
                                className="input mono"
                                style={{ width: 82, padding: "4px 8px", textAlign: "right" }}
                                value={damagedUnitsByProd[line.productId] ?? "0"}
                                onChange={(e) =>
                                  setDamagedUnitsByProd((prev) => ({
                                    ...prev,
                                    [line.productId]: e.target.value,
                                  }))
                                }
                                disabled={busyAction !== null}
                              />
                            </td>
                            {showCosts && (
                              <td className="text-right mono">
                                {typeof line.unitCostCents === "number"
                                  ? formatMoney(line.unitCostCents)
                                  : "—"}
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="field">
                    <label htmlFor="transfer-receive-notes">Receiving Notes (Optional)</label>
                    <input
                      id="transfer-receive-notes"
                      className="input"
                      placeholder="Carton seal condition, missing tote note..."
                      value={receiveNotes}
                      onChange={(e) => setReceiveNotes(e.target.value)}
                      disabled={busyAction !== null}
                    />
                  </div>

                  <div>
                    <button
                      id="transfer-receive-submit-btn"
                      type="button"
                      className="btn btn-primary"
                      disabled={busyAction !== null}
                      onClick={() => void handleReceiveTransfer(detail)}
                    >
                      <CheckCircle2 size={14} aria-hidden="true" />{" "}
                      {busyAction === "receive" ? "Recording Receipt..." : "Submit Blind Receive"}
                    </button>
                  </div>
                </div>
              ) : (
                /* Lines table for draft, discrepancy_hold, closed, or read-only accountant */
                <div>
                  <h3 style={{ fontSize: 13, margin: "0 0 8px" }}>
                    Transfer Lines ({detail.lines.length})
                  </h3>
                  <div className="table-wrap" role="region" aria-label="Transfer lines detail" tabIndex={0}>
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Product</th>
                          <th className="text-right">Requested</th>
                          {!(isStockClerk && trf.status === "dispatched") && (
                            <th className="text-right">Dispatched</th>
                          )}
                          <th className="text-right">Received</th>
                          <th className="text-right">Damaged</th>
                          {showCosts && <th className="text-right">Unit Cost</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {detail.lines.map((line) => (
                          <tr key={line.id}>
                            <td>
                              <div style={{ fontWeight: 600 }}>{line.productName}</div>
                              <div className="mono" style={{ fontSize: 11.5, color: "var(--ink-muted)" }}>
                                {line.sku}
                              </div>
                            </td>
                            <td className="text-right mono">{line.requestedUnits} u</td>
                            {!(isStockClerk && trf.status === "dispatched") && (
                              <td className="text-right mono">
                                {typeof line.dispatchedUnits === "number"
                                  ? `${line.dispatchedUnits} u`
                                  : "—"}
                              </td>
                            )}
                            <td className="text-right mono">{line.receivedUnits} u</td>
                            <td className="text-right mono">{line.damagedUnits} u</td>
                            {showCosts && (
                              <td className="text-right mono">
                                {typeof line.unitCostCents === "number"
                                  ? formatMoney(line.unitCostCents)
                                  : "—"}
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Draft Action: Dispatch Transfer */}
              {trf.status === "draft" && canCreateOrReceive && (
                <div>
                  <button
                    id="transfer-dispatch-btn"
                    type="button"
                    className="btn btn-primary"
                    disabled={busyAction !== null}
                    onClick={() => void handleDispatchTransfer(trf.id)}
                  >
                    <Send size={13} aria-hidden="true" />{" "}
                    {busyAction === "dispatch" ? "Dispatching..." : "Dispatch Transfer"}
                  </button>
                </div>
              )}

              {/* Transit Discrepancies List & Resolution Actions */}
              {detail.discrepancies.length > 0 && (
                <div className="stack-sm" style={{ gap: 10 }}>
                  <h3 style={{ fontSize: 13, margin: 0 }}>
                    Transit Discrepancies ({detail.discrepancies.length})
                  </h3>
                  {detail.discrepancies.map((disc) => {
                    const isOpen = disc.status === "open";
                    const statusMeta = DISCREPANCY_STATUS_BADGE[disc.status] ?? {
                      label: disc.status,
                      cls: "tag-neutral",
                    };
                    return (
                      <div key={disc.id} className="triage-box stack-sm" style={{ gap: 8 }}>
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            gap: 8,
                            flexWrap: "wrap",
                          }}
                        >
                          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                            <span className="tag tag-red mono">
                              {disc.discrepancyType}
                            </span>
                            <span className={`tag ${statusMeta.cls}`}>{statusMeta.label}</span>
                            {disc.sku && (
                              <span className="mono" style={{ fontSize: 11.5, color: "var(--ink-muted)" }}>
                                {disc.sku}
                              </span>
                            )}
                          </div>
                          <span className="mono" style={{ fontWeight: 700, fontSize: 12.5 }}>
                            Variance: {disc.varianceUnits} u
                            {showCosts && typeof disc.exposureCents === "number"
                              ? ` · Exposure: ${formatMoney(disc.exposureCents)}`
                              : ""}
                          </span>
                        </div>

                        <div style={{ fontSize: 12.5 }}>{disc.message}</div>

                        {(disc.resolutionNote || disc.resolvedBy) && (
                          <div style={{ fontSize: 11.5, color: "var(--ink-muted)" }}>
                            {disc.resolutionNote ? `${disc.resolutionNote} ` : ""}
                            {disc.resolvedBy ? `(${disc.resolvedBy})` : ""}
                          </div>
                        )}

                        {isOpen && canResolveHold && (
                          <div className="stack-sm" style={{ gap: 8, paddingTop: 4 }}>
                            <div className="field">
                              <label htmlFor={`transfer-disc-note-${disc.id}`}>
                                Resolution Note (at least 5 characters)
                              </label>
                              <input
                                id={`transfer-disc-note-${disc.id}`}
                                className="input"
                                placeholder="e.g. Found missing tote in backroom staging..."
                                value={resolutionNotesByDisc[disc.id] ?? ""}
                                onChange={(e) =>
                                  setResolutionNotesByDisc((prev) => ({
                                    ...prev,
                                    [disc.id]: e.target.value,
                                  }))
                                }
                                disabled={busyAction !== null}
                              />
                            </div>
                            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                              {disc.discrepancyType !== "over_received_in_transit" && (
                                <>
                                  <button
                                    type="button"
                                    className="btn btn-primary btn-sm"
                                    disabled={busyAction !== null}
                                    onClick={() =>
                                      void handleResolveDiscrepancy(disc, "found_and_received")
                                    }
                                  >
                                    Found &amp; Received
                                  </button>
                                  <ConfirmActionButton
                                    label="Write Off Transit Shrink"
                                    confirmLabel="Confirm Write Off"
                                    className="btn btn-danger btn-sm"
                                    confirmClassName="btn btn-danger btn-sm"
                                    disabled={busyAction !== null}
                                    onConfirm={() =>
                                      handleResolveDiscrepancy(
                                        disc,
                                        "written_off_transit_shrink"
                                      )
                                    }
                                  />
                                </>
                              )}
                              {disc.discrepancyType === "over_received_in_transit" && (
                                <button
                                  type="button"
                                  className="btn btn-primary btn-sm"
                                  disabled={busyAction !== null}
                                  onClick={() =>
                                    void handleResolveDiscrepancy(disc, "recounted")
                                  }
                                >
                                  Confirm Recount
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Transfer Close Gate */}
              {isHoldStatus && (
                <div className="triage-box stack-sm" style={{ gap: 8 }}>
                  <strong style={{ fontSize: 13 }}>Transfer Closeout Gate</strong>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                    {hasOpenDiscrepancies ? (
                      <button
                        id="transfer-close-locked-btn"
                        type="button"
                        className="btn btn-sm"
                        disabled
                        aria-disabled="true"
                      >
                        <Lock size={13} aria-hidden="true" /> Transfer Close Blocked — Resolve
                        Transit Discrepancies
                      </button>
                    ) : canResolveHold ? (
                      <button
                        id="transfer-close-btn"
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={busyAction !== null}
                        onClick={() => void handleCloseTransfer(trf.id)}
                      >
                        <CheckCircle2 size={13} aria-hidden="true" />{" "}
                        {busyAction === "close" ? "Closing..." : "Close Transfer"}
                      </button>
                    ) : (
                      <span className="tag tag-amber">
                        Discrepancies resolved — awaiting Owner / Manager closeout
                      </span>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
