import { THEME_PRESETS } from "../../theme/ThemeProvider";
import {
  SAFE_STEP_ACTIONS,
  SUPERMARKET_ROLE_TABS,
  type GuidedStepDefinition,
  type GuidedUiContext,
  type NavigationDestination,
  type RequiredPermission,
  type SupermarketTabId,
} from "../../types/guidedNavigation";

export {
  SAFE_STEP_ACTIONS,
  SUPERMARKET_ROLE_TABS,
  type GuidedStepDefinition,
  type GuidedStepLocator,
  type GuidedTourMode,
  type GuidedUiContext,
  type NavigationDestination,
  type RequiredPermission,
  type SafeStepAction,
  type SupermarketTabId,
} from "../../types/guidedNavigation";

const FORBIDDEN_LOCATOR_FRAGMENT =
  /(?:delete|remove|destroy|purge|reset|revoke|approve|reject|deny|submit|save|logout|sign-out)/i;

function isAlreadyOnTab(targetTab: SupermarketTabId, targetSubTab?: string) {
  return (ctx: GuidedUiContext): boolean => {
    if (ctx.activeTab !== targetTab) return false;
    if (targetSubTab && ctx.activeSubTab !== targetSubTab) return false;
    return true;
  };
}

function mobileDrawerStep(targetTab: SupermarketTabId): GuidedStepDefinition {
  return {
    id: "open-mobile-drawer",
    action: "open_mobile_menu",
    locator: {
      elementId: "mobile-nav-toggle-btn",
      tourId: "mobile-nav-toggle",
      ariaLabel: "Open navigation menu",
    },
    viewport: "mobile",
    skipIf: (ctx) => ctx.isMobileNavOpen || ctx.activeTab === targetTab,
    instruction: "Open the store navigation menu",
  };
}

function navTabStep(tab: SupermarketTabId, label: string): GuidedStepDefinition {
  return {
    id: `click-nav-${tab}`,
    action: "click_nav_link",
    locator: {
      elementId: `nav-${tab}`,
      tourId: `nav-link-${tab}`,
    },
    skipIf: isAlreadyOnTab(tab),
    navigateTo: { tab },
    expectedAfter: { tab },
    instruction: `Open ${label} in the left store navigation`,
  };
}

export const NAVIGATION_REGISTRY: readonly NavigationDestination[] = [
  {
    id: "overview.kpis",
    name: "Executive Overview & Store KPIs",
    category: "Store Operations",
    tab: "overview",
    route: "?tab=overview",
    permission: "authenticated",
    keywords: ["overview", "kpi", "dashboard", "sales", "margin", "executive", "briefing"],
    synonyms: ["home dashboard", "store summary", "daily sales", "revenue overview"],
    description: "Inspect store-wide revenue, margin health, pipeline telemetry, and AI risk briefings.",
    fasterTip: "Press Ctrl+K / Cmd+K to jump straight to Executive Overview.",
    steps: [
      mobileDrawerStep("overview"),
      navTabStep("overview", "Executive Overview"),
      {
        id: "highlight-overview-pipeline",
        action: "highlight_only",
        locator: {
          elementId: "overview-ops-pipeline",
          tourId: "overview-kpi-strip",
          testId: "overview-kpi-strip",
        },
        instruction: "Review live store telemetry, KPI cards, and today's AI briefing here",
      },
    ],
  },
  {
    id: "overview.ai-briefing",
    name: "Morning AI Risk Briefing",
    category: "Store Operations",
    tab: "overview",
    route: "?tab=overview",
    permission: "authenticated",
    keywords: ["morning briefing", "risk briefing", "ai briefing", "daily briefing"],
    synonyms: ["refresh briefing", "risk summary", "executive briefing"],
    description: "Review and refresh the AI-generated morning store risk briefing.",
    steps: [
      mobileDrawerStep("overview"),
      navTabStep("overview", "Executive Overview"),
      {
        id: "highlight-ai-briefing",
        action: "highlight_only",
        locator: {
          elementId: "refresh-ai-briefing-btn",
          tourId: "overview-briefing",
        },
        instruction: "Use the Executive Briefing card here to review store-wide operational risks",
      },
    ],
  },
  {
    id: "pos.checkout",
    name: "Offline-First POS Checkout Lane",
    category: "Store Operations",
    tab: "pos",
    route: "?tab=pos",
    permission: "authenticated",
    keywords: ["pos", "checkout", "barcode", "scanner", "register", "cashier", "lane", "khqr"],
    synonyms: ["ring up sale", "scan item", "open register", "pos terminal"],
    description: "Scan barcodes/PLUs, manage parked baskets, and process split tenders offline-first.",
    fasterTip: "Press Ctrl+K and choose Offline-First POS from anywhere.",
    steps: [
      mobileDrawerStep("pos"),
      navTabStep("pos", "Offline-First POS"),
      {
        id: "highlight-pos-scan",
        action: "highlight_only",
        locator: {
          elementId: "pos-barcode-input",
          tourId: "pos-scan-bar",
        },
        instruction: "Scan or enter barcodes and weighted PLUs in the POS Scan Bar here",
      },
    ],
  },
  {
    id: "catalog.search",
    name: "Catalog & Multi-UOM Explorer",
    category: "Store Operations",
    tab: "catalog",
    route: "?tab=catalog",
    permission: "authenticated",
    keywords: ["catalog", "sku", "product", "barcode", "uom", "pack", "price", "semantic search"],
    synonyms: ["find product", "search sku", "update price", "inventory catalog"],
    description: "Search 3,120+ SKUs with keyword or semantic AI search and inspect multi-UOM packs.",
    steps: [
      mobileDrawerStep("catalog"),
      navTabStep("catalog", "Catalog & Multi-UOM"),
      {
        id: "highlight-catalog-search",
        action: "highlight_only",
        locator: {
          elementId: "catalog-search-input",
          tourId: "catalog-table",
        },
        instruction: "Filter products by name, barcode, department, or AI semantic query here",
      },
    ],
  },
  {
    id: "catalog.csv-import",
    name: "Catalog CSV Import & Scale PLU Export",
    category: "Store Operations",
    tab: "catalog",
    route: "?tab=catalog",
    permission: "authenticated",
    keywords: ["csv", "import", "scale", "plu", "bulk upload", "catalog import"],
    synonyms: ["upload csv", "export scale plus", "bulk import products"],
    description: "Open the Catalog CSV import wizard or export deli/produce scale PLU tables.",
    steps: [
      mobileDrawerStep("catalog"),
      navTabStep("catalog", "Catalog & Multi-UOM"),
      {
        id: "highlight-catalog-csv",
        action: "highlight_only",
        locator: {
          elementId: "open-csv-wizard-btn",
          tourId: "catalog-csv-wizard",
        },
        instruction: "Click here to launch the guided CSV Catalog Import Wizard",
      },
    ],
  },
  {
    id: "operations.receiving",
    name: "Receiving & FEFO Batch Intake",
    category: "Store Operations",
    tab: "operations",
    subTab: "receiving",
    route: "?tab=operations&sub=receiving",
    permission: "authenticated",
    keywords: ["receiving", "grn", "fefo", "expiry", "batch", "best before", "blind receipt"],
    synonyms: ["receive delivery", "goods receipt", "expiry tracking", "log grn"],
    description: "Record Goods Received Notes (GRNs), blind PO receipts, and FEFO expiry dates.",
    steps: [
      mobileDrawerStep("operations"),
      navTabStep("operations", "Receiving & FEFO"),
      {
        id: "click-ops-receiving-subtab",
        action: "click_nav_link",
        locator: { elementId: "ops-subtab-receiving" },
        skipIf: isAlreadyOnTab("operations", "receiving"),
        navigateTo: { tab: "operations", subTab: "receiving" },
        expectedAfter: { tab: "operations", subTab: "receiving" },
        instruction: "Select the Receiving & FEFO tab",
      },
      {
        id: "highlight-ops-receiving-panel",
        action: "highlight_only",
        locator: { elementId: "ops-panel-receiving", tourId: "operations-panel" },
        instruction: "Enter supplier delivery notes, case quantities, and FEFO best-before dates here",
      },
    ],
  },
  {
    id: "operations.ap-match",
    name: "AP 3-Way Match & Supplier Invoices",
    category: "Store Operations",
    tab: "operations",
    subTab: "ap",
    route: "?tab=operations&sub=ap",
    permission: "authenticated",
    keywords: ["ap", "accounts payable", "3-way match", "invoice", "discrepancy", "credit note"],
    synonyms: ["three way match", "supplier invoice", "pay invoice", "invoice variance"],
    description: "Match Purchase Orders, Goods Receipts, and Supplier Invoices and resolve variances.",
    steps: [
      mobileDrawerStep("operations"),
      navTabStep("operations", "Receiving & FEFO"),
      {
        id: "click-ops-ap-subtab",
        action: "click_nav_link",
        locator: { elementId: "ops-subtab-ap" },
        skipIf: isAlreadyOnTab("operations", "ap"),
        navigateTo: { tab: "operations", subTab: "ap" },
        expectedAfter: { tab: "operations", subTab: "ap" },
        instruction: "Open the AP 3-Way Match sub-tab",
      },
      {
        id: "highlight-ops-ap-panel",
        action: "highlight_only",
        locator: { elementId: "ops-panel-ap", tourId: "operations-ap-panel" },
        instruction: "Review PO-to-GRN-to-Invoice variances and payment approvals here",
      },
    ],
  },
  {
    id: "operations.purchase-orders",
    name: "Purchase Orders & Reordering",
    category: "Store Operations",
    tab: "operations",
    subTab: "orders",
    route: "?tab=operations&sub=orders",
    permission: "authenticated",
    keywords: ["purchase order", "po", "reorder", "supplier order", "procurement"],
    synonyms: ["create po", "view purchase orders", "open pos"],
    description: "Draft, send, and track supplier Purchase Orders.",
    steps: [
      mobileDrawerStep("operations"),
      navTabStep("operations", "Receiving & FEFO"),
      {
        id: "click-ops-orders-subtab",
        action: "click_nav_link",
        locator: { elementId: "ops-subtab-orders" },
        skipIf: isAlreadyOnTab("operations", "orders"),
        navigateTo: { tab: "operations", subTab: "orders" },
        expectedAfter: { tab: "operations", subTab: "orders" },
        instruction: "Switch to the Purchase Orders sub-tab",
      },
      {
        id: "highlight-ops-orders-panel",
        action: "highlight_only",
        locator: { elementId: "ops-panel-orders" },
        instruction: "Manage pending and received Purchase Orders in this panel",
      },
    ],
  },
  {
    id: "operations.transfers",
    name: "Multi-Location Stock Transfers",
    category: "Store Operations",
    tab: "operations",
    subTab: "transfers",
    route: "?tab=operations&sub=transfers",
    permission: "authenticated",
    keywords: ["transfer", "backroom", "sales floor", "location", "transit", "shrink"],
    synonyms: ["move stock", "stock transfer", "backroom to shelf"],
    description: "Dispatch and receive inventory transfers across backroom, sales floor, and quarantine.",
    steps: [
      mobileDrawerStep("operations"),
      navTabStep("operations", "Receiving & FEFO"),
      {
        id: "click-ops-transfers-subtab",
        action: "click_nav_link",
        locator: { elementId: "ops-subtab-transfers" },
        skipIf: isAlreadyOnTab("operations", "transfers"),
        navigateTo: { tab: "operations", subTab: "transfers" },
        expectedAfter: { tab: "operations", subTab: "transfers" },
        instruction: "Open the Locations & Transfers sub-tab",
      },
      {
        id: "highlight-ops-transfers-panel",
        action: "highlight_only",
        locator: { elementId: "ops-panel-transfers" },
        instruction: "Create stock transfers and reconcile transit discrepancies here",
      },
    ],
  },
  {
    id: "operations.shelf-integrity",
    name: "Shelf Integrity & Floor Tasks",
    category: "Store Operations",
    tab: "operations",
    subTab: "shelf",
    route: "?tab=operations&sub=shelf",
    permission: "authenticated",
    keywords: ["shelf", "phantom stock", "floor tasks", "cycle count", "restock", "otif"],
    synonyms: ["shelf audit", "inventory count", "floor replenishment"],
    description: "Inspect phantom stock risks and shelf integrity counts.",
    steps: [
      mobileDrawerStep("operations"),
      navTabStep("operations", "Receiving & FEFO"),
      {
        id: "click-ops-shelf-subtab",
        action: "click_nav_link",
        locator: { elementId: "ops-subtab-shelf" },
        skipIf: isAlreadyOnTab("operations", "shelf"),
        navigateTo: { tab: "operations", subTab: "shelf" },
        expectedAfter: { tab: "operations", subTab: "shelf" },
        instruction: "Open the Shelf Integrity sub-tab",
      },
      {
        id: "highlight-ops-shelf-panel",
        action: "highlight_only",
        locator: { elementId: "ops-panel-shelf" },
        instruction: "Review flagged phantom stock alerts and cycle counts here",
      },
    ],
  },
  {
    id: "loyalty.customers",
    name: "Loyalty Members, Coupons & Promos",
    category: "Store Operations",
    tab: "loyalty",
    subTab: "customers",
    route: "?tab=loyalty&sub=customers",
    permission: "authenticated",
    keywords: ["loyalty", "customer", "rfm", "coupon", "promo", "points", "discount"],
    synonyms: ["customer rewards", "promo rules", "loyalty tiers"],
    description: "Inspect RFM loyalty segments, coupon codes, and promotional pricing rules.",
    steps: [
      mobileDrawerStep("loyalty"),
      navTabStep("loyalty", "Loyalty & Promos"),
      {
        id: "click-loyalty-customers-subtab",
        action: "click_nav_link",
        locator: { elementId: "loyalty-subtab-customers" },
        skipIf: isAlreadyOnTab("loyalty", "customers"),
        navigateTo: { tab: "loyalty", subTab: "customers" },
        expectedAfter: { tab: "loyalty", subTab: "customers" },
        instruction: "Open Customers & RFM inside Loyalty & Promos",
      },
      {
        id: "highlight-loyalty-panel",
        action: "highlight_only",
        locator: { elementId: "loyalty-subtab-coupons", tourId: "loyalty-panel" },
        instruction: "Switch across Customers, Coupons, Promotions, and Stored Value tabs here",
      },
    ],
  },
  {
    id: "loyalty.stored-value",
    name: "Gift Cards & Stored-Value Ledger",
    category: "Store Operations",
    tab: "loyalty",
    subTab: "stored-value",
    route: "?tab=loyalty&sub=stored-value",
    permission: "authenticated",
    keywords: ["gift card", "store credit", "stored value", "voucher", "balance"],
    synonyms: ["issue gift card", "check gift card balance", "reload voucher"],
    description: "Issue, reload, look up, and audit gift cards and store-credit accounts.",
    steps: [
      mobileDrawerStep("loyalty"),
      navTabStep("loyalty", "Loyalty & Promos"),
      {
        id: "click-loyalty-stored-value-subtab",
        action: "click_nav_link",
        locator: { elementId: "loyalty-subtab-stored-value" },
        skipIf: isAlreadyOnTab("loyalty", "stored-value"),
        navigateTo: { tab: "loyalty", subTab: "stored-value" },
        expectedAfter: { tab: "loyalty", subTab: "stored-value" },
        instruction: "Open the Stored Value & Gift Cards sub-tab",
      },
      {
        id: "highlight-stored-value-tab",
        action: "highlight_only",
        locator: { elementId: "loyalty-subtab-stored-value", tourId: "stored-value-panel" },
        instruction: "Issue or inspect store credit and gift card ledgers below",
      },
    ],
  },
  {
    id: "analytics.abc-lp",
    name: "ABC-XYZ & Loss Prevention",
    category: "Retail Intelligence",
    tab: "abc-lp",
    route: "?tab=abc-lp",
    permission: "authenticated",
    keywords: ["abc", "xyz", "loss prevention", "shrink", "write-off", "margin erosion"],
    synonyms: ["shrinkage", "abc matrix", "loss analytics"],
    description: "Analyze ABC-XYZ SKU velocity, shrink patterns, and margin erosion hotspots.",
    steps: [
      mobileDrawerStep("abc-lp"),
      navTabStep("abc-lp", "ABC-XYZ & Loss Prev."),
      {
        id: "highlight-abc-lp",
        action: "highlight_only",
        locator: { elementId: "nav-abc-lp", tourId: "abc-lp-panel" },
        instruction: "Inspect the 9-cell ABC-XYZ velocity matrix and loss-prevention breakdown",
      },
    ],
  },
  {
    id: "analytics.forecasting",
    name: "Demand Forecasts & Market Basket AI",
    category: "Retail Intelligence",
    tab: "forecasting",
    route: "?tab=forecasting",
    permission: "authenticated",
    keywords: ["forecast", "demand", "market basket", "combo", "pair", "affinity", "ml"],
    synonyms: ["demand prediction", "basket analysis", "reorder forecast"],
    description: "Explore 14-day SKU demand forecasts and top market-basket co-purchase pairs.",
    steps: [
      mobileDrawerStep("forecasting"),
      navTabStep("forecasting", "Forecasts & Basket AI"),
      {
        id: "highlight-forecasting",
        action: "highlight_only",
        locator: { elementId: "nav-forecasting", tourId: "forecasting-panel" },
        instruction: "Review forecasted demand curves and AI promo bundle pairs here",
      },
    ],
  },
  {
    id: "analytics.shift-diagnostics",
    name: "Shift Diagnostics & Queue Telemetry",
    category: "Retail Intelligence",
    tab: "shift-diagnostics",
    route: "?tab=shift-diagnostics",
    permission: "authenticated",
    keywords: ["shift", "diagnostics", "queue", "lanes", "oos", "roster", "experiments"],
    synonyms: ["morning shift", "checkout wait time", "cashier roster"],
    description: "Diagnose daypart OOS gaps, checkout lane queue loads, and staffing rosters.",
    steps: [
      mobileDrawerStep("shift-diagnostics"),
      navTabStep("shift-diagnostics", "Shift Diagnostics"),
      {
        id: "highlight-shift-diagnostics",
        action: "highlight_only",
        locator: { elementId: "nav-shift-diagnostics", tourId: "shift-diagnostics-panel" },
        instruction: "Inspect OOS anomalies, queue load, and shift staffing diagnostics here",
      },
    ],
  },
  {
    id: "admin.users",
    name: "Staff Accounts & Role Access",
    category: "Settings",
    tab: "admin",
    subTab: "users",
    route: "?tab=admin&sub=users",
    permission: "owner_only",
    allowedRoles: ["owner"],
    keywords: ["users", "staff", "roles", "account", "pin", "permissions", "team"],
    synonyms: ["manage users", "create staff", "user management", "add cashier"],
    description: "Create staff accounts, assign RBAC roles, and manage active store sessions.",
    steps: [
      mobileDrawerStep("admin"),
      navTabStep("admin", "Governance & Audit"),
      {
        id: "click-admin-users-subtab",
        action: "click_nav_link",
        locator: { elementId: "admin-subtab-users" },
        skipIf: isAlreadyOnTab("admin", "users"),
        navigateTo: { tab: "admin", subTab: "users" },
        expectedAfter: { tab: "admin", subTab: "users" },
        instruction: "Open the Staff Accounts sub-tab",
      },
      {
        id: "highlight-admin-users-panel",
        action: "highlight_only",
        locator: { elementId: "admin-panel-users" },
        instruction: "Manage store staff accounts, roles, and PIN credentials here",
      },
    ],
  },
  {
    id: "admin.audit",
    name: "Immutable Audit Log & Exports",
    category: "Settings",
    tab: "admin",
    subTab: "audit",
    route: "?tab=admin&sub=audit",
    permission: "authenticated",
    keywords: ["audit", "audit log", "compliance", "z-report", "reconciliation", "export"],
    synonyms: ["compliance trail", "accounting export", "security log"],
    description: "Inspect immutable audit trails, Z-report reconciliations, and formula-safe CSV exports.",
    steps: [
      mobileDrawerStep("admin"),
      navTabStep("admin", "Governance & Audit"),
      {
        id: "click-admin-audit-subtab",
        action: "click_nav_link",
        locator: { elementId: "admin-subtab-audit" },
        skipIf: isAlreadyOnTab("admin", "audit"),
        navigateTo: { tab: "admin", subTab: "audit" },
        expectedAfter: { tab: "admin", subTab: "audit" },
        instruction: "Open the Audit Log sub-tab",
      },
      {
        id: "highlight-admin-audit-input",
        action: "highlight_only",
        locator: { elementId: "audit-search-input", tourId: "admin-audit-log" },
        instruction: "Search immutable store audit logs by actor, action, or entity ID here",
      },
    ],
  },
  {
    id: "admin.fiscal",
    name: "Tamper-Evident Fiscal Hash Chain",
    category: "Settings",
    tab: "admin",
    subTab: "fiscal",
    route: "?tab=admin&sub=fiscal",
    permission: "authenticated",
    keywords: ["fiscal", "hash chain", "receipt journal", "tamper", "signature"],
    synonyms: ["verify fiscal chain", "pos fiscal log"],
    description: "Inspect and cryptographically verify the POS fiscal receipt hash chain.",
    steps: [
      mobileDrawerStep("admin"),
      navTabStep("admin", "Governance & Audit"),
      {
        id: "click-admin-fiscal-subtab",
        action: "click_nav_link",
        locator: { elementId: "admin-subtab-fiscal" },
        skipIf: isAlreadyOnTab("admin", "fiscal"),
        navigateTo: { tab: "admin", subTab: "fiscal" },
        expectedAfter: { tab: "admin", subTab: "fiscal" },
        instruction: "Open the Fiscal Hash Chain sub-tab",
      },
      {
        id: "highlight-admin-fiscal-panel",
        action: "highlight_only",
        locator: { elementId: "admin-panel-fiscal" },
        instruction: "Inspect chained POS fiscal entries and run tamper verification here",
      },
    ],
  },
  {
    id: "appearance.theme-selector",
    name: `Theme Selector (${THEME_PRESETS.length} Presets)`,
    category: "Settings",
    tab: "appearance",
    route: "?tab=appearance",
    permission: "authenticated",
    keywords: ["theme", "preset", "dark", "light", "color scheme", "appearance", "palette", "style"],
    synonyms: ["change theme", "switch theme", "where is theme", "dark mode", "light mode", "crystal", "porcelain"],
    description: `Browse and preview all ${THEME_PRESETS.length} SupermarketOS glass & studio theme presets.`,
    fasterTip: "Use the topbar Theme menu or Ctrl+K to switch presets from any tab.",
    steps: [
      mobileDrawerStep("appearance"),
      navTabStep("appearance", "Appearance Studio"),
      {
        id: "highlight-appearance-themes",
        action: "highlight_only",
        locator: {
          tourId: "appearance-theme-grid",
          testId: "appearance-theme-dropdown-panel",
          elementId: "nav-appearance",
        },
        instruction: `Choose any of the ${THEME_PRESETS.length} visual presets or customize accent colors here`,
      },
    ],
  },
  {
    id: "appearance.glass-and-motion",
    name: "Liquid Glass, Sounds & Thinking Motion",
    category: "Settings",
    tab: "appearance",
    route: "?tab=appearance",
    permission: "authenticated",
    keywords: ["liquid glass", "glass", "ambient orbs", "high contrast", "sound", "mute", "thinking motion", "resolution", "font"],
    synonyms: ["mute sounds", "volume", "glass depth", "font preset", "display resolution"],
    description: "Adjust Liquid Glass intensity, fonts, display scaling, sound cues, and Thinking Motion V2.",
    steps: [
      mobileDrawerStep("appearance"),
      navTabStep("appearance", "Appearance Studio"),
      {
        id: "highlight-appearance-glass",
        action: "highlight_only",
        locator: {
          tourId: "appearance-glass-card",
          testId: "thinking-motion-studio",
          elementId: "nav-appearance",
        },
        instruction: "Configure glass depth, fonts, sound cues, and Thinking Motion V2 here",
      },
    ],
  },
  {
    id: "copilot.assistant",
    name: "Store Manager AI Copilot",
    category: "Workspace",
    tab: "any",
    route: "?tab=overview",
    permission: "editor_or_owner",
    allowedRoles: ["owner", "manager"],
    keywords: ["copilot", "ai copilot", "assistant", "gemini", "ask ai", "chat"],
    synonyms: ["open ai copilot", "ai store assistant", "gemini copilot"],
    description: "Open the SSE-streaming AI Store Copilot to analyze metrics or stage PO/promo proposals.",
    steps: [
      {
        id: "highlight-ai-copilot-btn",
        action: "highlight_only",
        locator: {
          elementId: "open-ai-copilot-btn",
          tourId: "ai-copilot-trigger",
        },
        instruction: "Click AI Store Copilot in the sidebar to stream insights or stage approved actions",
      },
    ],
  },
];

const REGISTRY_BY_ID = new Map<string, NavigationDestination>(
  NAVIGATION_REGISTRY.map((dest) => [dest.id, dest]),
);

export function getDestinationById(id: string): NavigationDestination | null {
  return REGISTRY_BY_ID.get(id) ?? null;
}

export function canRoleAccessDestination(
  role: string | null | undefined,
  permission: RequiredPermission,
): boolean {
  const normalized = (role ?? "").toLowerCase();
  if (!normalized) return false;
  if (permission === "authenticated") return true;
  if (permission === "editor_or_owner") {
    return normalized === "manager" || normalized === "owner" || normalized === "editor" || normalized === "admin";
  }
  if (permission === "owner_only") {
    return normalized === "owner" || normalized === "admin";
  }
  return false;
}

export function canAccessSupermarketDestination(
  destination: NavigationDestination,
  options: {
    allowedTabs?: readonly SupermarketTabId[];
    userRole?: string | null;
  },
): boolean {
  const normalizedRole = options.userRole?.toLowerCase();
  const effectiveTabs =
    options.allowedTabs ??
    (normalizedRole && normalizedRole in SUPERMARKET_ROLE_TABS
      ? SUPERMARKET_ROLE_TABS[normalizedRole as keyof typeof SUPERMARKET_ROLE_TABS]
      : undefined);

  if (destination.tab !== "any" && effectiveTabs && !effectiveTabs.includes(destination.tab)) {
    return false;
  }

  if (normalizedRole) {
    if (destination.allowedRoles && !destination.allowedRoles.includes(normalizedRole as never)) {
      return false;
    }
    return canRoleAccessDestination(normalizedRole, destination.permission);
  }

  return true;
}

export function formatRequiredPermissionLabel(
  permission: RequiredPermission,
  tabName?: string,
): string {
  switch (permission) {
    case "owner_only":
      return "Owner permissions";
    case "editor_or_owner":
      return "Manager or Owner permissions";
    default:
      return tabName ? `access to the ${tabName} view` : "an authenticated session";
  }
}

export interface RegistryValidationResult {
  valid: boolean;
  errors: string[];
}

export function validateNavigationRegistry(
  registry: readonly NavigationDestination[] = NAVIGATION_REGISTRY,
): RegistryValidationResult {
  const errors: string[] = [];
  const seenIds = new Set<string>();
  const allowedActions = new Set<string>(SAFE_STEP_ACTIONS);

  for (const dest of registry) {
    if (seenIds.has(dest.id)) {
      errors.push(`Duplicate destination id: ${dest.id}`);
    }
    seenIds.add(dest.id);

    if (!dest.route.startsWith("?") && !dest.route.startsWith("/")) {
      errors.push(`Destination ${dest.id} route must start with '?' or '/': ${dest.route}`);
    }
    if (dest.steps.length === 0) {
      errors.push(`Destination ${dest.id} has zero steps`);
      continue;
    }

    const lastStep = dest.steps[dest.steps.length - 1];
    if (!lastStep || lastStep.action !== "highlight_only") {
      errors.push(
        `Destination ${dest.id} final step must be 'highlight_only' (got '${lastStep?.action ?? "none"}')`,
      );
    }

    for (const step of dest.steps) {
      if (!allowedActions.has(step.action)) {
        errors.push(`Destination ${dest.id} step ${step.id} uses disallowed action: ${step.action}`);
      }
      const locValues = [
        step.locator.tourId,
        step.locator.testId,
        step.locator.elementId,
        step.locator.ariaLabel,
      ].filter((v): v is string => typeof v === "string" && v.length > 0);

      if (locValues.length === 0) {
        errors.push(`Destination ${dest.id} step ${step.id} has an empty locator`);
      }

      if (step.action !== "highlight_only") {
        for (const val of locValues) {
          if (FORBIDDEN_LOCATOR_FRAGMENT.test(val)) {
            errors.push(
              `Destination ${dest.id} step ${step.id} targets forbidden mutating/destructive locator '${val}'`,
            );
          }
        }
      }
    }
  }

  return { valid: errors.length === 0, errors };
}
