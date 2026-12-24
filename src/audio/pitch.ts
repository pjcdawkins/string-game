/**
 * Compact YIN pitch detector running on the AnalyserNode's time-domain
 * buffer. Used for the HUD tuner readout, so the "measured" pitch is
 * honest — it comes from the actual audio output.
 */

/** Normalised difference below which a dip counts as a period at all. */
const THRESHOLD = 0.15;
/** How much deeper the dip at twice the period must be to be believed instead. */
const OCTAVE_MARGIN = 0.02;

const BUF = new Float32Array(2048);

/** A little below the lowest note, a cello's open C (65.2 Hz). */
const LOWEST_HZ = 60;

export function detectPitch(analyser: AnalyserNode, sampleRate: number): number {
  analyser.getFloatTimeDomainData(BUF);
  let energy = 0;
  for (let i = 0; i < BUF.length; i++) energy += BUF[i] * BUF[i];
  if (energy / BUF.length < 1e-7) return 0;

  const minLag = Math.floor(sampleRate / 2200);
  const maxLag = Math.floor(sampleRate / LOWEST_HZ);
  const n = BUF.length;
  const d = new Float32Array(maxLag + 2);
  for (let tau = 1; tau <= maxLag + 1; tau++) {
    let acc = 0;
    for (let i = 0; i + tau < n; i++) {
      const diff = BUF[i] - BUF[i + tau];
      acc += diff * diff;
    }
    d[tau] = acc;
  }
  // cumulative-mean normalised difference
  const cmndf = new Float32Array(maxLag + 2);
  cmndf[0] = 1;
  let runningSum = 0;
  for (let tau = 1; tau <= maxLag + 1; tau++) {
    runningSum += d[tau];
    cmndf[tau] = runningSum > 0 ? (d[tau] * tau) / runningSum : 1;
  }
  // Every dip, with its position and depth interpolated between samples (a high
  // note's period is a few dozen samples, too coarse to compare depths raw).
  const dips: { tau: number; depth: number }[] = [];
  for (let tau = minLag; tau <= maxLag; tau++) {
    const [a, b, c] = [cmndf[tau - 1], cmndf[tau], cmndf[tau + 1]];
    if (b >= THRESHOLD || b > a || b >= c) continue;
    const shift = (0.5 * (a - c)) / (a - 2 * b + c);
    const depth = b - 0.25 * (a - c) * shift;
    dips.push({ tau: tau + shift, depth });
  }
  // Take the first dip, unless the one at twice its period is clearly deeper: a
  // note whose odd harmonics fall between the body's resonances (G#3 and A3 do)
  // almost repeats after half a period too, and would read an octave high.
  const dip = dips.find(
    (d) => !dips.some((e) => Math.abs(e.tau / d.tau - 2) < 0.08 && e.depth < d.depth - OCTAVE_MARGIN)
  );
  return dip ? sampleRate / dip.tau : 0;
}
