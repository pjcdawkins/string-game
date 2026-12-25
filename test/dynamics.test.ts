import { describe, expect, it } from "vitest";
import { LENGTHS, playStroke } from "../reference/strokes";
import { bowFor } from "../src/player/dynamics";

describe("the bow for loud and soft", () => {
  it("is the usual one for the usual loudness", () => {
    for (const seconds of [0.05, 0.3, 2]) expect(bowFor(1, seconds)).toEqual({ speed: 1, pressure: 1, distance: 1 });
  });

  it("changes speed and pressure alike for a short note, and a soft one that crosses strings", () => {
    for (const loud of [0.5, 0.7, 1.5, 2]) {
      const { speed, pressure, distance } = bowFor(loud, 0.1);
      expect([speed, pressure, distance].map((v) => Number(v.toFixed(9)))).toEqual([loud, loud, 1]);
    }
    expect(bowFor(0.5, 2, "string")).toEqual({ speed: 0.5, pressure: 0.5, distance: 1 });
  });

  it("leans in under a loud slur, but no nearer the bridge", () => {
    expect(bowFor(2, 2, "finger")).toEqual({ ...bowFor(2, 2), distance: 1 });
    expect(bowFor(0.5, 2, "finger")).toEqual(bowFor(0.5, 2));
  });

  it("is lighter and further out for soft, heavier and nearer for loud, without a jump", () => {
    let before = bowFor(0.5, 2);
    for (let loud = 0.52; loud <= 2; loud += 0.02) {
      const bow = bowFor(loud, 2);
      expect(bow.pressure).toBeGreaterThan(before.pressure);
      expect(bow.distance).toBeLessThan(before.distance);
      expect(bow.pressure / before.pressure).toBeLessThan(1.1);
      before = bow;
    }
  });

  // a sample: scripts/bow-range.mjs plays many more
  it.each(["violin", "cello"] as const)("sounds the note, on a %s", (instrument) => {
    let wrong = 0;
    for (const loud of [0.5, 2]) {
      const { speed, pressure, distance } = bowFor(loud, 1);
      for (let i = 0; i < 24; i++) {
        const bow = { speed, pressure, contact: 1 - 0.12 * distance };
        const { right } = playStroke({ instrument, string: i % 4, semitone: [0, 2, 5][i % 3], way: i % 2 ? "turn" : "rest", bow, variant: i >> 1 });
        if (!right[LENGTHS.length - 1]) wrong++;
      }
    }
    expect(wrong).toBeLessThanOrEqual(3); // of 48; about 1% go wrong
  }, 20_000);
});
