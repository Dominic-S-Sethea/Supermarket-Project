import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { UserRole } from "@supermarket/shared/dtos";
import {
  BarChart3,
  Boxes,
  Clock,
  Compass,
  Contrast,
  Gift,
  Grid3X3,
  MessageSquarePlus,
  PackageCheck,
  Palette,
  Play,
  Receipt,
  RefreshCw,
  Scale,
  ScanBarcode,
  Search,
  ShieldCheck,
  Sparkles,
  Sun,
  TrendingUp,
  Volume2,
  VolumeX,
  Wand2,
  type LucideIcon,
} from "lucide-react";
import { THEME_PRESETS, useOptionalTheme } from "../../theme/ThemeProvider";
import { ModalDialog } from "../AccessibleDialog";

export type CommandPalettePosAction =
  | "open-plu"
  | "open-parked"
  | "flush-offline"
  | "open-shift"
  | "recent-receipts";

export interface CommandPaletteProps {
  open?: boolean;
  onClose: () => void;
  onOpen?: () => void;
  allowedTabs: readonly string[];
  userRole?: UserRole;
  activeTab?: string;
  onNavigateTab: (tab: string) => void;
  onOpenAssistant?: () => void;
  onOpenFeedback?: () => void;
  onStartTour?: (destinationId?: string) => void;
  onToggleVisualEditor?: () => void;
  onPosAction?: (action: CommandPalettePosAction) => void;
  canUseAi?: boolean;
}

interface CommandEntry {
  id: string;
  section: "tabs" | "pos" | "tools" | "appearance";
  sectionLabel: string;
  title: string;
  subtitle: string;
  hint: string;
  icon: LucideIcon;
  accentHue: string;
  featured?: boolean;
  keywords: string[];
  run: () => void;
}

interface TabCatalogMeta {
  id: string;
  title: string;
  subtitle: string;
  hint: string;
  icon: LucideIcon;
  accentHue: string;
  featured?: boolean;
  keywords: string[];
}

const TAB_CATALOG: TabCatalogMeta[] = [
  {
    id: "overview",
    title: "Executive Overview",
    subtitle: "Store KPIs, sales trend, margin watch & live operations feed",
    hint: "G O",
    icon: BarChart3,
    accentHue: "#818cf8",
    featured: true,
    keywords: ["overview", "dashboard", "kpi", "sales", "home"],
  },
  {
    id: "pos",
    title: "Offline-First POS",
    subtitle: "Scan barcodes, weigh fresh PLUs, split tender & offline queue",
    hint: "G P",
    icon: ScanBarcode,
    accentHue: "#2dd4bf",
    featured: true,
    keywords: ["pos", "checkout", "register", "cashier", "barcode", "scan", "cart"],
  },
  {
    id: "catalog",
    title: "Catalog & Multi-UOM",
    subtitle: "3,120+ packaged SKUs, case/pack UOM, barcodes & pricing",
    hint: "G C",
    icon: Boxes,
    accentHue: "#60a5fa",
    keywords: ["catalog", "sku", "products", "pricing", "uom", "barcode"],
  },
  {
    id: "operations",
    title: "Receiving & FEFO",
    subtitle: "POs, dock receiving, stock transfers, AP 3-way match & expiry",
    hint: "G R",
    icon: PackageCheck,
    accentHue: "#fbbf24",
    featured: true,
    keywords: ["operations", "receiving", "fefo", "expiry", "ap", "invoice", "transfer", "po"],
  },
  {
    id: "loyalty",
    title: "Loyalty & Promos",
    subtitle: "Member tiers, point ledgers, stored value & promo campaigns",
    hint: "G L",
    icon: Gift,
    accentHue: "#f472b6",
    keywords: ["loyalty", "promos", "coupons", "members", "gift", "stored value"],
  },
  {
    id: "shift-diagnostics",
    title: "Shift Diagnostics",
    subtitle: "Daypart traffic heatmaps, register variance & cashier shifts",
    hint: "G D",
    icon: Sun,
    accentHue: "#fb923c",
    keywords: ["shift", "diagnostics", "daypart", "heatmap", "cashier"],
  },
  {
    id: "abc-lp",
    title: "ABC-XYZ & Loss Prev.",
    subtitle: "Shrink exposure, ABC-XYZ velocity matrix & inventory risk",
    hint: "G X",
    icon: Grid3X3,
    accentHue: "#fb7185",
    keywords: ["abc", "xyz", "loss", "shrink", "margin", "analytics"],
  },
  {
    id: "forecasting",
    title: "Forecasts & Basket AI",
    subtitle: "Demand curves, replenishment signals & market basket affinity",
    hint: "G F",
    icon: TrendingUp,
    accentHue: "#34d399",
    keywords: ["forecast", "demand", "basket", "ai", "prediction"],
  },
  {
    id: "admin",
    title: "Governance & Audit",
    subtitle: "Store settings, fiscal hash chain, RBAC staff & audit logs",
    hint: "G A",
    icon: ShieldCheck,
    accentHue: "#a78bfa",
    keywords: ["admin", "audit", "governance", "fiscal", "settings", "users", "rbac"],
  },
];

const POS_ACTION_ITEMS: Array<{
  action: CommandPalettePosAction;
  title: string;
  subtitle: string;
  hint: string;
  icon: LucideIcon;
  accentHue: string;
  keywords: string[];
}> = [
  {
    action: "open-plu",
    title: "POS: Fresh PLU & Scale Grid",
    subtitle: "Weigh loose produce, apply tare & emit GS1 scale barcodes",
    hint: "PLU",
    icon: Scale,
    accentHue: "#34d399",
    keywords: ["pos", "plu", "scale", "weight", "produce", "fresh"],
  },
  {
    action: "open-parked",
    title: "POS: Parked Baskets",
    subtitle: "Recall or manage suspended lane baskets",
    hint: "Hold",
    icon: Clock,
    accentHue: "#fbbf24",
    keywords: ["pos", "parked", "hold", "suspend", "resume", "basket"],
  },
  {
    action: "flush-offline",
    title: "POS: Sync Offline Queue",
    subtitle: "Flush queued offline receipts to the store ledger",
    hint: "Sync",
    icon: RefreshCw,
    accentHue: "#38bdf8",
    keywords: ["pos", "offline", "sync", "queue", "flush"],
  },
  {
    action: "open-shift",
    title: "POS: Shift Drawer & Close",
    subtitle: "Open lane register shift or run blind cash close",
    hint: "Shift",
    icon: Play,
    accentHue: "#a78bfa",
    keywords: ["pos", "shift", "drawer", "close", "z-report", "float"],
  },
  {
    action: "recent-receipts",
    title: "POS: Recent Receipts",
    subtitle: "Inspect lane receipts, fiscal signatures & void/refund controls",
    hint: "Rcpt",
    icon: Receipt,
    accentHue: "#60a5fa",
    keywords: ["pos", "receipt", "void", "refund", "history"],
  },
];

function dispatchPosAction(action: CommandPalettePosAction): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent("smos:pos-command", { detail: { action } }));
}

export function CommandPalette({
  open = true,
  onClose,
  onOpen,
  allowedTabs,
  userRole,
  activeTab,
  onNavigateTab,
  onOpenAssistant,
  onOpenFeedback,
  onStartTour,
  onToggleVisualEditor,
  onPosAction,
  canUseAi,
}: CommandPaletteProps) {
  const themeCtx = useOptionalTheme();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (open) {
          onClose();
        } else {
          onOpen?.();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [open, onClose, onOpen]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setActiveIndex(0);
    }
  }, [open]);

  const highContrast = themeCtx?.highContrast ?? false;
  const setHighContrast = themeCtx?.setHighContrast;
  const setTheme = themeCtx?.setTheme;
  const soundSettings = themeCtx?.soundSettings;
  const toggleMuteSounds = themeCtx?.toggleMuteSounds;

  const isAiPermitted =
    canUseAi ?? (userRole === "owner" || userRole === "manager");
  const isOwner = userRole === "owner";
  const hasPosAccess = allowedTabs.includes("pos");

  const allEntries = useMemo<CommandEntry[]>(() => {
    const allowedSet = new Set(allowedTabs);
    const tabEntries: CommandEntry[] = TAB_CATALOG.filter((tab) =>
      allowedSet.has(tab.id),
    ).map((tab) => ({
      id: `tab-${tab.id}`,
      section: "tabs",
      sectionLabel: "Store Modules",
      title: tab.title,
      subtitle:
        activeTab === tab.id ? `${tab.subtitle} · Current view` : tab.subtitle,
      hint: tab.hint,
      icon: tab.icon,
      accentHue: tab.accentHue,
      featured: tab.featured,
      keywords: [...tab.keywords, tab.id],
      run: () => onNavigateTab(tab.id),
    }));

    const posEntries: CommandEntry[] = hasPosAccess
      ? POS_ACTION_ITEMS.map((item) => ({
          id: `pos-${item.action}`,
          section: "pos",
          sectionLabel: "POS Register Actions",
          title: item.title,
          subtitle: item.subtitle,
          hint: item.hint,
          icon: item.icon,
          accentHue: item.accentHue,
          keywords: item.keywords,
          run: () => {
            if (onPosAction) {
              onPosAction(item.action);
            } else {
              onNavigateTab("pos");
              dispatchPosAction(item.action);
            }
          },
        }))
      : [];

    const toolEntries: CommandEntry[] = [
      ...(isAiPermitted
        ? [
            {
              id: "tool-ai-copilot",
              section: "tools" as const,
              sectionLabel: "AI, Feedback & Tours",
              title: "AI Store Copilot",
              subtitle: "Open Gemini retail analyst & safe operational action drawer",
              hint: "AI",
              icon: Sparkles,
              accentHue: "#67e8f9",
              featured: true,
              keywords: ["ai", "copilot", "gemini", "assistant", "chat"],
              run: () => {
                if (onOpenAssistant) {
                  onOpenAssistant();
                } else if (typeof window !== "undefined") {
                  window.dispatchEvent(new CustomEvent("smos:open-copilot"));
                }
              },
            },
          ]
        : []),
      {
        id: "tool-feedback",
        section: "tools",
        sectionLabel: "AI, Feedback & Tours",
        title: "Send Feedback",
        subtitle: "Report POS issues, UI requests, or store operations feedback",
        hint: "QA",
        icon: MessageSquarePlus,
        accentHue: "#38bdf8",
        keywords: ["feedback", "bug", "issue", "report", "triage"],
        run: () => {
          if (onOpenFeedback) {
            onOpenFeedback();
          } else if (typeof window !== "undefined") {
            window.dispatchEvent(new CustomEvent("smos:open-feedback"));
          }
        },
      },
      {
        id: "tool-guided-tour",
        section: "tools",
        sectionLabel: "AI, Feedback & Tours",
        title: "Guided Navigation Tour",
        subtitle: "Launch interactive Show Me walkthroughs for permitted modules",
        hint: "Tour",
        icon: Compass,
        accentHue: "#f472b6",
        featured: true,
        keywords: ["guided", "tour", "show me", "walkthrough", "navigation", "help"],
        run: () => {
          if (onStartTour) {
            onStartTour();
          } else if (typeof window !== "undefined") {
            window.dispatchEvent(new CustomEvent("smos:start-guided-tour"));
          }
        },
      },
      ...(isOwner
        ? [
            {
              id: "tool-visual-editor",
              section: "tools" as const,
              sectionLabel: "AI, Feedback & Tours",
              title: "Owner AI Visual Editor",
              subtitle: "Inspect & customize live non-POS UI component props",
              hint: "Edit",
              icon: Wand2,
              accentHue: "#c084fc",
              featured: true,
              keywords: ["visual", "editor", "owner", "override", "props", "customize"],
              run: () => {
                if (onToggleVisualEditor) {
                  onToggleVisualEditor();
                } else if (typeof window !== "undefined") {
                  window.dispatchEvent(new CustomEvent("smos:toggle-visual-editor"));
                }
              },
            },
          ]
        : []),
    ];

    const appearanceEntries: CommandEntry[] = [
      {
        id: "app-appearance-studio",
        section: "appearance",
        sectionLabel: "Appearance & Display",
        title: "Appearance Studio",
        subtitle: `${THEME_PRESETS.length} themes, dual accent tokens, 10 offline fonts & sound settings`,
        hint: "Theme",
        icon: Palette,
        accentHue: "#e879f9",
        featured: true,
        keywords: ["appearance", "theme", "fonts", "glass", "sound", "resolution", "studio"],
        run: () => onNavigateTab("appearance"),
      },
      ...(setHighContrast
        ? [
            {
              id: "app-toggle-contrast",
              section: "appearance" as const,
              sectionLabel: "Appearance & Display",
              title: highContrast ? "Turn Off High Contrast" : "Turn On High Contrast",
              subtitle: "Toggle WCAG high-contrast borders and typography",
              hint: "A11y",
              icon: Contrast,
              accentHue: "#fbbf24",
              keywords: ["contrast", "accessibility", "a11y", "wcag"],
              run: () => setHighContrast(!highContrast),
            },
          ]
        : []),
      ...(toggleMuteSounds && soundSettings
        ? [
            {
              id: "app-toggle-mute",
              section: "appearance" as const,
              sectionLabel: "Appearance & Display",
              title:
                soundSettings.muted || !soundSettings.enabled
                  ? "Unmute Workspace Sounds"
                  : "Mute Workspace Sounds",
              subtitle: `Master volume ${soundSettings.masterVolume}%`,
              hint: "Mute",
              icon: soundSettings.muted || !soundSettings.enabled ? VolumeX : Volume2,
              accentHue: "#38bdf8",
              keywords: ["sound", "mute", "unmute", "audio", "volume"],
              run: () => toggleMuteSounds(),
            },
          ]
        : []),
      ...(setTheme
        ? [
            {
              id: "app-theme-crystal",
              section: "appearance" as const,
              sectionLabel: "Appearance & Display",
              title: "Switch Theme: Obsidian Blue",
              subtitle: "Apply default Obsidian Blue dark glass preset",
              hint: "Dark",
              icon: Sparkles,
              accentHue: "#54C8FF",
              keywords: ["crystal", "obsidian", "dark", "theme", "preset"],
              run: () => setTheme("crystal"),
            },
            {
              id: "app-theme-porcelain",
              section: "appearance" as const,
              sectionLabel: "Appearance & Display",
              title: "Switch Theme: Porcelain Light",
              subtitle: "Apply clean daylight ceramic theme preset",
              hint: "Light",
              icon: Sun,
              accentHue: "#4773D8",
              keywords: ["porcelain", "light", "theme", "daylight"],
              run: () => setTheme("porcelain"),
            },
          ]
        : []),
    ];

    return [...tabEntries, ...posEntries, ...toolEntries, ...appearanceEntries];
  }, [
    activeTab,
    allowedTabs,
    hasPosAccess,
    highContrast,
    isAiPermitted,
    isOwner,
    onNavigateTab,
    onOpenAssistant,
    onOpenFeedback,
    onPosAction,
    onStartTour,
    onToggleVisualEditor,
    setHighContrast,
    setTheme,
    soundSettings,
    toggleMuteSounds,
  ]);

  const filteredEntries = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return allEntries;
    return allEntries.filter(
      (item) =>
        item.title.toLowerCase().includes(trimmed) ||
        item.subtitle.toLowerCase().includes(trimmed) ||
        item.sectionLabel.toLowerCase().includes(trimmed) ||
        item.keywords.some((kw) => kw.toLowerCase().includes(trimmed)),
    );
  }, [allEntries, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  const clampedIndex =
    filteredEntries.length === 0
      ? 0
      : Math.min(activeIndex, filteredEntries.length - 1);
  const activeEntry = filteredEntries[clampedIndex];

  const entryIndexById = useMemo(() => {
    const map = new Map<string, number>();
    filteredEntries.forEach((item, idx) => map.set(item.id, idx));
    return map;
  }, [filteredEntries]);

  const groupedSections = useMemo(() => {
    const order: Array<CommandEntry["section"]> = ["tabs", "pos", "tools", "appearance"];
    return order
      .map((sec) => {
        const items = filteredEntries.filter((entry) => entry.section === sec);
        return items.length > 0
          ? { id: sec, label: items[0]!.sectionLabel, items }
          : null;
      })
      .filter((sec): sec is { id: CommandEntry["section"]; label: string; items: CommandEntry[] } => sec !== null);
  }, [filteredEntries]);

  const handleNavigationKeyDown = (
    key: string,
    fromInput: boolean,
    preventDefault: () => void,
  ) => {
    if (filteredEntries.length === 0) return;

    if (key === "ArrowDown" || (key === "ArrowRight" && (!fromInput || !query))) {
      preventDefault();
      setActiveIndex((current) => (current + 1) % filteredEntries.length);
    } else if (key === "ArrowUp" || (key === "ArrowLeft" && (!fromInput || !query))) {
      preventDefault();
      setActiveIndex(
        (current) => (current - 1 + filteredEntries.length) % filteredEntries.length,
      );
    } else if (key === "Home" && (!fromInput || !query)) {
      preventDefault();
      setActiveIndex(0);
    } else if (key === "End" && (!fromInput || !query)) {
      preventDefault();
      setActiveIndex(filteredEntries.length - 1);
    } else if (key === "Enter" && fromInput && activeEntry) {
      preventDefault();
      activeEntry.run();
      onClose();
    }
  };

  const renderCard = (item: CommandEntry, index: number) => {
    const isActive = index === clampedIndex;
    const EntryIcon = item.icon;
    return (
      <button
        type="button"
        key={item.id}
        id={`smos-cmd-opt-${item.id}`}
        role="option"
        aria-selected={isActive}
        style={{ "--pm-card-hue": item.accentHue } as CSSProperties}
        className={`pm-command-card${isActive ? " is-active" : ""}${
          item.featured ? " is-featured" : ""
        }`}
        onMouseEnter={() => setActiveIndex(index)}
        onFocus={() => setActiveIndex(index)}
        onKeyDown={(event) =>
          handleNavigationKeyDown(event.key, false, () => event.preventDefault())
        }
        onClick={() => {
          item.run();
          onClose();
        }}
      >
        <div className="pm-command-card-top">
          <span className="pm-command-card-dot" aria-hidden="true" />
          <kbd>{item.hint}</kbd>
        </div>

        <div className="pm-command-card-stage" aria-hidden="true">
          <span className="pm-command-logo-aura" />
          <EntryIcon size={34} style={{ position: "relative", zIndex: 1, color: item.accentHue }} />
        </div>

        <div className="pm-command-card-copy">
          <strong>{item.title}</strong>
          <small>{item.subtitle}</small>
        </div>
      </button>
    );
  };

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      ariaLabel="Command palette"
      initialFocusRef={inputRef}
      className="pm-command-dialog"
      style={{
        width: "min(1160px, calc(100vw - 24px))",
        maxWidth: "calc(100vw - 24px)",
        height: "min(760px, calc(100dvh - 28px))",
        maxHeight: "calc(100dvh - 28px)",
        padding: 0,
        border: 0,
        background: "transparent",
        boxShadow: "none",
        overflow: "hidden",
      }}
    >
      <section className="pm-command-palette" style={{ width: "100%", height: "100%" }}>
        <div className="pm-command-input">
          <div className="pm-command-search-field">
            <span className="pm-command-search-logo" aria-hidden="true">
              <Search size={18} />
            </span>

            <input
              ref={inputRef}
              role="combobox"
              aria-expanded="true"
              aria-controls="smos-command-listbox"
              aria-autocomplete="list"
              aria-activedescendant={
                activeEntry ? `smos-cmd-opt-${activeEntry.id}` : undefined
              }
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) =>
                handleNavigationKeyDown(event.key, true, () => event.preventDefault())
              }
              placeholder="Jump to a store module, POS action, AI tool, or theme…"
              aria-label="Search commands"
            />

            {query ? (
              <button
                type="button"
                className="pm-command-clear"
                aria-label="Clear search"
                onClick={() => setQuery("")}
              >
                Clear
              </button>
            ) : null}

            <button
              type="button"
              className="pm-command-esc-btn"
              onClick={onClose}
              aria-label="Close command palette"
            >
              Esc
            </button>
          </div>
        </div>

        <div className="pm-command-body">
          {!query.trim() ? (
            <div
              id="smos-command-listbox"
              role="listbox"
              aria-label="Command results"
              className="pm-command-rows"
            >
              {groupedSections.map((section) => (
                <div key={section.id} className="pm-command-row-section">
                  <div className="pm-command-row-label">{section.label}</div>
                  <div
                    className="pm-command-results-grid"
                    style={{
                      gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))",
                    }}
                  >
                    {section.items.map((item) =>
                      renderCard(item, entryIndexById.get(item.id) ?? 0),
                    )}
                  </div>
                </div>
              ))}
            </div>
          ) : filteredEntries.length > 0 ? (
            <>
              <div className="pm-command-label">{`Matches (${filteredEntries.length})`}</div>
              <div
                id="smos-command-listbox"
                role="listbox"
                aria-label="Command results"
                className="pm-command-results-grid"
              >
                {filteredEntries.map((item, index) => renderCard(item, index))}
              </div>
            </>
          ) : (
            <div
              id="smos-command-listbox"
              role="listbox"
              aria-label="Command results"
              className="pm-empty-state"
            >
              <strong>No matching store modules or actions</strong>
              <p>Try another keyword or press Esc.</p>
            </div>
          )}
        </div>

        <div className="pm-command-footer">
          <span>↑ ↓ ← → to navigate</span>
          <span>Enter to open</span>
          <span>Ctrl/Cmd+K · Esc to close</span>
        </div>
      </section>
    </ModalDialog>
  );
}

export default CommandPalette;
