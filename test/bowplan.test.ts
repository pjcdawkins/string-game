import { describe, expect, it } from "vitest";
import { retakeTime } from "../recording/body";
import { planPerformance } from "../recording/plan";
import type { Action, Plan } from "../recording/plan";
import { parseScore } from "../recording/score";
import { takeBreaths } from "../recording/timing";
import { perform } from "../src/pieces/perform";
import allemandaText from "../recording/scores/bwv1004-1-allemanda.txt?raw";
import sarabandaText from "../recording/scores/bwv1004-3-sarabanda.txt?raw";
import allegroText from "../recording/scores/bwv1005-4-allegro-assai.txt?raw";

const both = (text: string): { strict: Plan; plan: Plan } => {
  const score = parseScore(text);
  return { strict: planPerformance(score, { ease: 0, rubato: 0 }), plan: planPerformance(score, { ease: 1, rubato: 0 }) };
};
const texts = [allemandaText, sarabandaText, allegroText];
const baroque = texts.map(both);
const modern = texts.map((text) => both(text.replace("style: baroque\n", "")));
const pieces = [...baroque, ...modern];
const noteAt = (plan: Plan, time: number): Plan["notes"][number] => plan.notes.find((n) => Math.abs(n.start - time) < 1e-6)!;
const strokes = (plan: Plan): Action[] => plan.actions.filter((a) => a.bow);
/** Every retake but the first setting down, with how long the bow is off the string. */
const retakes = (plan: Plan): { at: Action; gap: number; lost: number }[] =>
  strokes(plan)
    .slice(1)
    .filter((a) => a.retake)
    .map((at) => {
      const before = plan.notes.filter((n) => n.start < at.time - 1e-6);
      const end = Math.max(...before.map((n) => n.end));
      const last = before.filter((n) => Math.abs(n.end - end) < 1e-6);
      return { at, gap: at.time - end, lost: (at.time - end) / (at.time - Math.max(...last.map((n) => n.start))) };
    });

describe("planning the bow", () => {
  it("takes longer to bring the bow back further, and is never instant", () => {
    expect(retakeTime(0)).toBeGreaterThan(0.01);
    expect(retakeTime(0.5)).toBeGreaterThan(retakeTime(0.1));
    expect(retakeTime(1)).toBeLessThan(0.15);
  });

  it("saves retakes where the score is not baroque, and leaves every note to start when it did", () => {
    const starts = (p: Plan): string[] => [...new Set(p.notes.map((n) => n.start.toFixed(4)))];
    for (const { strict, plan } of modern) {
      expect(plan.retakes).toBeLessThanOrEqual(0.6 * strict.retakes);
      expect(starts(plan)).toEqual(starts(strict));
    }
  });

  it("gives each retake its time, off the end of a note long enough", () => {
    for (const { plan } of pieces) {
      expect(retakes(plan)).toHaveLength(plan.retakes);
      for (const { gap, lost } of retakes(plan)) {
        expect(gap).toBeGreaterThan(0.019);
        expect(lost).toBeLessThan(0.5);
      }
    }
  });

  it("breathes in a baroque score: more down bows on the beat, each taken back for", () => {
    const downOnBeat = (p: Plan): number => strokes(p).filter((a) => a.bow === 1 && Number.isInteger(noteAt(p, a.time).beat)).length;
    for (const { strict, plan } of baroque) {
      expect(downOnBeat(plan)).toBeGreaterThanOrEqual(downOnBeat(strict));
    }
    // a sarabande breathes; an allemande runs on, and a retake there sounds like a mistake
    expect(baroque[1].plan.retakes).toBeGreaterThan(8);
    expect(baroque[0].plan.retakes).toBeLessThanOrEqual(2);
    // a breath is heard in the tempo, and the bow is soon back
    for (const { at, gap } of retakes(baroque[1].plan)) if (noteAt(baroque[1].plan, at.time).beat !== 1) expect(gap).toBeLessThan(0.1);
    const [, { plan }] = baroque;
    const all = strokes(plan);
    const twice = all.filter((a, i) => i && a.bow === 1 && all[i - 1].bow === 1 && Number.isInteger(noteAt(plan, a.time).beat));
    expect(twice.length).toBeGreaterThan(8);
    expect(twice.filter((a) => !a.retake).length).toBeLessThanOrEqual(1);
  });

  it("gives time to a breath and takes it back, without a jolt", () => {
    const seconds = takeBreaths((tick) => tick / 100, [{ tick: 1000, seconds: 0.3 }], 100);
    const late = (tick: number): number => seconds(tick) - tick / 100;
    expect(late(800)).toBeCloseTo(0, 6);
    expect(late(1000)).toBeCloseTo(0.4, 6); // the retake, and a tenth of a beat
    expect(late(1300)).toBeCloseTo(0, 6);
    for (let tick = 780; tick < 1320; tick++) {
      const pace = (seconds(tick + 1) - seconds(tick)) * 100;
      expect(pace).toBeGreaterThan(0.78);
      expect(pace).toBeLessThan(1.41);
    }
    // no beat of a piece is far from its length, and the whole is as long as it was
    for (const { strict, plan } of baroque) expect(plan.duration).toBeCloseTo(strict.duration, 1);
  });

  it("takes a longer breath where the arm has further to go", () => {
    const late = (takes: number): number => takeBreaths((tick) => tick, [{ tick: 10, seconds: takes }], 1)(10);
    expect(late(retakeTime(0.8))).toBeGreaterThan(late(retakeTime(0.1)));
  });

  it("lands already moving after a retake, but for a light stroke, and never otherwise", () => {
    for (const { strict, plan } of pieces) {
      expect(strict.actions.some((a) => a.landing)).toBe(false);
      strokes(plan).forEach((a, i) => {
        if (a.landing) expect(i > 0 && a.retake).toBe(true);
        else if (i && a.retake) expect(a.speed!).toBeLessThan(0.13);
      });
    }
    const [, { plan }] = baroque;
    const { track } = perform(plan.actions, plan.duration);
    const speedAt = (time: number): number => Math.abs(track.controls.filter((c) => c.name === "bowVelocity" && c.time <= time + 1e-6).pop()!.value);
    const landed = strokes(plan).find((a) => a.landing)!;
    const placed = strokes(plan)[2];
    expect(speedAt(landed.time)).toBeGreaterThan(0.25 * speedAt(landed.time + 0.2));
    expect(speedAt(placed.time)).toBeLessThan(0.25 * speedAt(placed.time + 0.2));
  });

  it("stays on the hair, as the app's player plays it", () => {
    for (const { plan } of pieces) {
      const played = perform(plan.actions, plan.duration);
      expect(played.outOfBow).toBe(0);
      expect(played.maxDrift).toBeLessThan(0.1);
    }
  });

  it("starts where there is bow enough for a long slur to come", () => {
    const plan = planPerformance(parseScore("time: 4/4\ntempo: 60\nstress: plain\nsection A\n1 | A4/1\n2 | B4/1\n3 | A4/1"), { ease: 1 });
    expect(strokes(plan)[0].bowX).toBeLessThan(-0.5);
    expect(plan.retakes).toBe(0);
  });

  it("waits for a rest to retake in, where it costs nothing", () => {
    // long down bows and short up bows creep towards the tip
    const creep = "A4/4.( B4/8) A4/8 A4/4.( B4/8) A4/8";
    const plan = planPerformance(parseScore(`time: 5/4\ntempo: 60\nstress: plain\nsection A\n1 | ${creep}\n2 | A4/4 r/1\n3 | ${creep}\n4 | A4/4.( B4/8) A4/8 r/8 r/2`), { ease: 1 });
    const [{ at, gap }] = retakes(plan); // the first one waits for the rest
    expect(at.time).toBeCloseTo(10, 6);
    expect(gap).toBeGreaterThan(3.9);
  });
});
