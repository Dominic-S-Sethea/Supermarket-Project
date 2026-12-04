import { useEffect, useState } from "react";
import { Check, Monitor } from "lucide-react";
import { useDisplayResolution, useTheme } from "../../theme/ThemeProvider";

const DISMISSED_SIGNATURE_KEY = "pm-dismissed-resolution-recommendation-v1";

export interface ResolutionBannerProps {
  onOpenDisplaySettings?: () => void;
}

/**
 * Displays a non-blocking banner recommending the user match the UI resolution
 * when the detected display differs from the active target (default: 1920x1080 Full HD).
 */
export function ResolutionBanner({ onOpenDisplaySettings }: ResolutionBannerProps) {
  const { applyRecommendedResolution, displayResolution } = useTheme();
  const { resolutionRecommendation } = useDisplayResolution();

  const [dismissedSig, setDismissedSig] = useState<string>(() => {
    try {
      return window.sessionStorage.getItem(DISMISSED_SIGNATURE_KEY) || "";
    } catch {
      return "";
    }
  });
  const [appliedNotice, setAppliedNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!appliedNotice) return;
    const timer = window.setTimeout(() => setAppliedNotice(null), 2800);
    return () => window.clearTimeout(timer);
  }, [appliedNotice]);

  if (appliedNotice && !resolutionRecommendation) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="pm-resolution-banner is-confirmed"
      >
        <div className="pm-resolution-banner-copy">
          <span className="pm-resolution-banner-icon" aria-hidden="true">
            <Check size={14} />
          </span>
          <div>
            <strong>Display resolution updated</strong>
            <span>{appliedNotice}</span>
          </div>
        </div>
      </div>
    );
  }

  if (!resolutionRecommendation) {
    return null;
  }

  const signature = `${resolutionRecommendation.activeLabel}->${resolutionRecommendation.targetLabel}`;
  if (dismissedSig === signature) {
    return null;
  }

  const handleApply = () => {
    const label = resolutionRecommendation.targetLabel;
    applyRecommendedResolution();
    setAppliedNotice(`Workspace UI adapted to ${label}.`);
  };

  const handleOpenSettings = () => {
    if (onOpenDisplaySettings) {
      onOpenDisplaySettings();
    } else if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("smos:navigate-appearance"));
    }
  };

  const handleDismiss = () => {
    setDismissedSig(signature);
    try {
      window.sessionStorage.setItem(DISMISSED_SIGNATURE_KEY, signature);
    } catch {
      // Ignore storage quota / sandbox restrictions
    }
  };

  return (
    <aside
      role="status"
      aria-live="polite"
      aria-label="Screen resolution recommendation"
      className="pm-resolution-banner"
    >
      <div className="pm-resolution-banner-copy">
        <span className="pm-resolution-banner-icon" aria-hidden="true">
          <Monitor size={15} />
        </span>
        <div>
          <strong>
            Screen resolution detected: {resolutionRecommendation.detectedWidth} ×{" "}
            {resolutionRecommendation.detectedHeight}
          </strong>
          <span>
            {displayResolution === "1920x1080"
              ? `Default UI is optimized for 1920 × 1080 (Full HD). Recommend switching to ${resolutionRecommendation.targetLabel} to match your display.`
              : `Active UI is set to ${resolutionRecommendation.activeLabel}. Recommend switching to ${resolutionRecommendation.targetLabel} to match your display.`}
          </span>
        </div>
      </div>

      <div className="pm-resolution-banner-actions">
        <button
          type="button"
          className="pm-button pm-button-primary pm-button-small"
          onClick={handleApply}
        >
          Switch to {resolutionRecommendation.targetLabel}
        </button>
        <button
          type="button"
          className="pm-button pm-button-secondary pm-button-small"
          onClick={handleOpenSettings}
        >
          Display Settings
        </button>
        <button
          type="button"
          className="pm-button pm-button-quiet pm-button-small"
          onClick={handleDismiss}
          title="Dismiss resolution recommendation"
        >
          Keep current
        </button>
      </div>
    </aside>
  );
}
