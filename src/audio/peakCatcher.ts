/**
 * The last stage before the speakers. The limiter needs ~2 ms to react, so a
 * hard attack or pluck overshoots it, past full scale at worst. This curve is
 * exactly linear for everything the limiter has settled and bends only those
 * overshoots, so nothing can clip.
 */

/** Loudness given back after the limiter (+1 dB). */
export const MAKEUP_GAIN = 1.12;
/** Linear up to here... */
const KNEE = 0.8;
/** ...and never beyond this: 1 dB of room, as resampling in the device can overshoot
 * a little between samples. */
export const PEAK_CEILING = 0.89;
/** Input range the curve covers; a WaveShaperNode holds the end value outside. */
const RANGE = 4;

export function catchPeak(x: number): number {
  const a = Math.abs(x);
  if (a <= KNEE) return x;
  const room = PEAK_CEILING - KNEE;
  return Math.sign(x) * (KNEE + room * Math.tanh((a - KNEE) / room));
}

/** Gain into a WaveShaperNode (whose input spans only -1..1), and its curve. */
export function peakCatcher(points = 8193): { inputGain: number; curve: Float32Array<ArrayBuffer> } {
  const curve = new Float32Array(points);
  for (let i = 0; i < points; i++) curve[i] = catchPeak(((2 * i) / (points - 1) - 1) * RANGE);
  return { inputGain: MAKEUP_GAIN / RANGE, curve };
}
