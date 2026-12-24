import { describe, expect, it } from "vitest";
import { grips, moveBetween, placeOf } from "../recording/body";
import type { Grip } from "../recording/body";
import { planPerformance } from "../recording/plan";
import { parseScore } from "../recording/score";
import { makeRoom } from "../recording/timing";
import capriceText from "../recording/scores/paganini-op1-24.txt?raw";
import sarabandaText from "../recording/scores/bwv1004-3-sarabanda.txt?raw";

const caprice = parseScore(capriceText);
const at = (hand: number, found: Grip[]): Grip | undefined => found.filter((g) => g.hand === hand).sort((a, b) => a.strain - b.strain)[0];

describe("the left hand", () => {
  it("has four fingers, a tone or a semitone apart in first position", () => {
    expect([2, 3, 4, 5, 7].map((semis) => at(2, grips([{ string: 0, semis }]))!.fingers[0].finger)).toEqual([1, 2, 2, 3, 4]);
    expect(at(2, grips([{ string: 0, semis: 7 }]))!.strain).toBe(0);
    expect(at(2, grips([{ string: 0, semis: 12 }]))).toBeUndefined();
  });

  it("reaches a tenth but not much more, and more semitones higher up", () => {
    const pair = (a: number, b: number): Grip[] => grips([{ string: 0, semis: a }, { string: 1, semis: b }]);
    expect(pair(2, 10).length).toBeGreaterThan(0); // A3 C5
    expect(pair(1, 11)).toEqual([]);
    expect(pair(13, 24).length).toBeGreaterThan(0);
  });

  it("lays one finger across two strings, but never on two places", () => {
    const fifth = grips([{ string: 1, semis: 4 }, { string: 2, semis: 4 }]);
    expect(fifth.some((g) => g.fingers[0].finger === g.fingers[1].finger)).toBe(true);
    for (const g of grips([{ string: 1, semis: 4 }, { string: 2, semis: 5 }])) expect(g.fingers[0].finger).toBeLessThan(g.fingers[1].finger);
  });

  it("takes longer to go further, and no time to put down a free finger", () => {
    const grip = (hand: number, finger: number, semis: number): Grip => ({ hand, fingers: [{ string: 2, semis, finger }], strain: 0 });
    expect(moveBetween(grip(2, 1, 2), grip(2, 3, 5)).seconds).toBe(0);
    const near = moveBetween(grip(2, 1, 2), grip(5, 1, 5));
    const far = moveBetween(grip(2, 1, 2), grip(14, 1, 14));
    expect(near.shift && far.shift).toBe(true);
    expect(near.mm).toBeCloseTo(placeOf(5) - placeOf(2), 9);
    expect(far.seconds).toBeGreaterThan(near.seconds);
    expect(moveBetween(grip(2, 1, 2), grip(2, 1, 1))).toMatchObject({ shift: false });
  });
});

describe("making room", () => {
  const ticks = Array.from({ length: 21 }, (_, i) => i);
  const strict = (t: number): number => t / 10;

  it("keeps strict time where nothing is needed", () => {
    expect(makeRoom(ticks, strict, [{ index: 4, seconds: 0.1 }])).toBe(strict);
  });

  it("gives each move its time, and broadens into it more than out of it", () => {
    const time = makeRoom(ticks, strict, [{ index: 10, seconds: 0.15 }]);
    const gaps = ticks.slice(1).map((t) => time(t) - time(t - 1));
    expect(gaps[10]).toBeCloseTo(0.15, 9);
    expect(gaps[9]).toBeGreaterThan(gaps[8]);
    expect(gaps[8]).toBeGreaterThan(gaps[12]);
    expect(gaps[9]).toBeLessThan(0.112);
    expect(gaps[19]).toBeCloseTo(0.1, 3);
    for (const g of gaps) expect(g).toBeGreaterThan(0.1 - 1e-9);
    expect(time(10.5)).toBeCloseTo((time(10) + time(11)) / 2, 9);
  });
});

describe("a piece played with a hand", () => {
  it("is played as before without one", () => {
    const plan = planPerformance(caprice, { bars: [1, 40], ease: 0 });
    expect(plan.hand).toEqual({ shifts: 0, late: 0 });
    expect(plan.notes.every((n) => n.finger === undefined)).toBe(true);
  });

  it("has a finger for every stopped note", () => {
    const plan = planPerformance(caprice, { repeats: false, ease: 1 });
    for (const n of plan.notes) {
      expect(n.finger === 0).toBe(n.stop === 0);
      if (n.stop) expect(n.finger).toBeGreaterThan(0);
    }
    expect(plan.hand.shifts).toBeGreaterThan(50);
    const strict = planPerformance(caprice, { repeats: false, ease: 0 });
    expect(plan.notes.length).toBe(strict.notes.length);
    expect(plan.duration / strict.duration).toBeGreaterThan(1.01);
    expect(plan.duration / strict.duration).toBeLessThan(1.05);
  });

  it("waits longer for a slower hand, and hardly at all in first position", () => {
    const length = (ease: number): number => planPerformance(caprice, { bars: [133, 158], ease }).duration;
    expect(length(2)).toBeGreaterThan(length(1));
    const sarabanda = parseScore(sarabandaText);
    expect(planPerformance(sarabanda, { ease: 1 }).duration).toBeCloseTo(planPerformance(sarabanda, { ease: 0 }).duration, 1);
  });

  it("trills with two fingers", () => {
    const { notes } = planPerformance(parseScore("time: 4/4\ntempo: 60\nsection A\n1 | C5/1tr\n2 | D4/1"), { ease: 1 });
    const trill = notes.filter((n) => n.bar === 1);
    expect(new Set(trill.map((n) => n.finger)).size).toBe(2);
    expect(trill.every((n) => n.finger)).toBe(true);
  });

  it("refuses a negative ease", () => {
    expect(() => planPerformance(caprice, { ease: -1 })).toThrow(/ease/);
  });
});
