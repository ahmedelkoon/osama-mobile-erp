// Lightweight, zero-dependency Web Audio API feedback sounds for ERP interactions

const SOUND_STORAGE_KEY = 'osama_erp_sounds_enabled';

let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!isSoundsEnabled()) return null;
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return null;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  } catch {
    return null;
  }
}

export function isSoundsEnabled(): boolean {
  try {
    const val = localStorage.getItem(SOUND_STORAGE_KEY);
    return val === null ? true : val === 'true';
  } catch {
    return true;
  }
}

export function setSoundsEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(SOUND_STORAGE_KEY, String(enabled));
  } catch {
    // ignore storage errors
  }
}

function playTone(
  ctx: AudioContext,
  freq: number,
  startOffset: number,
  duration: number,
  volume: number,
  type: OscillatorType = 'sine'
) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, ctx.currentTime + startOffset);

  gain.gain.setValueAtTime(0.0001, ctx.currentTime + startOffset);
  gain.gain.exponentialRampToValueAtTime(volume, ctx.currentTime + startOffset + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + startOffset + duration);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(ctx.currentTime + startOffset);
  osc.stop(ctx.currentTime + startOffset + duration + 0.02);
}

/** Gentle ascending chime for successful saves, sales, and confirmations */
export function playSuccessSound(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    playTone(ctx, 523.25, 0, 0.12, 0.06, 'sine');      // C5
    playTone(ctx, 659.25, 0.08, 0.18, 0.06, 'sine');   // E5
  } catch {
    // ignore
  }
}

/** Soft double-blip for warnings (e.g., max stock reached, validation notice) */
export function playWarningSound(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    playTone(ctx, 440, 0, 0.1, 0.055, 'triangle');     // A4
    playTone(ctx, 392, 0.13, 0.14, 0.05, 'triangle');  // G4
  } catch {
    // ignore
  }
}

/** Low subtle alert tone for errors and blocked actions */
export function playErrorSound(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    playTone(ctx, 293.66, 0, 0.13, 0.07, 'triangle');  // D4
    playTone(ctx, 220, 0.14, 0.22, 0.07, 'triangle');  // A3
  } catch {
    // ignore
  }
}

/** Very soft pop for neutral info notifications */
export function playInfoSound(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    playTone(ctx, 587.33, 0, 0.09, 0.04, 'sine');      // D5
  } catch {
    // ignore
  }
}

export function playToastSound(tone: 'success' | 'error' | 'warning' | 'info' = 'info'): void {
  if (tone === 'success') playSuccessSound();
  else if (tone === 'error') playErrorSound();
  else if (tone === 'warning') playWarningSound();
  else playInfoSound();
}
