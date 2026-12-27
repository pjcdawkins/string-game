import { describe, expect, it } from "vitest";
import { changeBow, changeGrip, grips, placeOf } from "../recording/body";
import type { Grip } from "../recording/body";
import { planPerformance } from "../recording/plan";
import { parseScore } from "../recording/score";
import { FINGER_RADIUS } from "../src/instrument";
import { waysToHold } from "../recording/fingering";
import { slidesIn } from "../recording/shifts";
import type { PlannedNote } from "../recording/plan";
import { perform } from "../src/pieces/perform";
import { broadenEnds, choosePace } from "../recording/timing";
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

  const grip = (hand: number, ...fingers: [finger: number, string: number, semis: number][]): Grip => ({
    hand,
    fingers: fingers.map(([finger, string, semis]) => ({ finger, string, semis })),
    strain: 0,
  });
  const first = grip(2, [1, 2, 2]);

  it("takes longer to go further, and to use one finger twice", () => {
    const near = changeGrip(first, grip(5, [1, 2, 5]));
    const far = changeGrip(first, grip(14, [1, 2, 14]));
    expect(near.shiftMm).toBeCloseTo(placeOf(5) - placeOf(2), 9);
    expect(far.seconds).toBeGreaterThan(near.seconds);
    const next = changeGrip(first, grip(2, [2, 2, 4]));
    expect(next).toMatchObject({ shiftMm: 0, hopMm: 0 });
    expect(changeGrip(first, grip(2, [1, 2, 1])).seconds).toBeGreaterThan(next.seconds);
    expect(changeGrip(first, first).seconds).toBe(0);
  });

  it("finds a run of thirds much harder than a scale", () => {
    const scale = changeGrip(first, grip(2, [2, 2, 4])).seconds;
    const thirds = changeGrip(grip(2, [1, 2, 2], [3, 1, 5]), grip(4, [1, 2, 4], [3, 1, 7])).seconds;
    expect(thirds).toBeGreaterThan(2 * scale);
  });

  it("has a bow arm that takes longer over chords and crossings", () => {
    const plain = changeBow({ stroke: true, crossed: 0, pairs: 1 });
    expect(changeBow({ stroke: true, crossed: 2, pairs: 1 })).toBeGreaterThan(plain);
    expect(changeBow({ stroke: true, crossed: 0, pairs: 2 })).toBeGreaterThan(plain);
    expect(changeBow({ stroke: false, crossed: 0, pairs: 1 })).toBe(0);
  });
});

describe("choosing a pace", () => {
  const ticks = Array.from({ length: 101 }, (_, i) => i);
  const strict = (t: number): number => t / 10;
  const needs = (hard: (i: number) => boolean, need: number): number[] => ticks.slice(1).map((_, i) => (hard(i) ? need : 0.05));
  const whole = [{ from: 0, name: "" }];
  const gapsOf = (time: (t: number) => number): number[] => ticks.slice(1).map((t) => time(t) - time(t - 1));

  it("keeps strict time where it is easy", () => {
    expect(choosePace(ticks, strict, needs(() => false, 0), whole).seconds).toBe(strict);
  });

  it("takes a hard passage slower throughout, and leaves the others alone", () => {
    const passages = [{ from: 0, name: "easy" }, { from: 50, name: "hard" }];
    const { seconds, slower } = choosePace(ticks, strict, needs((i) => i >= 50, 0.15), passages);
    expect(slower.get("easy")).toBe(1);
    expect(slower.get("hard")).toBeCloseTo(1.5, 6);
    const gaps = gapsOf(seconds);
    expect(gaps[20]).toBeCloseTo(0.1, 9);
    expect(gaps[80]).toBeCloseTo(0.15, 6);
  });

  it("never waits for one note", () => {
    const gaps = gapsOf(choosePace(ticks, strict, needs((i) => i === 50 || (i > 70 && i < 80), 0.3), whole).seconds);
    gaps.slice(1).forEach((g, i) => expect(Math.abs(g / gaps[i] - 1)).toBeLessThan(0.03));
  });

  it("starts and ends a short hard run broadly, and leaves an easy one alone", () => {
    const held = (i: number): boolean => i === 40 || i === 50;
    const at = [0];
    for (let i = 0; i < 100; i++) at.push(at[i] + (held(i) ? 1 : 0.1));
    const time = (hard: number): number[] => gapsOf(choosePace(ticks, (t) => at[t], needs((i) => i > 40 && i < 50, hard), whole).seconds);
    const run = time(0.17).slice(41, 50);
    expect(run[0]).toBeGreaterThan(1.15 * run[4]);
    expect(run[8]).toBeCloseTo(run[0], 6);
    expect(run[4]).toBeLessThan(0.17); // a sprint
    expect(time(0.09).slice(41, 50)).toEqual(Array.from({ length: 9 }, () => expect.closeTo(0.1, 6)));
  });

  it("does not hurry held notes", () => {
    const slow = (t: number): number => t / 2;
    expect(choosePace(ticks, slow, needs(() => true, 0.4), whole).seconds).toBe(slow);
  });

  it("broadens towards an end, most at the last beat, and only there", () => {
    const time = broadenEnds(strict, [{ tick: 60, passage: true }], 10, 1);
    const gaps = gapsOf(time);
    expect(gaps[10]).toBeCloseTo(0.1, 9);
    expect(gaps[70]).toBeCloseTo(0.1, 9);
    for (let i = 40; i < 59; i++) expect(gaps[i + 1]).toBeGreaterThan(gaps[i]);
    expect(time(60) - time(50)).toBeCloseTo(1.66, 1);
    expect(broadenEnds(strict, [{ tick: 60, passage: false }], 10, 1)(60)).toBeLessThan(time(60));
  });
});

describe("a piece played with a body", () => {
  const strict = planPerformance(caprice, { repeats: false, ease: 0, rubato: 0, phrasing: 0 });
  const played = planPerformance(caprice, { repeats: false, ease: 1, rubato: 0 });

  it("is played as before without one", () => {
    expect(strict.shifts).toBe(0);
    expect(strict.slower.size).toBe(0);
    expect(strict.notes.every((n) => n.finger === undefined)).toBe(true);
  });

  it("has a finger for every stopped note", () => {
    for (const n of played.notes) {
      expect(n.finger === 0).toBe(n.stop === 0);
      if (n.stop) expect(n.finger).toBeGreaterThan(0);
    }
    expect(played.shifts).toBeGreaterThan(50);
    // but for the last trill, which has time for more
    const count = (p: typeof strict): number => p.notes.filter((n) => n.bar < 156).length;
    expect(count(played)).toBe(count(strict));
  });

  it("slows what is hard throughout, and the theme not at all", () => {
    expect(played.slower.get("Tema")).toBe(1);
    expect(played.slower.get("Var. 11")).toBeGreaterThan(1.15);
  });

  it("shapes the tenths of Var. 6 as a run, rather than slowing all of it", () => {
    expect(played.slower.get("Var. 6")).toBeLessThan(1.25);
    const starts = [...new Set(played.notes.filter((n) => n.bar === 77 || n.bar === 78 || n.bar === 79).map((n) => n.start))];
    const gaps = starts.slice(1).map((t, i) => t - starts[i]).slice(1, 11); // from the last two of bar 77
    const fastest = Math.min(...gaps);
    expect(gaps[0]).toBeGreaterThan(1.2 * fastest);
    expect(gaps[9]).toBeGreaterThan(1.2 * fastest);
    expect(gaps.indexOf(fastest)).toBeGreaterThan(2);
    expect(gaps.indexOf(fastest)).toBeLessThan(7);
  });

  it("leaves the Sarabanda in strict time", () => {
    const sarabanda = parseScore(sarabandaText);
    expect(planPerformance(sarabanda, { ease: 1, rubato: 0 }).duration).toBe(planPerformance(sarabanda, { ease: 0, rubato: 0 }).duration);
  });

  it("broadens at the end of each variation with rubato, whatever the body", () => {
    const plan = planPerformance(caprice, { bars: [1, 24], repeats: false, ease: 0, rubato: 1, phrasing: 0 });
    const at = (p: typeof plan, bar: number): number => p.notes.find((n) => n.bar === bar)!.start;
    const more = (bar: number): number => (at(plan, bar + 1) - at(plan, bar)) / (at(strict, bar + 1) - at(strict, bar));
    expect(more(2)).toBeCloseTo(1, 6);
    expect(more(4)).toBeGreaterThan(1.03);
    expect(more(12)).toBeGreaterThan(1.4);
  });

  it("trills with two fingers", () => {
    const { notes } = planPerformance(parseScore("time: 4/4\ntempo: 60\nsection A\n1 | C5/1tr\n2 | D4/1"), { ease: 1 });
    const trill = notes.filter((n) => n.bar === 1);
    expect(new Set(trill.map((n) => n.finger)).size).toBe(2);
    expect(trill.every((n) => n.finger)).toBe(true);
  });

  it("refuses a negative ease or rubato", () => {
    expect(() => planPerformance(caprice, { ease: -1 })).toThrow(/ease/);
    expect(() => planPerformance(caprice, { rubato: -1 })).toThrow(/rubato/);
  });

  describe("shifting", () => {
    const shift = (bars: string, slides?: number): ReturnType<typeof planPerformance> =>
      planPerformance(parseScore(`time: 4/4\ntempo: 60\nsection A\nstrings: E\n1 | ${bars}\n2 | A5/1`), { ease: 1, slides, shape: 0, even: 0 });
    const slid = (p: ReturnType<typeof shift>): typeof p.actions => p.actions.filter((a) => a.slide);

    it("carries the finger towards the new note under a slur, and lightens the bow", () => {
      const plan = shift("F#5/2( F#6/2)");
      expect(plan.slides).toHaveLength(1);
      const [from, to] = plan.notes;
      const stops = slid(plan).map((a) => a.slide![0].stop);
      expect(stops.length).toBeGreaterThan(5);
      stops.forEach((s, i) => expect(s).toBeGreaterThan(i ? stops[i - 1] : from.stop));
      expect(stops[stops.length - 1]).toBeLessThanOrEqual(to.stop + 1e-9);
      for (const a of slid(plan)) {
        expect(a.time).toBeGreaterThan(to.start - 0.13);
        expect(a.time).toBeLessThan(to.start);
      }
      expect(from.slide).toBeGreaterThan(0.05);
      expect(to.slide).toBeUndefined();
      const speeds = plan.actions.filter((a) => a.speed !== undefined && a.time <= to.start + 1e-6).map((a) => a.speed!);
      expect(Math.min(...speeds) / speeds[0]).toBeGreaterThan(0.18);
      expect(Math.min(...speeds) / speeds[0]).toBeLessThan(0.52);
      const all = plan.actions.filter((a) => a.speed !== undefined && a.time < to.end - 0.1).map((a) => a.speed!);
      expect(all[all.length - 1]).toBeCloseTo(speeds[0], 6);
      // smoothly, both ways
      all.forEach((s, i) => expect(Math.abs(s - (all[i - 1] ?? s)) / speeds[0]).toBeLessThan(0.1));
    });

    it("has a finger that slides all the way there before the note, without a new accent", () => {
      const plan = planPerformance(parseScore("time: 4/4\ntempo: 60\nsection A\n1 | [G#3 G#4]/2( [B3 B4]/2)\n2 | [B3 B4]/1"), { ease: 1 });
      expect(plan.slides).toHaveLength(1);
      const to = plan.notes.filter((n) => n.bar === 1 && n.slurred);
      expect(to).toHaveLength(2);
      const last = plan.actions.filter((a) => a.slide).pop()!;
      for (const n of to) expect(last.slide!.find((s) => s.string === n.string)!.stop).toBe(n.stop);
      const { track } = perform(plan.actions, plan.duration);
      const force = track.controls.filter((c) => c.name === "bowForce" && Math.abs(c.time - to[0].start) < 0.006).map((c) => c.value);
      expect(Math.max(...force) / Math.min(...force)).toBeLessThan(1.1);
    });

    it("relaxes the finger on the way, without bending the pitch, and is firm on arrival", () => {
      const plan = shift("F#5/2( F#6/2)");
      const to = plan.notes[1];
      const { track } = perform(plan.actions, plan.duration);
      const slides = slid(plan);
      const presses = slides.map((a) => a.slide![0].press);
      expect(Math.min(...presses)).toBeGreaterThan(0.4);
      expect(Math.min(...presses)).toBeLessThan(0.5);
      expect(presses[presses.length - 1]).toBe(1);
      const before = (name: string, time: number): number => track.controls.filter((c) => c.name === name && c.time <= time + 1e-9).pop()!.value;
      for (const { time, slide } of slides.slice(0, -1)) {
        const pressure = before("fingerPressure", time);
        expect(pressure).toBeCloseTo(slide![0].press, 6);
        expect(before("fingerPosition", time) + FINGER_RADIUS * pressure).toBeCloseTo(slide![0].stop, 6);
      }
      expect(before("fingerPressure", to.start)).toBeGreaterThan(0.95);
    });

    // two notes on the E string, for the hand to go from one place to another
    const PLACE = [5, 12].map(placeOfSemis);
    function placeOfSemis(semis: number): number {
      return 1 - 2 ** (-semis / 12);
    }
    const pair = (up: boolean, beat: number, fingers: [number, number]): PlannedNote[] => {
      const [low, high] = [
        { stop: PLACE[0], hand: 4, freq: 880 },
        { stop: PLACE[1], hand: 10, freq: 1319 },
      ];
      const [a, b] = up ? [low, high] : [high, low];
      const both = { bar: 1, name: "", string: 3, rolled: false };
      return [
        { ...both, ...a, beat: 1, start: 0, end: 1, slurred: false, finger: fingers[0] },
        { ...both, ...b, beat, start: 1, end: 2, slurred: true, finger: fingers[1] },
      ];
    };
    const stopsOf = (notes: PlannedNote[], baroque = false): number[] => slidesIn(notes, 1, baroque).actions.map((a) => a.slide![0].stop);

    it("lets the same, the old or the new finger be heard, or a blend", () => {
      expect(slidesIn(pair(true, 2, [1, 1]), 1).kinds).toEqual(["same"]);
      expect(slidesIn(pair(true, 2, [1, 2]), 1).kinds).toEqual(["new"]);
      expect(slidesIn(pair(true, 2.5, [1, 2]), 1).kinds).toEqual(["blend"]);
      expect(slidesIn(pair(false, 2, [2, 1]), 1).kinds).toEqual(["old"]);
      expect(slidesIn(pair(true, 2, [1, 2]), 1, true).kinds).toEqual(["old"]);
    });

    it("starts from the old note with the old finger, and ends on the new one with the new", () => {
      const ends = (s: number[]): number[] => [s[0], s[s.length - 1]];
      const step = (s: number[]): number => Math.max(...s.slice(1).map((x, i) => x - s[i]));
      const [from, to] = PLACE;
      const fresh = ends(stopsOf(pair(true, 2, [1, 2])));
      expect(fresh[0]).toBeGreaterThan(from + 0.01);
      expect(fresh[1]).toBe(to);
      const old = ends(stopsOf(pair(true, 2, [1, 2]), true));
      expect(old[0]).toBeCloseTo(from, 2);
      expect(old[1]).toBeLessThan(to - 0.01);
      const blend = stopsOf(pair(true, 2.5, [1, 2]));
      expect(ends(blend)[0]).toBeCloseTo(from, 2);
      expect(ends(blend)[1]).toBe(to);
      expect(step(blend)).toBeGreaterThan(step(stopsOf(pair(true, 2, [1, 1]))));
    });

    it("lightens the bow more for a shift that is hidden, and never quite alike", () => {
      const lightest = (notes: PlannedNote[]): number => Math.min(...slidesIn(notes, 1).light.map((l) => l.light));
      expect(lightest(pair(false, 2, [2, 1]))).toBeLessThan(lightest(pair(true, 2, [1, 2])) - 0.1);
      const later = pair(false, 2, [2, 1]).map((n) => ({ ...n, start: n.start + 2, end: n.end + 2 }));
      const { light } = slidesIn([...pair(false, 2, [2, 1]), ...later], 1);
      const dips = [light.filter((l) => l.time < 2), light.filter((l) => l.time > 2)].map((part) => Math.min(...part.map((l) => l.light)));
      expect(Math.abs(dips[0] - dips[1])).toBeGreaterThan(0.01);
      for (const d of dips) expect(d).toBeGreaterThan(0.18);
    });

    it("holds octaves with 1 and 4, and fingers them only high up", () => {
      const best = (low: number): string => {
        const ways = waysToHold([{ string: 0, semis: low }, { string: 1, semis: low + 5 }]);
        return ways.reduce((a, b) => (b.cost < a.cost ? b : a)).grip.fingers.map((f) => f.finger).join("");
      };
      for (let low = 2; low <= 10; low++) expect(best(low)).toBe("14");
      expect(["13", "24"]).toContain(best(16));
    });

    it("is not heard with a new bow, from a quick note, or if not wanted", () => {
      expect(shift("F#5/2 F#6/2").slides).toHaveLength(0);
      expect(shift("F#5/32( F#6/32) r/16 r/8 r/4 r/2").slides).toHaveLength(0);
      expect(shift("F#5/2( F#6/2)", 0).slides).toHaveLength(0);
    });

    it("bends the pitch before the note, which then starts in its place", () => {
      const plan = shift("F#5/2( F#6/2)");
      const { track } = perform(plan.actions, plan.duration);
      const [from, to] = plan.notes;
      const at = track.controls.filter((c) => c.name === "fingerPosition");
      const during = at.filter((c) => c.time > from.start + 0.01 && c.time < to.start - 1e-6);
      expect(during.length).toBeGreaterThan(5);
      expect(at.filter((c) => c.time <= to.start + 1e-6).pop()!.value).toBeCloseTo(to.stop - FINGER_RADIUS, 6);
    });
  });
});
