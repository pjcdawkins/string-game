import { describe, expect, it } from "vitest";
import { crossingCost, crossingsOf } from "../recording/bowing";
import caprice from "../recording/scores/paganini-op1-24.txt?raw";
import { planPerformance } from "../recording/plan";
import { parseScore } from "../recording/score";

const [HEEL, POINT] = [-1.1, 1.1];
const one = { from: 0, to: 10 };
/** What a single crossing costs in a stroke that stays at `x`. */
const cost = (strings: [number[], number[]], lasts: number, x: number, instrument: "violin" | "cello" = "violin"): number => {
  const held = [0, lasts, 2 * lasts].map((time, i) => ({ time, strings: strings[i % 2] }));
  return crossingCost(crossingsOf(held, [{ from: 0, to: 1.5 * lasts }], instrument)[0], x, x);
};

describe("how far the hand goes in a crossing", () => {
  it("costs far more at the point than at the heel", () => {
    const [heel, point] = [HEEL, POINT].map((x) => cost([[1], [2]], 0.15, x));
    expect(point / heel).toBeCloseTo((0.72 / 0.07) ** 2, 6);
    expect(heel).toBeLessThan(0.05);
    expect(point).toBeGreaterThan(1);
  });

  it("is an effort only among quick notes", () => {
    expect(cost([[1], [2]], 1, POINT)).toBeLessThan(0.01);
  });

  it("goes by how far the bow has to turn", () => {
    const x = 0.2;
    expect(cost([[0], [2]], 0.15, x) / cost([[0], [1]], 0.15, x)).toBeCloseTo(4, 6);
    expect(cost([[1], [1, 2]], 0.15, x) / cost([[1], [2]], 0.15, x)).toBeCloseTo(0.25, 6);
    expect(cost([[1], [2]], 0.15, x, "cello")).toBeLessThan(cost([[1], [2]], 0.15, x)); // a flatter bridge
  });

  it("counts each crossing where the bow is by then", () => {
    const held = [0, 1, 2].map((time) => ({ time, strings: [time % 2] }));
    const at = (time: number, from: number, to: number): number => crossingCost(crossingsOf([{ time: 0, strings: [0] }, { time, strings: [1] }, { time: 2 * time, strings: [0] }], [{ from: 0, to: 1.5 * time }], "violin")[0], from, to);
    expect(at(1, HEEL, POINT)).toBeGreaterThan(at(1, POINT, HEEL)); // two thirds of the way through
    const [first, second] = crossingsOf(held, [{ from: 0, to: 1 }, { from: 1, to: 2 }], "violin");
    expect(crossingCost(first, 0, 0)).toBe(0); // it belongs to the stroke that it starts
    expect(crossingCost(second, 0, 0)).toBeGreaterThan(0);
    expect(crossingsOf([], [one], "violin")).toEqual([[0, 0, 0]]);
  });

  it("brings quick crossings nearer the heel, and leaves other music where it was", () => {
    const places = [0, 1].map((arm) => {
      const { actions, notes } = planPerformance(parseScore(caprice), { arm });
      const starts = actions.filter((a) => a.bow && a.bowX !== undefined);
      return (from: number, to: number): number => {
        const [a, b] = [notes.find((n) => n.bar === from)!.start, notes.find((n) => n.bar === to + 1)!.start];
        const own = starts.filter((s) => s.time > a - 1e-3 && s.time < b - 1e-3);
        return own.reduce((sum, s) => sum + s.bowX!, 0) / own.length;
      };
    });
    const moved = (from: number, to: number): number => places[1](from, to) - places[0](from, to);
    expect(moved(61, 68)).toBeLessThan(-0.2); // back and forth over the strings: a tenth of the hair and more
    expect(Math.abs(moved(25, 36))).toBeLessThan(0.05); // slurred octaves
  });
});
