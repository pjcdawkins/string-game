import { describe, expect, it } from "vitest";
import { acrossStrings, bowRoll, stringStep } from "../src/bridge";
import { laneX } from "../src/scene/lanes";

const degrees = (radians: number): number => (radians * 180) / Math.PI;

describe("the curve of the bridge", () => {
  it("rolls the bow as far between strings as violinists do", () => {
    // between the double stops G-D and D-A 18 degrees, and 17 on to A-E: motion capture, Schoonderwaldt (2010)
    expect(degrees(stringStep("violin"))).toBeGreaterThan(14);
    expect(degrees(stringStep("violin"))).toBeLessThan(19);
  });

  it("is flatter on a cello", () => {
    expect(degrees(stringStep("cello"))).toBeCloseTo(13.1, 1);
  });

  it("raises the end of the bow beyond the higher strings when on the lower ones", () => {
    for (const name of ["violin", "cello"] as const) {
      const rolls = [0, 1, 2, 3].map((string) => bowRoll(name, string));
      expect(rolls[0]).toBeGreaterThan(rolls[1]);
      expect(rolls[1]).toBeGreaterThan(0);
      expect(rolls[2]).toBeCloseTo(-rolls[1], 12);
      expect(rolls[3]).toBeCloseTo(-rolls[0], 12);
    }
  });

  it("puts a double stop halfway, whichever string comes first", () => {
    expect(acrossStrings(2)).toBe(2);
    expect(acrossStrings(1, 2)).toBe(1.5);
    expect(acrossStrings(2, 1)).toBe(1.5);
    expect(bowRoll("violin", acrossStrings(0, 1))).toBeCloseTo((bowRoll("violin", 0) + bowRoll("violin", 1)) / 2, 12);
    expect(laneX(acrossStrings(2, 3), 0.88)).toBeCloseTo((laneX(2, 0.88) + laneX(3, 0.88)) / 2, 12);
  });
});
