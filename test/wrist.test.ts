import { describe, expect, it } from "vitest";
import { giveAtTurns } from "../src/player/wrist";
import type { Curve } from "../src/player/wrist";
import { planPerformance } from "../recording/plan";
import { parseScore } from "../recording/score";
import { perform, prepare } from "../src/pieces/perform";
import type { Performance } from "../src/pieces/perform";
import type { ControlName } from "../src/audio/track";

const curve = ({ track }: Performance, name: ControlName): Curve => track.controls.filter((c) => c.name === name);
const at = (c: Curve, time: number): number => c.filter((e) => e.time <= time + 1e-9).pop()!.value;

function played(bars: string, wrist: "stiff" | "elastic"): Performance {
  const plan = planPerformance(parseScore(`time: 4/4\ntempo: 60\nstress: plain\nsection A\n${bars}`), { wrist });
  return perform(plan.actions, plan.duration);
}

describe("an elastic wrist", () => {
  const line = "1 | A4/4 B4/4 A4/4 B4/4";
  const stiff = played(line, "stiff");
  const elastic = played(line, "elastic");
  const turn = elastic.strokes[2];

  it("swings the bow through the turn, and takes the weight off for a moment", () => {
    const v = curve(elastic, "bowVelocity");
    const before = at(v, turn - 0.03);
    expect(Math.abs(at(v, turn - 0.005))).toBeLessThan(0.5 * Math.abs(before));
    expect(at(v, turn)).toBeCloseTo(0, 6);
    expect(at(v, turn + 0.045)).toBeCloseTo(-before, 1);
    // no step: a stiff arm's is the whole speed of the bow
    const jump = (c: Curve): number => Math.max(...c.filter((e) => Math.abs(e.time - turn) < 0.05).map((e, i, all) => (i ? Math.abs(e.value - all[i - 1].value) : 0)));
    expect(jump(v)).toBeLessThan(0.25 * Math.abs(before));
    expect(jump([{ time: turn - 0.01, value: at(curve(stiff, "bowVelocity"), turn - 0.01) }, ...curve(stiff, "bowVelocity")])).toBeGreaterThan(Math.abs(before));

    const f = curve(elastic, "bowForce");
    expect(at(f, turn)).toBeLessThan(0.1 * at(f, turn - 0.03));
    expect(at(f, turn + 0.02)).toBeGreaterThan(2 * at(f, turn - 0.03));
  });

  it("gives a lower note longer to turn round, but not on a new string", () => {
    const steady: Curve = [{ time: 0, value: 0.4 }];
    const speed = [{ time: 0, value: -0.3 }, { time: 1, value: 0.3 }];
    const force = (hz: number, crossing: boolean): Curve => giveAtTurns(speed, steady, speed, [{ time: 1, end: 2, crossing, period: 1 / hz, give: 1 }]).force;
    expect(at(force(660, false), 1.022)).toBeGreaterThan(0.5);
    expect(at(force(98, false), 1.022)).toBeLessThan(0.3);
    expect(at(force(98, false), 1.057)).toBeGreaterThan(0.45);
    expect(force(98, true)).toEqual(force(660, true));
  });

  it("goes by the note that is stopped, on either instrument", () => {
    // how long after the turn the weight is back to what it was
    const back = (instrument: "violin" | "cello", bars: string): number => {
      const plan = planPerformance(parseScore(`instrument: ${instrument}\ntime: 4/4\ntempo: 60\nstress: plain\nsection A\n${bars}`), { wrist: "elastic" });
      const played = perform(plan.actions, plan.duration, instrument);
      const [, , turn] = played.strokes;
      const f = curve(played, "bowForce");
      return f.find((e) => e.time > turn && e.value > at(f, turn - 0.03))!.time - turn;
    };
    const open = back("cello", "1 | B3/4 B3/4 A3/4 B3/4");
    expect(back("cello", "1 | A3/4 A3/4 D4/4 A3/4")).toBeLessThan(open);
    expect(back("violin", "1 | E5/4 E5/4 F#5/4 E5/4")).toBeLessThan(open);
  });

  it("leans into a new string instead", () => {
    const crossing = played("1 | A4/4 B4/4 D4/4 B4/4", "elastic");
    const f = curve(crossing, "bowForce");
    const [, , onto] = crossing.strokes;
    expect(at(f, onto - 0.001)).toBeGreaterThan(0.9 * at(f, onto - 0.03));
    expect(at(f, onto)).toBeGreaterThan(4 * at(f, onto - 0.03));
  });

  it("counts a string added to one that plays on as new", () => {
    const pair = played("1 | A4/4 B4/4 [D4 A4]/4 B4/4", "elastic");
    const f = curve(pair, "bowForce");
    const onto = pair.strokes[2];
    expect(at(f, onto - 0.001)).toBeGreaterThan(0.9 * at(f, onto - 0.03));
  });

  it("follows a speed that changes while the bow is still gathering it", () => {
    const velocity = [0.05, 0.1, 0.15, 0.2, 0.1].map((value, i) => ({ time: 1 + i * 0.03, value }));
    const aim = [{ time: 1, value: 0.24 }, { time: 1.12, value: 0.1 }];
    const bowed = giveAtTurns([{ time: 0, value: -0.24 }, ...velocity], [{ time: 0, value: 0.4 }], aim, [{ time: 1, end: 2, crossing: false, period: 1 / 440, give: 1 }]);
    expect(at(bowed.velocity, 1.1)).toBeGreaterThan(0.19);
    expect(at(bowed.velocity, 1.13)).toBeCloseTo(0.1, 6);
  });

  it("ends with the stroke, also where playing starts anew under a slur", () => {
    const plan = planPerformance(parseScore(`time: 4/4\ntempo: 60\nstress: plain\nsection A\n1 | A4/4 B4/32( C5/8..) A4/4 B4/4`), { wrist: "elastic" });
    const under = plan.notes[2].start;
    const p = perform(plan.actions, plan.duration, "violin", under);
    expect(under - p.strokes[1]).toBeLessThan(0.15);
    // from rest, as any stroke that no turn leads into
    expect(Math.abs(at(curve(p, "bowVelocity"), under + 0.01))).toBeLessThan(0.1);
  });

  it("starts from rest where playing starts at the turn, and gives at the next", () => {
    const plan = planPerformance(parseScore(`time: 4/4\ntempo: 60\nstress: plain\nsection A\n${line}`), { wrist: "elastic" });
    const there = prepare(plan.actions, [], plan.duration).startingAt(turn);
    const next = elastic.strokes[3];
    for (const name of ["bowVelocity", "bowForce"] as const) {
      for (const since of [0, 0.01, 0.05, 0.1]) expect(at(curve(there, name), turn + since)).toBeCloseTo(at(curve(stiff, name), turn + since), 6);
      expect(at(curve(there, name), next)).toBeCloseTo(at(curve(elastic, name), next), 6);
    }
  });

  it("gives the controls back at the end of a short stroke, though they did not change there", () => {
    const steady: Curve = [{ time: 0, value: -0.2 }, { time: 1, value: 0.2 }];
    const force: Curve = [{ time: 0, value: 0.4 }];
    const bowed = giveAtTurns(steady, force, steady, [{ time: 1, end: 1.031, crossing: false, period: 1 / 440, give: 1 }]);
    expect(at(bowed.velocity, 1.0305)).toBeLessThan(0.195);
    expect(at(bowed.velocity, 1.031)).toBe(0.2);
    expect(at(bowed.force, 1.031)).toBe(0.4);
  });

  it("hands over at full speed, wherever the player's frames fall", () => {
    // the first frame is only 1 ms long, so the plain attack is not quite over after 160 ms
    const attack = Array.from({ length: 9 }, (_, i) => ({ time: 1 + i / 30, value: 0.3 * Math.min(1, (0.001 + i / 30) / 0.15) }));
    const { velocity } = giveAtTurns([{ time: 0, value: -0.3 }, ...attack], [{ time: 0, value: 0.4 }], [{ time: 1, value: 0.3 }], [{ time: 1, end: 2, crossing: false, period: 1 / 440, give: 1 }]);
    for (let since = 0.045; since < 0.3; since += 0.0025) expect(at(velocity, 1 + since)).toBeCloseTo(0.3, 6);
  });

  it("follows the music: loose for long joined strokes, stiff for very quick or lifted ones", () => {
    const give = (length: string, tempo: number, more = "", other = "B4"): (number | undefined)[] => {
      const n = 16;
      const bar = Array.from({ length: n }, (_, i) => `${i % 2 ? other : "A4"}/${length}`).join(" ");
      const { actions } = planPerformance(parseScore(`time: ${length === "16" ? "4/4" : "2/4"}\ntempo: ${tempo}\nstress: plain\n${more}section A\n1 | ${bar}`));
      return actions.filter((a) => a.bow).slice(1, 8).map((a) => a.give);
    };
    expect(give("16", 66)).toEqual(Array(7).fill(1)); // 0.23 s each
    expect(give("32", 60)).toEqual(Array(7).fill(1)); // 0.125 s, as in a corrente
    expect(give("32", 80)).toEqual(Array(7).fill(undefined)); // under 0.1 s
    // sooner stiff onto another string
    expect(give("32", 60, "", "B3")).toEqual(Array(7).fill(undefined));
    expect(give("16", 66, "", "B3")).toEqual(Array(7).fill(1));
    for (const between of [give("32", 68)[3]!, give("16", 83, "", "B3")[3]!]) { // 0.11 and 0.18 s
      expect(between).toBeGreaterThan(0.3);
      expect(between).toBeLessThan(0.7);
    }
    expect(give("16", 66, "articulation: lifted\n")).toEqual(Array(7).fill(undefined));
  });

  it("can be the same at every turn, but only in a way there is", () => {
    const quick = parseScore("time: 2/4\ntempo: 120\nsection A\n1 | A4/8 B4/8 A4/16 B4/16 A4/16 B4/16");
    const gives = (wrist?: "stiff" | "elastic"): (number | undefined)[] => planPerformance(quick, { wrist }).actions.filter((a) => a.bow).slice(1).map((a) => a.give);
    expect(gives("stiff")).toEqual(Array(5).fill(undefined));
    expect(gives("elastic")).toEqual(Array(5).fill(1));
    expect(() => gives("loose" as "elastic")).toThrow(/unknown wrist "loose"/);
  });

  it("gives half as much at half the give", () => {
    const at1 = (give: number): number => {
      const bowed = giveAtTurns([{ time: 0, value: -0.2 }, { time: 1, value: 0.04 }], [{ time: 0, value: 0.4 }], [{ time: 1, value: 0.2 }], [{ time: 1, end: 2, crossing: false, period: 1 / 440, give }]);
      return at(bowed.velocity, 0.99);
    };
    expect(at1(0.5)).toBeCloseTo((at1(1) - 0.2) / 2, 6);
  });

  it("changes nothing else: not the first stroke, the middle of a note or the left hand", () => {
    for (const time of [0, 0.1, 0.5, turn + 0.5]) {
      for (const name of ["bowVelocity", "bowForce"] as const) expect(at(curve(elastic, name), time)).toBeCloseTo(at(curve(stiff, name), time), 6);
    }
    const others = (p: Performance): unknown => p.track.controls.filter((c) => !["bowVelocity", "bowForce"].includes(c.name));
    expect(others(elastic)).toEqual(others(stiff));
    const times = elastic.track.controls.map((c) => c.time);
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });

  it("does not give where the bow leaves the string", () => {
    const rest = "1 | A4/4 r/4 B4/4 r/4";
    expect(played(rest, "elastic").track).toEqual(played(rest, "stiff").track);
  });

  it("copes with strokes shorter than its own movements", () => {
    const steps = Array.from({ length: 20 }, (_, i) => ({ time: i * 0.03, value: i % 2 ? -0.2 : 0.2 }));
    const turns = steps.slice(1).map(({ time }) => ({ time, end: time + 0.03, crossing: false, period: 1 / 440, give: 1 }));
    const { velocity, force } = giveAtTurns(steps, [{ time: 0, value: 0.4 }], steps, turns);
    expect(velocity.every((e) => Math.abs(e.value) <= 0.2 + 1e-9)).toBe(true);
    expect(force.every((e) => e.value > 0 && e.value <= 0.4 * 3)).toBe(true);
  });
});
