export type SoundEventId =
  | "task_completed"
  | "task_blocked"
  | "task_moved"
  | "task_created"
  | "undo_redo"
  | "ai_reply"
  | "automation_event"
  | "error_alert";

export type SoundPatchId =
  | "crystal_rise"
  | "harmonic_triad"
  | "victory_fanfare"
  | "muted_alert"
  | "amber_caution"
  | "urgent_sonar"
  | "glass_snap"
  | "soft_ding"
  | "marimba_tap"
  | "reverse_swoop"
  | "forward_flick"
  | "ambient_shimmer"
  | "telemetry_ping"
  | "soft_thud"
  | "subtle_tick"
  | "none";

export type SoundProfilePackId =
  | "liquid-glass"
  | "warm-marimba"
  | "minimal-focus"
  | "silent";

export interface SoundEventSetting {
  enabled: boolean;
  patch: SoundPatchId;
}

export interface SoundSettings {
  enabled: boolean;
  muted: boolean;
  masterVolume: number;
  pack: SoundProfilePackId;
  cooldownMs: 0 | 150 | 300 | 600;
  onlyWhenFocused: boolean;
  respectReducedMotion: boolean;
  quietHoursEnabled: boolean;
  quietHoursStart: string;
  quietHoursEnd: string;
  spatialPanning: boolean;
  events: Record<SoundEventId, SoundEventSetting>;
}

export interface SoundPatchMeta {
  id: SoundPatchId;
  label: string;
  character: string;
}

export interface SoundEventMeta {
  id: SoundEventId;
  label: string;
  triggerHint: string;
  category: "Workflow" | "Editing" | "System";
}

export const SOUND_PATCH_CATALOG: SoundPatchMeta[] = [
  { id: "crystal_rise", label: "Crystal Rise Chord", character: "Bright ascending chime" },
  { id: "harmonic_triad", label: "Warm Harmonic Triad", character: "Smooth sustained chord" },
  { id: "victory_fanfare", label: "Achievement Fanfare", character: "Celebratory 4-note lift" },
  { id: "glass_snap", label: "Liquid Glass Lock", character: "Crisp resonant card drop" },
  { id: "soft_ding", label: "Soft Bell Ding", character: "Minimal glassy confirmation" },
  { id: "marimba_tap", label: "Warm Marimba Tap", character: "Gentle wooden mallet tone" },
  { id: "muted_alert", label: "Muted Low Dual-Tone", character: "Calm downward alert cue" },
  { id: "amber_caution", label: "Amber Double Chime", character: "Attention warning pulse" },
  { id: "urgent_sonar", label: "Blocker Sonar Ping", character: "Clear high-contrast radar alert" },
  { id: "reverse_swoop", label: "Reverse Air Swoop", character: "Tactile undo/redo sweep" },
  { id: "forward_flick", label: "Forward Light Flick", character: "Crisp step-forward accent" },
  { id: "ambient_shimmer", label: "Ambient Fifth Shimmer", character: "Airy AI reply resonance" },
  { id: "telemetry_ping", label: "Telemetry Ping", character: "Studio execution chime" },
  { id: "soft_thud", label: "Warm Muffled Thud", character: "Non-jarring error cue" },
  { id: "subtle_tick", label: "Minimal Crisp Tick", character: "Quiet tactile click" },
  { id: "none", label: "Muted / None", character: "No audio for this action" },
];

export const SOUND_EVENT_CATALOG: SoundEventMeta[] = [
  {
    id: "task_completed",
    label: "Sale / Task Completed",
    triggerHint: "Completing checkout, closing an order, or finishing a workflow",
    category: "Workflow",
  },
  {
    id: "task_blocked",
    label: "Item Blocked / Flagged",
    triggerHint: "Flagging a shrink/stockout item or blocking an operational step",
    category: "Workflow",
  },
  {
    id: "task_moved",
    label: "Status Updated / Switched",
    triggerHint: "Moving workflow items or switching operational lanes",
    category: "Workflow",
  },
  {
    id: "task_created",
    label: "Item Added / Saved",
    triggerHint: "Adding a SKU to cart, saving supplier info, or creating a record",
    category: "Editing",
  },
  {
    id: "undo_redo",
    label: "Undo / Redo (Ctrl+Z)",
    triggerHint: "Reverting or reapplying recent workspace actions",
    category: "Editing",
  },
  {
    id: "ai_reply",
    label: "AI Copilot Reply",
    triggerHint: "When the Store AI Copilot finishes generating an answer or report",
    category: "System",
  },
  {
    id: "automation_event",
    label: "Sync / Diagnostic Gate",
    triggerHint: "Completing forecast runs, CSV exports, or diagnostic health checks",
    category: "System",
  },
  {
    id: "error_alert",
    label: "Validation / Error Alert",
    triggerHint: "When an action fails or requires input attention",
    category: "System",
  },
];

export interface SoundPackDefinition {
  id: SoundProfilePackId;
  name: string;
  description: string;
  enabled: boolean;
  events: Record<SoundEventId, SoundEventSetting>;
}

export const SOUND_PACK_PRESETS: SoundPackDefinition[] = [
  {
    id: "liquid-glass",
    name: "Liquid Glass Chimes",
    description: "Warm crystalline harmonics balanced for calm clarity.",
    enabled: true,
    events: {
      task_completed: { enabled: true, patch: "crystal_rise" },
      task_blocked: { enabled: true, patch: "muted_alert" },
      task_moved: { enabled: true, patch: "glass_snap" },
      task_created: { enabled: true, patch: "soft_ding" },
      undo_redo: { enabled: true, patch: "reverse_swoop" },
      ai_reply: { enabled: true, patch: "ambient_shimmer" },
      automation_event: { enabled: true, patch: "telemetry_ping" },
      error_alert: { enabled: true, patch: "soft_thud" },
    },
  },
  {
    id: "warm-marimba",
    name: "Warm Marimba",
    description: "Organic acoustic mallet notes with soft harmonic tails.",
    enabled: true,
    events: {
      task_completed: { enabled: true, patch: "victory_fanfare" },
      task_blocked: { enabled: true, patch: "amber_caution" },
      task_moved: { enabled: true, patch: "marimba_tap" },
      task_created: { enabled: true, patch: "harmonic_triad" },
      undo_redo: { enabled: true, patch: "forward_flick" },
      ai_reply: { enabled: true, patch: "soft_ding" },
      automation_event: { enabled: true, patch: "marimba_tap" },
      error_alert: { enabled: true, patch: "soft_thud" },
    },
  },
  {
    id: "minimal-focus",
    name: "Minimal Focus",
    description: "Low-key tactile clicks only for critical completion & blockers.",
    enabled: true,
    events: {
      task_completed: { enabled: true, patch: "soft_ding" },
      task_blocked: { enabled: true, patch: "urgent_sonar" },
      task_moved: { enabled: true, patch: "subtle_tick" },
      task_created: { enabled: false, patch: "subtle_tick" },
      undo_redo: { enabled: true, patch: "subtle_tick" },
      ai_reply: { enabled: false, patch: "ambient_shimmer" },
      automation_event: { enabled: true, patch: "subtle_tick" },
      error_alert: { enabled: true, patch: "soft_thud" },
    },
  },
  {
    id: "silent",
    name: "Focus Silent",
    description: "Mutes all sound feedback without resetting custom mappings.",
    enabled: false,
    events: {
      task_completed: { enabled: true, patch: "crystal_rise" },
      task_blocked: { enabled: true, patch: "muted_alert" },
      task_moved: { enabled: true, patch: "glass_snap" },
      task_created: { enabled: true, patch: "soft_ding" },
      undo_redo: { enabled: true, patch: "reverse_swoop" },
      ai_reply: { enabled: true, patch: "ambient_shimmer" },
      automation_event: { enabled: true, patch: "telemetry_ping" },
      error_alert: { enabled: true, patch: "soft_thud" },
    },
  },
];

export const DEFAULT_SOUND_SETTINGS: SoundSettings = {
  enabled: true,
  muted: false,
  masterVolume: 65,
  pack: "liquid-glass",
  cooldownMs: 150,
  onlyWhenFocused: true,
  respectReducedMotion: true,
  quietHoursEnabled: false,
  quietHoursStart: "22:00",
  quietHoursEnd: "08:00",
  spatialPanning: true,
  events: { ...SOUND_PACK_PRESETS[0]!.events },
};

const VALID_PATCHES = new Set<SoundPatchId>(SOUND_PATCH_CATALOG.map((p) => p.id));
const VALID_PACKS = new Set<SoundProfilePackId>(SOUND_PACK_PRESETS.map((p) => p.id));
const VALID_COOLDOWNS = new Set<number>([0, 150, 300, 600]);
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function sanitizeSoundSettings(raw: unknown): SoundSettings {
  if (!raw || typeof raw !== "object") return DEFAULT_SOUND_SETTINGS;
  const candidate = raw as Partial<SoundSettings>;

  const masterVolume =
    typeof candidate.masterVolume === "number" && Number.isFinite(candidate.masterVolume)
      ? Math.max(0, Math.min(100, Math.round(candidate.masterVolume)))
      : DEFAULT_SOUND_SETTINGS.masterVolume;

  const pack: SoundProfilePackId =
    candidate.pack && VALID_PACKS.has(candidate.pack)
      ? candidate.pack
      : DEFAULT_SOUND_SETTINGS.pack;

  const cooldownMs =
    typeof candidate.cooldownMs === "number" && VALID_COOLDOWNS.has(candidate.cooldownMs)
      ? (candidate.cooldownMs as SoundSettings["cooldownMs"])
      : DEFAULT_SOUND_SETTINGS.cooldownMs;

  const events = { ...DEFAULT_SOUND_SETTINGS.events };
  if (candidate.events && typeof candidate.events === "object") {
    for (const meta of SOUND_EVENT_CATALOG) {
      const entry = (candidate.events as Record<string, Partial<SoundEventSetting> | undefined>)[
        meta.id
      ];
      if (entry && typeof entry === "object") {
        events[meta.id] = {
          enabled:
            typeof entry.enabled === "boolean"
              ? entry.enabled
              : DEFAULT_SOUND_SETTINGS.events[meta.id].enabled,
          patch:
            entry.patch && VALID_PATCHES.has(entry.patch)
              ? entry.patch
              : DEFAULT_SOUND_SETTINGS.events[meta.id].patch,
        };
      }
    }
  }

  return {
    enabled:
      typeof candidate.enabled === "boolean"
        ? candidate.enabled
        : DEFAULT_SOUND_SETTINGS.enabled,
    muted:
      typeof candidate.muted === "boolean"
        ? candidate.muted
        : DEFAULT_SOUND_SETTINGS.muted,
    masterVolume,
    pack,
    cooldownMs,
    onlyWhenFocused:
      typeof candidate.onlyWhenFocused === "boolean"
        ? candidate.onlyWhenFocused
        : DEFAULT_SOUND_SETTINGS.onlyWhenFocused,
    respectReducedMotion:
      typeof candidate.respectReducedMotion === "boolean"
        ? candidate.respectReducedMotion
        : DEFAULT_SOUND_SETTINGS.respectReducedMotion,
    quietHoursEnabled:
      typeof candidate.quietHoursEnabled === "boolean"
        ? candidate.quietHoursEnabled
        : DEFAULT_SOUND_SETTINGS.quietHoursEnabled,
    quietHoursStart:
      typeof candidate.quietHoursStart === "string" && TIME_RE.test(candidate.quietHoursStart)
        ? candidate.quietHoursStart
        : DEFAULT_SOUND_SETTINGS.quietHoursStart,
    quietHoursEnd:
      typeof candidate.quietHoursEnd === "string" && TIME_RE.test(candidate.quietHoursEnd)
        ? candidate.quietHoursEnd
        : DEFAULT_SOUND_SETTINGS.quietHoursEnd,
    spatialPanning:
      typeof candidate.spatialPanning === "boolean"
        ? candidate.spatialPanning
        : DEFAULT_SOUND_SETTINGS.spatialPanning,
    events,
  };
}

function parseMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map((part) => Number.parseInt(part, 10));
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

/** Supports overnight ranges such as 22:00 to 08:00 cleanly. */
export function isWithinQuietHours(
  start: string,
  end: string,
  now: Date = new Date(),
): boolean {
  const startMin = parseMinutes(start);
  const endMin = parseMinutes(end);
  if (startMin === endMin) return false;
  const currentMin = now.getHours() * 60 + now.getMinutes();
  if (startMin < endMin) {
    return currentMin >= startMin && currentMin < endMin;
  }
  return currentMin >= startMin || currentMin < endMin;
}

let activeSettings: SoundSettings = DEFAULT_SOUND_SETTINGS;
let activeMotionSpeed = "balanced";
let sharedAudioCtx: AudioContext | null = null;
let unlockAttached = false;
const lastPlayedTimestamps = new Map<string, number>();

function getAudioContextConstructor():
  | (new () => AudioContext)
  | undefined {
  if (typeof window === "undefined") return undefined;
  return (
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: new () => AudioContext })
      .webkitAudioContext
  );
}

function ensureAudioContext(): AudioContext | null {
  const Ctor = getAudioContextConstructor();
  if (!Ctor) return null;
  if (!sharedAudioCtx) {
    try {
      sharedAudioCtx = new Ctor();
    } catch {
      return null;
    }
  }
  if (sharedAudioCtx.state === "suspended") {
    void sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

function attachUnlockListeners() {
  if (unlockAttached || typeof window === "undefined") return;
  unlockAttached = true;
  const detach = () => {
    window.removeEventListener("pointerdown", unlock);
    window.removeEventListener("keydown", unlock);
    unlockAttached = false;
  };
  const unlock = () => {
    if (sharedAudioCtx) {
      if (sharedAudioCtx.state === "suspended") {
        void sharedAudioCtx.resume().then(() => {
          if (sharedAudioCtx?.state === "running") {
            detach();
          }
        }).catch(() => {});
      } else if (sharedAudioCtx.state === "running") {
        detach();
      }
    }
  };
  window.addEventListener("pointerdown", unlock, { passive: true });
  window.addEventListener("keydown", unlock, { passive: true });
}

export function syncSoundSettings(
  settings: SoundSettings,
  motionSpeed: string = activeMotionSpeed,
) {
  activeSettings = settings;
  activeMotionSpeed = motionSpeed;
  attachUnlockListeners();
}

export function getSoundPlaybackStatus(
  settings: SoundSettings = activeSettings,
): { active: boolean; reason: string | null } {
  if (!settings.enabled || settings.pack === "silent") {
    return { active: false, reason: "Audio Disabled" };
  }
  if (settings.muted) {
    return { active: false, reason: "Muted" };
  }
  if (settings.masterVolume <= 0) {
    return { active: false, reason: "Volume 0%" };
  }
  if (
    settings.quietHoursEnabled &&
    isWithinQuietHours(settings.quietHoursStart, settings.quietHoursEnd)
  ) {
    return { active: false, reason: "Quiet Hours Active" };
  }
  return { active: true, reason: null };
}

interface ToneStep {
  freq: number;
  endFreq?: number;
  delay?: number;
  duration: number;
  gain?: number;
  type?: OscillatorType;
}

function createDestinationChain(
  ctx: AudioContext,
  gainScalar: number,
  pan: number,
): AudioNode {
  const masterGain = ctx.createGain();
  masterGain.gain.value = Math.max(0.0001, Math.min(0.65, gainScalar * 0.42));

  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.value = 5400;
  filter.Q.value = 0.7;

  masterGain.connect(filter);
  if (typeof ctx.createStereoPanner === "function" && Math.abs(pan) > 0.01) {
    const panner = ctx.createStereoPanner();
    panner.pan.value = Math.max(-0.75, Math.min(0.75, pan));
    filter.connect(panner);
    panner.connect(ctx.destination);
  } else {
    filter.connect(ctx.destination);
  }
  return masterGain;
}

function scheduleTone(
  ctx: AudioContext,
  destination: AudioNode,
  baseTime: number,
  step: ToneStep,
) {
  const start = baseTime + (step.delay ?? 0);
  const stop = start + step.duration;
  const osc = ctx.createOscillator();
  const env = ctx.createGain();
  const peak = Math.max(0.001, step.gain ?? 0.35);

  osc.type = step.type ?? "sine";
  osc.frequency.setValueAtTime(step.freq, start);
  if (step.endFreq && step.endFreq !== step.freq) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(30, step.endFreq), stop);
  }

  env.gain.setValueAtTime(0.0001, start);
  env.gain.linearRampToValueAtTime(peak, start + Math.min(0.014, step.duration * 0.25));
  env.gain.exponentialRampToValueAtTime(0.0001, stop);

  osc.connect(env);
  env.connect(destination);
  osc.start(start);
  osc.stop(stop + 0.02);
}

function renderPatch(
  patch: SoundPatchId,
  volume01: number,
  pan: number,
  direction?: "undo" | "redo",
): boolean {
  if (patch === "none" || volume01 <= 0) return false;
  const ctx = ensureAudioContext();
  if (!ctx) return false;

  try {
    const dest = createDestinationChain(ctx, volume01, pan);
    const now = ctx.currentTime + 0.006;

    switch (patch) {
      case "crystal_rise":
        scheduleTone(ctx, dest, now, { freq: 523.25, duration: 0.16, gain: 0.28, type: "sine" });
        scheduleTone(ctx, dest, now, { freq: 659.25, delay: 0.055, duration: 0.18, gain: 0.28, type: "sine" });
        scheduleTone(ctx, dest, now, { freq: 783.99, delay: 0.11, duration: 0.22, gain: 0.26, type: "triangle" });
        scheduleTone(ctx, dest, now, { freq: 1046.5, delay: 0.165, duration: 0.34, gain: 0.22, type: "sine" });
        break;
      case "harmonic_triad":
        scheduleTone(ctx, dest, now, { freq: 349.23, duration: 0.36, gain: 0.26, type: "sine" });
        scheduleTone(ctx, dest, now, { freq: 440.0, delay: 0.04, duration: 0.34, gain: 0.24, type: "triangle" });
        scheduleTone(ctx, dest, now, { freq: 523.25, delay: 0.08, duration: 0.38, gain: 0.22, type: "sine" });
        break;
      case "victory_fanfare":
        scheduleTone(ctx, dest, now, { freq: 392.0, duration: 0.14, gain: 0.28, type: "triangle" });
        scheduleTone(ctx, dest, now, { freq: 493.88, delay: 0.06, duration: 0.14, gain: 0.28, type: "triangle" });
        scheduleTone(ctx, dest, now, { freq: 587.33, delay: 0.12, duration: 0.16, gain: 0.28, type: "sine" });
        scheduleTone(ctx, dest, now, { freq: 783.99, delay: 0.18, duration: 0.38, gain: 0.3, type: "sine" });
        break;
      case "glass_snap":
        scheduleTone(ctx, dest, now, { freq: 540, endFreq: 860, duration: 0.075, gain: 0.34, type: "sine" });
        scheduleTone(ctx, dest, now, { freq: 1120, delay: 0.015, duration: 0.08, gain: 0.16, type: "triangle" });
        break;
      case "soft_ding":
        scheduleTone(ctx, dest, now, { freq: 880, duration: 0.22, gain: 0.28, type: "sine" });
        scheduleTone(ctx, dest, now, { freq: 1760, duration: 0.12, gain: 0.1, type: "sine" });
        break;
      case "marimba_tap":
        scheduleTone(ctx, dest, now, { freq: 329.63, endFreq: 326, duration: 0.16, gain: 0.4, type: "triangle" });
        scheduleTone(ctx, dest, now, { freq: 659.25, duration: 0.06, gain: 0.14, type: "sine" });
        break;
      case "muted_alert":
        scheduleTone(ctx, dest, now, { freq: 329.63, duration: 0.14, gain: 0.34, type: "triangle" });
        scheduleTone(ctx, dest, now, { freq: 246.94, delay: 0.11, duration: 0.24, gain: 0.36, type: "sine" });
        break;
      case "amber_caution":
        scheduleTone(ctx, dest, now, { freq: 415.3, duration: 0.11, gain: 0.3, type: "triangle" });
        scheduleTone(ctx, dest, now, { freq: 392.0, delay: 0.13, duration: 0.18, gain: 0.28, type: "triangle" });
        break;
      case "urgent_sonar":
        scheduleTone(ctx, dest, now, { freq: 622.25, duration: 0.11, gain: 0.3, type: "sine" });
        scheduleTone(ctx, dest, now, { freq: 440.0, delay: 0.12, duration: 0.24, gain: 0.32, type: "triangle" });
        break;
      case "reverse_swoop":
        if (direction === "redo") {
          scheduleTone(ctx, dest, now, { freq: 360, endFreq: 690, duration: 0.11, gain: 0.32, type: "sine" });
        } else {
          scheduleTone(ctx, dest, now, { freq: 660, endFreq: 320, duration: 0.12, gain: 0.32, type: "sine" });
        }
        break;
      case "forward_flick":
        scheduleTone(ctx, dest, now, { freq: 420, endFreq: 740, duration: 0.1, gain: 0.3, type: "triangle" });
        break;
      case "ambient_shimmer":
        scheduleTone(ctx, dest, now, { freq: 523.25, duration: 0.28, gain: 0.22, type: "sine" });
        scheduleTone(ctx, dest, now, { freq: 783.99, delay: 0.045, duration: 0.32, gain: 0.2, type: "sine" });
        break;
      case "telemetry_ping":
        scheduleTone(ctx, dest, now, { freq: 740, duration: 0.08, gain: 0.25, type: "sine" });
        scheduleTone(ctx, dest, now, { freq: 987.77, delay: 0.065, duration: 0.15, gain: 0.24, type: "sine" });
        break;
      case "soft_thud":
        scheduleTone(ctx, dest, now, { freq: 185, endFreq: 82, duration: 0.16, gain: 0.44, type: "sine" });
        break;
      case "subtle_tick":
        scheduleTone(ctx, dest, now, { freq: 1180, endFreq: 720, duration: 0.032, gain: 0.2, type: "triangle" });
        break;
      default:
        return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function playSoundEvent(
  eventId: SoundEventId,
  options?: {
    pan?: number;
    direction?: "undo" | "redo";
    bypassGates?: boolean;
  },
): boolean {
  const status = getSoundPlaybackStatus();
  if (!status.active && !options?.bypassGates) return false;

  const eventSetting = activeSettings.events[eventId];
  if (!eventSetting || (!eventSetting.enabled && !options?.bypassGates)) return false;
  if (eventSetting.patch === "none") return false;

  if (!options?.bypassGates) {
    if (
      activeSettings.onlyWhenFocused &&
      typeof document !== "undefined" &&
      document.visibilityState !== "visible"
    ) {
      return false;
    }

    if (activeSettings.cooldownMs > 0) {
      const nowMs = performance.now();
      const prev = lastPlayedTimestamps.get(eventId) ?? 0;
      if (nowMs - prev < activeSettings.cooldownMs) {
        return false;
      }
      lastPlayedTimestamps.set(eventId, nowMs);
    }
  }

  let vol = Math.max(0, Math.min(1, activeSettings.masterVolume / 100));
  if (
    !options?.bypassGates &&
    activeSettings.respectReducedMotion &&
    activeMotionSpeed === "reduced"
  ) {
    vol *= 0.45;
  }

  const pan = activeSettings.spatialPanning ? options?.pan ?? 0 : 0;
  return renderPatch(eventSetting.patch, vol, pan, options?.direction);
}

export function previewSoundPatch(
  patch: SoundPatchId,
  masterVolumeOverride?: number,
  pan: number = 0,
): boolean {
  const rawVol =
    typeof masterVolumeOverride === "number"
      ? masterVolumeOverride
      : activeSettings.masterVolume;
  const vol = Math.max(0.08, Math.min(1, rawVol / 100));
  return renderPatch(patch, rawVol <= 0 ? 0.08 : vol, pan);
}
