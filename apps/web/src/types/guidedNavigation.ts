import type { UserRole } from "@supermarket/shared/dtos";

export type SupermarketTabId =
  | "overview"
  | "pos"
  | "catalog"
  | "operations"
  | "loyalty"
  | "abc-lp"
  | "forecasting"
  | "shift-diagnostics"
  | "admin"
  | "appearance";

export const ALL_SUPERMARKET_TABS: readonly SupermarketTabId[] = [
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
] as const;

export const SUPERMARKET_ROLE_TABS: Readonly<Record<UserRole, readonly SupermarketTabId[]>> = {
  owner: ALL_SUPERMARKET_TABS,
  manager: ALL_SUPERMARKET_TABS,
  cashier: ["pos", "catalog", "appearance"],
  stock_clerk: ["catalog", "operations", "appearance"],
  accountant: ["overview", "operations", "loyalty", "abc-lp", "forecasting", "shift-diagnostics", "admin", "appearance"],
};

export const SAFE_STEP_ACTIONS = [
  "click_nav_link",
  "expand_section",
  "open_mobile_menu",
  "scroll_into_view",
  "highlight_only",
] as const;

export type SafeStepAction = (typeof SAFE_STEP_ACTIONS)[number];

export type RequiredPermission =
  | "authenticated"
  | "editor_or_owner"
  | "owner_only";

export type GuidedTourMode =
  | "show_me"
  | "step_by_step"
  | "go_directly"
  | "practice";

export interface GuidedUiContext {
  activeTab: SupermarketTabId;
  activeSubTab: string | null;
  allowedTabs: readonly SupermarketTabId[];
  isMobileViewport: boolean;
  isMobileNavOpen: boolean;
  openGroups: Record<string, boolean>;
}

export interface GuidedStepLocator {
  tourId?: string;
  testId?: string;
  elementId?: string;
  ariaLabel?: string;
}

export interface GuidedStepDefinition {
  id: string;
  action: SafeStepAction;
  locator: GuidedStepLocator;
  viewport?: "mobile" | "desktop" | "any";
  skipIf?: (ctx: GuidedUiContext) => boolean;
  navigateTo?: {
    tab: SupermarketTabId;
    subTab?: string;
  };
  expectedAfter?: {
    tab?: SupermarketTabId;
    subTab?: string;
    ariaExpanded?: "true" | "false";
  };
  instruction: string;
}

export interface NavigationDestination {
  id: string;
  name: string;
  category: "Store Operations" | "Retail Intelligence" | "Workspace" | "Settings";
  tab: SupermarketTabId | "any";
  subTab?: string;
  route: string;
  permission: RequiredPermission;
  allowedRoles?: readonly UserRole[];
  keywords: string[];
  synonyms: string[];
  description: string;
  fasterTip?: string;
  steps: GuidedStepDefinition[];
}
