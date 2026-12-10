export type NotificationSoundPreset = 'marimba' | 'glass' | 'droplet' | 'knock';

export interface SoundPresetOption {
  id: NotificationSoundPreset;
  label: string;
}

export const NOTIFICATION_SOUND_PRESETS: SoundPresetOption[] = [
  { id: 'marimba', label: 'ماریمبای نرم' },
  { id: 'glass', label: 'زنگ شیشه‌ای' },
  { id: 'droplet', label: 'قطره آب' },
  { id: 'knock', label: 'تقه کوتاه' },
];

export const DEFAULT_SOUND_PRESET: NotificationSoundPreset = 'marimba';

export function isValidSoundPreset(value: string | null): value is NotificationSoundPreset {
  return value === 'marimba' || value === 'glass' || value === 'droplet' || value === 'knock';
}

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new AudioCtx();
  }
  return sharedAudioCtx;
}

export function unlockNotificationAudio(): void {
  try {
    const ctx = getAudioContext();
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume();
    }
  } catch {
    // Ignore audio context restriction errors
  }
}

function playMarimba(ctx: AudioContext, now: number): void {
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(2400, now);
  filter.connect(ctx.destination);

  const notes = [
    { freq: 587.33, start: 0, duration: 0.22, gain: 0.16 }, // D5
    { freq: 783.99, start: 0.095, duration: 0.26, gain: 0.14 }, // G5
    { freq: 987.77, start: 0.19, duration: 0.36, gain: 0.15 }, // B5
  ];

  for (const n of notes) {
    const t0 = now + n.start;
    const osc = ctx.createOscillator();
    const overtone = ctx.createOscillator();
    const gain = ctx.createGain();
    const overtoneGain = ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(n.freq, t0);

    overtone.type = 'sine';
    overtone.frequency.setValueAtTime(n.freq * 2, t0);

    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(n.gain, t0 + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + n.duration);

    overtoneGain.gain.setValueAtTime(0.0001, t0);
    overtoneGain.gain.linearRampToValueAtTime(n.gain * 0.28, t0 + 0.006);
    overtoneGain.gain.exponentialRampToValueAtTime(0.0001, t0 + n.duration * 0.45);

    osc.connect(gain);
    overtone.connect(overtoneGain);
    overtoneGain.connect(gain);
    gain.connect(filter);

    osc.start(t0);
    overtone.start(t0);
    osc.stop(t0 + n.duration + 0.02);
    overtone.stop(t0 + n.duration + 0.02);
  }
}

function playGlass(ctx: AudioContext, now: number): void {
  const notes = [
    { freq: 659.25, start: 0, duration: 0.42, gain: 0.11 }, // E5
    { freq: 987.77, start: 0.07, duration: 0.48, gain: 0.1 }, // B5
    { freq: 1318.51, start: 0.14, duration: 0.56, gain: 0.085 }, // E6
  ];

  for (const n of notes) {
    const t0 = now + n.start;
    const osc = ctx.createOscillator();
    const harmonic = ctx.createOscillator();
    const gain = ctx.createGain();
    const hGain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(n.freq, t0);

    harmonic.type = 'sine';
    harmonic.frequency.setValueAtTime(n.freq * 2.756, t0); // bell-like partial

    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(n.gain, t0 + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + n.duration);

    hGain.gain.setValueAtTime(0.0001, t0);
    hGain.gain.linearRampToValueAtTime(n.gain * 0.16, t0 + 0.008);
    hGain.gain.exponentialRampToValueAtTime(0.0001, t0 + n.duration * 0.35);

    osc.connect(gain);
    harmonic.connect(hGain);
    hGain.connect(gain);
    gain.connect(ctx.destination);

    osc.start(t0);
    harmonic.start(t0);
    osc.stop(t0 + n.duration + 0.03);
    harmonic.stop(t0 + n.duration + 0.03);
  }
}

function playDroplet(ctx: AudioContext, now: number): void {
  const drops = [
    { start: 0, f0: 460, f1: 980, duration: 0.14, gain: 0.16 },
    { start: 0.13, f0: 620, f1: 1280, duration: 0.17, gain: 0.12 },
  ];

  for (const d of drops) {
    const t0 = now + d.start;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(d.f0, t0);
    osc.frequency.exponentialRampToValueAtTime(d.f1, t0 + d.duration * 0.72);

    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(d.gain, t0 + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + d.duration);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(t0);
    osc.stop(t0 + d.duration + 0.02);
  }
}

function playKnock(ctx: AudioContext, now: number): void {
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(750, now);
  filter.Q.setValueAtTime(2.2, now);
  filter.connect(ctx.destination);

  const taps = [
    { start: 0, f0: 360, f1: 210, duration: 0.085, gain: 0.28 },
    { start: 0.11, f0: 520, f1: 310, duration: 0.11, gain: 0.24 },
  ];

  for (const tap of taps) {
    const t0 = now + tap.start;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(tap.f0, t0);
    osc.frequency.exponentialRampToValueAtTime(tap.f1, t0 + tap.duration);

    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(tap.gain, t0 + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + tap.duration);

    osc.connect(gain);
    gain.connect(filter);

    osc.start(t0);
    osc.stop(t0 + tap.duration + 0.02);
  }
}

export async function playNotificationChime(
  preset: NotificationSoundPreset = DEFAULT_SOUND_PRESET,
): Promise<boolean> {
  try {
    const ctx = getAudioContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    const now = ctx.currentTime + 0.01;
    switch (preset) {
      case 'glass':
        playGlass(ctx, now);
        break;
      case 'droplet':
        playDroplet(ctx, now);
        break;
      case 'knock':
        playKnock(ctx, now);
        break;
      case 'marimba':
      default:
        playMarimba(ctx, now);
        break;
    }

    return true;
  } catch {
    return false;
  }
}
