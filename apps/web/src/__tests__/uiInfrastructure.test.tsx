import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UserRole } from "@supermarket/shared/dtos";
import { App } from "../App";
import { ThemeProvider, useTheme } from "../theme/ThemeProvider";
import { AppearanceView } from "../views/AppearanceView";

interface MockUser {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
}

const OWNER_USER: MockUser = {
  id: "u-owner-1",
  username: "owner1",
  displayName: "Store Owner",
  role: "owner",
};

const MANAGER_USER: MockUser = {
  id: "u-mgr-1",
  username: "manager1",
  displayName: "Shift Manager",
  role: "manager",
};

const ACCOUNTANT_USER: MockUser = {
  id: "u-acct-1",
  username: "acct1",
  displayName: "Store Accountant",
  role: "accountant",
};

const CASHIER_USER: MockUser = {
  id: "u-cashier-1",
  username: "cashier1",
  displayName: "Lane Cashier",
  role: "cashier",
};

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
  document.body.className = "";
}

function mockAppFetch(options: {
  user: MockUser | null;
  visualOverrides?: Record<
    string,
    {
      componentId: string;
      revisionId: string;
      props: Record<string, unknown>;
      updatedAt: string;
    }
  >;
  userSettings?: Record<string, unknown>;
}) {
  const { user, visualOverrides = {}, userSettings } = options;

  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = typeof input === "string" ? input : input.toString();
    const method = (init?.method ?? "GET").toUpperCase();

    if (url.includes("/api/auth/me")) {
      return jsonResponse({ user });
    }
    if (url.includes("/api/meta")) {
      return jsonResponse({ departments: [], suppliers: [] });
    }
    if (url.includes("/api/inventory/margin-alerts")) {
      return jsonResponse({ alerts: [] });
    }
    if (url.includes("/api/inventory/expiry-alerts")) {
      return jsonResponse({ items: [] });
    }
    if (url.includes("/api/ui-layout/__user_settings__")) {
      const prefs = userSettings ?? {
        themeState: { theme: "crystal", quickTheme: "navy" },
      };
      const layout = {
        page: "__user_settings__",
        elements: [
          {
            id: "workspace-preferences-v1",
            type: "settings",
            label: "Workspace Preferences",
            x: 0,
            y: 0,
            width: 0,
            height: 0,
            zIndex: 0,
            locked: false,
            style: prefs,
          },
        ],
        is_locked: false,
        updated_at: "2026-12-04T00:00:00Z",
        preferences: prefs,
      };
      if (method === "GET") {
        return jsonResponse({ layout });
      }
      return jsonResponse({ ok: true, layout });
    }
    if (url.includes("/api/v1/ai-visual-editor/components")) {
      return jsonResponse({
        components: [
          {
            componentId: "overview.kpi-strip",
            label: "Overview KPI Strip",
            route: "/?tab=overview",
            selector: '[data-ai-component="overview.kpi-strip"]',
            properties: [
              { key: "padding", label: "Padding", type: "number", defaultValue: 16 },
              { key: "density", label: "Density", type: "select", defaultValue: "comfortable" },
            ],
          },
        ],
        overrides: visualOverrides,
      });
    }
    if (url.includes("/api/v1/ai-visual-editor/overrides")) {
      return jsonResponse({ overrides: visualOverrides });
    }
    if (url.includes("/api/analytics/overview") || url.includes("/api/overview")) {
      return jsonResponse({
        days: 30,
        kpis: {
          receiptCount: 0,
          grossSalesCents: 0,
          netSalesCents: 0,
          discountsCents: 0,
          taxCents: 0,
          cogsCents: 0,
          grossProfitCents: 0,
          grossMarginBp: 0,
          avgTransactionValueCents: 0,
          shrinkageCostCents: 0,
          shrinkageRateBp: 0,
          totalSkus: 0,
          totalBarcodes: 0,
          inventoryCostValueCents: 0,
        },
        dailyTrend: [],
        hourlyTraffic: [],
        paymentMix: [],
      });
    }
    if (url.includes("/api/analytics/departments")) {
      return jsonResponse({ departments: [] });
    }
    if (url.includes("/api/ai/briefing")) {
      return jsonResponse({ error: "Briefing unavailable in unit test" }, 503);
    }
    if (url.includes("/api/pos/parked-baskets")) {
      return jsonResponse({ baskets: [] });
    }
    if (url.includes("/api/pos/shifts/active")) {
      return jsonResponse({ shift: null });
    }
    if (url.includes("/api/pos/bootstrap")) {
      return jsonResponse({ status: "unavailable" }, 503);
    }
    if (url.includes("/api/operations/ap/invoices")) {
      return jsonResponse({ invoices: [] });
    }
    if (url.includes("/api/operations/receiving")) {
      return jsonResponse({ receipts: [] });
    }
    return jsonResponse({});
  });
}

function mockMatchMedia(mobileMatches: boolean) {
  const original = window.matchMedia;
  const stub = vi.fn().mockImplementation((query: string) => ({
    matches: query.includes("max-width: 820px") ? mobileMatches : false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: stub,
  });
  return () => {
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: original,
    });
  };
}

beforeEach(() => {
  resetDomState();
});

afterEach(() => {
  vi.restoreAllMocks();
  resetDomState();
});

describe("Wave 3 ThemeProvider foundation", () => {
  it("defaults to warm-editorial/light, syncs data-theme across light/dark presets, supports dual-color overrides, and hydrates on smos:auth-changed", async () => {
    const fetchSpy = mockAppFetch({
      user: OWNER_USER,
      userSettings: { themeState: { theme: "emerald", quickTheme: "dark" } },
    });

    function ThemeProbe() {
      const ctx = useTheme();
      return (
        <div>
          <span data-testid="probe-theme">{ctx.theme}</span>
          <span data-testid="probe-quick">{ctx.quickTheme}</span>
          <span data-testid="probe-custom-primary">{String(ctx.hasCustomPrimary)}</span>
          <span data-testid="probe-custom-secondary">{String(ctx.hasCustomSecondary)}</span>
          <button type="button" onClick={() => ctx.setTheme("porcelain")}>
            Use Porcelain
          </button>
          <button type="button" onClick={() => ctx.setTheme("violet")}>
            Use Violet
          </button>
          <button
            type="button"
            onClick={() => {
              ctx.setCustomPrimary("#0E2A5C");
              ctx.setCustomSecondary("#2DD4BF");
            }}
          >
            Set Dual Colors
          </button>
          <button type="button" onClick={() => ctx.resetThemeColors()}>
            Reset Colors
          </button>
        </div>
      );
    }

    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    );

    expect(screen.getByTestId("probe-theme")).toHaveTextContent("warm-editorial");
    expect(screen.getByTestId("probe-quick")).toHaveTextContent("light");
    expect(document.documentElement.dataset.pmTheme).toBe("warm-editorial");
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement.dataset.pmPolarity).toBe("light");

    fireEvent.click(screen.getByRole("button", { name: "Use Porcelain" }));
    expect(document.documentElement.dataset.pmTheme).toBe("porcelain");
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement.dataset.pmPolarity).toBe("light");

    fireEvent.click(screen.getByRole("button", { name: "Use Violet" }));
    expect(document.documentElement.dataset.pmTheme).toBe("violet");
    expect(document.documentElement.dataset.theme).toBe("dark");

    fireEvent.click(screen.getByRole("button", { name: "Set Dual Colors" }));
    expect(screen.getByTestId("probe-custom-primary")).toHaveTextContent("true");
    expect(screen.getByTestId("probe-custom-secondary")).toHaveTextContent("true");
    expect(document.documentElement.dataset.pmCustomPrimary).toBe("true");
    expect(document.documentElement.dataset.pmCustomSecondary).toBe("true");
    expect(
      document.documentElement.style.getPropertyValue("--pm-accent").toLowerCase(),
    ).toBe("#2dd4bf");

    fireEvent.click(screen.getByRole("button", { name: "Reset Colors" }));
    expect(screen.getByTestId("probe-custom-primary")).toHaveTextContent("false");
    expect(screen.getByTestId("probe-custom-secondary")).toHaveTextContent("false");

    window.dispatchEvent(
      new CustomEvent("smos:auth-changed", { detail: { userId: OWNER_USER.id } }),
    );

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringContaining("/api/ui-layout/__user_settings__"),
        expect.anything(),
      );
    });
    await waitFor(() => {
      expect(document.documentElement.dataset.pmTheme).toBe("emerald");
    });
  });
});

describe("Wave 3 AppearanceView + ThinkingMotionStudio wiring", () => {
  it("renders ThinkingMotionStudio inside AppearanceView without needing a custom slot", () => {
    render(
      <ThemeProvider>
        <AppearanceView
          userRole="owner"
          allowedTabs={["overview", "pos", "catalog", "appearance"]}
        />
      </ThemeProvider>,
    );

    const motionSection = screen.getByRole("region", { name: /Thinking Motion V2/i });
    expect(motionSection).toBeInTheDocument();
    expect(within(motionSection).getByTestId("thinking-motion-studio")).toBeInTheDocument();
  });
});

describe("Wave 3 App shell, role RBAC, POS clarity & mobile sidebar isolation", () => {
  it("renders #nav-appearance across roles, syncs data-pos-active, and wires Ctrl+K CommandPalette filtering", async () => {
    mockAppFetch({ user: CASHIER_USER });

    const { unmount } = render(<App />);

    const navPos = await waitFor(() => {
      const btn = document.getElementById("nav-pos");
      expect(btn).not.toBeNull();
      return btn as HTMLButtonElement;
    });
    const navAppearance = document.getElementById("nav-appearance");
    expect(navAppearance).not.toBeNull();

    // Cashier starts on POS -> data-pos-active="true"
    await waitFor(() => {
      expect(document.documentElement.dataset.posActive).toBe("true");
    });

    // Ctrl+K inside App opens CommandPalette filtered to cashier-allowed commands
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    const palette = await screen.findByRole("dialog", { name: "Command palette" });
    expect(within(palette).getByRole("option", { name: /Offline-First POS/i })).toBeInTheDocument();
    expect(
      within(palette).queryByRole("option", { name: /Owner AI Visual Editor/i }),
    ).not.toBeInTheDocument();
    expect(
      within(palette).queryByRole("option", { name: /AI Store Copilot/i }),
    ).not.toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });

    // Switching away from POS flips data-pos-active to "false"
    fireEvent.click(navAppearance as HTMLButtonElement);
    await waitFor(() => {
      expect(document.documentElement.dataset.posActive).toBe("false");
    });

    fireEvent.click(navPos);
    await waitFor(() => {
      expect(document.documentElement.dataset.posActive).toBe("true");
    });

    unmount();
    expect(document.documentElement.dataset.posActive).toBeUndefined();
  });

  it("retains #nav-operations for accountant and enforces inert isolation + Escape focus restore on mobile viewport", async () => {
    const restoreMatchMedia = mockMatchMedia(true);
    mockAppFetch({ user: ACCOUNTANT_USER });

    try {
      render(<App />);

      const mobileToggle = await waitFor(() => {
        const btn = document.getElementById("mobile-nav-toggle-btn");
        expect(btn).not.toBeNull();
        return btn as HTMLButtonElement;
      });

      const sidebar = document.getElementById("primary-sidebar") as
        | (HTMLElement & { inert?: boolean })
        | null;
      const main = document.getElementById("pm-main-content") as
        | (HTMLElement & { inert?: boolean })
        | null;

      expect(sidebar).not.toBeNull();
      expect(main).not.toBeNull();
      expect(document.getElementById("nav-operations")).not.toBeNull();
      expect(document.getElementById("nav-appearance")).not.toBeNull();

      await waitFor(() => {
        expect(sidebar?.inert).toBe(true);
      });

      mobileToggle.focus();
      fireEvent.click(mobileToggle);

      await waitFor(() => {
        expect(sidebar).toHaveAttribute("role", "dialog");
        expect(sidebar).toHaveAttribute("aria-modal", "true");
        expect(sidebar?.inert).toBe(false);
        expect(main?.inert).toBe(true);
        expect(main).toHaveAttribute("aria-hidden", "true");
      });

      fireEvent.keyDown(document, { key: "Escape" });

      await waitFor(() => {
        expect(sidebar).not.toHaveAttribute("aria-modal");
        expect(sidebar?.inert).toBe(true);
        expect(main?.inert).toBe(false);
        expect(main).not.toHaveAttribute("aria-hidden");
        expect(document.activeElement).toBe(mobileToggle);
      });
    } finally {
      restoreMatchMedia();
    }
  });
});

describe("Wave 3 Owner AI Visual Editor RBAC vs read-only overrides", () => {
  it("shows AI Visual Editor trigger and floating bar for owner", async () => {
    mockAppFetch({ user: OWNER_USER });

    render(<App />);

    const trigger = await screen.findByTestId("ai-visual-editor-trigger");
    expect(trigger).toBeInTheDocument();

    fireEvent.click(trigger);
    expect(await screen.findByTestId("ai-visual-editor-floating-bar")).toBeInTheDocument();
  });

  it("hides AI Visual Editor edit controls from non-owner while applying saved overrides read-only", async () => {
    mockAppFetch({
      user: MANAGER_USER,
      visualOverrides: {
        "overview.kpi-strip": {
          componentId: "overview.kpi-strip",
          revisionId: "rev-mgr-1",
          props: { padding: 28, density: "spacious" },
          updatedAt: "2026-12-03T12:00:00Z",
        },
      },
    });

    const { container } = render(<App />);

    await waitFor(() => {
      const target = container.querySelector('[data-ai-component="overview.kpi-strip"]');
      expect(target).not.toBeNull();
      expect(target).toHaveAttribute("data-ai-overridden", "true");
      expect(target).toHaveAttribute("data-ai-density", "spacious");
    });

    expect(screen.queryByTestId("ai-visual-editor-trigger")).not.toBeInTheDocument();
    expect(screen.queryByTestId("ai-visual-editor-floating-bar")).not.toBeInTheDocument();
  });
});
