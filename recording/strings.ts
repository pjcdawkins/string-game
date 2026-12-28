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
  /** The left hand. */
  hand: Hand;
}

const strung = (instrument: InstrumentName): Strung => {
  const freq = STRINGS_OF[instrument].map((s) => s.spec.f0);
  return {
    instrument,
    names: STRINGS_OF[instrument].map((s) => s.name[0]),
    freq,
    hand: HANDS[instrument],
    midi: freq.map((f) => Math.round(69 + 12 * Math.log2(f / 440))),
  };
};

export const STRUNG: Record<InstrumentName, Strung> = { violin: strung("violin"), cello: strung("cello") };

export function strungFor({ meta }: Pick<Score, "meta">): Strung {
  const name = meta.instrument ?? "violin";
  if (name !== "violin" && name !== "cello") throw new Error(`unknown instrument "${name}" (violin or cello)`);
  return STRUNG[name];
}
