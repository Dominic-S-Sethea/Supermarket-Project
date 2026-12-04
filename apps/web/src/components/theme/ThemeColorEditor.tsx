import { useEffect, useId, useMemo, useState } from "react";
import { Check } from "lucide-react";
import {
  COLOR_SWATCH_PRESETS,
  PRIMARY_SWATCH_PRESETS,
  THEME_PRESETS,
  isHexColor,
  normalizeHexColor,
  useTheme,
} from "../../theme/ThemeProvider";

export interface ThemeColorEditorProps {
  variant?: "full" | "settings" | "compact";
  onDirtyChange?: (dirty: boolean) => void;
}

type CompactColorTab = "primary" | "secondary";

export function ThemeColorEditor({
  variant = "full",
  onDirtyChange,
}: ThemeColorEditorProps) {
  const {
    theme,
    primaryColor,
    secondaryColor,
    hasCustomPrimary,
    hasCustomSecondary,
    effectiveIsLight,
    setCustomPrimary,
    setCustomSecondary,
    resetPrimary,
    resetSecondary,
    resetThemeColors,
  } = useTheme();

  const activePreset = useMemo(
    () => THEME_PRESETS.find((item) => item.id === theme) ?? THEME_PRESETS[0]!,
    [theme],
  );

  const [primaryDraft, setPrimaryDraft] = useState(primaryColor);
  const [secondaryDraft, setSecondaryDraft] = useState(secondaryColor);
  const [primaryError, setPrimaryError] = useState("");
  const [secondaryError, setSecondaryError] = useState("");
  const [activeCompactTab, setActiveCompactTab] =
    useState<CompactColorTab>("primary");

  const primaryErrorId = useId();
  const secondaryErrorId = useId();

  useEffect(() => {
    setPrimaryDraft(primaryColor);
    setPrimaryError("");
  }, [primaryColor, theme]);

  useEffect(() => {
    setSecondaryDraft(secondaryColor);
    setSecondaryError("");
  }, [secondaryColor, theme]);

  const isDirty = useMemo(
    () =>
      primaryDraft.trim().toUpperCase() !== primaryColor.toUpperCase() ||
      secondaryDraft.trim().toUpperCase() !== secondaryColor.toUpperCase(),
    [primaryDraft, primaryColor, secondaryDraft, secondaryColor],
  );

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  const applyPrimaryHex = () => {
    const normalized = normalizeHexColor(primaryDraft);
    if (!normalized || !setCustomPrimary(normalized)) {
      setPrimaryError("Enter a valid 6-digit hex color code (e.g. #0B1120).");
      return;
    }
    setPrimaryDraft(normalized);
    setPrimaryError("");
  };

  const applySecondaryHex = () => {
    const normalized = normalizeHexColor(secondaryDraft);
    if (!normalized || !setCustomSecondary(normalized)) {
      setSecondaryError("Enter a valid 6-digit hex color code (e.g. #67E8F9).");
      return;
    }
    setSecondaryDraft(normalized);
    setSecondaryError("");
  };

  const isCompact = variant === "compact";
  const applyButtonClass = isCompact
    ? "pm-compact-button"
    : "pm-secondary-button pm-button-small";

  const primarySection = (
    <section
      className="pm-color-role-card"
      aria-label="Primary Color"
    >
      <div className="pm-color-role-head">
        <div className="pm-color-role-meta">
          <strong>Primary Color</strong>
          <small>
            Base, background &amp; panels · Default {activePreset.primaryColor}
          </small>
        </div>
        <div className="pm-color-role-badges">
          <span className="pm-badge-pill">
            {effectiveIsLight ? "Light mode" : "Dark mode"}
          </span>
          {hasCustomPrimary ? (
            <button
              type="button"
              onClick={resetPrimary}
              className="pm-text-button"
              aria-label="Reset primary color"
            >
              Reset
            </button>
          ) : null}
        </div>
      </div>

      {isCompact ? (
        <div
          className="pm-popover-color-grid"
          role="group"
          aria-label="Primary color presets"
          style={{ padding: 0 }}
        >
          {PRIMARY_SWATCH_PRESETS.map((swatch) => {
            const isSelected =
              primaryColor.toUpperCase() === swatch.hex.toUpperCase();
            return (
              <button
                key={swatch.id}
                type="button"
                aria-pressed={isSelected}
                title={`${swatch.name} (${swatch.hex}) — ${swatch.description}`}
                className={`pm-popover-color-chip${isSelected ? " is-selected" : ""}`}
                onClick={() => {
                  setCustomPrimary(swatch.hex);
                  setPrimaryDraft(swatch.hex);
                  setPrimaryError("");
                }}
              >
                <span
                  className="pm-popover-swatch-dot"
                  style={{
                    width: 14,
                    height: 14,
                    background: swatch.hex,
                    border: swatch.isLight
                      ? "1px solid rgba(15, 23, 42, 0.28)"
                      : "1px solid rgba(255, 255, 255, 0.3)",
                  }}
                  aria-hidden="true"
                />
                <span
                  style={{
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {swatch.name}
                </span>
              </button>
            );
          })}
        </div>
      ) : (
        <div
          className="pm-color-swatch-grid"
          role="group"
          aria-label="Primary color presets"
        >
          {PRIMARY_SWATCH_PRESETS.map((swatch) => {
            const isSelected =
              primaryColor.toUpperCase() === swatch.hex.toUpperCase();
            return (
              <button
                key={swatch.id}
                type="button"
                aria-pressed={isSelected}
                title={`${swatch.name} (${swatch.hex}) — ${swatch.description}`}
                className={`pm-color-swatch-card${isSelected ? " is-selected" : ""}`}
                onClick={() => {
                  setCustomPrimary(swatch.hex);
                  setPrimaryDraft(swatch.hex);
                  setPrimaryError("");
                }}
              >
                <span
                  className="pm-color-swatch-chip"
                  style={{
                    background: swatch.hex,
                    border: swatch.isLight
                      ? "1px solid rgba(15, 23, 42, 0.22)"
                      : "1px solid rgba(255, 255, 255, 0.28)",
                    boxShadow: swatch.isLight
                      ? "inset 0 0 0 1px rgba(15, 23, 42, 0.08)"
                      : undefined,
                  }}
                  aria-hidden="true"
                />
                <span className="pm-color-swatch-meta">
                  <strong>{swatch.name}</strong>
                  <small>{swatch.hex}</small>
                </span>
                {isSelected ? <Check size={14} aria-hidden="true" /> : null}
              </button>
            );
          })}
        </div>
      )}

      <div className="pm-color-input-row">
        <input
          type="color"
          aria-label="Pick primary color"
          value={
            isHexColor(primaryColor) ? primaryColor : activePreset.primaryColor
          }
          onChange={(event) => {
            const next = event.target.value.toUpperCase();
            setPrimaryDraft(next);
            setCustomPrimary(next);
            setPrimaryError("");
          }}
        />
        <input
          type="text"
          aria-label="Primary color hex code"
          aria-invalid={Boolean(primaryError)}
          aria-describedby={primaryError ? primaryErrorId : undefined}
          value={primaryDraft}
          onChange={(event) => {
            setPrimaryDraft(event.target.value);
            setPrimaryError("");
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              applyPrimaryHex();
            }
          }}
          placeholder={activePreset.primaryColor}
          spellCheck={false}
        />
        <button
          type="button"
          className={applyButtonClass}
          onClick={applyPrimaryHex}
          aria-label="Apply primary color"
        >
          Apply
        </button>
      </div>

      {primaryError ? (
        <p
          id={primaryErrorId}
          role="alert"
          className="pm-color-error"
          style={{ margin: 0 }}
        >
          {primaryError}
        </p>
      ) : null}
    </section>
  );

  const secondarySection = (
    <section
      className="pm-color-role-card"
      aria-label="Secondary Color"
    >
      <div className="pm-color-role-head">
        <div className="pm-color-role-meta">
          <strong>Secondary Color</strong>
          <small>
            Buttons, highlights &amp; charts · Default {activePreset.accent}
          </small>
        </div>
        <div className="pm-color-role-badges">
          <span className="pm-badge-pill">{secondaryColor}</span>
          {hasCustomSecondary ? (
            <button
              type="button"
              onClick={resetSecondary}
              className="pm-text-button"
              aria-label="Reset secondary color"
            >
              Reset
            </button>
          ) : null}
        </div>
      </div>

      {isCompact ? (
        <div
          className="pm-popover-color-grid"
          role="group"
          aria-label="Secondary accent presets"
          style={{ padding: 0 }}
        >
          {COLOR_SWATCH_PRESETS.map((swatch) => {
            const isSelected =
              secondaryColor.toUpperCase() === swatch.hex.toUpperCase();
            return (
              <button
                key={swatch.id}
                type="button"
                aria-pressed={isSelected}
                className={`pm-popover-color-chip${isSelected ? " is-selected" : ""}`}
                onClick={() => {
                  setCustomSecondary(swatch.hex);
                  setSecondaryDraft(swatch.hex);
                  setSecondaryError("");
                }}
              >
                <span
                  className="pm-popover-swatch-dot"
                  style={{
                    width: 14,
                    height: 14,
                    background: `linear-gradient(135deg, ${swatch.hex}, ${swatch.endHex})`,
                  }}
                  aria-hidden="true"
                />
                <span
                  style={{
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {swatch.name}
                </span>
              </button>
            );
          })}
        </div>
      ) : (
        <div
          className="pm-color-swatch-grid"
          role="group"
          aria-label="Secondary accent presets"
        >
          {COLOR_SWATCH_PRESETS.map((swatch) => {
            const isSelected =
              secondaryColor.toUpperCase() === swatch.hex.toUpperCase();
            return (
              <button
                key={swatch.id}
                type="button"
                aria-pressed={isSelected}
                className={`pm-color-swatch-card${isSelected ? " is-selected" : ""}`}
                onClick={() => {
                  setCustomSecondary(swatch.hex);
                  setSecondaryDraft(swatch.hex);
                  setSecondaryError("");
                }}
              >
                <span
                  className="pm-color-swatch-chip"
                  style={{
                    background: `linear-gradient(135deg, ${swatch.hex} 0%, ${swatch.endHex} 100%)`,
                  }}
                  aria-hidden="true"
                />
                <span className="pm-color-swatch-meta">
                  <strong>{swatch.name}</strong>
                  <small>{swatch.hex}</small>
                </span>
                {isSelected ? <Check size={14} aria-hidden="true" /> : null}
              </button>
            );
          })}
        </div>
      )}

      <div className="pm-color-input-row">
        <input
          type="color"
          aria-label="Pick secondary accent color"
          value={isHexColor(secondaryColor) ? secondaryColor : activePreset.accent}
          onChange={(event) => {
            const next = event.target.value.toUpperCase();
            setSecondaryDraft(next);
            setCustomSecondary(next);
            setSecondaryError("");
          }}
        />
        <input
          type="text"
          aria-label="Secondary color hex code"
          aria-invalid={Boolean(secondaryError)}
          aria-describedby={secondaryError ? secondaryErrorId : undefined}
          value={secondaryDraft}
          onChange={(event) => {
            setSecondaryDraft(event.target.value);
            setSecondaryError("");
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              applySecondaryHex();
            }
          }}
          placeholder={activePreset.accent}
          spellCheck={false}
        />
        <button
          type="button"
          className={applyButtonClass}
          onClick={applySecondaryHex}
          aria-label="Apply secondary color"
        >
          Apply
        </button>
      </div>

      {secondaryError ? (
        <p
          id={secondaryErrorId}
          role="alert"
          className="pm-color-error"
          style={{ margin: 0 }}
        >
          {secondaryError}
        </p>
      ) : null}
    </section>
  );

  return (
    <div className={`pm-dual-color-editor is-${variant}`}>
      {isCompact ? (
        <>
          <div
            className="pm-popover-color-tabs"
            role="tablist"
            aria-label="Color role"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeCompactTab === "primary"}
              className={`pm-popover-color-tab${activeCompactTab === "primary" ? " is-active" : ""}`}
              onClick={() => setActiveCompactTab("primary")}
            >
              <span
                className="pm-popover-swatch-dot"
                style={{ width: 10, height: 10, background: primaryColor }}
                aria-hidden="true"
              />
              <span>Primary</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeCompactTab === "secondary"}
              className={`pm-popover-color-tab${activeCompactTab === "secondary" ? " is-active" : ""}`}
              onClick={() => setActiveCompactTab("secondary")}
            >
              <span
                className="pm-popover-swatch-dot"
                style={{ width: 10, height: 10, background: secondaryColor }}
                aria-hidden="true"
              />
              <span>Secondary</span>
            </button>
          </div>

          <div className="pm-dual-color-grid is-compact">
            {activeCompactTab === "primary" ? primarySection : secondarySection}
          </div>

          {hasCustomPrimary || hasCustomSecondary ? (
            <div className="pm-dual-color-actions" style={{ justifyContent: "space-between" }}>
              <span style={{ fontSize: 11, color: "var(--pm-text-muted)" }}>
                {activePreset.name}: {primaryColor} / {secondaryColor}
              </span>
              <button
                type="button"
                className="pm-text-button"
                onClick={resetThemeColors}
              >
                Reset Theme Colors
              </button>
            </div>
          ) : null}
        </>
      ) : (
        <>
          <div className="pm-dual-color-grid">
            {primarySection}
            {secondarySection}
          </div>

          <div
            className="pm-dual-preview-card"
            aria-label="Live theme color preview"
          >
            <div className="pm-dual-preview-header">
              <strong>Live Preview · {activePreset.name}</strong>
              <div className="pm-color-role-badges">
                <span className="pm-badge-pill">
                  {effectiveIsLight ? "Light mode" : "Dark mode"}
                </span>
                <span className="pm-badge-pill">
                  Primary {primaryColor} · Secondary {secondaryColor}
                </span>
              </div>
            </div>
            <div className="pm-dual-preview-body">
              <span style={{ fontSize: 12.5, color: "var(--pm-text-secondary)" }}>
                Surface contrast, badge ink &amp; interactive accent preview
              </span>
              <div className="pm-dual-color-actions">
                <span className="pm-badge-pill">Highlighted Badge</span>
                <span
                  className="pm-primary-button pm-button-small"
                  style={{ pointerEvents: "none" }}
                >
                  Primary Action
                </span>
              </div>
            </div>
          </div>

          {hasCustomPrimary || hasCustomSecondary ? (
            <div className="pm-dual-color-actions" style={{ justifyContent: "flex-end" }}>
              <button
                type="button"
                className="pm-secondary-button pm-button-small"
                onClick={resetThemeColors}
              >
                Reset Theme Colors
              </button>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
