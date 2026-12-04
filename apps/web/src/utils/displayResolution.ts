export type DisplayResolutionPresetId =
  | "1280x720"
  | "1366x768"
  | "1440x900"
  | "1600x900"
  | "1920x1080"
  | "2560x1440"
  | "3840x2160";

export type DisplayResolutionId = DisplayResolutionPresetId | "custom";

export interface CustomResolution {
  width: number;
  height: number;
}

export interface DisplayResolutionProfile {
  id: DisplayResolutionPresetId;
  label: string;
  shortLabel: string;
  badge?: string;
  width: number;
  height: number;
  shellMaxWidth: string;
  pagePad: string;
  topbarPad: string;
  scale: number;
}

export interface DetectedDisplay {
  width: number;
  height: number;
  screenWidth: number;
  screenHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  matchedPresetId: DisplayResolutionPresetId | null;
}

export interface ResolutionRecommendation {
  detectedWidth: number;
  detectedHeight: number;
  targetId: DisplayResolutionId;
  targetCustom: CustomResolution | null;
  targetLabel: string;
  activeLabel: string;
}

export const DEFAULT_DISPLAY_RESOLUTION: DisplayResolutionPresetId = "1920x1080";

export const DISPLAY_RESOLUTION_PROFILES: DisplayResolutionProfile[] = [
  {
    id: "1280x720",
    label: "1280 × 720 (HD)",
    shortLabel: "1280×720",
    width: 1280,
    height: 720,
    shellMaxWidth: "1240px",
    pagePad: "20px 22px 30px",
    topbarPad: "0 22px",
    scale: 0.94,
  },
  {
    id: "1366x768",
    label: "1366 × 768 (Laptop)",
    shortLabel: "1366×768",
    width: 1366,
    height: 768,
    shellMaxWidth: "1320px",
    pagePad: "22px 24px 34px",
    topbarPad: "0 24px",
    scale: 0.95,
  },
  {
    id: "1440x900",
    label: "1440 × 900 (WXGA+)",
    shortLabel: "1440×900",
    width: 1440,
    height: 900,
    shellMaxWidth: "1390px",
    pagePad: "24px 28px 38px",
    topbarPad: "0 28px",
    scale: 0.96,
  },
  {
    id: "1600x900",
    label: "1600 × 900 (HD+)",
    shortLabel: "1600×900",
    width: 1600,
    height: 900,
    shellMaxWidth: "1540px",
    pagePad: "26px 32px 42px",
    topbarPad: "0 32px",
    scale: 0.98,
  },
  {
    id: "1920x1080",
    label: "1920 × 1080 (Full HD)",
    shortLabel: "1920×1080",
    badge: "Default",
    width: 1920,
    height: 1080,
    shellMaxWidth: "1840px",
    pagePad: "30px 40px 48px",
    topbarPad: "0 40px",
    scale: 1,
  },
  {
    id: "2560x1440",
    label: "2560 × 1440 (2K QHD)",
    shortLabel: "2560×1440",
    width: 2560,
    height: 1440,
    shellMaxWidth: "2360px",
    pagePad: "34px 48px 54px",
    topbarPad: "0 48px",
    scale: 1.06,
  },
  {
    id: "3840x2160",
    label: "3840 × 2160 (4K UHD)",
    shortLabel: "3840×2160",
    width: 3840,
    height: 2160,
    shellMaxWidth: "2880px",
    pagePad: "38px 56px 64px",
    topbarPad: "0 56px",
    scale: 1.12,
  },
];

const PROFILE_BY_ID = new Map<DisplayResolutionPresetId, DisplayResolutionProfile>(
  DISPLAY_RESOLUTION_PROFILES.map((profile) => [profile.id, profile]),
);

export const VALID_DISPLAY_RESOLUTION_IDS = new Set<DisplayResolutionId>([
  ...DISPLAY_RESOLUTION_PROFILES.map((p) => p.id),
  "custom",
]);

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function getResolutionProfile(
  id: DisplayResolutionId,
  custom?: CustomResolution | null,
): {
  id: DisplayResolutionId;
  label: string;
  shortLabel: string;
  width: number;
  height: number;
  shellMaxWidth: string;
  pagePad: string;
  topbarPad: string;
  scale: number;
} {
  if (id === "custom" && custom && custom.width >= 320 && custom.height >= 320) {
    const w = Math.round(custom.width);
    const h = Math.round(custom.height);
    const ratio = w / 1920;
    const scale = Number(clamp(Math.pow(ratio, 0.28), 0.9, 1.15).toFixed(3));
    const maxW = clamp(w - 56, 920, 2900);
    const hPad = clamp(Math.round(w * 0.02), 16, 56);
    const vPadTop = clamp(Math.round(h * 0.028), 18, 40);
    return {
      id: "custom",
      label: `${w} × ${h} (Custom)`,
      shortLabel: `${w}×${h}`,
      width: w,
      height: h,
      shellMaxWidth: `${maxW}px`,
      pagePad: `${vPadTop}px ${hPad}px ${vPadTop + 16}px`,
      topbarPad: `0 ${hPad}px`,
      scale,
    };
  }

  const preset =
    PROFILE_BY_ID.get(id as DisplayResolutionPresetId) ??
    PROFILE_BY_ID.get(DEFAULT_DISPLAY_RESOLUTION)!;

  return preset;
}

/**
 * Matches raw screen/viewport dimensions to a standard preset when close enough
 * (e.g., accounting for OS taskbars / browser toolbars on maximized windows).
 */
export function matchStandardResolutionPreset(
  width: number,
  height: number,
): DisplayResolutionPresetId | null {
  let bestId: DisplayResolutionPresetId | null = null;
  let bestScore = Infinity;

  for (const profile of DISPLAY_RESOLUTION_PROFILES) {
    const dx = Math.abs(profile.width - width);
    const dy = Math.abs(profile.height - height);
    if (dx <= 64 && dy <= 140) {
      const score = dx * 2 + dy;
      if (score < bestScore) {
        bestScore = score;
        bestId = profile.id;
      }
    }
  }

  return bestId;
}

/**
 * Detects the active display resolution.
 * Uses physical screen dimensions when the browser fills most of the monitor
 * (so Chrome toolbars don't trigger false Full HD mismatches), and uses the
 * active viewport dimensions for resized windows, DPI-scaled displays, or sandboxes.
 */
export function detectScreenResolution(): DetectedDisplay {
  if (typeof window === "undefined") {
    return {
      width: 1920,
      height: 1080,
      screenWidth: 1920,
      screenHeight: 1080,
      viewportWidth: 1920,
      viewportHeight: 1080,
      matchedPresetId: "1920x1080",
    };
  }

  const viewportWidth = Math.max(Math.round(window.innerWidth || 0), 320);
  const viewportHeight = Math.max(Math.round(window.innerHeight || 0), 320);
  const rawScreenW = Math.round(window.screen?.width || viewportWidth);
  const rawScreenH = Math.round(window.screen?.height || viewportHeight);

  const isMaximizedOnPhysicalScreen =
    rawScreenW >= 640 &&
    rawScreenH >= 480 &&
    viewportWidth >= rawScreenW * 0.88 &&
    viewportHeight >= rawScreenH * 0.72;

  const width = isMaximizedOnPhysicalScreen ? rawScreenW : viewportWidth;
  const height = isMaximizedOnPhysicalScreen ? rawScreenH : viewportHeight;
  const matchedPresetId = matchStandardResolutionPreset(width, height);

  return {
    width,
    height,
    screenWidth: rawScreenW,
    screenHeight: rawScreenH,
    viewportWidth,
    viewportHeight,
    matchedPresetId,
  };
}

/**
 * Compares the detected display against the active UI resolution setting.
 * Returns a recommendation payload when they meaningfully differ, or null when aligned.
 */
export function buildResolutionRecommendation(
  activeId: DisplayResolutionId,
  activeCustom: CustomResolution | null | undefined,
  detected: DetectedDisplay,
): ResolutionRecommendation | null {
  const activeProfile = getResolutionProfile(activeId, activeCustom);
  const targetId: DisplayResolutionId = detected.matchedPresetId ?? "custom";
  const targetCustom: CustomResolution | null =
    targetId === "custom"
      ? { width: detected.width, height: detected.height }
      : null;
  const targetProfile = getResolutionProfile(targetId, targetCustom);

  if (targetId !== "custom" && activeProfile.id === targetId) {
    return null;
  }

  if (
    targetId === "custom" &&
    activeProfile.id === "custom" &&
    Math.abs(activeProfile.width - detected.width) <= 40 &&
    Math.abs(activeProfile.height - detected.height) <= 80
  ) {
    return null;
  }

  if (detected.width < 800) {
    return null;
  }

  const widthDiff = Math.abs(activeProfile.width - detected.width);
  const heightDiff = Math.abs(activeProfile.height - detected.height);
  if (widthDiff <= 48 && heightDiff <= 96) {
    return null;
  }

  return {
    detectedWidth: detected.width,
    detectedHeight: detected.height,
    targetId,
    targetCustom,
    targetLabel: targetProfile.label,
    activeLabel: activeProfile.label,
  };
}

export function sanitizeCustomResolution(
  raw: unknown,
): CustomResolution | null {
  if (!raw || typeof raw !== "object") return null;
  const candidate = raw as { width?: unknown; height?: unknown };
  const w = typeof candidate.width === "number" ? Math.round(candidate.width) : NaN;
  const h = typeof candidate.height === "number" ? Math.round(candidate.height) : NaN;
  if (!Number.isFinite(w) || !Number.isFinite(h)) return null;
  if (w < 320 || w > 7680 || h < 320 || h > 4320) return null;
  return { width: w, height: h };
}
