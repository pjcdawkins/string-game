/** What playing a piece takes of its plan: the rest only explains it. The build makes one of these for each piece,
 * as a file (scripts/plans.mjs). */
import type { Plan } from "../../recording/plan";

export interface Playable extends Pick<Plan, "instrument" | "actions" | "duration"> {
  /** When each note starts, in order, but for the later notes of a chord or trill. */
  starts: number[];
}

export const playable = ({ instrument, actions, duration, notes }: Plan): Playable => ({
  instrument,
  actions,
  duration,
  starts: notes.filter((n, i) => n.bar !== notes[i - 1]?.bar || n.beat !== notes[i - 1].beat).map((n) => n.start),
});

/** As JSON, which would turn a number that is not finite into null without a word. */
export const packPlayable = (piece: Playable): string =>
  JSON.stringify(piece, (key, value: unknown) => {
    if (typeof value === "number" && !Number.isFinite(value)) throw new Error(`"${key}" is ${value} in a plan`);
    return value;
  });
