import { describe, expect, it } from "vitest";
import { leverAt } from "../recording/bowing";
import { planPerformance } from "../recording/plan";
import type { Action } from "../recording/plan";
import { parseScore } from "../recording/score";
import { perform } from "../src/pieces/perform";
import { leanInto, letGo } from "../src/player/wrist";
import type { Curve } from "../src/player/wrist";

const at = (curve: Curve, time: number): number => curve.filter((e) => e.time <= time + 1e-9).pop()!.value;
const score = (bars: string, header = "stress: plain\n"): ReturnType<typeof parseScore> => parseScore(`time: 4/4\ntempo: 60\n${header}section A\n${bars}`);
const plan = (bars: string, header?: string): ReturnType<typeof planPerformance> => planPerformance(score(bars, header), { shape: 0, even: 0, phrasing: 0, swell: 0 });
const strokes = (actions: Action[]): Action[] => actions.filter((a) => a.bow);

describe("a bow held at one end", () => {
  it("presses less the further from the hand, more so where the player evens out less", () => {
    const weights = [-1.1, -0.5, 0, 0.5, 1.1].map((x) => leverAt(x, false));
    weights.slice(1).forEach((w, i) => expect(w).toBeLessThan(weights[i]));
    expect(leverAt(0, false)).toBeCloseTo(1, 9);
    expect(leverAt(-1.1, true) / leverAt(1.1, true)).toBeGreaterThan(leverAt(-1.1, false) / leverAt(1.1, false));
  });

  it("fades in a down bow and gathers in an up bow, without a rule for either", () => {
    for (const { bow, rings } of strokes(plan("1 | A4/2 B4/2\n2 | A4/2 B4/2").actions)) expect(Math.sign(rings!)).toBe(bow);
  });
});

describe("a freely drawn bow", () => {
  it("gives a quick stroke more speed, and as much more weight, but not one too short to get up to speed", () => {
    const quicker = (length: string, tempo: number): [number, number] => {
      const [short, long] = [`1 | ${`A4/${length} `.repeat(Number(length)).trim()}\n2 | A4/1`, "1 | A4/1\n2 | A4/1"].map(
        (bars) => strokes(planPerformance(score(bars), { shape: 0, even: 0, phrasing: 0, swell: 0, tempo }).actions)[0],
      );
      return [short.speed! / long.speed!, short.force! / long.force!];
    };
    for (const ratio of quicker("16", 60)) expect(ratio).toBeGreaterThan(1.2);
    for (const ratio of quicker("16", 200)) expect(ratio).toBeLessThan(1.2);
  });

  it("wins back a slur's hair with a single note that is faster, but not as much heavier", () => {
    const bar = "D4/16( E4/16 F4/16) G4/16 ".repeat(4).trim();
    const all = strokes(plan([1, 2, 3, 4].map((n) => `${n} | ${bar}`).join("\n"), "style: baroque\nstress: plain\n").actions).slice(4, -4);
    const mean = (dir: number, of: "speed" | "force"): number => {
      const some = all.filter((a) => a.bow === dir).map((a) => a[of]!);
      return some.reduce((x, y) => x + y) / some.length;
    };
    const faster = mean(-1, "speed") / mean(1, "speed");
    expect(faster).toBeGreaterThan(1);
    expect(mean(-1, "force") / mean(1, "force")).toBeLessThan(faster);
  });

  it("is not drawn so with `draw` 0", () => {
    const { actions } = planPerformance(score("1 | A4/4 B4/4 A4/4 B4/4"), { draw: 0 });
    expect(actions.some((a) => a.rings || a.leans)).toBe(false);
  });
});

describe("emphasis in a joined line", () => {
  const firmer: Curve = [{ time: 0, value: 0.4 }, { time: 1, value: 0.8 }];

  it("goes on from the last stroke and grows into its own weight", () => {
    const leant = leanInto(firmer, [{ time: 1, end: 2, leans: 1 }]);
    expect(at(leant, 1)).toBeCloseTo(0.4, 6);
    expect(at(leant, 1.09)).toBeGreaterThan(0.5);
    expect(at(leant, 1.09)).toBeLessThan(0.7);
    expect(at(leant, 1.3)).toBeCloseTo(0.8, 6);
    // a lighter stroke has nothing to lean into
    const lighter: Curve = [{ time: 0, value: 0.8 }, { time: 1, value: 0.4 }];
    expect(at(leanInto(lighter, [{ time: 1, end: 2, leans: 1 }]), 1)).toBeCloseTo(0.4, 6);
  });

  it("keeps the weight that a cello, or a string that is still, needs at once", () => {
    const steady: Curve = [{ time: 0, value: 0.2 }];
    expect(at(leanInto(firmer, [{ time: 1, end: 2, leans: 1, crossing: true }], steady), 1)).toBeCloseTo(0.8, 6);
    expect(at(leanInto(firmer, [{ time: 1, end: 2, leans: 1 }], steady, true), 1)).toBeCloseTo(0.8, 6);
  });

  it("leaves an accent in the score, and a chord, their start", () => {
    const third = (note: string): number => strokes(plan(`1 | A4/4 B4/4 ${note} B4/4`).actions)[2].leans ?? 0;
    expect([third("A4/4"), third("A4/4>"), third("[D4 A4 F5]/4")]).toEqual([1, 0, 0]);
  });
});

describe("the end of a stroke", () => {
  const steady: Curve = [{ time: 0, value: 0.4 }];

  it("takes the weight off a bow that is lifted, while it still moves", () => {
    const stroke = [{ time: 0, end: 0.3, rings: 0.1, lifts: true }];
    expect(at(letGo(steady, stroke, "speed"), 0.298) / 0.4).toBeGreaterThan(0.9);
    expect(at(letGo(steady, stroke, "force"), 0.27) / 0.4).toBeGreaterThan(0.85);
    expect(at(letGo(steady, stroke, "force"), 0.298) / 0.4).toBeLessThan(0.35);
  });

  it("keeps a joined one going, with no stop on the string", () => {
    const { actions, duration } = plan("1 | A4/4 B4/4 A4/4 B4/4");
    const { track, strokes: starts } = perform(actions, duration);
    const speed = track.controls.filter((c) => c.name === "bowVelocity");
    for (const turn of starts.slice(1)) expect(Math.abs(at(speed, turn - 0.02))).toBeGreaterThan(0.8 * Math.abs(at(speed, turn - 0.2)));
  });
});
