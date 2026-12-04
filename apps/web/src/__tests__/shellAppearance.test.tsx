import { useState } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LoginScreen } from "../components/LoginScreen";
import { CommandPalette } from "../components/layout/CommandPalette";
import { ThemeQuickPopover } from "../components/layout/ThemeQuickPopover";
import { ThemeProvider } from "../theme/ThemeProvider";
import { AppearanceView } from "../views/AppearanceView";
import { CustomerDisplayView } from "../views/CustomerDisplayView";
import { PosTerminalView } from "../views/PosTerminalView";

function resetDomThemeState() {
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
  resetDomThemeState();
});

afterEach(() => {
  vi.restoreAllMocks();
  resetDomThemeState();
});

describe("Wave 2 AppearanceView studio", () => {
  it("renders 25 themes with category filters, switches presets, configures motion/contrast/fonts, and renders thinkingMotionSlot", () => {
    render(
      <ThemeProvider>
        <AppearanceView
          userRole="owner"
          allowedTabs={["overview", "pos", "catalog", "admin", "appearance"]}
          thinkingMotionSlot={<div data-testid="custom-thinking-slot">Thinking Motion Slot</div>}
        />
      </ThemeProvider>,
    );

    const themePanel = screen.getByTestId("appearance-theme-dropdown-panel");
    const glassCard = screen.getByTestId("appearance-glass-card");

    expect(screen.getByRole("heading", { name: /Appearance Studio/i })).toBeInTheDocument();
    expect(within(themePanel).getByRole("tab", { name: /All \(25\)/i })).toBeInTheDocument();
    expect(screen.getByTestId("custom-thinking-slot")).toBeInTheDocument();

    // Category filter updates displayed presets
    fireEvent.click(within(themePanel).getByRole("tab", { name: /Classic \(10\)/i }));
    fireEvent.click(within(themePanel).getByRole("button", { name: /Porcelain/i }));
    expect(document.documentElement.dataset.pmTheme).toBe("porcelain");
    expect(document.documentElement.dataset.theme).toBe("light");

    // Motion Speed + High Contrast + Glass Intensity updates root dataset
    fireEvent.click(within(glassCard).getByRole("button", { name: /^Reduced$/i }));
    expect(document.documentElement.dataset.pmMotion).toBe("reduced");

    fireEvent.click(within(glassCard).getByRole("button", { name: /^Ultra$/i }));
    expect(document.documentElement.dataset.pmGlass).toBe("ultra");

    fireEvent.click(within(glassCard).getByRole("switch", { name: /High Contrast/i }));
    expect(document.documentElement.dataset.pmContrast).toBe("high");

    // Open Font Panel & switch to JetBrains Mono
    fireEvent.click(screen.getByRole("button", { name: /Open Font Panel/i }));
    expect(screen.getByTestId("appearance-font-dropdown-trigger")).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    const fontPanel = screen.getByTestId("appearance-font-dropdown-panel");
    fireEvent.click(within(fontPanel).getByRole("button", { name: /JetBrains Mono/i }));
    expect(document.documentElement.dataset.pmFont).toBe("jetbrains-tech");

    // Expand Sound & Audio panel
    fireEvent.click(screen.getByTestId("appearance-sound-dropdown-trigger"));
    expect(screen.getByText(/Master Audio & Volume/i)).toBeInTheDocument();

    // Reset theme back to default warm-editorial
    fireEvent.click(within(themePanel).getByRole("button", { name: /^Reset$/i }));
    expect(document.documentElement.dataset.pmTheme).toBe("warm-editorial");
    expect(document.documentElement.dataset.theme).toBe("light");
  });

  it("opens requested section from ?sub=sounds query parameter", () => {
    window.history.replaceState(null, "", "/?tab=appearance&sub=sounds");
    render(
      <ThemeProvider>
        <AppearanceView userRole="manager" allowedTabs={["overview", "pos", "appearance"]} />
      </ThemeProvider>,
    );

    expect(screen.getByTestId("appearance-sound-dropdown-trigger")).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });
});

describe("Wave 2 CommandPalette accessibility, RBAC & Ctrl/Cmd+K", () => {
  it("opens on Ctrl+K / Cmd+K, enforces RBAC for cashier vs owner, supports arrow navigation, and closes on Escape", async () => {
    const onNavigateTab = vi.fn();
    const onPosAction = vi.fn();
    const onToggleVisualEditor = vi.fn();

    function CashierHarness() {
      const [open, setOpen] = useState(false);
      return (
        <div>
          <button type="button" onClick={() => setOpen(true)}>
            Trigger Palette
          </button>
          <CommandPalette
            open={open}
            onOpen={() => setOpen(true)}
            onClose={() => setOpen(false)}
            allowedTabs={["pos", "catalog"]}
            userRole="cashier"
            onNavigateTab={onNavigateTab}
            onPosAction={onPosAction}
            onToggleVisualEditor={onToggleVisualEditor}
          />
        </div>
      );
    }

    const { unmount } = render(
      <ThemeProvider>
        <CashierHarness />
      </ThemeProvider>,
    );

    const trigger = screen.getByRole("button", { name: "Trigger Palette" });
    trigger.focus();

    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    const dialog = await screen.findByRole("dialog", { name: "Command palette" });
    expect(dialog).toHaveAttribute("aria-modal", "true");

    // Cashier sees permitted tabs + POS actions + Appearance Studio + Feedback + Guided Tour
    expect(screen.getByRole("option", { name: /Offline-First POS/i })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /POS: Fresh PLU & Scale Grid/i })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /Appearance Studio/i })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /Send Feedback/i })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /Guided Navigation Tour/i })).toBeInTheDocument();

    // Cashier must NOT see forbidden admin, AI Copilot, or Owner AI Visual Editor
    expect(screen.queryByRole("option", { name: /Governance & Audit/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /AI Store Copilot/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /Owner AI Visual Editor/i })).not.toBeInTheDocument();

    // Search filters to Fresh PLU action and Enter executes + closes without duplicate onNavigateTab("pos")
    const searchInput = screen.getByRole("combobox", { name: /Search commands/i });
    fireEvent.change(searchInput, { target: { value: "scale" } });
    fireEvent.keyDown(searchInput, { key: "Enter" });
    expect(onPosAction).toHaveBeenCalledWith("open-plu");
    expect(onNavigateTab).not.toHaveBeenCalledWith("pos");
    expect(screen.queryByRole("dialog", { name: "Command palette" })).not.toBeInTheDocument();

    // Reopen via Cmd+K, ArrowDown navigates, Escape closes & restores focus
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    const reopenedInput = await screen.findByRole("combobox", { name: /Search commands/i });
    const firstOpt = screen.getByRole("option", { name: /Offline-First POS/i });
    const secondOpt = screen.getByRole("option", { name: /Catalog & Multi-UOM/i });
    expect(firstOpt).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(reopenedInput, { key: "ArrowDown" });
    expect(secondOpt).toHaveAttribute("aria-selected", "true");

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Command palette" })).not.toBeInTheDocument();
    expect(document.activeElement).toBe(trigger);
    unmount();

    // Owner sees AI Store Copilot & Owner AI Visual Editor
    render(
      <ThemeProvider>
        <CommandPalette
          open
          onClose={vi.fn()}
          allowedTabs={["overview", "pos", "admin", "appearance"]}
          userRole="owner"
          onNavigateTab={onNavigateTab}
          onToggleVisualEditor={onToggleVisualEditor}
        />
      </ThemeProvider>,
    );
    expect(screen.getByRole("option", { name: /AI Store Copilot/i })).toBeInTheDocument();
    const editorOption = screen.getByRole("option", { name: /Owner AI Visual Editor/i });
    fireEvent.click(editorOption);
    expect(onToggleVisualEditor).toHaveBeenCalledTimes(1);
  });
});

describe("Wave 2 ThemeQuickPopover", () => {
  it("switches presets, integrates ThemeColorEditor compact with dirty backdrop guard, and closes cleanly on Escape", async () => {
    const onOpenAppearance = vi.fn();

    function PopoverHarness() {
      const [open, setOpen] = useState(false);
      return (
        <div>
          <button type="button" onClick={() => setOpen(true)}>
            Theme Menu
          </button>
          <ThemeQuickPopover
            open={open}
            onClose={() => setOpen(false)}
            onOpenAppearance={onOpenAppearance}
          />
        </div>
      );
    }

    render(
      <ThemeProvider>
        <PopoverHarness />
      </ThemeProvider>,
    );

    const trigger = screen.getByRole("button", { name: "Theme Menu" });
    trigger.focus();
    fireEvent.click(trigger);

    const dialog = await screen.findByRole("dialog", { name: "Appearance settings" });
    expect(dialog).toHaveAttribute("aria-modal", "true");

    // Expand Theme selector and switch to Daylight Quartz (solar-glass)
    fireEvent.click(screen.getByRole("button", { name: /Theme · Warm Editorial/i }));
    fireEvent.click(screen.getByRole("button", { name: /Daylight Quartz/i }));
    expect(document.documentElement.dataset.pmTheme).toBe("solar-glass");

    // Expand Colors section (compact ThemeColorEditor) & dirty primary hex input
    fireEvent.click(screen.getByRole("button", { name: /Colors ·/i }));
    const hexInput = screen.getByLabelText(/Primary color hex code/i);
    fireEvent.change(hexInput, { target: { value: "#123456" } });

    // Backdrop click is blocked while color edit is unapplied
    const backdrop = document.querySelector(".pm-popover-backdrop");
    expect(backdrop).not.toBeNull();
    fireEvent.click(backdrop!);
    expect(screen.getByRole("status")).toHaveTextContent(/Unapplied color/i);
    expect(screen.getByRole("dialog", { name: "Appearance settings" })).toBeInTheDocument();

    // Escape closes and restores focus to trigger button
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Appearance settings" })).not.toBeInTheDocument();
    expect(document.activeElement).toBe(trigger);

    // Reopen and click Open Appearance
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole("button", { name: /Open Appearance/i }));
    expect(onOpenAppearance).toHaveBeenCalledTimes(1);
  });
});

describe("Wave 2 LoginScreen PM glass layout & Adaptive POS Clarity Mode", () => {
  it("renders pm-auth-shell and preserves ThemeSwitcher surface IDs inside LoginScreen", () => {
    const onThemeChange = vi.fn();
    render(
      <ThemeProvider>
        <LoginScreen onLoggedIn={vi.fn()} theme="navy" onThemeChange={onThemeChange} />
      </ThemeProvider>,
    );

    expect(document.querySelector(".pm-auth-shell")).not.toBeNull();
    expect(document.querySelector(".pm-auth-card")).not.toBeNull();
    expect(document.querySelectorAll(".pm-auth-orb").length).toBe(2);
    expect(document.getElementById("login-username")).toBeInTheDocument();
    expect(document.getElementById("login-pin")).toBeInTheDocument();
    expect(document.getElementById("login-submit-btn")).toBeInTheDocument();

    fireEvent.click(document.getElementById("theme-btn-surface-light")!);
    expect(onThemeChange).toHaveBeenCalledWith("light");
  });

  it("marks PosTerminalView root with data-pos-clarity and data-cursor-ignore", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({}), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const { container } = render(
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
      const clarityRoot = container.querySelector('[data-pos-clarity="true"][data-cursor-ignore="true"]');
      expect(clarityRoot).not.toBeNull();
    });
  });

  it("marks CustomerDisplayView with POS Clarity Mode and manages html[data-pos-active] lifecycle", () => {
    const { container, unmount } = render(
      <ThemeProvider>
        <CustomerDisplayView />
      </ThemeProvider>,
    );

    const cfdShell = container.querySelector(".cfd-shell");
    expect(cfdShell).toHaveAttribute("data-pos-clarity", "true");
    expect(cfdShell).toHaveAttribute("data-cursor-ignore", "true");
    expect(document.documentElement.dataset.posActive).toBe("true");
    expect(document.getElementById("cfd-grand-total")).toBeInTheDocument();
    expect(document.getElementById("theme-btn-surface-navy")).toBeInTheDocument();

    unmount();
    expect(document.documentElement.dataset.posActive).toBeUndefined();
  });
});
