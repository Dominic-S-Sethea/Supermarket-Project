import {
  lazy,
  Suspense,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import type {
  LiveLowStockEventDto,
  LiveLowStockResolvedEventDto,
  UserRole,
} from "@supermarket/shared/dtos";
import {
  AlertTriangle,
  BarChart3,
  Boxes,
  Compass,
  Gift,
  Grid3X3,
  LogOut,
  type LucideIcon,
  Menu,
  MessageSquarePlus,
  PackageCheck,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  ScanBarcode,
  Search,
  ShieldCheck,
  Sparkles,
  Sun,
  TrendingUp,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { apiGet, apiPost, setUnauthorizedHandler } from "./api";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { LoginScreen, type SessionUser } from "./components/LoginScreen";
import { ThemeSwitcher } from "./components/ThemeSwitcher";
import { AIEditPanel } from "./components/aiVisualEditor/AIEditPanel";
import {
  AIEditFloatingBar,
  AIEditTopbarButton,
} from "./components/aiVisualEditor/AIEditToolbar";
import { AnnotationCanvas } from "./components/aiVisualEditor/AnnotationCanvas";
import { ComponentHighlighter } from "./components/aiVisualEditor/ComponentHighlighter";
import { FeedbackDrawer } from "./components/feedback/FeedbackDrawer";
import { GuidedNavigationOverlay } from "./components/guidedNavigation/GuidedNavigationOverlay";
import {
  CommandPalette,
  type CommandPalettePosAction,
} from "./components/layout/CommandPalette";
import { ThemeQuickPopover } from "./components/layout/ThemeQuickPopover";
import { ResolutionBanner } from "./components/ui/ResolutionBanner";
import { UndoToastHUD } from "./components/ui/UndoToastHUD";
import {
  AIVisualEditorProvider,
  useOptionalAIVisualEditor,
} from "./hooks/useAIVisualEditor";
import {
  GuidedNavigationProvider,
  useOptionalGuidedNavigation,
} from "./hooks/useGuidedNavigation";
import { UndoProvider, useOptionalUndo } from "./hooks/useUndo";
import { clearCfdState } from "./lib/cfdChannel";
import { clearPosCache, loadOfflineQueue } from "./lib/posCache";
import { readQueryParam, syncQueryParam } from "./lib/urlSync";
import {
  setUxTrackingRoute,
  startUxTracking,
  stopUxTracking,
} from "./lib/uxTracker";
import {
  THEME_PRESETS,
  ThemeProvider,
  useOptionalTheme,
  useTheme,
} from "./theme/ThemeProvider";

const AiCopilotDrawer = lazy(() =>
  import("./components/AiCopilotDrawer").then((m) => ({
    default: m.AiCopilotDrawer,
  })),
);
const AbcLossView = lazy(() =>
  import("./views/AbcLossView").then((m) => ({ default: m.AbcLossView })),
);
const AdminAuditView = lazy(() =>
  import("./views/AdminAuditView").then((m) => ({
    default: m.AdminAuditView,
  })),
);
const AppearanceView = lazy(() =>
  import("./views/AppearanceView").then((m) => ({
    default: m.AppearanceView,
  })),
);
const CatalogView = lazy(() =>
  import("./views/CatalogView").then((m) => ({ default: m.CatalogView })),
);
const ForecastingBasketView = lazy(() =>
  import("./views/ForecastingBasketView").then((m) => ({
    default: m.ForecastingBasketView,
  })),
);
const LoyaltyPromosView = lazy(() =>
  import("./views/LoyaltyPromosView").then((m) => ({
    default: m.LoyaltyPromosView,
  })),
);
const OperationsView = lazy(() =>
  import("./views/OperationsView").then((m) => ({
    default: m.OperationsView,
  })),
);
const OverviewView = lazy(() =>
  import("./views/OverviewView").then((m) => ({ default: m.OverviewView })),
);
const PosTerminalView = lazy(() =>
  import("./views/PosTerminalView").then((m) => ({
    default: m.PosTerminalView,
  })),
);
const ShiftDiagnosticsView = lazy(() =>
  import("./views/ShiftDiagnosticsView").then((m) => ({
    default: m.ShiftDiagnosticsView,
  })),
);

type TabId =
  | "overview"
  | "catalog"
  | "pos"
  | "operations"
  | "loyalty"
  | "abc-lp"
  | "forecasting"
  | "shift-diagnostics"
  | "admin"
  | "appearance";

interface MetaPayload {
  departments: { id: string; code: string; name: string }[];
  suppliers: { id: string; code: string; name: string }[];
}

const ROLE_TABS: Record<UserRole, TabId[]> = {
  owner: [
    "overview",
    "pos",
    "catalog",
    "operations",
    "loyalty",
    "abc-lp",
    "forecasting",
    "shift-diagnostics",
    "admin",
    "appearance",
  ],
  manager: [
    "overview",
    "pos",
    "catalog",
    "operations",
    "loyalty",
    "abc-lp",
    "forecasting",
    "shift-diagnostics",
    "admin",
    "appearance",
  ],
  cashier: ["pos", "catalog", "appearance"],
  stock_clerk: ["catalog", "operations", "appearance"],
  accountant: [
    "overview",
    "operations",
    "loyalty",
    "abc-lp",
    "forecasting",
    "shift-diagnostics",
    "admin",
    "appearance",
  ],
};

const TAB_LABELS: Record<TabId, string> = {
  overview: "Executive Overview",
  pos: "Offline-First POS",
  catalog: "Catalog & Multi-UOM",
  operations: "Receiving & FEFO",
  loyalty: "Loyalty & Promos",
  "shift-diagnostics": "Shift Diagnostics",
  "abc-lp": "ABC-XYZ & Loss Prev.",
  forecasting: "Forecasts & Basket AI",
  admin: "Governance & Audit",
  appearance: "Appearance Studio",
};

const DEFAULT_TOUR_BY_TAB: Partial<Record<TabId, string>> = {
  overview: "overview.kpis",
  pos: "pos.checkout",
  catalog: "catalog.search",
  operations: "operations.receiving",
  loyalty: "loyalty.customers",
  "abc-lp": "analytics.abc-lp",
  forecasting: "analytics.forecasting",
  "shift-diagnostics": "analytics.shift-diagnostics",
  admin: "admin.audit",
  appearance: "appearance.theme-selector",
};

const SIDEBAR_WIDTH_STORAGE_KEY = "smos-sidebar-width-v1";
const SIDEBAR_COLLAPSED_STORAGE_KEY = "smos-sidebar-collapsed-v1";
const DEFAULT_SIDEBAR_WIDTH = 248;
const COLLAPSED_SIDEBAR_WIDTH = 72;
const MIN_SIDEBAR_WIDTH = 208;
const MAX_SIDEBAR_WIDTH = 420;

function readInitialSidebarWidth(): number {
  if (typeof window === "undefined") return DEFAULT_SIDEBAR_WIDTH;
  try {
    const raw = window.localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY);
    if (!raw) return DEFAULT_SIDEBAR_WIDTH;
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= MIN_SIDEBAR_WIDTH && parsed <= MAX_SIDEBAR_WIDTH) {
      return Math.round(parsed);
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_SIDEBAR_WIDTH;
}

function readInitialSidebarCollapsed(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function resolveInitialTab(allowed: TabId[], defaultLanding?: string): TabId {
  const fromUrl = readQueryParam("tab") as TabId | null;
  if (fromUrl && allowed.includes(fromUrl)) {
    return fromUrl;
  }
  if (defaultLanding && allowed.includes(defaultLanding as TabId)) {
    return defaultLanding as TabId;
  }
  return allowed[0] ?? "appearance";
}

function emitAuthChanged(userId: string | null): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent("smos:auth-changed", { detail: { userId } }),
  );
}

const DEV_AUTO_LOGIN_ENABLED =
  import.meta.env.DEV &&
  import.meta.env.MODE === "development" &&
  import.meta.env.VITE_DEV_AUTO_LOGIN === "true";
const DEV_AUTO_LOGIN_USERNAME = DEV_AUTO_LOGIN_ENABLED
  ? String(import.meta.env.VITE_DEV_AUTO_LOGIN_USERNAME ?? "").trim()
  : "";
const DEV_AUTO_LOGIN_PIN = DEV_AUTO_LOGIN_ENABLED
  ? String(import.meta.env.VITE_DEV_AUTO_LOGIN_PIN ?? "").trim()
  : "";
const DEV_AUTO_LOGIN_PAUSED_KEY = "smos_dev_autologin_paused_v1";

function isDevAutoLoginPaused(): boolean {
  if (!DEV_AUTO_LOGIN_ENABLED) return true;
  try {
    return window.sessionStorage.getItem(DEV_AUTO_LOGIN_PAUSED_KEY) === "1";
  } catch {
    return false;
  }
}

function setDevAutoLoginPaused(paused: boolean): void {
  if (!DEV_AUTO_LOGIN_ENABLED) return;
  try {
    if (paused) {
      window.sessionStorage.setItem(DEV_AUTO_LOGIN_PAUSED_KEY, "1");
    } else {
      window.sessionStorage.removeItem(DEV_AUTO_LOGIN_PAUSED_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

interface AuthenticatedShellProps {
  user: SessionUser;
  activeTab: TabId;
  allowedTabs: TabId[];
  canUseAi: boolean;
  meta: MetaPayload;
  alertCounts: { margin: number; expiry: number; lowStock: number };
  liveLowStockBanner: LiveLowStockEventDto | null;
  onDismissLowStockBanner: () => void;
  apiStatus: "live" | "degraded" | "offline";
  copilotOpen: boolean;
  setCopilotOpen: (next: boolean | ((prev: boolean) => boolean)) => void;
  copilotInitialPrompt: string | null;
  setCopilotInitialPrompt: (prompt: string | null) => void;
  refreshTick: number;
  setRefreshTick: (updater: (t: number) => number) => void;
  posCatalogTick: number;
  setPosCatalogTick: (updater: (t: number) => number) => void;
  mobileNavOpen: boolean;
  setMobileNavOpen: (next: boolean | ((prev: boolean) => boolean)) => void;
  logoutQueueWarning: boolean;
  setLogoutQueueWarning: (next: boolean) => void;
  navigateToTab: (tab: TabId, subTab?: string) => void;
  loadMetaAndAlerts: (currentUser: SessionUser) => Promise<void>;
  handleLogout: (force?: boolean) => Promise<void>;
}

function AuthenticatedShell({
  user,
  activeTab,
  allowedTabs,
  canUseAi,
  meta,
  alertCounts,
  liveLowStockBanner,
  onDismissLowStockBanner,
  apiStatus,
  copilotOpen,
  setCopilotOpen,
  copilotInitialPrompt,
  setCopilotInitialPrompt,
  refreshTick,
  setRefreshTick,
  posCatalogTick,
  setPosCatalogTick,
  mobileNavOpen,
  setMobileNavOpen,
  logoutQueueWarning,
  setLogoutQueueWarning,
  navigateToTab,
  loadMetaAndAlerts,
  handleLogout,
}: AuthenticatedShellProps) {
  const {
    theme,
    quickTheme,
    setQuickTheme,
    ambientOrbs,
    soundSettings,
    toggleMuteSounds,
    preferences,
  } = useTheme();
  const guidedNav = useOptionalGuidedNavigation();
  const visualEditor = useOptionalAIVisualEditor();

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [themePopoverOpen, setThemePopoverOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [hasVisitedPos, setHasVisitedPos] = useState(() => activeTab === "pos");
  const [pendingPosCommand, setPendingPosCommand] =
    useState<CommandPalettePosAction | null>(null);
  const clearPendingPosCommand = useCallback(() => {
    setPendingPosCommand(null);
  }, []);

  useEffect(() => {
    if (activeTab === "pos") {
      setHasVisitedPos(true);
    }
  }, [activeTab]);
  const [sidebarWidth, setSidebarWidth] = useState<number>(readInitialSidebarWidth);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(
    readInitialSidebarCollapsed,
  );
  const [isResizingSidebar, setIsResizingSidebar] = useState(false);
  const cleanupSidebarResizeRef = useRef<(() => void) | null>(null);

  const [isMobileViewport, setIsMobileViewport] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(max-width: 820px)").matches
      : false,
  );
  const sidebarRef = useRef<HTMLElement>(null);
  const mobileToggleRef = useRef<HTMLButtonElement>(null);
  const prevMobileNavOpenRef = useRef(false);
  const mainContentRef = useRef<HTMLElement>(null);
  const mobileTopbarRef = useRef<HTMLElement>(null);

  useEffect(() => {
    return () => {
      cleanupSidebarResizeRef.current?.();
      cleanupSidebarResizeRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mq = window.matchMedia("(max-width: 820px)");
    const sync = () => {
      setIsMobileViewport(mq.matches);
      if (!mq.matches) setMobileNavOpen(false);
    };
    const onChange = () => {
      setIsMobileViewport(mq.matches);
      setMobileNavOpen(false);
    };
    sync();
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    }
    return undefined;
  }, [setMobileNavOpen]);

  // Keep collapsed mobile drawer non-focusable, and mark background header/main inert while mobile drawer is open (FE-16)
  useEffect(() => {
    const el = sidebarRef.current as (HTMLElement & { inert?: boolean }) | null;
    if (el) el.inert = isMobileViewport && !mobileNavOpen;
    const bgInert = isMobileViewport && mobileNavOpen;
    const mainEl = mainContentRef.current as (HTMLElement & { inert?: boolean }) | null;
    const hdrEl = mobileTopbarRef.current as (HTMLElement & { inert?: boolean }) | null;
    if (mainEl) {
      mainEl.inert = bgInert;
      if (bgInert) mainEl.setAttribute("aria-hidden", "true");
      else mainEl.removeAttribute("aria-hidden");
    }
    if (hdrEl) {
      hdrEl.inert = bgInert;
      if (bgInert) hdrEl.setAttribute("aria-hidden", "true");
      else hdrEl.removeAttribute("aria-hidden");
    }
  }, [isMobileViewport, mobileNavOpen]);

  // Close mobile navigation drawer on Escape, trap Tab focus while open, and restore trigger focus on close
  useEffect(() => {
    if (!isMobileViewport) {
      prevMobileNavOpenRef.current = mobileNavOpen;
      return;
    }

    if (mobileNavOpen) {
      const container = sidebarRef.current as (HTMLElement & { inert?: boolean }) | null;
      let focusRaf = 0;
      if (container) {
        container.inert = false;
        focusRaf = window.requestAnimationFrame(() => {
          const firstFocusable = container.querySelector<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
          );
          firstFocusable?.focus();
        });
      }

      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          e.preventDefault();
          setMobileNavOpen(false);
          return;
        }
        if (e.key !== "Tab" || !container) return;
        const focusables = Array.from(
          container.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        ).filter((node) => {
          const style = getComputedStyle(node);
          return (
            node.offsetParent !== null &&
            style.visibility !== "hidden" &&
            style.display !== "none"
          );
        });
        if (focusables.length === 0) return;
        const first = focusables[0]!;
        const last = focusables[focusables.length - 1]!;
        if (e.shiftKey) {
          if (
            document.activeElement === first ||
            !container.contains(document.activeElement)
          ) {
            e.preventDefault();
            last.focus();
          }
        } else if (
          document.activeElement === last ||
          !container.contains(document.activeElement)
        ) {
          e.preventDefault();
          first.focus();
        }
      };

      window.addEventListener("keydown", onKeyDown);
      prevMobileNavOpenRef.current = true;
      return () => {
        window.cancelAnimationFrame(focusRaf);
        window.removeEventListener("keydown", onKeyDown);
      };
    }

    if (prevMobileNavOpenRef.current) {
      prevMobileNavOpenRef.current = false;
      mobileToggleRef.current?.focus();
    }
    return undefined;
  }, [mobileNavOpen, isMobileViewport, setMobileNavOpen]);

  // Bridge custom workspace shell events (e.g. ResolutionBanner -> Appearance, CommandPalette -> overlays)
  useEffect(() => {
    const onNavigateAppearance = () => navigateToTab("appearance");
    const onOpenFeedback = () => setFeedbackOpen(true);
    const onOpenCopilot = () => {
      if (canUseAi) setCopilotOpen(true);
    };
    const onStartTour = () => {
      const targetDest =
        DEFAULT_TOUR_BY_TAB[activeTab] ?? "appearance.theme-selector";
      guidedNav?.startTour(targetDest, "show_me");
    };
    const onToggleEditor = () => {
      if (user.role === "owner") {
        visualEditor?.toggleEditor();
      }
    };

    window.addEventListener("smos:navigate-appearance", onNavigateAppearance);
    window.addEventListener("smos:open-feedback", onOpenFeedback);
    window.addEventListener("smos:open-copilot", onOpenCopilot);
    window.addEventListener("smos:start-guided-tour", onStartTour);
    window.addEventListener("smos:toggle-visual-editor", onToggleEditor);
    return () => {
      window.removeEventListener("smos:navigate-appearance", onNavigateAppearance);
      window.removeEventListener("smos:open-feedback", onOpenFeedback);
      window.removeEventListener("smos:open-copilot", onOpenCopilot);
      window.removeEventListener("smos:start-guided-tour", onStartTour);
      window.removeEventListener("smos:toggle-visual-editor", onToggleEditor);
    };
  }, [
    activeTab,
    canUseAi,
    guidedNav,
    navigateToTab,
    setCopilotOpen,
    user.role,
    visualEditor,
  ]);

  const persistSidebarWidth = (width: number) => {
    try {
      window.localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(width));
    } catch {
      // ignore storage errors
    }
  };

  const toggleSidebarCollapsed = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(
          SIDEBAR_COLLAPSED_STORAGE_KEY,
          next ? "1" : "0",
        );
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const handleSidebarResizeStart = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (sidebarCollapsed) return;
    event.preventDefault();
    cleanupSidebarResizeRef.current?.();
    const startX = event.clientX;
    const startWidth = sidebarWidth;
    setIsResizingSidebar(true);

    const onPointerMove = (moveEvent: PointerEvent) => {
      const next = Math.min(
        MAX_SIDEBAR_WIDTH,
        Math.max(MIN_SIDEBAR_WIDTH, Math.round(startWidth + (moveEvent.clientX - startX))),
      );
      setSidebarWidth(next);
    };

    const finishResize = (upEvent?: PointerEvent) => {
      if (upEvent) {
        const finalWidth = Math.min(
          MAX_SIDEBAR_WIDTH,
          Math.max(
            MIN_SIDEBAR_WIDTH,
            Math.round(startWidth + (upEvent.clientX - startX)),
          ),
        );
        setSidebarWidth(finalWidth);
        persistSidebarWidth(finalWidth);
      }
      setIsResizingSidebar(false);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", finishResize);
      window.removeEventListener("pointercancel", finishResize);
      cleanupSidebarResizeRef.current = null;
    };

    cleanupSidebarResizeRef.current = () => finishResize();
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", finishResize);
    window.addEventListener("pointercancel", finishResize);
  };

  const resetSidebarWidth = () => {
    setSidebarWidth(DEFAULT_SIDEBAR_WIDTH);
    persistSidebarWidth(DEFAULT_SIDEBAR_WIDTH);
  };

  const handleSidebarKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (sidebarCollapsed) return;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      const next = Math.max(MIN_SIDEBAR_WIDTH, sidebarWidth - 16);
      setSidebarWidth(next);
      persistSidebarWidth(next);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      const next = Math.min(MAX_SIDEBAR_WIDTH, sidebarWidth + 16);
      setSidebarWidth(next);
      persistSidebarWidth(next);
    } else if (event.key === "Home") {
      event.preventDefault();
      resetSidebarWidth();
    }
  };

  const totalOpsAlerts = alertCounts.margin + alertCounts.expiry + alertCounts.lowStock;
  const activePreset =
    THEME_PRESETS.find((item) => item.id === theme) ?? THEME_PRESETS[0]!;
  const isSoundMuted =
    soundSettings.muted || !soundSettings.enabled || soundSettings.masterVolume === 0;
  const effectiveSidebarWidth =
    sidebarCollapsed && !isMobileViewport ? COLLAPSED_SIDEBAR_WIDTH : sidebarWidth;

  const handlePosCommand = (action: CommandPalettePosAction) => {
    navigateToTab("pos");
    if (typeof window !== "undefined") {
      const ev = new CustomEvent("smos:pos-command", {
        detail: { action },
        cancelable: true,
      });
      window.dispatchEvent(ev);
      if (!ev.defaultPrevented) {
        setPendingPosCommand(action);
      }
    } else {
      setPendingPosCommand(action);
    }
  };

  const handleStartGuidedTour = (destinationId?: string) => {
    const targetDest =
      destinationId ??
      DEFAULT_TOUR_BY_TAB[activeTab] ??
      "appearance.theme-selector";
    guidedNav?.startTour(targetDest, "show_me");
  };

  const renderNavBtn = (
    tab: TabId,
    NavIcon: LucideIcon,
    tone: string,
    badge?: ReactNode,
  ) => {
    if (!allowedTabs.includes(tab)) return null;
    const isActive = activeTab === tab;
    return (
      <button
        id={`nav-${tab}`}
        data-tour-id={`nav-link-${tab}`}
        type="button"
        className={`nav-btn ${isActive ? "active" : ""}`}
        aria-label={sidebarCollapsed && !isMobileViewport ? TAB_LABELS[tab] : undefined}
        title={TAB_LABELS[tab]}
        aria-current={isActive ? "page" : undefined}
        onClick={() => navigateToTab(tab)}
      >
        <span
          className={`nav-icon-tile tone-${tone}${isActive ? "" : "-soft"}`}
          aria-hidden="true"
        >
          <NavIcon size={15} />
        </span>
        <span>{TAB_LABELS[tab]}</span>
        {badge}
      </button>
    );
  };

  return (
    <div
      className={`pm-app-shell app-shell ${canUseAi && copilotOpen ? "copilot-docked" : ""}`}
      style={{ "--pm-sidebar-width": `${effectiveSidebarWidth}px` } as CSSProperties}
    >
      <a href="#pm-main-content" className="skip-link">
        Skip to main content
      </a>
      {ambientOrbs && activeTab !== "pos" ? (
        <div className="pm-liquid-ambient-orbs" aria-hidden="true">
          <span className="pm-orb pm-orb-1" />
          <span className="pm-orb pm-orb-2" />
          <span className="pm-orb pm-orb-3" />
        </div>
      ) : null}

      {/* Compact mobile top navigation bar (<= 820px) */}
      <header ref={mobileTopbarRef} className="mobile-topbar">
        <button
          ref={mobileToggleRef}
          id="mobile-nav-toggle-btn"
          data-tour-id="mobile-nav-toggle"
          type="button"
          className="btn btn-sm mobile-menu-btn"
          aria-label={mobileNavOpen ? "Close navigation menu" : "Open navigation menu"}
          aria-expanded={mobileNavOpen}
          aria-controls="primary-sidebar"
          onClick={() => setMobileNavOpen((open) => !open)}
        >
          {mobileNavOpen ? (
            <X size={16} aria-hidden="true" />
          ) : (
            <Menu size={16} aria-hidden="true" />
          )}
          <span>Menu</span>
        </button>
        <div className="mobile-topbar-title">
          <span
            className="brand-mark"
            aria-hidden="true"
            style={{ width: 26, height: 26, fontSize: 13 }}
          >
            S
          </span>
          <span className="pm-mobile-topbar-title">{TAB_LABELS[activeTab]}</span>
        </div>
        <div className="mobile-topbar-actions">
          <button
            id="mobile-search-btn"
            type="button"
            className="btn btn-sm mobile-icon-btn"
            aria-label="Search modules, POS actions, or commands"
            onClick={() => setPaletteOpen(true)}
          >
            <Search size={16} aria-hidden="true" />
          </button>
          <button
            id="mobile-theme-btn"
            type="button"
            className="btn btn-sm mobile-icon-btn"
            aria-label={`${activePreset.name} — Quick theme & accent colors`}
            aria-expanded={themePopoverOpen}
            onClick={() => setThemePopoverOpen((o) => !o)}
          >
            <span className="pm-theme-dot" aria-hidden="true" />
          </button>
          {totalOpsAlerts > 0 &&
          preferences.blockedAlertsEnabled &&
          allowedTabs.includes("operations") ? (
            <button
              id="mobile-ops-alerts-btn"
              type="button"
              className="btn btn-danger btn-sm mobile-icon-btn"
              aria-label={`${totalOpsAlerts} open margin, expiry, and low-stock alerts — open Receiving & FEFO`}
              onClick={() => navigateToTab("operations")}
            >
              <span>{totalOpsAlerts}</span>
              <span className="sr-only"> alerts</span>
            </button>
          ) : null}
          {canUseAi ? (
            <button
              id="mobile-ai-copilot-btn"
              type="button"
              className="btn btn-primary btn-sm mobile-icon-btn"
              aria-label="Open AI Store Copilot"
              onClick={() => setCopilotOpen(true)}
            >
              <Sparkles size={16} aria-hidden="true" />
            </button>
          ) : (
            <span
              role="status"
              className={`status-dot ${apiStatus === "live" ? "" : "offline"}`}
              aria-label={
                apiStatus === "live"
                  ? "API live"
                  : apiStatus === "degraded"
                    ? "API degraded"
                    : "API unreachable"
              }
            />
          )}
        </div>
      </header>

      {mobileNavOpen ? (
        <div
          className="sidebar-backdrop"
          aria-hidden="true"
          onClick={() => setMobileNavOpen(false)}
        />
      ) : null}

      <aside
        ref={sidebarRef}
        id="primary-sidebar"
        data-ai-component="shell.sidebar"
        data-ai-editable="true"
        className={`pm-sidebar sidebar${mobileNavOpen ? " mobile-open is-mobile-open" : ""}${
          sidebarCollapsed && !isMobileViewport ? " is-collapsed" : ""
        }`}
        role={isMobileViewport && mobileNavOpen ? "dialog" : undefined}
        aria-modal={isMobileViewport && mobileNavOpen ? true : undefined}
        aria-label="Primary navigation"
      >
        <div className="brand-lockup">
          <div className="brand-mark" aria-hidden="true">
            S
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="brand-title">SupermarketOS</div>
            <div className="brand-sub">3,120+ Packaged FMCG SKUs</div>
          </div>
          <button
            type="button"
            className="btn btn-sm sidebar-close-mobile"
            aria-label="Close navigation menu"
            onClick={() => setMobileNavOpen(false)}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>

        <div className="sidebar-nav-scroll">
          <div className="nav-section-label">Store Operations</div>
          <nav className="nav-list" aria-label="Store operations">
            {renderNavBtn("overview", BarChart3, "violet")}
            {renderNavBtn(
              "pos",
              ScanBarcode,
              "teal",
              <span className="nav-badge">Lane 01</span>,
            )}
            {renderNavBtn("catalog", Boxes, "indigo")}
            {renderNavBtn(
              "operations",
              PackageCheck,
              "amber",
              totalOpsAlerts > 0 && preferences.blockedAlertsEnabled ? (
                <span className="nav-badge alert">{totalOpsAlerts}</span>
              ) : undefined,
            )}
            {renderNavBtn("loyalty", Gift, "rose")}
          </nav>

          {allowedTabs.includes("abc-lp") ||
          allowedTabs.includes("forecasting") ||
          allowedTabs.includes("shift-diagnostics") ||
          allowedTabs.includes("admin") ? (
            <>
              <div className="nav-section-label">Retail Intelligence</div>
              <nav className="nav-list" aria-label="Retail intelligence">
                {renderNavBtn("shift-diagnostics", Sun, "orange")}
                {renderNavBtn("abc-lp", Grid3X3, "rose")}
                {renderNavBtn("forecasting", TrendingUp, "emerald")}
                {renderNavBtn("admin", ShieldCheck, "indigo")}
              </nav>
            </>
          ) : null}

          {allowedTabs.includes("appearance") ? (
            <>
              <div className="nav-section-label">Workspace Studio</div>
              <nav className="nav-list" aria-label="Workspace studio">
                {renderNavBtn("appearance", Palette, "violet")}
              </nav>
            </>
          ) : null}
        </div>

        <div className="sidebar-footer">
          <ThemeSwitcher
            theme={quickTheme}
            onChange={setQuickTheme}
            variant="sidebar"
          />
          <div
            className="sidebar-footer-actions"
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: 6,
              width: "100%",
            }}
          >
            <div className="sidebar-user-meta">
              <div className="sidebar-user-name">{user.fullName}</div>
              <div
                className="mono"
                style={{ fontSize: 11.5, textTransform: "uppercase" }}
              >
                {user.role}
              </div>
            </div>
            <button
              id="logout-btn"
              type="button"
              className="btn btn-sm sidebar-logout-btn"
              title="Sign Out"
              aria-label="Sign Out"
              onClick={() => void handleLogout()}
            >
              <LogOut size={14} aria-hidden="true" />
            </button>
          </div>
          <div className="status-row sidebar-meta-copy">
            <span
              className={`status-dot ${apiStatus === "live" ? "" : "offline"}`}
            />
            <span>
              {apiStatus === "live"
                ? "PostgreSQL + API Live"
                : apiStatus === "degraded"
                  ? "API Degraded"
                  : "API Unreachable"}
            </span>
            {apiStatus !== "live" ? (
              <button
                id="sidebar-api-retry-btn"
                type="button"
                className="btn btn-sm"
                style={{ marginLeft: "auto" }}
                onClick={() => void loadMetaAndAlerts(user)}
              >
                Retry
              </button>
            ) : null}
          </div>
          <div className="sidebar-meta-copy">Immutable Ledger · Integer Cents</div>
          {logoutQueueWarning ? (
            <div
              className="banner banner-amber"
              role="alert"
              style={{
                marginTop: 8,
                padding: "8px 10px",
                fontSize: 11.5,
                flexDirection: "column",
                alignItems: "stretch",
                gap: 6,
              }}
            >
              <span>
                Queued offline POS receipts exist locally. Sync before signing
                out, or confirm sign-out anyway.
              </span>
              <div style={{ display: "flex", gap: 6 }}>
                <button
                  id="confirm-logout-with-queue-btn"
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={() => void handleLogout(true)}
                >
                  Sign Out Anyway
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setLogoutQueueWarning(false)}
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : null}
        </div>

        <div
          role="separator"
          tabIndex={0}
          aria-orientation="vertical"
          aria-label="Resize left navigation panel"
          aria-valuemin={MIN_SIDEBAR_WIDTH}
          aria-valuemax={MAX_SIDEBAR_WIDTH}
          aria-valuenow={effectiveSidebarWidth}
          title="Drag or use arrow keys to resize sidebar (double-click or Home to reset)"
          className={`pm-sidebar-resizer${isResizingSidebar ? " is-resizing" : ""}`}
          onPointerDown={handleSidebarResizeStart}
          onDoubleClick={resetSidebarWidth}
          onKeyDown={handleSidebarKeyDown}
        />
      </aside>

      <div className="pm-main-column">
        <header
          data-ai-component="shell.topbar"
          data-ai-editable="true"
          className="pm-topbar"
        >
          {!isMobileViewport ? (
            <button
              type="button"
              data-testid="sidebar-collapse-toggle"
              className="pm-icon-button"
              aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
              title={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
              aria-pressed={sidebarCollapsed}
              onClick={toggleSidebarCollapsed}
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen size={15} aria-hidden="true" />
              ) : (
                <PanelLeftClose size={15} aria-hidden="true" />
              )}
            </button>
          ) : null}

          <button
            type="button"
            data-tour-id="topbar-command-trigger"
            data-testid="topbar-command-trigger"
            className="pm-command-trigger"
            onClick={() => setPaletteOpen(true)}
          >
            <Search size={14} aria-hidden="true" />
            <span>Search modules, POS actions, or commands…</span>
            <kbd className="pm-keycap">Ctrl K</kbd>
          </button>

          <div className="pm-topbar-actions">
            <AIEditTopbarButton />

            <button
              type="button"
              data-testid="topbar-guided-tour-trigger"
              className="pm-icon-button"
              aria-label="Start guided navigation tour"
              title="Show Me: Guided Navigation Tour"
              onClick={() => handleStartGuidedTour()}
            >
              <Compass size={15} aria-hidden="true" />
            </button>

            <button
              type="button"
              data-testid="topbar-feedback-trigger"
              className={`pm-theme-menu-trigger pm-feedback-trigger${
                feedbackOpen ? " is-active" : ""
              }`}
              onClick={() => setFeedbackOpen((o) => !o)}
              aria-label="Feedback"
              aria-pressed={feedbackOpen}
              aria-expanded={feedbackOpen}
              title="Submit or triage store feedback"
            >
              <MessageSquarePlus size={14} aria-hidden="true" />
              <span>Feedback</span>
            </button>

            {canUseAi ? (
              <button
                id="open-ai-copilot-btn"
                data-tour-id="ai-copilot-trigger"
                type="button"
                data-testid="topbar-ai-trigger"
                className={`pm-theme-menu-trigger${copilotOpen ? " is-active" : ""}`}
                onClick={() => setCopilotOpen((o) => !o)}
                aria-label="AI Store Copilot"
                aria-pressed={copilotOpen}
                title="Toggle AI Store Copilot"
              >
                <Sparkles size={14} aria-hidden="true" />
                <span>Copilot</span>
              </button>
            ) : null}

            <button
              type="button"
              data-testid="topbar-sound-mute-trigger"
              className="pm-icon-button"
              aria-label={isSoundMuted ? "Unmute workspace sounds" : "Mute workspace sounds"}
              title={
                isSoundMuted
                  ? "Workspace sounds muted · Click to unmute"
                  : `Sound volume ${soundSettings.masterVolume}% · Click to mute`
              }
              onClick={toggleMuteSounds}
            >
              {isSoundMuted ? (
                <VolumeX size={15} aria-hidden="true" />
              ) : (
                <Volume2 size={15} aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              data-testid="topbar-theme-trigger"
              className={`pm-theme-menu-trigger${themePopoverOpen ? " is-active" : ""}`}
              onClick={() => setThemePopoverOpen((o) => !o)}
              aria-label={`${activePreset.name} — Appearance quick menu`}
              aria-expanded={themePopoverOpen}
              title="Quick theme & accent colors"
            >
              <span className="pm-theme-dot" aria-hidden="true" />
              <span>{activePreset.name}</span>
            </button>
          </div>
        </header>

        {activeTab !== "pos" ? (
          <ResolutionBanner
            onOpenDisplaySettings={() => navigateToTab("appearance")}
          />
        ) : null}

        <main
          ref={mainContentRef}
          id="pm-main-content"
          data-ai-component="shell.main"
          data-ai-editable="true"
          className="main-content pm-workspace"
          tabIndex={-1}
        >
          {liveLowStockBanner && allowedTabs.includes("operations") ? (
            <div
              id="live-low-stock-alert-banner"
              className={`banner ${liveLowStockBanner.severity === "low" ? "banner-amber" : "banner-red"}`}
              role="status"
              aria-live="polite"
              style={{ marginBottom: 14, justifyContent: "space-between", flexWrap: "wrap" }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <AlertTriangle size={16} aria-hidden="true" />
                <span>
                  <strong>
                    {liveLowStockBanner.severity === "out_of_stock"
                      ? "OUT OF STOCK"
                      : liveLowStockBanner.severity === "critical"
                        ? "CRITICAL LOW STOCK"
                        : "LOW STOCK"}
                    :
                  </strong>{" "}
                  <span className="mono">{liveLowStockBanner.sku}</span> ({liveLowStockBanner.productName})
                  {" — "}
                  <strong className="mono">{liveLowStockBanner.currentStockUnits}</strong> on hand vs ROP{" "}
                  <strong className="mono">{liveLowStockBanner.reorderPointUnits}</strong>
                  {" · "}
                  Suggested:{" "}
                  <strong className="mono">{liveLowStockBanner.suggestedOrderCases} case(s)</strong>
                  {liveLowStockBanner.supplierName ? ` via ${liveLowStockBanner.supplierName}` : ""}
                </span>
              </div>
              <div style={{ display: "inline-flex", gap: 8 }}>
                {allowedTabs.includes("operations") ? (
                  <button
                    id="live-low-stock-order-btn"
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => {
                      onDismissLowStockBanner();
                      navigateToTab("operations", "low-stock");
                    }}
                  >
                    Order Now
                  </button>
                ) : null}
                <button
                  id="live-low-stock-dismiss-btn"
                  type="button"
                  className="btn btn-sm"
                  onClick={onDismissLowStockBanner}
                >
                  Dismiss
                </button>
              </div>
            </div>
          ) : null}
          {activeTab !== "pos" ? (
            <ErrorBoundary key={activeTab} scope={TAB_LABELS[activeTab]}>
              <Suspense
                fallback={
                  <div
                    className="panel pm-route-skeleton"
                    role="status"
                    aria-busy="true"
                    aria-label={`Loading ${TAB_LABELS[activeTab]}`}
                  >
                    <div className="pm-route-skeleton-bar is-title" />
                    <div className="pm-route-skeleton-bar is-sub" />
                    <div className="pm-route-skeleton-grid">
                      <span />
                      <span />
                      <span />
                    </div>
                  </div>
                }
              >
                <div key={activeTab} className="view-stage">
                  {activeTab === "overview" ? (
                    <div
                      data-ai-component="overview.kpi-strip"
                      data-ai-editable="true"
                      data-tour-id="overview-kpi-strip"
                    >
                      <div
                        data-ai-component="overview.briefing"
                        data-ai-editable="true"
                      >
                        <OverviewView
                          key={`ov-${refreshTick}`}
                          userRole={user.role}
                          allowedTabs={allowedTabs.filter(
                            (tab): tab is Exclude<TabId, "appearance"> =>
                              tab !== "appearance",
                          )}
                          onNavigate={(tab) => navigateToTab(tab)}
                        />
                      </div>
                    </div>
                  ) : null}
                  {activeTab === "catalog" ? (
                    <div
                      data-ai-component="catalog.table"
                      data-ai-editable="true"
                    >
                      <CatalogView
                        key={`cat-${refreshTick}`}
                        departments={meta.departments}
                        userRole={user.role}
                        onCatalogChanged={() => setPosCatalogTick((t) => t + 1)}
                      />
                    </div>
                  ) : null}
                  {activeTab === "operations" ? (
                    <div
                      data-ai-component="operations.panel"
                      data-ai-editable="true"
                    >
                      <OperationsView
                        key={`ops-${refreshTick}`}
                        suppliers={meta.suppliers}
                        userRole={user.role}
                        onCountsChanged={() => void loadMetaAndAlerts(user)}
                        onCatalogChanged={() => setPosCatalogTick((t) => t + 1)}
                      />
                    </div>
                  ) : null}
                  {activeTab === "loyalty" ? (
                    <div
                      data-ai-component="loyalty.panel"
                      data-ai-editable="true"
                    >
                      <LoyaltyPromosView
                        key={`loy-${refreshTick}`}
                        userRole={user.role}
                        onCatalogChanged={() => setPosCatalogTick((t) => t + 1)}
                      />
                    </div>
                  ) : null}
                  {activeTab === "abc-lp" ? (
                    <div data-tour-id="abc-lp-panel">
                      <AbcLossView
                        key={`abc-${refreshTick}`}
                        userRole={user.role}
                      />
                    </div>
                  ) : null}
                  {activeTab === "forecasting" ? (
                    <div
                      data-ai-component="forecasting.panel"
                      data-ai-editable="true"
                      data-tour-id="forecasting-panel"
                    >
                      <ForecastingBasketView
                        key={`fc-${refreshTick}`}
                        userRole={user.role}
                      />
                    </div>
                  ) : null}
                  {activeTab === "shift-diagnostics" ? (
                    <div data-tour-id="shift-diagnostics-panel">
                      <ShiftDiagnosticsView
                        key={`sd-${refreshTick}`}
                        userRole={user.role}
                        onAskCopilot={(prompt) => {
                          setCopilotInitialPrompt(prompt);
                          setCopilotOpen(true);
                        }}
                      />
                    </div>
                  ) : null}
                  {activeTab === "admin" ? (
                    <AdminAuditView
                      key={`adm-${refreshTick}`}
                      userRole={user.role}
                      currentUsername={user.username}
                      onSettingsSaved={() => setPosCatalogTick((t) => t + 1)}
                    />
                  ) : null}
                  {activeTab === "appearance" ? (
                    <AppearanceView
                      userRole={user.role}
                      allowedTabs={allowedTabs}
                      onOpenFeedback={() => setFeedbackOpen(true)}
                      onNavigateTab={(tab) => navigateToTab(tab as TabId)}
                    />
                  ) : null}
                </div>
              </Suspense>
            </ErrorBoundary>
          ) : null}

          {/* Keep PosTerminalView mounted after first visit inside its OWN stable ErrorBoundary across tab switches so
              active basket, loyalty member, coupon & offline state NEVER wipe on tab change (FE-01, H-17) */}
          {allowedTabs.includes("pos") && hasVisitedPos ? (
            <ErrorBoundary scope={TAB_LABELS.pos}>
              <Suspense
                fallback={
                  <div
                    className="panel pm-route-skeleton"
                    role="status"
                    aria-busy="true"
                    aria-label="Loading POS Checkout"
                  >
                    <div className="pm-route-skeleton-bar is-title" />
                    <div className="pm-route-skeleton-bar is-sub" />
                    <div className="pm-route-skeleton-grid">
                      <span />
                      <span />
                      <span />
                    </div>
                  </div>
                }
              >
                <div style={{ display: activeTab === "pos" ? "block" : "none" }}>
                  <PosTerminalView
                    cashierUserId={user.id}
                    cashierName={user.fullName}
                    userRole={user.role}
                    isActive={activeTab === "pos"}
                    catalogRefreshTick={refreshTick + posCatalogTick}
                    pendingPosCommand={pendingPosCommand}
                    onConsumePendingPosCommand={clearPendingPosCommand}
                  />
                </div>
              </Suspense>
            </ErrorBoundary>
          ) : null}
        </main>
      </div>

      {canUseAi ? (
        <Suspense fallback={null}>
          <AiCopilotDrawer
            open={copilotOpen}
            initialPrompt={copilotInitialPrompt}
            onConsumeInitialPrompt={() => setCopilotInitialPrompt(null)}
            onClose={() => setCopilotOpen(false)}
            onActionExecuted={() => {
              setRefreshTick((t) => t + 1);
              void loadMetaAndAlerts(user);
            }}
          />
        </Suspense>
      ) : null}

      <CommandPalette
        open={paletteOpen}
        onOpen={() => {
          setThemePopoverOpen(false);
          setPaletteOpen(true);
        }}
        onClose={() => setPaletteOpen(false)}
        allowedTabs={allowedTabs}
        userRole={user.role}
        activeTab={activeTab}
        onNavigateTab={(tab) => navigateToTab(tab as TabId)}
        onOpenAssistant={canUseAi ? () => setCopilotOpen(true) : undefined}
        onOpenFeedback={() => setFeedbackOpen(true)}
        onStartTour={handleStartGuidedTour}
        onToggleVisualEditor={
          user.role === "owner" ? () => visualEditor?.toggleEditor() : undefined
        }
        onPosAction={handlePosCommand}
        canUseAi={canUseAi}
      />

      <ThemeQuickPopover
        open={themePopoverOpen}
        onClose={() => setThemePopoverOpen(false)}
        onOpenAppearance={() => navigateToTab("appearance")}
      />

      <FeedbackDrawer
        open={feedbackOpen}
        onClose={() => setFeedbackOpen(false)}
        userRole={user.role}
        currentTab={activeTab}
      />

      <UndoToastHUD />
      <GuidedNavigationOverlay />
      <AIEditFloatingBar />
      <ComponentHighlighter />
      <AnnotationCanvas />
      <AIEditPanel />
    </div>
  );
}

function AppWithTheme() {
  const { quickTheme, setQuickTheme, preferences } = useTheme();
  const undoCtx = useOptionalUndo();
  const clearUndoHistory = undoCtx?.clearHistory;
  const [user, setUser] = useState<SessionUser | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<TabId>("overview");
  const [meta, setMeta] = useState<MetaPayload>({
    departments: [],
    suppliers: [],
  });
  const [alertCounts, setAlertCounts] = useState({
    margin: 0,
    expiry: 0,
    lowStock: 0,
  });
  const [liveLowStockBanner, setLiveLowStockBanner] =
    useState<LiveLowStockEventDto | null>(null);
  const [apiStatus, setApiStatus] = useState<"live" | "degraded" | "offline">(
    "live",
  );
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [copilotInitialPrompt, setCopilotInitialPrompt] = useState<
    string | null
  >(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [posCatalogTick, setPosCatalogTick] = useState(0);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [logoutQueueWarning, setLogoutQueueWarning] = useState(false);
  const metaAbortRef = useRef<AbortController | null>(null);
  const defaultLandingRef = useRef(preferences.defaultLandingRoute);
  defaultLandingRef.current = preferences.defaultLandingRoute;

  const resetSessionClientState = useCallback(() => {
    stopUxTracking();
    metaAbortRef.current?.abort();
    metaAbortRef.current = null;
    clearUndoHistory?.();
    void clearPosCache();
    clearCfdState();
    try {
      window.localStorage.removeItem("supermarket_os_local_parked_baskets_v1");
    } catch {
      // ignore storage errors
    }
    setMeta({ departments: [], suppliers: [] });
    setAlertCounts({ margin: 0, expiry: 0, lowStock: 0 });
    setLiveLowStockBanner(null);
    setCopilotInitialPrompt(null);
    setPosCatalogTick(0);
    setCopilotOpen(false);
    setMobileNavOpen(false);
    setLogoutQueueWarning(false);
  }, [clearUndoHistory]);

  const loadMetaAndAlerts = useCallback(async (currentUser: SessionUser) => {
    metaAbortRef.current?.abort();
    const controller = new AbortController();
    metaAbortRef.current = controller;

    const canSeeMargin = ["owner", "manager"].includes(currentUser.role);
    const canSeeExpiry = ["owner", "manager", "stock_clerk"].includes(
      currentUser.role,
    );
    const canSeeLowStock = [
      "owner",
      "manager",
      "stock_clerk",
      "accountant",
    ].includes(currentUser.role);
    const [metaRes, marginRes, expiryRes, lowStockRes] =
      await Promise.allSettled([
        apiGet<MetaPayload>("/api/meta", controller.signal),
        canSeeMargin
          ? apiGet<{ alerts: unknown[] }>(
              "/api/inventory/margin-alerts",
              controller.signal,
            )
          : Promise.resolve(null),
        canSeeExpiry
          ? apiGet<{ items: unknown[] }>(
              "/api/inventory/expiry-alerts?days=30",
              controller.signal,
            )
          : Promise.resolve(null),
        canSeeLowStock
          ? apiGet<{ alerts?: unknown[]; summary?: { openCount?: number } }>(
              "/api/inventory/low-stock-alerts?status=open",
              controller.signal,
            )
          : Promise.resolve(null),
      ]);
    if (controller.signal.aborted) return;

    if (metaRes.status === "fulfilled") {
      setMeta(metaRes.value);
    }
    setAlertCounts((prev) => ({
      margin:
        marginRes.status === "fulfilled" && marginRes.value
          ? marginRes.value.alerts.length
          : canSeeMargin
            ? prev.margin
            : 0,
      expiry:
        expiryRes.status === "fulfilled" && expiryRes.value
          ? expiryRes.value.items.length
          : canSeeExpiry
            ? prev.expiry
            : 0,
      lowStock:
        lowStockRes.status === "fulfilled" && lowStockRes.value
          ? (lowStockRes.value.summary?.openCount ??
            lowStockRes.value.alerts?.length ??
            0)
          : canSeeLowStock
            ? prev.lowStock
            : 0,
    }));

    const activeResults = [
      metaRes,
      ...(canSeeMargin ? [marginRes] : []),
      ...(canSeeExpiry ? [expiryRes] : []),
      ...(canSeeLowStock ? [lowStockRes] : []),
    ];
    const fulfilledCount = activeResults.filter(
      (r) => r.status === "fulfilled",
    ).length;
    if (fulfilledCount === activeResults.length) {
      setApiStatus("live");
    } else if (fulfilledCount > 0) {
      setApiStatus("degraded");
    } else {
      setApiStatus("offline");
    }
  }, []);

  const checkSession = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const res = await apiGet<{ user: SessionUser | null }>(
          "/api/auth/me",
          signal,
        );
        if (signal?.aborted) return;
        let resolvedUser = res.user;
        if (
          !resolvedUser &&
          DEV_AUTO_LOGIN_ENABLED &&
          DEV_AUTO_LOGIN_USERNAME &&
          DEV_AUTO_LOGIN_PIN &&
          !isDevAutoLoginPaused()
        ) {
          try {
            const loginRes = await apiPost<{ user: SessionUser }>(
              "/api/auth/login",
              { username: DEV_AUTO_LOGIN_USERNAME, pin: DEV_AUTO_LOGIN_PIN },
              signal,
            );
            if (signal?.aborted) return;
            resolvedUser = loginRes.user;
          } catch (loginErr) {
            if ((loginErr as Error).name === "AbortError") {
              throw loginErr;
            }
            // Fall back cleanly to LoginScreen if dev auto-login fails
          }
        }
        setApiStatus("live");
        setUser(resolvedUser);
        emitAuthChanged(resolvedUser?.id ?? null);
        if (resolvedUser) {
          const allowed = ROLE_TABS[resolvedUser.role] ?? ["catalog", "appearance"];
          const initial = resolveInitialTab(allowed, defaultLandingRef.current);
          setActiveTab(initial);
          syncQueryParam("tab", initial, { push: false });
          startUxTracking({
            initialTab: initial,
            initialSubTab: readQueryParam("sub"),
          });
          void loadMetaAndAlerts(resolvedUser);
        }
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          setApiStatus("offline");
          emitAuthChanged(null);
        }
      } finally {
        if (!signal?.aborted) {
          setAuthChecked(true);
        }
      }
    },
    [loadMetaAndAlerts],
  );

  useEffect(() => {
    setUnauthorizedHandler(() => {
      resetSessionClientState();
      setUser(null);
      emitAuthChanged(null);
      setSessionNotice(
        "Your session expired or was revoked. Please sign in again (any queued offline POS receipts remain saved locally).",
      );
    });
    return () => setUnauthorizedHandler(null);
  }, [resetSessionClientState]);

  useEffect(() => {
    const controller = new AbortController();
    void checkSession(controller.signal);
    return () => controller.abort();
  }, [checkSession]);

  // Sync Adaptive POS Clarity root attribute cleanly with active tab & logout/unmount
  useEffect(() => {
    const root = document.documentElement;
    if (user && activeTab === "pos") {
      root.dataset.posActive = "true";
    } else {
      root.dataset.posActive = "false";
    }
    return () => {
      delete root.dataset.posActive;
    };
  }, [user, activeTab]);

  // Sync browser Back/Forward history (`popstate`) with activeTab validated against RBAC (M-21)
  useEffect(() => {
    if (!user) return;
    const allowed = ROLE_TABS[user.role] ?? ["catalog", "appearance"];
    const onPopState = () => {
      const next = resolveInitialTab(allowed, defaultLandingRef.current);
      setActiveTab(next);
      setMobileNavOpen(false);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [user]);

  useEffect(() => {
    if (!user) {
      stopUxTracking();
      return;
    }
    const sub = readQueryParam("sub");
    startUxTracking({ initialTab: activeTab, initialSubTab: sub });
    setUxTrackingRoute(activeTab, sub);

    const onRoutePopState = () => {
      const allowed = ROLE_TABS[user.role] ?? ["catalog", "appearance"];
      const nextTab = resolveInitialTab(allowed, defaultLandingRef.current);
      setUxTrackingRoute(nextTab, readQueryParam("sub"));
    };
    window.addEventListener("popstate", onRoutePopState);
    return () => window.removeEventListener("popstate", onRoutePopState);
  }, [user, activeTab]);

  useEffect(() => {
    if (!user || typeof EventSource === "undefined") return undefined;
    const canSeeLowStock = [
      "owner",
      "manager",
      "stock_clerk",
      "accountant",
    ].includes(user.role);
    if (!canSeeLowStock) return undefined;

    const win = window as Window & {
      __smosStockStreamActive?: boolean;
      __smosStockStreamState?: "connecting" | "live";
    };
    win.__smosStockStreamActive = true;
    win.__smosStockStreamState = "connecting";

    const es = new EventSource("/api/events/stock-stream");
    const emitStreamBus = (type: string, rawData?: string) => {
      let data: unknown = undefined;
      if (rawData) {
        try {
          data = JSON.parse(rawData);
        } catch {
          data = undefined;
        }
      }
      window.dispatchEvent(
        new CustomEvent("smos:stock-stream", { detail: { type, data } }),
      );
    };

    const onOpen = () => {
      win.__smosStockStreamState = "live";
      emitStreamBus("open");
    };

    const onConnected = (event: MessageEvent) => {
      win.__smosStockStreamState = "live";
      emitStreamBus("connected", String(event.data));
    };

    const onStockUpdated = (event: MessageEvent) => {
      win.__smosStockStreamState = "live";
      emitStreamBus("stock_updated", String(event.data));
    };

    const onLowStockAlert = (event: MessageEvent) => {
      win.__smosStockStreamState = "live";
      emitStreamBus("low_stock_alert", String(event.data));
      try {
        const parsed = JSON.parse(String(event.data)) as LiveLowStockEventDto;
        if (parsed && parsed.productId && parsed.sku) {
          setLiveLowStockBanner(parsed);
        }
      } catch {
        // ignore malformed SSE payloads
      }
      void loadMetaAndAlerts(user);
    };

    const onLowStockResolved = (event: MessageEvent) => {
      win.__smosStockStreamState = "live";
      emitStreamBus("low_stock_resolved", String(event.data));
      try {
        const parsed = JSON.parse(
          String(event.data),
        ) as LiveLowStockResolvedEventDto;
        if (parsed?.productId || parsed?.alertId) {
          setLiveLowStockBanner((curr) =>
            curr &&
            (curr.productId === parsed.productId ||
              curr.alertId === parsed.alertId)
              ? null
              : curr,
          );
        }
      } catch {
        // ignore malformed SSE payloads
      }
      void loadMetaAndAlerts(user);
    };

    const onError = () => {
      win.__smosStockStreamState = "connecting";
      emitStreamBus("error");
    };

    es.addEventListener("open", onOpen);
    es.addEventListener("connected", onConnected as EventListener);
    es.addEventListener("stock_updated", onStockUpdated as EventListener);
    es.addEventListener("low_stock_alert", onLowStockAlert as EventListener);
    es.addEventListener(
      "low_stock_resolved",
      onLowStockResolved as EventListener,
    );
    es.addEventListener("error", onError);
    return () => {
      win.__smosStockStreamActive = false;
      delete win.__smosStockStreamState;
      es.removeEventListener("open", onOpen);
      es.removeEventListener("connected", onConnected as EventListener);
      es.removeEventListener("stock_updated", onStockUpdated as EventListener);
      es.removeEventListener(
        "low_stock_alert",
        onLowStockAlert as EventListener,
      );
      es.removeEventListener(
        "low_stock_resolved",
        onLowStockResolved as EventListener,
      );
      es.removeEventListener("error", onError);
      es.close();
    };
  }, [user, loadMetaAndAlerts]);

  const navigateToTab = useCallback(
    (tab: TabId, subTab?: string) => {
      if (!user) return;
      const allowed = ROLE_TABS[user.role] ?? ["catalog", "appearance"];
      if (!allowed.includes(tab)) return;
      setActiveTab(tab);
      setMobileNavOpen(false);
      if (subTab) {
        syncQueryParam("tab", tab, { push: true });
        syncQueryParam("sub", subTab, { push: false });
        if (typeof window !== "undefined" && typeof PopStateEvent === "function") {
          window.dispatchEvent(new PopStateEvent("popstate"));
        }
      } else {
        syncQueryParam("tab", tab, { push: true, clearParams: ["sub"] });
      }
    },
    [user],
  );

  const handleLoggedIn = (loggedUser: SessionUser) => {
    setDevAutoLoginPaused(false);
    resetSessionClientState();
    setSessionNotice(null);
    setApiStatus("live");
    setUser(loggedUser);
    emitAuthChanged(loggedUser.id);
    const allowed = ROLE_TABS[loggedUser.role] ?? ["catalog", "appearance"];
    const nextTab = resolveInitialTab(allowed, defaultLandingRef.current);
    setActiveTab(nextTab);
    syncQueryParam("tab", nextTab, { push: false });
    startUxTracking({
      initialTab: nextTab,
      initialSubTab: readQueryParam("sub"),
    });
    void loadMetaAndAlerts(loggedUser);
  };

  const handleLogout = async (force = false) => {
    if (loggingOut) return;
    const pendingOffline = loadOfflineQueue().length;
    if (!force && pendingOffline > 0 && !logoutQueueWarning) {
      setLogoutQueueWarning(true);
      return;
    }
    flushSync(() => {
      setLoggingOut(true);
      setDevAutoLoginPaused(true);
      resetSessionClientState();
      setSessionNotice(null);
      setUser(null);
    });
    emitAuthChanged(null);
    // Shared lane workstation: the next staff member lands on their own role's default view
    syncQueryParam("tab", null, { push: false, clearParams: ["sub"] });
    try {
      await apiPost("/api/auth/logout", {});
    } catch {
      // ignore logout error
    } finally {
      setLoggingOut(false);
    }
  };

  if (!authChecked || loggingOut) {
    return (
      <div className="pm-auth-shell login-shell">
        <div className="panel" role="status" aria-live="polite">
          {loggingOut ? "Signing out of SupermarketOS..." : "Checking SupermarketOS session..."}
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <LoginScreen
        onLoggedIn={handleLoggedIn}
        sessionNotice={sessionNotice}
        apiHealthy={apiStatus !== "offline"}
        onRetryConnection={() => void checkSession()}
        theme={quickTheme}
        onThemeChange={setQuickTheme}
      />
    );
  }

  const allowedTabs = ROLE_TABS[user.role] ?? ["catalog", "appearance"];
  const canUseAi = user.role === "owner" || user.role === "manager";

  return (
    <GuidedNavigationProvider
      activeTab={activeTab}
      allowedTabs={allowedTabs}
      onNavigateTab={(tab, subTab) => navigateToTab(tab as TabId, subTab)}
      userRole={user.role}
      isMobileNavOpen={mobileNavOpen}
    >
      <AIVisualEditorProvider
        userId={user.id}
        userRole={user.role}
        activeTab={activeTab}
      >
        <AuthenticatedShell
          user={user}
          activeTab={activeTab}
          allowedTabs={allowedTabs}
          canUseAi={canUseAi}
          meta={meta}
          alertCounts={alertCounts}
          liveLowStockBanner={liveLowStockBanner}
          onDismissLowStockBanner={() => setLiveLowStockBanner(null)}
          apiStatus={apiStatus}
          copilotOpen={copilotOpen}
          setCopilotOpen={setCopilotOpen}
          copilotInitialPrompt={copilotInitialPrompt}
          setCopilotInitialPrompt={setCopilotInitialPrompt}
          refreshTick={refreshTick}
          setRefreshTick={setRefreshTick}
          posCatalogTick={posCatalogTick}
          setPosCatalogTick={setPosCatalogTick}
          mobileNavOpen={mobileNavOpen}
          setMobileNavOpen={setMobileNavOpen}
          logoutQueueWarning={logoutQueueWarning}
          setLogoutQueueWarning={setLogoutQueueWarning}
          navigateToTab={navigateToTab}
          loadMetaAndAlerts={loadMetaAndAlerts}
          handleLogout={handleLogout}
        />
      </AIVisualEditorProvider>
    </GuidedNavigationProvider>
  );
}

export function App() {
  const existingTheme = useOptionalTheme();
  const existingUndo = useOptionalUndo();

  if (existingTheme && existingUndo) {
    return <AppWithTheme />;
  }
  if (existingTheme && !existingUndo) {
    return (
      <UndoProvider>
        <AppWithTheme />
      </UndoProvider>
    );
  }
  if (!existingTheme && existingUndo) {
    return (
      <ThemeProvider>
        <AppWithTheme />
      </ThemeProvider>
    );
  }
  return (
    <ThemeProvider>
      <UndoProvider>
        <AppWithTheme />
      </UndoProvider>
    </ThemeProvider>
  );
}

export default App;
