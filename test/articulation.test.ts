import { describe, expect, it } from "vitest";
import { planPerformance } from "../recording/plan";
import { parseScore } from "../recording/score";
import corrente from "../recording/scores/bwv1004-2-corrente.txt?raw";

const score = parseScore(corrente);
const { notes } = planPerformance(score);
/** Seconds of silence before each note with a new bow in these bars, the first time they are played. */
const gaps = (from: number, to: number): { beat: number; length: number; gap: number; crosses: boolean }[] =>
  notes.flatMap((n, i) => {
    const before = notes[i - 1];
    if (!before || n.bar < from || n.bar > to || n.slurred || n.start < before.start + 0.04) return [];
    return [{ beat: n.beat, length: before.end - before.start, gap: n.start - before.end, crosses: n.string !== before.string }];
  });

describe("an articulation that matches from beat to beat", () => {
  it("lifts before the short note of every dotted figure, also where the line moves by step", () => {
    for (const bar of [3, 4, 6, 10]) {
      const short = gaps(bar, bar).filter((g) => Math.abs((g.beat % 1) - 0.75) < 0.01);
      expect(short.length, `bar ${bar}`).toBeGreaterThanOrEqual(3);
      for (const { gap } of short) expect(gap, `bar ${bar}`).toBeGreaterThan(0.09);
    }
  });

  it("lifts for a little longer where the old string rings on", () => {
    const long = gaps(1, 24).filter((g) => g.gap > 0.02 && g.length + g.gap > 0.3);
    const mean = (crosses: boolean): number => {
      const own = long.filter((g) => g.crosses === crosses).map((g) => g.gap / (g.length + g.gap));
      expect(own.length).toBeGreaterThan(3);
      return own.reduce((a, b) => a + b, 0) / own.length;
    };
    expect(mean(true)).toBeGreaterThan(1.1 * mean(false));
  });

  it("leaves notes of even length to the line: by step joined, at a leap apart", () => {
    const line = (bar: string): number[] => {
      const p = planPerformance(parseScore(`style: baroque\narticulation: lifted\ntime: 4/4\ntempo: 100\nstress: plain\nsection A\n1 | ${bar}`)).notes;
      return p.slice(1).map((n, i) => n.start - p[i].end);
    };
    const [step, , , leap] = line("A4/16 B4/16 C5/16 D5/16 F4/16 G4/16 A4/16 B4/16 C5/2.");
    expect(step).toBeCloseTo(0, 6);
    expect(leap).toBeGreaterThan(0.02);
  });
});
