import { useSyncExternalStore } from "react";
import {
  DEFAULT_PLACEMENT_VARIANTS,
  isValidThinkingVariantId,
  type ThinkingPlacement,
  type ThinkingVariantId,
} from "./catalog";

export type ThinkingSelectionMode = "auto" | "manual-global" | "manual-per-placement";

export interface ThinkingMotionPreferences {
  version: 1;
  enabled: boolean;
  mode: ThinkingSelectionMode;
  globalVariant: ThinkingVariantId;
  placementVariants: Record<ThinkingPlacement, ThinkingVariantId>;
  speed: number;
  paused: boolean;
  motion: "system" | "off";
  matchWorkspaceAccent: boolean;
}

export const THINKING_MOTION_STORAGE_KEY = "pm-thinking-motion-v2";
const PREFS_EVENT = "pm:thinking-motion-prefs";

export const DEFAULT_THINKING_MOTION_PREFERENCES: ThinkingMotionPreferences = {
  version: 1,
  enabled: true,
  mode: "auto",
  globalVariant: "neural-nexus",
  placementVariants: { ...DEFAULT_PLACEMENT_VARIANTS },
  speed: 1.8,
  paused: false,
  motion: "system",
  matchWorkspaceAccent: false,
};

function clampSpeed(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return DEFAULT_THINKING_MOTION_PREFERENCES.speed;
  return Math.round(Math.min(2.5, Math.max(0.5, num)) * 10) / 10;
}

export function sanitizeThinkingMotionPreferences(raw: unknown): ThinkingMotionPreferences {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      ...DEFAULT_THINKING_MOTION_PREFERENCES,
      placementVariants: { ...DEFAULT_PLACEMENT_VARIANTS },
    };
  }
  const src = raw as Record<string, unknown>;
  const mode: ThinkingSelectionMode =
    src.mode === "manual-global" || src.mode === "manual-per-placement" || src.mode === "auto"
      ? src.mode
      : "auto";

  const rawPlacements =
    src.placementVariants &&
    typeof src.placementVariants === "object" &&
    !Array.isArray(src.placementVariants)
      ? (src.placementVariants as Record<string, unknown>)
      : {};

  return {
    version: 1,
    enabled: typeof src.enabled === "boolean" ? src.enabled : true,
    mode,
    globalVariant: isValidThinkingVariantId(src.globalVariant)
      ? src.globalVariant
      : DEFAULT_THINKING_MOTION_PREFERENCES.globalVariant,
    placementVariants: {
      chat: isValidThinkingVariantId(rawPlacements.chat)
        ? rawPlacements.chat
        : DEFAULT_PLACEMENT_VARIANTS.chat,
      floating: isValidThinkingVariantId(rawPlacements.floating)
        ? rawPlacements.floating
        : DEFAULT_PLACEMENT_VARIANTS.floating,
      canvas: isValidThinkingVariantId(rawPlacements.canvas)
        ? rawPlacements.canvas
        : DEFAULT_PLACEMENT_VARIANTS.canvas,
      fullscreen: isValidThinkingVariantId(rawPlacements.fullscreen)
        ? rawPlacements.fullscreen
        : DEFAULT_PLACEMENT_VARIANTS.fullscreen,
    },
    speed: clampSpeed(src.speed),
    paused: typeof src.paused === "boolean" ? src.paused : false,
    motion: src.motion === "off" ? "off" : "system",
    matchWorkspaceAccent:
      typeof src.matchWorkspaceAccent === "boolean" ? src.matchWorkspaceAccent : false,
  };
}

let cachedRaw: string | null | undefined = undefined;
let cachedSnapshot: ThinkingMotionPreferences = DEFAULT_THINKING_MOTION_PREFERENCES;

export function readThinkingMotionPreferences(): ThinkingMotionPreferences {
  if (typeof window === "undefined") return DEFAULT_THINKING_MOTION_PREFERENCES;
  try {
    const raw = window.localStorage.getItem(THINKING_MOTION_STORAGE_KEY);
    if (raw === cachedRaw && cachedSnapshot) {
      return cachedSnapshot;
    }
    cachedRaw = raw;
    if (!raw) {
      cachedSnapshot = DEFAULT_THINKING_MOTION_PREFERENCES;
      return cachedSnapshot;
    }
    cachedSnapshot = sanitizeThinkingMotionPreferences(JSON.parse(raw));
    return cachedSnapshot;
  } catch {
    cachedRaw = null;
    cachedSnapshot = DEFAULT_THINKING_MOTION_PREFERENCES;
    return cachedSnapshot;
  }
}

export function writeThinkingMotionPreferences(
  next: ThinkingMotionPreferences,
): ThinkingMotionPreferences {
  const sanitized = sanitizeThinkingMotionPreferences(next);
  const serialized = JSON.stringify(sanitized);
  cachedRaw = serialized;
  cachedSnapshot = sanitized;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(THINKING_MOTION_STORAGE_KEY, serialized);
    } catch {
      // Ignore storage quota or private-mode errors
    }
    window.dispatchEvent(new Event(PREFS_EVENT));
  }
  return sanitized;
}

export function updateThinkingMotionPreferences(
  patch: Partial<Omit<ThinkingMotionPreferences, "version">> & {
    placementVariants?: Partial<Record<ThinkingPlacement, ThinkingVariantId>>;
  },
): ThinkingMotionPreferences {
  const current = readThinkingMotionPreferences();
  return writeThinkingMotionPreferences({
    ...current,
    ...patch,
    version: 1,
    placementVariants: {
      ...current.placementVariants,
      ...(patch.placementVariants ?? {}),
    },
  });
}

export function resetThinkingMotionPreferences(): ThinkingMotionPreferences {
  return writeThinkingMotionPreferences(DEFAULT_THINKING_MOTION_PREFERENCES);
}

export function subscribeThinkingMotionPreferences(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onChange = () => {
    cachedRaw = undefined;
    listener();
  };
  window.addEventListener(PREFS_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(PREFS_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function useThinkingMotionPreferences(): ThinkingMotionPreferences {
  return useSyncExternalStore(
    subscribeThinkingMotionPreferences,
    readThinkingMotionPreferences,
    () => DEFAULT_THINKING_MOTION_PREFERENCES,
  );
}
