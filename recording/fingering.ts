/**
 * Which finger plays what: the player's skill at sparing the hand. body.ts says how a
 * hand can hold the notes and how long it takes to move; this weighs one way against
 * another, for doublestops.ts to add up over the piece.
 */
import { grips, moveBetween } from "./body";
import type { Grip, Move, Stop } from "./body";

/** On the scale of COST in plan.ts. */
export const HAND_COST = {
  fourth: 0.3, // the weakest finger
  strain: 2, // one at the end of its reach
  shift: 1.5, // moving the hand at all...
  perMm: 0.02, // ...and how far
  hop: 0.8, // one finger for two notes running
  high: 0.05, // per semitone above first position
  late: 40, // per second that a move takes too long
  impossible: 100, // no hand could hold these; the lowest is held as if alone
};

/** The most of a note that can be given up to move on to the next. */
const LEAVE_EARLY = 0.5;

export interface Fingered {
  grip: Grip;
  name: string; // tells it from the others for the same notes
  cost: number;
}

const known = new Map<string, Fingered[]>();

/** The ways to hold these stops, open strings left out, and how awkward each is. */
export function waysToHold(stops: Stop[]): Fingered[] {
  const key = stops.map((s) => `${s.string}:${s.semis}`).join(" ");
  let ways = known.get(key);
  if (!ways) {
    let extra = 0;
    let found = grips(stops);
    if (!found.length) {
      found = grips([stops.reduce((a, b) => (b.semis < a.semis ? b : a))]);
      extra = HAND_COST.impossible;
    }
    ways = found.map((grip) => ({
      grip,
      name: `${grip.hand} ${grip.fingers.map((f) => f.finger).join("")}`,
      cost:
        extra +
        HAND_COST.strain * grip.strain +
        HAND_COST.high * Math.max(0, grip.hand - 2) +
        (grip.fingers.some((f) => f.finger === 4) ? HAND_COST.fourth : 0),
    }));
    known.set(key, ways);
  }
  return ways;
}

/** The notes the hand comes from. */
export interface Leaving {
  sounds: number; // seconds that they sound, before any rest
  rest: number;
  open: boolean; // the hand is already free
}

/** The least time from the start of one note to the next that lets the hand move
 * between, if `ease` scales how long moves take. */
export function timeNeeded(move: Move, { sounds, rest, open }: Leaving, ease: number): number {
  const moving = move.seconds * ease;
  const stays = open ? 0 : (1 - LEAVE_EARLY) * sounds;
  return Math.max(sounds + rest, stays + moving);
}

export function costOfMove(from: Grip, to: Grip, leaving: Leaving, ease: number): { cost: number; needed: number } {
  const move = moveBetween(from, to);
  const has = leaving.sounds + leaving.rest;
  if (!move.mm) return { cost: 0, needed: has };
  const needed = timeNeeded(move, leaving, ease);
  const cost = (move.shift ? HAND_COST.shift + HAND_COST.perMm * move.mm : HAND_COST.hop) + HAND_COST.late * (needed - has);
  return { cost, needed };
}
