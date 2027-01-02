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

/** Above this (Hz) a period is too few samples to measure as they are: what `detectHigh` is for. */
const HIGHEST_HZ = 2200;
/** As far as that goes: the 16th harmonic of a violin's E. */
const HIGHEST_HARMONIC_HZ = 11000;

/** Into how many it splits a sample, of how many samples, and from how many on either side it works out what lies between. */
const FINE = 4;
const FINE_FROM = 512;
const REACH = 8;
const FINE_BUF = new Float32Array((FINE_FROM - 2 * REACH) * FINE);
/** What each sample around counts for, for each place between two (a windowed sinc). */
const BETWEEN = Array.from({ length: FINE }, (_, part) =>
  Float32Array.from({ length: 2 * REACH }, (_, i) => {
    const x = i - (REACH - 1) - part / FINE;
    return x === 0 ? 1 : (Math.sin(Math.PI * x) / (Math.PI * x)) * Math.cos((Math.PI * x) / (2 * REACH)) ** 2;
  })
);

/** The pitch of what the analyser hears, in Hz, or 0. With `harmonic`, for a light touch on the string, also
 * of notes above 2200 Hz. Not otherwise, as the glassy sound of a low note might be taken for one. */
export function detectPitch(analyser: AnalyserNode, sampleRate: number, harmonic = false): number {
  analyser.getFloatTimeDomainData(BUF);
  let energy = 0;
  for (let i = 0; i < BUF.length; i++) energy += BUF[i] * BUF[i];
  if (energy / BUF.length < 1e-7) return 0;
  const low = findPeriod(BUF, Math.floor(sampleRate / HIGHEST_HZ), Math.floor(sampleRate / LOWEST_HZ));
  const high = harmonic ? detectHigh(sampleRate) : null;
  if (high) {
    // a lower note with one strong overtone almost repeats at that overtone's period too
    const times = low ? low.tau / high.tau : 0;
    const overtone = low && Math.round(times) > 1 && Math.abs(times - Math.round(times)) < 0.08 && low.depth < high.depth - OCTAVE_MARGIN;
    if (!overtone) return sampleRate / high.tau;
  }
  return low ? sampleRate / low.tau : 0;
}

function detectHigh(sampleRate: number): Dip | null {
  for (let i = 0; i < FINE_BUF.length; i++) {
    const weights = BETWEEN[i % FINE];
    const from = BUF.length - FINE_FROM + Math.floor(i / FINE); // the newest
    let v = 0;
    for (let k = 0; k < weights.length; k++) v += weights[k] * BUF[from + k];
    FINE_BUF[i] = v;
  }
  const rate = sampleRate * FINE;
  // to twice the longest period, to tell a note from its octave, and here from its other overtones too
  const period = findPeriod(FINE_BUF, Math.floor(rate / HIGHEST_HARMONIC_HZ), Math.ceil((2.1 * rate) / HIGHEST_HZ), 5);
  return period && rate / period.tau > HIGHEST_HZ ? { tau: period.tau / FINE, depth: period.depth } : null;
}

/** A period in samples, and by how much the sound differs from one to the next. */
type Dip = { tau: number; depth: number };

/** The period of `buf`, between these two, if it has one. It is not that of an overtone, up to the one of this number. */
function findPeriod(buf: Float32Array, minLag: number, maxLag: number, overtones = 2): Dip | null {
  const n = buf.length;
  const d = new Float32Array(maxLag + 2);
  for (let tau = 1; tau <= maxLag + 1; tau++) {
    let acc = 0;
    for (let i = 0; i + tau < n; i++) {
      const diff = buf[i] - buf[i + tau];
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
  const dips: Dip[] = [];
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
  const better = (d: Dip): Dip | undefined =>
    dips.find((e) => {
      const times = Math.round(e.tau / d.tau);
      return times > 1 && times <= overtones && Math.abs(e.tau / d.tau - times) < 0.08 && e.depth < d.depth - OCTAVE_MARGIN;
    });
  let dip: Dip | undefined = dips[0];
  for (let next = dip && better(dip); next; next = better(dip)) dip = next;
  return dip ?? null;
}
