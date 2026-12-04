import type {
  FiscalChainVerificationDto,
  FiscalJournalEntryDto,
  InventoryLocationDto,
  StockTransferDetailDto,
  StockTransferDiscrepancyDto,
  StockTransferSummaryDto,
  StoredValueAccountDto,
  StoredValueLedgerEntryDto,
} from "@supermarket/shared/dtos";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FiscalJournalTab } from "../components/FiscalJournalTab";
import { LocationsTransfersTab } from "../components/LocationsTransfersTab";
import { StoredValueTab } from "../components/StoredValueTab";
import { OperationsView } from "../views/OperationsView";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeFiscalEntries(): FiscalJournalEntryDto[] {
  return [
    {
      id: "fj-2",
      registerCode: "REG-01",
      fiscalSeq: 2,
      saleId: "sale-2",
      receiptNo: "POS-20261203-0002",
      kind: "void",
      originalSaleId: "sale-1",
      subtotalCents: -1250,
      discountCents: 0,
      taxCents: 0,
      totalCents: -1250,
      soldAt: "2026-12-03T10:15:00.000Z",
      storeTaxId: "TAX-POS-01",
      prevEntryHash: "a1b2c3d4e5f67890123456789012345678901234567890123456789012345678",
      entryHash: "b2c3d4e5f6789012345678901234567890123456789012345678901234567890",
      fiscalSignature: "sig2222222222222222222222222222222222222222222222222222222222222",
      fiscalSignatureShort: "sig222222222",
      createdAt: "2026-12-03T10:15:00.000Z",
    },
    {
      id: "fj-1",
      registerCode: "REG-01",
      fiscalSeq: 1,
      saleId: "sale-1",
      receiptNo: "POS-20261203-0001",
      kind: "sale",
      originalSaleId: null,
      subtotalCents: 1250,
      discountCents: 0,
      taxCents: 0,
      totalCents: 1250,
      soldAt: "2026-12-03T10:00:00.000Z",
      storeTaxId: "TAX-POS-01",
      prevEntryHash: "GENESIS",
      entryHash: "a1b2c3d4e5f67890123456789012345678901234567890123456789012345678",
      fiscalSignature: "sig1111111111111111111111111111111111111111111111111111111111111",
      fiscalSignatureShort: "sig111111111",
      createdAt: "2026-12-03T10:00:00.000Z",
    },
  ];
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
      skuCount: 1,
      totalUnits: 10,
      totalValueCents: 1000,
      createdAt: "2026-12-03T08:00:00.000Z",
    },
    {
      id: "loc-back",
      code: "BACKROOM",
      name: "Backroom Reserve",
      locationType: "backroom",
      isPosSelling: false,
      active: true,
      skuCount: 1,
      totalUnits: 100,
      totalValueCents: 10_000,
      createdAt: "2026-12-03T08:00:00.000Z",
    },
  ];
}

function makeHoldTransferDetail(): StockTransferDetailDto {
  const transfer: StockTransferSummaryDto = {
    id: "trf-1",
    transferNumber: "TRF-20261203-0001",
    sourceLocationId: "loc-back",
    sourceLocationCode: "BACKROOM",
    sourceLocationName: "Backroom Reserve",
    destinationLocationId: "loc-floor",
    destinationLocationCode: "SALES_FLOOR",
    destinationLocationName: "Sales Floor Shelves",
    status: "discrepancy_hold",
    discrepancyCount: 1,
    shrinkExposureCents: 1000,
    notes: "Morning shelf restock",
    createdBy: "Sarah Jenkins (Manager)",
    dispatchedBy: "Marcus Chen (Stock Clerk)",
    dispatchedAt: "2026-12-03T09:00:00.000Z",
    receivedBy: "Marcus Chen (Stock Clerk)",
    receivedAt: "2026-12-03T09:30:00.000Z",
    closedBy: null,
    closedAt: null,
    createdAt: "2026-12-03T08:55:00.000Z",
  };
  const discrepancy: StockTransferDiscrepancyDto = {
    id: "td-1",
    transferId: "trf-1",
    transferLineId: "tl-1",
    productId: "prod-1",
    sku: "WTR-500",
    productName: "PureSpring Mineral Water 500ml",
    discrepancyType: "short_in_transit",
    varianceUnits: 10,
    unitCostCents: 100,
    exposureCents: 1000,
    status: "open",
    message: "WTR-500: 100 dispatched, 90 good + 0 damaged accounted; 10 units missing in transit.",
    resolutionNote: null,
    resolvedBy: null,
    resolvedAt: null,
    createdAt: "2026-12-03T09:30:00.000Z",
  };
  return {
    transfer,
    lines: [
      {
        id: "tl-1",
        transferId: "trf-1",
        productId: "prod-1",
        sku: "WTR-500",
        productName: "PureSpring Mineral Water 500ml",
        unitMode: "each",
        requestedUnits: 100,
        dispatchedUnits: 100,
        receivedUnits: 90,
        damagedUnits: 0,
        unitCostCents: 100,
      },
    ],
    discrepancies: [discrepancy],
  };
}

describe("Wave 2 UI components: Fiscal Hash Chain, Stored-Value Ledger & Stock Transfers", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/");
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("FiscalJournalTab renders journal entries and displays INTACT then TAMPER ALERT banners on verification", async () => {
    const entries = makeFiscalEntries();
    let verifyResponse: FiscalChainVerificationDto = {
      valid: true,
      registersChecked: 1,
      totalEntries: 2,
      brokenRegisters: [],
    };

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.startsWith("/api/fiscal/journal")) {
        return jsonResponse({ entries, registers: ["REG-01"] });
      }
      if (url.startsWith("/api/fiscal/verify")) {
        return jsonResponse(verifyResponse);
      }
      return jsonResponse({}, 404);
    });

    const onFeedback = vi.fn<(msg: string) => void>();
    const onError = vi.fn<(msg: string) => void>();
    render(<FiscalJournalTab onFeedback={onFeedback} onError={onError} />);

    await waitFor(() => {
      expect(screen.getByText("POS-20261203-0001")).toBeInTheDocument();
      expect(screen.getByText("POS-20261203-0002")).toBeInTheDocument();
    });
    expect(screen.getByText("Tamper-Evident POS Fiscal Hash Chain (2)")).toBeInTheDocument();
    expect(screen.getByText("GENESIS")).toBeInTheDocument();
    expect(screen.getByText("Not Checked")).toBeInTheDocument();

    // 1. Clean chain check -> green INTACT banner
    const verifyBtn = screen.getByRole("button", { name: /Verify Chain Integrity/i });
    fireEvent.click(verifyBtn);

    await waitFor(() => {
      const banner = document.getElementById("fiscal-verify-banner");
      expect(banner).not.toBeNull();
      expect(banner?.className).toContain("banner-green");
      expect(banner?.textContent).toContain("INTACT:");
      expect(banner?.textContent).toContain("Verified 2 fiscal entry(ies) across 1 register(s)");
    });
    expect(screen.getByText("INTACT")).toBeInTheDocument();
    expect(onFeedback).toHaveBeenCalledWith(expect.stringContaining("INTACT"));

    // 2. Tampered chain check -> red TAMPER ALERT banner pinpointing first broken seq #2
    verifyResponse = {
      valid: false,
      registersChecked: 1,
      totalEntries: 2,
      brokenRegisters: [
        {
          registerCode: "REG-01",
          firstBrokenSeq: 2,
          errors: ["Entry hash mismatch at seq #2: expected b2c3..., got deadbeef..."],
        },
      ],
    };

    fireEvent.click(verifyBtn);
    await waitFor(() => {
      const banner = document.getElementById("fiscal-verify-banner");
      expect(banner).not.toBeNull();
      expect(banner?.className).toContain("banner-red");
      expect(banner?.textContent).toContain("TAMPER ALERT:");
      expect(banner?.textContent).toContain("first broken seq #2");
      expect(banner?.textContent).toContain("Entry hash mismatch at seq #2");
    });
    expect(screen.getByText("TAMPER ALERT")).toBeInTheDocument();
    expect(onError).toHaveBeenCalledWith(expect.stringContaining("TAMPER ALERT"));
  });

  it("StoredValueTab shows deferred liability KPIs, displays one-time issuedCode banner, toggles freeze, and opens ledger drawer", async () => {
    const accountsState: StoredValueAccountDto[] = [
      {
        id: "sv-1",
        maskedCode: "GC-****-A1B2",
        codeLast4: "A1B2",
        accountType: "gift_card",
        status: "active",
        currencyCode: "USD",
        initialBalanceCents: 2500,
        currentBalanceCents: 1000,
        customerId: null,
        issuedBy: "Elena Vance (Owner)",
        expiresAt: null,
        note: "Existing shopper card",
        createdAt: "2026-12-03T09:00:00.000Z",
      },
    ];

    const ledgerEntries: StoredValueLedgerEntryDto[] = [
      {
        id: "svl-2",
        accountId: "sv-1",
        entryType: "redeem",
        amountCents: -1500,
        balanceAfterCents: 1000,
        saleId: "sale-sv-1",
        actor: "Alex Rivera (Cashier)",
        note: "POS tender redemption",
        createdAt: "2026-12-03T09:30:00.000Z",
      },
      {
        id: "svl-1",
        accountId: "sv-1",
        entryType: "issue",
        amountCents: 2500,
        balanceAfterCents: 2500,
        saleId: null,
        actor: "Elena Vance (Owner)",
        note: "Initial gift card load",
        createdAt: "2026-12-03T09:00:00.000Z",
      },
    ];

    const computeSummary = () => {
      let activeAccounts = 0;
      let frozenAccounts = 0;
      let totalIssuedCents = 0;
      let totalRedeemedCents = 0;
      let outstandingLiabilityCents = 0;
      for (const a of accountsState) {
        totalIssuedCents += a.initialBalanceCents;
        totalRedeemedCents += a.initialBalanceCents - a.currentBalanceCents;
        if (a.status === "active") {
          activeAccounts += 1;
          outstandingLiabilityCents += a.currentBalanceCents;
        } else if (a.status === "frozen") {
          frozenAccounts += 1;
          outstandingLiabilityCents += a.currentBalanceCents;
        }
      }
      return {
        totalAccounts: accountsState.length,
        activeAccounts,
        depletedAccounts: 0,
        frozenAccounts,
        expiredAccounts: 0,
        totalIssuedCents,
        totalRedeemedCents,
        outstandingLiabilityCents,
        breakageCents: 0,
      };
    };

    let postedIssueBody: Record<string, unknown> | null = null;
    let patchedStatusBody: Record<string, unknown> | null = null;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.startsWith("/api/stored-value/accounts/sv-1/ledger")) {
        const sv1 = accountsState.find((a) => a.id === "sv-1") ?? accountsState[0];
        return jsonResponse({
          account: sv1,
          entries: ledgerEntries,
        });
      }
      if (url === "/api/stored-value/accounts/sv-1/status" && init?.method === "PATCH") {
        patchedStatusBody = JSON.parse(String(init.body)) as Record<string, unknown>;
        const idx = accountsState.findIndex((a) => a.id === "sv-1");
        accountsState[idx] = {
          ...accountsState[idx],
          status: patchedStatusBody.status as StoredValueAccountDto["status"],
        };
        return jsonResponse({ account: accountsState[idx] });
      }
      if (url === "/api/stored-value/accounts" && init?.method === "POST") {
        postedIssueBody = JSON.parse(String(init.body)) as Record<string, unknown>;
        const created: StoredValueAccountDto = {
          id: "sv-2",
          maskedCode: "GC-****-9988",
          codeLast4: "9988",
          accountType: "gift_card",
          status: "active",
          currencyCode: "USD",
          initialBalanceCents: 5000,
          currentBalanceCents: 5000,
          customerId: null,
          issuedBy: "Sarah Jenkins (Manager)",
          expiresAt: "2027-12-03T00:00:00.000Z",
          note: "Holiday Loyalty",
          createdAt: "2026-12-03T10:00:00.000Z",
        };
        accountsState.unshift(created);
        return jsonResponse({ issuedCode: "GC-7744-9988", account: created }, 201);
      }
      if (url.startsWith("/api/stored-value/accounts")) {
        return jsonResponse({
          summary: computeSummary(),
          accounts: [...accountsState],
        });
      }
      return jsonResponse({}, 404);
    });

    render(<StoredValueTab userRole="manager" />);

    await waitFor(() => {
      expect(screen.getByText("GC-****-A1B2")).toBeInTheDocument();
    });
    expect(
      within(screen.getByText("Total Issued").closest(".kpi-tile")!).getByText("$25.00")
    ).toBeInTheDocument();
    expect(
      within(screen.getByText("Total Redeemed").closest(".kpi-tile")!).getByText("$15.00")
    ).toBeInTheDocument();
    expect(
      within(screen.getByText("Outstanding Liability").closest(".kpi-tile")!).getByText("$10.00")
    ).toBeInTheDocument();

    // 1. Issue a $50 gift card and verify one-time plaintext code banner
    fireEvent.change(screen.getByLabelText(/Initial Balance \(\$ USD\)/i), {
      target: { value: "50.00" },
    });
    fireEvent.change(screen.getByLabelText(/Issuance Note/i), {
      target: { value: "Holiday Loyalty" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Issue Gift Card \/ Voucher/i }));

    await waitFor(() => {
      const banner = document.getElementById("stored-value-issued-banner");
      expect(banner).not.toBeNull();
      expect(banner?.textContent).toContain("GC-7744-9988");
      expect(banner?.textContent).toContain("$50.00");
      expect(banner?.textContent).toContain("GC-****-9988");
    });
    expect(postedIssueBody).toMatchObject({
      accountType: "gift_card",
      initialBalanceCents: 5000,
      validDays: 365,
      note: "Holiday Loyalty",
    });
    const registerRegion = screen.getByRole("region", {
      name: /Stored-value accounts register/i,
    });
    await waitFor(() => {
      expect(within(registerRegion).getByText("GC-****-9988")).toBeInTheDocument();
    });
    expect(within(registerRegion).queryByText("GC-7744-9988")).not.toBeInTheDocument();

    // 2. Freeze active sv-1 account
    const sv1Row = screen.getByText("GC-****-A1B2").closest("tr")!;
    fireEvent.click(within(sv1Row).getByRole("button", { name: /^Freeze$/i }));

    await waitFor(() => {
      expect(patchedStatusBody).toEqual({ status: "frozen" });
      expect(within(sv1Row).getByRole("button", { name: /^Unfreeze$/i })).toBeInTheDocument();
    });

    // 3. Open Ledger drawer for sv-1
    fireEvent.click(within(sv1Row).getByRole("button", { name: /Ledger/i }));

    await waitFor(() => {
      expect(screen.getByText(/Stored-Value Ledger/i)).toBeInTheDocument();
      expect(screen.getByText("-$15.00")).toBeInTheDocument();
      expect(screen.getByText("+$25.00")).toBeInTheDocument();
    });
  });

  it("StoredValueTab hides issuance and freeze management controls for read-only accountant role", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.startsWith("/api/stored-value/accounts")) {
        return jsonResponse({
          accounts: [
            {
              id: "sv-ro",
              maskedCode: "GC-****-4444",
              codeLast4: "4444",
              accountType: "gift_card",
              status: "active",
              currencyCode: "USD",
              initialBalanceCents: 2000,
              currentBalanceCents: 2000,
              customerId: null,
              issuedBy: "Elena Vance (Owner)",
              expiresAt: null,
              note: null,
              createdAt: "2026-12-03T09:00:00.000Z",
            },
          ],
        });
      }
      return jsonResponse({}, 404);
    });

    render(<StoredValueTab userRole="accountant" />);
    await waitFor(() => {
      expect(screen.getByText("GC-****-4444")).toBeInTheDocument();
    });
    expect(screen.queryByRole("button", { name: /Issue Gift Card \/ Voucher/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Freeze$/i })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Ledger/i })).toBeInTheDocument();
  });

  it("LocationsTransfersTab enforces discrepancy_hold lock until manager resolves variance and closes transfer", async () => {
    let detailState = makeHoldTransferDetail();
    const locations = makeLocations();
    let resolvePayload: Record<string, unknown> | null = null;
    let closeCalled = false;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "/api/locations") {
        return jsonResponse({ locations });
      }
      if (url === "/api/locations/restock-pulls") {
        return jsonResponse({
          salesFloorLocationId: "loc-floor",
          backroomLocationId: "loc-back",
          pulls: [],
        });
      }
      if (url.startsWith("/api/products")) {
        return jsonResponse({ items: [] });
      }
      if (url === "/api/transfers/discrepancies/td-1/resolve" && init?.method === "PATCH") {
        resolvePayload = JSON.parse(String(init.body)) as Record<string, unknown>;
        detailState = {
          ...detailState,
          transfer: {
            ...detailState.transfer,
            discrepancyCount: 0,
            shrinkExposureCents: 0,
          },
          discrepancies: [
            {
              ...detailState.discrepancies[0],
              status: "written_off_transit_shrink",
              resolutionNote: String(resolvePayload.resolutionNote),
              resolvedBy: "Sarah Jenkins (Manager)",
              resolvedAt: "2026-12-03T10:05:00.000Z",
            },
          ],
        };
        return jsonResponse(detailState);
      }
      if (url === "/api/transfers/trf-1/close" && init?.method === "POST") {
        closeCalled = true;
        detailState = {
          ...detailState,
          transfer: {
            ...detailState.transfer,
            status: "closed",
            closedBy: "Sarah Jenkins (Manager)",
            closedAt: "2026-12-03T10:06:00.000Z",
          },
        };
        return jsonResponse(detailState);
      }
      if (url === "/api/transfers/trf-1") {
        return jsonResponse(detailState);
      }
      if (url.startsWith("/api/transfers")) {
        return jsonResponse({
          summary: {
            totalCount: 1,
            draftCount: 0,
            dispatchedCount: 0,
            partiallyReceivedCount: 0,
            discrepancyHoldCount: detailState.transfer.status === "discrepancy_hold" ? 1 : 0,
            closedCount: detailState.transfer.status === "closed" ? 1 : 0,
            cancelledCount: 0,
            openShrinkExposureCents: detailState.transfer.shrinkExposureCents ?? 0,
          },
          transfers: [detailState.transfer],
        });
      }
      return jsonResponse({}, 404);
    });

    const onFeedback = vi.fn<(msg: string) => void>();
    const onError = vi.fn<(msg: string) => void>();
    render(
      <LocationsTransfersTab userRole="manager" onFeedback={onFeedback} onError={onError} />
    );

    const lockedBtn = await screen.findByRole("button", {
      name: /Transfer Close Blocked — Resolve Transit Discrepancies/i,
    });
    expect(lockedBtn).toBeDisabled();
    expect(lockedBtn).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByText(/Discrepancy Hold — Transfer Close Blocked:/i)).toBeInTheDocument();
    expect(screen.getAllByText(/short_in_transit/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/\$10\.00/).length).toBeGreaterThanOrEqual(1);

    // Note < 5 chars blocks resolution client-side after two-step confirm
    fireEvent.click(screen.getByRole("button", { name: /Write Off Transit Shrink/i }));
    const confirmShortBtn = await screen.findByRole("button", { name: /Confirm Write Off/i });
    expect(resolvePayload).toBeNull();
    fireEvent.click(confirmShortBtn);
    expect(onError).toHaveBeenCalledWith(expect.stringContaining("at least 5 characters"));
    expect(resolvePayload).toBeNull();

    // Valid resolution note clears open discrepancy and unlocks Close Transfer
    fireEvent.change(screen.getByLabelText(/Resolution Note/i), {
      target: { value: "Missing 10 bottles confirmed as transit shrink" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Write Off Transit Shrink/i }));
    fireEvent.click(await screen.findByRole("button", { name: /Confirm Write Off/i }));

    const closeBtn = await screen.findByRole("button", { name: /^Close Transfer$/i });
    expect(closeBtn).toBeEnabled();
    expect(resolvePayload).toEqual({
      action: "written_off_transit_shrink",
      resolutionNote: "Missing 10 bottles confirmed as transit shrink",
    });

    fireEvent.click(closeBtn);
    await waitFor(() => {
      expect(closeCalled).toBe(true);
      expect(screen.getByText(/Transfer Closed:/i)).toBeInTheDocument();
    });
  });

  it("LocationsTransfersTab enforces blind receive for stock_clerk without exposing dispatchedUnits or costs", async () => {
    const locationsRedacted: InventoryLocationDto[] = [
      {
        id: "loc-floor",
        code: "SALES_FLOOR",
        name: "Sales Floor Shelves",
        locationType: "sales_floor",
        isPosSelling: true,
        active: true,
        skuCount: 1,
        totalUnits: 10,
        createdAt: "2026-12-03T08:00:00.000Z",
      },
      {
        id: "loc-back",
        code: "BACKROOM",
        name: "Backroom Reserve",
        locationType: "backroom",
        isPosSelling: false,
        active: true,
        skuCount: 1,
        totalUnits: 100,
        createdAt: "2026-12-03T08:00:00.000Z",
      },
    ];

    let blindDetail: StockTransferDetailDto = {
      transfer: {
        id: "trf-blind",
        transferNumber: "TRF-20261203-BLIND1",
        sourceLocationId: "loc-back",
        sourceLocationCode: "BACKROOM",
        sourceLocationName: "Backroom Reserve",
        destinationLocationId: "loc-floor",
        destinationLocationCode: "SALES_FLOOR",
        destinationLocationName: "Sales Floor Shelves",
        status: "dispatched",
        discrepancyCount: 0,
        notes: "Afternoon floor pull",
        createdBy: "Sarah Jenkins (Manager)",
        dispatchedBy: "Marcus Chen (Stock Clerk)",
        dispatchedAt: "2026-12-03T11:00:00.000Z",
        receivedBy: null,
        receivedAt: null,
        closedBy: null,
        closedAt: null,
        createdAt: "2026-12-03T10:55:00.000Z",
      },
      lines: [
        {
          id: "tl-blind-1",
          transferId: "trf-blind",
          productId: "prod-1",
          sku: "WTR-500",
          productName: "PureSpring Mineral Water 500ml",
          unitMode: "each",
          requestedUnits: 100,
          receivedUnits: 0,
          damagedUnits: 0,
        },
      ],
      discrepancies: [],
    };

    let postedReceiveBody: Record<string, unknown> | null = null;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "/api/locations") {
        return jsonResponse({ locations: locationsRedacted });
      }
      if (url === "/api/locations/restock-pulls") {
        return jsonResponse({
          salesFloorLocationId: "loc-floor",
          backroomLocationId: "loc-back",
          pulls: [],
        });
      }
      if (url.startsWith("/api/products")) {
        return jsonResponse({
          items: [
            {
              id: "prod-1",
              sku: "WTR-500",
              name: "PureSpring Mineral Water 500ml",
              unitMode: "each",
              baseUnitLabel: "unit",
            },
          ],
        });
      }
      if (url === "/api/transfers/trf-blind/receive" && init?.method === "POST") {
        postedReceiveBody = JSON.parse(String(init.body)) as Record<string, unknown>;
        blindDetail = {
          transfer: {
            ...blindDetail.transfer,
            status: "discrepancy_hold",
            discrepancyCount: 1,
            receivedBy: "Marcus Chen (Stock Clerk)",
            receivedAt: "2026-12-03T11:10:00.000Z",
          },
          lines: [
            {
              ...blindDetail.lines[0],
              dispatchedUnits: 100,
              receivedUnits: 90,
              damagedUnits: 0,
            },
          ],
          discrepancies: [
            {
              id: "td-blind-1",
              transferId: "trf-blind",
              transferLineId: "tl-blind-1",
              productId: "prod-1",
              sku: "WTR-500",
              productName: "PureSpring Mineral Water 500ml",
              discrepancyType: "short_in_transit",
              varianceUnits: 10,
              status: "open",
              message: "10 units missing in transit.",
              resolutionNote: null,
              resolvedBy: null,
              resolvedAt: null,
              createdAt: "2026-12-03T11:10:00.000Z",
            },
          ],
        };
        return jsonResponse(blindDetail);
      }
      if (url === "/api/transfers/trf-blind") {
        return jsonResponse(blindDetail);
      }
      if (url.startsWith("/api/transfers")) {
        return jsonResponse({
          summary: {
            totalCount: 1,
            draftCount: 0,
            dispatchedCount: blindDetail.transfer.status === "dispatched" ? 1 : 0,
            partiallyReceivedCount: 0,
            discrepancyHoldCount: blindDetail.transfer.status === "discrepancy_hold" ? 1 : 0,
            closedCount: 0,
            cancelledCount: 0,
          },
          transfers: [blindDetail.transfer],
        });
      }
      return jsonResponse({}, 404);
    });

    const onFeedback = vi.fn<(msg: string) => void>();
    const onError = vi.fn<(msg: string) => void>();
    const { container } = render(
      <LocationsTransfersTab userRole="stock_clerk" onFeedback={onFeedback} onError={onError} />
    );

    await waitFor(() => {
      expect(
        screen.getByText(/Blind Receiving Count \(Expected Quantities Hidden\)/i)
      ).toBeInTheDocument();
    });

    const blindTable = screen.getByRole("region", { name: /Blind receive transfer lines/i });
    expect(within(blindTable).queryByText(/^Dispatched$/i)).not.toBeInTheDocument();
    expect(within(blindTable).queryByText(/^Unit Cost$/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Open Transit Shrink Exposure/i)).not.toBeInTheDocument();
    expect(document.getElementById("export-transfers-csv-link")).toBeNull();

    // Expected quantity MUST NOT be pre-filled for stock_clerk
    const recvInput = screen.getByLabelText(/Received units for WTR-500/i) as HTMLInputElement;
    expect(recvInput.value).toBe("");
    expect(container.textContent).not.toMatch(/\$\d/);

    fireEvent.change(recvInput, { target: { value: "90" } });
    fireEvent.click(screen.getByRole("button", { name: /Submit Blind Receive/i }));

    await waitFor(() => {
      expect(postedReceiveBody).toEqual({
        lines: [{ productId: "prod-1", receivedUnits: 90, damagedUnits: 0 }],
      });
      expect(screen.getByText(/Discrepancy Hold — Transfer Close Blocked:/i)).toBeInTheDocument();
    });

    // Manager-only resolution buttons and cost exposure MUST remain hidden for stock_clerk
    expect(screen.queryByRole("button", { name: /Write Off Transit Shrink/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Found & Received/i })).not.toBeInTheDocument();
    expect(container.textContent).not.toMatch(/\$\d/);
  });

  it("OperationsView renders Locations & Transfers tab for accountant without fetching forbidden inventory or restock routes", async () => {
    window.history.replaceState(null, "", "/?sub=transfers");
    const calledUrls: string[] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      calledUrls.push(url);
      if (url === "/api/locations") {
        return jsonResponse({ locations: makeLocations() });
      }
      if (url.startsWith("/api/transfers")) {
        return jsonResponse({ transfers: [] });
      }
      return jsonResponse({}, 404);
    });

    render(
      <OperationsView
        suppliers={[{ id: "sup-1", name: "PureSpring Beverage Co." }]}
        userRole="accountant"
      />
    );

    const tab = await screen.findByRole("tab", { name: /Locations & Transfers/i });
    expect(tab).toHaveAttribute("aria-selected", "true");
    await waitFor(() => {
      expect(screen.getByText(/Stock Transfer Register/i)).toBeInTheDocument();
    });

    expect(calledUrls.some((u) => u.includes("/api/locations/restock-pulls"))).toBe(false);
    expect(calledUrls.some((u) => u.includes("/api/products"))).toBe(false);
    expect(calledUrls.some((u) => u.includes("/api/inventory/expiry-alerts"))).toBe(false);
    expect(calledUrls.some((u) => u.includes("/api/inventory/margin-alerts"))).toBe(false);
  });
});
