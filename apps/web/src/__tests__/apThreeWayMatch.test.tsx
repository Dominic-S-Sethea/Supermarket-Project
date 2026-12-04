import type { SupplierInvoiceDetailDto } from "@supermarket/shared/dtos";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountsPayableTab } from "../components/AccountsPayableTab";
import { OperationsView } from "../views/OperationsView";

const SUPPLIERS = [{ id: "sup-1", name: "PureSpring Beverage Co." }];

function makeBlockedDetail(): SupplierInvoiceDetailDto {
  return {
    invoice: {
      id: "inv-blocked",
      supplierId: "sup-1",
      supplierName: "PureSpring Beverage Co.",
      poId: "po-1",
      poNumber: "PO-20261202-WTR001",
      invoiceNumber: "SUP-WTR-100",
      invoiceDate: "2026-12-02",
      dueDate: null,
      totalBilledCents: 10_000,
      creditNoteCents: 0,
      approvedPayableCents: 10_000,
      matchStatus: "discrepancy_hold",
      paymentStatus: "blocked_discrepancy",
      discrepancyCount: 1,
      discrepancyExposureCents: 1_000,
      enteredBy: "David Okafor (Accountant)",
      enteredByUserId: "u-acc",
      approvedBy: null,
      approvedAt: null,
      paidBy: null,
      paidAt: null,
      paymentReference: null,
      notes: null,
      createdAt: "2026-12-02T10:00:00.000Z",
    },
    lines: [
      {
        id: "line-1",
        supplierInvoiceId: "inv-blocked",
        productId: "prod-1",
        sku: "WTR-500",
        productName: "PureSpring Mineral Water 500ml",
        unitMode: "each",
        poOrderedUnits: 100,
        grnReceivedUnits: 90,
        priorInvoicedUnits: 0,
        invoicedQtyUnits: 100,
        poUnitCostCents: 100,
        invoicedUnitCostCents: 100,
        lineTotalCents: 10_000,
        lineMatchStatus: "qty_mismatch",
      },
    ],
    discrepancies: [
      {
        id: "disc-1",
        supplierInvoiceId: "inv-blocked",
        supplierInvoiceLineId: "line-1",
        productId: "prod-1",
        sku: "WTR-500",
        productName: "PureSpring Mineral Water 500ml",
        discrepancyType: "billed_exceeds_received",
        severity: "blocking",
        status: "open",
        exposureCents: 1_000,
        adjustmentCents: 0,
        creditNoteNumber: null,
        resolutionNote: null,
        message: "WTR-500: cumulative invoiced 100 units exceeds GRN received 90 by 10 units.",
        resolvedBy: null,
        resolvedAt: null,
        createdAt: "2026-12-02T10:00:00.000Z",
      },
    ],
    linkedGrns: [
      {
        id: "grn-1",
        invoiceNumber: "DN-WTR-90",
        deliveryNoteNumber: "DN-WTR-90",
        receiptMode: "blind_dock",
        receivedBy: "Marcus Chen (Stock Clerk)",
        receivedAt: "2026-12-02T09:30:00.000Z",
        totalInvoiceCents: 0,
      },
    ],
    purchaseOrder: {
      id: "po-1",
      poNumber: "PO-20261202-WTR001",
      status: "partially_received",
      totalCases: 5,
      estimatedCostCents: 10_000,
      createdAt: "2026-12-02T08:00:00.000Z",
    },
  };
}

function makePendingReviewDetail(): SupplierInvoiceDetailDto {
  return {
    invoice: {
      id: "inv-ready",
      supplierId: "sup-1",
      supplierName: "PureSpring Beverage Co.",
      poId: "po-2",
      poNumber: "PO-20261202-WTR002",
      invoiceNumber: "SUP-WTR-200",
      invoiceDate: "2026-12-02",
      dueDate: null,
      totalBilledCents: 10_000,
      creditNoteCents: 1_000,
      approvedPayableCents: 9_000,
      matchStatus: "matched",
      paymentStatus: "pending_review",
      discrepancyCount: 0,
      discrepancyExposureCents: 0,
      enteredBy: "David Okafor (Accountant)",
      enteredByUserId: "u-acc",
      approvedBy: null,
      approvedAt: null,
      paidBy: null,
      paidAt: null,
      paymentReference: null,
      notes: null,
      createdAt: "2026-12-02T10:00:00.000Z",
    },
    lines: [
      {
        id: "line-2",
        supplierInvoiceId: "inv-ready",
        productId: "prod-1",
        sku: "WTR-500",
        productName: "PureSpring Mineral Water 500ml",
        unitMode: "each",
        poOrderedUnits: 100,
        grnReceivedUnits: 100,
        priorInvoicedUnits: 0,
        invoicedQtyUnits: 100,
        poUnitCostCents: 100,
        invoicedUnitCostCents: 100,
        lineTotalCents: 10_000,
        lineMatchStatus: "matched",
      },
    ],
    discrepancies: [],
    linkedGrns: [],
    purchaseOrder: {
      id: "po-2",
      poNumber: "PO-20261202-WTR002",
      status: "received",
      totalCases: 5,
      estimatedCostCents: 10_000,
      createdAt: "2026-12-02T08:00:00.000Z",
    },
  };
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  window.history.replaceState(null, "", "/");
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("AccountsPayableTab 3-Way Match & Payment Approval Gate UI", () => {
  it("renders blocked 100/90/100 discrepancy hold with locked disabled payment button and no Approve button", async () => {
    const blocked = makeBlockedDetail();
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.startsWith("/api/ap/invoices?")) {
        return jsonResponse({ invoices: [blocked.invoice] });
      }
      if (url === "/api/ap/invoices") {
        return jsonResponse({ invoices: [blocked.invoice] });
      }
      if (url === "/api/ap/invoices/inv-blocked") {
        return jsonResponse(blocked);
      }
      if (url === "/api/purchasing/orders") {
        return jsonResponse({ orders: [] });
      }
      return jsonResponse({}, 404);
    });

    render(
      <AccountsPayableTab
        suppliers={SUPPLIERS}
        userRole="accountant"
        onFeedback={vi.fn()}
        onError={vi.fn()}
      />
    );

    const holdAlert = await screen.findByRole("alert");
    expect(holdAlert).toHaveTextContent(/Payment Blocked — 3-Way Match Discrepancy Hold/i);
    expect(holdAlert).toHaveTextContent(/\$10\.00/);

    const lockedBtn = screen.getByRole("button", {
      name: /Payment Blocked — Resolve Discrepancies First/i,
    });
    expect(lockedBtn).toBeDisabled();
    expect(lockedBtn).toHaveAttribute("aria-disabled", "true");
    expect(screen.queryByRole("button", { name: /Approve for Payment/i })).not.toBeInTheDocument();
    expect(screen.getByText(/billed exceeds received/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Authorize Override/i })).toBeInTheDocument();
  });

  it("shows Approve for Payment for accountant and owner on pending_review and submits approval", async () => {
    const ready = makePendingReviewDetail();
    const approved: SupplierInvoiceDetailDto = {
      ...ready,
      invoice: {
        ...ready.invoice,
        paymentStatus: "approved_for_payment",
        approvedBy: "David Okafor (Accountant)",
        approvedAt: "2026-12-02T11:00:00.000Z",
      },
    };
    let approveCalls = 0;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "/api/ap/invoices") {
        return jsonResponse({ invoices: [ready.invoice] });
      }
      if (url === "/api/ap/invoices/inv-ready") {
        return jsonResponse(ready);
      }
      if (url === "/api/ap/invoices/inv-ready/approve-payment" && init?.method === "POST") {
        approveCalls += 1;
        return jsonResponse(approved);
      }
      if (url === "/api/purchasing/orders") {
        return jsonResponse({ orders: [] });
      }
      return jsonResponse({}, 404);
    });

    const onFeedback = vi.fn();
    const { unmount } = render(
      <AccountsPayableTab
        suppliers={SUPPLIERS}
        userRole="accountant"
        onFeedback={onFeedback}
        onError={vi.fn()}
      />
    );

    const accApproveBtn = await screen.findByRole("button", { name: /Approve for Payment/i });
    expect(accApproveBtn).toBeEnabled();
    fireEvent.click(accApproveBtn);

    await waitFor(() => {
      expect(approveCalls).toBe(1);
    });
    expect(onFeedback).toHaveBeenCalledWith(expect.stringContaining("SUP-WTR-200"));
    unmount();

    render(
      <AccountsPayableTab
        suppliers={SUPPLIERS}
        userRole="owner"
        onFeedback={vi.fn()}
        onError={vi.fn()}
      />
    );
    const ownerApproveBtn = await screen.findByRole("button", { name: /Approve for Payment/i });
    expect(ownerApproveBtn).toBeEnabled();
  });

  it("withholds Finance Approve for Payment and Authorize Override buttons from store manager", async () => {
    const ready = makePendingReviewDetail();
    const blocked = makeBlockedDetail();

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url === "/api/ap/invoices") {
        return jsonResponse({ invoices: [ready.invoice, blocked.invoice] });
      }
      if (url === "/api/ap/invoices/inv-ready") {
        return jsonResponse(ready);
      }
      if (url === "/api/ap/invoices/inv-blocked") {
        return jsonResponse(blocked);
      }
      if (url === "/api/purchasing/orders") {
        return jsonResponse({ orders: [] });
      }
      return jsonResponse({}, 404);
    });

    render(
      <AccountsPayableTab
        suppliers={SUPPLIERS}
        userRole="manager"
        onFeedback={vi.fn()}
        onError={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(screen.getByText(/Pending Finance Approval \(Owner \/ Accountant only\)/i)).toBeInTheDocument();
    });
    expect(screen.queryByRole("button", { name: /Approve for Payment/i })).not.toBeInTheDocument();

    // Switch to blocked invoice: manager can dispute, but cannot resolve/override financial holds
    fireEvent.click(screen.getByRole("button", { name: /SUP-WTR-100/i }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /^Dispute$/i })).toBeInTheDocument();
    });
    expect(screen.queryByRole("button", { name: /Apply Credit Note/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Short-Pay Approved/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Authorize Override/i })).not.toBeInTheDocument();
  });
});

describe("OperationsView Role Scoping & Stock Clerk Blind Dock Receipt", () => {
  it("renders Blind Warehouse Dock Receipt for stock_clerk with zero wholesale prices and posts blindReceipt: true", async () => {
    const calledUrls: string[] = [];
    let postedGrnBody: Record<string, unknown> | null = null;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      calledUrls.push(url);
      if (url.startsWith("/api/inventory/expiry-alerts")) {
        return jsonResponse({ items: [] });
      }
      if (url === "/api/purchasing/orders") {
        return jsonResponse({
          orders: [
            {
              id: "po-dock-1",
              poNumber: "PO-20261202-DOCK01",
              supplierId: "sup-1",
              supplierName: "PureSpring Beverage Co.",
              status: "approved",
              totalCases: 5,
            },
          ],
        });
      }
      if (url === "/api/purchasing/orders/po-dock-1") {
        return jsonResponse({
          order: {
            id: "po-dock-1",
            poNumber: "PO-20261202-DOCK01",
            supplierId: "sup-1",
            supplierName: "PureSpring Beverage Co.",
            status: "approved",
            totalCases: 5,
          },
          lines: [
            {
              id: "pol-1",
              productId: "prod-1",
              sku: "WTR-500",
              productName: "PureSpring Mineral Water 500ml",
              caseQty: 20,
              orderedCases: 5,
              receivedCases: 0,
              orderedUnits: 100,
              receivedUnits: 0,
              remainingUnits: 100,
              remainingCases: 5,
            },
          ],
        });
      }
      if (url === "/api/purchasing/grn" && init?.method === "POST") {
        postedGrnBody = JSON.parse(String(init.body)) as Record<string, unknown>;
        return jsonResponse(
          {
            grnId: "grn-dock-1",
            receiptMode: "blind_dock",
            invoiceNumber: "DN-2026-10001",
            variancesCreated: 1,
            apInvoicesReconciled: { reconciledCount: 0, clearedCount: 0, updatedInvoiceIds: [] },
          },
          201
        );
      }
      return jsonResponse({}, 404);
    });

    render(<OperationsView suppliers={SUPPLIERS} userRole="stock_clerk" />);

    const submitBtn = await screen.findByRole("button", { name: /Post Blind Dock Receipt/i });
    expect(
      screen.getByRole("heading", { name: /Blind Warehouse Dock Receipt/i })
    ).toBeInTheDocument();
    expect(screen.getByText(/100 units \(5 cs × 20\)/i)).toBeInTheDocument();

    // Wholesale pricing & finance controls MUST be hidden from stock_clerk
    expect(screen.queryByLabelText(/Invoice Total/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Wholesale/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Margin-Erosion Alerts/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /AP & 3-Way Match/i })).not.toBeInTheDocument();

    // Adjust to 4 cases + 10 looseUnits = 90 bottles
    fireEvent.change(screen.getByLabelText(/Full Cases Received/i), { target: { value: "4" } });
    fireEvent.change(screen.getByLabelText(/Loose Units Received/i), { target: { value: "10" } });
    expect(screen.getByText(/\+90 units \(4 cs \+ 10 loose\)/i)).toBeInTheDocument();

    fireEvent.click(submitBtn);
    await waitFor(() => {
      expect(postedGrnBody).not.toBeNull();
    });
    expect(postedGrnBody).toMatchObject({
      poId: "po-dock-1",
      supplierId: "sup-1",
      blindReceipt: true,
      lines: [
        expect.objectContaining({
          productId: "prod-1",
          caseQty: 20,
          paidCases: 4,
          freeBonusCases: 0,
          looseUnits: 10,
        }),
      ],
    });
    expect(calledUrls.some((u) => u.includes("/api/inventory/margin-alerts"))).toBe(false);
    expect(calledUrls.some((u) => u.includes("/api/products"))).toBe(false);
  });

  it("defaults accountant to AP & 3-Way Match tab without fetching forbidden inventory/product routes on mount", async () => {
    const calledUrls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      calledUrls.push(url);
      if (url.startsWith("/api/ap/invoices")) {
        return jsonResponse({ invoices: [] });
      }
      if (url === "/api/purchasing/orders") {
        return jsonResponse({ orders: [] });
      }
      return jsonResponse({}, 404);
    });

    render(<OperationsView suppliers={SUPPLIERS} userRole="accountant" />);

    const apTab = await screen.findByRole("tab", { name: /AP & 3-Way Match/i });
    expect(apTab).toHaveAttribute("aria-selected", "true");
    await waitFor(() => {
      expect(screen.getByText(/Enter Supplier Invoice \(3-Way Match\)/i)).toBeInTheDocument();
    });

    expect(calledUrls.some((u) => u.includes("/api/inventory/expiry-alerts"))).toBe(false);
    expect(calledUrls.some((u) => u.includes("/api/inventory/margin-alerts"))).toBe(false);
    expect(calledUrls.some((u) => u.includes("/api/products"))).toBe(false);
  });
});
