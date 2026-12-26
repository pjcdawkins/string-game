/**
 * What one steady bowed note is made of. The same code measures a recording of a
 * real instrument and the model, so that the two can be compared (compare.ts).
 */
import { framePitch, median, rms } from "../recording/analyse";

/** Nothing above this is measured: microphones, rosin noise and 44.1 kHz filters differ there. */
export const TOP_HZ = 10000;
/** The bands in which noise between the harmonics is added up. */
export const NOISE_BANDS = [
  [200, 2000],
  [2000, 5000],
  [5000, TOP_HZ],
] as const;

export interface NoteSound {
  f0: number; // Hz, median over the steady part
  level: number; // dB re full scale, RMS of the steady part. Only comparable within one source
  wobble: number; // cents, spread (sd) of the pitch over the steady part: vibrato, mostly
  onset: number; // seconds from 20 dB below the steady level to 3 dB below it
  noise: (number | null)[]; // dB re all harmonics together, in each of NOISE_BANDS; null if no two harmonics are around any of it
  harmonics: number[]; // dB re all harmonics together, from the fundamental up to TOP_HZ
}

export const db = (power: number): number => 10 * Math.log10(Math.max(power, 1e-20));
export const undb = (level: number): number => 10 ** (level / 10);
export const cents = (f: number, of: number): number => 1200 * Math.log2(f / of);

const PITCH_HOP_S = 0.01;
/** Periods in a spectral frame. With the window below, a harmonic then stays within 4 of the
 * 8 bins between it and the next, and vibrato barely moves within a frame. */
const PERIODS = 8;
const MAX_FRAMES = 40;
/** Four-term Blackman-Harris: sidelobes at -92 dB, so noise between loud harmonics can be read. */
const window = (n: number): Float64Array =>
  Float64Array.from({ length: n }, (_, i) => {
    const a = (2 * Math.PI * i) / n;
    return 0.35875 - 0.48829 * Math.cos(a) + 0.14128 * Math.cos(2 * a) - 0.01168 * Math.cos(3 * a);
  });

const tables = new Map<number, { cos: Float64Array; sin: Float64Array }>();
function turns(size: number): { cos: Float64Array; sin: Float64Array } {
  let t = tables.get(size);
  if (!t) {
    const of = (f: (a: number) => number): Float64Array => Float64Array.from({ length: size / 2 }, (_, i) => f((-2 * Math.PI * i) / size));
    tables.set(size, (t = { cos: of(Math.cos), sin: of(Math.sin) }));
  }
  return t;
}

/** Power spectrum of the windowed frame at `from`, padded to `size` samples (a power of two). */
function spectrum(x: Float32Array, from: number, win: Float64Array, size: number): Float64Array {
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  const bits = Math.log2(size);
  for (let i = 0; i < win.length; i++) {
    let j = 0;
    for (let b = 0; b < bits; b++) j |= ((i >> b) & 1) << (bits - 1 - b);
    re[j] = x[from + i] * win[i];
  }
  const { cos, sin } = turns(size);
  for (let half = 1; half < size; half *= 2) {
    const step = size / 2 / half;
    for (let i = 0; i < size; i += 2 * half) {
      for (let k = 0; k < half; k++) {
        const c = cos[k * step];
        const s = sin[k * step];
        const p = i + k;
        const q = p + half;
        const r = re[q] * c - im[q] * s;
        const m = re[q] * s + im[q] * c;
        re[q] = re[p] - r;
        im[q] = im[p] - m;
        re[p] += r;
        im[p] += m;
      }
    }
  }
  return re.subarray(0, size / 2).map((v, i) => v * v + im[i] * im[i]);
}

/** A slower copy to look for pitch in, with at least `points` samples a period of `freq`: the
 * search takes the square of that. Two moving averages keep what is left from folding down. */
export function slower(x: Float32Array, rate: number, freq: number, points: number): { x: Float32Array; rate: number } {
  const by = Math.max(1, Math.floor(rate / (points * freq)));
  if (by === 1) return { x, rate };
  const smooth = (v: Float32Array): Float32Array => {
    const out = new Float32Array(v.length);
    let sum = 0;
    for (let i = 0; i < v.length; i++) {
      sum += v[i] - (i >= by ? v[i - by] : 0);
      out[i] = sum / by;
    }
    return out;
  };
  const y = smooth(smooth(x));
  return { x: Float32Array.from({ length: Math.floor(x.length / by) }, (_, i) => y[i * by]), rate: rate / by };
}

/** A low note whose odd harmonics are weak can read an octave or a twelfth high. Where the note
 * is known, as in a recording, the reading is taken down again. */
const OVERTONES = [1, 2, 3];

interface Where {
  from: number; // the steady part, in samples
  to: number;
  start?: number; // where to look for the onset from
  known?: boolean; // the pitch is certain, so an overtone read is a misreading and not another note
}

/** Pitch every PITCH_HOP_S of the steady part, 0 where it is not the note expected. */
function track(x: Float32Array, rate: number, expected: number, { from, to, known = false }: Where): number[] {
  const pitches: number[] = [];
  const part = slower(x.subarray(Math.max(0, from - rate / 10), to + rate / 10), rate, expected, 100);
  for (let at = from; at < to; at += PITCH_HOP_S * rate) {
    const f = framePitch(part.x, ((at - Math.max(0, from - rate / 10)) * part.rate) / rate, part.rate, expected);
    const k = OVERTONES.slice(0, known ? 3 : 1).find((k) => f > 0 && Math.abs(cents(f / k, expected)) < 70);
    pitches.push(k ? f / k : 0);
  }
  return pitches;
}
const steadyPitch = (pitches: number[]): boolean => pitches.filter((f) => f > 0).length >= Math.max(1, 0.6 * pitches.length);

/** Whether the note sounding at `where` is, for the most part, the one expected. */
export const settles = (x: Float32Array, rate: number, expected: number, where: Where): boolean => steadyPitch(track(x, rate, expected, where));

/** Measures the note sounding at about `expected` Hz. Undefined if there is no such steady pitch. */
export function measureNote(x: Float32Array, rate: number, expected: number, where: Where): NoteSound | undefined {
  const { from, to, start = 0 } = where;
  const pitches = track(x, rate, expected, where);
  if (!steadyPitch(pitches)) return undefined;
  const heard = pitches.filter((f) => f > 0);
  const f0 = median(heard);
  const spread = Math.sqrt(heard.reduce((s, f) => s + cents(f, f0) ** 2, 0) / heard.length);

  const n = Math.floor(TOP_HZ / (f0 * 1.03)); // the same harmonics whatever the vibrato
  const harmonics = new Float64Array(n);
  const between = NOISE_BANDS.map(() => 0);
  const size = Math.round((PERIODS * rate) / f0);
  const win = window(size);
  const padded = 2 ** Math.ceil(Math.log2(4 * size));
  const hop = Math.max(size / 2, (to - from - size) / MAX_FRAMES);
  for (let at = from; at + size <= to; at += hop) {
    const f = pitches[Math.min(pitches.length - 1, Math.round((at + size / 2 - from) / (PITCH_HOP_S * rate)))] || f0;
    const power = spectrum(x, Math.round(at), win, padded);
    const bin = (f * padded) / rate / PERIODS; // an eighth of the way to the next harmonic
    for (let k = 1; k <= n; k++) {
      let sum = 0;
      const [lo, hi] = [(k * PERIODS - 3.5) * bin, (k * PERIODS + 3.5) * bin].map(Math.round);
      for (let i = lo; i < hi; i++) sum += power[i];
      harmonics[k - 1] += sum / bin;
      const mid = (k + 0.5) * f;
      const band = NOISE_BANDS.findIndex(([lo, hi]) => mid >= lo && mid < hi);
      if (band >= 0) between[band] += PERIODS * power[Math.round((k + 0.5) * PERIODS * bin)];
    }
  }
  const all = harmonics.reduce((a, b) => a + b, 0);

  const steady = rms(x, from, to);
  const hopIn = Math.round(0.005 * rate);
  const frame = Math.max(hopIn * 2, (2 * rate) / f0);
  let quiet = from;
  let loud = from;
  for (let at = from; at > start; at -= hopIn) {
    const r = rms(x, at - frame / 2, at + frame / 2);
    if (r >= 0.708 * steady) loud = at;
    quiet = at;
    if (r < 0.1 * steady) break;
  }
  return {
    f0,
    level: db(steady ** 2),
    wobble: spread,
    onset: Math.max(0, loud - quiet) / rate,
    noise: between.map((p) => (p > 0 ? db(p / all) : null)),
    harmonics: Array.from(harmonics, (p) => db(p / all)),
  };
}

/** One note found in a recording: its start, and its steady part, in samples. */
export interface Found {
  semitone: number; // into the run
  start: number;
  from: number;
  to: number;
}

/**
 * Finds the notes of a recorded chromatic run, played one by one with rests between, by
 * their pitch and order. Level alone does not separate them: strings and room ring on.
 * `lowest` is the frequency of the first note, `count` how many there may be.
 */
export function findNotes(x: Float32Array, rate: number, lowest: number, count: number): Found[] {
  const hop = Math.round(0.02 * rate);
  const middle = lowest * 2 ** ((count - 1) / 24);
  const level: number[] = [];
  for (let i = 0; i < x.length; i += hop) level.push(rms(x, i - hop, i + hop));
  const loudest = level.reduce((a, b) => Math.max(a, b), 0);
  const copy = slower(x, rate, middle * Math.SQRT2, 50);
  const pitch = level.map((l, i) => (l < 0.02 * loudest ? 0 : framePitch(copy.x, (i * hop * copy.rate) / rate, copy.rate, middle)));

  // every run of at least 0.6 s that could be one of the notes, bridging gaps of up to 0.1 s
  const runs: { note: number; first: number; last: number; worth: number; before: number; total: number }[] = [];
  for (let note = 0; note < count; note++) {
    const freq = lowest * 2 ** (note / 12);
    let [first, last, plain] = [-1, -1, 0];
    for (let i = 0; i <= pitch.length + 5; i++) {
      const k = OVERTONES.find((k) => pitch[i] > 0 && Math.abs(cents(pitch[i] / k, freq)) < 50);
      if (k) {
        if (first < 0) [first, plain] = [i, 0];
        last = i;
        if (k === 1) plain++;
      } else if (first >= 0 && i - last > 5) {
        const length = last - first;
        if (length * hop >= 0.6 * rate) runs.push({ note, first, last, worth: 0.8 + 0.2 * (plain / length), before: -1, total: 0 });
        first = -1;
      }
    }
  }
  // the most of them that rise in order
  runs.sort((a, b) => a.first - b.first);
  let end = -1;
  runs.forEach((r, i) => {
    r.total = r.worth;
    for (let j = 0; j < i; j++) {
      const q = runs[j];
      if (q.note < r.note && q.last < r.first && q.total + r.worth > r.total) [r.total, r.before] = [q.total + r.worth, j];
    }
    if (end < 0 || r.total > runs[end].total) end = i;
  });

  const found: Found[] = [];
  for (; end >= 0; end = runs[end].before) {
    const { note, first, last } = runs[end];
    // what is within 10 dB of its level is bowed, the rest is ringing on
    const run = level.slice(first, last + 1);
    const usual = median([...run].sort((a, b) => b - a).slice(0, Math.ceil(run.length / 2)));
    const a = first + run.findIndex((l) => l > 0.32 * usual);
    const b = first + run.length - 1 - [...run].reverse().findIndex((l) => l > 0.32 * usual);
    if ((b - a) * hop < 0.6 * rate) continue;
    // the middle 60%: no attack, and no easing off
    found.unshift({ semitone: note, start: Math.max(0, (a - 25) * hop), from: Math.round((a + 0.2 * (b - a)) * hop), to: Math.round((a + 0.8 * (b - a)) * hop) });
  }
  return found;
}
