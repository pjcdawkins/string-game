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

/** How a long note is played at half the usual loudness, and at an ff's (LOUDNESS in recording/bowing.ts). */
const SOFT = { loud: 0.5, bow: { speed: 0.65, pressure: 0.35, distance: 4 / 3 } };
const STRONG = { loud: 1.5, bow: { speed: 1.1, pressure: 2.3, distance: 0.79 } };

/** A note this short (seconds) is played with speed and pressure alike, from the usual place... */
const SHORT_S = 0.15;
/** ...and one this long with all the difference. */
const LONG_S = 0.4;

/** The bow for a note as loud as `loud` times the usual speed and pressure make it, which lasts
 * `seconds`. `slur`: a finger moves during the stroke, or the bow goes to another string. */
export function bowFor(loud: number, seconds: number, slur?: "finger" | "string"): DynamicBow {
  const leaning = slur === "string" && loud < 1 ? 0 : Math.max(0, Math.min(1, (seconds - SHORT_S) / (LONG_S - SHORT_S)));
  const { loud: at, bow } = loud < 1 ? SOFT : STRONG;
  /** A power of the loudness: `plain` without leaning, and through `leant` with all of it. */
  const share = (plain: number, leant: number): number => loud ** (plain + leaning * (Math.log(leant) / Math.log(at) - plain));
  return { speed: share(1, bow.speed), pressure: share(1, bow.pressure), distance: slur && loud > 1 ? 1 : share(0, bow.distance) };
}
