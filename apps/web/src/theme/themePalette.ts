export type ThemePreset =
  | "warm-editorial"
  | "generative-ui"
  | "voice-gesture"
  | "liquid-glass"
  | "bento-2"
  | "agentic-ux"
  | "micro-motion"
  | "tactile-maximalism"
  | "ambient-ai"
  | "hyper-local"
  | "cinematic-scroll"
  | "liquid-aurora"
  | "cyber-neon"
  | "solar-glass"
  | "crystal"
  | "violet"
  | "aurora"
  | "ember"
  | "emerald"
  | "porcelain"
  | "neumorphism"
  | "hyperrealism"
  | "brutalism"
  | "interface-3d"
  | "bento-violet";

export type GlassIntensityId = "subtle" | "liquid" | "ultra";
export type QuickThemeId = "navy" | "dark" | "light";

export interface ThemeColorOverride {
  primary?: string;
  secondary?: string;
}

export type ThemeColorOverridesMap = Partial<Record<ThemePreset, ThemeColorOverride>>;

export interface PrimarySwatchPreset {
  id: string;
  name: string;
  hex: string;
  description: string;
  isLight: boolean;
}

export interface DerivedPrimaryTokens {
  isLight: boolean;
  effectiveSurfaceHex: string;
  cssVars: Record<string, string>;
}

export const PRIMARY_SWATCH_PRESETS: PrimarySwatchPreset[] = [
  {
    id: "pitch-black",
    name: "Pitch Black",
    hex: "#000000",
    description: "True OLED black base",
    isLight: false,
  },
  {
    id: "slate-gray",
    name: "Slate Gray",
    hex: "#2E3440",
    description: "Medium-dark cool slate",
    isLight: false,
  },
  {
    id: "ocean-navy",
    name: "Ocean Navy",
    hex: "#0E2A5C",
    description: "Deep cobalt ocean blue",
    isLight: false,
  },
  {
    id: "royal-plum",
    name: "Royal Plum",
    hex: "#3B1469",
    description: "Rich royal violet-purple",
    isLight: false,
  },
  {
    id: "forest-emerald",
    name: "Forest Emerald",
    hex: "#0B3D2C",
    description: "Deep pine forest green",
    isLight: false,
  },
  {
    id: "burgundy-wine",
    name: "Burgundy Wine",
    hex: "#591229",
    description: "Rich burgundy crimson wine",
    isLight: false,
  },
  {
    id: "roasted-umber",
    name: "Roasted Umber",
    hex: "#452412",
    description: "Warm dark chocolate brown",
    isLight: false,
  },
  {
    id: "pure-white",
    name: "Pure White",
    hex: "#FFFFFF",
    description: "Pure daylight white",
    isLight: true,
  },
  {
    id: "warm-sand",
    name: "Warm Sand",
    hex: "#E8D4B4",
    description: "Warm golden parchment sand",
    isLight: true,
  },
  {
    id: "mint-sage",
    name: "Mint Sage",
    hex: "#C2E2D0",
    description: "Soft botanical mint green",
    isLight: true,
  },
  {
    id: "sky-blue",
    name: "Sky Blue",
    hex: "#BDD8F8",
    description: "Clear pastel sky blue",
    isLight: true,
  },
  {
    id: "rose-blush",
    name: "Rose Blush",
    hex: "#F2C6D4",
    description: "Soft dusty rose pink",
    isLight: true,
  },
];

export const CUSTOM_PRIMARY_CSS_VARS: readonly string[] = [
  "--pm-canvas",
  "--pm-canvas-deep",
  "--pm-canvas-bg",
  "--pm-rail",
  "--pm-rail-bg",
  "--pm-topbar-bg",
  "--pm-surface-bg",
  "--pm-surface-primary-bg",
  "--pm-surface-sub-bg",
  "--pm-text",
  "--pm-text-secondary",
  "--pm-text-muted",
  "--pm-border",
  "--pm-border-strong",
  "--pm-rail-border",
  "--pm-topbar-border",
  "--pm-surface-border",
  "--pm-subcard-border",
  "--pm-surface-shadow",
  "--pm-subcard-shadow",
  "--pm-surface-shadow-hover",
  "--pm-rail-shadow",
  "--pm-topbar-shadow",
  "--pm-glass-overlay",
  "--pm-nav-hover-bg",
  "--pm-btn-sec-bg",
  "--pm-btn-sec-color",
  "--pm-btn-sec-border",
  "--pm-btn-sec-hover-bg",
  "--pm-btn-sec-hover-color",
  "--pm-input-bg",
  "--pm-input-color",
  "--pm-input-border",
  "--pm-input-shadow",
  "--pm-input-focus-shadow",
  "--pm-chart-track-bg",
  "--pm-chart-track-border",
  "--pm-orb-1",
  "--pm-orb-2",
  "--pm-orb-3",
];

export const CUSTOM_SECONDARY_CSS_VARS: readonly string[] = [
  "--pm-btn-primary-bg",
  "--pm-btn-primary-color",
  "--pm-btn-primary-border",
  "--pm-btn-primary-shadow",
  "--pm-btn-primary-hover-bg",
  "--pm-btn-primary-hover-color",
  "--pm-nav-active-bg",
  "--pm-nav-active-color",
  "--pm-nav-active-border",
  "--pm-nav-active-shadow",
  "--pm-surface-primary-border",
  "--pm-surface-border-hover-color",
  "--pm-chart-bar-bg",
  "--pm-chart-bar-shadow",
  "--pm-badge-bg",
  "--pm-badge-color",
  "--pm-badge-border",
  "--pm-focus-color",
  "--pm-rim-bg",
];

export const TRANSLUCENT_GLASS_THEMES: ReadonlySet<ThemePreset> = new Set([
  "generative-ui",
  "voice-gesture",
  "liquid-glass",
  "agentic-ux",
  "ambient-ai",
  "cinematic-scroll",
  "liquid-aurora",
  "crystal",
  "violet",
  "aurora",
  "solar-glass",
]);

const ORB_FREE_THEMES: ReadonlySet<ThemePreset> = new Set([
  "warm-editorial",
  "brutalism",
  "neumorphism",
  "porcelain",
]);

const BORDERLESS_THEMES: ReadonlySet<ThemePreset> = new Set([
  "neumorphism",
  "ambient-ai",
  "tactile-maximalism",
  "voice-gesture",
]);

const SOLID_ACTIVE_NAV_THEMES: ReadonlySet<ThemePreset> = new Set([
  "bento-2",
  "bento-violet",
  "tactile-maximalism",
  "hyper-local",
  "interface-3d",
  "brutalism",
]);

/** Solid surface & sidebar color baselines aligned with pm-tokens-and-themes.css for CSS bridge compatibility. */
export const THEME_SURFACE_BASELINES: Record<
  ThemePreset,
  { surfaceHex: string; railHex: string; subSurfaceHex: string }
> = {
  "warm-editorial": { surfaceHex: "#FFFFFF", railHex: "#F5F2EC", subSurfaceHex: "#F2EFE9" },
  crystal: { surfaceHex: "#0D1017", railHex: "#090B10", subSurfaceHex: "#121722" },
  violet: { surfaceHex: "#160D26", railHex: "#0F091A", subSurfaceHex: "#1E1233" },
  porcelain: { surfaceHex: "#FFFFFF", railHex: "#F8FAFC", subSurfaceHex: "#F1F5F9" },
  "liquid-glass": { surfaceHex: "#0A162C", railHex: "#071022", subSurfaceHex: "#0F203E" },
  "generative-ui": { surfaceHex: "#0F111E", railHex: "#0C0E18", subSurfaceHex: "#16192C" },
  "voice-gesture": { surfaceHex: "#10141C", railHex: "#0A0D12", subSurfaceHex: "#161C27" },
  "ambient-ai": { surfaceHex: "#0B1B21", railHex: "#08151A", subSurfaceHex: "#0F252D" },
  "bento-violet": { surfaceHex: "#1C1C1F", railHex: "#141417", subSurfaceHex: "#242428" },
  "interface-3d": { surfaceHex: "#1E293B", railHex: "#0F172A", subSurfaceHex: "#273549" },
  neumorphism: { surfaceHex: "#E2E8F0", railHex: "#DCE3EC", subSurfaceHex: "#E8EDF4" },
  hyperrealism: { surfaceHex: "#1C1C1F", railHex: "#141417", subSurfaceHex: "#232327" },
  brutalism: { surfaceHex: "#FFFFFF", railHex: "#FFFFFF", subSurfaceHex: "#F8FAFC" },
  "cyber-neon": { surfaceHex: "#060C18", railHex: "#040812", subSurfaceHex: "#0B1528" },
  "solar-glass": { surfaceHex: "#FFFFFF", railHex: "#F6FAFF", subSurfaceHex: "#F3F8FE" },
  "tactile-maximalism": { surfaceHex: "#2D2240", railHex: "#1F172B", subSurfaceHex: "#36294C" },
  "cinematic-scroll": { surfaceHex: "#141416", railHex: "#0D0D0F", subSurfaceHex: "#1C1C20" },
  "agentic-ux": { surfaceHex: "#09100D", railHex: "#060B09", subSurfaceHex: "#0E1814" },
  "micro-motion": { surfaceHex: "#1A1A1A", railHex: "#121212", subSurfaceHex: "#232323" },
  "hyper-local": { surfaceHex: "#382821", railHex: "#2B1D18", subSurfaceHex: "#423028" },
  "liquid-aurora": { surfaceHex: "#120D26", railHex: "#0D091D", subSurfaceHex: "#191234" },
  "bento-2": { surfaceHex: "#16191F", railHex: "#0F1115", subSurfaceHex: "#1E222A" },
  aurora: { surfaceHex: "#071B1B", railHex: "#051415", subSurfaceHex: "#0B2525" },
  ember: { surfaceHex: "#1E130D", railHex: "#150D09", subSurfaceHex: "#271911" },
  emerald: { surfaceHex: "#063529", railHex: "#04231B", subSurfaceHex: "#094233" },
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, "");
  const expanded =
    clean.length === 3
      ? clean
          .split("")
          .map((ch) => ch + ch)
          .join("")
      : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(expanded)) {
    return [0, 0, 0];
  }
  const n = Number.parseInt(expanded, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function formatRgbHex(r: number, g: number, b: number): string {
  const toHex = (v: number) =>
    clamp(Math.round(v), 0, 255).toString(16).padStart(2, "0").toUpperCase();
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function normalizeHex(hex: string): string {
  const [r, g, b] = parseHexRgb(hex);
  return formatRgbHex(r, g, b);
}

export function relativeLuminance(hex: string): number {
  const [r, g, b] = parseHexRgb(hex).map((channel) => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

export function contrastRatio(hexA: string, hexB: string): number {
  const lumA = relativeLuminance(hexA);
  const lumB = relativeLuminance(hexB);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

export function isLightColor(hex: string): boolean {
  return relativeLuminance(hex) > 0.34;
}

export function mixHex(hexA: string, hexB: string, weightB: number): string {
  const w = clamp(Number.isFinite(weightB) ? weightB : 0, 0, 1);
  const [rA, gA, bA] = parseHexRgb(hexA);
  const [rB, gB, bB] = parseHexRgb(hexB);
  return formatRgbHex(
    rA * (1 - w) + rB * w,
    gA * (1 - w) + gB * w,
    bA * (1 - w) + bB * w,
  );
}

export function hexToRgba(hex: string, alpha: number): string {
  const [r, g, b] = parseHexRgb(hex);
  const a = Number(clamp(Number.isFinite(alpha) ? alpha : 1, 0, 1).toFixed(3));
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

export function pickReadableInk(
  bgHex: string,
  lightInk = "#FFFFFF",
  darkInk = "#020408",
): string {
  const lightContrast = contrastRatio(lightInk, bgHex);
  const darkContrast = contrastRatio(darkInk, bgHex);
  return lightContrast >= darkContrast ? lightInk : darkInk;
}

export function ensureReadableAccentOnSurface(
  accentHex: string,
  surfaceHex: string,
  isLight: boolean,
): string {
  const cleanAccent = normalizeHex(accentHex);
  if (contrastRatio(cleanAccent, surfaceHex) >= 4.5) {
    return cleanAccent;
  }

  const primaryTarget = isLight ? "#020408" : "#FFFFFF";
  const alternateTarget = isLight ? "#FFFFFF" : "#020408";
  const target =
    contrastRatio(primaryTarget, surfaceHex) >= 4.5
      ? primaryTarget
      : contrastRatio(alternateTarget, surfaceHex) >=
          contrastRatio(primaryTarget, surfaceHex)
        ? alternateTarget
        : primaryTarget;

  for (let step = 1; step <= 100; step += 1) {
    const candidate = mixHex(cleanAccent, target, step / 100);
    if (contrastRatio(candidate, surfaceHex) >= 4.55) {
      return candidate;
    }
  }
  return target;
}

/** Ensures solid accent fills retain >= 4.6:1 contrast against their ink for WCAG 2.2 AA buttons/badges. */
export function ensureReadableSolidAccent(
  accentHex: string,
  inkHex: string,
): string {
  const cleanAccent = normalizeHex(accentHex);
  if (contrastRatio(cleanAccent, inkHex) >= 4.6) {
    return cleanAccent;
  }
  const shiftTarget = inkHex.toUpperCase() === "#FFFFFF" ? "#020408" : "#FFFFFF";
  for (let step = 1; step <= 100; step += 1) {
    const candidate = mixHex(cleanAccent, shiftTarget, step / 100);
    if (contrastRatio(candidate, inkHex) >= 4.65) {
      return candidate;
    }
  }
  return cleanAccent;
}

function ensureReadableInk(
  candidateHex: string,
  surfaces: readonly string[],
  minContrast: number,
  preferLight: boolean,
): string {
  const cleanCandidate = normalizeHex(candidateHex);
  const minRatio = (ink: string) =>
    Math.min(...surfaces.map((surface) => contrastRatio(ink, surface)));

  if (minRatio(cleanCandidate) >= minContrast) {
    return cleanCandidate;
  }

  const target = preferLight ? "#FFFFFF" : "#000000";
  for (let step = 1; step <= 100; step += 1) {
    const mixed = mixHex(cleanCandidate, target, step / 100);
    if (minRatio(mixed) >= minContrast) {
      return mixed;
    }
  }
  return target;
}

function computeCanvasAndSurfaces(
  primaryHex: string,
  themeId: ThemePreset,
  isLight: boolean,
): {
  canvasHex: string;
  canvasDeepHex: string;
  effectiveSurfaceHex: string;
  primarySurfaceHex: string;
  subSurfaceHex: string;
  railHex: string;
  topbarHex: string;
} {
  const cleanPrimary = normalizeHex(primaryHex);
  const rawLum = relativeLuminance(cleanPrimary);

  if (!isLight) {
    let canvasHex = cleanPrimary;
    if (rawLum > 0.1) {
      for (let step = 1; step <= 100; step += 1) {
        const darkened = mixHex(cleanPrimary, "#07090F", step / 100);
        if (relativeLuminance(darkened) <= 0.092) {
          canvasHex = darkened;
          break;
        }
      }
    }
    const canvasDeepHex = mixHex(canvasHex, "#000000", 0.36);
    const canvasLum = relativeLuminance(canvasHex);

    if (themeId === "neumorphism") {
      const effectiveSurfaceHex =
        canvasLum < 0.012 ? mixHex(canvasHex, "#FFFFFF", 0.055) : canvasHex;
      return {
        canvasHex: effectiveSurfaceHex,
        canvasDeepHex: mixHex(effectiveSurfaceHex, "#000000", 0.14),
        effectiveSurfaceHex,
        primarySurfaceHex: mixHex(effectiveSurfaceHex, "#FFFFFF", 0.04),
        subSurfaceHex: effectiveSurfaceHex,
        railHex: effectiveSurfaceHex,
        topbarHex: effectiveSurfaceHex,
      };
    }

    const effectiveSurfaceHex =
      canvasLum < 0.03
        ? mixHex(canvasHex, "#FFFFFF", 0.075)
        : mixHex(canvasHex, "#0B0E14", 0.12);
    const primarySurfaceHex =
      canvasLum < 0.03
        ? mixHex(canvasHex, "#FFFFFF", 0.13)
        : mixHex(canvasHex, "#FFFFFF", 0.05);
    const subSurfaceHex =
      canvasLum < 0.03
        ? mixHex(canvasHex, "#FFFFFF", 0.095)
        : mixHex(canvasHex, "#0B0E14", 0.06);
    const railHex =
      canvasLum < 0.03
        ? mixHex(canvasHex, "#FFFFFF", 0.055)
        : mixHex(canvasHex, "#0B0E14", 0.18);
    const topbarHex =
      canvasLum < 0.03
        ? mixHex(canvasHex, "#FFFFFF", 0.06)
        : mixHex(canvasHex, "#0B0E14", 0.16);

    return {
      canvasHex,
      canvasDeepHex,
      effectiveSurfaceHex,
      primarySurfaceHex,
      subSurfaceHex,
      railHex,
      topbarHex,
    };
  }

  let canvasHex = cleanPrimary;
  if (rawLum < 0.44) {
    for (let step = 1; step <= 100; step += 1) {
      const lightened = mixHex(cleanPrimary, "#F8FAFC", step / 100);
      if (relativeLuminance(lightened) >= 0.44) {
        canvasHex = lightened;
        break;
      }
    }
  }
  const canvasDeepHex =
    cleanPrimary === "#FFFFFF"
      ? "#F1F5F9"
      : mixHex(canvasHex, "#CBD5E1", 0.22);

  if (themeId === "neumorphism") {
    return {
      canvasHex,
      canvasDeepHex: mixHex(canvasHex, "#94A3B8", 0.12),
      effectiveSurfaceHex: canvasHex,
      primarySurfaceHex: mixHex(canvasHex, "#FFFFFF", 0.25),
      subSurfaceHex: canvasHex,
      railHex: canvasHex,
      topbarHex: canvasHex,
    };
  }

  if (themeId === "brutalism") {
    const effectiveSurfaceHex =
      rawLum >= 0.94 ? "#FFFFFF" : mixHex(canvasHex, "#FFFFFF", 0.22);
    return {
      canvasHex,
      canvasDeepHex: canvasHex,
      effectiveSurfaceHex,
      primarySurfaceHex: mixHex(effectiveSurfaceHex, "#FFFFFF", 0.35),
      subSurfaceHex: effectiveSurfaceHex,
      railHex: effectiveSurfaceHex,
      topbarHex: effectiveSurfaceHex,
    };
  }

  const surfaceLift = rawLum >= 0.9 ? 0.65 : rawLum >= 0.72 ? 0.52 : 0.38;
  const effectiveSurfaceHex =
    cleanPrimary === "#FFFFFF" ? "#FFFFFF" : mixHex(canvasHex, "#FFFFFF", surfaceLift);
  const primarySurfaceHex = mixHex(effectiveSurfaceHex, "#FFFFFF", 0.45);
  const subSurfaceHex = mixHex(effectiveSurfaceHex, "#FFFFFF", 0.3);
  const railHex =
    cleanPrimary === "#FFFFFF"
      ? "#F8FAFC"
      : mixHex(effectiveSurfaceHex, canvasHex, 0.24);
  const topbarHex = railHex;

  return {
    canvasHex,
    canvasDeepHex,
    effectiveSurfaceHex,
    primarySurfaceHex,
    subSurfaceHex,
    railHex,
    topbarHex,
  };
}

function resolveGlassAlphas(
  glassIntensity: GlassIntensityId,
  highContrast: boolean,
): {
  surface: number;
  primary: number;
  sub: number;
  rail: number;
  topbar: number;
} {
  if (highContrast) {
    return {
      surface: 0.94,
      primary: 0.97,
      sub: 0.95,
      rail: 0.95,
      topbar: 0.95,
    };
  }
  if (glassIntensity === "subtle") {
    return {
      surface: 0.88,
      primary: 0.93,
      sub: 0.9,
      rail: 0.9,
      topbar: 0.9,
    };
  }
  if (glassIntensity === "ultra") {
    return {
      surface: 0.74,
      primary: 0.82,
      sub: 0.78,
      rail: 0.78,
      topbar: 0.76,
    };
  }
  return {
    surface: 0.8,
    primary: 0.88,
    sub: 0.84,
    rail: 0.86,
    topbar: 0.84,
  };
}

export function derivePrimaryTokens(
  primaryHex: string,
  themeId: ThemePreset,
  glassIntensity: GlassIntensityId = "liquid",
  highContrast = false,
): DerivedPrimaryTokens {
  const cleanPrimary = normalizeHex(primaryHex);
  const isLight = isLightColor(cleanPrimary);
  const isTranslucent = TRANSLUCENT_GLASS_THEMES.has(themeId);
  const {
    canvasHex,
    canvasDeepHex,
    effectiveSurfaceHex,
    primarySurfaceHex,
    subSurfaceHex,
    railHex,
    topbarHex,
  } = computeCanvasAndSurfaces(cleanPrimary, themeId, isLight);

  const surfaceCheckList = [
    effectiveSurfaceHex,
    primarySurfaceHex,
    canvasHex,
    subSurfaceHex,
    railHex,
  ];

  const textPrimary = ensureReadableInk(
    isLight
      ? themeId === "brutalism" || highContrast
        ? "#000000"
        : "#0F172A"
      : themeId === "brutalism" || highContrast
        ? "#FFFFFF"
        : "#F8FAFC",
    surfaceCheckList,
    highContrast ? 7.0 : 4.5,
    !isLight,
  );
  const textSecondary = ensureReadableInk(
    isLight
      ? themeId === "brutalism" || highContrast
        ? "#0F172A"
        : "#1E293B"
      : themeId === "brutalism" || highContrast
        ? "#F8FAFC"
        : "#E2E8F0",
    surfaceCheckList,
    highContrast ? 7.0 : 4.5,
    !isLight,
  );
  const textMuted = ensureReadableInk(
    isLight
      ? highContrast
        ? "#1E293B"
        : "#475569"
      : highContrast
        ? "#E2E8F0"
        : "#CBD5E1",
    surfaceCheckList,
    4.6,
    !isLight,
  );

  const inkNeutral = isLight ? "#0F172A" : "#FFFFFF";
  const brutalInk = isLight ? "#000000" : "#FFFFFF";
  const borderColor =
    themeId === "brutalism"
      ? brutalInk
      : highContrast
        ? hexToRgba(inkNeutral, isLight ? 0.72 : 0.48)
        : hexToRgba(inkNeutral, isLight ? 0.14 : 0.16);
  const borderStrongColor =
    themeId === "brutalism"
      ? brutalInk
      : highContrast
        ? hexToRgba(inkNeutral, isLight ? 0.9 : 0.68)
        : hexToRgba(inkNeutral, isLight ? 0.28 : 0.28);

  const alphas = resolveGlassAlphas(glassIntensity, highContrast);

  const surfaceBg = isTranslucent
    ? hexToRgba(effectiveSurfaceHex, alphas.surface)
    : effectiveSurfaceHex;
  const surfacePrimaryBg = isTranslucent
    ? hexToRgba(primarySurfaceHex, alphas.primary)
    : primarySurfaceHex;
  const surfaceSubBg = isTranslucent
    ? hexToRgba(subSurfaceHex, alphas.sub)
    : subSurfaceHex;
  const railBg = isTranslucent ? hexToRgba(railHex, alphas.rail) : railHex;
  const topbarBg = isTranslucent
    ? hexToRgba(topbarHex, alphas.topbar)
    : topbarHex;

  const nmLight = mixHex(effectiveSurfaceHex, "#FFFFFF", isLight ? 0.9 : 0.14);
  const nmDark = mixHex(effectiveSurfaceHex, "#000000", isLight ? 0.16 : 0.62);

  let railBorder = `1px solid ${borderColor}`;
  let topbarBorder = `1px solid ${borderColor}`;
  let surfaceBorder = highContrast
    ? `1.5px solid ${borderStrongColor}`
    : `1px solid ${borderColor}`;
  let subcardBorder = `1px solid ${borderColor}`;
  let surfaceShadow = isLight
    ? "0 12px 28px rgba(15, 23, 42, 0.08), inset 0 1px 0 rgba(255, 255, 255, 0.85)"
    : "0 16px 36px rgba(0, 0, 0, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.12)";
  let subcardShadow = isLight
    ? "0 4px 12px rgba(15, 23, 42, 0.05)"
    : "0 6px 18px rgba(0, 0, 0, 0.24)";
  let surfaceShadowHover = isLight
    ? "0 18px 40px rgba(15, 23, 42, 0.14)"
    : "0 22px 48px rgba(0, 0, 0, 0.48)";
  let railShadow = "none";
  let topbarShadow = "none";

  if (themeId === "brutalism") {
    railBorder = `3px solid ${brutalInk}`;
    topbarBorder = `3px solid ${brutalInk}`;
    surfaceBorder = `3px solid ${brutalInk}`;
    subcardBorder = `2.5px solid ${brutalInk}`;
    surfaceShadow = `6px 6px 0 ${brutalInk}`;
    subcardShadow = `4px 4px 0 ${brutalInk}`;
    surfaceShadowHover = `9px 9px 0 ${brutalInk}`;
  } else if (themeId === "neumorphism") {
    railBorder = highContrast ? `2px solid ${textPrimary}` : "0";
    topbarBorder = highContrast ? `2px solid ${textPrimary}` : "0";
    surfaceBorder = highContrast ? `2px solid ${textPrimary}` : "0";
    subcardBorder = highContrast ? `1.5px solid ${textPrimary}` : "0";
    surfaceShadow = `9px 9px 18px ${nmDark}, -9px -9px 18px ${nmLight}`;
    subcardShadow = `5px 5px 10px ${nmDark}, -5px -5px 10px ${nmLight}`;
    surfaceShadowHover = `12px 12px 24px ${nmDark}, -12px -12px 24px ${nmLight}`;
    railShadow = `8px 0 18px ${nmDark}`;
    topbarShadow = `0 8px 18px ${nmDark}`;
  } else if (!highContrast && BORDERLESS_THEMES.has(themeId)) {
    railBorder = "0";
    topbarBorder = "0";
    surfaceBorder = "0";
    subcardBorder = "0";
    if (themeId === "tactile-maximalism") {
      surfaceShadow = `inset -5px -5px 12px ${nmDark}, inset 5px 5px 12px ${hexToRgba("#FFFFFF", isLight ? 0.65 : 0.14)}, 0 12px 24px rgba(0, 0, 0, 0.36)`;
    }
  } else if (themeId === "micro-motion" && !highContrast) {
    surfaceShadow = "none";
    subcardShadow = "none";
  } else if (themeId === "hyper-local") {
    surfaceShadow = `4px 4px 0 ${isLight ? "rgba(15, 23, 42, 0.28)" : "rgba(0, 0, 0, 0.85)"}`;
    surfaceShadowHover = `7px 7px 0 ${isLight ? "rgba(15, 23, 42, 0.38)" : "rgba(0, 0, 0, 0.95)"}`;
  } else if (themeId === "bento-2") {
    surfaceShadow = isLight
      ? "2px 2px 0 rgba(15, 23, 42, 0.12)"
      : "2px 2px 0 rgba(0, 0, 0, 0.55)";
  } else if (themeId === "interface-3d") {
    const ledge = mixHex(effectiveSurfaceHex, isLight ? "#64748B" : "#000000", 0.45);
    surfaceShadow = `0 10px 0 ${ledge}, 0 16px 24px rgba(0, 0, 0, 0.42), inset 0 1px 0 ${hexToRgba("#FFFFFF", isLight ? 0.7 : 0.22)}`;
    subcardShadow = `0 5px 0 ${ledge}, 0 8px 14px rgba(0, 0, 0, 0.28)`;
  }

  const btnSecHex =
    themeId === "neumorphism" || themeId === "brutalism"
      ? effectiveSurfaceHex
      : isLight
        ? mixHex(effectiveSurfaceHex, "#FFFFFF", 0.55)
        : mixHex(effectiveSurfaceHex, "#FFFFFF", 0.08);
  const btnSecHoverHex =
    themeId === "brutalism"
      ? brutalInk
      : isLight
        ? mixHex(btnSecHex, "#0F172A", 0.06)
        : mixHex(btnSecHex, "#FFFFFF", 0.1);
  const btnSecColor = ensureReadableInk(textPrimary, [btnSecHex], 4.5, !isLight);
  const btnSecHoverColor =
    themeId === "brutalism"
      ? isLight
        ? "#FFFFFF"
        : "#000000"
      : ensureReadableInk(textPrimary, [btnSecHoverHex], 4.5, !isLight);
  const btnSecBorder =
    themeId === "brutalism"
      ? `2.5px solid ${brutalInk}`
      : themeId === "neumorphism" && !highContrast
        ? "0"
        : `1px solid ${borderColor}`;

  const inputBaseHex =
    themeId === "neumorphism" || themeId === "brutalism"
      ? effectiveSurfaceHex
      : isLight
        ? mixHex(effectiveSurfaceHex, "#FFFFFF", 0.72)
        : mixHex(canvasHex, "#000000", 0.24);
  const inputColor = ensureReadableInk(
    textPrimary,
    [inputBaseHex],
    highContrast ? 7.0 : 4.5,
    !isLight,
  );
  const inputBg =
    isTranslucent && !highContrast
      ? hexToRgba(inputBaseHex, isLight ? 0.84 : 0.78)
      : inputBaseHex;
  const inputBorder =
    themeId === "brutalism"
      ? `3px solid ${brutalInk}`
      : themeId === "neumorphism" && !highContrast
        ? "0"
        : highContrast
          ? `1.5px solid ${borderStrongColor}`
          : `1px solid ${borderStrongColor}`;
  const inputShadow =
    themeId === "neumorphism"
      ? `inset 5px 5px 10px ${nmDark}, inset -5px -5px 10px ${nmLight}`
      : themeId === "brutalism"
        ? "none"
        : isLight
          ? "inset 0 2px 4px rgba(15, 23, 42, 0.06)"
          : "inset 0 2px 6px rgba(0, 0, 0, 0.38)";
  const inputFocusShadow =
    themeId === "neumorphism"
      ? `inset 6px 6px 12px ${nmDark}, inset -6px -6px 12px ${nmLight}, 0 0 0 2px ${hexToRgba(textPrimary, 0.35)}`
      : `0 0 0 3px ${hexToRgba(isLight ? "#0F172A" : "#FFFFFF", 0.18)}`;

  const navHoverBg =
    themeId === "brutalism"
      ? isLight
        ? "#F3F4F6"
        : mixHex(railHex, "#FFFFFF", 0.14)
      : hexToRgba(inkNeutral, isLight ? 0.07 : 0.09);

  const chartTrackBg =
    themeId === "neumorphism"
      ? effectiveSurfaceHex
      : isLight
        ? hexToRgba("#0F172A", 0.08)
        : hexToRgba("#FFFFFF", 0.08);
  const chartTrackBorder =
    themeId === "brutalism"
      ? `2.5px solid ${brutalInk}`
      : themeId === "neumorphism" && !highContrast
        ? "0"
        : `1px solid ${borderColor}`;

  const suppressOrbs = ORB_FREE_THEMES.has(themeId);
  const orbTint = isLight
    ? mixHex(cleanPrimary, "#93C5FD", 0.35)
    : mixHex(cleanPrimary, "#FFFFFF", 0.25);
  const orb1 = suppressOrbs ? "transparent" : hexToRgba(orbTint, isLight ? 0.38 : 0.32);
  const orb2 = suppressOrbs
    ? "transparent"
    : hexToRgba(mixHex(orbTint, isLight ? "#FDA4AF" : "#818CF8", 0.38), isLight ? 0.3 : 0.24);
  const orb3 = suppressOrbs
    ? "transparent"
    : hexToRgba(mixHex(orbTint, isLight ? "#C4B5FD" : "#38BDF8", 0.42), isLight ? 0.28 : 0.2);

  const canvasBg =
    themeId === "brutalism" || themeId === "neumorphism" || themeId === "bento-violet"
      ? `linear-gradient(180deg, ${canvasHex} 0%, ${canvasHex} 100%)`
      : `radial-gradient(circle at 18% 16%, ${hexToRgba(orbTint, isLight ? 0.18 : 0.14)}, transparent 46%), linear-gradient(155deg, ${canvasHex} 0%, ${canvasDeepHex} 100%)`;

  const glassOverlay = isTranslucent
    ? isLight
      ? "linear-gradient(135deg, rgba(255, 255, 255, 0.28) 0%, rgba(255, 255, 255, 0.08) 55%, rgba(255, 255, 255, 0.14) 100%)"
      : "linear-gradient(135deg, rgba(255, 255, 255, 0.10) 0%, transparent 55%, rgba(0, 0, 0, 0.14) 100%)"
    : "linear-gradient(0deg, transparent, transparent)";

  const cssVars: Record<string, string> = {
    "color-scheme": isLight ? "light" : "dark",
    "--pm-canvas": canvasHex,
    "--pm-canvas-deep": canvasDeepHex,
    "--pm-canvas-bg": canvasBg,
    "--pm-rail": railBg,
    "--pm-rail-bg": railBg,
    "--pm-topbar-bg": topbarBg,
    "--pm-surface-bg": surfaceBg,
    "--pm-surface-primary-bg": surfacePrimaryBg,
    "--pm-surface-sub-bg": surfaceSubBg,
    "--pm-surface-color": surfaceBg,
    "--pm-surface-primary-color": surfacePrimaryBg,
    "--pm-surface-sub-color": surfaceSubBg,
    "--pm-rail-color": railBg,
    "--pm-text": textPrimary,
    "--pm-text-secondary": textSecondary,
    "--pm-text-muted": textMuted,
    "--pm-border": borderColor,
    "--pm-border-strong": borderStrongColor,
    "--pm-rail-border": railBorder,
    "--pm-topbar-border": topbarBorder,
    "--pm-surface-border": surfaceBorder,
    "--pm-subcard-border": subcardBorder,
    "--pm-surface-shadow": surfaceShadow,
    "--pm-subcard-shadow": subcardShadow,
    "--pm-surface-shadow-hover": surfaceShadowHover,
    "--pm-rail-shadow": railShadow,
    "--pm-topbar-shadow": topbarShadow,
    "--pm-glass-overlay": glassOverlay,
    "--pm-nav-hover-bg": navHoverBg,
    "--pm-btn-sec-bg": isTranslucent ? hexToRgba(btnSecHex, 0.78) : btnSecHex,
    "--pm-btn-sec-color": btnSecColor,
    "--pm-btn-sec-border": btnSecBorder,
    "--pm-btn-sec-hover-bg": btnSecHoverHex,
    "--pm-btn-sec-hover-color": btnSecHoverColor,
    "--pm-input-bg": inputBg,
    "--pm-input-color": inputColor,
    "--pm-input-border": inputBorder,
    "--pm-input-shadow": inputShadow,
    "--pm-input-focus-shadow": inputFocusShadow,
    "--pm-chart-track-bg": chartTrackBg,
    "--pm-chart-track-border": chartTrackBorder,
    "--pm-orb-1": orb1,
    "--pm-orb-2": orb2,
    "--pm-orb-3": orb3,
  };

  return {
    isLight,
    effectiveSurfaceHex,
    cssVars,
  };
}

export function deriveSecondaryTokens(
  secondaryHex: string,
  effectiveSurfaceHex: string,
  effectiveIsLight: boolean,
  themeId: ThemePreset,
  matchingEndHex?: string,
): Record<string, string> {
  const accent = normalizeHex(secondaryHex);
  const surfaceHex = normalizeHex(effectiveSurfaceHex);
  const readableAccent = ensureReadableAccentOnSurface(
    accent,
    surfaceHex,
    effectiveIsLight,
  );
  const btnInk = pickReadableInk(accent);

  let btnEnd = mixHex(
    accent,
    btnInk === "#FFFFFF" ? "#020408" : "#FFFFFF",
    0.14,
  );
  if (matchingEndHex) {
    const candidateEnd = normalizeHex(matchingEndHex);
    if (contrastRatio(btnInk, candidateEnd) >= 4.5) {
      btnEnd = candidateEnd;
    }
  }
  if (contrastRatio(btnInk, btnEnd) < 4.5) {
    btnEnd = accent;
  }

  const brutalInk = effectiveIsLight ? "#000000" : "#FFFFFF";
  const btnPrimaryBg =
    themeId === "brutalism"
      ? accent
      : `linear-gradient(135deg, ${accent} 0%, ${btnEnd} 100%)`;

  const hoverCandidate = mixHex(
    accent,
    btnInk === "#FFFFFF" ? "#020408" : "#FFFFFF",
    0.1,
  );
  const btnHoverBg =
    themeId === "brutalism"
      ? brutalInk
      : contrastRatio(btnInk, hoverCandidate) >= 4.5
        ? hoverCandidate
        : accent;
  const btnHoverColor =
    themeId === "brutalism"
      ? effectiveIsLight
        ? "#FFFFFF"
        : "#000000"
      : btnInk;

  const nmLight = mixHex(surfaceHex, "#FFFFFF", effectiveIsLight ? 0.9 : 0.14);
  const nmDark = mixHex(surfaceHex, "#000000", effectiveIsLight ? 0.16 : 0.62);

  let btnPrimaryBorder = `1px solid ${hexToRgba(btnInk === "#FFFFFF" ? "#FFFFFF" : accent, 0.45)}`;
  let btnPrimaryShadow = `0 8px 20px ${hexToRgba(accent, 0.28)}`;
  if (themeId === "brutalism") {
    btnPrimaryBorder = `3px solid ${brutalInk}`;
    btnPrimaryShadow = `4px 4px 0 ${brutalInk}`;
  } else if (themeId === "neumorphism") {
    btnPrimaryBorder = "0";
    btnPrimaryShadow = `6px 6px 12px ${nmDark}, -4px -4px 10px ${nmLight}`;
  } else if (BORDERLESS_THEMES.has(themeId)) {
    btnPrimaryBorder = "0";
  } else if (themeId === "micro-motion") {
    btnPrimaryShadow = "none";
  } else if (themeId === "interface-3d") {
    const ledge = mixHex(accent, "#020408", 0.38);
    btnPrimaryShadow = `0 5px 0 ${ledge}, 0 8px 16px rgba(0, 0, 0, 0.42)`;
  }

  const usesSolidNav = SOLID_ACTIVE_NAV_THEMES.has(themeId);
  let navActiveBg: string;
  let navActiveColor: string;
  let navActiveBorder: string;
  let navActiveShadow: string;

  if (usesSolidNav) {
    navActiveBg = accent;
    navActiveColor = btnInk;
    navActiveBorder =
      themeId === "brutalism"
        ? `3px solid ${brutalInk}`
        : themeId === "tactile-maximalism"
          ? "0"
          : `1px solid ${readableAccent}`;
    navActiveShadow =
      themeId === "brutalism"
        ? `4px 4px 0 ${brutalInk}`
        : themeId === "bento-violet"
          ? "none"
          : `0 6px 16px ${hexToRgba(accent, 0.28)}`;
  } else if (themeId === "neumorphism") {
    navActiveBg = surfaceHex;
    navActiveColor = readableAccent;
    navActiveBorder = "0";
    navActiveShadow = `inset 4px 4px 8px ${nmDark}, inset -4px -4px 8px ${nmLight}`;
  } else {
    const navTintBlend = mixHex(surfaceHex, accent, 0.22);
    navActiveBg = `linear-gradient(90deg, ${hexToRgba(accent, 0.24)}, ${hexToRgba(accent, 0.08)})`;
    navActiveColor = ensureReadableInk(
      ensureReadableAccentOnSurface(accent, navTintBlend, effectiveIsLight),
      [surfaceHex, navTintBlend],
      4.5,
      !effectiveIsLight,
    );
    navActiveBorder = BORDERLESS_THEMES.has(themeId)
      ? "0"
      : `1px solid ${hexToRgba(readableAccent, 0.42)}`;
    navActiveShadow =
      themeId === "micro-motion"
        ? `inset 2px 0 0 ${readableAccent}`
        : `inset 2px 0 0 ${readableAccent}, 0 0 12px ${hexToRgba(accent, 0.18)}`;
  }

  const badgeAlpha = effectiveIsLight ? 0.12 : 0.18;
  const badgeBlendSurface = mixHex(surfaceHex, accent, badgeAlpha);
  const badgeBg = themeId === "brutalism" ? accent : hexToRgba(accent, badgeAlpha);
  const badgeColor =
    themeId === "brutalism"
      ? btnInk
      : ensureReadableInk(
          ensureReadableAccentOnSurface(
            accent,
            badgeBlendSurface,
            effectiveIsLight,
          ),
          [surfaceHex, badgeBlendSurface],
          4.5,
          !effectiveIsLight,
        );
  const badgeBorder =
    themeId === "brutalism"
      ? `2px solid ${brutalInk}`
      : BORDERLESS_THEMES.has(themeId)
        ? "0"
        : `1px solid ${hexToRgba(readableAccent, 0.38)}`;

  const chartBarBg =
    themeId === "brutalism"
      ? accent
      : `linear-gradient(180deg, ${accent}, ${btnEnd})`;
  const chartBarShadow =
    themeId === "brutalism" || themeId === "bento-2" || themeId === "micro-motion"
      ? "none"
      : `0 0 14px ${hexToRgba(accent, 0.3)}`;

  const surfacePrimaryBorder =
    themeId === "brutalism"
      ? `3px solid ${brutalInk}`
      : BORDERLESS_THEMES.has(themeId)
        ? "0"
        : `1.5px solid ${readableAccent}`;

  const surfaceBorderHoverColor =
    themeId === "brutalism" ? brutalInk : readableAccent;

  const focusColor = readableAccent;
  const rimBg = `linear-gradient(135deg, ${hexToRgba("#FFFFFF", effectiveIsLight ? 0.72 : 0.36)} 0%, ${hexToRgba(accent, 0.46)} 48%, ${hexToRgba(btnEnd, 0.38)} 100%)`;

  return {
    "--pm-btn-primary-bg": btnPrimaryBg,
    "--pm-btn-primary-color": btnInk,
    "--pm-btn-primary-border": btnPrimaryBorder,
    "--pm-btn-primary-shadow": btnPrimaryShadow,
    "--pm-btn-primary-hover-bg": btnHoverBg,
    "--pm-btn-primary-hover-color": btnHoverColor,
    "--pm-nav-active-bg": navActiveBg,
    "--pm-nav-active-color": navActiveColor,
    "--pm-nav-active-border": navActiveBorder,
    "--pm-nav-active-shadow": navActiveShadow,
    "--pm-surface-primary-border": surfacePrimaryBorder,
    "--pm-surface-border-hover-color": surfaceBorderHoverColor,
    "--pm-chart-bar-bg": chartBarBg,
    "--pm-chart-bar-shadow": chartBarShadow,
    "--pm-badge-bg": badgeBg,
    "--pm-badge-color": badgeColor,
    "--pm-badge-border": badgeBorder,
    "--pm-focus-color": focusColor,
    "--pm-rim-bg": rimBg,
  };
}

/**
 * Computes solid, texture-free surface colors & WCAG 2.2 AA contrast-checked accent
 * bridge tokens consumed by SupermarketOS via token-bridge.css.
 */
export function deriveBridgedSurfaceAndAccentTokens(params: {
  themeId: ThemePreset;
  accentHex: string;
  effectiveSurfaceHex: string;
  effectiveCanvasHex: string;
  effectiveIsLight: boolean;
  glassIntensity: GlassIntensityId;
  highContrast: boolean;
  primaryTokens: DerivedPrimaryTokens | null;
}): Record<string, string> {
  const {
    themeId,
    accentHex,
    effectiveSurfaceHex,
    effectiveCanvasHex,
    effectiveIsLight,
    glassIntensity,
    highContrast,
    primaryTokens,
  } = params;

  const cleanAccent = normalizeHex(accentHex);
  const rawInk = pickReadableInk(cleanAccent, "#FFFFFF", "#06131A");
  const solidAccent = ensureReadableSolidAccent(cleanAccent, rawInk);
  const solidAccentInk = pickReadableInk(solidAccent, "#FFFFFF", "#06131A");
  const solidAccentHover = mixHex(
    solidAccent,
    solidAccentInk === "#FFFFFF" ? "#020408" : "#FFFFFF",
    0.1,
  );

  const baseline = THEME_SURFACE_BASELINES[themeId];
  const checkSurface = primaryTokens
    ? effectiveSurfaceHex
    : baseline.surfaceHex;
  const checkSubSurface = primaryTokens
    ? mixHex(effectiveSurfaceHex, effectiveIsLight ? "#CBD5E1" : "#FFFFFF", 0.2)
    : baseline.subSurfaceHex;
  const checkCanvas = primaryTokens ? effectiveCanvasHex : effectiveSurfaceHex;
  const checkTintSurface = mixHex(checkSurface, cleanAccent, 0.28);

  const surfaceCheckSet = effectiveIsLight
    ? [
        checkSurface,
        checkSubSurface,
        checkCanvas,
        checkTintSurface,
        mixHex("#E2E8F0", cleanAccent, 0.24),
        "#EDF1F6",
      ]
    : [checkSurface, checkSubSurface, checkCanvas, checkTintSurface];
  const safeAccentText = ensureReadableInk(
    ensureReadableAccentOnSurface(cleanAccent, checkSurface, effectiveIsLight),
    surfaceCheckSet,
    4.75,
    !effectiveIsLight,
  );
  const safeFocusRing = ensureReadableInk(
    safeAccentText,
    [checkSurface, checkCanvas],
    4.6,
    !effectiveIsLight,
  );
  const primaryBadgeBg = mixHex(
    solidAccent,
    solidAccentInk === "#FFFFFF" ? "#020408" : "#FFFFFF",
    0.22,
  );

  if (primaryTokens) {
    return {
      "--pm-solid-accent": solidAccent,
      "--pm-solid-accent-hover": solidAccentHover,
      "--pm-solid-accent-ink": solidAccentInk,
      "--pm-primary-badge-bg": primaryBadgeBg,
      "--pm-accent-text-safe": safeAccentText,
      "--pm-focus-ring-safe": safeFocusRing,
    };
  }

  const isTranslucent = TRANSLUCENT_GLASS_THEMES.has(themeId);
  const alphas = resolveGlassAlphas(glassIntensity, highContrast);
  const surfaceColor = isTranslucent
    ? hexToRgba(baseline.surfaceHex, alphas.surface)
    : baseline.surfaceHex;
  const primaryColor = isTranslucent
    ? hexToRgba(baseline.surfaceHex, alphas.primary)
    : baseline.surfaceHex;
  const subColor = isTranslucent
    ? hexToRgba(baseline.subSurfaceHex, alphas.sub)
    : baseline.subSurfaceHex;
  const railColor = isTranslucent
    ? hexToRgba(baseline.railHex, alphas.rail)
    : baseline.railHex;

  return {
    "--pm-surface-color": surfaceColor,
    "--pm-surface-primary-color": primaryColor,
    "--pm-surface-sub-color": subColor,
    "--pm-rail-color": railColor,
    "--pm-solid-accent": solidAccent,
    "--pm-solid-accent-hover": solidAccentHover,
    "--pm-solid-accent-ink": solidAccentInk,
    "--pm-primary-badge-bg": primaryBadgeBg,
    "--pm-accent-text-safe": safeAccentText,
    "--pm-focus-ring-safe": safeFocusRing,
  };
}
