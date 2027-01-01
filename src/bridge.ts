/**
 * The curve of the bridge, and the angle at which the bow meets each string over it.
 * Lengths are in mm. Nothing that sounds uses it: see MODEL_NOTES "The curve of the bridge".
 *
 * A place `across` the strings is a number: 0 to 3 is on a string alone, as in STRINGS, and
 * halfway between two of them is on both.
 */
import type { InstrumentName } from "./instrument";

interface Bridge {
  radius: number; // of the arc that the strings lie on
  spread: number; // from the lowest string to the highest, in a straight line
}

/** Spreads are from Hans Jóhannsson's tables for a full-size violin and cello, and so is the cello's radius:
 * it is his fingerboard's, which the bridge follows. The violin's is makers' usual template. */
export const BRIDGES: Record<InstrumentName, Bridge> = {
  violin: { radius: 42, spread: 34 },
  cello: { radius: 70, spread: 47 },
};

/** How far the bow rolls from one string to the next, in radians. The strings are evenly spaced on
 * an arc, and the hair lies along it on one string and along the chord on two, which is halfway. */
export const stringStep = (instrument: InstrumentName): number => {
  const { radius, spread } = BRIDGES[instrument];
  return (2 * Math.asin(spread / 2 / radius)) / 3;
};

/** How far the bow is rolled at a place `across` the strings, in radians: 0 is level, halfway between the
 * middle two. On the lower strings the end of the bow beyond the higher ones is up, which is positive. */
export const bowRoll = (instrument: InstrumentName, across: number): number => (1.5 - across) * stringStep(instrument);

/** Where the bow is `across` the strings, on one of them or on two. */
export const acrossStrings = (string: number, second?: number): number => (string + (second ?? string)) / 2;
