import { useId, useMemo, useState } from "react";
import {
  THINKING_CATALOG,
  getThinkingCatalogItem,
  resetThinkingMotionPreferences,
  resolveThinkingVariantForContext,
  snapshotSvgDataUri,
  updateThinkingMotionPreferences,
  useThinkingMotionPreferences,
  type ThinkingDimension,
  type ThinkingPlacement,
  type ThinkingSelectionMode,
  type ThinkingVariantId,
} from "../../lib/thinkingMotion";
import { useOptionalTheme } from "../../theme/ThemeProvider";
import { ThinkingIndicator, resolveWorkspaceAccents } from "./ThinkingIndicator";
import "./ThinkingMotionStudio.css";

export interface ThinkingMotionStudioProps {
  compact?: boolean;
  className?: string;
}

type DimensionFilter = "all" | ThinkingDimension;

const MODE_OPTIONS: ReadonlyArray<{ id: ThinkingSelectionMode; label: string }> = [
  { id: "auto", label: "Auto (Smart)" },
  { id: "manual-global", label: "Global" },
  { id: "manual-per-placement", label: "Per placement" },
];

const PLACEMENT_OPTIONS: ReadonlyArray<{ id: ThinkingPlacement; label: string }> = [
  { id: "chat", label: "Chat" },
  { id: "floating", label: "Floating" },
  { id: "canvas", label: "Canvas" },
  { id: "fullscreen", label: "Fullscreen" },
];

const PLACEMENT_LABELS: Readonly<Record<ThinkingPlacement, string>> = {
  chat: "Chat",
  floating: "Floating",
  canvas: "Canvas",
  fullscreen: "Fullscreen",
};

export function ThinkingMotionStudio({
  compact = false,
  className,
}: ThinkingMotionStudioProps) {
  const uid = useId();
  const enableLabelId = `${uid}-enable`;
  const speedSliderId = `${uid}-speed`;
  const accentSyncLabelId = `${uid}-accent-sync`;
  const preferences = useThinkingMotionPreferences();
  const themeCtx = useOptionalTheme();
  const [selectedPlacement, setSelectedPlacement] =
    useState<ThinkingPlacement>("chat");
  const [dimensionFilter, setDimensionFilter] =
    useState<DimensionFilter>("all");

  const resolvedTheme: "dark" | "light" = themeCtx?.isLightTheme
    ? "light"
    : "dark";
  const accents = useMemo(
    () => resolveWorkspaceAccents(preferences.matchWorkspaceAccent, themeCtx),
    [preferences.matchWorkspaceAccent, themeCtx],
  );

  const previewPlacement: ThinkingPlacement =
    preferences.mode === "manual-per-placement" ? selectedPlacement : "chat";

  const previewResolution = useMemo(
    () =>
      resolveThinkingVariantForContext({
        placement: previewPlacement,
        state: "thinking",
        preferences,
      }),
    [previewPlacement, preferences],
  );

  const previewItem = useMemo(
    () => getThinkingCatalogItem(previewResolution.variant),
    [previewResolution.variant],
  );

  const filteredCatalog = useMemo(() => {
    if (dimensionFilter === "all") return THINKING_CATALOG;
    return THINKING_CATALOG.filter((item) => item.dimension === dimensionFilter);
  }, [dimensionFilter]);

  const handleSelectVariant = (variantId: ThinkingVariantId) => {
    if (preferences.mode === "manual-per-placement") {
      updateThinkingMotionPreferences({
        placementVariants: {
          ...preferences.placementVariants,
          [selectedPlacement]: variantId,
        },
      });
      return;
    }
    updateThinkingMotionPreferences({
      mode: "manual-global",
      globalVariant: variantId,
    });
  };

  const isOptionSelected = (variantId: ThinkingVariantId): boolean => {
    if (preferences.mode === "manual-global") {
      return preferences.globalVariant === variantId;
    }
    if (preferences.mode === "manual-per-placement") {
      return preferences.placementVariants[selectedPlacement] === variantId;
    }
    return false;
  };

  const rootClassName = [
    "pm-tm-studio",
    compact ? "is-compact" : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      className={rootClassName}
      data-theme={resolvedTheme}
      data-testid="thinking-motion-studio"
    >
      <div className="pm-tm-header">
        <div className="pm-tm-heading">
          {compact ? (
            <h3>Thinking Motion V2</h3>
          ) : (
            <h2>Thinking Motion V2</h2>
          )}
          <p>
            Configure animated AI status visuals across AI Copilot, floating
            drawers, analytics canvases, and loading surfaces.
          </p>
        </div>
        <span className="pm-badge-pill">
          {preferences.enabled
            ? preferences.paused
              ? "Paused"
              : "Active"
            : "Static"}
        </span>
      </div>

      <div className="pm-tm-row">
        <div className="pm-tm-row-copy" id={enableLabelId}>
          <strong>Enable Thinking Motion V2</strong>
          <small>
            Turn off to use lightweight static vector indicators everywhere.
          </small>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={preferences.enabled}
          aria-labelledby={enableLabelId}
          className={`pm-switch${preferences.enabled ? " is-on" : ""}`}
          onClick={() =>
            updateThinkingMotionPreferences({ enabled: !preferences.enabled })
          }
        />
      </div>

      <div className="pm-tm-preview-card">
        <div className="pm-tm-preview-stage">
          <ThinkingIndicator
            placement={previewPlacement}
            state="thinking"
            size={compact ? 48 : 64}
            showLabel
            showReason
            decorative
          />
        </div>
        <div className="pm-tm-preview-meta">
          <div className="pm-tm-preview-title-row">
            <strong>{previewItem.name}</strong>
            <span className="pm-tm-mini-pill is-accent">
              {previewItem.dimension}
            </span>
          </div>
          <p>{previewItem.taskSummary}</p>
        </div>
      </div>

      <div className="pm-tm-controls-block">
        <div className="pm-tm-control-label">
          <span>Selection mode</span>
          <div
            className="pm-tm-pill-group"
            role="group"
            aria-label="Selection mode"
          >
            {MODE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className="pm-tm-pill-btn"
                aria-pressed={preferences.mode === opt.id}
                onClick={() =>
                  updateThinkingMotionPreferences({ mode: opt.id })
                }
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {preferences.mode === "manual-per-placement" && (
          <div className="pm-tm-control-label">
            <span>Target placement</span>
            <div
              className="pm-tm-pill-group"
              role="group"
              aria-label="Target placement"
            >
              {PLACEMENT_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className="pm-tm-pill-btn"
                  aria-pressed={selectedPlacement === opt.id}
                  onClick={() => setSelectedPlacement(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="pm-tm-control-label">
          <div className="pm-tm-control-head">
            <label htmlFor={speedSliderId}>Animation speed</label>
            <span className="pm-tm-mono-val">
              {preferences.speed.toFixed(1)}×
            </span>
          </div>
          <input
            id={speedSliderId}
            className="pm-tm-range"
            type="range"
            min={0.5}
            max={2.5}
            step={0.1}
            value={preferences.speed}
            onChange={(e) =>
              updateThinkingMotionPreferences({
                speed: Number.parseFloat(e.target.value),
              })
            }
          />
        </div>

        <div className="pm-tm-row">
          <div className="pm-tm-row-copy" id={accentSyncLabelId}>
            <strong>Match workspace accent</strong>
            <small>
              Tint motion visuals using your current workspace accent palette.
            </small>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={preferences.matchWorkspaceAccent}
            aria-labelledby={accentSyncLabelId}
            className={`pm-switch${preferences.matchWorkspaceAccent ? " is-on" : ""}`}
            onClick={() =>
              updateThinkingMotionPreferences({
                matchWorkspaceAccent: !preferences.matchWorkspaceAccent,
              })
            }
          />
        </div>

        <div className="pm-tm-toolbar-actions">
          <button
            type="button"
            className="pm-tm-action-btn"
            aria-pressed={preferences.paused}
            onClick={() =>
              updateThinkingMotionPreferences({ paused: !preferences.paused })
            }
          >
            {preferences.paused ? "Resume animation" : "Pause animation"}
          </button>
          <button
            type="button"
            className="pm-tm-action-btn"
            onClick={() => {
              resetThinkingMotionPreferences();
              setDimensionFilter("all");
              setSelectedPlacement("chat");
            }}
          >
            Reset
          </button>
        </div>
      </div>

      <div className="pm-tm-catalog-header">
        <div
          className="pm-tm-pill-group"
          role="group"
          aria-label="Filter variants by dimension"
        >
          <button
            type="button"
            className="pm-tm-pill-btn"
            aria-pressed={dimensionFilter === "all"}
            onClick={() => setDimensionFilter("all")}
          >
            All ({THINKING_CATALOG.length})
          </button>
          <button
            type="button"
            className="pm-tm-pill-btn"
            aria-pressed={dimensionFilter === "2D"}
            onClick={() => setDimensionFilter("2D")}
          >
            2D
          </button>
          <button
            type="button"
            className="pm-tm-pill-btn"
            aria-pressed={dimensionFilter === "3D"}
            onClick={() => setDimensionFilter("3D")}
          >
            3D
          </button>
        </div>
      </div>

      <div
        className="pm-tm-catalog-grid"
        role="group"
        aria-label="Thinking motion variants"
      >
        {filteredCatalog.map((item) => {
          const pressed = isOptionSelected(item.id);
          const numberLabel = String(item.number).padStart(2, "0");
          return (
            <button
              key={item.id}
              type="button"
              className="pm-tm-option-card"
              data-testid={`thinking-motion-option-${item.id}`}
              aria-label={`${item.name} (${item.dimension}, ${item.taskCategory})`}
              aria-pressed={pressed}
              onClick={() => handleSelectVariant(item.id)}
            >
              <span className="pm-tm-option-art">
                <img
                  className="pm-tm-option-artwork"
                  src={snapshotSvgDataUri(item.id, 0.37, resolvedTheme, accents)}
                  alt=""
                  aria-hidden="true"
                  width={36}
                  height={36}
                />
              </span>
              <span className="pm-tm-option-body">
                <span className="pm-tm-option-top">
                  <span className="pm-tm-option-num">{numberLabel}</span>
                  <span className="pm-tm-option-badges">
                    <span className="pm-tm-mini-pill is-accent">
                      {item.dimension}
                    </span>
                    <span className="pm-tm-mini-pill">
                      {PLACEMENT_LABELS[item.placement]}
                    </span>
                  </span>
                </span>
                <span className="pm-tm-option-name">{item.name}</span>
                <span className="pm-tm-option-category">
                  {item.taskCategory}
                </span>
                <span className="pm-tm-option-summary">{item.taskSummary}</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
