import { describe, expect, it } from "vitest";
import { giveAtCatches, carried, giveAtRolls, giveAtTurns } from "../src/player/wrist";
import type { Curve } from "../src/player/wrist";
import { planPerformance } from "../recording/plan";
import { parseScore } from "../recording/score";
import { perform, prepare } from "../src/pieces/perform";
import type { Performance } from "../src/pieces/perform";
import type { ControlName } from "../src/audio/track";

const curve = ({ track }: Performance, name: ControlName): Curve => track.controls.filter((c) => c.name === name);
const at = (c: Curve, time: number): number => c.filter((e) => e.time <= time + 1e-9).pop()!.value;

function played(bars: string, wrist: "stiff" | "elastic"): Performance {
  const plan = planPerformance(parseScore(`time: 4/4\ntempo: 60\nstress: plain\nsection A\n${bars}`), { wrist, shape: 0, even: 0, gentle: 0, draw: 0, rolls: 0 });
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
    expect(Math.abs(at(v, turn - 0.002))).toBeLessThan(0.65 * Math.abs(before));
    expect(at(v, turn)).toBeCloseTo(0, 6);
    expect(Math.abs(at(v, turn + 0.03))).toBeLessThan(0.8 * Math.abs(before)); // unhurried, but with no hole in the sound
    expect(at(v, turn + 0.085)).toBeCloseTo(-before, 1);
    // in steps of about an audio block; a stiff arm's only one is the whole speed of the bow
    const jump = (c: Curve): number => Math.max(...c.filter((e) => Math.abs(e.time - turn) < 0.05).map((e, i, all) => (i ? Math.abs(e.value - all[i - 1].value) : 0)));
    expect(jump(v)).toBeLessThan(0.5 * Math.abs(before));
    expect(jump([{ time: turn - 0.01, value: at(curve(stiff, "bowVelocity"), turn - 0.01) }, ...curve(stiff, "bowVelocity")])).toBeGreaterThan(Math.abs(before));

    const f = curve(elastic, "bowForce");
    expect(at(f, turn)).toBeLessThan(0.1 * at(f, turn - 0.03));
    expect(at(f, turn + 0.026)).toBeGreaterThan(1.5 * at(f, turn - 0.03));
  });

  it("gives a lower note longer to turn round, but not on a new string", () => {
    const steady: Curve = [{ time: 0, value: 0.4 }];
    const speed = [{ time: 0, value: -0.3 }, { time: 1, value: 0.3 }];
    const force = (hz: number, crossing: boolean): Curve => giveAtTurns(speed, steady, speed, [{ time: 1, end: 1.25, crossing, period: 1 / hz, share: 1, give: 1 }]).force;
    expect(at(force(660, false), 1.022)).toBeGreaterThan(0.44);
    expect(at(force(98, false), 1.022)).toBeLessThan(0.3);
    expect(at(force(98, false), 1.057)).toBeGreaterThan(0.42);
    expect(force(98, true)).toEqual(force(660, true));
  });

  it("goes by the note that is stopped, on either instrument", () => {
    // how long after the turn the weight is back to what it was
    const back = (instrument: "violin" | "cello", bars: string): number => {
      const plan = planPerformance(parseScore(`instrument: ${instrument}\ntime: 4/4\ntempo: 60\nstress: plain\nsection A\n${bars}`), { wrist: "elastic", shape: 0, even: 0, gentle: 0, draw: 0, rolls: 0 });
      // with the bow in one place, as it leans in where it drifts
      const played = perform(plan.actions.map((a) => ({ ...a, contact: undefined })), plan.duration, instrument);
      const [, , turn] = played.strokes;
      const f = curve(played, "bowForce");
      return f.find((e) => e.time > turn && e.value > at(f, turn - 0.03))!.time - turn;
    };
    const open = back("cello", "1 | B3/4 B3/4 A3/4 B3/4");
    expect(back("cello", "1 | A3/4 A3/4 D4/4 A3/4")).toBeLessThan(open);
    expect(back("violin", "1 | E5/4 E5/4 F#5/4 E5/4")).toBeLessThan(open);
  });

  it("does not lift the weight on the way to new strings, and leans into two of them, but not into one (see DRAWN_IN)", () => {
    const [one, two] = ["D4/4", "[G3 D4]/4"].map((onto) => {
      const crossing = played(`1 | A4/4 B4/4 ${onto} B4/4`, "elastic");
      const f = curve(crossing, "bowForce");
      const time = crossing.strokes[2];
      expect(at(f, time - 0.001)).toBeGreaterThan(0.9 * at(f, time - 0.03));
      return at(f, time) / at(f, time + 0.24);
    });
    expect(one).toBeLessThan(0.6);
    expect(two).toBeGreaterThan(1.5);
    expect(two).toBeLessThan(3);
  });

  it("turns more slowly, with less bite, into a long stroke", () => {
    const turned = (length: number): { speed: number; bite: number } => {
      const steady: Curve = [{ time: 0, value: -0.2 }, { time: 1, value: 0.2 }];
      const { velocity, force } = giveAtTurns(steady, [{ time: 0, value: 0.4 }, { time: 1, value: 0.72 }], steady, [{ time: 1, end: 1 + length, crossing: false, period: 1 / 440, share: 1, give: 1 }]);
      return { speed: at(velocity, 1.04) / 0.2, bite: at(force, 1.061) / 0.4 };
    };
    const [brisk, long] = [turned(0.23), turned(1)];
    expect(brisk.speed).toBeGreaterThan(0.93);
    expect(long.speed).toBeLessThan(0.95 * brisk.speed);
    expect(long.bite).toBeLessThan(brisk.bite);
  });

  it("gathers speed more slowly, with less bite, into a note that is let in gently, if there is time", () => {
    const steady: Curve = [{ time: 0, value: -0.2 }, { time: 1, value: 0.2 }];
    const turned = (length: number, gentle?: number): ReturnType<typeof giveAtTurns> =>
      giveAtTurns(steady, [{ time: 0, value: 0.4 }, { time: 1, value: 0.72 }], steady, [{ time: 1, end: 1 + length, crossing: false, period: 1 / 440, share: 1, give: 1, gentle }]);
    expect(at(turned(0.26, 1).velocity, 1.04)).toBeLessThan(0.95 * at(turned(0.26).velocity, 1.04));
    expect(at(turned(0.26, 1).force, 1.061)).toBeLessThan(0.95 * at(turned(0.26).force, 1.061));
    expect(at(turned(0.26, 1).velocity, 1.17)).toBeCloseTo(0.2, 3); // there in the end
    expect(at(turned(0.26, 1).velocity, 0.97)).toBe(-0.2); // and no slower into the turn, which would leave a hole
    expect(at(turned(0.26).velocity, 0.97)).toBe(-0.2);
    expect(turned(0.14, 1)).toEqual(turned(0.14));
  });

  it("catches the violin's open A a little more firmly in a slur, then draws it out, and no other string", () => {
    const caught = (bars: string, instrument = "violin"): number =>
      planPerformance(parseScore(`instrument: ${instrument}\ntime: 4/4\ntempo: 60\nsection A\n${bars}`)).actions.filter((a) => a.catches).length;
    expect(caught("1 | G4/4( A4/4 B4/4 C5/4)")).toBe(1);
    expect(caught("1 | A3/4( B3/4 D4/4 E4/4)")).toBe(0);
    expect(caught("1 | F3/4( G3/4 A3/4 B3/4)", "cello")).toBe(0);
    const steady: Curve = [{ time: 0, value: 0.2 }];
    const { velocity, force } = giveAtCatches(steady, steady, [{ time: 1, end: 1.25 }]);
    expect([0.99, 1.02, 1.1, 1.3].map((t) => at(force, t) / 0.2)).toEqual([1, 1.2, 1, 1].map((x) => expect.closeTo(x, 9)));
    expect([0.99, 1.02, 1.1, 1.3].map((t) => at(velocity, t) / 0.2)).toEqual([1, 0.7, 0.7, 1].map((x) => expect.closeTo(x, 9)));
  });

  describe("on the way to another string under a slur", () => {
    const slur = "1 | E4/4( F4/4) E4/4( E5/4)"; // onto a higher string, on beat 4
    const [rolled, caught] = [played(slur, "elastic"), played(slur, "stiff")];
    const time = rolled.track.strings[rolled.track.strings.length - 1].time;

    it("slows the bow and draws the new string out, without an accent", () => {
      const v = curve(rolled, "bowVelocity");
      const steady = at(v, time - 0.05);
      expect(at(v, time) / steady).toBeCloseTo(0.5, 2);
      expect(at(v, time + 0.05) / steady).toBeCloseTo(0.75, 1);
      expect(at(v, time + 0.11) / steady).toBeCloseTo(1, 2);
      const [f, was] = [curve(rolled, "bowForce"), curve(caught, "bowForce")];
      const usual = at(f, time - 0.05);
      const heaviest = (c: Curve): number => Math.max(...c.filter((e) => e.time >= time && e.time < time + 0.25).map((e) => e.value));
      expect(heaviest(f)).toBeLessThan(1.85 * usual);
      expect(heaviest(was)).toBeGreaterThan(2.2 * usual);
      expect(at(f, time + 0.4)).toBeCloseTo(0.45, 6); // the app's own pressure
    });

    it("does so where the note is long enough, and not on the same string", () => {
      const gives = (bars: string, tempo: number): (number | undefined)[] =>
        planPerformance(parseScore(`time: 4/4\ntempo: ${tempo}\nstress: plain\nsection A\n${bars}`)).actions.filter((a) => a.bow === undefined && a.string !== undefined).map((a) => a.give);
      expect(gives(slur, 60).filter((g) => g === 1).length).toBeGreaterThan(0);
      expect(gives("1 | D4/16( B4/16 D4/16 B4/16) D4/4 D4/2", 120).every((g) => g === undefined)).toBe(true);
      const same = planPerformance(parseScore("time: 4/4\ntempo: 60\nstress: plain\nsection A\n1 | A4/4( B4/4 A4/4 B4/4)"));
      expect(same.actions.every((a) => a.bow !== undefined || a.give === undefined)).toBe(true);
    });

    it("makes way for a new stroke on the same note, where playing starts soon after", () => {
      const hold = [{ time: 0, string: 1, stop: 0, bow: 1 as const, speed: 0.2, force: 0.4, bowX: -1 }, { time: 1, string: 2, give: 1 }, { time: 1.1 }];
      const force = (give: number): Curve => curve(perform(hold.map((a) => (a.give ? { ...a, give } : a)), 2, "violin", 1.1), "bowForce");
      for (const since of [0, 0.02, 0.05]) expect(at(force(1), 1.1 + since)).toBeCloseTo(at(force(0), 1.1 + since), 6);
    });

    it("starts from rest where playing starts there", () => {
      const plan = planPerformance(parseScore(`time: 4/4\ntempo: 60\nstress: plain\nsection A\n${slur}`), { wrist: "elastic", shape: 0, even: 0, gentle: 0, draw: 0, rolls: 0 });
      const there = perform(plan.actions, plan.duration, "violin", time);
      expect(Math.abs(at(curve(there, "bowVelocity"), time + 0.01))).toBeLessThan(0.1);
      expect(at(curve(there, "bowVelocity"), time - 0.001)).toBeCloseTo(at(curve(caught, "bowVelocity"), time - 0.001), 6);
    });
  });

  it("counts a string added to one that plays on as new", () => {
    const pair = played("1 | A4/4 B4/4 [D4 A4]/4 B4/4", "elastic");
    const f = curve(pair, "bowForce");
    const onto = pair.strokes[2];
    expect(at(f, onto - 0.001)).toBeGreaterThan(0.9 * at(f, onto - 0.03));
  });

  it("gathers speed more slowly the nearer the bridge it meets a new string, in a long stroke", () => {
    const steady: Curve = [{ time: 0, value: 0.4 }];
    const speed = [{ time: 0, value: -0.3 }, { time: 1, value: 0.3 }];
    const speedAt = (share: number, crossing: boolean, end: number): number => at(giveAtTurns(speed, steady, speed, [{ time: 1, end, crossing, period: 1 / 440, share, give: 1 }]).velocity, 1.04);
    const far = speedAt(0.2, true, 1.6);
    expect(speedAt(0.12, true, 1.6)).toBeLessThan(0.6 * far);
    expect(speedAt(0.17, true, 1.6)).toBeLessThan(0.9 * far);
    expect(speedAt(0.05, true, 1.6)).toBeCloseTo(speedAt(0.12, true, 1.6), 6); // but no more than twice as slowly
    expect(speedAt(0.12, false, 1.6)).toBeCloseTo(far, 6); // a string that is moving can take it
    expect(speedAt(0.12, true, 1.3)).toBeCloseTo(speedAt(0.2, true, 1.3), 6); // no time for it
  });

  it("is at speed without a jump, also when it is let in gently near the bridge", () => {
    const speed = [{ time: 0, value: -0.3 }, { time: 1, value: 0.3 }];
    const { velocity } = giveAtTurns(speed, [{ time: 0, value: 0.4 }], speed, [{ time: 1, end: 1.6, crossing: true, period: 1 / 440, share: 0.135, give: 1, gentle: 1 }]);
    for (let since = 0.05; since < 0.5; since += 0.0025) expect(at(velocity, 1 + since + 0.0025) - at(velocity, 1 + since)).toBeLessThan(0.02);
    expect(at(velocity, 1.18)).toBeCloseTo(0.3, 6);
  });

  it("does that onto two strings of the violin and not of the cello, whose bow is heavier", () => {
    const early = (instrument: "violin" | "cello", bars: string, contact?: number): number => {
      const plan = planPerformance(parseScore(`instrument: ${instrument}\ntime: 4/4\ntempo: 60\nstress: plain\nsection A\n${bars}`), { wrist: "elastic", shape: 0, gentle: 0, draw: 0, rolls: 0 });
      const p = perform(plan.actions.map((a) => (a.contact === undefined || contact === undefined ? a : { ...a, contact })), plan.duration, instrument);
      const v = curve(p, "bowVelocity");
      return at(v, p.strokes[1] + 0.04) / at(v, p.strokes[1] + 0.3);
    };
    const [violin, cello] = [["violin", "1 | B4/2 [G3 D4]/2"], ["cello", "1 | B3/2 [G2 D3]/2"]] as const;
    expect(early(...violin, 0.9)).toBeLessThan(0.7 * early(...violin, 0.8));
    expect(early(...cello, 0.9)).toBeCloseTo(early(...cello, 0.8), 1);
  });

  it("gives at quick changes of string under a slur, down to 0.05 s", () => {
    const gives = (tempo: number): (number | undefined)[] => {
      const { actions } = planPerformance(parseScore(`time: 2/4\ntempo: ${tempo}\nstress: plain\nsection A\n1 | E4/16( F4/16 E5/16 F5/16) r/4`));
      return actions.filter((a) => a.string !== undefined && a.bow === undefined).map((a) => a.give);
    };
    expect(gives(130)).toEqual([1]); // 0.115 s
    expect(gives(180)).toEqual([1]); // 0.083 s
    expect(gives(500)).toEqual([undefined]); // under 0.05 s
  });

  it("leans in no more as it rolls over to a quick note than to a longer one: that scratched", () => {
    const steady: Curve = [{ time: 0, value: 0.2 }];
    const heaviest = (seconds: number): number => {
      const { force } = giveAtRolls(steady, steady, steady, [{ time: 1, end: 1 + seconds, pair: false, give: 1, lengths: [1] }]);
      return Math.max(...force.map((e) => e.value)) / 0.2;
    };
    for (const quick of [0.12, 0.16]) expect(heaviest(quick)).toBeCloseTo(heaviest(0.4), 6);
  });

  it("puts no more weight on a string it rolls over to than the slow bow can carry where it really is: that crackled", () => {
    const steady = (value: number): Curve => [{ time: 0, value }];
    const roll = { time: 1, end: 1.4, pair: false, give: 1, lengths: [0.8] };
    const { velocity, force } = giveAtRolls(steady(0.1), steady(2), steady(2), [roll]);
    const most = (place: number, t: number): number => (2 * at(velocity, t) * roll.lengths[0]) / (1 - place);
    const held = carried(force, velocity, steady(0.9), [], [roll]);
    expect(at(held, 0.9)).toBe(2);
    for (const t of [1, 1.03, 1.06, 1.2]) expect(at(held, t)).toBeCloseTo(Math.min(at(force, t), most(0.9, t)), 6);
    expect(at(held, 1)).toBeLessThan(0.6 * at(held, 1.1)); // it comes with the speed
    expect(at(carried(force, velocity, steady(0.95), [], [roll]), 1.03)).toBeCloseTo(2 * at(held, 1.03), 6);
    expect(at(held, 1.3)).toBeCloseTo(2, 6); // and is over on time, though nothing else changes then
    expect(at(held, 1.41)).toBe(at(force, 1.41)); // the next note is its own affair
    expect(at(carried(force, velocity, steady(0.9), [], [{ ...roll, give: 0 }]), 1.03)).toBe(at(force, 1.03));
    // of two strings the one that takes less for its share of the weight decides
    for (const [second, least] of [[0.5, 0.4 / 0.5], [0.2, 0.8 / 0.8]])
      expect(at(carried(force, velocity, steady(0.9), steady(second), [{ ...roll, pair: true, lengths: [0.8, 0.4] }]), 1.03)).toBeCloseTo((least / 0.8) * at(held, 1.03), 6);
  });

  it("lands on a violin's string from the air with no more weight than it can carry as it sets off: that scratched", () => {
    const violin = ((): { most: number; settled: number } => {
      const plan = planPerformance(parseScore("time: 4/4\ntempo: 60\nstress: plain\nsection A\n1 | A4/4 A4/4 A4/4 A4/4"), { articulation: "lifted", shape: 0, even: 0, gentle: 0, draw: 0, rolls: 0 });
      const bow = perform(plan.actions, plan.duration);
      const [force, speed, place] = (["bowForce", "bowVelocity", "bowPosition"] as const).map((name) => curve(bow, name));
      // weight for speed over distance from the bridge, on an open string
      const ratio = (t: number): number => (at(force, bow.strokes[1] + t) * (1 - at(place, bow.strokes[1] + t))) / Math.abs(at(speed, bow.strokes[1] + t));
      return { most: Math.max(...[0.005, 0.02, 0.05, 0.1].map(ratio)), settled: ratio(0.4) };
    })();
    expect(violin.most).toBeLessThan(1.51);
    expect(violin.most).toBeGreaterThan(1.3); // but as much as that
    expect(violin.settled).toBeLessThan(1); // which is not held down
    // and so where playing starts in the middle of a slur, on a stroke of its own
    const { actions, duration, notes } = planPerformance(parseScore("time: 4/4\ntempo: 60\nstress: plain\nsection A\n1 | A4/4( B4/4 C5/4 B4/4)"), { shape: 0, even: 0, gentle: 0, draw: 0, rolls: 0 });
    const { start: from, stop } = notes[2];
    const again = perform(actions, duration, "violin", from);
    const [force, speed, place] = (["bowForce", "bowVelocity", "bowPosition"] as const).map((name) => curve(again, name));
    for (const t of [0.005, 0.02, 0.05]) {
      const ratio = (at(force, from + t) * (1 - at(place, from + t))) / (1 - stop) / Math.abs(at(speed, from + t));
      expect(ratio).toBeLessThan(1.55);
      expect(ratio).toBeGreaterThan(0.8); // nor much lighter than planned, which is less than the ceiling here
    }
  });

  it("slows more, and leans in, as the bow rolls over to two strings under a slur", () => {
    const [speed, force] = [0.3, 0.4].map((value) => [{ time: 0, value }]);
    const roll = (pair: boolean): ReturnType<typeof giveAtRolls> => giveAtRolls(speed, force, force, [{ time: 1, end: 2, pair, give: 1, lengths: [1] }]);
    const [one, two] = [roll(false), roll(true)];
    expect(at(two.velocity, 1)).toBeLessThan(0.8 * at(one.velocity, 1));
    expect(at(one.velocity, 1.12)).toBeCloseTo(0.3, 6);
    expect(at(two.velocity, 1.12)).toBeLessThan(0.27);
    expect(at(two.velocity, 1.26)).toBeCloseTo(0.3, 6);
    expect(at(two.force, 1)).toBeCloseTo(1.5 * at(one.force, 1), 6);
    expect(at(two.force, 1.3)).toBeCloseTo(0.4, 6);
  });

  it("rolls over to a double stop as to any new string, but not where only a finger moves", () => {
    const { actions } = planPerformance(parseScore("time: 4/4\ntempo: 60\nstress: plain\nsection A\n1 | D4/4( [A4 F5]/4) [A4 F5]/4( [B4 G5]/4)"));
    expect(actions.filter((a) => a.give && a.bow === undefined)).toHaveLength(1);
  });

  it("is back at speed by the end of a short double stop", () => {
    const [speed, force] = [0.3, 0.4].map((value) => [{ time: 0, value }]);
    const { velocity } = giveAtRolls(speed, force, force, [{ time: 1, end: 1.2, pair: true, give: 1, lengths: [1] }]);
    expect(at(velocity, 1.1)).toBeLessThan(0.25);
    expect(at(velocity, 1.199)).toBeGreaterThan(0.99 * 0.3);
    expect(at(velocity, 1.2)).toBe(0.3);
  });

  it("settles on the weight for both strings of a double stop, without a step", () => {
    const [stiff, elastic] = (["stiff", "elastic"] as const).map((wrist) => curve(played("1 | D4/4( [A4 F5]/2.)", wrist), "bowForce"));
    const joined = 1; // well into the bar, by the plan's own time
    const after = (c: Curve, since: number): number => at(c, joined + since);
    for (const since of [0.35, 0.5, 1]) expect(after(elastic, since)).toBeCloseTo(after(stiff, since), 6);
    for (let since = 0.1; since < 0.5; since += 0.0025) expect(after(elastic, since + 0.0025) / after(elastic, since)).toBeLessThan(1.05);
  });

  it("does not slow in the middle of a rolled chord", () => {
    const { actions } = planPerformance(parseScore("time: 4/4\ntempo: 60\nstress: plain\nsection A\n1 | [G3 D4 B4 G5]/2 [G3 D4 B4 G5]/2"));
    expect(actions.filter((a) => a.hold && a.bow === undefined).length).toBeGreaterThan(0);
    expect(actions.filter((a) => a.give && a.bow === undefined)).toEqual([]);
  });

  it("follows a speed that changes while the bow is still gathering it", () => {
    const velocity = [0.05, 0.1, 0.15, 0.2, 0.1].map((value, i) => ({ time: 1 + i * 0.03, value }));
    const aim = [{ time: 1, value: 0.24 }, { time: 1.12, value: 0.1 }];
    const bowed = giveAtTurns([{ time: 0, value: -0.24 }, ...velocity], [{ time: 0, value: 0.4 }], aim, [{ time: 1, end: 2, crossing: false, period: 1 / 440, share: 1, give: 1 }]);
    expect(at(bowed.velocity, 1.1)).toBeGreaterThan(0.19);
    expect(at(bowed.velocity, 1.13)).toBeCloseTo(0.1, 6);
  });

  it("ends with the stroke, also where playing starts anew under a slur", () => {
    const plan = planPerformance(parseScore(`time: 4/4\ntempo: 60\nstress: plain\nsection A\n1 | A4/4 B4/32( C5/8..) A4/4 B4/4`), { wrist: "elastic", shape: 0, even: 0, gentle: 0, draw: 0, rolls: 0 });
    const under = plan.notes[2].start;
    const p = perform(plan.actions, plan.duration, "violin", under);
    expect(under - p.strokes[1]).toBeLessThan(0.15);
    // from rest, as any stroke that no turn leads into
    expect(Math.abs(at(curve(p, "bowVelocity"), under + 0.01))).toBeLessThan(0.1);
  });

  it("starts from rest where playing starts at the turn, and gives at the next", () => {
    const plan = planPerformance(parseScore(`time: 4/4\ntempo: 60\nstress: plain\nsection A\n${line}`), { wrist: "elastic", shape: 0, even: 0, gentle: 0, draw: 0, rolls: 0 });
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
    const bowed = giveAtTurns(steady, force, steady, [{ time: 1, end: 1.031, crossing: false, period: 1 / 440, share: 1, give: 1 }]);
    expect(at(bowed.velocity, 1.0305)).toBeLessThan(0.195);
    expect(at(bowed.velocity, 1.031)).toBe(0.2);
    expect(at(bowed.force, 1.031)).toBe(0.4);
  });

  it("hands over at full speed, wherever the player's frames fall", () => {
    // the first frame is only 1 ms long, so the plain attack is not quite over after 160 ms
    const attack = Array.from({ length: 9 }, (_, i) => ({ time: 1 + i / 30, value: 0.3 * Math.min(1, (0.001 + i / 30) / 0.15) }));
    const { velocity } = giveAtTurns([{ time: 0, value: -0.3 }, ...attack], [{ time: 0, value: 0.4 }], [{ time: 1, value: 0.3 }], [{ time: 1, end: 2, crossing: false, period: 1 / 440, share: 1, give: 1 }]);
    for (let since = 0.085; since < 0.3; since += 0.0025) expect(at(velocity, 1 + since)).toBeCloseTo(0.3, 6);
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
    expect(give("32", 100)).toEqual(Array(7).fill(undefined)); // under 0.08 s
    // sooner stiff onto another string
    expect(give("32", 75, "", "B3")).toEqual(Array(7).fill(undefined)); // 0.1 s
    expect(give("16", 66, "", "B3")).toEqual(Array(7).fill(1));
    for (const between of [give("32", 83)[3]!, give("32", 59, "", "B3")[3]!]) { // 0.09 and 0.13 s
      expect(between).toBeGreaterThan(0.3);
      expect(between).toBeLessThan(0.7);
    }
    expect(give("16", 66, "articulation: lifted\n")).toEqual(Array(7).fill(undefined));
  });

  it("counts a string that joins or leaves in a quick double stop by what is new under the bow", () => {
    const { actions } = planPerformance(parseScore("time: 2/4\ntempo: 60\nstress: plain\nsection A\n1 | A4/32 A4/32 [D4 A4]/32 [D4 A4]/32 A4/32 A4/32 A4/4 r/16"));
    const strokes = actions.filter((a) => a.bow);
    // 0.125 s each: only the turn that brings in the D string is a crossing
    expect(strokes.slice(1, 6).map((a) => a.give)).toEqual([1, undefined, 1, 1, 1]);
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
      const bowed = giveAtTurns([{ time: 0, value: -0.2 }, { time: 1, value: 0.04 }], [{ time: 0, value: 0.4 }], [{ time: 1, value: 0.2 }], [{ time: 1, end: 2, crossing: false, period: 1 / 440, share: 1, give }]);
      return at(bowed.velocity, 0.99);
    };
    expect(at1(0.5)).toBeCloseTo((at1(1) - 0.2) / 2, 6);
  });

  it("changes nothing else: not the first stroke, the middle of a note or the left hand", () => {
    for (const time of [0, 0.1, 0.5, turn + 0.5]) {
      for (const name of ["bowVelocity", "bowForce"] as const) expect(at(curve(elastic, name), time)).toBeCloseTo(at(curve(stiff, name), time), 3);
      expect(at(curve(elastic, "bowPosition"), time)).toBeCloseTo(at(curve(stiff, "bowPosition"), time), 4);
    }
    const others = (p: Performance): unknown => p.track.controls.filter((c) => !["bowVelocity", "bowForce", "bowPosition"].includes(c.name));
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
    const turns = steps.slice(1).map(({ time }) => ({ time, end: time + 0.03, crossing: false, period: 1 / 440, share: 1, give: 1 }));
    const { velocity, force } = giveAtTurns(steps, [{ time: 0, value: 0.4 }], steps, turns);
    expect(velocity.every((e) => Math.abs(e.value) <= 0.2 + 1e-9)).toBe(true);
    expect(force.every((e) => e.value > 0 && e.value <= 0.4 * 3)).toBe(true);
  });
});
