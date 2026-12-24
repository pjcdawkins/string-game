/**
 * What the planner has to know of the instrument a score is for (its `instrument:` line, a
 * violin without one): the strings, what a hand reaches on them, and how they drift.
 */
import { STRINGS_OF } from "../src/instrument";
import type { InstrumentName } from "../src/instrument";
import { HANDS } from "./body";
import type { Hand } from "./body";
import type { Score } from "./score";

export interface Strung {
  instrument: InstrumentName;
  /** Lowest first, as everywhere: G D A E. */
  names: string[];
  freq: number[];
  midi: number[]; // the notes nearest the open strings
  /** The left hand, with `ease`. */
  hand: Hand;
  /** First position, without a body (`ease`): the highest stop that is no effort, and the
   * highest at all, in semitones above the open string. */
  easy: number;
  home: number;
  /** Two fingers this many semitones apart along the strings are a stretch. More can be held if
   * they are no further apart than `widest`, as a share of the string. */
  span: number;
  widest: number;
  /** How far each string sounds from where it is stopped, in cents, by bow speed (the app's
   * setting): sharp when driven hard, most of all if open and low, and otherwise a little
   * flat. `at` is for the open string at 0.2. */
  sharpening: { at: number; perSpeed: number; perSemitone: number }[];
}

const strung = (instrument: InstrumentName, rest: Omit<Strung, "instrument" | "names" | "freq" | "midi" | "hand">): Strung => {
  const freq = STRINGS_OF[instrument].map((s) => s.spec.f0);
  return {
    instrument,
    names: STRINGS_OF[instrument].map((s) => s.name[0]),
    freq,
    hand: HANDS[instrument],
    midi: freq.map((f) => Math.round(69 + 12 * Math.log2(f / 440))),
    ...rest,
  };
};

export const STRUNG: Record<InstrumentName, Strung> = {
  violin: strung("violin", {
    easy: 6,
    home: 7, // the fourth finger, a fifth up
    span: 6,
    widest: 0.34, // some 11 cm, for a tenth in first position (A3 C5)
    // fitted, to about a cent, to MODEL_NOTES "Double stops", "By ear"
    sharpening: [
      { at: 10, perSpeed: 180, perSemitone: 1.7 },
      { at: 4.7, perSpeed: 133, perSemitone: 1.25 },
      { at: 1.8, perSpeed: 70, perSemitone: 0.9 },
      { at: -0.6, perSpeed: 33, perSemitone: 0.45 },
    ],
  }),
  // a string twice as long: first to fourth finger is a minor third, or a major one extended
  cello: strung("cello", {
    easy: 5,
    home: 6, // the fourth finger, extended
    span: 4,
    widest: 0.2, // some 14 cm: a major third from the lowest place on the neck
    // averages, from the Suite's double stops: with the bow's noise the same note can go sharp
    // by 5 cents or not at all, so no finger can be placed better than to some 3
    sharpening: [
      { at: 2, perSpeed: 60, perSemitone: 0.4 },
      { at: 4.5, perSpeed: 60, perSemitone: 0.8 },
      { at: 5, perSpeed: 60, perSemitone: 0.9 },
      { at: 4.2, perSpeed: 60, perSemitone: 1 },
    ],
  }),
};

export function strungFor({ meta }: Pick<Score, "meta">): Strung {
  const name = meta.instrument ?? "violin";
  if (name !== "violin" && name !== "cello") throw new Error(`unknown instrument "${name}" (violin or cello)`);
  return STRUNG[name];
}
