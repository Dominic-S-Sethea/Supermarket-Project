import { useEffect, useMemo, useRef, useState } from "react";
import {
  ACTIVE_THINKING_STATES,
  THINKING_PLACEMENTS,
  THINKING_STATE_LABELS,
  mountThinking,
  resolveThinkingVariantForContext,
  snapshotSvgDataUri,
  updateThinkingMotionPreferences,
  useThinkingMotionPreferences,
  type ThinkingController,
  type ThinkingPlacement,
  type ThinkingState,
  type ThinkingVariantId,
} from "../../lib/thinkingMotion";
import {
  COLOR_SWATCH_PRESETS,
  THEME_PRESETS,
  useOptionalTheme,
} from "../../theme/ThemeProvider";
import "./ThinkingIndicator.css";

export interface ThinkingIndicatorProps {
  placement?: ThinkingPlacement;
  state?: ThinkingState;
  variant?: ThinkingVariantId;
  size?: number;
  speed?: number;
  theme?: "dark" | "light";
  motion?: "auto" | "full" | "reduced";
  paused?: boolean;
  prompt?: string;
  toolName?: string;
  isRetry?: boolean;
  label?: string;
  showLabel?: boolean;
  showReason?: boolean;
  showPauseControl?: boolean;
  decorative?: boolean;
  className?: string;
  "data-testid"?: string;
}

export interface WorkspaceAccentPair {
  accentPrimary: string;
  accentSecondary: string;
}

const HEX_COLOR_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

function toValidHex(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  return HEX_COLOR_RE.test(trimmed) ? trimmed : undefined;
}

export function resolveWorkspaceAccents(
  matchWorkspaceAccent: boolean,
  themeCtx: ReturnType<typeof useOptionalTheme>,
): WorkspaceAccentPair | undefined {
  if (!matchWorkspaceAccent || !themeCtx) return undefined;
  const accentPrimary = toValidHex(themeCtx.accent);
  if (!accentPrimary) return undefined;
  const matchingSwatch = COLOR_SWATCH_PRESETS.find(
    (swatch) => swatch.hex.toUpperCase() === accentPrimary.toUpperCase(),
  );
  const matchingTheme = THEME_PRESETS.find((item) => item.id === themeCtx.theme);
  const accentSecondary =
    toValidHex(matchingSwatch?.endHex) ??
    toValidHex(matchingTheme?.secondaryAccent) ??
    "#1E40AF";
  return { accentPrimary, accentSecondary };
}

function PauseGlyph() {
  return (
    <svg viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
      <rect x="2.2" y="2" width="2.6" height="8" rx="0.8" />
      <rect x="7.2" y="2" width="2.6" height="8" rx="0.8" />
    </svg>
  );
}

function PlayGlyph() {
  return (
    <svg viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
      <path d="M3 2.1a.6.6 0 0 1 .9-.52l6.2 3.9a.6.6 0 0 1 0 1.04l-6.2 3.9A.6.6 0 0 1 3 9.9V2.1Z" />
    </svg>
  );
}

function resolveEngineMotion(
  motionProp: "auto" | "full" | "reduced",
  prefMotion: "system" | "off",
  workspaceMotionSpeed: string | undefined,
): "system" | "off" {
  if (motionProp === "reduced") return "off";
  if (motionProp === "full") return "system";
  if (prefMotion === "off" || workspaceMotionSpeed === "reduced") return "off";
  return "system";
}

export function ThinkingIndicator({
  placement = "chat",
  state = "thinking",
  variant,
  size,
  speed,
  theme,
  motion = "auto",
  paused,
  prompt,
  toolName,
  isRetry,
  label,
  showLabel = false,
  showReason = false,
  showPauseControl = false,
  decorative = false,
  className,
  "data-testid": testId,
}: ThinkingIndicatorProps) {
  const preferences = useThinkingMotionPreferences();
  const themeCtx = useOptionalTheme();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const controllerRef = useRef<ThinkingController | null>(null);
  const [canvasUnsupported, setCanvasUnsupported] = useState(false);

  const safePlacement: ThinkingPlacement = Object.hasOwn(THINKING_PLACEMENTS, placement)
    ? placement
    : "chat";
  const resolvedSize =
    typeof size === "number" && Number.isFinite(size)
      ? Math.min(400, Math.max(16, size))
      : THINKING_PLACEMENTS[safePlacement];
  const resolvedSpeed =
    typeof speed === "number" && Number.isFinite(speed) ? speed : preferences.speed;
  const resolvedTheme: "dark" | "light" =
    theme ?? (themeCtx?.isLightTheme ? "light" : "dark");
  const effectivePaused = Boolean(paused || preferences.paused);
  const engineMotion = resolveEngineMotion(
    motion,
    preferences.motion,
    themeCtx?.preferences.motionSpeed,
  );
  const accents = useMemo(
    () => resolveWorkspaceAccents(preferences.matchWorkspaceAccent, themeCtx),
    [preferences.matchWorkspaceAccent, themeCtx],
  );

  const resolution = useMemo(
    () =>
      resolveThinkingVariantForContext({
        placement: safePlacement,
        state,
        prompt,
        toolName,
        isRetry,
        preferences,
        variantOverride: variant,
      }),
    [safePlacement, state, prompt, toolName, isRetry, preferences, variant],
  );

  const resolvedVariant = resolution.variant;
  const isActiveState = ACTIVE_THINKING_STATES.has(state);
  const canvasDecorative = Boolean(decorative || showLabel);

  const latestOptionsRef = useRef({
    variant: resolvedVariant,
    placement: safePlacement,
    size: resolvedSize,
    speed: resolvedSpeed,
    state,
    paused: effectivePaused,
    motion: engineMotion,
    theme: resolvedTheme,
    decorative: canvasDecorative,
    accentPrimary: accents?.accentPrimary,
    accentSecondary: accents?.accentSecondary,
  });
  latestOptionsRef.current = {
    variant: resolvedVariant,
    placement: safePlacement,
    size: resolvedSize,
    speed: resolvedSpeed,
    state,
    paused: effectivePaused,
    motion: engineMotion,
    theme: resolvedTheme,
    decorative: canvasDecorative,
    accentPrimary: accents?.accentPrimary,
    accentSecondary: accents?.accentSecondary,
  };

  useEffect(() => {
    if (!preferences.enabled) {
      setCanvasUnsupported(false);
      return;
    }
    if (canvasUnsupported) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    let instance: ThinkingController | null = null;
    try {
      instance = mountThinking(canvas, latestOptionsRef.current);
    } catch {
      instance = null;
    }
    if (!instance) {
      setCanvasUnsupported(true);
      return;
    }
    controllerRef.current = instance;
    return () => {
      instance.destroy();
      controllerRef.current = null;
    };
  }, [preferences.enabled, canvasUnsupported]);

  useEffect(() => {
    if (!preferences.enabled || canvasUnsupported) return;
    controllerRef.current?.update({
      variant: resolvedVariant,
      placement: safePlacement,
      size: resolvedSize,
      speed: resolvedSpeed,
      state,
      paused: effectivePaused,
      motion: engineMotion,
      theme: resolvedTheme,
      decorative: canvasDecorative,
      accentPrimary: accents?.accentPrimary,
      accentSecondary: accents?.accentSecondary,
    });
  }, [
    preferences.enabled,
    canvasUnsupported,
    resolvedVariant,
    safePlacement,
    resolvedSize,
    resolvedSpeed,
    state,
    effectivePaused,
    engineMotion,
    resolvedTheme,
    canvasDecorative,
    accents?.accentPrimary,
    accents?.accentSecondary,
  ]);

  const showFallbackImg = !preferences.enabled || canvasUnsupported;
  const fallbackSrc = useMemo(() => {
    if (!showFallbackImg) return "";
    return snapshotSvgDataUri(resolvedVariant, 0.37, resolvedTheme, accents);
  }, [showFallbackImg, resolvedVariant, resolvedTheme, accents]);

  const statusLabel = label ?? THINKING_STATE_LABELS[state];
  const rootClassName = [
    "pm-thinking",
    `pm-thinking--${safePlacement}`,
    isActiveState ? "is-active" : "is-static",
    effectivePaused ? "is-paused" : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <span
      className={rootClassName}
      data-variant={resolvedVariant}
      data-state={state}
      data-placement={safePlacement}
      data-paused={String(effectivePaused)}
      data-v2-enabled={String(preferences.enabled)}
      data-testid={testId}
      role={decorative ? undefined : "status"}
      aria-live={decorative ? undefined : "polite"}
      aria-label={!decorative && !showLabel ? statusLabel : undefined}
    >
      <span
        className="pm-thinking-visual"
        style={{ width: resolvedSize, maxWidth: "100%" }}
      >
        {showFallbackImg ? (
          <img
            className="pm-thinking-fallback"
            src={fallbackSrc}
            alt=""
            aria-hidden="true"
            width={resolvedSize}
            height={resolvedSize}
            style={{ width: resolvedSize, height: resolvedSize }}
          />
        ) : (
          <canvas
            ref={canvasRef}
            className="pm-thinking-canvas"
            width={resolvedSize}
            height={resolvedSize}
            aria-hidden={canvasDecorative ? "true" : undefined}
          />
        )}
      </span>

      {(showLabel || showReason) && (
        <span className="pm-thinking-copy">
          {showLabel && <span className="pm-thinking-label">{statusLabel}</span>}
          {showReason && (
            <span className="pm-thinking-reason">{resolution.reason}</span>
          )}
        </span>
      )}

      {showPauseControl && preferences.enabled && isActiveState && (
        <button
          type="button"
          className="pm-thinking-pause-btn"
          aria-pressed={effectivePaused}
          aria-label={
            effectivePaused
              ? "Resume thinking animation"
              : "Pause thinking animation"
          }
          title={
            effectivePaused
              ? "Resume thinking animation"
              : "Pause thinking animation"
          }
          onClick={() =>
            updateThinkingMotionPreferences({ paused: !preferences.paused })
          }
        >
          {effectivePaused ? <PlayGlyph /> : <PauseGlyph />}
        </button>
      )}
    </span>
  );
}
