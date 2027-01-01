import { describe, expect, it } from "vitest";
import { crossingsAround } from "../recording/bowing";
import { planPerformance } from "../recording/plan";
import { parseScore } from "../recording/score";
import assai from "../recording/scores/bwv1005-4-allegro-assai.txt?raw";

const around = (strings: number[], lasts: number): number => {
  const held = strings.map((string, i) => ({ time: i * lasts, strings: [string] }));
  return crossingsAround(held, [{ from: 0, to: strings.length * lasts }])[0];
};

describe("where many string crossings are played", () => {
  it("knows a passage of them: quick, and to and fro", () => {
    expect(around([1, 2, 1, 2, 1, 2, 1, 2], 0.12)).toBe(1);
    expect(around([1, 2, 1, 2, 1, 2, 1, 2], 0.5)).toBe(0);
    expect(around([1, 1, 1, 1, 1, 1, 1, 1], 0.12)).toBe(0);
    expect(around([1, 1, 1, 1, 2, 2, 2, 2], 0.12)).toBe(0); // one unhurried crossing
  });

  it("keeps them near two thirds of the way along, whatever the slurs do, without a whoosh to get there", () => {
    const { actions, notes, retakes, duration } = planPerformance(parseScore(assai));
    const strokes = actions.filter((a) => a.bow && a.bowX !== undefined);
    const held = [...new Set(notes.map((n) => n.start))].sort((a, b) => a - b).map((time) => ({ time, strings: notes.filter((n) => n.start <= time + 1e-6 && n.end > time + 1e-6).map((n) => n.string) })).filter((h) => h.strings.length);
    const times = strokes.map((s, i) => ({ from: s.time, to: strokes[i + 1]?.time ?? duration }));
    const crosses = crossingsAround(held, times);
    const onHair = (x: number): number => (x + 1.1) / 2.2;
    const [off, all] = strokes.reduce(([o, w], s, i) => [o + crosses[i] * Math.abs(onHair(s.bowX!) - 2 / 3), w + crosses[i]], [0, 0]);
    expect(off / all).toBeLessThan(0.17); // it was 0.24, with the bow at the heel or the point for bars on end
    expect(retakes).toBeLessThan(4);
    strokes.slice(1).forEach((s, i) => {
      if (!s.retake && s.time - strokes[i].time < 0.6) expect(Math.abs(onHair(s.bowX!) - onHair(strokes[i].bowX!))).toBeLessThan(0.45);
    });
  });
});
