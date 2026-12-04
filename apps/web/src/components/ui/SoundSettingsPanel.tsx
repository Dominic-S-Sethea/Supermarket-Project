import { useState, type CSSProperties } from "react";
import { Check, Play, Volume2, VolumeX } from "lucide-react";
import { useTheme } from "../../theme/ThemeProvider";
import {
  SOUND_EVENT_CATALOG,
  SOUND_PACK_PRESETS,
  SOUND_PATCH_CATALOG,
  getSoundPlaybackStatus,
  previewSoundPatch,
  type SoundEventId,
  type SoundPatchId,
} from "../../utils/soundEngine";

const VOLUME_PRESETS = [0, 25, 50, 75, 100] as const;
const COOLDOWN_OPTIONS: Array<{ value: 0 | 150 | 300 | 600; label: string }> = [
  { value: 0, label: "Off" },
  { value: 150, label: "150 ms" },
  { value: 300, label: "300 ms" },
  { value: 600, label: "600 ms" },
];

export function SoundSettingsPanel() {
  const {
    soundSettings,
    updateSoundSettings,
    updateSoundEvent,
    applySoundPack,
    resetSoundSettings,
    toggleMuteSounds,
  } = useTheme();

  const [testingId, setTestingId] = useState<string | null>(null);
  const status = getSoundPlaybackStatus(soundSettings);

  const triggerPreview = (key: string, patch: SoundPatchId, volume?: number) => {
    previewSoundPatch(patch, volume);
    setTestingId(key);
    window.setTimeout(() => {
      setTestingId((cur) => (cur === key ? null : cur));
    }, 520);
  };

  return (
    <>
      <section className="pm-glass-panel pm-settings-card">
        <div className="pm-settings-card-header">
          <div>
            <h2>Master Audio &amp; Volume</h2>
            <p className="pm-setting-subtitle">
              Real-time synthesized Web Audio feedback with zero network latency.
            </p>
          </div>
          <span className={`pm-badge-pill${status.active ? "" : " is-muted"}`}>
            {status.active ? `Active · ${soundSettings.masterVolume}%` : status.reason}
          </span>
        </div>

        <div className="pm-setting-row">
          <div className="pm-setting-info">
            <strong>Sound Effects</strong>
            <small>Enable tactile and milestone audio cues across the workspace.</small>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={soundSettings.enabled}
            onClick={() =>
              updateSoundSettings({
                enabled: !soundSettings.enabled,
                muted: false,
              })
            }
            className={`pm-switch${soundSettings.enabled ? " is-on" : ""}`}
            aria-label="Enable sound effects"
          />
        </div>

        <div className="pm-sound-volume-panel">
          <div className="pm-sound-volume-header">
            <div className="pm-setting-info">
              <strong>Volume Level</strong>
              <small>Scales all action chimes, alerts, and AI cues uniformly.</small>
            </div>
            <div className="pm-inline-form">
              <span className="pm-sound-volume-readout">
                {soundSettings.muted ? "Muted" : `${soundSettings.masterVolume}%`}
              </span>
              <button
                type="button"
                className="pm-secondary-button pm-button-small"
                onClick={() =>
                  triggerPreview(
                    "master",
                    soundSettings.events.task_completed.patch === "none"
                      ? "crystal_rise"
                      : soundSettings.events.task_completed.patch,
                    soundSettings.muted ? 20 : soundSettings.masterVolume,
                  )
                }
              >
                <Play size={12} aria-hidden="true" />
                <span>{testingId === "master" ? "Playing…" : "Test Volume"}</span>
              </button>
            </div>
          </div>

          <div className="pm-sound-volume-bar">
            <button
              type="button"
              className={`pm-icon-button pm-sound-mute-btn${soundSettings.muted || soundSettings.masterVolume === 0 ? " is-muted" : ""}`}
              onClick={toggleMuteSounds}
              aria-label={soundSettings.muted ? "Unmute sound effects" : "Mute sound effects"}
              title={soundSettings.muted ? "Unmute" : "Mute"}
            >
              {soundSettings.muted || soundSettings.masterVolume === 0 ? (
                <VolumeX size={15} aria-hidden="true" />
              ) : (
                <Volume2 size={15} aria-hidden="true" />
              )}
            </button>

            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={soundSettings.muted ? 0 : soundSettings.masterVolume}
              aria-label="Master sound volume"
              className="pm-volume-slider"
              style={
                {
                  "--pm-vol-pct": `${soundSettings.muted ? 0 : soundSettings.masterVolume}%`,
                } as CSSProperties
              }
              onChange={(event) => {
                const nextVol = Number(event.target.value);
                updateSoundSettings({
                  masterVolume: nextVol,
                  muted: nextVol === 0,
                  enabled: nextVol > 0 ? true : soundSettings.enabled,
                });
              }}
              onPointerUp={() => {
                if (soundSettings.masterVolume > 0 && !soundSettings.muted) {
                  triggerPreview("slider", "soft_ding", soundSettings.masterVolume);
                }
              }}
            />

            <div className="pm-pill-group" role="group" aria-label="Quick volume presets">
              {VOLUME_PRESETS.map((vol) => {
                const isSelected = !soundSettings.muted && soundSettings.masterVolume === vol;
                return (
                  <button
                    key={vol}
                    type="button"
                    className={`pm-pill-option${isSelected ? " is-active" : ""}`}
                    onClick={() => {
                      updateSoundSettings({
                        masterVolume: vol,
                        muted: vol === 0,
                        enabled: vol > 0 ? true : soundSettings.enabled,
                      });
                      if (vol > 0) {
                        triggerPreview(`vol-${vol}`, "soft_ding", vol);
                      }
                    }}
                  >
                    {vol}%
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div>
          <div className="pm-setting-info" style={{ marginBottom: 10 }}>
            <strong>Acoustic Profile Presets</strong>
            <small>One-click curated sound palettes matched to focus styles.</small>
          </div>
          <div className="pm-sound-pack-grid">
            {SOUND_PACK_PRESETS.map((pack) => {
              const isSelected = soundSettings.pack === pack.id;
              return (
                <button
                  key={pack.id}
                  type="button"
                  aria-pressed={isSelected}
                  className={`pm-sound-pack-card${isSelected ? " is-selected" : ""}`}
                  onClick={() => {
                    applySoundPack(pack.id);
                    if (pack.enabled) {
                      triggerPreview(pack.id, pack.events.task_completed.patch);
                    }
                  }}
                >
                  <div>
                    <strong>{pack.name}</strong>
                    <small>{pack.description}</small>
                  </div>
                  {isSelected && <Check size={15} aria-hidden="true" />}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      <section className="pm-glass-panel pm-settings-card">
        <div className="pm-settings-card-header">
          <div>
            <h2>Action &amp; Event Sounds</h2>
            <p className="pm-setting-subtitle">
              Assign specific chimes or alerts to checkout completions, stock alerts, and edits.
            </p>
          </div>
          <button
            type="button"
            className="pm-secondary-button pm-button-small"
            onClick={() => {
              resetSoundSettings();
              triggerPreview("reset", "soft_ding");
            }}
          >
            Reset Sound Defaults
          </button>
        </div>

        <div className="pm-sound-event-list">
          {SOUND_EVENT_CATALOG.map((meta) => {
            const eventCfg = soundSettings.events[meta.id];
            const isTesting = testingId === meta.id;
            return (
              <div key={meta.id} className="pm-sound-event-row">
                <div className="pm-setting-info">
                  <div className="pm-sound-event-title-line">
                    <strong>{meta.label}</strong>
                    <span className="pm-sound-cat-tag">{meta.category}</span>
                  </div>
                  <small>{meta.triggerHint}</small>
                </div>

                <div className="pm-sound-event-controls">
                  <select
                    aria-label={`Sound for ${meta.label}`}
                    className="pm-setting-select"
                    value={eventCfg.patch}
                    onChange={(event) => {
                      const nextPatch = event.target.value as SoundPatchId;
                      updateSoundEvent(meta.id as SoundEventId, {
                        patch: nextPatch,
                        enabled: nextPatch !== "none",
                      });
                      if (nextPatch !== "none") {
                        triggerPreview(meta.id, nextPatch);
                      }
                    }}
                  >
                    {SOUND_PATCH_CATALOG.map((patchMeta) => (
                      <option key={patchMeta.id} value={patchMeta.id}>
                        {patchMeta.label}
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    className={`pm-secondary-button pm-button-small pm-sound-preview-btn${isTesting ? " is-playing" : ""}`}
                    disabled={eventCfg.patch === "none"}
                    onClick={() => triggerPreview(meta.id, eventCfg.patch)}
                    aria-label={`Preview ${meta.label} sound`}
                    title="Preview sound"
                  >
                    {isTesting ? (
                      <Volume2 size={12} aria-hidden="true" />
                    ) : (
                      <Play size={12} aria-hidden="true" />
                    )}
                    <span>{isTesting ? "Playing" : "Test"}</span>
                  </button>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={eventCfg.enabled}
                    onClick={() =>
                      updateSoundEvent(meta.id as SoundEventId, {
                        enabled: !eventCfg.enabled,
                      })
                    }
                    className={`pm-switch${eventCfg.enabled ? " is-on" : ""}`}
                    aria-label={`Toggle sound for ${meta.label}`}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section className="pm-glass-panel pm-settings-card">
        <div className="pm-settings-card-header">
          <div>
            <h2>Audio Behavior &amp; Safeguards</h2>
            <p className="pm-setting-subtitle">
              Production safeguards against repetitive audio spam, background tabs, and quiet hours.
            </p>
          </div>
        </div>

        <div className="pm-setting-row">
          <div className="pm-setting-info">
            <strong>Burst Cooldown (Debounce)</strong>
            <small>Prevents overlapping audio when editing layouts or undoing steps rapidly.</small>
          </div>
          <div className="pm-pill-group">
            {COOLDOWN_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                className={`pm-pill-option${soundSettings.cooldownMs === opt.value ? " is-active" : ""}`}
                onClick={() => updateSoundSettings({ cooldownMs: opt.value })}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="pm-setting-row">
          <div className="pm-setting-info">
            <strong>Play Only When Tab Is Focused</strong>
            <small>Suppresses cues when SupermarketOS is in a background tab.</small>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={soundSettings.onlyWhenFocused}
            onClick={() =>
              updateSoundSettings({ onlyWhenFocused: !soundSettings.onlyWhenFocused })
            }
            className={`pm-switch${soundSettings.onlyWhenFocused ? " is-on" : ""}`}
            aria-label="Toggle play only when tab is focused"
          />
        </div>

        <div className="pm-setting-row">
          <div className="pm-setting-info">
            <strong>Spatial Stereo Panning</strong>
            <small>Subtle left/right headphone panning matching workspace lanes &amp; Undo/Redo.</small>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={soundSettings.spatialPanning}
            onClick={() =>
              updateSoundSettings({ spatialPanning: !soundSettings.spatialPanning })
            }
            className={`pm-switch${soundSettings.spatialPanning ? " is-on" : ""}`}
            aria-label="Toggle spatial stereo panning"
          />
        </div>

        <div className="pm-setting-row">
          <div className="pm-setting-info">
            <strong>Soften Under Reduced Motion</strong>
            <small>Automatically lowers chime output gain when Reduced Motion mode is active.</small>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={soundSettings.respectReducedMotion}
            onClick={() =>
              updateSoundSettings({
                respectReducedMotion: !soundSettings.respectReducedMotion,
              })
            }
            className={`pm-switch${soundSettings.respectReducedMotion ? " is-on" : ""}`}
            aria-label="Toggle soften under reduced motion"
          />
        </div>

        <div className="pm-setting-row">
          <div className="pm-setting-info">
            <strong>Quiet Hours (Do Not Disturb)</strong>
            <small>Automatically silence notifications during scheduled deep-work or off hours.</small>
          </div>
          <div className="pm-inline-form">
            {soundSettings.quietHoursEnabled && (
              <>
                <input
                  type="time"
                  aria-label="Quiet hours start"
                  className="pm-setting-time-input"
                  value={soundSettings.quietHoursStart}
                  onChange={(e) =>
                    updateSoundSettings({ quietHoursStart: e.target.value })
                  }
                />
                <span style={{ color: "var(--pm-text-muted)", fontSize: 12 }}>to</span>
                <input
                  type="time"
                  aria-label="Quiet hours end"
                  className="pm-setting-time-input"
                  value={soundSettings.quietHoursEnd}
                  onChange={(e) =>
                    updateSoundSettings({ quietHoursEnd: e.target.value })
                  }
                />
              </>
            )}
            <button
              type="button"
              role="switch"
              aria-checked={soundSettings.quietHoursEnabled}
              onClick={() =>
                updateSoundSettings({
                  quietHoursEnabled: !soundSettings.quietHoursEnabled,
                })
              }
              className={`pm-switch${soundSettings.quietHoursEnabled ? " is-on" : ""}`}
              aria-label="Toggle quiet hours schedule"
            />
          </div>
        </div>
      </section>
    </>
  );
}
