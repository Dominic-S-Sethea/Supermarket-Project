import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { CursorReactivityController } from "../components/ui/CursorReactivityController";
import { loadFontPreset } from "../styles/fontLoader";
import {
  DEFAULT_DISPLAY_RESOLUTION,
  DISPLAY_RESOLUTION_PROFILES,
  VALID_DISPLAY_RESOLUTION_IDS,
  buildResolutionRecommendation,
  detectScreenResolution,
  getResolutionProfile,
  sanitizeCustomResolution,
  type CustomResolution,
  type DetectedDisplay,
  type DisplayResolutionId,
  type ResolutionRecommendation,
} from "../utils/displayResolution";
import {
  DEFAULT_SOUND_SETTINGS,
  SOUND_PACK_PRESETS,
  sanitizeSoundSettings,
  syncSoundSettings,
  type SoundEventId,
  type SoundEventSetting,
  type SoundProfilePackId,
  type SoundSettings,
} from "../utils/soundEngine";
import {
  CUSTOM_PRIMARY_CSS_VARS,
  CUSTOM_SECONDARY_CSS_VARS,
  PRIMARY_SWATCH_PRESETS,
  THEME_SURFACE_BASELINES,
  deriveBridgedSurfaceAndAccentTokens,
  derivePrimaryTokens,
  deriveSecondaryTokens,
  ensureReadableAccentOnSurface,
  isLightColor,
  pickReadableInk,
  type GlassIntensityId,
  type PrimarySwatchPreset,
  type QuickThemeId,
  type ThemeColorOverride,
  type ThemeColorOverridesMap,
  type ThemePreset,
} from "./themePalette";

export {
  DEFAULT_DISPLAY_RESOLUTION,
  DISPLAY_RESOLUTION_PROFILES,
  getResolutionProfile,
  DEFAULT_SOUND_SETTINGS,
  PRIMARY_SWATCH_PRESETS,
  isLightColor,
  type CustomResolution,
  type DetectedDisplay,
  type DisplayResolutionId,
  type GlassIntensityId,
  type PrimarySwatchPreset,
  type QuickThemeId,
  type ResolutionRecommendation,
  type SoundEventId,
  type SoundEventSetting,
  type SoundProfilePackId,
  type SoundSettings,
  type ThemeColorOverride,
  type ThemeColorOverridesMap,
  type ThemePreset,
};

export type FontPresetId =
  | "times-new-roman"
  | "poppins"
  | "dm-sans"
  | "montserrat"
  | "roboto"
  | "jakarta-space"
  | "outfit-jakarta"
  | "inter-mono"
  | "syne-jakarta"
  | "jetbrains-tech";

export type FontScaleId = "compact" | "comfortable" | "spacious";
export type DefaultLandingRoute =
  | "overview"
  | "pos"
  | "catalog"
  | "operations"
  | "loyalty"
  | "abc-lp"
  | "forecasting"
  | "shift-diagnostics"
  | "admin";
export type TaskViewMode = "list" | "board";
export type TaskPriorityDefault = "low" | "normal" | "high" | "urgent";
export type DueWindowId = "24h" | "48h" | "7d";
export type MotionSpeedId = "cinematic" | "balanced" | "reduced";

export interface ThemeDefinition {
  id: ThemePreset;
  name: string;
  description: string;
  primaryColor: string;
  accent: string;
  secondaryAccent?: string;
  isLight?: boolean;
  badge?: string;
  category?: "video-2026" | "classic-glass" | "design-styles";
  trendNumber?: string;
  videoTimestamp?: string;
  styleSignature?: string;
  recommendedFont?: FontPresetId;
  sensoryFeel?: string;
}

export interface ColorSwatchPreset {
  id: string;
  name: string;
  hex: string;
  endHex: string;
  description: string;
  badge?: string;
}

export interface FontPresetDefinition {
  id: FontPresetId;
  name: string;
  pairing: string;
  description: string;
  badge?: string;
  previewFont?: string;
}

export interface WorkspacePreferences {
  fontPreset: FontPresetId;
  fontScale: FontScaleId;
  glassIntensity: GlassIntensityId;
  highContrast: boolean;
  ambientOrbs: boolean;
  displayResolution: DisplayResolutionId;
  customResolution: CustomResolution | null;
  defaultLandingRoute: DefaultLandingRoute;
  defaultTaskView: TaskViewMode;
  defaultTaskPriority: TaskPriorityDefault;
  autoExpandMarkdown: boolean;
  motionSpeed: MotionSpeedId;
  dueWarningWindow: DueWindowId;
  blockedAlertsEnabled: boolean;
  livePulseEnabled: boolean;
  autoStartTimer: boolean;
  soundSettings: SoundSettings;
}

export const THEME_PRESETS: ThemeDefinition[] = [
  {
    id: "warm-editorial",
    name: "Warm Editorial",
    description: "Warm paper retail ledger",
    primaryColor: "#F9F7F4",
    accent: "#0D5944",
    secondaryAccent: "#D68216",
    isLight: true,
    badge: "Default",
    category: "classic-glass",
    recommendedFont: "dm-sans",
  },
  {
    id: "generative-ui",
    name: "Generative Canvas",
    description: "Dark indigo glass panels",
    primaryColor: "#1E1136",
    accent: "#6366F1",
    secondaryAccent: "#A855F7",
    category: "video-2026",
    recommendedFont: "outfit-jakarta",
  },
  {
    id: "voice-gesture",
    name: "Spatial Glass",
    description: "Black frosted glass panels",
    primaryColor: "#000000",
    accent: "#FFFFFF",
    secondaryAccent: "#E5E5EA",
    category: "video-2026",
    recommendedFont: "inter-mono",
  },
  {
    id: "liquid-glass",
    name: "Liquid Glass",
    description: "Translucent blue glass panels",
    primaryColor: "#050A14",
    accent: "#38BDF8",
    secondaryAccent: "#818CF8",
    category: "video-2026",
    recommendedFont: "poppins",
  },
  {
    id: "bento-2",
    name: "Bento Grid",
    description: "Modular framed grid panels",
    primaryColor: "#0F1115",
    accent: "#3B82F6",
    secondaryAccent: "#F59E0B",
    category: "video-2026",
    recommendedFont: "jetbrains-tech",
  },
  {
    id: "agentic-ux",
    name: "Terminal HUD",
    description: "Dark grid display panels",
    primaryColor: "#040806",
    accent: "#10B981",
    secondaryAccent: "#34D399",
    category: "video-2026",
    recommendedFont: "inter-mono",
  },
  {
    id: "micro-motion",
    name: "Monochrome Motion",
    description: "Flat gray elevated cards",
    primaryColor: "#111111",
    accent: "#E2E8F0",
    secondaryAccent: "#94A3B8",
    category: "video-2026",
    recommendedFont: "dm-sans",
  },
  {
    id: "tactile-maximalism",
    name: "Tactile 3D",
    description: "Rounded raised surface cards",
    primaryColor: "#1F172B",
    accent: "#FF5E8E",
    secondaryAccent: "#00E6B8",
    category: "video-2026",
    recommendedFont: "syne-jakarta",
  },
  {
    id: "ambient-ai",
    name: "Ambient Teal",
    description: "Soft borderless teal panels",
    primaryColor: "#09171C",
    accent: "#2DD4BF",
    secondaryAccent: "#0D9488",
    category: "video-2026",
    recommendedFont: "outfit-jakarta",
  },
  {
    id: "hyper-local",
    name: "Warm Paper",
    description: "Warm print editorial cards",
    primaryColor: "#2B1D18",
    accent: "#E67E22",
    secondaryAccent: "#D35400",
    category: "video-2026",
    recommendedFont: "times-new-roman",
  },
  {
    id: "cinematic-scroll",
    name: "Cinema Dark",
    description: "Dark gold spotlight frame",
    primaryColor: "#080808",
    accent: "#D4AF37",
    secondaryAccent: "#8C1C13",
    category: "video-2026",
    recommendedFont: "montserrat",
  },
  {
    id: "liquid-aurora",
    name: "Aurora Prism",
    description: "Bright multi-color glass",
    primaryColor: "#0B081A",
    accent: "#7DD3FC",
    secondaryAccent: "#F472B6",
    category: "classic-glass",
    recommendedFont: "jakarta-space",
  },
  {
    id: "cyber-neon",
    name: "Cyber Neon",
    description: "Dark neon angled panels",
    primaryColor: "#020408",
    accent: "#00F0FF",
    secondaryAccent: "#FF007F",
    category: "classic-glass",
    recommendedFont: "jetbrains-tech",
  },
  {
    id: "solar-glass",
    name: "Daylight Quartz",
    description: "Light frosted panels",
    primaryColor: "#FFFFFF",
    accent: "#2563EB",
    secondaryAccent: "#38BDF8",
    isLight: true,
    category: "classic-glass",
    recommendedFont: "jakarta-space",
  },
  {
    id: "crystal",
    name: "Obsidian Blue",
    description: "Dark obsidian glass panels",
    primaryColor: "#040507",
    accent: "#54C8FF",
    secondaryAccent: "#1D4ED8",
    category: "classic-glass",
    recommendedFont: "inter-mono",
  },
  {
    id: "violet",
    name: "Carbon Violet",
    description: "Dark carbon violet panels",
    primaryColor: "#0D0A16",
    accent: "#C7A6FF",
    secondaryAccent: "#7C3AED",
    category: "classic-glass",
    recommendedFont: "jakarta-space",
  },
  {
    id: "aurora",
    name: "Forest Mint",
    description: "Deep green soft glass",
    primaryColor: "#041214",
    accent: "#87E2C0",
    secondaryAccent: "#059669",
    category: "classic-glass",
    recommendedFont: "outfit-jakarta",
  },
  {
    id: "ember",
    name: "Amber Dark",
    description: "Charcoal and amber panels",
    primaryColor: "#120B07",
    accent: "#FFC47A",
    secondaryAccent: "#D97706",
    category: "classic-glass",
    recommendedFont: "jakarta-space",
  },
  {
    id: "emerald",
    name: "Emerald Grid",
    description: "Dark green lined panels",
    primaryColor: "#02140D",
    accent: "#67E7AD",
    secondaryAccent: "#F59E0B",
    category: "classic-glass",
    recommendedFont: "jetbrains-tech",
  },
  {
    id: "porcelain",
    name: "Porcelain",
    description: "Light white ceramic cards",
    primaryColor: "#E2E8F0",
    accent: "#4773D8",
    secondaryAccent: "#1E40AF",
    isLight: true,
    category: "classic-glass",
    recommendedFont: "montserrat",
  },
  {
    id: "bento-violet",
    name: "Bento Violet",
    description: "Flat charcoal violet grid",
    primaryColor: "#121214",
    accent: "#8B5CF6",
    secondaryAccent: "#392A5C",
    category: "design-styles",
    recommendedFont: "jetbrains-tech",
  },
  {
    id: "interface-3d",
    name: "3D Depth",
    description: "Raised cyan 3D cards",
    primaryColor: "#0F172A",
    accent: "#06B6D4",
    secondaryAccent: "#3B82F6",
    category: "design-styles",
    recommendedFont: "syne-jakarta",
  },
  {
    id: "neumorphism",
    name: "Neumorphism",
    description: "Soft light embossed surface",
    primaryColor: "#E2E8F0",
    accent: "#6366F1",
    secondaryAccent: "#818CF8",
    isLight: true,
    category: "design-styles",
    recommendedFont: "poppins",
  },
  {
    id: "hyperrealism",
    name: "Hyperrealism",
    description: "Brushed metal gold cards",
    primaryColor: "#111111",
    accent: "#FFDF73",
    secondaryAccent: "#8A6A3B",
    category: "design-styles",
    recommendedFont: "montserrat",
  },
  {
    id: "brutalism",
    name: "Brutalism",
    description: "White black-border print",
    primaryColor: "#FFFFFF",
    accent: "#FF3366",
    secondaryAccent: "#000000",
    isLight: true,
    category: "design-styles",
    recommendedFont: "dm-sans",
  },
];

/** Themes that suppress ambient orbs — single source of truth shared with CSS. */
export const ORB_SUPPRESSED_THEMES: ReadonlySet<string> = new Set([
  "warm-editorial",
  "brutalism",
  "neumorphism",
  "porcelain",
]);

/** Dark carbon/violet presets mapped to the quick `"dark"` compatibility toggle. */
const DARK_QUICK_PRESETS: ReadonlySet<ThemePreset> = new Set([
  "violet",
  "bento-violet",
  "micro-motion",
  "cinematic-scroll",
  "tactile-maximalism",
  "hyperrealism",
  "hyper-local",
  "voice-gesture",
]);

export const QUICK_THEME_TO_PRESET: Record<QuickThemeId, ThemePreset> = {
  navy: "crystal",
  dark: "violet",
  light: "warm-editorial",
};

export function getQuickThemeForPreset(
  preset: ThemePreset,
  effectiveIsLight: boolean,
): QuickThemeId {
  if (effectiveIsLight) return "light";
  if (DARK_QUICK_PRESETS.has(preset)) return "dark";
  return "navy";
}

export const COLOR_SWATCH_PRESETS: ColorSwatchPreset[] = [
  {
    id: "liquid-sapphire",
    name: "Sapphire",
    hex: "#67E8F9",
    endHex: "#2563EB",
    description: "Cyan blue",
  },
  {
    id: "generative-iris",
    name: "Violet Iris",
    hex: "#A78BFA",
    endHex: "#4F46E5",
    description: "Violet indigo",
  },
  {
    id: "sonic-aqua",
    name: "Teal Aqua",
    hex: "#2DD4BF",
    endHex: "#0284C7",
    description: "Teal blue",
  },
  {
    id: "bento-cobalt",
    name: "Cobalt",
    hex: "#60A5FA",
    endHex: "#1D4ED8",
    description: "Cobalt blue",
  },
  {
    id: "agentic-mint",
    name: "Mint Green",
    hex: "#34D399",
    endHex: "#059669",
    description: "Emerald green",
  },
  {
    id: "kinetic-coral",
    name: "Rose Coral",
    hex: "#FB7185",
    endHex: "#DB2777",
    description: "Rose pink",
  },
  {
    id: "tactile-magenta",
    name: "Magenta",
    hex: "#F472B6",
    endHex: "#9333EA",
    description: "Magenta purple",
  },
  {
    id: "ambient-sage",
    name: "Sage Green",
    hex: "#86EFAC",
    endHex: "#0D9488",
    description: "Soft sage",
  },
  {
    id: "terracotta-craft",
    name: "Terracotta",
    hex: "#FB923C",
    endHex: "#C2410C",
    description: "Warm orange",
  },
  {
    id: "cinema-gold",
    name: "Amber Gold",
    hex: "#FBBF24",
    endHex: "#D97706",
    description: "Warm amber",
  },
  {
    id: "obsidian-signal",
    name: "Sky Blue",
    hex: "#54C8FF",
    endHex: "#0369A1",
    description: "Sky blue",
    badge: "Default",
  },
  {
    id: "solar-royal",
    name: "Royal Blue",
    hex: "#2563EB",
    endHex: "#1E3A8A",
    description: "Deep blue",
  },
];

export const FONT_PRESETS: FontPresetDefinition[] = [
  {
    id: "times-new-roman",
    name: "Times New Roman",
    pairing: "Classic Serif",
    description: "Classic document serif.",
    previewFont: '"Times New Roman", Times, Georgia, serif',
  },
  {
    id: "poppins",
    name: "Poppins",
    pairing: "Geometric Sans",
    description: "Rounded clean sans-serif.",
    previewFont: '"Poppins", sans-serif',
  },
  {
    id: "dm-sans",
    name: "DM Sans",
    pairing: "Default",
    description: "Default retail workspace sans.",
    badge: "Default",
    previewFont: '"DM Sans", sans-serif',
  },
  {
    id: "montserrat",
    name: "Montserrat",
    pairing: "Display Sans",
    description: "Wide geometric display sans.",
    previewFont: '"Montserrat", sans-serif',
  },
  {
    id: "roboto",
    name: "Roboto",
    pairing: "System Sans",
    description: "Standard UI sans-serif.",
    previewFont: '"Roboto", sans-serif',
  },
  {
    id: "jakarta-space",
    name: "Space Grotesk",
    pairing: "Geometric",
    description: "Geometric display sans.",
    previewFont: '"Space Grotesk", "Plus Jakarta Sans", sans-serif',
  },
  {
    id: "outfit-jakarta",
    name: "Outfit",
    pairing: "Modern Sans",
    description: "Smooth rounded sans-serif.",
    previewFont: '"Outfit", "Plus Jakarta Sans", sans-serif',
  },
  {
    id: "inter-mono",
    name: "Inter",
    pairing: "Clean UI",
    description: "Neutral interface sans.",
    previewFont: '"Inter", system-ui, sans-serif',
  },
  {
    id: "syne-jakarta",
    name: "Syne",
    pairing: "Editorial",
    description: "Wide heading font.",
    previewFont: '"Syne", "Plus Jakarta Sans", sans-serif',
  },
  {
    id: "jetbrains-tech",
    name: "JetBrains Mono",
    pairing: "Monospace",
    description: "Fixed-width code font.",
    previewFont: '"JetBrains Mono", monospace',
  },
];

export const DEFAULT_WORKSPACE_PREFERENCES: WorkspacePreferences = {
  fontPreset: "dm-sans",
  fontScale: "comfortable",
  glassIntensity: "liquid",
  highContrast: false,
  ambientOrbs: true,
  displayResolution: DEFAULT_DISPLAY_RESOLUTION,
  customResolution: null,
  defaultLandingRoute: "overview",
  defaultTaskView: "list",
  defaultTaskPriority: "normal",
  autoExpandMarkdown: true,
  motionSpeed: "balanced",
  dueWarningWindow: "48h",
  blockedAlertsEnabled: true,
  livePulseEnabled: true,
  autoStartTimer: true,
  soundSettings: DEFAULT_SOUND_SETTINGS,
};

interface ThemeState {
  theme: ThemePreset;
  primaryColor: string;
  hasCustomPrimary: boolean;
  accent: string;
  hasCustomAccent: boolean;
  themeColors: ThemeColorOverridesMap;
}

export interface ThemeContextValue {
  theme: ThemePreset;
  quickTheme: QuickThemeId;
  primaryColor: string;
  secondaryColor: string;
  accent: string;
  hasCustomPrimary: boolean;
  hasCustomSecondary: boolean;
  hasCustomAccent: boolean;
  themeColors: ThemeColorOverridesMap;
  preset: ThemePreset;
  presetName: string;
  effectiveIsLight: boolean;
  isLightTheme: boolean;
  fontPreset: FontPresetId;
  fontScale: FontScaleId;
  glassIntensity: GlassIntensityId;
  highContrast: boolean;
  ambientOrbs: boolean;
  displayResolution: DisplayResolutionId;
  customResolution: CustomResolution | null;
  soundSettings: SoundSettings;
  preferences: WorkspacePreferences;
  setTheme: (theme: ThemePreset) => void;
  setQuickTheme: (quick: QuickThemeId) => void;
  setPreset: (theme: ThemePreset) => void;
  setCustomPrimary: (hex: string) => boolean;
  setPrimaryColor: (hex: string) => boolean;
  setCustomSecondary: (hex: string) => boolean;
  setCustomAccent: (hex: string) => boolean;
  setAccent: (hex: string) => boolean;
  resetPrimary: () => void;
  resetSecondary: () => void;
  resetAccent: () => void;
  resetThemeColors: () => void;
  resetTheme: () => void;
  setFontPreset: (font: FontPresetId) => void;
  setFontScale: (scale: FontScaleId) => void;
  setGlassIntensity: (intensity: GlassIntensityId) => void;
  setHighContrast: (enabled: boolean) => void;
  setAmbientOrbs: (enabled: boolean) => void;
  setDisplayResolution: (
    resolution: DisplayResolutionId,
    custom?: CustomResolution | null,
  ) => void;
  applyRecommendedResolution: () => void;
  resetDisplayResolution: () => void;
  updateSoundSettings: (patch: Partial<SoundSettings>) => void;
  updateSoundEvent: (
    eventId: SoundEventId,
    patch: Partial<SoundEventSetting>,
  ) => void;
  applySoundPack: (packId: SoundProfilePackId) => void;
  resetSoundSettings: () => void;
  toggleMuteSounds: () => void;
  updatePreferences: (patch: Partial<WorkspacePreferences>) => void;
  resetAllPreferences: () => Promise<void>;
  serverSynced: boolean;
}

interface DisplayResolutionContextValue {
  detectedDisplay: DetectedDisplay;
  resolutionRecommendation: ResolutionRecommendation | null;
}

const STORAGE_KEY = "pm-theme-preference-v2";
const SETTINGS_KEY = "pm-workspace-settings-v1";
const LEGACY_QUICK_THEME_KEY = "supermarket_os_theme";
const SETTINGS_LAYOUT_KEY = "__user_settings__";

const DEFAULT_THEME: ThemeState = {
  theme: "warm-editorial",
  primaryColor: "#F9F7F4",
  hasCustomPrimary: false,
  accent: "#0D5944",
  hasCustomAccent: false,
  themeColors: {},
};

const ThemeContext = createContext<ThemeContextValue | null>(null);
const DisplayContext = createContext<DisplayResolutionContextValue | null>(null);
const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

export function isHexColor(value: string): boolean {
  return /^#?[0-9a-fA-F]{6}$/.test(value.trim());
}

export function normalizeHexColor(value: string): string | null {
  const trimmed = value.trim();
  const withHash = trimmed.startsWith("#") ? trimmed : `#${trimmed}`;
  return /^#[0-9a-fA-F]{6}$/.test(withHash) ? withHash.toUpperCase() : null;
}

function hexToRgb(hex: string): string {
  const normalized = normalizeHexColor(hex) ?? DEFAULT_THEME.accent;
  const value = normalized.slice(1);
  const red = Number.parseInt(value.slice(0, 2), 16);
  const green = Number.parseInt(value.slice(2, 4), 16);
  const blue = Number.parseInt(value.slice(4, 6), 16);
  return `${red}, ${green}, ${blue}`;
}

function accentInk(hex: string): string {
  const normalized = normalizeHexColor(hex) ?? DEFAULT_THEME.accent;
  const value = normalized.slice(1);
  const channels = [0, 2, 4].map(
    (index) => Number.parseInt(value.slice(index, index + 2), 16) / 255,
  );
  const linear = channels.map((channel) =>
    channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
  );
  const luminance =
    0.2126 * linear[0]! + 0.7152 * linear[1]! + 0.0722 * linear[2]!;
  return luminance > 0.2 ? "#06131A" : "#F7FCFF";
}

const THEME_ALIAS_MAP: Record<string, ThemePreset> = {
  "warm-editorial": "warm-editorial",
  "generative-ui": "generative-ui",
  "voice-gesture": "voice-gesture",
  "liquid-glass": "liquid-glass",
  "bento-2": "bento-2",
  "agentic-ux": "agentic-ux",
  "micro-motion": "micro-motion",
  "tactile-maximalism": "tactile-maximalism",
  "ambient-ai": "ambient-ai",
  "hyper-local": "hyper-local",
  "cinematic-scroll": "cinematic-scroll",
  "liquid-aurora": "liquid-aurora",
  "cyber-neon": "cyber-neon",
  "solar-glass": "solar-glass",
  crystal: "crystal",
  obsidian: "crystal",
  violet: "violet",
  prism: "violet",
  aurora: "aurora",
  ember: "ember",
  emerald: "emerald",
  juniper: "emerald",
  porcelain: "porcelain",
  neumorphism: "neumorphism",
  hyperrealism: "hyperrealism",
  brutalism: "brutalism",
  "interface-3d": "interface-3d",
  "bento-violet": "bento-violet",
};

function getPresetDefinition(theme: ThemePreset): ThemeDefinition {
  return (
    THEME_PRESETS.find((item) => item.id === theme) ??
    THEME_PRESETS.find((item) => item.id === "warm-editorial") ??
    THEME_PRESETS[0]!
  );
}

function normalizeThemeId(value: unknown): ThemePreset {
  if (typeof value !== "string") return DEFAULT_THEME.theme;
  return THEME_ALIAS_MAP[value] ?? DEFAULT_THEME.theme;
}

function sanitizeThemeColors(raw: unknown): ThemeColorOverridesMap {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const result: ThemeColorOverridesMap = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!Object.prototype.hasOwnProperty.call(THEME_ALIAS_MAP, key)) continue;
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const candidate = value as { primary?: unknown; secondary?: unknown };
    const primary =
      typeof candidate.primary === "string"
        ? normalizeHexColor(candidate.primary)
        : null;
    const secondary =
      typeof candidate.secondary === "string"
        ? normalizeHexColor(candidate.secondary)
        : null;
    if (!primary && !secondary) continue;
    const themeId = THEME_ALIAS_MAP[key]!;
    result[themeId] = {
      ...(primary ? { primary } : {}),
      ...(secondary ? { secondary } : {}),
    };
  }
  return result;
}

function resolveHydratedThemeState(
  raw: unknown,
  mode: "local" | "server",
): ThemeState {
  if (!raw || typeof raw !== "object") return DEFAULT_THEME;
  const ts = raw as {
    theme?: unknown;
    preset?: unknown;
    primaryColor?: unknown;
    hasCustomPrimary?: unknown;
    accent?: unknown;
    hasCustomAccent?: unknown;
    themeColors?: unknown;
  };
  const theme = normalizeThemeId(ts.theme ?? ts.preset);
  const preset = getPresetDefinition(theme);
  const themeColors = sanitizeThemeColors(ts.themeColors);
  const savedOverride = themeColors[theme];

  const parsedPrimary =
    typeof ts.primaryColor === "string"
      ? normalizeHexColor(ts.primaryColor)
      : null;
  const primaryColor =
    parsedPrimary ?? savedOverride?.primary ?? preset.primaryColor;
  const hasCustomPrimary =
    typeof ts.hasCustomPrimary === "boolean"
      ? ts.hasCustomPrimary &&
        (Boolean(savedOverride?.primary) ||
          primaryColor !== preset.primaryColor)
      : Boolean(savedOverride?.primary) ||
        primaryColor !== preset.primaryColor;

  const parsedAccent =
    typeof ts.accent === "string" ? normalizeHexColor(ts.accent) : null;
  const accent = parsedAccent ?? savedOverride?.secondary ?? preset.accent;
  const hasCustomAccent =
    typeof ts.hasCustomAccent === "boolean"
      ? mode === "server"
        ? ts.hasCustomAccent &&
          (Boolean(savedOverride?.secondary) || accent !== preset.accent)
        : ts.hasCustomAccent || accent !== preset.accent
      : Boolean(savedOverride?.secondary) || accent !== preset.accent;

  const nextThemeColors: ThemeColorOverridesMap = { ...themeColors };
  if (hasCustomPrimary || hasCustomAccent) {
    nextThemeColors[theme] = {
      ...(nextThemeColors[theme] ?? {}),
      ...(hasCustomPrimary ? { primary: primaryColor } : {}),
      ...(hasCustomAccent ? { secondary: accent } : {}),
    };
  }

  return {
    theme,
    primaryColor,
    hasCustomPrimary,
    accent,
    hasCustomAccent,
    themeColors: nextThemeColors,
  };
}

function readStoredTheme(): ThemeState {
  if (typeof window === "undefined") return DEFAULT_THEME;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      return resolveHydratedThemeState(JSON.parse(raw), "local");
    }

    const legacyPmTheme = window.localStorage.getItem("pm-ui-theme");
    const legacyQuickTheme = window.localStorage.getItem(LEGACY_QUICK_THEME_KEY);
    let resolvedTheme: ThemePreset = DEFAULT_THEME.theme;
    if (legacyPmTheme) {
      resolvedTheme = normalizeThemeId(legacyPmTheme);
    } else if (
      legacyQuickTheme === "navy" ||
      legacyQuickTheme === "dark" ||
      legacyQuickTheme === "light"
    ) {
      resolvedTheme = QUICK_THEME_TO_PRESET[legacyQuickTheme];
    }

    const legacyAccent = normalizeHexColor(
      window.localStorage.getItem("pm-ui-custom-accent") || "",
    );
    const preset = getPresetDefinition(resolvedTheme);
    const hasCustomAccent = Boolean(
      legacyAccent && legacyAccent !== preset.accent,
    );
    return {
      theme: resolvedTheme,
      primaryColor: preset.primaryColor,
      hasCustomPrimary: false,
      accent: legacyAccent ?? preset.accent,
      hasCustomAccent,
      themeColors: hasCustomAccent
        ? { [resolvedTheme]: { secondary: legacyAccent! } }
        : {},
    };
  } catch {
    return DEFAULT_THEME;
  }
}

const VALID_LANDING_TABS = new Set<DefaultLandingRoute>([
  "overview",
  "pos",
  "catalog",
  "operations",
  "loyalty",
  "abc-lp",
  "forecasting",
  "shift-diagnostics",
  "admin",
]);

function normalizeLandingRoute(value: unknown): DefaultLandingRoute {
  if (value === "/dashboard" || value === "/") {
    return "overview";
  }
  if (typeof value === "string" && VALID_LANDING_TABS.has(value as DefaultLandingRoute)) {
    return value as DefaultLandingRoute;
  }
  return DEFAULT_WORKSPACE_PREFERENCES.defaultLandingRoute;
}

function getAutoMatchedDisplayResolution(): DisplayResolutionId {
  return detectScreenResolution().matchedPresetId ?? DEFAULT_DISPLAY_RESOLUTION;
}

function sanitizePreferences(raw: unknown): WorkspacePreferences {
  const autoResolution = getAutoMatchedDisplayResolution();
  if (!raw || typeof raw !== "object") {
    return {
      ...DEFAULT_WORKSPACE_PREFERENCES,
      displayResolution: autoResolution,
    };
  }
  const candidate = raw as Partial<WorkspacePreferences>;
  const validFonts = new Set<FontPresetId>(FONT_PRESETS.map((f) => f.id));
  const validScales = new Set<FontScaleId>([
    "compact",
    "comfortable",
    "spacious",
  ]);
  const validGlass = new Set<GlassIntensityId>(["subtle", "liquid", "ultra"]);
  const validViews = new Set<TaskViewMode>(["list", "board"]);
  const validPriorities = new Set<TaskPriorityDefault>([
    "low",
    "normal",
    "high",
    "urgent",
  ]);
  const validWindows = new Set<DueWindowId>(["24h", "48h", "7d"]);
  const validMotion = new Set<MotionSpeedId>([
    "cinematic",
    "balanced",
    "reduced",
  ]);

  return {
    fontPreset:
      candidate.fontPreset && validFonts.has(candidate.fontPreset)
        ? candidate.fontPreset
        : DEFAULT_WORKSPACE_PREFERENCES.fontPreset,
    fontScale:
      candidate.fontScale && validScales.has(candidate.fontScale)
        ? candidate.fontScale
        : DEFAULT_WORKSPACE_PREFERENCES.fontScale,
    glassIntensity:
      candidate.glassIntensity && validGlass.has(candidate.glassIntensity)
        ? candidate.glassIntensity
        : DEFAULT_WORKSPACE_PREFERENCES.glassIntensity,
    highContrast:
      typeof candidate.highContrast === "boolean"
        ? candidate.highContrast
        : DEFAULT_WORKSPACE_PREFERENCES.highContrast,
    ambientOrbs:
      typeof candidate.ambientOrbs === "boolean"
        ? candidate.ambientOrbs
        : DEFAULT_WORKSPACE_PREFERENCES.ambientOrbs,
    displayResolution:
      candidate.displayResolution &&
      VALID_DISPLAY_RESOLUTION_IDS.has(candidate.displayResolution)
        ? candidate.displayResolution
        : autoResolution,
    customResolution: sanitizeCustomResolution(candidate.customResolution),
    defaultLandingRoute: normalizeLandingRoute(candidate.defaultLandingRoute),
    defaultTaskView:
      candidate.defaultTaskView && validViews.has(candidate.defaultTaskView)
        ? candidate.defaultTaskView
        : DEFAULT_WORKSPACE_PREFERENCES.defaultTaskView,
    defaultTaskPriority:
      candidate.defaultTaskPriority &&
      validPriorities.has(candidate.defaultTaskPriority)
        ? candidate.defaultTaskPriority
        : DEFAULT_WORKSPACE_PREFERENCES.defaultTaskPriority,
    autoExpandMarkdown:
      typeof candidate.autoExpandMarkdown === "boolean"
        ? candidate.autoExpandMarkdown
        : DEFAULT_WORKSPACE_PREFERENCES.autoExpandMarkdown,
    motionSpeed:
      candidate.motionSpeed && validMotion.has(candidate.motionSpeed)
        ? candidate.motionSpeed
        : DEFAULT_WORKSPACE_PREFERENCES.motionSpeed,
    dueWarningWindow:
      candidate.dueWarningWindow &&
      validWindows.has(candidate.dueWarningWindow)
        ? candidate.dueWarningWindow
        : DEFAULT_WORKSPACE_PREFERENCES.dueWarningWindow,
    blockedAlertsEnabled:
      typeof candidate.blockedAlertsEnabled === "boolean"
        ? candidate.blockedAlertsEnabled
        : DEFAULT_WORKSPACE_PREFERENCES.blockedAlertsEnabled,
    livePulseEnabled:
      typeof candidate.livePulseEnabled === "boolean"
        ? candidate.livePulseEnabled
        : DEFAULT_WORKSPACE_PREFERENCES.livePulseEnabled,
    autoStartTimer:
      typeof candidate.autoStartTimer === "boolean"
        ? candidate.autoStartTimer
        : DEFAULT_WORKSPACE_PREFERENCES.autoStartTimer,
    soundSettings: sanitizeSoundSettings(candidate.soundSettings),
  };
}

function readStoredPreferences(): WorkspacePreferences {
  const autoDefaults: WorkspacePreferences = {
    ...DEFAULT_WORKSPACE_PREFERENCES,
    displayResolution: getAutoMatchedDisplayResolution(),
  };
  if (typeof window === "undefined") return autoDefaults;
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    return raw ? sanitizePreferences(JSON.parse(raw)) : autoDefaults;
  } catch {
    return autoDefaults;
  }
}

export interface ThemeProviderProps {
  children: ReactNode;
  sessionUserId?: string | null;
}

export function ThemeProvider({ children, sessionUserId }: ThemeProviderProps) {
  const [state, setState] = useState<ThemeState>(readStoredTheme);
  const [preferences, setPreferences] = useState<WorkspacePreferences>(
    readStoredPreferences,
  );
  const [detectedDisplay, setDetectedDisplay] = useState<DetectedDisplay>(
    detectScreenResolution,
  );
  const [serverSynced, setServerSynced] = useState(false);
  const [eventSessionUserId, setEventSessionUserId] = useState<string | null>(null);
  const hydrationFinishedRef = useRef(false);
  const dirtyRef = useRef(false);
  const saveTimerRef = useRef<number | null>(null);
  const themeSwitchRafRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (
        themeSwitchRafRef.current !== null &&
        typeof window !== "undefined" &&
        typeof window.cancelAnimationFrame === "function"
      ) {
        window.cancelAnimationFrame(themeSwitchRafRef.current);
        themeSwitchRafRef.current = null;
      }
      if (typeof document !== "undefined") {
        document.documentElement.classList.remove("theme-switching");
      }
    };
  }, []);

  const effectiveSessionUserId =
    sessionUserId !== undefined
      ? sessionUserId?.trim() || null
      : eventSessionUserId;
  const effectiveSessionUserIdRef = useRef<string | null>(effectiveSessionUserId);
  effectiveSessionUserIdRef.current = effectiveSessionUserId;

  useEffect(() => {
    const onAuthChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ userId?: string | null }>).detail;
      if (detail && "userId" in detail) {
        setEventSessionUserId(
          typeof detail.userId === "string" && detail.userId.trim()
            ? detail.userId.trim()
            : null,
        );
      }
    };
    window.addEventListener("smos:auth-changed", onAuthChanged);
    window.addEventListener("pm:auth-changed", onAuthChanged);
    return () => {
      window.removeEventListener("smos:auth-changed", onAuthChanged);
      window.removeEventListener("pm:auth-changed", onAuthChanged);
    };
  }, []);

  useIsomorphicLayoutEffect(() => {
    const root = document.documentElement;
    const matchingTheme = getPresetDefinition(state.theme);
    const primaryTokens = state.hasCustomPrimary
      ? derivePrimaryTokens(
          state.primaryColor,
          state.theme,
          preferences.glassIntensity,
          preferences.highContrast,
        )
      : null;
    const effectiveIsLight = primaryTokens
      ? primaryTokens.isLight
      : Boolean(matchingTheme.isLight);
    const baseline = THEME_SURFACE_BASELINES[state.theme];
    const effectiveSurfaceHex = primaryTokens
      ? primaryTokens.effectiveSurfaceHex
      : baseline.surfaceHex;
    const effectiveCanvasHex = primaryTokens
      ? primaryTokens.cssVars["--pm-canvas"] ?? state.primaryColor
      : matchingTheme.primaryColor;
    const quickTheme = getQuickThemeForPreset(state.theme, effectiveIsLight);
    const matchingSwatch = COLOR_SWATCH_PRESETS.find(
      (swatch) => swatch.hex.toUpperCase() === state.accent.toUpperCase(),
    );
    const secondaryAccent =
      matchingSwatch?.endHex ??
      matchingTheme.secondaryAccent ??
      "#1E40AF";

    const prevPmTheme = root.dataset.pmTheme;
    const prevQuickTheme = root.dataset.theme;
    const isThemeSwitch =
      Boolean(prevPmTheme) &&
      (prevPmTheme !== state.theme || prevQuickTheme !== quickTheme);
    if (isThemeSwitch) {
      if (
        themeSwitchRafRef.current !== null &&
        typeof window !== "undefined" &&
        typeof window.cancelAnimationFrame === "function"
      ) {
        window.cancelAnimationFrame(themeSwitchRafRef.current);
        themeSwitchRafRef.current = null;
      }
      root.classList.add("theme-switching");
    }

    root.dataset.pmTheme = state.theme;
    root.dataset.theme = quickTheme;
    root.dataset.pmPolarity = effectiveIsLight ? "light" : "dark";
    root.dataset.pmCustomPrimary = state.hasCustomPrimary ? "true" : "false";
    root.dataset.pmCustomSecondary = state.hasCustomAccent ? "true" : "false";
    root.classList.toggle("dark", !effectiveIsLight);

    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (meta) {
      meta.content = state.hasCustomPrimary
        ? state.primaryColor
        : matchingTheme.primaryColor;
    }

    if (primaryTokens) {
      for (const [cssVar, val] of Object.entries(primaryTokens.cssVars)) {
        root.style.setProperty(cssVar, val);
      }
    } else {
      for (const cssVar of CUSTOM_PRIMARY_CSS_VARS) {
        if (root.style.getPropertyValue(cssVar)) {
          root.style.removeProperty(cssVar);
        }
      }
      if (root.style.getPropertyValue("color-scheme")) {
        root.style.removeProperty("color-scheme");
      }
    }

    const bridgedVars = deriveBridgedSurfaceAndAccentTokens({
      themeId: state.theme,
      accentHex: state.accent,
      effectiveSurfaceHex,
      effectiveCanvasHex,
      effectiveIsLight,
      glassIntensity: preferences.glassIntensity,
      highContrast: preferences.highContrast,
      primaryTokens,
    });
    for (const [cssVar, val] of Object.entries(bridgedVars)) {
      root.style.setProperty(cssVar, val);
    }

    root.style.setProperty("--pm-accent", state.accent);
    root.style.setProperty("--pm-accent-rgb", hexToRgb(state.accent));
    root.style.setProperty("--pm-accent-2", secondaryAccent);
    root.style.setProperty("--pm-accent-2-rgb", hexToRgb(secondaryAccent));

    if (state.hasCustomAccent || state.hasCustomPrimary) {
      root.style.setProperty("--pm-accent-ink", pickReadableInk(state.accent));
      root.style.setProperty(
        "--pm-accent-text",
        ensureReadableAccentOnSurface(
          state.accent,
          effectiveSurfaceHex,
          effectiveIsLight,
        ),
      );
      const secondaryVars = deriveSecondaryTokens(
        state.accent,
        effectiveSurfaceHex,
        effectiveIsLight,
        state.theme,
        secondaryAccent,
      );
      for (const [cssVar, val] of Object.entries(secondaryVars)) {
        root.style.setProperty(cssVar, val);
      }
    } else {
      root.style.setProperty("--pm-accent-ink", accentInk(state.accent));
      root.style.setProperty(
        "--pm-accent-text",
        bridgedVars["--pm-accent-text-safe"] ?? state.accent,
      );
      for (const cssVar of CUSTOM_SECONDARY_CSS_VARS) {
        if (root.style.getPropertyValue(cssVar)) {
          root.style.removeProperty(cssVar);
        }
      }
    }

    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      window.localStorage.setItem("pm-ui-theme", state.theme);
      window.localStorage.setItem(LEGACY_QUICK_THEME_KEY, quickTheme);
      if (state.hasCustomAccent) {
        window.localStorage.setItem("pm-ui-custom-accent", state.accent);
      } else {
        window.localStorage.removeItem("pm-ui-custom-accent");
      }
    } catch {
      // Ignore storage errors in private browsing or locked sandboxes
    }

    if (isThemeSwitch) {
      if (
        typeof window !== "undefined" &&
        typeof window.requestAnimationFrame === "function"
      ) {
        themeSwitchRafRef.current = window.requestAnimationFrame(() => {
          themeSwitchRafRef.current = window.requestAnimationFrame(() => {
            themeSwitchRafRef.current = null;
            root.classList.remove("theme-switching");
          });
        });
      } else {
        root.classList.remove("theme-switching");
      }
    }
  }, [state, preferences.glassIntensity, preferences.highContrast]);

  useIsomorphicLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.pmFont = preferences.fontPreset;
    void loadFontPreset(preferences.fontPreset);
    root.dataset.pmScale = preferences.fontScale;
    root.dataset.pmGlass = preferences.glassIntensity;
    root.dataset.pmContrast = preferences.highContrast ? "high" : "standard";
    root.dataset.pmOrbs = preferences.ambientOrbs ? "on" : "off";
    root.dataset.pmMotion = preferences.motionSpeed;
    const resolutionProfile = getResolutionProfile(
      preferences.displayResolution,
      preferences.customResolution,
    );
    root.dataset.pmResolution = resolutionProfile.id;
    root.style.setProperty("--pm-shell-max-width", resolutionProfile.shellMaxWidth);
    root.style.setProperty("--pm-page-pad", resolutionProfile.pagePad);
    root.style.setProperty("--pm-topbar-pad", resolutionProfile.topbarPad);
    root.style.setProperty("--pm-resolution-scale", String(resolutionProfile.scale));
    syncSoundSettings(preferences.soundSettings, preferences.motionSpeed);
    try {
      window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(preferences));
    } catch {
      // Ignore storage errors
    }
  }, [preferences]);

  useEffect(() => {
    let resizeTimer: number | null = null;
    const updateDetected = () => {
      setDetectedDisplay(detectScreenResolution());
    };
    const onResize = () => {
      if (resizeTimer) window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(updateDetected, 150);
    };
    updateDetected();
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      if (resizeTimer) window.clearTimeout(resizeTimer);
    };
  }, []);

  const lastSessionUserIdRef = useRef<string | null>(null);

  useEffect(() => {
    const previousUserId = lastSessionUserIdRef.current;
    lastSessionUserIdRef.current = effectiveSessionUserId;

    if (previousUserId !== null && previousUserId !== effectiveSessionUserId) {
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      dirtyRef.current = false;
      setState(DEFAULT_THEME);
      setPreferences({
        ...DEFAULT_WORKSPACE_PREFERENCES,
        displayResolution: getAutoMatchedDisplayResolution(),
      });
      try {
        window.localStorage.removeItem(STORAGE_KEY);
        window.localStorage.removeItem(SETTINGS_KEY);
        window.localStorage.removeItem(LEGACY_QUICK_THEME_KEY);
      } catch {
        // Ignore storage errors
      }
    }

    if (!effectiveSessionUserId) {
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      dirtyRef.current = false;
      hydrationFinishedRef.current = true;
      setServerSynced(false);
      return;
    }

    hydrationFinishedRef.current = false;
    dirtyRef.current = false;
    let cancelled = false;
    const controller = new AbortController();
    fetch(`/api/ui-layout/${SETTINGS_LAYOUT_KEY}`, {
      credentials: "include",
      signal: controller.signal,
    })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then((body: { layout?: { elements?: Array<{ style?: Record<string, unknown> }> } | null } | null) => {
        if (cancelled || dirtyRef.current) return;
        dirtyRef.current = false;
        const saved = body?.layout?.elements?.[0]?.style;
        if (saved && typeof saved === "object") {
          if (saved.themeState && typeof saved.themeState === "object") {
            setState(resolveHydratedThemeState(saved.themeState, "server"));
          }
          if (saved.preferences && typeof saved.preferences === "object") {
            setPreferences(sanitizePreferences(saved.preferences));
          }
        }
        setServerSynced(true);
      })
      .catch(() => {
        if (!cancelled) setServerSynced(false);
      })
      .finally(() => {
        if (!cancelled) {
          hydrationFinishedRef.current = true;
        }
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [effectiveSessionUserId]);

  useEffect(() => {
    if (!hydrationFinishedRef.current || !dirtyRef.current) return;
    if (!effectiveSessionUserIdRef.current) return;

    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
    }

    saveTimerRef.current = window.setTimeout(() => {
      dirtyRef.current = false;
      void fetch(`/api/ui-layout/${SETTINGS_LAYOUT_KEY}`, {
        method: "PUT",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          is_locked: false,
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
              style: {
                themeState: state,
                preferences,
              },
            },
          ],
        }),
      })
        .then((res) => {
          setServerSynced(res.ok);
        })
        .catch(() => {
          setServerSynced(false);
        });
    }, 350);

    return () => {
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
      }
    };
  }, [preferences, state]);

  const updatePreferences = useCallback(
    (patch: Partial<WorkspacePreferences>) => {
      dirtyRef.current = true;
      setPreferences((current) => sanitizePreferences({ ...current, ...patch }));
    },
    [],
  );

  const resetAllPreferences = useCallback(async () => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    dirtyRef.current = false;
    setState(DEFAULT_THEME);
    setPreferences({
      ...DEFAULT_WORKSPACE_PREFERENCES,
      displayResolution: getAutoMatchedDisplayResolution(),
    });
    try {
      window.localStorage.removeItem(STORAGE_KEY);
      window.localStorage.removeItem(SETTINGS_KEY);
      window.localStorage.removeItem(LEGACY_QUICK_THEME_KEY);
    } catch {
      // Ignore storage errors
    }
    if (effectiveSessionUserIdRef.current) {
      await fetch(`/api/ui-layout/${SETTINGS_LAYOUT_KEY}`, {
        method: "DELETE",
        credentials: "include",
      }).catch(() => {});
    }
  }, []);

  const resolutionRecommendation = useMemo(
    () =>
      buildResolutionRecommendation(
        preferences.displayResolution,
        preferences.customResolution,
        detectedDisplay,
      ),
    [detectedDisplay, preferences.customResolution, preferences.displayResolution],
  );

  const detectedDisplayRef = useRef(detectedDisplay);
  detectedDisplayRef.current = detectedDisplay;
  const resolutionRecommendationRef = useRef(resolutionRecommendation);
  resolutionRecommendationRef.current = resolutionRecommendation;

  const setDisplayResolution = useCallback(
    (displayResolution: DisplayResolutionId, custom?: CustomResolution | null) => {
      const currentDetected = detectedDisplayRef.current;
      updatePreferences({
        displayResolution,
        customResolution:
          displayResolution === "custom"
            ? custom ?? {
                width: currentDetected.width,
                height: currentDetected.height,
              }
            : null,
      });
    },
    [updatePreferences],
  );

  const applyRecommendedResolution = useCallback(() => {
    const rec = resolutionRecommendationRef.current;
    if (!rec) return;
    setDisplayResolution(rec.targetId, rec.targetCustom);
  }, [setDisplayResolution]);

  const resetDisplayResolution = useCallback(() => {
    updatePreferences({
      displayResolution: DEFAULT_DISPLAY_RESOLUTION,
      customResolution: null,
    });
  }, [updatePreferences]);

  const updateSoundSettings = useCallback((patch: Partial<SoundSettings>) => {
    dirtyRef.current = true;
    setPreferences((current) =>
      sanitizePreferences({
        ...current,
        soundSettings: { ...current.soundSettings, ...patch },
      }),
    );
  }, []);

  const updateSoundEvent = useCallback(
    (eventId: SoundEventId, patch: Partial<SoundEventSetting>) => {
      dirtyRef.current = true;
      setPreferences((current) =>
        sanitizePreferences({
          ...current,
          soundSettings: {
            ...current.soundSettings,
            events: {
              ...current.soundSettings.events,
              [eventId]: { ...current.soundSettings.events[eventId], ...patch },
            },
          },
        }),
      );
    },
    [],
  );

  const applySoundPack = useCallback((packId: SoundProfilePackId) => {
    const pack = SOUND_PACK_PRESETS.find((p) => p.id === packId);
    if (!pack) return;
    dirtyRef.current = true;
    setPreferences((current) =>
      sanitizePreferences({
        ...current,
        soundSettings: {
          ...current.soundSettings,
          pack: pack.id,
          enabled: pack.enabled,
          muted: pack.id === "silent",
          events: { ...pack.events },
        },
      }),
    );
  }, []);

  const resetSoundSettings = useCallback(() => {
    updatePreferences({ soundSettings: DEFAULT_SOUND_SETTINGS });
  }, [updatePreferences]);

  const toggleMuteSounds = useCallback(() => {
    dirtyRef.current = true;
    setPreferences((current) => {
      const nextMuted = !current.soundSettings.muted;
      const restoredVolume =
        !nextMuted && current.soundSettings.masterVolume <= 0
          ? DEFAULT_SOUND_SETTINGS.masterVolume
          : current.soundSettings.masterVolume;
      return sanitizePreferences({
        ...current,
        soundSettings: {
          ...current.soundSettings,
          enabled: nextMuted ? current.soundSettings.enabled : true,
          muted: nextMuted,
          masterVolume: restoredVolume,
        },
      });
    });
  }, []);

  const value = useMemo<ThemeContextValue>(() => {
    const selected = getPresetDefinition(state.theme);
    const effectiveIsLight = state.hasCustomPrimary
      ? isLightColor(state.primaryColor)
      : Boolean(selected.isLight);
    const quickTheme = getQuickThemeForPreset(state.theme, effectiveIsLight);

    const applyPresetSelection = (
      theme: ThemePreset,
      forcePolarityMatch = false,
    ) => {
      const preset = THEME_PRESETS.find((item) => item.id === theme);
      if (!preset) return;
      dirtyRef.current = true;
      setState((current) => {
        const saved = current.themeColors[theme];
        const savedPrimary = saved?.primary ? normalizeHexColor(saved.primary) : null;
        const primaryMatchesPolarity =
          savedPrimary !== null &&
          isLightColor(savedPrimary) === Boolean(preset.isLight);
        const allowSavedPrimary = forcePolarityMatch
          ? primaryMatchesPolarity
          : savedPrimary !== null;
        const primaryColor = allowSavedPrimary && savedPrimary
          ? savedPrimary
          : preset.primaryColor;
        const accent =
          (saved?.secondary && normalizeHexColor(saved.secondary)) ||
          preset.accent;
        return {
          theme,
          primaryColor,
          hasCustomPrimary: allowSavedPrimary && Boolean(savedPrimary),
          accent,
          hasCustomAccent: Boolean(saved?.secondary),
          themeColors: current.themeColors,
        };
      });
      if (!forcePolarityMatch && preset.recommendedFont) {
        setPreferences((current) =>
          sanitizePreferences({
            ...current,
            fontPreset: preset.recommendedFont,
          }),
        );
      }
    };

    const setTheme = (theme: ThemePreset) => {
      applyPresetSelection(theme, false);
    };

    const setQuickTheme = (nextQuick: QuickThemeId) => {
      const targetPreset = QUICK_THEME_TO_PRESET[nextQuick];
      applyPresetSelection(targetPreset, true);
    };

    const setCustomPrimary = (hexValue: string) => {
      const primaryColor = normalizeHexColor(hexValue);
      if (!primaryColor) return false;
      dirtyRef.current = true;
      setState((current) => ({
        ...current,
        primaryColor,
        hasCustomPrimary: true,
        themeColors: {
          ...current.themeColors,
          [current.theme]: {
            ...(current.themeColors[current.theme] ?? {}),
            primary: primaryColor,
          },
        },
      }));
      return true;
    };

    const setCustomAccent = (hexValue: string) => {
      const accent = normalizeHexColor(hexValue);
      if (!accent) return false;
      dirtyRef.current = true;
      setState((current) => ({
        ...current,
        accent,
        hasCustomAccent: true,
        themeColors: {
          ...current.themeColors,
          [current.theme]: {
            ...(current.themeColors[current.theme] ?? {}),
            secondary: accent,
          },
        },
      }));
      return true;
    };

    const resetPrimary = () => {
      dirtyRef.current = true;
      setState((current) => {
        const preset = getPresetDefinition(current.theme);
        const currentEntry = current.themeColors[current.theme];
        const nextThemeColors: ThemeColorOverridesMap = {
          ...current.themeColors,
        };
        if (currentEntry?.secondary) {
          nextThemeColors[current.theme] = {
            secondary: currentEntry.secondary,
          };
        } else {
          delete nextThemeColors[current.theme];
        }
        return {
          ...current,
          primaryColor: preset.primaryColor,
          hasCustomPrimary: false,
          themeColors: nextThemeColors,
        };
      });
    };

    const resetAccent = () => {
      dirtyRef.current = true;
      setState((current) => {
        const preset = getPresetDefinition(current.theme);
        const currentEntry = current.themeColors[current.theme];
        const nextThemeColors: ThemeColorOverridesMap = {
          ...current.themeColors,
        };
        if (currentEntry?.primary) {
          nextThemeColors[current.theme] = { primary: currentEntry.primary };
        } else {
          delete nextThemeColors[current.theme];
        }
        return {
          ...current,
          accent: preset.accent,
          hasCustomAccent: false,
          themeColors: nextThemeColors,
        };
      });
    };

    const resetThemeColors = () => {
      dirtyRef.current = true;
      setState((current) => {
        const preset = getPresetDefinition(current.theme);
        const nextThemeColors: ThemeColorOverridesMap = {
          ...current.themeColors,
        };
        delete nextThemeColors[current.theme];
        return {
          ...current,
          primaryColor: preset.primaryColor,
          hasCustomPrimary: false,
          accent: preset.accent,
          hasCustomAccent: false,
          themeColors: nextThemeColors,
        };
      });
    };

    const presetName =
      state.hasCustomPrimary && state.hasCustomAccent
        ? `${selected.name} · ${state.primaryColor} / ${state.accent}`
        : state.hasCustomPrimary
          ? `${selected.name} · ${state.primaryColor}`
          : state.hasCustomAccent
            ? `${selected.name} · ${state.accent}`
            : selected.name;

    return {
      theme: state.theme,
      quickTheme,
      primaryColor: state.primaryColor,
      secondaryColor: state.accent,
      accent: state.accent,
      hasCustomPrimary: state.hasCustomPrimary,
      hasCustomSecondary: state.hasCustomAccent,
      hasCustomAccent: state.hasCustomAccent,
      themeColors: state.themeColors,
      preset: state.theme,
      presetName,
      effectiveIsLight,
      isLightTheme: effectiveIsLight,
      fontPreset: preferences.fontPreset,
      fontScale: preferences.fontScale,
      glassIntensity: preferences.glassIntensity,
      highContrast: preferences.highContrast,
      ambientOrbs: preferences.ambientOrbs,
      displayResolution: preferences.displayResolution,
      customResolution: preferences.customResolution,
      soundSettings: preferences.soundSettings,
      preferences,
      setTheme,
      setQuickTheme,
      setPreset: setTheme,
      setCustomPrimary,
      setPrimaryColor: setCustomPrimary,
      setCustomSecondary: setCustomAccent,
      setCustomAccent,
      setAccent: setCustomAccent,
      resetPrimary,
      resetSecondary: resetAccent,
      resetAccent,
      resetThemeColors,
      resetTheme: () => {
        dirtyRef.current = true;
        setState(DEFAULT_THEME);
      },
      setFontPreset: (fontPreset) => updatePreferences({ fontPreset }),
      setFontScale: (fontScale) => updatePreferences({ fontScale }),
      setGlassIntensity: (glassIntensity) =>
        updatePreferences({ glassIntensity }),
      setHighContrast: (highContrast) => updatePreferences({ highContrast }),
      setAmbientOrbs: (ambientOrbs) => updatePreferences({ ambientOrbs }),
      setDisplayResolution,
      applyRecommendedResolution,
      resetDisplayResolution,
      updateSoundSettings,
      updateSoundEvent,
      applySoundPack,
      resetSoundSettings,
      toggleMuteSounds,
      updatePreferences,
      resetAllPreferences,
      serverSynced,
    };
  }, [
    applyRecommendedResolution,
    applySoundPack,
    preferences,
    resetAllPreferences,
    resetDisplayResolution,
    resetSoundSettings,
    serverSynced,
    setDisplayResolution,
    state,
    toggleMuteSounds,
    updatePreferences,
    updateSoundEvent,
    updateSoundSettings,
  ]);

  const displayValue = useMemo<DisplayResolutionContextValue>(
    () => ({ detectedDisplay, resolutionRecommendation }),
    [detectedDisplay, resolutionRecommendation],
  );

  return (
    <ThemeContext.Provider value={value}>
      <DisplayContext.Provider value={displayValue}>
        <CursorReactivityController motionSpeed={preferences.motionSpeed} />
        {children}
      </DisplayContext.Provider>
    </ThemeContext.Provider>
  );
}

export function useOptionalTheme(): ThemeContextValue | null {
  return useContext(ThemeContext);
}

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext);
  if (!context) throw new Error("useTheme must be used within ThemeProvider");
  return context;
}

export function useDisplayResolution(): DisplayResolutionContextValue {
  const context = useContext(DisplayContext);
  if (!context) {
    throw new Error("useDisplayResolution must be used within ThemeProvider");
  }
  return context;
}
