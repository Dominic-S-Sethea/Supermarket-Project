import type {
  InventoryLocationDto,
  LowStockAlertDto,
  PosConnectorDto,
  PosSyncEventDto,
} from "@supermarket/shared/dtos";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LowStockAlertsTab } from "../components/LowStockAlertsTab";
import { PosConnectorsTab } from "../components/PosConnectorsTab";
import { OperationsView } from "../views/OperationsView";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeAlert(overrides: Partial<LowStockAlertDto> = {}): LowStockAlertDto {
  return {
    id: "alert-1",
    productId: "prod-1",
    sku: "WTR-500",
    productName: "PureSpring Mineral Water 500ml",
    unitMode: "each",
    supplierId: "sup-1",
    supplierName: "PureSpring Beverage Co.",
    linkedPoId: null,
    linkedPoNumber: null,
    severity: "critical",
    status: "open",
    currentStockUnits: 4,
    reorderPointUnits: 15,
    targetStockUnits: 48,
    suggestedOrderCases: 2,
    estimatedOrderCostCents: 4800,
    triggerSource: "external_pos",
    triggerRef: "EXT-101",
    acknowledgedBy: null,
    resolvedAt: null,
    createdAt: "2026-12-04T06:00:00.000Z",
    updatedAt: "2026-12-04T06:05:00.000Z",
    ...overrides,
  };
}

function makeLocations(): InventoryLocationDto[] {
  return [
    {
      id: "loc-floor",
      code: "SALES_FLOOR",
      name: "Sales Floor Shelves",
      locationType: "sales_floor",
      isPosSelling: true,
      active: true,
      createdAt: "2026-12-03T08:00:00.000Z",
    },
  ];
}

describe("Wave 3 UI: LowStockAlertsTab & PosConnectorsTab", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/");
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("LowStockAlertsTab selects open alerts, creates supplier-grouped Purchase Orders, and navigates on PO badge click", async () => {
    let alertsState: LowStockAlertDto[] = [
      makeAlert({
        id: "alert-1",
        productId: "prod-1",
        sku: "WTR-500",
        severity: "critical",
        estimatedOrderCostCents: 4800,
      }),
      makeAlert({
        id: "alert-2",
        productId: "prod-2",
        sku: "MILK-1L",
        productName: "MeadowGold Whole Milk 1L",
        severity: "out_of_stock",
        currentStockUnits: 0,
        reorderPointUnits: 20,
        suggestedOrderCases: 3,
        estimatedOrderCostCents: 7200,
      }),
    ];

    let postedAlertIds: string[] = [];

    const buildResponse = () => ({
      summary: {
        activeCount: alertsState.length,
        openCount: alertsState.filter((a) => a.status === "open").length,
        acknowledgedCount: 0,
        poCreatedCount: alertsState.filter((a) => a.status === "po_created").length,
        outOfStockCount: alertsState.filter((a) => a.severity === "out_of_stock").length,
        criticalCount: alertsState.filter((a) => a.severity === "critical").length,
        lowCount: alertsState.filter((a) => a.severity === "low").length,
        totalEstimatedReorderCents: alertsState.reduce(
          (sum, a) => sum + (a.estimatedOrderCostCents ?? 0),
          0
        ),
      },
      alerts: alertsState,
      groupedBySupplier: [
        {
          supplierId: "sup-1",
          supplierName: "PureSpring Beverage Co.",
          supplierCode: "PURESPRING",
          alertCount: alertsState.length,
          totalSuggestedCases: 5,
          totalEstimatedCostCents: 12_000,
        },
      ],
    });

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "/api/inventory/low-stock-alerts/create-pos" && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as { alertIds: string[] };
        postedAlertIds = body.alertIds;
        alertsState = alertsState.map((a) => ({
          ...a,
          status: "po_created",
          linkedPoId: "po-bulk-1",
          linkedPoNumber: "PO-20261204-7777",
        }));
        return jsonResponse(
          {
            createdOrders: [
              {
                poId: "po-bulk-1",
                poNumber: "PO-20261204-7777",
                supplierId: "sup-1",
                supplierName: "PureSpring Beverage Co.",
                lineCount: 2,
                totalCases: 5,
                estimatedCostCents: 12_000,
              },
            ],
            updatedAlertIds: postedAlertIds,
          },
          201
        );
      }
      if (url.startsWith("/api/inventory/low-stock-alerts")) {
        return jsonResponse(buildResponse());
      }
      return jsonResponse({}, 404);
    });

    const onFeedback = vi.fn<(msg: string) => void>();
    const onError = vi.fn<(msg: string) => void>();
    const onCountsChanged = vi.fn<() => void>();
    const onOpenPurchaseOrders = vi.fn<() => void>();

    render(
      <LowStockAlertsTab
        userRole="manager"
        onFeedback={onFeedback}
        onError={onError}
        onCountsChanged={onCountsChanged}
        onOpenPurchaseOrders={onOpenPurchaseOrders}
      />
    );

    await waitFor(() => {
      const queue = screen.getByRole("region", { name: /Low-stock reorder queue/i });
      expect(within(queue).getByText(/WTR-500/)).toBeInTheDocument();
      expect(within(queue).getByText(/MILK-1L/)).toBeInTheDocument();
    });

    expect(
      within(screen.getByText("Est. Reorder Spend").closest(".kpi-tile")!).getByText("$120.00")
    ).toBeInTheDocument();
    expect(document.getElementById("export-low-stock-csv-link")).not.toBeNull();

    const createPosBtn = screen.getByRole("button", {
      name: /Create Supplier PO\(s\) for Selected/i,
    });
    expect(createPosBtn).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: /Select All Open \(2\)/i }));
    expect(createPosBtn).toBeEnabled();

    fireEvent.click(createPosBtn);
    await waitFor(() => {
      expect(postedAlertIds).toEqual(["alert-1", "alert-2"]);
      expect(onCountsChanged).toHaveBeenCalledTimes(1);
      expect(onFeedback).toHaveBeenCalledWith(
        expect.stringContaining("PO-20261204-7777")
      );
    });

    const poBadges = await screen.findAllByRole("button", { name: /PO-20261204-7777/i });
    expect(poBadges.length).toBeGreaterThanOrEqual(1);
    fireEvent.click(poBadges[0]);
    expect(onOpenPurchaseOrders).toHaveBeenCalledTimes(1);
  });

  it("LowStockAlertsTab hides order actions and redacts all cost fields for stock_clerk", async () => {
    const clerkAlert = makeAlert({
      estimatedOrderCostCents: null,
    });

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.startsWith("/api/inventory/low-stock-alerts")) {
        return jsonResponse({
          summary: {
            activeCount: 1,
            openCount: 1,
            acknowledgedCount: 0,
            poCreatedCount: 0,
            outOfStockCount: 0,
            criticalCount: 1,
            lowCount: 0,
            totalEstimatedReorderCents: null,
          },
          alerts: [clerkAlert],
          groupedBySupplier: [
            {
              supplierId: "sup-1",
              supplierName: "PureSpring Beverage Co.",
              supplierCode: "PURESPRING",
              alertCount: 1,
              totalSuggestedCases: 2,
              totalEstimatedCostCents: null,
            },
          ],
        });
      }
      return jsonResponse({}, 404);
    });

    const { container } = render(
      <LowStockAlertsTab
        userRole="stock_clerk"
        onFeedback={vi.fn()}
        onError={vi.fn()}
      />
    );

    await waitFor(() => {
      const queue = screen.getByRole("region", { name: /Low-stock reorder queue/i });
      expect(within(queue).getByText(/WTR-500/)).toBeInTheDocument();
      expect(within(queue).getByText("Critical")).toBeInTheDocument();
    });

    expect(screen.queryByText(/Est\. Reorder Spend/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/^Est\. Cost$/i)).not.toBeInTheDocument();
    expect(document.getElementById("low-stock-create-pos-btn")).toBeNull();
    expect(document.getElementById("low-stock-select-all-open-btn")).toBeNull();
    expect(document.getElementById("low-stock-scan-btn")).toBeNull();
    expect(document.getElementById("export-low-stock-csv-link")).toBeNull();
    expect(screen.queryByRole("button", { name: /Edit ROP/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Acknowledge/i })).not.toBeInTheDocument();
    expect(container.textContent).not.toMatch(/\$\d/);
  });

  it("LowStockAlertsTab streams SSE stock_updated and low_stock_alert frames into the Live Stock Feed", async () => {
    const listeners = new Map<string, ((evt: Event) => void)[]>();
    const closeSpy = vi.fn();

    class FakeEventSource {
      readonly url: string;
      constructor(url: string) {
        this.url = url;
      }
      addEventListener(type: string, cb: EventListenerOrEventListenerObject) {
        if (typeof cb === "function") {
          const list = listeners.get(type) ?? [];
          list.push(cb);
          listeners.set(type, list);
        }
      }
      removeEventListener() {}
      close() {
        closeSpy();
      }
    }

    const originalEventSource = globalThis.EventSource;
    Object.defineProperty(globalThis, "EventSource", {
      configurable: true,
      writable: true,
      value: FakeEventSource,
    });

    try {
      let fetchCalls = 0;
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = String(input);
        if (url.startsWith("/api/inventory/low-stock-alerts")) {
          fetchCalls += 1;
          return jsonResponse({ alerts: [makeAlert()] });
        }
        return jsonResponse({}, 404);
      });

      const onCountsChanged = vi.fn<() => void>();
      const { unmount } = render(
        <LowStockAlertsTab
          userRole="manager"
          onFeedback={vi.fn()}
          onError={vi.fn()}
          onCountsChanged={onCountsChanged}
        />
      );

      await waitFor(() => {
        const queue = screen.getByRole("region", { name: /Low-stock reorder queue/i });
        expect(within(queue).getByText(/WTR-500/)).toBeInTheDocument();
      });

      const emitSse = (type: string, payload: unknown) => {
        const evt = new MessageEvent(type, { data: JSON.stringify(payload) });
        for (const cb of listeners.get(type) ?? []) {
          cb(evt);
        }
      };

      emitSse("connected", { ok: true });
      emitSse("stock_updated", {
        productId: "prod-1",
        sku: "WTR-500",
        productName: "PureSpring Mineral Water 500ml",
        unitMode: "each",
        qtyDelta: -3,
        newStockUnits: 9,
        reorderPointUnits: 15,
        locationId: "loc-floor",
        locationCode: "SALES_FLOOR",
        triggerSource: "external_pos",
        triggerRef: "EXT-SSE-99",
        timestamp: "2026-12-04T07:00:00.000Z",
      });
      emitSse("low_stock_alert", {
        alertId: "alert-1",
        productId: "prod-1",
        sku: "WTR-500",
        productName: "PureSpring Mineral Water 500ml",
        severity: "critical",
        status: "open",
        currentStockUnits: 9,
        reorderPointUnits: 15,
        suggestedOrderCases: 2,
        estimatedOrderCostCents: 4800,
        triggerSource: "external_pos",
        triggerRef: "EXT-SSE-99",
        timestamp: "2026-12-04T07:00:01.000Z",
      });

      await waitFor(() => {
        expect(document.getElementById("low-stock-sse-status")?.textContent).toBe("SSE Live");
        const feedRegion = screen.getByRole("region", {
          name: /Live operating-hours POS stock feed/i,
        });
        expect(within(feedRegion).getByText("Low-Stock Trigger")).toBeInTheDocument();
        expect(within(feedRegion).getByText("Stock Update")).toBeInTheDocument();
      });
      expect(onCountsChanged).toHaveBeenCalledTimes(1);
      expect(fetchCalls).toBeGreaterThanOrEqual(2);

      unmount();
      expect(closeSpy).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(globalThis, "EventSource", {
        configurable: true,
        writable: true,
        value: originalEventSource,
      });
    }
  });

  it("PosConnectorsTab issues a one-time API key banner and replays dead-letter sync events", async () => {
    const connectorsState: PosConnectorDto[] = [
      {
        id: "conn-1",
        name: "Express Lane 1",
        code: "LANE_01",
        provider: "square",
        status: "active",
        health: "online",
        apiKeyPrefix: "pos_live_aaaabbbb",
        locationId: "loc-floor",
        locationCode: "SALES_FLOOR",
        locationName: "Sales Floor Shelves",
        lastHeartbeatAt: "2026-12-04T07:00:00.000Z",
        lastSaleAt: "2026-12-04T07:00:00.000Z",
        totalEventsIngested: 12,
        failedEventsCount: 1,
        createdBy: "Sarah Jenkins (Manager)",
        createdAt: "2026-12-04T06:00:00.000Z",
        updatedAt: "2026-12-04T07:00:00.000Z",
      },
    ];

    const eventsState: PosSyncEventDto[] = [
      {
        id: "evt-dead-1",
        connectorId: "conn-1",
        connectorCode: "LANE_01",
        connectorName: "Express Lane 1",
        externalReceiptId: "SQ-DEAD-999",
        eventType: "sale",
        registerCode: "REG-SQ-1",
        status: "dead_letter",
        linesCount: 1,
        totalUnitsDelta: 0,
        lowStockAlertsTriggered: 0,
        errorMessage: "Unknown barcode 9999999999988",
        processedAt: null,
        createdAt: "2026-12-04T07:01:00.000Z",
      },
    ];

    let postedCreateBody: Record<string, unknown> | null = null;
    let replayCalled = false;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "/api/locations") {
        return jsonResponse({ locations: makeLocations() });
      }
      if (url.startsWith("/api/products")) {
        return jsonResponse({ items: [] });
      }
      if (url === "/api/pos-connectors" && init?.method === "POST") {
        postedCreateBody = JSON.parse(String(init.body)) as Record<string, unknown>;
        const createdConn: PosConnectorDto = {
          id: "conn-2",
          name: String(postedCreateBody.name),
          code: String(postedCreateBody.code),
          provider: "loyverse",
          status: "active",
          health: "idle",
          apiKeyPrefix: "pos_live_987654",
          locationId: "loc-floor",
          locationCode: "SALES_FLOOR",
          locationName: "Sales Floor Shelves",
          lastHeartbeatAt: null,
          lastSaleAt: null,
          totalEventsIngested: 0,
          failedEventsCount: 0,
          createdBy: "Sarah Jenkins (Manager)",
          createdAt: "2026-12-04T07:02:00.000Z",
          updatedAt: "2026-12-04T07:02:00.000Z",
        };
        connectorsState.unshift(createdConn);
        return jsonResponse(
          {
            connector: createdConn,
            apiKey: "pos_live_987654fedcba0123456789abcdef0123456789abcdef",
          },
          201
        );
      }
      if (url === "/api/pos-connectors/events/evt-dead-1/replay" && init?.method === "POST") {
        replayCalled = true;
        eventsState[0] = {
          ...eventsState[0],
          status: "processed",
          totalUnitsDelta: -2,
          lowStockAlertsTriggered: 1,
          errorMessage: null,
          processedAt: "2026-12-04T07:05:00.000Z",
        };
        return jsonResponse({
          outcome: "processed",
          externalReceiptId: "SQ-DEAD-999",
          totalUnitsDelta: -2,
          lowStockAlertsTriggered: 1,
        });
      }
      if (url === "/api/pos-connectors") {
        return jsonResponse({
          connectors: [...connectorsState],
          recentEvents: [...eventsState],
        });
      }
      return jsonResponse({}, 404);
    });

    const onFeedback = vi.fn<(msg: string) => void>();
    render(<PosConnectorsTab userRole="manager" onFeedback={onFeedback} onError={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText("SQ-DEAD-999")).toBeInTheDocument();
      expect(screen.getByText("Unknown barcode 9999999999988")).toBeInTheDocument();
    });

    // 1. Register new connector and verify one-time plaintext API key banner
    fireEvent.change(screen.getByLabelText(/Terminal \/ Lane Name/i), {
      target: { value: "Bakery Counter POS" },
    });
    fireEvent.change(screen.getByLabelText(/Connector Code/i), {
      target: { value: "bakery-pos-01" },
    });
    fireEvent.change(screen.getByLabelText(/POS Provider/i), {
      target: { value: "loyverse" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Issue POS Connector Key/i }));

    await waitFor(() => {
      const banner = document.getElementById("pos-connector-issued-key-banner");
      expect(banner).not.toBeNull();
      expect(document.getElementById("pos-connector-issued-key-value")?.textContent).toBe(
        "pos_live_987654fedcba0123456789abcdef0123456789abcdef"
      );
    });
    expect(postedCreateBody).toMatchObject({
      name: "Bakery Counter POS",
      code: "BAKERY-POS-01",
      provider: "loyverse",
    });

    // 2. Replay dead-letter event -> status flips to processed
    const replayBtn = document.getElementById("replay-pos-event-evt-dead-1")!;
    expect(replayBtn).toBeInTheDocument();
    fireEvent.click(replayBtn);

    await waitFor(() => {
      expect(replayCalled).toBe(true);
      expect(document.getElementById("replay-pos-event-evt-dead-1")).toBeNull();
      expect(onFeedback).toHaveBeenCalledWith(expect.stringContaining("Replayed receipt SQ-DEAD-999"));
    });
  });

  it("OperationsView mounts Low-Stock Alerts tab cleanly for accountant without fetching forbidden inventory routes", async () => {
    window.history.replaceState(null, "", "/?sub=low-stock");
    const calledUrls: string[] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      calledUrls.push(url);
      if (url.startsWith("/api/inventory/low-stock-alerts")) {
        return jsonResponse({ alerts: [] });
      }
      return jsonResponse({}, 404);
    });

    render(
      <OperationsView
        suppliers={[{ id: "sup-1", name: "PureSpring Beverage Co." }]}
        userRole="accountant"
      />
    );

    const tab = await screen.findByRole("tab", { name: /Low-Stock Alerts/i });
    expect(tab).toHaveAttribute("aria-selected", "true");
    await waitFor(() => {
      expect(screen.getByText(/Live Operating-Hours POS Stock Feed/i)).toBeInTheDocument();
    });

    expect(calledUrls.some((u) => u.includes("/api/inventory/expiry-alerts"))).toBe(false);
    expect(calledUrls.some((u) => u.includes("/api/inventory/margin-alerts"))).toBe(false);
    expect(calledUrls.some((u) => u.includes("/api/products"))).toBe(false);
  });
});
