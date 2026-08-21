// Short synthesized ticks/beeps for the voting timer — no audio assets needed.

let ctx: AudioContext | null = null;

function audio(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!ctx) {
    const AC = window.AudioContext ?? (window as any).webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
  }
  if (ctx.state === "suspended") void ctx.resume();
  return ctx;
}

function blip(freq: number, durationMs: number, gain: number): void {
  const ac = audio();
  if (!ac) return;
  const osc = ac.createOscillator();
  const g = ac.createGain();
  osc.type = "sine";
  osc.frequency.value = freq;
  g.gain.setValueAtTime(gain, ac.currentTime);
  g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + durationMs / 1000);
  osc.connect(g).connect(ac.destination);
  osc.start();
  osc.stop(ac.currentTime + durationMs / 1000);
}

/** A soft tick for each passing second. */
export function tick(): void {
  blip(880, 60, 0.06);
}

/** A final, more prominent chime when the timer hits zero. */
export function chime(): void {
  blip(660, 140, 0.12);
  setTimeout(() => blip(990, 200, 0.12), 130);
}

/**
 * Browsers only allow audio after a user gesture. Call this from a click so the
 * AudioContext is unlocked before the timer needs to make sound.
 */
export function primeAudio(): void {
  audio();
}
