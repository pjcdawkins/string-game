/**
 * How a practised player starts a bow, so that the string speaks at once, and what keeps a long one alive. Works on
 * what the bow has been planned to do, like wrist.ts. Measured on open strings and stopped notes, bow after bow, and
 * judged by ear: MODEL_NOTES.md, "Practising the start of a bow".
 */
import type { InstrumentName } from "../instrument";
import type { Curve } from "./wrist";

/**
 * The bow grips the string if its weight is at least `weight` times speed over distance from the bridge (as a share of the string that sounds), all through the
 * stroke and from its first moment: with less, the string slips a second time in each period, which sounds like too little rosin. That is a law of the string, so it is not varied. A cello's strings want more:
 * with 0.7 one note in 17 slipped or was slow to speak, with 0.95 one in 60, and with 1.1 they crackle.
 * More than `most` crackles: a slow violin bow that lands near the bridge, with a bite and leaning in, was at 1.6. Above `high` (Hz) it takes less, by that `power` of the pitch, down to `least`: more only hisses there. Lighter notes are slower ones. At first the weight is there `ahead` of the speed, for that share of the speed to come, until `aheadS`, and no longer after `fadesS` more.
 */
const GRIP = { weight: { violin: 0.7, cello: 0.95 }, most: { violin: 1.1, cello: 1.6 }, high: 520, power: 0.87, least: 0.28, ahead: 0.85, aheadS: 0.08, fadesS: 0.06 };
/** The speed a stroke is heading for is its greatest in this time (seconds), or in this share of it. */
const HEADS = { from: 0.02, to: 0.2, share: 0.75 };
/** It is up to that in no more than `most` of the stroke, and `blend` after that, or after `leastS`, is as it was planned. The last `left` are for the turn. */
const UP = { most: 0.4, leastS: 0.12, blend: 0.08, left: 0.012 };
/** All of the hair is on the string for `flat` seconds, and `rolls` later no less than `least` of it. The fingers begin to roll it back `before` the next stroke.
 * That is for notes up to `high` (Hz), and not at all from so many `octaves` above: there flat hair hisses, and the bow is tilted as it was planned. */
const HAIR = { flat: 0.1, rolls: 0.3, least: 0.92, before: 0.08, high: 500, octaves: 0.7 };
/** Two strings are gripped alike, each with its share of the weight, but only until they sound, and then they have together no less than `then` of what one takes: they leave the bow no room to go further out, and so much for long pulls them
 * sharp, each by its own amount. The one with less of the weight counts as having the share `least`: the other would be crushed for one that is only brushed. */
const PAIRED = { untilS: 0.1, fadesS: 0.12, least: 0.35, then: { violin: 0.65, cello: 1 } };
/** A string that swings `takes` only this share of the weight that starts it. So in the first note of a stroke the weight eases, from `afterS` on over `fadesS`, and is back in its last `turnS`, for what comes next: a violin's long notes were pressed in the middle, where the bow goes faster.
 * Not on a cello, which slips. */
const SWINGS = { takes: { violin: 0.75, cello: 1 }, afterS: 0.5, fadesS: 0.4, turnS: 0.2 };
const STEP_S = 0.004;
const HAIR_STEP_S = 0.02;

/** A stroke that grips: until the bow leaves the string or turns, up to speed in `upS`. */
export interface Gripping {
  time: number;
  end: number;
  upS: number;
  /** When the first note under it ends, if that is before the stroke does: the bow heads for the speed of this one, not of the next. With that of the next, a note that was meant to be light blurted out. */
  noteEnd?: number;
  /** When the left hand first moves under it, also for two strings, which the string may not wait for with an eased weight: see SWINGS. */
  movesAt?: number;
  /** How much of its weight is there ahead of the speed, instead of the usual share. */
  ahead?: number;
}

/** A very high note bears less weight for its speed as well, by the same law as GRIP.high: this is how much of `most`. None of it up to `from` (Hz) and all from `to` on: La Folia's C#6 to A6 crackled, and a fifth less weight was enough to stop it.
 * Lower down it would lighten the violin's dances from D5 on, which are approved as they are. */
const VERY_HIGH = { from: 1000, to: 1100 };
const bears = (freq: number): number => {
  const share = Math.max(0, Math.min(1, (freq - VERY_HIGH.from) / (VERY_HIGH.to - VERY_HIGH.from)));
  return 1 - share * (1 - (GRIP.high / freq) ** GRIP.power);
};

/** What it takes to grip a note of this pitch (Hz). */
export const gripFor = (freq: number, instrument: InstrumentName = "violin"): number => Math.max(GRIP.least, GRIP.weight[instrument] * Math.min(1, (GRIP.high / freq) ** GRIP.power));

/** The value of a curve at a time, any time. */
const valueAt = (curve: Curve) => (time: number): number => {
  if (!curve.length) return 0;
  let [lo, hi] = [0, curve.length - 1];
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (curve[mid].time <= time + 1e-9) lo = mid;
    else hi = mid - 1;
  }
  return curve[lo].value;
};

/** From 0 to 1 as `x` does, level at both ends. */
const smooth = (x: number): number => (1 - Math.cos(Math.PI * Math.max(0, Math.min(1, x)))) / 2;

/** `own` instead of what the curve had under these strokes. */
function under(curve: Curve, strokes: Gripping[], own: Curve): Curve {
  let k = 0;
  const kept = curve.filter(({ time }) => {
    while (k < strokes.length && strokes[k].end <= time + 1e-9) k++;
    return !(k < strokes.length && time >= strokes[k].time - 1e-9);
  });
  // where a stroke ends without another, what the curve has there goes on
  const at = valueAt(curve);
  const after = strokes.flatMap(({ end }, i) => (Math.abs((strokes[i + 1]?.time ?? Infinity) - end) < 1e-6 || !Number.isFinite(end) ? [] : [{ time: end, value: at(end) }]));
  return [...kept, ...own, ...after].sort((a, b) => a.time - b.time);
}

/** The bow's speed and weight, for strokes that grip. `length` is how much of the string sounds, at each time, and `freq` the note it sounds: of two the lower, and `top` the higher, which bears less. On two `strings` the weight is shared, `share` of it on the second. `off` is how unsteady the arm is, as shares: the weight never wanders to less than it takes to grip. */
export function grip(
  { velocity, force, place, length, freq, top = freq, strings = [], share: shared = [] }: Record<"velocity" | "force" | "place" | "length" | "freq", Curve> & { top?: Curve; strings?: Curve; share?: Curve },
  strokes: Gripping[],
  off: { speed: (time: number) => number; weight: (time: number) => number } = { speed: () => 0, weight: () => 0 },
  instrument: InstrumentName = "violin"
): { velocity: Curve; force: Curve } {
  const [speedAt, weightAt, placeAt, lengthAt, freqAt] = [velocity, force, place, length, freq].map(valueAt);
  const [topAt, stringsAt, sharedAt] = [top, strings, shared].map(valueAt);
  /** How much more weight it takes on two strings, `u` seconds into the stroke, for the one with less of it to have enough. */
  const forBoth = (time: number, u: number): number =>
    stringsAt(time) > 1 ? Math.max(PAIRED.then[instrument], (1 - smooth((u - PAIRED.untilS) / PAIRED.fadesS)) / Math.max(PAIRED.least, Math.min(sharedAt(time), 1 - sharedAt(time)))) : 1;
  const speeds: Curve = [];
  const weights: Curve = [];
  for (const { time: from, end, upS, noteEnd = Infinity, movesAt = noteEnd, ahead = GRIP.ahead } of strokes) {
    const lasts = end - from;
    const signed = speedAt(from + Math.min(0.06, lasts / 2));
    const way = Math.sign(signed) || 1;
    let heads = 0; // the weight is for the fastest that is to come
    let first = 0; // and the speed for the first note
    for (let u = HEADS.from; u < Math.min(HEADS.to, HEADS.share * lasts); u += 0.005) {
      heads = Math.max(heads, Math.abs(speedAt(from + u)));
      if (!first || from + u < noteEnd - UP.left) first = heads;
    }
    const up = Math.min(UP.most * lasts, upS);
    for (let u = 0; u < lasts - 5e-4; u += STEP_S) {
      const time = from + u;
      const planned = Math.abs(speedAt(time));
      let speed = planned;
      if (lasts - u > UP.left) {
        const quick = first * Math.sin((Math.PI / 2) * Math.min(1, (u + STEP_S / 2) / up));
        speed += Math.max(0, quick - planned) * (1 - smooth((u - Math.max(UP.leastS, up)) / UP.blend)); // and back to the plan
      }
      speed *= 1 + off.speed(time);
      speeds.push({ time, value: way * speed });
      const share = (1 - placeAt(time)) / Math.max(0.2, lengthAt(time));
      const eased = 1 - (1 - SWINGS.takes[instrument]) * smooth((u - SWINGS.afterS) / SWINGS.fadesS) * smooth((Math.min(end, movesAt) - time) / SWINGS.turnS);
      const least = (gripFor(freqAt(time), instrument) * eased * Math.max(ahead * heads * (1 - smooth((u - GRIP.aheadS) / GRIP.fadesS)), speed)) / Math.max(0.02, share);
      const most = (GRIP.most[instrument] * bears(topAt(time)) * Math.max(speed, u < HEADS.to ? heads : 0) * (stringsAt(time) > 1 ? 2 : 1)) / Math.max(0.02, share);
      weights.push({ time, value: Math.max(Math.min(weightAt(time) * (1 + off.weight(time)), most), least * forBoth(time, u)) });
    }
  }
  const wandered = (curve: Curve, by: (time: number) => number): Curve => curve.map(({ time, value }) => ({ time, value: value * (1 + by(time)) }));
  return { velocity: under(wandered(velocity, off.speed), strokes, speeds), force: under(wandered(force, off.weight), strokes, weights) };
}

/** The hair: flat where a bow catches the string, and then rolled a little off it. `freq` is the note that sounds, at each time. */
export function flatAtFirst(hair: Curve, strokes: Gripping[], freq: Curve): Curve {
  const [at, freqAt] = [hair, freq].map(valueAt);
  const over = hair[hair.length - 1]?.time ?? 0;
  const own = strokes.flatMap(({ time: from, end: until }) => {
    const end = Math.min(until, Math.max(from, over) + HAIR_STEP_S);
    return Array.from({ length: Math.max(1, Math.ceil((end - from) / HAIR_STEP_S)) }, (_, i) => {
      const time = from + i * HAIR_STEP_S;
      const planned = at(time);
      const flat = 1 - (1 - Math.max(HAIR.least, planned)) * smooth((time - from - HAIR.flat) / HAIR.rolls) * smooth((until - time) / HAIR.before);
      const low = Math.max(0, Math.min(1, 1 - Math.log2(freqAt(time) / HAIR.high) / HAIR.octaves));
      return { time, value: planned + (flat - planned) * low };
    });
  });
  return under(hair, strokes, own);
}

/**
 * No arm or finger is quite steady, and a tone that is sounds like a reed. Slow, small and random: shares of the bow's speed, weight and distance from the bridge, each slow
 * and a little quicker (`hz`), and cents of a stopped note.
 */
const WANDERS = { speed: { much: [0.06, 0.05], hz: [1.5, 5] }, weight: { much: [0.09, 0.07], hz: [1.8, 6] }, distance: { much: [0.06, 0], hz: [1, 1] }, finger: { much: [1.75, 1.75], hz: [1, 3.5] } };
/** A finger has settled after `settles` seconds, on notes of `least` or more, and is still for the last `still`. */
const FINGER = { least: 0.25, settles: 0.06, fades: 0.08, still: 0.04, step: 0.008 };

/** A smooth random curve, mostly within 1, that takes about 1/hz to go there and back. The same each time: a piece is always played alike. */
function wandering(hz: number, seed: number): (time: number) => number {
  const points: number[] = [];
  let state = seed;
  const point = (i: number): number => {
    while (points.length <= i) points.push((((state = (state * 16807) % 2147483647) / 2147483647) * 2 - 1) * 1.7);
    return points[i];
  };
  return (time) => {
    const x = Math.max(0, time) * 2 * hz;
    const i = Math.floor(x);
    return point(i) + (point(i + 1) - point(i)) * smooth(x - i);
  };
}

/** How far each of these is from where it was meant to be, over time: 0 on average. */
export function unsteady(what: keyof typeof WANDERS): (time: number) => number {
  const { much, hz } = WANDERS[what];
  const seed = 1009 * (Object.keys(WANDERS).indexOf(what) + 1);
  const [slow, quick] = [wandering(hz[0], seed), wandering(hz[1], seed + 501)];
  return (time) => much[0] * slow(time) + much[1] * quick(time);
}

/** The bow's place on the string, a little off where it was meant to be: a hand drifts there and back, so it is followed at every moment. */
export function drifts(place: Curve, end: number): Curve {
  const [at, off] = [valueAt(place), unsteady("distance")];
  const every = Array.from({ length: Math.ceil(end / HAIR_STEP_S) }, (_, i) => i * HAIR_STEP_S).filter((time) => time >= (place[0]?.time ?? Infinity));
  return [...place.map(({ time }) => time), ...every].sort((a, b) => a - b).map((time) => ({ time, value: 1 - (1 - at(time)) * (1 + off(time)) }));
}

/** A finger that rolls by a few cents while it holds a note. `radius` is how far its tip is from its middle. */
export function restless(finger: Curve, radius: number, end: number): Curve {
  const off = unsteady("finger");
  return finger.flatMap((held, i) => {
    const until = finger[i + 1]?.time ?? end;
    const stop = held.value + radius;
    if (stop < 0.02 || until - held.time < FINGER.least) return [held];
    const out = [held];
    for (let time = held.time + FINGER.settles; time < until - FINGER.still; time += FINGER.step) {
      const share = Math.min(1, (time - held.time - FINGER.settles) / FINGER.fades, (until - FINGER.still - time) / FINGER.fades);
      out.push({ time, value: 1 - (1 - stop) / 2 ** ((share * off(time)) / 1200) - radius });
    }
    out.push({ time: until - FINGER.still, value: held.value });
    return out;
  });
}
