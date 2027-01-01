/**
 * Which finger plays what: the player's skill at sparing the hand. body.ts says how a
 * hand can hold the notes and how long it takes to move; this weighs one way against
 * another, for doublestops.ts to add up over the piece.
 */
import { HANDS, changeGrip, grips, placeOf } from "./body";
import type { Change, Grip, Hand, Stop } from "./body";

/** On the scale of COST in plan.ts. */
export const HAND_COST = {
  fourth: 0.3, // the weakest finger
  strain: 2, // one at the end of its reach
  shift: 1.5, // moving the hand at all...
  perMm: 0.02, // ...and how far, on a violin; the same for the same interval on a cello
  hop: 0.8, // one finger for two notes running
  high: 0.05, // per semitone above first position
  overOctave: 0.25, // per semitone above the octave on any string but the highest: short, thick and dull, with a neighbour that has the note lower down
  late: 40, // per second that a change takes too long
  octave: 3, // one that is not held with 1 and 4, but see awkwardOctave
  impossible: 100, // no hand could hold these; the lowest is held as if alone
};

export interface Fingered {
  grip: Grip;
  name: string; // tells it from the others for the same notes
  cost: number;
  impossible?: boolean; // only the lowest is held
}

const TOP = 3; // the highest string
/** The highest place of the hand in first position (semitones, for the first finger). */
const FIRST = 2;

/** An octave is held with 1 and 4. "Fingered" ones (1-3 and 2-4 in turn, which spare a
 * shift) are practical high up, where it is no wider than this (mm): from about the seventh
 * above the lower open string. */
const NARROW_MM = 45;
const awkwardOctave = ({ fingers: [a, b, more] }: Grip, hand: Hand): boolean => {
  if (!b || more || b.string !== a.string + 1 || b.semis !== a.semis + 5) return false;
  const apart = b.finger - a.finger;
  return apart < 2 || (apart === 2 && placeOf(b.semis, hand) - placeOf(a.semis, hand) > NARROW_MM);
};

const knownTo = new Map<Hand, Map<string, Fingered[]>>();

/** The ways to hold these stops, open strings left out, and how awkward each is. */
export function waysToHold(stops: Stop[], hand = HANDS.violin): Fingered[] {
  let known = knownTo.get(hand);
  if (!known) knownTo.set(hand, (known = new Map()));
  const key = stops.map((s) => `${s.string}:${s.semis}`).join(" ");
  let ways = known.get(key);
  if (!ways) {
    let extra = 0;
    let found = grips(stops, hand);
    if (!found.length) {
      found = grips([stops.reduce((a, b) => (b.semis < a.semis ? b : a))], hand);
      extra = HAND_COST.impossible;
    }
    ways = found.map((grip) => ({
      grip,
      ...(extra && { impossible: true }),
      name: `${grip.hand} ${grip.fingers.map((f) => f.finger).join("")}`,
      cost:
        extra +
        HAND_COST.strain * grip.strain +
        (awkwardOctave(grip, hand) ? HAND_COST.octave : 0) +
        HAND_COST.high * Math.max(0, grip.hand - FIRST) +
        HAND_COST.overOctave * grip.fingers.reduce((sum, f) => sum + (f.string < TOP ? Math.max(0, f.semis - 12) : 0), 0) +
        (grip.fingers.some((f) => f.finger === 4) ? HAND_COST.fourth : 0),
    }));
    known.set(key, ways);
  }
  return ways;
}

/** The ways to hold a rolled chord that no hand could hold at once: a grip for each of the
 * bow's `steps`, and the seconds it takes to get from the first to the last, of the `has` a
 * step lasts. A note that sounds in two steps keeps its finger. */
export function waysToRoll(steps: Stop[][], has: number, hand = HANDS.violin): (Fingered & { grips: Grip[]; within: number })[] {
  let found = waysToHold(steps[0], hand).filter((w) => !w.impossible).map((w) => ({ ...w, grips: [w.grip], within: 0 }));
  steps.slice(1).forEach((stops, k) => {
    const shared = stops.filter((s) => steps[k].some((b) => b.string === s.string && b.semis === s.semis));
    const on = (grip: Grip, s: Stop): number | undefined => grip.fingers.find((f) => f.string === s.string && f.semis === s.semis)?.finger;
    const best = new Map<string, (typeof found)[number]>();
    for (const w of found) {
      for (const next of waysToHold(stops, hand)) {
        if (next.impossible || (shared.length && w.grip.hand !== next.grip.hand) || shared.some((s) => on(w.grip, s) !== on(next.grip, s))) continue;
        const { cost, needed } = costOfChange(w.grip, next.grip, has, hand);
        const way = { ...next, name: `${w.name} ${next.name}`, cost: w.cost + cost + next.cost, grips: [...w.grips, next.grip], within: w.within + needed };
        const key = `${w.grips[0].hand} ${w.grips[0].fingers.map((f) => f.finger).join("")} ${next.name}`;
        if (way.cost < (best.get(key)?.cost ?? Infinity)) best.set(key, way);
      }
    }
    found = [...best.values()];
  });
  return found;
}

/** What a baroque player gives to be in first position, where the strings are long and open, per
 * note played above it: they go up for what is out of reach, or for a phrase, and come home. */
export const HOME = { away: 1, higher: 0.1 }; // ...and more per semitone
/** Anyone else gives this much of that: enough to play a simple tune there, and not to come home from a high passage. */
const HOMELY = 0.05;
export const awayFromHome = (grip: Grip, baroque = true): number => (grip.hand > FIRST ? (baroque ? 1 : HOMELY) * (HOME.away + HOME.higher * (grip.hand - FIRST)) : 0);
/** Any player starts in first position, baroque or not: to start above it costs a shift, and as much as a baroque player
 * minds being there. With only HOMELY of that, short simple tunes start up the neck. */
export const startAt = (grip: Grip): number => (grip.hand > FIRST ? HAND_COST.shift + awayFromHome(grip) : 0);

const changes = new WeakMap<Grip, WeakMap<Grip, Change>>(); // a search compares the same grips over and over
function change(from: Grip, to: Grip, hand: Hand): Change {
  let known = changes.get(from);
  if (!known) changes.set(from, (known = new WeakMap()));
  let found = known.get(to);
  if (!found) known.set(to, (found = changeGrip(from, to, hand)));
  return found;
}

/** The price of going from one grip to the next in `has` seconds, and the seconds it needs. */
export function costOfChange(from: Grip, to: Grip, has: number, hand = HANDS.violin): { cost: number; needed: number } {
  const { seconds: needed, shiftMm, hopMm } = change(from, to, hand);
  const moving = shiftMm ? HAND_COST.shift + HAND_COST.perMm * shiftMm * (HANDS.violin.stringMm / hand.stringMm) : hopMm ? HAND_COST.hop : 0;
  return { cost: moving + HAND_COST.late * Math.max(0, needed - has), needed };
}
