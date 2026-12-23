/**
 * Compact YIN pitch detector running on the AnalyserNode's time-domain
 * buffer. Used for the HUD tuner readout, so the "measured" pitch is
 * honest — it comes from the actual audio output.
 */

/** Normalised difference below which a dip counts as a period at all. */
const THRESHOLD = 0.15;
/** How much shallower than the deepest dip the chosen one may be: strict for the
 * low readings that may be the octave of a note whose fundamental the body
 * swallows (below ~250 Hz, so read below ~500), lenient above, where a short
 * period repeats less exactly and a multiple of it often fits a little better. */
const DIP_MARGIN = 0.02;
const DIP_MARGIN_HIGH = 0.08;
const HIGH_HZ = 550;

const BUF = new Float32Array(2048);

export function detectPitch(analyser: AnalyserNode, sampleRate: number): number {
  analyser.getFloatTimeDomainData(BUF);
  let energy = 0;
  for (let i = 0; i < BUF.length; i++) energy += BUF[i] * BUF[i];
  if (energy / BUF.length < 1e-7) return 0;

  const minLag = Math.floor(sampleRate / 2200);
  const maxLag = Math.floor(sampleRate / 70);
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
  let deepest = 1;
  for (let tau = minLag; tau <= maxLag; tau++) {
    const [a, b, c] = [cmndf[tau - 1], cmndf[tau], cmndf[tau + 1]];
    if (b >= THRESHOLD || b > a || b >= c) continue;
    const shift = (0.5 * (a - c)) / (a - 2 * b + c);
    const depth = b - 0.25 * (a - c) * shift;
    dips.push({ tau: tau + shift, depth });
    deepest = Math.min(deepest, depth);
  }
  // Take the first dip nearly as deep as the deepest, not just the first below
  // the threshold: a note whose odd harmonics fall between the body's resonances
  // (G#3 and A3 do) almost repeats after half a period too, and would otherwise
  // read an octave high.
  const dip = dips.find((d) => d.depth < deepest + (d.tau * HIGH_HZ < sampleRate ? DIP_MARGIN_HIGH : DIP_MARGIN));
  return dip ? sampleRate / dip.tau : 0;
}
