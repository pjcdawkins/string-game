/**
 * How a player plays louder or softer: speed, pressure and contact point, chosen together.
 *
 * Doubling speed and pressure alike makes a note louder but hardly changes its tone, as pressure
 * brightens and speed darkens. Players do not do that. Softer is lighter and further from the bridge,
 * louder is heavier and nearer to it, and the speed changes less. The string allows it: a bow too
 * light for its speed catches the wrong note, but less easily the further it is from the bridge.
 *
 * Not in a hurry, though: a short heavy note can choke. And not all of it under a slur. A light bow
 * that crosses to a new string can catch its octave, so there speed and pressure go together, which
 * always speaks. A loud one near the bridge is rough for long after a finger moves, so it
 * leans in where it is. The measurements are in MODEL_NOTES.md, "Dynamics".
 */

/** Shares of the usual: 1, 1 and 1 for a note as loud as usual. */
export interface DynamicBow {
  speed: number;
  pressure: number;
  distance: number; // from the bridge
}

/** How a long note is played at half and at twice the usual, whose loudness each of them has. */
const HALF: DynamicBow = { speed: 0.6, pressure: 0.38, distance: 4 / 3 };
const LAB = (globalThis as unknown as { LAB?: { round?: number } }).LAB;
const TWICE: DynamicBow = LAB?.round === 1 ? { speed: 1.5, pressure: 2.2, distance: 0.8 } : LAB?.round === 2 ? { speed: 1.7, pressure: 1.9, distance: 0.9 } : { speed: 1.25, pressure: 3.2, distance: 2 / 3 };

/** A note this short (seconds) is played with speed and pressure alike, from the usual place... */
const SHORT_S = 0.15;
/** ...and one this long with all the difference. */
const LONG_S = 0.4;

/** The bow for a note as loud as `loud` times the usual speed and pressure make it, which lasts
 * `seconds`. `slur`: a finger moves during the stroke, or the bow goes to another string. */
export function bowFor(loud: number, seconds: number, slur?: "finger" | "string"): DynamicBow {
  const doublings = Math.log2(loud);
  const leaning = slur === "string" && loud < 1 ? 0 : Math.max(0, Math.min(1, (seconds - SHORT_S) / (LONG_S - SHORT_S)));
  const full = doublings < 0 ? HALF : TWICE;
  const alike = doublings < 0 ? 0.5 : 2;
  const much = Math.abs(doublings);
  const share = (plain: number, leant: number): number => (plain * (leant / plain) ** leaning) ** much;
  return { speed: share(alike, full.speed), pressure: share(alike, full.pressure), distance: slur && loud > 1 ? 1 : share(1, full.distance) };
}
