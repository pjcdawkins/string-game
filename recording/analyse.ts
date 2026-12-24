/**
 * Listens to a finished recording: pitch, onset, level and bow regime of every
 * planned note. Pitch is read from the bowed string alone, tapped at the
 * bridge: strings ring on for a second or so after the bow leaves them, and two
 * notes at once would confuse a pitch detector. In a double stop each note is read
 * from its own string.
 */
import type { PlannedNote } from "./plan";

/** What one short frame of sound turned out to be, against its note. */
export type Verdict = "ok" | "octave" | "whistle" | "previous" | "wrong" | "noise" | "silent";

export interface NoteResult {
  note: PlannedNote;
  verdict: Verdict; // the regime most of the settled part was in
  cents: number; // median tuning error of the in-tune frames; NaN if there are none
  onset: number; // seconds until the note first sounds at pitch; NaN if never
  level: number; // dB, RMS over the note, of the whole instrument
  ringing: number; // dB, the other strings against the bowed one
  inTune: number; // share of the settled part at the right pitch
}

/** Pitch is judged in tune within this many cents: a quarter tone. */
export const IN_TUNE_CENTS = 50;
/** Below this the instrument is silent (dB full scale). */
export const SILENT_DB = -50;
const HOP_S = 0.005;
/** The part of a note judged for pitch starts here: the attack is over. */
const settleTime = (length: number): number => Math.min(0.12, 0.5 * length);

const db = (x: number): number => 20 * Math.log10(Math.max(x, 1e-9));

export function rms(x: Float32Array, from: number, to: number): number {
  let sum = 0;
  const a = Math.max(0, Math.round(from));
  const b = Math.min(x.length, Math.round(to));
  for (let i = a; i < b; i++) sum += x[i] * x[i];
  return Math.sqrt(sum / Math.max(1, b - a));
}

/** RMS about the mean: a bowed string also carries a steady push. */
function spread(x: Float32Array, from: number, to: number): number {
  let sum = 0;
  const a = Math.max(0, Math.round(from));
  const b = Math.min(x.length, Math.round(to));
  for (let i = a; i < b; i++) sum += x[i];
  const mean = sum / Math.max(1, b - a);
  return Math.sqrt(Math.max(0, rms(x, a, b) ** 2 - mean * mean));
}

/**
 * YIN pitch detection around sample `centre`, searching from two octaves above
 * the expected pitch to just over an octave below. Returns 0 when nothing in
 * the frame repeats.
 */
export function framePitch(x: Float32Array, centre: number, rate: number, expected: number): number {
  const period = rate / expected;
  const window = Math.round(Math.max(0.012 * rate, 2 * period));
  const minLag = Math.max(8, Math.floor(period / 4.6));
  const maxLag = Math.ceil(period * 2.3);
  const start = Math.round(centre - (window + maxLag) / 2);
  if (start < 0 || start + window + maxLag + 1 >= x.length) return 0;
  const diff = (lag: number): number => {
    let sum = 0;
    for (let i = start; i < start + window; i++) {
      const d = x[i] - x[i + lag];
      sum += d * d;
    }
    return sum;
  };
  const d = new Float64Array(maxLag + 2);
  let running = 0;
  const norm = new Float64Array(maxLag + 2).fill(1);
  for (let lag = 1; lag <= maxLag + 1; lag++) {
    d[lag] = diff(lag);
    running += d[lag];
    norm[lag] = running > 0 ? (d[lag] * lag) / running : 1;
  }
  let lag = -1;
  for (let l = minLag; l <= maxLag; l++) {
    if (norm[l] < 0.15) {
      while (l < maxLag && norm[l + 1] < norm[l]) l++;
      lag = l;
      break;
    }
  }
  if (lag < 0) return 0;
  const [a, b, c] = [d[lag - 1], d[lag], d[lag + 1]];
  const bend = a - 2 * b + c;
  return rate / (lag + (bend > 0 ? (0.5 * (a - c)) / bend : 0));
}

const cents = (f: number, target: number): number => 1200 * Math.log2(f / target);

function judge(freq: number, target: number, previous: number | undefined): Verdict {
  if (freq <= 0) return "noise";
  const off = cents(freq, target);
  if (Math.abs(off) <= IN_TUNE_CENTS) return "ok";
  if (previous && Math.abs(cents(freq, previous)) <= IN_TUNE_CENTS) return "previous";
  if (Math.abs(off - 1200) <= IN_TUNE_CENTS) return "octave";
  for (const partial of [3, 4]) {
    if (Math.abs(off - 1200 * Math.log2(partial)) <= IN_TUNE_CENTS) return "whistle";
  }
  return "wrong";
}

export function median(values: number[]): number {
  if (!values.length) return NaN;
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export interface Signals {
  dry: Float32Array; // the instrument's output
  bowed: Float32Array; // what is under the bow, at the bridge
  ringing: Float32Array; // the other strings, at the bridge
  strings: Float32Array[]; // each string, at the bridge
}

/** Do any notes sound together? */
export const overlaps = (notes: PlannedNote[]): boolean => notes.some((n, i) => i > 0 && n.start < notes[i - 1].end - 1e-6);

export function analyseNotes({ dry, bowed, ringing, strings }: Signals, rate: number, notes: PlannedNote[]): NoteResult[] {
  const together = overlaps(notes);
  return notes.map((note, i) => {
    const x = together ? strings[note.string] : bowed;
    const length = note.end - note.start;
    const before = together ? notes.slice(0, i).reverse().find((n) => n.string === note.string) : notes[i - 1];
    const previous = before?.freq === note.freq ? undefined : before?.freq;
    const frames: { t: number; freq: number; verdict: Verdict }[] = [];
    for (let t = HOP_S; t < length; t += HOP_S) {
      const at = (note.start + t) * rate;
      const half = Math.max(0.005, 0.5 / note.freq) * rate; // a whole period of the lowest notes
      const loud = db(spread(x, at - half, at + half));
      const freq = loud > SILENT_DB ? framePitch(x, at, rate, note.freq) : 0;
      frames.push({ t, freq, verdict: loud > SILENT_DB ? judge(freq, note.freq, previous) : "silent" });
    }
    // three frames in a row, so a passing coincidence is not taken for the note
    const spoke = frames.findIndex(
      (f, k) => f.verdict === "ok" && frames[k + 1]?.verdict === "ok" && frames[k + 2]?.verdict === "ok"
    );
    const settled = frames.filter((f) => f.t >= settleTime(length) && f.t < length - 0.01);
    const good = settled.filter((f) => f.verdict === "ok");
    const counts = new Map<Verdict, number>();
    for (const f of settled) counts.set(f.verdict, (counts.get(f.verdict) ?? 0) + 1);
    const verdict = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "noise";
    return {
      note,
      verdict,
      cents: median(good.map((f) => cents(f.freq, note.freq))),
      onset: spoke < 0 ? NaN : frames[spoke].t,
      level: db(rms(dry, note.start * rate, note.end * rate)),
      ringing: db(spread(ringing, note.start * rate, note.end * rate)) - db(spread(x, note.start * rate, note.end * rate)),
      inTune: settled.length ? good.length / settled.length : 0,
    };
  });
}

/** RMS of a steady sine at `freq` within x[from, to), through a Hann window. */
function toneLevel(x: Float32Array, rate: number, freq: number, from: number, to: number): number {
  const n = to - from;
  const w = (2 * Math.PI * freq) / rate;
  let re = 0;
  let im = 0;
  for (let i = 0; i < n; i++) {
    const v = x[from + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));
    re += v * Math.cos(w * i);
    im += v * Math.sin(w * i);
  }
  return (Math.hypot(re, im) * 4) / n / Math.SQRT2;
}

export interface LeftString {
  open: number; // dB against the bowed string: the left string at its open pitch
  stopped: number; // the same, at the pitch the finger was holding
}

/** Longest and shortest listen to a string that was left. */
const LEFT_MAX_S = 0.4;
const LEFT_MIN_S = 0.12;

/**
 * What a stopped string does after the bow moves to another: ring down at the
 * pitch it had, or break out at its open pitch. `strings` are the four strings
 * at the bridge, `openFreq` their open pitches. The first four partials count,
 * except where the two pitches share one or the new note would excite it.
 */
export function leftStrings(
  strings: Float32Array[],
  bowed: Float32Array,
  rate: number,
  notes: PlannedNote[],
  openFreq: number[]
): LeftString[] {
  const together = overlaps(notes);
  // every stopped note whose string the bow leaves, and when it is on another
  const left = together
    ? notes.flatMap((prev) => {
        const goesOn = notes.some((n) => n !== prev && n.string === prev.string && Math.abs(n.start - prev.end) < 1e-6);
        const elsewhere = notes.some((n) => n.start <= prev.end + 1e-6 && n.end > prev.end + 1e-6);
        return goesOn || !elsewhere ? [] : [{ prev, start: prev.end }];
      })
    : notes.slice(1).flatMap((note, i) => (notes[i].string === note.string ? [] : [{ prev: notes[i], start: note.start }]));
  return left.flatMap(({ prev, start }) => {
    if (prev.stop === 0) return [];
    const again = notes.find((n) => n.start >= start && n.string === prev.string)?.start ?? Infinity;
    const until = Math.min(again, start + LEFT_MAX_S, bowed.length / rate);
    if (until - start < LEFT_MIN_S) return [];
    const playing = notes.filter((n) => n !== prev && n.start < (together ? until : start + 1e-6) && n.end > start + 1e-6);
    const from = Math.round(start * rate);
    const to = Math.round(until * rate);
    const partials = (f: number): number[] => [1, 2, 3, 4].map((h) => h * f);
    const near = (f: number, base: number): boolean => {
      const h = Math.max(1, Math.round(f / base));
      return Math.abs(f / (h * base) - 1) < 0.03;
    };
    const level = (f: number, other: number): number => {
      const own = partials(f).filter((p) => !near(p, other) && !playing.some((n) => near(p, n.freq)));
      if (!own.length) return NaN;
      const x = strings[prev.string];
      return db(Math.hypot(...own.map((p) => toneLevel(x, rate, p, from, to)))) - db(spread(bowed, from, to));
    };
    const open = openFreq[prev.string];
    return [{ open: level(open, prev.freq), stopped: level(prev.freq, open) }];
  });
}

export interface SignalCheck {
  nonFinite: number;
  peak: number;
  clipped: number; // samples at or beyond full scale
  saturated: number; // share of samples at or above `ceiling`
  rmsDb: number;
}

export function checkSignal(channels: Float32Array[], ceiling = Infinity): SignalCheck {
  let nonFinite = 0;
  let peak = 0;
  let clipped = 0;
  let hot = 0;
  let sum = 0;
  let n = 0;
  for (const c of channels) {
    for (const v of c) {
      n++;
      if (!Number.isFinite(v)) {
        nonFinite++;
        continue;
      }
      const a = Math.abs(v);
      if (a > peak) peak = a;
      if (a >= 1) clipped++;
      if (a >= ceiling) hot++;
      sum += v * v;
    }
  }
  return { nonFinite, peak, clipped, saturated: hot / n, rmsDb: db(Math.sqrt(sum / n)) };
}

/**
 * Notes still ringing long after they should: the level a little while after
 * every lift of the bow that is followed by silence, against the note before.
 */
export function ringAfter(x: Float32Array, rate: number, note: PlannedNote, wait: number): number {
  const before = rms(x, (note.end - 0.1) * rate, note.end * rate);
  const after = rms(x, (note.end + wait - 0.1) * rate, (note.end + wait) * rate);
  return db(after) - db(before);
}
