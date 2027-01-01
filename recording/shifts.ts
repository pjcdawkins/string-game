/**
 * What is heard of the hand when it shifts: the player's choice. Under a slur a finger
 * stays on the string and is carried along with the hand, so that a little of the way is
 * heard, and the bow lightens meanwhile. It can be
 * - the same finger, if it plays both notes: it goes all the way;
 * - the old finger: it goes with the hand, and the new one falls on the beat;
 * - the new finger: it takes over at once and slides up into its note, which is there on the beat;
 * - a blend: the old finger sets out and the new one arrives, changing over half way, where
 *   the bow is lightest.
 * With a new bow, on another string or from a quick note, nothing slides. body.ts says how
 * a hand travels.
 */
import { during } from "./during";
import { HANDS, placeOf, semisAt, travelTime } from "./body";
import type { Hand } from "./body";
import type { Action, PlannedNote } from "./plan";

/** The most of the last note that is given up to the slide, and the longest slide (seconds). */
const SHARE = 0.35;
const LONGEST_S = 0.12;
/** Only a note this long (seconds) is slid from: in a quick run a good player hides the shift. */
const SINGS_S = 0.2;
/** Nothing smaller (mm) is worth hearing. */
const LEAST_MM = 8;
/** The bow's weight and speed in the middle of a slide, as a share of what they are: in a
 * shift that sings, and in one the player would rather hide. No two are alike: each is up to
 * `varies` more or less. At 0.1 the next note starts to fail. */
const LIGHT = { sung: 0.43, hidden: 0.28, varies: 0.08 };
/** The bow eases down to that and back, and is back this long (seconds) after the new note starts. */
const BACK_S = 0.05;
/** -1 to 1, evenly spread, and the same every time for the nth shift of a piece. */
const chance = (n: number): number => 2 * ((n * 0.618034) % 1) - 1;
/** The finger's pressure there, as a share of a firm stop; it is firm again on arrival. Looser
 * is softer still, but from about 0.35 the next note starts weak or an octave high. */
const RELAXED = 0.45;
/** How often finger and bow are moved on (seconds). */
const STEP_S = 0.006;

/** The share of the way behind the hand after a share of the time: it leaves gently,
 * hurries through the middle and settles. */
const eased = (share: number): number => (share < 0.5 ? 4 * share ** 3 : 1 - 4 * (1 - share) ** 3);

/** Which finger is heard. */
export type ShiftKind = "same" | "old" | "new" | "blend";
/** After what share of the slide the new finger takes over. */
const HANDOVER: Record<ShiftKind, number> = { same: 1, old: 1, new: 0, blend: 0.5 };

/** Going up, the new finger may slide into a note on the beat, which is the one to sing; to one
 * between beats it is a blend. Going down, and in a baroque score, the old finger leaves
 * discreetly. */
function chooseShift(a: PlannedNote, b: PlannedNote, baroque: boolean): { kind: ShiftKind; sung: boolean } {
  const onBeat = Number.isInteger(b.beat);
  const up = b.freq > a.freq;
  const sung = up && onBeat && !baroque;
  if (a.finger === b.finger) return { kind: "same", sung };
  return { kind: !up || baroque ? "old" : onBeat ? "new" : "blend", sung };
}

export interface Slides {
  actions: Action[]; // the finger on its way
  light: { time: number; light: number }[]; // when the bow lightens, and comes back
  kinds: ShiftKind[];
  arrived: number[]; // when a finger is there already: it does not land
}

const same = (a: number, b: number): boolean => Math.abs(a - b) < 1e-6;
const stopAt = (mm: number, on: Hand): number => 1 - 2 ** (-semisAt(mm, on) / 12);
const mmOf = (stop: number, on: Hand): number => placeOf(-12 * Math.log2(1 - stop), on);

/** The slides in these notes, sorted by start, and marks the notes that end in one. `much`
 * scales how long they are. */
export function slidesIn(notes: PlannedNote[], much: number, baroque = false, on = HANDS.violin): Slides {
  const out: Slides = { actions: [], light: [], kinds: [], arrived: [] };
  if (!much) return out;
  const starts = [...new Set(notes.map((n) => n.start))];
  const sounding = during(notes);
  for (const t of starts) {
    const near = sounding(t);
    const to = near.filter((n) => same(n.start, t));
    const from = near.filter((n) => same(n.end, t) && n.start < t - 1e-6);
    // all that sounds goes with the hand, on the strings where it is
    const others = near.some((n) => n.start < t - 1e-6 && n.end > t + 1e-6);
    if (others || !to.length || to.length !== from.length) continue;
    const pairs = from.map((a) => ({ a, b: to.find((n) => n.string === a.string) }));
    if (!pairs.every(({ a, b }) => b && b.slurred && !a.plucked && !b.plucked && !a.rolled && !b.rolled && !a.grace && a.finger && b.finger)) continue;
    const [{ a, b }] = pairs;
    if (a.hand === undefined || b?.hand === undefined || a.hand === b.hand) continue;
    const carried = placeOf(b.hand, on) - placeOf(a.hand, on);
    const ways = pairs.map(({ a, b }) => {
      const [start, goal] = [mmOf(a.stop, on), mmOf(b!.stop, on)];
      // towards the new note, and never past it; the same finger goes all the way, closing
      // or opening the hand as it goes
      const along = Math.sign(goal - start) === Math.sign(carried);
      const way = !along ? 0 : a.finger === b!.finger ? goal - start : Math.sign(carried) * Math.min(Math.abs(carried), Math.abs(goal - start));
      // alone: the hand goes the other way, and the new finger waits for the beat
      return { string: a.string, start, goal, way, arrives: b!.stop, alone: !along };
    });
    if (Math.max(...ways.map((w) => Math.abs(w.way))) < LEAST_MM) continue;
    const since = Math.max(...from.map((n) => n.start));
    if (t - since < SINGS_S) continue;
    const most = Math.min(SHARE * (t - since), LONGEST_S);
    const lasts = Math.min(much * Math.min(travelTime(Math.abs(carried)), most), most);
    const other = pairs.find(({ a, b }) => a.finger !== b!.finger) ?? pairs[0];
    const { kind, sung } = chooseShift(other.a, other.b!, baroque);
    const steps = Math.max(2, Math.round(lasts / STEP_S));
    for (let k = 1; k < steps; k++) {
      const along = k / (steps - 1);
      const press = k === steps - 1 ? 1 : 1 - (1 - RELAXED) * Math.sin(Math.PI * along) ** 2;
      const slide = ways.map(({ string, start, goal, way, arrives, alone }) => {
        const there = along > HANDOVER[kind] || way === goal - start;
        if (!there || alone) return { string, stop: stopAt(start + way * eased(along), on), press };
        // exactly there at the end, so that the finger does not land afresh on the beat
        if (k === steps - 1) return { string, stop: arrives, press };
        return { string, stop: stopAt(goal - way * (1 - eased(along)), on), press };
      });
      out.actions.push({ time: t - lasts + (lasts * k) / steps, slide });
    }
    // down until the middle of the slide, then back until a little after it
    const dip = (from: number, to: number, a: number, b: number): void => {
      const n = Math.ceil((to - from) / STEP_S);
      for (let k = 1; k <= n; k++) out.light.push({ time: from + ((to - from) * k) / n, light: a + ((b - a) * (1 - Math.cos((Math.PI * k) / n))) / 2 });
    };
    const light = (sung ? LIGHT.sung : LIGHT.hidden) + LIGHT.varies * chance(out.kinds.length + 1);
    dip(t - lasts, t - lasts / 2, 1, light);
    dip(t - lasts / 2, t + BACK_S, light, 1);
    const there = out.actions[out.actions.length - 1].slide!;
    if (ways.every((w, i) => there[i].stop === w.arrives)) out.arrived.push(t);
    for (const n of from) n.slide = lasts;
    out.kinds.push(kind);
  }
  return out;
}
