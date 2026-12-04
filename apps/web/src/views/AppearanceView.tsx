import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { UserRole } from "@supermarket/shared/dtos";
import {
  Check,
  ChevronDown,
  Palette,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Store,
  Volume2,
} from "lucide-react";
import { ConfirmActionButton } from "../components/ConfirmActionButton";
import { ThemeColorEditor } from "../components/theme/ThemeColorEditor";
import { ThinkingMotionStudio } from "../components/thinkingMotion";
import { DisplayResolutionSettings } from "../components/ui/DisplayResolutionSettings";
import { SoundSettingsPanel } from "../components/ui/SoundSettingsPanel";
import { readQueryParam, syncQueryParam } from "../lib/urlSync";
import {
  FONT_PRESETS,
  ORB_SUPPRESSED_THEMES,
  THEME_PRESETS,
  getResolutionProfile,
  isLightColor,
  useTheme,
  type DefaultLandingRoute,
  type FontPresetId,
  type FontScaleId,
  type GlassIntensityId,
  type MotionSpeedId,
} from "../theme/ThemeProvider";

export interface AppearanceViewProps {
  userRole?: UserRole;
  allowedTabs?: readonly string[];
  thinkingMotionSlot?: ReactNode;
  onOpenFeedback?: () => void;
  onNavigateTab?: (tab: string) => void;
}

type ThemeFilterTab = "all" | "video-2026" | "classic-glass" | "design-styles";
type RuleToneId = "success" | "warning" | "danger" | "info";

interface RuleToneOption {
  id: RuleToneId;
  label: string;
  cssVar: string;
  sampleTitle: string;
  sampleDetail: string;
}

const RULE_TONE_OPTIONS: RuleToneOption[] = [
  {
    id: "success",
    label: "Healthy / Synced",
    cssVar: "var(--pm-success)",
    sampleTitle: "Fiscal chain verified & POS synced",
    sampleDetail: "Used for settled receipts, verified 3-way AP matches, and synced offline registers.",
  },
  {
    id: "warning",
    label: "Expiring / Review",
    cssVar: "var(--pm-warning)",
    sampleTitle: "FEFO expiry or margin threshold",
    sampleDetail: "Used for near-expiry lots, margin compression alerts, and pending transfer counts.",
  },
  {
    id: "danger",
    label: "Blocked / Hold",
    cssVar: "var(--pm-danger)",
    sampleTitle: "AP 3-way hold or recalled SKU",
    sampleDetail: "Used for discrepancy holds, recalled produce blocks, and void/refund guardrails.",
  },
  {
    id: "info",
    label: "Active Register",
    cssVar: "var(--pm-info)",
    sampleTitle: "Live lane & AI copilot streaming",
    sampleDetail: "Used for active POS shifts, dual-currency QR intents, and live assistant telemetry.",
  },
];

const GLASS_LEVEL_META: Record<
  GlassIntensityId,
  { label: string; blur: string; summary: string }
> = {
  subtle: {
    label: "Satin",
    blur: "Light",
    summary: "Soft matte finish",
  },
  liquid: {
    label: "Liquid",
    blur: "Medium",
    summary: "Balanced glass depth",
  },
  ultra: {
    label: "Ultra",
    blur: "High",
    summary: "Deep glass clarity",
  },
};

const LANDING_ROUTE_OPTIONS: Array<{ value: DefaultLandingRoute; label: string }> = [
  { value: "overview", label: "Executive Overview" },
  { value: "pos", label: "Offline-First POS" },
  { value: "catalog", label: "Catalog & Multi-UOM" },
  { value: "operations", label: "Receiving & FEFO" },
  { value: "loyalty", label: "Loyalty & Promos" },
  { value: "shift-diagnostics", label: "Shift Diagnostics" },
  { value: "abc-lp", label: "ABC-XYZ & Loss Prev." },
  { value: "forecasting", label: "Forecasts & Basket AI" },
  { value: "admin", label: "Governance & Audit" },
];

const MOTION_OPTIONS: Array<{ id: MotionSpeedId; label: string }> = [
  { id: "cinematic", label: "Cinematic" },
  { id: "balanced", label: "Balanced" },
  { id: "reduced", label: "Reduced" },
];

function ThemeEmblemLogo() {
  return (
    <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="4" y="6" width="16" height="14" rx="4" />
      <path d="M12 20v3a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3V13a3 3 0 0 0-3-3h-5" />
      <circle cx="9.5" cy="11.5" r="1.5" fill="currentColor" stroke="none" />
      <path d="m22.5 5 1 2.2 2.2 1-2.2 1-1 2.2-1-2.2-2.2-1 2.2-1 1-2.2Z" fill="currentColor" stroke="none" />
    </svg>
  );
}

function ColorEmblemLogo() {
  return (
    <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M16 4.5C9.65 4.5 4.5 9.45 4.5 15.6c0 5.45 4.35 9.9 9.7 9.9 1.65 0 2.7-1.1 2.7-2.45 0-.7-.25-1.3-.25-1.85 0-1.15.95-2 2.2-2h2.75c3.25 0 5.9-2.45 5.9-5.65 0-5.1-5.15-9.05-11.5-9.05Z" />
      <circle cx="10.5" cy="14" r="1.7" fill="currentColor" stroke="none" />
      <circle cx="13.5" cy="9.7" r="1.7" fill="currentColor" stroke="none" />
      <circle cx="19" cy="9.9" r="1.7" fill="currentColor" stroke="none" />
      <circle cx="22.3" cy="14" r="1.7" fill="currentColor" stroke="none" />
    </svg>
  );
}

function FontEmblemLogo() {
  return (
    <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5.5 23 11 8.5 16.5 23" />
      <path d="M7.3 18.5h7.4" />
      <path d="M25.5 23v-6.2c0-1.9-1.35-3.1-3.35-3.1-1.35 0-2.55.5-3.25 1.35" />
      <path d="M25.5 18.2h-3.6c-1.85 0-3 .95-3 2.4 0 1.45 1.15 2.4 2.9 2.4 1.55 0 2.95-.8 3.7-2.1" />
      <path d="M4.5 26.5h23" strokeOpacity="0.65" />
    </svg>
  );
}

export function AppearanceView({
  userRole,
  allowedTabs,
  thinkingMotionSlot,
  onOpenFeedback,
  onNavigateTab,
}: AppearanceViewProps = {}) {
  const {
    theme,
    primaryColor,
    secondaryColor,
    themeColors,
    effectiveIsLight,
    fontPreset,
    fontScale,
    glassIntensity,
    highContrast,
    ambientOrbs,
    displayResolution,
    customResolution,
    soundSettings,
    preferences,
    setTheme,
    resetTheme,
    setFontPreset,
    setFontScale,
    setGlassIntensity,
    setHighContrast,
    setAmbientOrbs,
    updatePreferences,
    resetAllPreferences,
  } = useTheme();

  const initialSub = useMemo(() => readQueryParam("sub"), []);

  const [themeDropdownOpen, setThemeDropdownOpen] = useState(
    () => !initialSub || initialSub === "themes",
  );
  const [colorDropdownOpen, setColorDropdownOpen] = useState(
    () => initialSub === "colors",
  );
  const [fontDropdownOpen, setFontDropdownOpen] = useState(
    () => initialSub === "fonts" || initialSub === "typography",
  );
  const [soundDropdownOpen, setSoundDropdownOpen] = useState(
    () => initialSub === "sounds" || initialSub === "audio",
  );
  const [colorMounted, setColorMounted] = useState(() => initialSub === "colors");
  const [fontMounted, setFontMounted] = useState(
    () => initialSub === "fonts" || initialSub === "typography",
  );
  const [soundMounted, setSoundMounted] = useState(
    () => initialSub === "sounds" || initialSub === "audio",
  );
  const [themeCategory, setThemeCategory] = useState<ThemeFilterTab>("all");
  const [selectedRuleTone, setSelectedRuleTone] = useState<RuleToneId>("info");
  const [themeResetFlash, setThemeResetFlash] = useState(false);
  const [allResetFlash, setAllResetFlash] = useState(false);

  const timersRef = useRef<number[]>([]);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach((id) => window.clearTimeout(id));
    };
  }, []);

  const flashState = (setter: (value: boolean) => void) => {
    setter(true);
    const id = window.setTimeout(() => setter(false), 1800);
    timersRef.current.push(id);
  };

  const activePreset = useMemo(
    () => THEME_PRESETS.find((item) => item.id === theme) ?? THEME_PRESETS[0]!,
    [theme],
  );

  const activeFontPreset = useMemo(
    () => FONT_PRESETS.find((item) => item.id === fontPreset) ?? FONT_PRESETS[0]!,
    [fontPreset],
  );

  const activeRuleTone = useMemo(
    () => RULE_TONE_OPTIONS.find((item) => item.id === selectedRuleTone) ?? RULE_TONE_OPTIONS[0]!,
    [selectedRuleTone],
  );

  const filteredThemes = useMemo(() => {
    if (themeCategory === "all") return THEME_PRESETS;
    if (themeCategory === "design-styles") {
      return THEME_PRESETS.filter(
        (item) => item.category === "design-styles" || item.id === "liquid-glass",
      );
    }
    return THEME_PRESETS.filter((item) => item.category === themeCategory);
  }, [themeCategory]);

  const videoTrendCount = useMemo(
    () => THEME_PRESETS.filter((item) => item.category === "video-2026").length,
    [],
  );

  const classicGlassCount = useMemo(
    () => THEME_PRESETS.filter((item) => item.category === "classic-glass").length,
    [],
  );

  const designStylesCount = useMemo(
    () =>
      THEME_PRESETS.filter(
        (item) => item.category === "design-styles" || item.id === "liquid-glass",
      ).length,
    [],
  );

  const permittedLandingOptions = useMemo(() => {
    if (!allowedTabs || allowedTabs.length === 0) return LANDING_ROUTE_OPTIONS;
    const allowedSet = new Set(allowedTabs);
    const filtered = LANDING_ROUTE_OPTIONS.filter((opt) => allowedSet.has(opt.value));
    return filtered.length > 0 ? filtered : LANDING_ROUTE_OPTIONS;
  }, [allowedTabs]);

  const allDrawersOpen =
    themeDropdownOpen && colorDropdownOpen && fontDropdownOpen && soundDropdownOpen;

  const toggleAllDrawers = () => {
    const next = !allDrawersOpen;
    setThemeDropdownOpen(next);
    setColorDropdownOpen(next);
    setFontDropdownOpen(next);
    setSoundDropdownOpen(next);
    if (next) {
      setColorMounted(true);
      setFontMounted(true);
      setSoundMounted(true);
    }
  };

  const handleResetDefaultTheme = () => {
    resetTheme();
    setThemeCategory("all");
    flashState(setThemeResetFlash);
  };

  const handleResetAll = async () => {
    await resetAllPreferences();
    setThemeCategory("all");
    flashState(setAllResetFlash);
  };

  const activeGlassMeta = GLASS_LEVEL_META[glassIntensity];
  const areOrbsSuppressed = ORB_SUPPRESSED_THEMES.has(theme);
  const soundStatusLabel = soundSettings.muted || !soundSettings.enabled
    ? "Muted"
    : `${soundSettings.masterVolume}%`;

  return (
    <div className="pm-page" data-tour-id="appearance-studio-page">
      <header className="pm-page-heading">
        <div>
          <span className="pm-eyebrow">SupermarketOS Design Engine</span>
          <h1>Appearance Studio</h1>
          <p>
            Customize {THEME_PRESETS.length} offline glass &amp; editorial themes, dual accent tokens, typography,
            display scaling, and store audio alerts.
          </p>
        </div>
        <div className="pm-heading-actions">
          <button
            type="button"
            className={`pm-data-status pm-interactive-status-pill${allDrawersOpen ? " is-active" : ""}`}
            onClick={toggleAllDrawers}
            title="Expand or collapse all customization panels"
          >
            {activePreset.name} · Primary {primaryColor} · Secondary {secondaryColor}
          </button>
          {onOpenFeedback ? (
            <button
              type="button"
              className="pm-secondary-button"
              onClick={onOpenFeedback}
            >
              Send UI Feedback
            </button>
          ) : null}
          {onNavigateTab && allowedTabs?.includes("pos") ? (
            <button
              type="button"
              className="pm-secondary-button"
              onClick={() => onNavigateTab("pos")}
            >
              <Store size={14} aria-hidden="true" />
              Open POS Terminal
            </button>
          ) : null}
        </div>
      </header>

      <div className="pm-appearance-layout">
        <div className="pm-slow-dropdown-stack">
          {/* 1. Interactive Slow-Motion Drop-Down "Theme" Panel */}
          <section
            data-testid="appearance-theme-dropdown-panel"
            className={`pm-slow-dropdown-panel${themeDropdownOpen ? " is-open" : ""}`}
          >
            <h2 className="pm-slow-dropdown-heading">
              <button
                type="button"
                data-testid="appearance-theme-dropdown-trigger"
                className="pm-slow-dropdown-trigger"
                aria-labelledby="appearance-theme-heading"
                aria-expanded={themeDropdownOpen}
                aria-controls="appearance-theme-dropdown-body"
                onClick={() => {
                  const next = !themeDropdownOpen;
                  setThemeDropdownOpen(next);
                  if (next) syncQueryParam("sub", "themes", { push: false });
                }}
              >
                <span className="pm-slow-dropdown-title-wrap">
                  <span
                    className="pm-slow-dropdown-logo pm-logo-theme"
                    style={{
                      background: `linear-gradient(135deg, ${primaryColor} 0%, ${secondaryColor} 100%)`,
                    }}
                  >
                    <ThemeEmblemLogo />
                  </span>
                  <span className="pm-slow-dropdown-copy">
                    <span id="appearance-theme-heading" className="pm-slow-dropdown-title">
                      Theme ({THEME_PRESETS.length})
                    </span>
                    <span className="pm-slow-dropdown-subtitle">
                      <strong>{activePreset.name}</strong> · {activePreset.description}
                    </span>
                  </span>
                </span>
                <span className="pm-slow-dropdown-right">
                  <span className="pm-slow-dropdown-active-tag">
                    {effectiveIsLight ? "Light" : "Dark"}
                  </span>
                  <span className="pm-slow-dropdown-chevron" aria-hidden="true">
                    <ChevronDown size={16} />
                  </span>
                </span>
              </button>
            </h2>

            <div
              id="appearance-theme-dropdown-body"
              aria-hidden={!themeDropdownOpen}
              inert={themeDropdownOpen ? undefined : true}
              className={`pm-slow-dropdown-drawer${themeDropdownOpen ? " is-open" : ""}`}
            >
              <div className="pm-slow-dropdown-inner">
                <div className="pm-slow-dropdown-body">
                  <div className="pm-slow-dropdown-toolbar">
                    <div className="pm-filter-tabs" role="tablist" aria-label="Filter themes">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={themeCategory === "all"}
                        className={themeCategory === "all" ? "is-active" : ""}
                        onClick={() => setThemeCategory("all")}
                      >
                        All ({THEME_PRESETS.length})
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={themeCategory === "video-2026"}
                        className={themeCategory === "video-2026" ? "is-active" : ""}
                        onClick={() => setThemeCategory("video-2026")}
                      >
                        Featured ({videoTrendCount})
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={themeCategory === "design-styles"}
                        className={themeCategory === "design-styles" ? "is-active" : ""}
                        onClick={() => setThemeCategory("design-styles")}
                      >
                        Styles ({designStylesCount})
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={themeCategory === "classic-glass"}
                        className={themeCategory === "classic-glass" ? "is-active" : ""}
                        onClick={() => setThemeCategory("classic-glass")}
                      >
                        Classic ({classicGlassCount})
                      </button>
                    </div>
                    <button
                      type="button"
                      className="pm-secondary-button pm-button-small"
                      onClick={handleResetDefaultTheme}
                    >
                      {themeResetFlash ? "Restored" : "Reset"}
                    </button>
                  </div>

                  <div
                    className="pm-theme-card-grid"
                    data-tour-id="appearance-theme-grid"
                    style={{ padding: 0 }}
                  >
                    {filteredThemes.map((preset) => {
                      const savedOverride = themeColors[preset.id];
                      const effectivePrimary = savedOverride?.primary ?? preset.primaryColor;
                      const effectiveSecondary = savedOverride?.secondary ?? preset.accent;
                      const isSwatchLight = savedOverride?.primary
                        ? isLightColor(effectivePrimary)
                        : Boolean(preset.isLight);
                      const hasCustom = Boolean(
                        savedOverride?.primary || savedOverride?.secondary,
                      );
                      const swatchGradient = savedOverride?.secondary
                        ? effectiveSecondary
                        : `linear-gradient(135deg, ${effectiveSecondary} 0%, ${preset.secondaryAccent ?? effectiveSecondary} 100%)`;

                      return (
                        <button
                          type="button"
                          key={preset.id}
                          aria-pressed={theme === preset.id}
                          className={`pm-appearance-theme-card${theme === preset.id ? " is-selected" : ""}`}
                          onClick={() => setTheme(preset.id)}
                        >
                          <span
                            className={`pm-theme-swatch${isSwatchLight ? " is-light" : ""}`}
                            data-swatch-theme={preset.id}
                            style={
                              {
                                "--swatch-accent": swatchGradient,
                                ...(savedOverride?.primary
                                  ? { background: effectivePrimary }
                                  : {}),
                              } as CSSProperties
                            }
                          >
                            <i />
                            <i />
                            <i style={{ background: swatchGradient }} />
                          </span>
                          <span>
                            <strong
                              style={{
                                display: "flex",
                                alignItems: "center",
                                gap: 6,
                              }}
                            >
                              <span
                                style={{
                                  overflow: "hidden",
                                  textOverflow: "ellipsis",
                                  whiteSpace: "nowrap",
                                }}
                              >
                                {preset.name}
                              </span>
                              {hasCustom ? (
                                <span
                                  className="pm-theme-custom-dot"
                                  title={`Customized (${effectivePrimary} / ${effectiveSecondary})`}
                                  aria-label="Customized colors"
                                  style={{ background: effectiveSecondary }}
                                />
                              ) : null}
                            </strong>
                            <small>{preset.description}</small>
                          </span>
                          {theme === preset.id ? <Sparkles size={15} aria-hidden="true" /> : null}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* 2. Interactive Slow-Motion Drop-Down "Color" Panel */}
          <section
            data-testid="appearance-color-dropdown-panel"
            className={`pm-slow-dropdown-panel${colorDropdownOpen ? " is-open" : ""}`}
          >
            <h2 className="pm-slow-dropdown-heading">
              <button
                type="button"
                data-testid="appearance-color-dropdown-trigger"
                className="pm-slow-dropdown-trigger"
                aria-labelledby="appearance-color-heading"
                aria-expanded={colorDropdownOpen}
                aria-controls="appearance-color-dropdown-body"
                onClick={() => {
                  const next = !colorDropdownOpen;
                  setColorDropdownOpen(next);
                  if (next) {
                    setColorMounted(true);
                    syncQueryParam("sub", "colors", { push: false });
                  }
                }}
              >
                <span className="pm-slow-dropdown-title-wrap">
                  <span
                    className="pm-slow-dropdown-logo pm-logo-color"
                    style={{
                      background: `conic-gradient(from 140deg, ${primaryColor}, ${secondaryColor}, ${activePreset.secondaryAccent ?? "#1E40AF"}, ${primaryColor})`,
                    }}
                  >
                    <ColorEmblemLogo />
                  </span>
                  <span className="pm-slow-dropdown-copy">
                    <span id="appearance-color-heading" className="pm-slow-dropdown-title">
                      Colors
                    </span>
                    <span className="pm-slow-dropdown-subtitle">
                      <strong>
                        {activePreset.name} · Primary {primaryColor} · Secondary {secondaryColor}
                      </strong>
                    </span>
                  </span>
                </span>
                <span className="pm-slow-dropdown-right">
                  <span className="pm-slow-dropdown-active-tag">
                    {effectiveIsLight ? "Light" : "Dark"} · {secondaryColor}
                  </span>
                  <span className="pm-slow-dropdown-chevron" aria-hidden="true">
                    <ChevronDown size={16} />
                  </span>
                </span>
              </button>
            </h2>

            <div
              id="appearance-color-dropdown-body"
              aria-hidden={!colorDropdownOpen}
              inert={colorDropdownOpen ? undefined : true}
              className={`pm-slow-dropdown-drawer${colorDropdownOpen ? " is-open" : ""}`}
            >
              <div className="pm-slow-dropdown-inner">
                <div className="pm-slow-dropdown-body">
                  {colorMounted ? <ThemeColorEditor variant="full" /> : null}
                </div>
              </div>
            </div>
          </section>

          {/* 3. Interactive Slow-Motion Drop-Down "Font" Panel */}
          <section
            data-testid="appearance-font-dropdown-panel"
            className={`pm-slow-dropdown-panel${fontDropdownOpen ? " is-open" : ""}`}
          >
            <h2 className="pm-slow-dropdown-heading">
              <button
                type="button"
                data-testid="appearance-font-dropdown-trigger"
                className="pm-slow-dropdown-trigger"
                aria-labelledby="appearance-font-heading"
                aria-expanded={fontDropdownOpen}
                aria-controls="appearance-font-dropdown-body"
                onClick={() => {
                  const next = !fontDropdownOpen;
                  setFontDropdownOpen(next);
                  if (next) {
                    setFontMounted(true);
                    syncQueryParam("sub", "fonts", { push: false });
                  }
                }}
              >
                <span className="pm-slow-dropdown-title-wrap">
                  <span className="pm-slow-dropdown-logo pm-logo-font">
                    <FontEmblemLogo />
                  </span>
                  <span className="pm-slow-dropdown-copy">
                    <span id="appearance-font-heading" className="pm-slow-dropdown-title">
                      Font ({FONT_PRESETS.length})
                    </span>
                    <span className="pm-slow-dropdown-subtitle">
                      <strong>{activeFontPreset.name}</strong> · Self-hosted offline typography
                    </span>
                  </span>
                </span>
                <span className="pm-slow-dropdown-right">
                  <span className="pm-slow-dropdown-active-tag">
                    {activeFontPreset.name} · {fontScale}
                  </span>
                  <span className="pm-slow-dropdown-chevron" aria-hidden="true">
                    <ChevronDown size={16} />
                  </span>
                </span>
              </button>
            </h2>

            <div
              id="appearance-font-dropdown-body"
              aria-hidden={!fontDropdownOpen}
              inert={fontDropdownOpen ? undefined : true}
              className={`pm-slow-dropdown-drawer${fontDropdownOpen ? " is-open" : ""}`}
            >
              <div className="pm-slow-dropdown-inner">
                {fontMounted ? (
                  <div className="pm-slow-dropdown-body">
                  <div className="pm-slow-dropdown-toolbar">
                    <div className="pm-pill-group" role="group" aria-label="Reading Size Scale">
                      {(["compact", "comfortable", "spacious"] as FontScaleId[]).map((scale) => (
                        <button
                          key={scale}
                          type="button"
                          aria-pressed={fontScale === scale}
                          onClick={() => setFontScale(scale)}
                          className={`pm-pill-option${fontScale === scale ? " is-active" : ""}`}
                        >
                          {scale[0]!.toUpperCase() + scale.slice(1)}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      className="pm-secondary-button pm-button-small"
                      onClick={() => {
                        setFontPreset("dm-sans");
                        setFontScale("comfortable");
                      }}
                    >
                      Reset Font
                    </button>
                  </div>

                  <div className="pm-font-card-grid">
                    {FONT_PRESETS.map((f) => {
                      const isSelected = fontPreset === f.id;
                      return (
                        <button
                          key={f.id}
                          type="button"
                          aria-pressed={isSelected}
                          className={`pm-font-card${isSelected ? " is-active" : ""}`}
                          onClick={() => setFontPreset(f.id as FontPresetId)}
                        >
                          <div className="pm-font-card-head">
                            <span
                              className="pm-font-card-preview"
                              style={{ fontFamily: f.previewFont }}
                            >
                              Aa Bb Cc · 0123
                            </span>
                            {isSelected ? <Check size={14} aria-hidden="true" /> : null}
                          </div>
                          <strong>{f.name}</strong>
                          <span className="pm-font-card-pairing">{f.pairing}</span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="pm-font-specimen-bar">
                    <span className="pm-font-specimen-kicker">
                      Preview · {activeFontPreset.name} ({fontScale})
                    </span>
                    <h3>Clean headings, crisp tabular prices, and readable FEFO lot tables.</h3>
                  </div>
                </div>
                ) : null}
              </div>
            </div>
          </section>

          {/* 4. Interactive Slow-Motion Drop-Down "Sound & Audio" Panel */}
          <section
            data-testid="appearance-sound-dropdown-panel"
            className={`pm-slow-dropdown-panel${soundDropdownOpen ? " is-open" : ""}`}
          >
            <h2 className="pm-slow-dropdown-heading">
              <button
                type="button"
                data-testid="appearance-sound-dropdown-trigger"
                className="pm-slow-dropdown-trigger"
                aria-labelledby="appearance-sound-heading"
                aria-expanded={soundDropdownOpen}
                aria-controls="appearance-sound-dropdown-body"
                onClick={() => {
                  const next = !soundDropdownOpen;
                  setSoundDropdownOpen(next);
                  if (next) {
                    setSoundMounted(true);
                    syncQueryParam("sub", "sounds", { push: false });
                  }
                }}
              >
                <span className="pm-slow-dropdown-title-wrap">
                  <span className="pm-slow-dropdown-logo pm-logo-font">
                    <Volume2 size={22} aria-hidden="true" />
                  </span>
                  <span className="pm-slow-dropdown-copy">
                    <span id="appearance-sound-heading" className="pm-slow-dropdown-title">
                      Sound &amp; Audio
                    </span>
                    <span className="pm-slow-dropdown-subtitle">
                      <strong>{soundSettings.pack}</strong> · Synthesized offline audio feedback
                    </span>
                  </span>
                </span>
                <span className="pm-slow-dropdown-right">
                  <span className="pm-slow-dropdown-active-tag">{soundStatusLabel}</span>
                  <span className="pm-slow-dropdown-chevron" aria-hidden="true">
                    <ChevronDown size={16} />
                  </span>
                </span>
              </button>
            </h2>

            <div
              id="appearance-sound-dropdown-body"
              aria-hidden={!soundDropdownOpen}
              inert={soundDropdownOpen ? undefined : true}
              className={`pm-slow-dropdown-drawer${soundDropdownOpen ? " is-open" : ""}`}
            >
              <div className="pm-slow-dropdown-inner">
                {soundMounted ? (
                  <div className="pm-slow-dropdown-body" style={{ paddingTop: 16 }}>
                    <SoundSettingsPanel />
                  </div>
                ) : null}
              </div>
            </div>
          </section>
        </div>

        <aside className="pm-appearance-side">
          <section
            className="pm-glass-panel pm-custom-accent-card"
            data-testid="appearance-glass-card"
            data-tour-id="appearance-glass-card"
          >
            <div className="pm-panel-header">
              <div>
                <h2>Glass, Glow &amp; Motion</h2>
              </div>
              <span className="pm-badge-pill">{activeGlassMeta.label}</span>
            </div>
            <div style={{ padding: "14px 16px", display: "grid", gap: 14 }}>
              <div style={{ display: "grid", gap: 8 }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: "var(--pm-text-secondary)" }}>
                  Glass Depth
                </span>
                <div className="pm-pill-group" role="group" aria-label="Glass Depth">
                  {(["subtle", "liquid", "ultra"] as GlassIntensityId[]).map((level) => (
                    <button
                      key={level}
                      type="button"
                      aria-pressed={glassIntensity === level}
                      onClick={() => setGlassIntensity(level)}
                      className={`pm-pill-option${glassIntensity === level ? " is-active" : ""}`}
                    >
                      {GLASS_LEVEL_META[level].label}
                    </button>
                  ))}
                </div>
              </div>

              <div style={{ display: "grid", gap: 8 }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: "var(--pm-text-secondary)" }}>
                  Motion Speed
                </span>
                <div className="pm-pill-group" role="group" aria-label="Motion Speed">
                  {MOTION_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={preferences.motionSpeed === opt.id}
                      onClick={() => updatePreferences({ motionSpeed: opt.id })}
                      className={`pm-pill-option${preferences.motionSpeed === opt.id ? " is-active" : ""}`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="pm-setting-row">
                <div className="pm-setting-info" id="appearance-bg-glow-label">
                  <strong>
                    Background Glow{" "}
                    <span className="pm-badge-pill">{ambientOrbs ? "ON" : "OFF"}</span>
                  </strong>
                  {areOrbsSuppressed ? <small>Off on opaque themes</small> : null}
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={ambientOrbs}
                  aria-labelledby="appearance-bg-glow-label"
                  onClick={() => setAmbientOrbs(!ambientOrbs)}
                  className={`pm-switch${ambientOrbs ? " is-on" : ""}`}
                />
              </div>

              <div className="pm-setting-row" style={{ borderBottom: 0 }}>
                <div className="pm-setting-info" id="appearance-high-contrast-label">
                  <strong>
                    High Contrast{" "}
                    <span className="pm-badge-pill">{highContrast ? "ON" : "OFF"}</span>
                  </strong>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={highContrast}
                  aria-labelledby="appearance-high-contrast-label"
                  onClick={() => setHighContrast(!highContrast)}
                  className={`pm-switch${highContrast ? " is-on" : ""}`}
                />
              </div>
            </div>
          </section>

          <section className="pm-glass-panel pm-custom-accent-card">
            <div className="pm-panel-header">
              <div>
                <h2>Font &amp; Size</h2>
              </div>
              <span className="pm-badge-pill">{activeFontPreset.name}</span>
            </div>
            <div style={{ padding: "14px 16px", display: "grid", gap: 12 }}>
              <label className="pm-field">
                <span>Font</span>
                <select
                  aria-label="Font preset"
                  value={fontPreset}
                  onChange={(e) => setFontPreset(e.target.value as FontPresetId)}
                >
                  {FONT_PRESETS.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </label>
              <div className="pm-pill-group" role="group" aria-label="Quick reading size">
                {(["compact", "comfortable", "spacious"] as FontScaleId[]).map((scale) => (
                  <button
                    key={scale}
                    type="button"
                    aria-pressed={fontScale === scale}
                    onClick={() => setFontScale(scale)}
                    className={`pm-pill-option${fontScale === scale ? " is-active" : ""}`}
                  >
                    {scale[0]!.toUpperCase() + scale.slice(1)}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="pm-secondary-button pm-button-small"
                onClick={() => {
                  setFontMounted(true);
                  setFontDropdownOpen(true);
                  syncQueryParam("sub", "fonts", { push: false });
                }}
              >
                Open Font Panel
              </button>
            </div>
          </section>

          <section
            className="pm-glass-panel pm-custom-accent-card"
            data-tour-id="appearance-resolution-card"
          >
            <div className="pm-panel-header">
              <div>
                <h2>Display Resolution</h2>
              </div>
              <span className="pm-badge-pill">
                {displayResolution === "1920x1080"
                  ? "FHD Default"
                  : getResolutionProfile(displayResolution, customResolution).shortLabel}
              </span>
            </div>
            <div style={{ padding: "14px 16px" }}>
              <DisplayResolutionSettings compact />
            </div>
          </section>

          <section
            className="pm-glass-panel pm-custom-accent-card"
            data-tour-id="appearance-retail-prefs-card"
          >
            <div className="pm-panel-header">
              <div>
                <h2>Retail Preferences</h2>
              </div>
              <span className="pm-badge-pill">{userRole ? userRole.toUpperCase() : "STORE"}</span>
            </div>
            <div style={{ padding: "14px 16px", display: "grid", gap: 12 }}>
              <label className="pm-field">
                <span>Default Start View</span>
                <select
                  aria-label="Default Start View"
                  value={preferences.defaultLandingRoute}
                  onChange={(e) =>
                    updatePreferences({
                      defaultLandingRoute: e.target.value as DefaultLandingRoute,
                    })
                  }
                >
                  {permittedLandingOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>

              <div className="pm-setting-row">
                <div className="pm-setting-info" id="appearance-retail-alerts-label">
                  <strong>Margin &amp; FEFO Alert Badges</strong>
                  <small>Highlight low-margin and near-expiry alerts in navigation.</small>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={preferences.blockedAlertsEnabled}
                  aria-labelledby="appearance-retail-alerts-label"
                  onClick={() =>
                    updatePreferences({
                      blockedAlertsEnabled: !preferences.blockedAlertsEnabled,
                    })
                  }
                  className={`pm-switch${preferences.blockedAlertsEnabled ? " is-on" : ""}`}
                />
              </div>

              <div className="pm-setting-row">
                <div className="pm-setting-info" id="appearance-live-pulse-label">
                  <strong>Live Telemetry Pulse</strong>
                  <small>Show subtle activity indicators for API health and register sync.</small>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={preferences.livePulseEnabled}
                  aria-labelledby="appearance-live-pulse-label"
                  onClick={() =>
                    updatePreferences({ livePulseEnabled: !preferences.livePulseEnabled })
                  }
                  className={`pm-switch${preferences.livePulseEnabled ? " is-on" : ""}`}
                />
              </div>

              <div className="pm-setting-row" style={{ borderBottom: 0 }}>
                <div className="pm-setting-info">
                  <strong>
                    <ShieldCheck size={13} aria-hidden="true" style={{ verticalAlign: "middle", marginRight: 5 }} />
                    Adaptive POS Clarity
                  </strong>
                  <small>
                    POS Terminal &amp; Customer Display auto-lock crisp opaque surfaces with zero
                    blur or tilt overhead.
                  </small>
                </div>
                <span className="pm-badge-pill">AUTO</span>
              </div>

              <ConfirmActionButton
                label={
                  <>
                    <RotateCcw size={13} aria-hidden="true" />
                    {allResetFlash ? "Preferences Reset" : "Reset All Preferences"}
                  </>
                }
                confirmLabel="Confirm Reset All"
                ariaLabel="Reset All Preferences"
                confirmAriaLabel="Confirm reset all preferences"
                className="pm-secondary-button pm-button-small"
                confirmClassName="btn btn-danger btn-sm"
                onConfirm={() => handleResetAll()}
              />
            </div>
          </section>

          <section
            className="pm-glass-panel pm-appearance-rule-card"
            aria-label="Thinking Motion V2"
          >
            {thinkingMotionSlot ?? <ThinkingMotionStudio compact />}
          </section>

          <section className="pm-glass-panel pm-appearance-rule-card">
            <Palette size={16} aria-hidden="true" />
            <div>
              <h2>Retail Status Colors</h2>
            </div>
            <ul className="pm-rule-tone-list">
              {RULE_TONE_OPTIONS.map((tone) => {
                const isSelected = selectedRuleTone === tone.id;
                return (
                  <li key={tone.id}>
                    <button
                      type="button"
                      className={`pm-rule-tone-button${isSelected ? " is-selected" : ""}`}
                      onClick={() => setSelectedRuleTone(tone.id)}
                      aria-pressed={isSelected}
                    >
                      <span className="pm-rule-tone-left">
                        <i className={`pm-status-dot ${tone.id}`} />
                        <span>{tone.label}</span>
                      </span>
                      {isSelected ? <Check size={13} aria-hidden="true" /> : null}
                    </button>
                  </li>
                );
              })}
            </ul>
            <div
              className="pm-rule-tone-preview"
              style={{ borderColor: activeRuleTone.cssVar }}
            >
              <strong style={{ color: activeRuleTone.cssVar }}>
                <i className={`pm-status-dot ${activeRuleTone.id}`} />
                {activeRuleTone.sampleTitle}
              </strong>
              <small>{activeRuleTone.sampleDetail}</small>
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}

export default AppearanceView;
