/**
 * Listens to how each note sounds, where analyse.ts asks only whether it is the right one. Each measure stands
 * for a fault that a violinist heard in the pieces and described; recording/heard.json and marks.json have what they
 * said, and `npm run listen -- --heard` checks that these measures say the same of the versions they heard.
 *
 * They find what is wrong with a note. Whether the music is well played they cannot tell.
 */
import { median, overlaps, rms } from "./analyse";
import type { Signals } from "./analyse";
import type { PlannedNote } from "./plan";

export type Flaw = "crackle" | "hiss" | "misspeak" | "slip" | "accent" | "blurt" | "loud";

/** How each is listed, and from where on it is one: a take with it would not do for a recording. The limits were set between what was heard as a fault and what was not.
 * From `mild` on it is a blemish, which a good player has now and then. Only one that comes back in every take says anything about the instrument. */
export const FLAWS: Record<Flaw, { from: number; mild?: number; unit: string; what: string }> = {
  crackle: { from: 5, mild: 2, unit: "periods", what: "slips at random: how much of the note does not repeat from one period to the next, as periods at full level" },
  hiss: { from: -25, unit: "dB", what: "noise between the harmonics of a settled note, 2 to 14 kHz, against all of it" },
  misspeak: { from: 14, mild: 5, unit: "dB", what: "a bow, or a string it crosses to, that does not speak: it slips several times a period, and harmonics 5 to 14 stand out over 1 to 4" },
  slip: { from: 0.6, mild: 0.2, unit: "of the main one", what: "a second slip in each period, 60 to 160 ms into the note, as if there were too little rosin: how large it is" },
  accent: { from: 5, unit: "dB", what: "how far the start of a new bow stands out above the rest of the note" },
  blurt: { from: 20, mild: 11, unit: "dB", what: "a new bow whose note swells late and too far: its level over that of the notes around it, and how far below that it starts" },
  loud: { from: 6, unit: "dB", what: "how much louder a line of notes on one bow is than what led up to it: one long note may well be a stress" },
};

/** What was measured of a note: only what applies to it. */
export type Heard = Partial<Record<Flaw, number>>;

const db10 = (power: number): number => 10 * Math.log10(Math.max(power, 1e-18));

/** What stands between two samples, as weights of those around it. A straight line is near enough for a crackle, but would itself be noise at 10 kHz: there a short windowed sinc. */
const LINE = (part: number): number[] => [1 - part, part];
const REACH = 8;
const SINC = (part: number): number[] =>
  Array.from({ length: 2 * REACH }, (_, i) => {
    const d = i + 1 - REACH - part;
    return Math.abs(d) < 1e-9 ? 1 : (Math.sin(Math.PI * d) / (Math.PI * d)) * Math.cos((Math.PI * d) / (2 * REACH + 1)) ** 2;
  });

/** The power of what does not come again a period later, near the note's pitch: `off` is how far that is looked for (a share of the period), in so many `steps`. */
function unrepeated(x: Float32Array, from: number, length: number, period: number, off: number, steps: number, weigh: (part: number) => number[]): number {
  let least = Infinity;
  for (let k = -steps; k <= steps; k++) {
    const lag = period * (1 + (off * k) / steps);
    const whole = Math.ceil(lag);
    const weights = weigh(whole - lag);
    const first = 1 - weights.length / 2 - whole;
    let sum = 0;
    for (let i = from; i < from + length && sum < least; i++) {
      let before = 0;
      for (let w = 0; w < weights.length; w++) before += weights[w] * (x[i + first + w] ?? 0);
      sum += (x[i] - before) ** 2;
    }
    least = Math.min(least, sum);
  }
  return least / length / 2;
}

/** From its first sound on, how long the string slips at random (periods of the note: a low string needs longer to find its motion, and is not heard to crackle for it).
 * A weak start counts for little, as it is hardly heard. */
export function crackle(x: Float32Array, rate: number, { start, end, freq }: Pick<PlannedNote, "start" | "end" | "freq">): number {
  const period = rate / freq;
  const window = Math.round(Math.max(0.01 * rate, 1.6 * period));
  const hop = Math.round(0.005 * rate);
  const powers: number[] = [];
  const odd: number[] = [];
  // a period into it, so as not to compare with the note before
  for (let at = Math.round(start * rate + 1.1 * period + 0.005 * rate); at + window < end * rate; at += hop) {
    const power = rms(x, at, at + window) ** 2;
    powers.push(power);
    odd.push(Math.min(power, unrepeated(x, at, window, period, 0.03, 12, LINE)));
  }
  if (powers.length < 4) return 0;
  const usual = [...powers].sort((a, b) => a - b)[Math.floor(0.75 * powers.length)];
  // a trace of it is in every bowed note
  return (odd.reduce((sum, p, i) => sum + (p > 0.1 * powers[i] ? p : 0), 0) / Math.max(usual, 1e-12)) * (hop / period);
}

/** Second-order Butterworth, one way. */
function filtered(x: Float32Array, rate: number, cut: number, high: boolean): Float32Array {
  const w = (2 * Math.PI * cut) / rate;
  const alpha = Math.sin(w) / Math.SQRT2;
  const c = Math.cos(w);
  const b1 = high ? -(1 + c) : 1 - c;
  const b0 = Math.abs(b1) / 2;
  const [a0, a1, a2] = [1 + alpha, -2 * c, 1 - alpha];
  const out = new Float32Array(x.length);
  let [x1, x2, y1, y2] = [0, 0, 0, 0];
  for (let i = 0; i < x.length; i++) {
    const y = (b0 * (x[i] + x2) + b1 * x1 - a1 * y1 - a2 * y2) / a0;
    [x2, x1, y2, y1] = [x1, x[i], y1, y];
    out[i] = y;
  }
  return out;
}

/** What of a string's sound lies from 2 to 14 kHz. */
export const upper = (x: Float32Array, rate: number): Float32Array =>
  filtered(filtered(filtered(filtered(x, rate, 2000, true), rate, 2000, true), rate, 14000, false), rate, 14000, false);

/** The noise between the harmonics in the second half of the note (dB against all of it), NaN if it hardly sounds. `high` is `upper` of the same string. */
export function hiss(x: Float32Array, high: Float32Array, rate: number, { start, end, freq }: Pick<PlannedNote, "start" | "end" | "freq">): number {
  const window = Math.round(0.02 * rate);
  const levels = [0.5, 0.62, 0.74].flatMap((share) => {
    const from = Math.round((start + share * (end - start)) * rate);
    const power = rms(x, from, from + window) ** 2;
    if (from + window > end * rate || power < 1e-10) return [];
    return [db10(unrepeated(high, from, window, rate / freq, 0.012, 12, SINC) / power)];
  });
  return median(levels);
}

/** How far a start may be from its pitch, either way, and how finely that is looked for (shares of the pitch: 14 cents, by 2). */
const OFF = 0.008;
const FINELY = 0.00115;

/** Harmonics 5 to 14 against 1 to 4 from 30 to 110 ms into the note, over those of a sawtooth, which a string that slips once a period makes (dB).
 * They are read at the pitch it has, not the one it should have: a few cents are enough to miss the upper ones. */
export function harshness(x: Float32Array, rate: number, { start, freq }: Pick<PlannedNote, "start" | "freq">): number {
  const period = rate / freq;
  const from = Math.round((start + 0.03) * rate);
  const length = Math.round(Math.max(3, Math.round((0.08 * rate) / period)) * period);
  const part = Float64Array.from({ length }, (_, i) => (x[from + i] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / length)));
  const power = (f: number): number => {
    const turn = 2 * Math.cos((2 * Math.PI * f) / rate);
    let [a, b] = [0, 0];
    for (const v of part) [a, b] = [v + turn * a - b, a];
    return a * a + b * b - turn * a * b;
  };
  let [low, high] = [1e-15, 0];
  for (let off = -OFF; off <= OFF; off += FINELY) {
    const sum = (h1: number, h2: number): number => Array.from({ length: h2 - h1 + 1 }, (_, k) => power((h1 + k) * freq * (1 + off))).reduce((p, q) => p + q);
    low = Math.max(low, sum(1, 4));
    high = Math.max(high, sum(5, 14));
  }
  const usual = (h1: number, h2: number): number => Array.from({ length: h2 - h1 + 1 }, (_, k) => 1 / (h1 + k) ** 2).reduce((p, q) => p + q);
  return db10(high / low) - db10(usual(5, 14) / usual(1, 4));
}

/** A second slip is looked for so long into the note (seconds), and no nearer the main one than this share of a period. */
const SECOND = { from: 0.06, to: 0.16, apart: 0.1 };

/** The largest other jump of the force on the bridge in each period, against that of the one slip that a string in its usual motion makes. NaN if the note is too short. */
export function secondSlip(x: Float32Array, rate: number, { start, end, freq }: Pick<PlannedNote, "start" | "end" | "freq">): number {
  const period = rate / freq;
  const step = Math.max(1, Math.floor(period / 60));
  const jump = (i: number): number => (x[i] ?? 0) - (x[i - step] ?? 0);
  const found: number[] = [];
  for (let p = Math.round((start + SECOND.from) * rate); p + 2 * period < Math.min(end, start + SECOND.to + 1 / freq) * rate; p += Math.round(period)) {
    let at = p;
    for (let i = p; i < p + period; i++) if (Math.abs(jump(i)) > Math.abs(jump(at))) at = i;
    const others: number[] = [];
    for (let i = Math.ceil(at + SECOND.apart * period); i < at + (1 - SECOND.apart) * period; i++) others.push(jump(i) * Math.sign(jump(at)));
    others.sort((a, b) => b - a);
    found.push((others[Math.floor(0.02 * period)] ?? 0) / Math.max(1e-12, Math.abs(jump(at)))); // not a single sample
  }
  return found.length ? found.reduce((a, b) => a + b, 0) / found.length : NaN;
}

/** The loudest 25 ms of the first 0.15 s against the rest of the note (dB). */
function startsAbove(x: Float32Array, rate: number, start: number, end: number): number {
  const width = 0.025;
  const level = (t: number): number => db10(rms(x, t * rate, (t + width) * rate) ** 2);
  const first: number[] = [];
  const rest: number[] = [];
  for (let t = start + 0.01; t + width < end - 0.02; t += 0.0125) (t < start + 0.15 ? first : rest).push(level(t));
  return Math.max(...first) - median(rest);
}

/** How far from a note its neighbours are looked for, start to start (seconds), and how many it needs: fewer say nothing of what is usual there. */
const NEAR_S = 1.3;
const NEIGHBOURS = 3;
/** Small speakers give little below this (Hz), and the ear hears it as softer than it is. */
const HEARD_HZ = 150;

/** How far each note stands out from those around it, and how far below its own level it starts, 20 to 80 ms in: the sum of both (dB), NaN with too few notes around.
 * Neither alone is heard as a fault: a stress starts at once, and a quiet note may well swell. */
function swells(dry: Float32Array, rate: number, notes: PlannedNote[]): number[] {
  const x = filtered(dry, rate, HEARD_HZ, true);
  const level = (from: number, to: number): number => db10(rms(x, from * rate, to * rate) ** 2);
  const levels = notes.map((n) => level(n.start + 0.02, n.end));
  return notes.map((note, i) => {
    const near = notes.flatMap((n, j) => (Math.abs(n.start - note.start) > 0.02 && Math.abs(n.start - note.start) < NEAR_S && !n.rolled && !n.grace ? [levels[j]] : []));
    return near.length < NEIGHBOURS ? NaN : levels[i] - median(near) + levels[i] - level(note.start + 0.02, note.start + 0.08);
  });
}

/** Notes shorter than this (seconds) are over before they could be judged. */
const SHORTEST_S = 0.11;
/** The start of a note can stand out only from one that goes on after it. */
const GOES_ON_S = 0.3;
/** A bow with so many notes is a line, and what leads up to it is so long (seconds). */
const LINE_NOTES = 4;
const BEFORE_S = 1.5;

/** Listens to all notes. `strokes` are the times at which a new bow starts. */
export function listen({ dry, bowed, strings }: Pick<Signals, "dry" | "bowed" | "strings">, rate: number, notes: PlannedNote[], strokes: number[]): Heard[] {
  const together = overlaps(notes);
  const highs = strings.map((x) => upper(x, rate));
  const swell = swells(dry, rate, notes);
  const heard = notes.map((note, i): Heard => {
    if (note.rolled || note.grace || note.plucked || note.slide || note.end - note.start < SHORTEST_S) return {};
    const x = strings[note.string];
    const alone = !together || !notes.some((n) => n !== note && n.start < note.end - 0.01 && n.end > note.start + 0.01);
    const newBow = strokes.some((t) => Math.abs(t - note.start) < 0.003);
    const noise = hiss(x, highs[note.string], rate, note);
    const second = alone ? secondSlip(x, rate, note) : NaN;
    // the string a slur comes from, to tell whether it crosses
    const crosses = i > 0 && notes[i - 1].string !== note.string;
    return {
      crackle: crackle(x, rate, note),
      ...(newBow && Number.isFinite(swell[i]) && { blurt: swell[i] }),
      ...(Number.isFinite(noise) && { hiss: noise }), // there is none to measure where the string hardly sounds
      ...(alone && (newBow || crosses) && { misspeak: harshness(x, rate, note) }),
      ...(Number.isFinite(second) && { slip: second }),
      ...(alone && newBow && note.end - note.start > GOES_ON_S && { accent: startsAbove(bowed, rate, note.start, note.end) }),
    };
  });
  // each such line against the 1.5 s before it, listed under its first note
  strokes.forEach((from, i) => {
    const under = notes.filter((n) => n.start > from - 0.003 && n.start < (strokes[i + 1] ?? Infinity) - 0.003 && !n.rolled && !n.grace);
    // after a rest nothing leads up to it; two notes at once are no more sound than one
    let sounded = 0;
    let until = from - BEFORE_S;
    for (const n of [...notes].sort((a, b) => a.start - b.start)) {
      if (n.start >= from - 0.003 || n.end <= until) continue;
      sounded += Math.min(from, n.end) - Math.max(until, n.start);
      until = Math.min(from, n.end);
    }
    if (under.length < LINE_NOTES || sounded < 0.8 * BEFORE_S) return;
    // a note can be held on into the next bow
    const end = Math.min(strokes[i + 1] ?? Infinity, Math.max(...under.map((n) => n.end)));
    heard[notes.indexOf(under[0])].loud = db10(rms(dry, from * rate, end * rate) ** 2) - db10(rms(dry, (from - BEFORE_S) * rate, from * rate) ** 2);
  });
  return heard;
}

/** What is wrong with a note: each flaw that is past its limit, and by how much. */
export const flawsOf = (heard: Heard): Flaw[] => (Object.keys(FLAWS) as Flaw[]).filter((f) => (heard[f] ?? -Infinity) > FLAWS[f].from);
export const blemishesOf = (heard: Heard): Flaw[] => (Object.keys(FLAWS) as Flaw[]).filter((f) => (heard[f] ?? -Infinity) > (FLAWS[f].mild ?? Infinity) && heard[f]! <= FLAWS[f].from);

/** Where a note can stand that says why it sounds as it does. */
export const PLACES = {
  back: "a short bow after one at least twice as long",
  light: "a light note, the last before a beat, on a bow of its own",
  beat: "a new bow on a beat",
  crossing: "a slur onto another string",
  low: "a new bow on the lowest string",
} as const;
export type Place = keyof typeof PLACES;

/** All places that each note stands in. `strokes` as in `listen`. */
export function placesOf(notes: Pick<PlannedNote, "start" | "end" | "beat" | "string">[], strokes: number[]): Place[][] {
  const last = Math.max(...notes.map((n) => n.end));
  const onBeat = (beat: number): boolean => Math.abs(beat - Math.round(beat)) < 0.02;
  return notes.map((note, i) => {
    const k = strokes.findIndex((t) => Math.abs(t - note.start) < 0.003);
    if (k < 0) return i > 0 && notes[i - 1].string !== note.string ? ["crossing"] : [];
    const end = strokes[k + 1] ?? last;
    const after = notes.slice(i + 1).find((n) => n.start > note.start + 0.003);
    const light = !onBeat(note.beat) && after && onBeat(after.beat) && after.start > end - 0.003;
    const is: Record<Place, boolean> = {
      back: k > 0 && note.start - strokes[k - 1] >= 1.95 * (end - note.start),
      light: Boolean(light),
      beat: onBeat(note.beat),
      crossing: false,
      low: note.string === 0,
    };
    return (Object.keys(is) as Place[]).filter((p) => is[p]);
  });
}

/** Fewer notes than this in a place, or with the fault there, could be chance. */
const ENOUGH = { notes: 12, faults: 4 };
/** So many times the share elsewhere is a pattern. */
const GATHERS = 3;

/** The places in which a fault gathers, the clearest first. `share` is how many of the takes have it at each note, 0 to 1, or undefined where it was not measured. */
export function gathers(places: Place[][], share: (number | undefined)[]): { place: Place; of: number; faults: number; elsewhere: number }[] {
  const mean = (list: number[]): number => list.reduce((a, b) => a + b, 0) / Math.max(1, list.length);
  const measured = share.flatMap((v, i) => (v === undefined ? [] : [{ v, at: places[i] }]));
  return (Object.keys(PLACES) as Place[])
    .map((place) => {
      const here = measured.filter((m) => m.at.includes(place)).map((m) => m.v);
      return { place, of: here.length, faults: mean(here) * here.length, elsewhere: mean(measured.filter((m) => !m.at.includes(place)).map((m) => m.v)) };
    })
    .filter(({ of, faults, elsewhere }) => of >= ENOUGH.notes && faults >= ENOUGH.faults && faults / of > GATHERS * elsewhere)
    .sort((a, b) => b.faults / b.of - b.elsewhere - (a.faults / a.of - a.elsewhere));
}
