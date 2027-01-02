import { describe, expect, it } from "vitest";
import { retakeTime } from "../recording/body";
import { contactFor, planPerformance } from "../recording/plan";
import type { Action, Plan } from "../recording/plan";
import { parseScore } from "../recording/score";
import { takeBreaths } from "../recording/timing";
import { perform } from "../src/pieces/perform";
import { leanOnBass } from "../recording/bowing";
import type { BowStroke } from "../recording/bowing";
import { noteLevel } from "../recording/loudness";
import preludeText from "../recording/scores/bwv1007-1-prelude.txt?raw";
import sarabandeText from "../recording/scores/bwv1007-4-sarabande.txt?raw";
import allemandaText from "../recording/scores/bwv1004-1-allemanda.txt?raw";
import sarabandaText from "../recording/scores/bwv1004-3-sarabanda.txt?raw";
import allegroText from "../recording/scores/bwv1005-4-allegro-assai.txt?raw";

const texts = [allemandaText, sarabandaText, allegroText];
const baroque = texts.map((text) => planPerformance(parseScore(text)));
const modern = texts.map((text) => planPerformance(parseScore(text.replace("style: baroque\n", ""))));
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

  it("saves retakes where nothing calls for them", () => {
    const [allemanda, , allegro] = modern;
    expect(allemanda.retakes).toBeLessThanOrEqual(5);
    expect(allegro.retakes).toBeLessThanOrEqual(5);
  });

  it("brings a light up bow back up the hair with little more pressure for it", () => {
    // three notes down and one up: the up bow is quick, and no heavier than another
    const bar = "D4/8( E4/8 F4/8) G4/8 D4/8( E4/8 F4/8) G4/8";
    const plan = planPerformance(parseScore(`style: baroque\nstress: plain\ntime: 4/4\ntempo: 60\nsection A\n${Array.from({ length: 12 }, (_, i) => `${i + 1} | ${bar}`).join("\n")}`), { even: 0, shape: 0, phrasing: 0, draw: 0 });
    const ups = strokes(plan).filter((a) => a.bow === -1).slice(4, -2);
    const speeds = ups.map((a) => a.speed!);
    expect(Math.max(...speeds)).toBeGreaterThan(1.2 * Math.min(...speeds));
    const forces = ups.map((a) => a.force!);
    expect(Math.max(...forces) / Math.min(...forces)).toBeLessThan(0.9 * (Math.max(...speeds) / Math.min(...speeds)));
  });

  it("lets no up bow that brings back the hair stand out, where a violinist marked them as blurting", () => {
    const over = (plan: Plan, instrument: "cello" | "violin", bar: number, beat: number): number => {
      const all = strokes(plan);
      const loud = all.map((a, i) => {
        const under = plan.notes.filter((n) => n.start > a.time - 1e-3 && n.start < (all[i + 1]?.time ?? Infinity) - 1e-3 && !n.rolled);
        const level = under.reduce((sum, n) => sum + noteLevel(instrument, n.string, n.freq, contactFor([n], 1, instrument)), 0) / Math.max(1, under.length);
        return level + 20 * Math.log10(a.speed!);
      });
      const at = plan.notes.find((n) => n.bar === bar && Math.abs(n.beat - beat) < 0.01)!.start;
      const k = all.findIndex((a) => Math.abs(a.time - at) < 1e-3);
      const near = loud.filter((_, i) => i !== k && Math.abs(all[i].time - at) < 1.3).sort((x, y) => x - y);
      return loud[k] - near[near.length >> 1];
    };
    const prelude = planPerformance(parseScore(preludeText));
    for (const [bar, beat] of [[20, 2.25], [20, 4.25], [21, 2.25], [21, 4.25]]) expect(over(prelude, "cello", bar, beat)).toBeLessThan(5);
    for (const [bar, beat] of [[1, 3.25], [2, 4.5], [3, 4.5]]) expect(over(baroque[0], "violin", bar, beat)).toBeLessThan(5);
  });

  it("holds a long chord against the notes around it, not against itself", () => {
    const [, plan] = baroque;
    const all = strokes(plan);
    const level = (a: Action): number => {
      const until = all[all.indexOf(a) + 1]?.time ?? Infinity;
      const under = plan.notes.filter((n) => n.start > a.time - 1e-3 && n.start < until - 1e-3 && !n.rolled);
      return 10 * Math.log10(under.reduce((sum, n) => sum + 10 ** (noteLevel("violin", n.string, n.freq, contactFor([n], 1)) / 10), 0) / new Set(under.map((n) => n.start)).size) + 20 * Math.log10(a.speed!);
    };
    const chord = all.find((a) => plan.notes.some((n) => n.bar === 21 && n.beat === 1 && Math.abs(n.start - a.time) < 1e-3))!;
    const near = all.filter((a) => a !== chord && Math.abs(a.time - chord.time) < 3).map(level).sort((x, y) => x - y);
    expect(level(chord) - near[near.length >> 1]).toBeLessThan(5);
  });

  it("grows into a beat that would jump out after a soft slur, as the B in bar 6 of the cello's Sarabande did", () => {
    const { notes, actions } = planPerformance(parseScore(sarabandeText));
    const loud = (bar: number, beat: number): number => {
      const n = notes.find((n) => n.bar === bar && Math.abs(n.beat - beat) < 0.01)!;
      const { speed } = actions.filter((a) => a.speed && a.time < (n.start + n.end) / 2).pop()!;
      return noteLevel("cello", n.string, n.freq, contactFor([n], 1, "cello")) + 20 * Math.log10(speed!);
    };
    expect(loud(6, 1) - loud(5, 3.75)).toBeLessThan(2.5);
    expect(loud(5, 3.75)).toBeGreaterThan(loud(5, 3)); // and the slur does grow
  });

  it("evens out a line in a modern style too, and plays no more timidly for it", () => {
    const heard = (even: number): { over: number; overall: number } => {
      const plan = planPerformance(parseScore(allemandaText.replace("style: baroque\n", "")), { even });
      const all = strokes(plan);
      const loud = all.map((a, i) => {
        const under = plan.notes.filter((n) => n.start > a.time - 1e-3 && n.start < (all[i + 1]?.time ?? Infinity) - 1e-3 && !n.rolled);
        return under.reduce((sum, n) => sum + noteLevel("violin", n.string, n.freq, contactFor([n], 1)), 0) / Math.max(1, under.length) + 20 * Math.log10(a.speed!);
      });
      const over = loud.filter((level, i) => {
        const near = loud.filter((_, j) => j !== i && Math.abs(all[j].time - all[i].time) < 1.3).sort((x, y) => x - y);
        return level - near[near.length >> 1] > 5;
      });
      return { over: over.length, overall: loud.reduce((x, y) => x + y, 0) / loud.length };
    };
    const [without, now] = [heard(0), heard(0.8)];
    expect(now.over).toBeLessThan(0.5 * without.over);
    expect(now.overall).toBeGreaterThan(without.overall - 1);
  });

  it("can have the bow of a baroque piece without the rest of the style", () => {
    const text = sarabandaText.replace("style: baroque\n", "");
    const [plain, expressive, whole] = [planPerformance(parseScore(text)), planPerformance(parseScore(`bow: expressive\n${text}`)), baroque[1]];
    expect(expressive.retakes).toBeGreaterThan(plain.retakes); // it breathes before the strong beats
    expect(planPerformance(parseScore(text), { bow: "expressive" })).toEqual(expressive);
    expect(planPerformance(parseScore(sarabandaText), { bow: "expressive" })).toEqual(whole); // which has it by itself
    const strings = (plan: Plan): string => plan.notes.filter((n) => !n.rolled).map((n) => `${n.bar} ${n.name} ${n.string}`).join();
    expect(strings(expressive)).toBe(strings(plain)); // the left hand, and the trills, stay as they are
    expect(() => planPerformance(parseScore(`bow: wild\n${text}`))).toThrow(/unknown bow/);
  });

  it("starts a chord that is written out in small notes on a fresh down bow, and does not hold the stroke back for them", () => {
    // low small notes ring out far louder than the high note before them: taken for the line, they cost the next bow half of its speed
    const all = (graces: string): Action[] => strokes(planPerformance(parseScore(`time: 3/4\ntempo: 70\nkey: D minor\nsection A\n${[1, 2, 3, 4].map((n) => `${n} | ${graces}F6/2 F6/4`).join("\n")}`)));
    const [alone, chord] = [all(""), all("{F4 C5 A5}")];
    const long = (from: Action[]): Action[] => [from[2], from[4]];
    for (const a of long(chord)) expect([a.bow, a.retake]).toEqual([1, true]);
    for (const a of long(all("{F#5 Bb5}"))) expect([a.bow, a.retake]).toEqual([1, true]); // the leap comes last, and the bow starts before it
    expect(long(chord)[0].speed! + long(chord)[1].speed!).toBeGreaterThan(0.9 * (long(alone)[0].speed! + long(alone)[1].speed!));
  });

  it("sings a long loud note with nearly the whole bow, also one that rings out by itself, but not a soft one", () => {
    // C#6 blooms: it was kept in the line by a bow that crept, with less than half of the hair
    const used = (mark: string, k: number): number => {
      const all = strokes(planPerformance(parseScore(`style: baroque\ntime: 3/4\ntempo: 70\nkey: D minor\nsection A\n1 | ${mark} D6/2. \n2 | C#6/2.\n3 | D6/2.\n4 | C#6/2.`)));
      return (all[k].speed! * 90 * (180 / 70)) / 65; // about 90 cm a second for each 1 of speed, and 65 cm of hair
    };
    expect(used("f", 2)).toBeGreaterThan(0.85); // the D6
    expect(used("f", 1)).toBeGreaterThan(0.6); // as much as the ear lets it stand out
    for (const k of [1, 2]) expect(used("p", k)).toBeLessThan(0.9 * used("f", k));
  });

  it("has a slur of quick notes go as the line does, however long it lasts, and a chord last until the next note", () => {
    const plan = planPerformance(parseScore(sarabandeText));
    const speed = (bar: number, beat: number): number => strokes(plan).find((a) => Math.abs(a.time - plan.notes.find((n) => n.bar === bar && Math.abs(n.beat - beat) < 0.01)!.start) < 1e-3)!.speed!;
    // it had all of the hair, at four times the speed that the ear asked for
    expect(speed(4, 1.25)).toBeLessThan(2 * speed(4, 1));
    const chord = plan.notes.find((n) => n.bar === 1 && n.name === "C4")!;
    const during = plan.actions.filter((a) => a.speed !== undefined && a.time > chord.start && a.time < chord.end - 0.05).map((a) => a.speed!);
    expect(during[during.length - 1]).toBeGreaterThan(0.6 * Math.max(...during)); // it was 0.4
  });

  it("does not starve a long chord, though two strings are hardly to sing", () => {
    // the long chord in the Sarabanda's bar 21 had a tenth of the hair
    const plan = baroque[1];
    const long = plan.notes.find((n) => n.bar === 21 && n.beat === 2 && n.name === "F5")!;
    const during = plan.actions.filter((a) => a.speed !== undefined && a.time > long.start && a.time < long.end - 0.2);
    expect(during.reduce((sum, a) => sum + a.speed!, 0) / during.length).toBeGreaterThan(0.06); // at mf, and nearer the bridge with a slower bow: it was 0.03 with that fault
  });

  it("gives the quick bass of a broken chord more bow, and a slow one no more", () => {
    const own = (seconds: number, up: number): number | undefined => {
      const heard = [{ seconds, level: 0, own: undefined as number | undefined }, { seconds, level: 0 }];
      leanOnBass([{ notes: [{ event: { beat: 3 } }] }] as unknown as BowStroke[], [[{ freq: 100 }, { freq: 100 * 2 ** (up / 12) }]], [heard]);
      return heard[0].own;
    };
    expect([own(0.2, 7), own(0.5, 7), own(0.2, 2)]).toEqual([2.5, undefined, undefined]);
  });

  it("shares the way back up the hair among separate quick strokes", () => {
    // three slurred and five separate, as in the cello's Prélude: one of the five brought back all of the bow, at three times the speed of the others
    const bar = "G2/16( E3/16 C4/16) B3/16 C4/16 E3/16 C4/16 E3/16";
    const text = `instrument: cello\nstyle: baroque\nstress: light\ntime: 2/4\ntempo: 66\nsection A\n${Array.from({ length: 12 }, (_, i) => `${i + 1} | ${bar}`).join("\n")}`;
    const { actions } = planPerformance(parseScore(text));
    const speeds = strokes({ actions } as Plan).filter((_, i) => i % 6).map((a) => a.speed!);
    speeds.sort((a, b) => a - b);
    expect(speeds[speeds.length - 1]).toBeLessThan(1.8 * speeds[speeds.length >> 1]);
  });

  it("plays the one note after a slur lightly in a baroque piece, and lets the bow travel", () => {
    // three down and one up, twice, then separate notes on which it can come back
    const bar = "D5/16( E5/16 F5/16) G5/16 D5/16( E5/16 F5/16) G5/16 D5/16 E5/16 F5/16 G5/16 F5/16 E5/16 D5/16 E5/16";
    const text = `style: baroque\nstress: light\ntime: 4/4\ntempo: 60\nsection A\n${[1, 2, 3, 4].map((n) => `${n} | ${bar}`).join("\n")}`;
    const light = planPerformance(parseScore(text));
    const usual = planPerformance(parseScore(text.replace("style: baroque\n", "")));
    const singles = (plan: Plan): { used: number; back: number; speed: number; force: number }[] => {
      const all = strokes(plan);
      return all.flatMap((a, k) => {
        const n = noteAt(plan, a.time);
        if (n.bar < 2 || (n.beat !== 1.75 && n.beat !== 2.75)) return [];
        return [{ used: Math.abs(a.bowX! - all[k - 1].bowX!), back: Math.abs(all[k + 1].bowX! - a.bowX!), speed: a.speed!, force: a.force! }];
      });
    };
    const mean = (list: number[]): number => list.reduce((x, y) => x + y, 0) / list.length;
    const [l, u] = [singles(light), singles(usual)];
    expect(l).toHaveLength(6);
    expect(mean(l.map((x) => x.back / x.used))).toBeLessThan(0.4);
    expect(mean(l.map((x) => x.speed))).toBeLessThan(0.7 * mean(u.map((x) => x.speed)));
    expect(mean(l.map((x) => x.force))).toBeLessThan(0.8 * mean(u.map((x) => x.force)));
    expect(light.retakes).toBe(0);
  });

  it("gives each retake its time, off the end of a note long enough", () => {
    for (const plan of pieces) {
      expect(retakes(plan)).toHaveLength(plan.retakes);
      for (const { gap, lost } of retakes(plan)) {
        expect(gap).toBeGreaterThan(0.019);
        expect(lost).toBeLessThan(0.5);
      }
    }
  });

  it("breathes in a baroque score: more down bows on the beat, each taken back for", () => {
    const downOnBeat = (p: Plan): number => strokes(p).filter((a) => a.bow === 1 && Number.isInteger(noteAt(p, a.time).beat)).length;
    baroque.forEach((plan, i) => expect(downOnBeat(plan)).toBeGreaterThanOrEqual(downOnBeat(modern[i])));
    // a sarabande breathes; an allemande runs on, and a retake there sounds like a mistake
    expect(baroque[1].retakes).toBeGreaterThan(8);
    expect(baroque[0].retakes).toBeLessThanOrEqual(2);
    // a breath is heard in the tempo, and the bow is soon back
    for (const { at, gap } of retakes(baroque[1])) if (noteAt(baroque[1], at.time).beat !== 1) expect(gap).toBeLessThan(0.1);
    const [, plan] = baroque;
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
    // the whole is as long as it was, but for the phrasing, which in a baroque piece holds its last note
    const lasts = (text: string): number => planPerformance(parseScore(text), { phrasing: 0 }).duration;
    for (const text of texts) expect(lasts(text)).toBeCloseTo(lasts(text.replace("style: baroque\n", "")), 0);
  });

  it("takes a longer breath where the arm has further to go", () => {
    const late = (takes: number): number => takeBreaths((tick) => tick, [{ tick: 10, seconds: takes }], 1)(10);
    expect(late(retakeTime(0.8))).toBeGreaterThan(late(retakeTime(0.1)));
  });

  it("lands already moving after a retake, but for a light stroke, and never otherwise", () => {
    for (const plan of pieces) {
      strokes(plan).forEach((a, i) => {
        if (a.landing) expect(i > 0 && a.retake).toBe(true);
        else if (i && a.retake) expect(a.speed!).toBeLessThan(0.13);
      });
    }
    const [, plan] = baroque;
    const { track } = perform(plan.actions, plan.duration);
    const speedAt = (time: number): number => Math.abs(track.controls.filter((c) => c.name === "bowVelocity" && c.time <= time + 1e-6).pop()!.value);
    const landed = strokes(plan).find((a) => a.landing)!;
    const placed = strokes(plan)[2];
    expect(speedAt(landed.time)).toBeGreaterThan(0.25 * speedAt(landed.time + 0.2));
    expect(speedAt(placed.time)).toBeLessThan(0.25 * speedAt(placed.time + 0.2));
  });

  it("stays on the hair, as the app's player plays it", () => {
    for (const plan of pieces) {
      const played = perform(plan.actions, plan.duration);
      expect(played.outOfBow).toBe(0);
      expect(played.maxDrift).toBeLessThan(0.1);
    }
  });

  it("starts where there is bow enough for a long slur to come", () => {
    const plan = planPerformance(parseScore("time: 4/4\ntempo: 60\nstress: plain\nsection A\n1 | A4/1\n2 | B4/1\n3 | A4/1"));
    expect(strokes(plan)[0].bowX).toBeLessThan(-0.5);
    expect(plan.retakes).toBe(0);
  });

  it("waits for a rest to retake in, where it costs nothing", () => {
    // long down bows and short up bows creep towards the tip
    const creep = "A4/4.( B4/8) A4/8 A4/4.( B4/8) A4/8";
    const plan = planPerformance(parseScore(`time: 5/4\ntempo: 60\nstress: plain\nsection A\n1 | ${creep}\n2 | A4/4 r/1\n3 | ${creep}\n4 | A4/4.( B4/8) A4/8 r/8 r/2`));
    const [{ at, gap }] = retakes(plan); // the first one waits for the rest
    expect(at.time).toBeCloseTo(10, 6);
    expect(gap).toBeGreaterThan(3.9);
  });
});
