import { describe, expect, it } from "vitest";
import { noteLevel } from "../recording/loudness";
import { contactFor } from "../recording/plan";
import { STRINGS_OF } from "../src/instrument";
import type { InstrumentName } from "../src/instrument";

/** Each instrument played by itself, note after note with the same speed of the bow, and how loud that came out (dB, as broadcast loudness is measured): string, semitones above the open one, level. */
const PLAYED: Record<InstrumentName, [number, number, number][]> = {
  cello: [[0, 0, 4.7], [0, 5, 6.9], [0, 7, 4], [0, 9, 8.7], [1, 0, 2.5], [1, 2, 5.4], [1, 5, 4.5], [1, 9, 6.1], [2, 0, 2.9], [2, 2, 2.9], [2, 4, -0.4], [2, 7, 2.8], [3, 0, 2], [3, 4, -1.9], [3, 5, 1.9], [3, 9, 2.5]],
  violin: [[0, 0, 6.1], [0, 2, 11.5], [0, 4, 3.6], [0, 7, 9.5], [1, 0, 7.5], [1, 4, 11.5], [1, 7, 13.8], [1, 9, 3.3], [2, 0, 13.3], [2, 2, 1.5], [2, 5, 5.5], [2, 9, 3.6], [3, 0, 5.5], [3, 2, 3.1], [3, 5, 6], [3, 7, 1.6], [3, 16, 0.9], [3, 20, 3.8], [3, 24, 1.4]],
};

describe("how loud the player expects a note to be", () => {
  it.each(["cello", "violin"] as const)("is how loud it is on the %s, low notes too", (instrument) => {
    const off = PLAYED[instrument].map(([string, semitones, level]) => {
      const stop = 1 - 2 ** (-semitones / 12);
      return noteLevel(instrument, string, STRINGS_OF[instrument][string].spec.f0 * 2 ** (semitones / 12), contactFor([{ stop }], 1, instrument)) - level;
    });
    const mean = off.reduce((a, b) => a + b, 0) / off.length;
    expect(Math.sqrt(off.reduce((sum, d) => sum + (d - mean) ** 2, 0) / off.length)).toBeLessThan(1); // by ear's measure for faint sounds it was 1.7
  });
});
