import { describe, expect, it } from "vitest";
import { levelOf, noteLevel } from "../recording/loudness";
import { contactFor } from "../recording/plan";
import { STRINGS_OF } from "../src/instrument";
import type { InstrumentName } from "../src/instrument";

/** Each instrument played by itself, note after note with the same speed of the bow, and how loud that came out to the ear (after Moore and Glasberg, here as dB of bow; the player's own sums are simpler): string, semitones above the open one, loudness. */
const PLAYED: Record<InstrumentName, [number, number, number][]> = {
  cello: [[0, 0, 2], [0, 2, 2.1], [0, 4, 1.8], [0, 6, 0.1], [0, 8, 5.2], [0, 10, 2.6], [1, 0, 0.3], [1, 2, 1.2], [1, 4, 0.7], [1, 6, 2.1], [1, 8, 1], [1, 10, 1.7], [2, 0, 0], [2, 2, -1.1], [2, 4, -2.2], [2, 6, 1.4], [2, 8, -2.4], [2, 10, -0.9], [3, 0, -1.3], [3, 2, -2.3], [3, 4, -3], [3, 6, -1], [3, 8, -3.1], [3, 10, -3.6], [3, 12, -2.8]],
  violin: [[0, 0, 7.1], [0, 2, 7.4], [0, 4, 4.8], [0, 6, 8.6], [0, 8, 7.5], [0, 10, 10.4], [1, 0, 5.8], [1, 2, 5.1], [1, 4, 6.9], [1, 6, 5.6], [1, 8, 4.9], [1, 10, 6.2], [2, 0, 7], [2, 2, 1.2], [2, 4, 5], [2, 6, 1.2], [2, 8, 3.4], [2, 10, 2.5], [3, 0, 3], [3, 2, 0.2], [3, 4, 1.2], [3, 6, 0.9], [3, 8, -0.4], [3, 12, -3.4]],
};

describe("how loud the player expects a note to be", () => {
  it.each(["cello", "violin"] as const)("is how loud it is to the ear on the %s, next to other notes about as high", (instrument) => {
    const notes = PLAYED[instrument].map(([string, semitones, heard]) => {
      const freq = STRINGS_OF[instrument][string].spec.f0 * 2 ** (semitones / 12);
      return { x: Math.log2(freq), off: noteLevel(instrument, string, freq, contactFor([{ stop: 1 - 2 ** (-semitones / 12) }], 1, instrument)) - heard };
    });
    // without what it comes to from low to high
    const mean = (of: (n: { x: number; off: number }) => number): number => notes.reduce((sum, n) => sum + of(n), 0) / notes.length;
    const [mx, my] = [mean((n) => n.x), mean((n) => n.off)];
    const slope = mean((n) => (n.x - mx) * (n.off - my)) / mean((n) => (n.x - mx) ** 2);
    expect(Math.sqrt(mean((n) => (n.off - my - slope * (n.x - mx)) ** 2))).toBeLessThan(0.7); // by its level alone 1.9 on the violin
  });

  it("is 6 dB more for twice the speed or half the distance, and more for two strings than for either", () => {
    expect(noteLevel("cello", 3, 247, 0.94) - noteLevel("cello", 3, 247, 0.88)).toBeCloseTo(6.02, 1);
    const pair = [{ string: 1, freq: 294 }, { string: 2, freq: 440 }];
    for (const n of pair) expect(levelOf("violin", pair, 0.87)).toBeGreaterThan(noteLevel("violin", n.string, n.freq, 0.87) + 1);
  });
});
