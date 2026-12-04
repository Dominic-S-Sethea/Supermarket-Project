import { Monitor } from "lucide-react";
import {
  DEFAULT_DISPLAY_RESOLUTION,
  DISPLAY_RESOLUTION_PROFILES,
  getResolutionProfile,
  useDisplayResolution,
  useTheme,
} from "../../theme/ThemeProvider";

interface DisplayResolutionSettingsProps {
  compact?: boolean;
}

/**
 * Shared Display Resolution configuration card used in Settings and Appearance views.
 * Defaults UI scaling & layout width to 1920x1080 Full HD and recommends adapting when
 * a different screen resolution is detected.
 */
export function DisplayResolutionSettings({
  compact = false,
}: DisplayResolutionSettingsProps) {
  const {
    displayResolution,
    customResolution,
    setDisplayResolution,
    applyRecommendedResolution,
    resetDisplayResolution,
  } = useTheme();
  const { detectedDisplay, resolutionRecommendation } = useDisplayResolution();

  const activeProfile = getResolutionProfile(displayResolution, customResolution);
  const showCustomButton =
    detectedDisplay.matchedPresetId === null || displayResolution === "custom";

  const customDims =
    displayResolution === "custom" && customResolution
      ? customResolution
      : { width: detectedDisplay.width, height: detectedDisplay.height };

  return (
    <div style={{ display: "grid", gap: compact ? "12px" : "16px" }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "12px",
          flexWrap: "wrap",
          padding: compact ? "10px 12px" : "12px 14px",
          borderRadius: "10px",
          border: "1px solid var(--pm-border)",
          background: "rgba(127, 127, 127, 0.06)",
        }}
      >
        <div style={{ display: "grid", gap: "3px" }}>
          <span
            style={{
              fontSize: "11.5px",
              color: "var(--pm-text-muted)",
              textTransform: "uppercase",
              letterSpacing: "0.06em",
              fontWeight: 650,
            }}
          >
            Detected Display vs Active Layout
          </span>
          <strong style={{ fontSize: "13.5px", color: "var(--pm-text)" }}>
            Detected: {detectedDisplay.width} × {detectedDisplay.height} · Active:{" "}
            {activeProfile.label}
          </strong>
          {!compact && (
            <span style={{ fontSize: "12px", color: "var(--pm-text-secondary)" }}>
              Workspace UI defaults to 1920 × 1080 (Full HD) for optimal layout geometry.
            </span>
          )}
        </div>

        {displayResolution !== DEFAULT_DISPLAY_RESOLUTION && (
          <button
            type="button"
            className="pm-button pm-button-secondary pm-button-small"
            onClick={resetDisplayResolution}
          >
            Reset to 1920 × 1080 Default
          </button>
        )}
      </div>

      {resolutionRecommendation && (
        <div
          role="status"
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "12px",
            flexWrap: "wrap",
            padding: "12px 14px",
            borderRadius: "10px",
            border: "1px solid color-mix(in srgb, var(--pm-accent) 45%, var(--pm-border))",
            background: "var(--pm-accent-soft)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "10px", minWidth: 0 }}>
            <Monitor size={16} aria-hidden="true" />
            <div style={{ display: "grid", gap: "2px" }}>
              <strong style={{ fontSize: "13px", color: "var(--pm-text)" }}>
                Recommend matching your {resolutionRecommendation.detectedWidth} ×{" "}
                {resolutionRecommendation.detectedHeight} screen
              </strong>
              <span style={{ fontSize: "12px", color: "var(--pm-text-secondary)" }}>
                Switch layout metrics from {resolutionRecommendation.activeLabel} to{" "}
                {resolutionRecommendation.targetLabel}.
              </span>
            </div>
          </div>
          <button
            type="button"
            className="pm-button pm-button-primary pm-button-small"
            onClick={applyRecommendedResolution}
          >
            Apply {resolutionRecommendation.targetLabel}
          </button>
        </div>
      )}

      {compact ? (
        <label className="pm-field">
          <span>Target UI Resolution</span>
          <select
            aria-label="Target UI Resolution"
            value={displayResolution}
            onChange={(e) => {
              const next = e.target.value as typeof displayResolution;
              if (next === "custom") {
                setDisplayResolution("custom", customDims);
              } else {
                setDisplayResolution(next);
              }
            }}
          >
            {DISPLAY_RESOLUTION_PROFILES.map((profile) => (
              <option key={profile.id} value={profile.id}>
                {profile.label}
                {profile.id === DEFAULT_DISPLAY_RESOLUTION ? " · Default" : ""}
                {detectedDisplay.matchedPresetId === profile.id ? " · Detected" : ""}
              </option>
            ))}
            {showCustomButton && (
              <option value="custom">
                {customDims.width} × {customDims.height} (Detected)
              </option>
            )}
          </select>
        </label>
      ) : (
        <div
          style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}
          role="group"
          aria-label="Target UI resolution presets"
        >
          {DISPLAY_RESOLUTION_PROFILES.map((profile) => {
            const isActive = displayResolution === profile.id;
            const isDetected = detectedDisplay.matchedPresetId === profile.id;
            return (
              <button
                key={profile.id}
                type="button"
                aria-pressed={isActive}
                onClick={() => setDisplayResolution(profile.id)}
                className={`pm-pill-option${isActive ? " is-active" : ""}`}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "6px",
                }}
              >
                <span>{profile.shortLabel}</span>
                {profile.id === DEFAULT_DISPLAY_RESOLUTION && (
                  <small style={{ opacity: 0.8, fontSize: "10.5px" }}>FHD Default</small>
                )}
                {isDetected && (
                  <small
                    style={{
                      color: isActive ? "inherit" : "var(--pm-accent-text)",
                      fontWeight: 700,
                      fontSize: "10.5px",
                    }}
                  >
                    Detected
                  </small>
                )}
              </button>
            );
          })}
          {showCustomButton && (
            <button
              type="button"
              aria-pressed={displayResolution === "custom"}
              onClick={() => setDisplayResolution("custom", customDims)}
              className={`pm-pill-option${displayResolution === "custom" ? " is-active" : ""}`}
              style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}
            >
              <span>
                {customDims.width}×{customDims.height}
              </span>
              <small style={{ fontWeight: 700, fontSize: "10.5px" }}>Detected</small>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
