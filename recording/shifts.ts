/**
 * What is heard of the hand when it shifts: the player's choice. Under a slur the finger
 * that stopped the last note stays on the string and is carried along with the hand, so
 * that a little of the way is heard, and the bow lightens meanwhile. The finger for the new
 * note then falls on its beat. From a quick note, with a new bow, or on another string, nothing slides.
 * body.ts says how a hand travels.
 */
import { placeOf, semisAt, travelTime } from "./body";
import type { Action, PlannedNote } from "./plan";

/** The most of the last note that is given up to the slide, and the longest slide (seconds). */
const SHARE = 0.35;
const LONGEST_S = 0.12;
/** Only a note this long (seconds) is slid from: in a quick run a good player hides the shift. */
const SINGS_S = 0.2;
/** Nothing smaller (mm) is worth hearing. */
const LEAST_MM = 8;
/** The bow's weight and speed in the middle of a slide, as a share of what they are. It
 * eases down to that and back, and is back this long (seconds) after the new note starts. */
const LIGHT = 0.5;
const BACK_S = 0.05;
/** The finger's pressure there, as a share of a firm stop; it is firm again on arrival. Looser
 * is softer still, but from about 0.35 the next note starts weak or an octave high. */
const RELAXED = 0.45;
/** How often finger and bow are moved on (seconds). */
const STEP_S = 0.006;

/** The share of the way behind the hand after a share of the time: it leaves gently,
 * hurries through the middle and settles. */
const eased = (share: number): number => (share < 0.5 ? 4 * share ** 3 : 1 - 4 * (1 - share) ** 3);

export interface Slides {
  actions: Action[]; // the finger on its way
  light: { time: number; light: number }[]; // when the bow lightens, and comes back
  count: number;
}

const same = (a: number, b: number): boolean => Math.abs(a - b) < 1e-6;
const stopAt = (mm: number): number => 1 - 2 ** (-semisAt(mm) / 12);
const mmOf = (stop: number): number => placeOf(-12 * Math.log2(1 - stop));

/** The slides in these notes, sorted by start, and marks the notes that end in one. `much`
 * scales how long they are. */
export function slidesIn(notes: PlannedNote[], much: number): Slides {
  const out: Slides = { actions: [], light: [], count: 0 };
  if (!much) return out;
  const starts = [...new Set(notes.map((n) => n.start))];
  for (const t of starts) {
    const to = notes.filter((n) => same(n.start, t));
    const from = notes.filter((n) => same(n.end, t) && n.start < t - 1e-6);
    // all that sounds goes with the hand, on the strings where it is
    const others = notes.some((n) => n.start < t - 1e-6 && n.end > t + 1e-6);
    if (others || !to.length || to.length !== from.length) continue;
    const pairs = from.map((a) => ({ a, b: to.find((n) => n.string === a.string) }));
    if (!pairs.every(({ a, b }) => b && b.slurred && !a.plucked && !b.plucked && !a.rolled && !b.rolled && !a.grace && a.finger && b.finger)) continue;
    const [{ a, b }] = pairs;
    if (a.hand === undefined || b?.hand === undefined || a.hand === b.hand) continue;
    const carried = placeOf(b.hand) - placeOf(a.hand);
    const ways = pairs.map(({ a, b }) => {
      const [start, goal] = [mmOf(a.stop), mmOf(b!.stop)];
      if (Math.sign(goal - start) !== Math.sign(carried)) return { string: a.string, start, way: 0, end: a.stop };
      // the same finger goes all the way, closing or opening the hand as it goes, and is
      // there already when the note starts; another goes with the hand, not past the note
      if (a.finger === b!.finger) return { string: a.string, start, way: goal - start, end: b!.stop };
      const way = Math.sign(carried) * Math.min(Math.abs(carried), Math.abs(goal - start));
      return { string: a.string, start, way, end: stopAt(start + way) };
    });
    if (Math.max(...ways.map((w) => Math.abs(w.way))) < LEAST_MM) continue;
    const since = Math.max(...from.map((n) => n.start));
    if (t - since < SINGS_S) continue;
    const lasts = much * Math.min(travelTime(Math.abs(carried)), SHARE * (t - since), LONGEST_S);
    const steps = Math.max(2, Math.round(lasts / STEP_S));
    for (let k = 1; k < steps; k++) {
      const along = k / (steps - 1);
      const press = k === steps - 1 ? 1 : 1 - (1 - RELAXED) * Math.sin(Math.PI * along) ** 2;
      const slide = ways.map(({ string, start, way, end }) => ({ string, stop: k === steps - 1 ? end : stopAt(start + way * eased(along)), press }));
      out.actions.push({ time: t - lasts + (lasts * k) / steps, slide });
    }
    // down until the middle of the slide, then back until a little after it
    const dip = (from: number, to: number, a: number, b: number): void => {
      const n = Math.ceil((to - from) / STEP_S);
      for (let k = 1; k <= n; k++) out.light.push({ time: from + ((to - from) * k) / n, light: a + ((b - a) * (1 - Math.cos((Math.PI * k) / n))) / 2 });
    };
    dip(t - lasts, t - lasts / 2, 1, LIGHT);
    dip(t - lasts / 2, t + BACK_S, LIGHT, 1);
    for (const n of from) n.slide = lasts;
    out.count++;
  }
  return out;
}
