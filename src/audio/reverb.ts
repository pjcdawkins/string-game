/**
 * Synthesized room reverb: the impulse response the engine's convolver plays.
 * Pure TypeScript, no Web Audio / DOM dependencies, so it can be unit-tested
 * in Node. The numbers are choices for a warm, furnished room, not
 * measurements of one: see "Room reverb" in MODEL_NOTES.md.
 */
import { OnePoleLP } from "./dsp/filters";

/** Seconds to fall 60 dB, per band (`below` = the band's upper edge, Hz).
 * Treble goes first, as air and soft surfaces absorb it more; the lows and mids
 * ring on, which is what makes the room sound warm. */
const DECAY = [
  { below: 900, t60: 1.65 },
  { below: 2200, t60: 1.1 },
  { below: Infinity, t60: 0.35 },
];
/** Fade-in, so the start neither clicks nor doubles the direct sound. */
const FADE_IN_SECONDS = 0.01;

/**
 * One channel of the response: white noise split into bands that decay at
 * their own rates. The bands sum back to the noise, so the tail starts white
 * and darkens as it fades. Call once per channel for decorrelated stereo.
 */
export function roomImpulse(sampleRate: number): Float32Array<ArrayBuffer> {
  // Ends when the slowest band is 60 dB down.
  const out = new Float32Array(Math.round(Math.max(...DECAY.map((b) => b.t60)) * sampleRate));
  const fadeIn = Math.round(FADE_IN_SECONDS * sampleRate);
  const bands = DECAY.map(({ below, t60 }) => {
    // Two one-poles in a row (12 dB/octave), so that little of a slow band's
    // tail leaks into the faster one above it.
    const lowpass = [new OnePoleLP(), new OnePoleLP()];
    for (const lp of lowpass) {
      lp.a = Math.exp((-2 * Math.PI * below) / sampleRate); // 0 = open, for the top band
      lp.gain = 1;
    }
    return { lowpass, level: 1, fall: 10 ** (-3 / (t60 * sampleRate)) };
  });
  for (let i = 0; i < out.length; i++) {
    const noise = Math.random() * 2 - 1;
    let below = 0; // the noise under the current band
    let sum = 0;
    for (const b of bands) {
      const y = b.lowpass[1].process(b.lowpass[0].process(noise));
      sum += (y - below) * b.level;
      below = y;
      b.level *= b.fall;
    }
    out[i] = sum * Math.min(1, i / fadeIn);
  }
  return out;
}
