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
  }),
  // a string twice as long: first to fourth finger is a minor third, or a major one extended
  cello: strung("cello", {
    easy: 5,
    home: 6, // the fourth finger, extended
    span: 4,
    widest: 0.2, // some 14 cm: a major third from the lowest place on the neck
  }),
};

export function strungFor({ meta }: Pick<Score, "meta">): Strung {
  const name = meta.instrument ?? "violin";
  if (name !== "violin" && name !== "cello") throw new Error(`unknown instrument "${name}" (violin or cello)`);
  return STRUNG[name];
}
