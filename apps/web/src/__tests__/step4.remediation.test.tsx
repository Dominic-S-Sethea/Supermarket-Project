import { useState } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ModalDialog } from "../components/AccessibleDialog";
import { CommandPalette } from "../components/layout/CommandPalette";
import { ThemeQuickPopover } from "../components/layout/ThemeQuickPopover";
import { UndoProvider, useUndo } from "../hooks/useUndo";
import { OFFLINE_QUEUE_KEY } from "../lib/posCache";
import { THEME_PRESETS, ThemeProvider } from "../theme/ThemeProvider";
import { AppearanceView } from "../views/AppearanceView";
import { PosTerminalView } from "../views/PosTerminalView";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function resetDomState() {
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.history.replaceState(null, "", "/");
  const root = document.documentElement;
  for (const attr of Array.from(root.attributes)) {
    if (attr.name.startsWith("data-") || attr.name === "style" || attr.name === "class") {
      root.removeAttribute(attr.name);
    }
  }
}

beforeEach(() => {
  resetDomState();
});

afterEach(() => {
  vi.restoreAllMocks();
  resetDomState();
});

describe("Step 4 P1-11 (FE-2): UndoProvider session isolation via smos:auth-changed", () => {
  function UndoHarness() {
    const { undoStack, redoStack, pushAction, undo } = useUndo();
    return (
      <div>
        <span data-testid="undo-count">{undoStack.length}</span>
        <span data-testid="redo-count">{redoStack.length}</span>
        <button
          type="button"
          onClick={() =>
            pushAction({
              description: "Step edit",
              undo: () => undefined,
              redo: () => undefined,
            })
          }
        >
          Push Undo Action
        </button>
        <button type="button" onClick={() => void undo()}>
          Run Undo
        </button>
      </div>
    );
  }

  it("clears undo/redo stacks on user change or logout while preserving stacks on same-user re-dispatch", async () => {
    render(
      <UndoProvider>
        <UndoHarness />
      </UndoProvider>,
    );

    // Initial login as user-a
    act(() => {
      window.dispatchEvent(new CustomEvent("smos:auth-changed", { detail: { userId: "user-a" } }));
    });

    fireEvent.click(screen.getByRole("button", { name: "Push Undo Action" }));
    fireEvent.click(screen.getByRole("button", { name: "Push Undo Action" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Run Undo" }));
    });
    expect(screen.getByTestId("undo-count")).toHaveTextContent("1");
    expect(screen.getByTestId("redo-count")).toHaveTextContent("1");

    // Re-dispatch for same user-a -> stacks remain intact
    act(() => {
      window.dispatchEvent(new CustomEvent("smos:auth-changed", { detail: { userId: "user-a" } }));
    });
    expect(screen.getByTestId("undo-count")).toHaveTextContent("1");
    expect(screen.getByTestId("redo-count")).toHaveTextContent("1");

    // Switch to user-b -> stacks must clear
    act(() => {
      window.dispatchEvent(new CustomEvent("smos:auth-changed", { detail: { userId: "user-b" } }));
    });
    expect(screen.getByTestId("undo-count")).toHaveTextContent("0");
    expect(screen.getByTestId("redo-count")).toHaveTextContent("0");

    // Push action as user-b, then logout (userId: null) -> stacks must clear
    fireEvent.click(screen.getByRole("button", { name: "Push Undo Action" }));
    expect(screen.getByTestId("undo-count")).toHaveTextContent("1");

    act(() => {
      window.dispatchEvent(new CustomEvent("smos:auth-changed", { detail: { userId: null } }));
    });
    expect(screen.getByTestId("undo-count")).toHaveTextContent("0");
    expect(screen.getByTestId("redo-count")).toHaveTextContent("0");
  });

  it("handles full null -> userA -> userA -> null -> userB smos:auth-changed sequence without leaking actions", () => {
    render(
      <UndoProvider>
        <UndoHarness />
      </UndoProvider>,
    );

    // 1. Initial unauthenticated state
    act(() => {
      window.dispatchEvent(new CustomEvent("smos:auth-changed", { detail: { userId: null } }));
    });
    expect(screen.getByTestId("undo-count")).toHaveTextContent("0");

    // 2. Login as userA and push an action
    act(() => {
      window.dispatchEvent(new CustomEvent("smos:auth-changed", { detail: { userId: "user-a" } }));
    });
    fireEvent.click(screen.getByRole("button", { name: "Push Undo Action" }));
    expect(screen.getByTestId("undo-count")).toHaveTextContent("1");

    // 3. Re-dispatch userA -> preserved
    act(() => {
      window.dispatchEvent(new CustomEvent("smos:auth-changed", { detail: { userId: "user-a" } }));
    });
    expect(screen.getByTestId("undo-count")).toHaveTextContent("1");

    // 4. Logout (null) -> cleared
    act(() => {
      window.dispatchEvent(new CustomEvent("smos:auth-changed", { detail: { userId: null } }));
    });
    expect(screen.getByTestId("undo-count")).toHaveTextContent("0");

    // 5. Login as userB -> starts clean
    act(() => {
      window.dispatchEvent(new CustomEvent("smos:auth-changed", { detail: { userId: "user-b" } }));
    });
    expect(screen.getByTestId("undo-count")).toHaveTextContent("0");
  });
});

describe("Step 4 P1-9, P1-10 & P2-22: CommandPalette capture Ctrl+K, POS dispatch deduplication & preset count", () => {
  it("captures Ctrl+K even when focused child calls stopPropagation in bubble phase", async () => {
    function CaptureHarness() {
      const [open, setOpen] = useState(false);
      return (
        <div>
          <input
            aria-label="Isolated editor input"
            onKeyDown={(e) => {
              e.stopPropagation();
            }}
          />
          <CommandPalette
            open={open}
            onOpen={() => setOpen(true)}
            onClose={() => setOpen(false)}
            allowedTabs={["pos", "appearance"]}
            userRole="owner"
            onNavigateTab={vi.fn()}
          />
        </div>
      );
    }

    render(
      <ThemeProvider>
        <CaptureHarness />
      </ThemeProvider>,
    );

    const isolatedInput = screen.getByLabelText("Isolated editor input");
    isolatedInput.focus();
    fireEvent.keyDown(isolatedInput, { key: "k", ctrlKey: true, bubbles: true, cancelable: true });

    expect(await screen.findByRole("dialog", { name: "Command palette" })).toBeInTheDocument();
  });

  it("fires onPosAction without duplicate onNavigateTab('pos'), falls back cleanly without onPosAction, and uses THEME_PRESETS.length", () => {
    const onNavigateTab = vi.fn();
    const onPosAction = vi.fn();
    const onClose = vi.fn();

    const { rerender } = render(
      <ThemeProvider>
        <CommandPalette
          open
          onClose={onClose}
          allowedTabs={["pos", "appearance"]}
          userRole="owner"
          onNavigateTab={onNavigateTab}
          onPosAction={onPosAction}
        />
      </ThemeProvider>,
    );

    // Dynamic preset count matches THEME_PRESETS.length (not stale hardcoded 24)
    expect(
      screen.getByText(new RegExp(`${THEME_PRESETS.length} themes`, "i")),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("option", { name: /POS: Fresh PLU & Scale Grid/i }));
    expect(onPosAction).toHaveBeenCalledTimes(1);
    expect(onPosAction).toHaveBeenCalledWith("open-plu");
    expect(onNavigateTab).not.toHaveBeenCalled();

    // Without onPosAction prop, fallback navigates once and dispatches smos:pos-command
    const dispatchedActions: string[] = [];
    const listener = (ev: Event) => {
      dispatchedActions.push((ev as CustomEvent<{ action: string }>).detail.action);
    };
    window.addEventListener("smos:pos-command", listener);
    try {
      rerender(
        <ThemeProvider>
          <CommandPalette
            open
            onClose={onClose}
            allowedTabs={["pos", "appearance"]}
            userRole="owner"
            onNavigateTab={onNavigateTab}
          />
        </ThemeProvider>,
      );

      fireEvent.click(screen.getByRole("option", { name: /POS: Parked Baskets/i }));
      expect(onNavigateTab).toHaveBeenCalledTimes(1);
      expect(onNavigateTab).toHaveBeenCalledWith("pos");
      expect(dispatchedActions).toEqual(["open-parked"]);
    } finally {
      window.removeEventListener("smos:pos-command", listener);
    }
  });
});

describe("Step 4 P1-9 (FE-1): PosTerminalView handles all 5 smos:pos-command actions", () => {
  it("handles open-plu, open-parked, open-shift, recent-receipts, and flush-offline", async () => {
    let salesFlushCalls = 0;
    window.localStorage.setItem(
      OFFLINE_QUEUE_KEY,
      JSON.stringify([
        {
          id: "01950000-0000-7000-8000-000000000901",
          registerCode: "REG-01",
          receiptNo: "OFFLINE-001",
          kind: "sale",
          soldAt: new Date().toISOString(),
          originCashierId: "u-cashier",
          lines: [
            {
              id: "01950000-0000-7000-8000-000000000902",
              productId: "01950000-0000-7000-8000-000000000903",
              scannedBarcode: "1234567890123",
              packLabel: "Single",
              packQty: 1,
              qtyPacks: 1,
              unitPriceCents: 100,
              discountCents: 0,
              taxRateBp: 0,
              taxCents: 0,
              lineTotalCents: 100,
            },
          ],
          payments: [{ id: "01950000-0000-7000-8000-000000000904", method: "cash", amountCents: 100 }],
        },
      ]),
    );

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/pos/bootstrap")) {
        return jsonResponse({
          products: [],
          barcodes: [],
          taxRates: [],
          promotions: [],
          basketRules: [],
        });
      }
      if (url.includes("/api/pos/shifts/active")) {
        return jsonResponse({ shift: null });
      }
      if (url.includes("/api/store-settings")) {
        return jsonResponse({
          storeSettings: {
            id: "default",
            storeName: "SupermarketOS Test",
            primaryCurrency: "USD",
            storeTimezone: "Asia/Phnom_Penh",
            loyaltyEarnRatePerDollar: 1,
            taxInclusivePricing: false,
            receiptFooterText: "Thank you",
          },
        });
      }
      if (url.includes("/api/pos/parked")) {
        return jsonResponse({ baskets: [] });
      }
      if (url.includes("/api/pos/recent-sales")) {
        return jsonResponse({ sales: [] });
      }
      if (url.includes("/api/pos/sales")) {
        salesFlushCalls += 1;
        return jsonResponse({ id: "01950000-0000-7000-8000-000000000901", duplicate: false }, 201);
      }
      return jsonResponse({});
    });

    render(
      <ThemeProvider>
        <PosTerminalView
          cashierUserId="u-cashier"
          cashierName="Cashier 1"
          userRole="cashier"
          isActive={true}
          catalogRefreshTick={0}
        />
      </ThemeProvider>,
    );

    await waitFor(() => {
      expect(screen.getByPlaceholderText(/Scan barcode or enter PLU/i)).toBeInTheDocument();
    });

    // 1. open-plu
    act(() => {
      window.dispatchEvent(new CustomEvent("smos:pos-command", { detail: { action: "open-plu" } }));
    });
    expect(await screen.findByLabelText("Close fresh PLU scale")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Close fresh PLU scale"));

    // 2. open-parked
    act(() => {
      window.dispatchEvent(new CustomEvent("smos:pos-command", { detail: { action: "open-parked" } }));
    });
    expect(await screen.findByLabelText("Close parked baskets")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Close parked baskets"));

    // 3. open-shift
    act(() => {
      window.dispatchEvent(new CustomEvent("smos:pos-command", { detail: { action: "open-shift" } }));
    });
    expect(await screen.findByText(/Open Register Shift/i)).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });

    // 4. recent-receipts
    act(() => {
      window.dispatchEvent(
        new CustomEvent("smos:pos-command", { detail: { action: "recent-receipts" } }),
      );
    });
    expect(await screen.findByText(/Recent POS Receipts/i)).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });

    // 5. flush-offline
    act(() => {
      window.dispatchEvent(
        new CustomEvent("smos:pos-command", { detail: { action: "flush-offline" } }),
      );
    });
    await waitFor(() => {
      expect(salesFlushCalls).toBe(1);
    });
  });
});

describe("Step 4 P1-13 & P1-14: AppearanceView APG accordion structure & collapsed inert", () => {
  it("wraps accordion trigger buttons in h2 (zero headings/paragraphs inside buttons) and marks collapsed drawers inert", () => {
    const { container } = render(
      <ThemeProvider>
        <AppearanceView userRole="owner" allowedTabs={["overview", "pos", "appearance"]} />
      </ThemeProvider>,
    );

    const triggers = Array.from(
      container.querySelectorAll<HTMLButtonElement>("button.pm-slow-dropdown-trigger"),
    );
    expect(triggers.length).toBeGreaterThanOrEqual(4);

    for (const btn of triggers) {
      expect(btn.querySelectorAll("h1,h2,h3,h4,h5,h6,p")).toHaveLength(0);
      expect(btn.closest("h2")).not.toBeNull();
    }

    // Initially Theme drawer is open, while Font / Motion / Sound drawers are collapsed & inert
    const drawers = Array.from(
      container.querySelectorAll<HTMLElement>(".pm-slow-dropdown-drawer"),
    );
    expect(drawers.length).toBeGreaterThanOrEqual(4);
    for (const drawer of drawers) {
      const isOpen = drawer.classList.contains("is-open");
      const isInert =
        Boolean((drawer as HTMLElement & { inert?: boolean }).inert) || drawer.hasAttribute("inert");
      expect(isInert).toBe(!isOpen);
    }

    // Opening Font drawer clears inert on it
    const fontTrigger = screen.getByTestId("appearance-font-dropdown-trigger");
    const fontDrawerId = fontTrigger.getAttribute("aria-controls")!;
    const fontDrawer = document.getElementById(fontDrawerId) as HTMLElement & { inert?: boolean };
    expect(Boolean(fontDrawer.inert) || fontDrawer.hasAttribute("inert")).toBe(true);

    fireEvent.click(fontTrigger);
    expect(Boolean(fontDrawer.inert) || fontDrawer.hasAttribute("inert")).toBe(false);
  });
});

describe("Step 4 P1-13 (FE-4): ThemeQuickPopover background inert lock & collapsed drawer inert", () => {
  it("marks background siblings inert & aria-hidden while open, marks collapsed drawers inert, and restores on Escape close", async () => {
    function PopoverA11yHarness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <div data-testid="background-app-shell">
            <button type="button" onClick={() => setOpen(true)}>
              Open Quick Theme
            </button>
          </div>
          <ThemeQuickPopover open={open} onClose={() => setOpen(false)} />
        </>
      );
    }

    render(
      <ThemeProvider>
        <PopoverA11yHarness />
      </ThemeProvider>,
    );

    const bgWrapper = screen.getByTestId("background-app-shell").parentElement as HTMLElement & {
      inert?: boolean;
    };
    const trigger = screen.getByRole("button", { name: "Open Quick Theme" });
    fireEvent.click(trigger);

    const dialog = await screen.findByRole("dialog", { name: "Appearance settings" });
    expect(dialog).toBeInTheDocument();

    // Background sibling container must be inert + aria-hidden while popover is open
    expect(bgWrapper.inert).toBe(true);
    expect(bgWrapper.getAttribute("aria-hidden")).toBe("true");

    // Collapsed drawers inside ThemeQuickPopover must carry inert
    const popoverDrawers = Array.from(
      dialog.querySelectorAll<HTMLElement>(".pm-slow-dropdown-drawer"),
    );
    expect(popoverDrawers.length).toBeGreaterThanOrEqual(2);
    for (const d of popoverDrawers) {
      const isInert =
        Boolean((d as HTMLElement & { inert?: boolean }).inert) || d.hasAttribute("inert");
      expect(isInert).toBe(true);
    }

    // Escape closes and restores background sibling
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Appearance settings" })).not.toBeInTheDocument();
    expect(bgWrapper.inert).toBe(false);
    expect(bgWrapper.getAttribute("aria-hidden")).toBeNull();
  });

  it("restores background inert/aria-hidden cleanly even when a nested ModalDialog closes before ThemeQuickPopover (P1-13 regression)", async () => {
    function NestedOverlayHarness() {
      const [modalOpen, setModalOpen] = useState(false);
      const [popoverOpen, setPopoverOpen] = useState(false);
      return (
        <>
          <div data-testid="app-shell">
            <button type="button" onClick={() => setModalOpen(true)}>
              Open Modal
            </button>
          </div>
          <ModalDialog
            open={modalOpen}
            onClose={() => setModalOpen(false)}
            ariaLabel="Underlying modal"
          >
            <p>Modal content</p>
            <button
              type="button"
              data-testid="open-popover-btn"
              onClick={() => setPopoverOpen(true)}
            >
              Open Popover
            </button>
            <button
              type="button"
              data-testid="close-modal-btn"
              onClick={() => setModalOpen(false)}
            >
              Close Modal
            </button>
          </ModalDialog>
          <ThemeQuickPopover open={popoverOpen} onClose={() => setPopoverOpen(false)} />
        </>
      );
    }

    render(
      <ThemeProvider>
        <NestedOverlayHarness />
      </ThemeProvider>,
    );

    const appWrapper = screen.getByTestId("app-shell").parentElement as HTMLElement & {
      inert?: boolean;
    };

    fireEvent.click(screen.getByRole("button", { name: "Open Modal" }));
    expect(await screen.findByRole("dialog", { name: "Underlying modal" })).toBeInTheDocument();
    expect(appWrapper.inert).toBe(true);

    // Open ThemeQuickPopover on top of ModalDialog, then close ModalDialog first, then close ThemeQuickPopover
    fireEvent.click(screen.getByTestId("open-popover-btn"));
    expect(await screen.findByRole("dialog", { name: "Appearance settings" })).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("close-modal-btn"));
    expect(screen.queryByRole("dialog", { name: "Underlying modal" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Close appearance settings" }));
    expect(screen.queryByRole("dialog", { name: "Appearance settings" })).not.toBeInTheDocument();

    // Once ALL overlays are closed, appWrapper must NOT remain permanently inert or aria-hidden!
    expect(appWrapper.inert).toBe(false);
    expect(appWrapper.getAttribute("aria-hidden")).toBeNull();
  });
});
