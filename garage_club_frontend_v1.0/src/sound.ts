import { CarRarity } from "./types";

const MUTE_KEY = "gc_sound_muted";

let audioCtx: AudioContext | null = null;
let muted = localStorage.getItem(MUTE_KEY) === "1";

interface TgHaptic {
  impactOccurred?: (style: "light" | "medium" | "heavy" | "rigid" | "soft") => void;
  notificationOccurred?: (type: "error" | "success" | "warning") => void;
  selectionChanged?: () => void;
}

function getHaptic(): TgHaptic | null {
  const w = window as unknown as {
    Telegram?: { WebApp?: { HapticFeedback?: TgHaptic } };
  };
  return w.Telegram?.WebApp?.HapticFeedback ?? null;
}

function getCtx(): AudioContext | null {
  if (muted) return null;
  if (typeof window === "undefined") return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    audioCtx = new Ctx();
  }
  if (audioCtx.state === "suspended") {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function isSoundMuted(): boolean {
  return muted;
}

export function toggleSoundMuted(): boolean {
  muted = !muted;
  localStorage.setItem(MUTE_KEY, muted ? "1" : "0");
  if (!muted) {
    playSubTabSwitch();
  }
  return muted;
}

function playTone(
  ctx: AudioContext,
  freq: number,
  startAt: number,
  duration: number,
  type: OscillatorType = "sine",
  peakGain = 0.08,
  endFreq?: number
) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, startAt);
  if (endFreq !== undefined) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), startAt + duration);
  }

  gain.gain.setValueAtTime(0.0001, startAt);
  gain.gain.exponentialRampToValueAtTime(peakGain, startAt + Math.min(0.015, duration * 0.25));
  gain.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(startAt);
  osc.stop(startAt + duration + 0.02);
}

export function playTabSwitch(): void {
  getHaptic()?.impactOccurred?.("light");
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  playTone(ctx, 520, now, 0.055, "triangle", 0.055, 680);
}

export function playSubTabSwitch(): void {
  getHaptic()?.selectionChanged?.();
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  playTone(ctx, 640, now, 0.04, "sine", 0.04, 760);
}

export function playCoin(): void {
  getHaptic()?.notificationOccurred?.("success");
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  playTone(ctx, 987.77, now, 0.09, "sine", 0.07); // B5
  playTone(ctx, 1318.51, now + 0.065, 0.16, "sine", 0.08); // E6
}

export function playWheelTick(): void {
  getHaptic()?.selectionChanged?.();
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  playTone(ctx, 900, now, 0.028, "triangle", 0.045, 420);
}

export function playWheelWin(isCar: boolean): void {
  getHaptic()?.notificationOccurred?.("success");
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  const notes = isCar ? [523.25, 659.25, 783.99, 1046.5, 1318.51] : [523.25, 659.25, 783.99, 1046.5];
  notes.forEach((n, i) => {
    playTone(ctx, n, now + i * 0.075, 0.24, "triangle", 0.08);
  });
}

export function playQuizCorrect(): void {
  getHaptic()?.impactOccurred?.("light");
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  playTone(ctx, 660, now, 0.07, "sine", 0.065);
  playTone(ctx, 880, now + 0.06, 0.12, "sine", 0.075);
}

export function playQuizWrong(): void {
  getHaptic()?.notificationOccurred?.("error");
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  playTone(ctx, 240, now, 0.14, "sawtooth", 0.055, 160);
  playTone(ctx, 170, now + 0.11, 0.18, "sawtooth", 0.05, 120);
}

/**
 * Plays a 1.7s rising tension sequence for container opening.
 * Returns a cancel callback in case the user skips early.
 */
export function playContainerOpening(): () => void {
  const timers: number[] = [];
  const steps = [0, 240, 460, 660, 840, 1000, 1140, 1270, 1390, 1500, 1600];

  steps.forEach((delay, idx) => {
    const id = window.setTimeout(() => {
      if (idx % 2 === 0) {
        getHaptic()?.impactOccurred?.(idx > 6 ? "medium" : "light");
      }
      const ctx = getCtx();
      if (!ctx) return;
      const now = ctx.currentTime;
      const baseFreq = 220 + idx * 52;
      playTone(ctx, baseFreq, now, 0.075, "triangle", 0.045 + idx * 0.004, baseFreq * 1.18);
    }, delay);
    timers.push(id);
  });

  return () => {
    timers.forEach((id) => window.clearTimeout(id));
  };
}

export function playContainerReveal(rarity: CarRarity): void {
  const isHigh = rarity === "Legendary" || rarity === "Mythic" || rarity === "Secret";
  const isMid = rarity === "Rare" || rarity === "Epic";

  getHaptic()?.impactOccurred?.(isHigh ? "heavy" : isMid ? "medium" : "light");
  if (isHigh) {
    window.setTimeout(() => getHaptic()?.notificationOccurred?.("success"), 120);
  }

  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime;

  // Punchy sub-impact
  playTone(ctx, isHigh ? 140 : 180, now, isHigh ? 0.35 : 0.18, "sine", isHigh ? 0.14 : 0.09, 45);

  if (rarity === "Secret") {
    const chord = [523.25, 659.25, 783.99, 987.77, 1174.66, 1567.98];
    chord.forEach((f, i) => {
      playTone(ctx, f, now + i * 0.055, 0.55, "triangle", 0.085);
      playTone(ctx, f * 2, now + i * 0.055 + 0.02, 0.35, "sine", 0.035);
    });
  } else if (rarity === "Mythic" || rarity === "Legendary") {
    const chord = [440, 554.37, 659.25, 880, 1108.73];
    chord.forEach((f, i) => {
      playTone(ctx, f, now + i * 0.06, 0.42, "triangle", 0.08);
    });
  } else if (isMid) {
    const chord = [440, 554.37, 659.25, 880];
    chord.forEach((f, i) => {
      playTone(ctx, f, now + i * 0.055, 0.28, "triangle", 0.07);
    });
  } else {
    playTone(ctx, 523.25, now + 0.03, 0.16, "triangle", 0.07);
    playTone(ctx, 659.25, now + 0.1, 0.22, "triangle", 0.07);
  }
}
