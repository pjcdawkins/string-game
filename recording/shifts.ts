/**
 * What is heard of the hand when it shifts: the player's choice. Under a slur the finger
 * that stopped the last note stays on the string and is carried along with the hand, so
 * that a little of the way is heard, and the bow lightens meanwhile. The finger for the new
 * note then falls on its beat. From a quick note, with a new bow, or on another string, nothing slides.
 * body.ts says how a hand travels.
 */
import { placeOf, semisAt, travelled, travelTime } from "./body";
import type { Action, PlannedNote } from "./plan";

/** The most of the last note that is given up to the slide, and the longest slide (seconds). */
const SHARE = 0.35;
const LONGEST_S = 0.12;
/** Only a note this long (seconds) is slid from: in a quick run a good player hides the shift. */
const SINGS_S = 0.2;
/** Nothing smaller (mm) is worth hearing. */
const LEAST_MM = 8;
/** The bow's weight and speed during a slide, as a share of what they are. */
const LIGHT = 0.7;
/** How often the finger is moved on (seconds). */
const STEP_S = 0.006;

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
      // towards the new note, and never past it
      const way = Math.sign(goal - start) === Math.sign(carried) ? Math.sign(carried) * Math.min(Math.abs(carried), Math.abs(goal - start)) : 0;
      return { string: a.string, start, way };
    });
    if (Math.max(...ways.map((w) => Math.abs(w.way))) < LEAST_MM) continue;
    const since = Math.max(...from.map((n) => n.start));
    if (t - since < SINGS_S) continue;
    const lasts = much * Math.min(travelTime(Math.abs(carried)), SHARE * (t - since), LONGEST_S);
    const steps = Math.max(2, Math.round(lasts / STEP_S));
    for (let k = 1; k < steps; k++) {
      const slide = ways.map(({ string, start, way }) => ({ string, stop: stopAt(start + way * travelled(k / steps)) }));
      out.actions.push({ time: t - lasts + (lasts * k) / steps, slide });
    }
    out.light.push({ time: t - lasts, light: LIGHT }, { time: t, light: 1 });
    for (const n of from) n.slide = lasts;
    out.count++;
  }
  return out;
}
