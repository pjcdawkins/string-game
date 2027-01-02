/**
 * How the bow gets from one contact point to the next.
 *
 * Every note has a place on the string that suits it best: nearer the bridge the higher it is
 * stopped or the louder it is, further out where a string is met by a moving bow. The bow cannot
 * jump there. While it is on the string its hair does not slide sideways: it is drawn a little
 * aslant, and so drifts along the string as it travels, by no more than its own travel times that
 * slant. A slow bow hardly drifts, one that has stopped to turn not at all, and only one in the air is free.
 *
 * So the player looks ahead and compromises. Each moment away from the best place has a cost, and so
 * has the slant. In long notes the bow goes nearly all the way, setting off before the
 * change; in quick ones it stays between the places they want; a trill does not move it. The two ways
 * of being off are not alike. Too near the bridge can be made up for with weight. Too far
 * from it, a stopped note can jump an octave, whatever the weight. So the bow errs towards the bridge;
 * but on two strings, where too near fails the lower note as too far fails the higher, neither way.
 *
 * Like the wrist (wrist.ts) this needs to know what is coming, so it is for pieces and not
 * for live playing. Measured in MODEL_NOTES.md, "The bow drifts along the string".
 */
import { distinct, timesOf } from "./times";
import type { Curve } from "./wrist";

/** The cost of a slant (its tangent, squared) against that of being off the best place (as a share
 * of its distance from the bridge, squared), each for as long as it lasts. */
const SLANT = 3;
/** The most it can be aslant (its tangent, some 11 degrees with what follows), whatever that costs. It goes by the speed at each step, before the arm
 * takes a little off it for the grip, so around a turn it can be a fraction of a mm over. */
const MOST_SLANT = 0.17;
/** Being too far from the bridge costs this many times more than being too near, and so does being
 * off either way on two strings. */
const STRICT = 12;
/** Which side the bow is on at each moment, and where it would be too much aslant, depend on the path,
 * and the path on them, so it is worked out this many times over. */
const ROUNDS = 20;
/** The least force that keeps a string in one slip a period goes with 1 / distance squared. This
 * much of it is made up where the bow is nearer the bridge than is best: 2 would be all. With 1, a phrased
 * Caprice had twice as many wrong notes (MODEL_NOTES "Leaning in more"). */
const LEAN = 1.5;
/** Bow hair, in mm, that passes in a second at speed 1 of the model. */
const HAIR_MM = 570;
/** Lifted, the bow goes along the string as freely as if it were drawn at this pace (mm/s)... */
const AIR_MM = 2000;
/** ...and it does not matter where it is, or hardly: enough to have an answer. */
const AIR_CARES = 0.001;
/** A bow that has stopped (mm/s): not zero, to divide by, but too slow to drift at all. */
const STOPPED_MM = 0.1;
const STEP_S = 0.01;
/** A smaller move than this (mm) is not worth a new control. */
const LEAST_MM = 0.05;

/** Reads a curve at times that only go forward. */
function reader(curve: Curve): (time: number) => number {
  let i = 0;
  return (time) => {
    while (curve[i + 1]?.time <= time + 1e-9) i++;
    return curve[i].value;
  };
}

/** The bow as planned, over time. Places are fractions from the nut. */
export interface Drawn {
  wanted: Curve; // where it would best be, jumps and all
  velocity: Curve;
  on: Curve; // the string: over 0.5, or not
  pair: Curve; // two strings are under the bow: over 0.5, or not
  end: number; // seconds
  stringMm: number;
}

/**
 * Where the bow is instead. The path with the least cost solves a chain of linear
 * equations, one for each step and its two neighbours: down the chain and back up, once a round.
 */
export function drift({ wanted, velocity, on, pair, end, stringMm }: Drawn): Curve {
  if (!wanted.length || !velocity.length || !on.length || !pair.length) return wanted;
  const count = Math.ceil(end / STEP_S) + 1;
  const [wantedAt, speedAt, onAt, pairAt] = [wanted, velocity, on, pair].map(reader);
  const best = new Float64Array(count); // mm from the bridge
  const cares = new Float64Array(count); // about being there
  const paired = new Uint8Array(count);
  const most = new Float64Array(count).fill(Infinity); // mm it can move in this step
  const holds = new Float64Array(count + 1); // on to the place a step earlier; the first and last have no neighbour
  for (let i = 0; i < count; i++) {
    const time = i * STEP_S;
    const bowed = onAt(time) > 0.5;
    const pace = bowed ? Math.max(STOPPED_MM, Math.abs(speedAt(time)) * HAIR_MM) : AIR_MM;
    best[i] = (1 - wantedAt(time)) * stringMm;
    paired[i] = pairAt(time) > 0.5 ? 1 : 0;
    cares[i] = ((bowed ? 1 : AIR_CARES) * STEP_S) / best[i] ** 2;
    if (bowed) most[i] = pace * STEP_S * MOST_SLANT;
    if (i) holds[i] = SLANT / (pace ** 2 * STEP_S);
  }
  const passed = new Float64Array(count);
  const at = new Float64Array(count); // starts at the bridge: nowhere too far
  for (let round = 0; round < ROUNDS; round++) {
    for (let i = 0; i < count; i++) {
      const cost = cares[i] * (paired[i] || at[i] > best[i] ? STRICT : 1); // at[i] is still the last round's
      const own = cost + holds[i] + holds[i + 1] - (i ? holds[i] * passed[i - 1] : 0);
      passed[i] = holds[i + 1] / own;
      at[i] = (cost * best[i] + (i ? holds[i] * at[i - 1] : 0)) / own;
    }
    for (let i = count - 2; i >= 0; i--) at[i] += passed[i] * at[i + 1];
    for (let i = 1; i < count; i++) holds[i] *= Math.max(1, Math.abs(at[i] - at[i - 1]) / most[i]);
  }
  const place: Curve = [];
  let last = Infinity;
  at.forEach((mm, i) => {
    if (Math.abs(mm - last) < LEAST_MM) return;
    last = mm;
    place.push({ time: i * STEP_S, value: 1 - mm / stringMm });
  });
  return place;
}

/** The bow's force, with more weight where it is nearer the bridge than is best. */
export function leanIn(force: Curve, wanted: Curve, place: Curve): Curve {
  if (!force.length || !wanted.length || !place.length) return force;
  const [forceAt, wantedAt, placeAt] = [force, wanted, place].map(reader);
  const times = distinct(timesOf([force, wanted, place]));
  return Array.from(
    times.filter((time) => time >= force[0].time),
    (time) => ({ time, value: forceAt(time) * Math.max(1, (1 - wantedAt(time)) / (1 - placeAt(time))) ** LEAN })
  );
}
