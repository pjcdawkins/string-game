import { describe, expect, it } from "vitest";
import { drawBow, leverAt, planBow } from "../recording/bowing";
import type { BowDistance, BowStroke, BowStyle, LineNote } from "../recording/bowing";
import { planPerformance } from "../recording/plan";
import { placeContact } from "../recording/doublestops";
import type { Action, PlannedNote } from "../recording/plan";
import { parseScore } from "../recording/score";
import { perform, prepare } from "../src/pieces/perform";
import { gripFor } from "../src/player/grip";
import { gathered, giveAtTurns, leanInto, letGo, ringingSpeed } from "../src/player/wrist";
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
  it("gives a quick stroke a little more speed, and weight, but not one too short to get up to speed", () => {
    const quicker = (length: string, tempo: number): [number, number] => {
      const [short, long] = [`1 | ${`A4/${length} `.repeat(Number(length)).trim()}\n2 | A4/1`, "1 | A4/1\n2 | A4/1"].map(
        (bars) => strokes(planPerformance(score(bars), { shape: 0, even: 0, phrasing: 0, swell: 0, tempo }).actions)[0],
      );
      return [short.speed! / long.speed!, short.force! / long.force!];
    };
    const [slower, faster] = [quicker("16", 60), quicker("16", 200)];
    expect(slower[0]).toBeGreaterThan(1.03);
    expect(slower[1]).toBeGreaterThan(1.03);
    expect(faster[0]).toBeLessThan(slower[0]);
  });

  it("wins back a slur's hair with a single note that is faster, but not as much heavier", () => {
    const bar = "D4/16( E4/16 F4/16) G4/16 ".repeat(4).trim();
    // with the bow planned by ear, as it is in the app: without that the slurs lurch, and take the hair in turns
    const all = strokes(planPerformance(score([1, 2, 3, 4].map((n) => `${n} | ${bar}`).join("\n"), "style: baroque\nstress: plain\n")).actions).slice(4, -4);
    const mean = (dir: number, of: "speed" | "force"): number => {
      const some = all.filter((a) => a.bow === dir).map((a) => a[of]!);
      return some.reduce((x, y) => x + y) / some.length;
    };
    const faster = mean(-1, "speed") / mean(1, "speed");
    expect(faster).toBeGreaterThan(1);
    expect(mean(-1, "force") / mean(1, "force")).toBeLessThan(faster);
  });

  it("does not hurry a stroke that a retake cuts short", () => {
    const event = { beat: 1, beats: 4, tick: 0, beatTicks: 48, loud: 1, item: {} } as unknown as LineNote["event"];
    const stroke = (start: number): BowStroke => ({ notes: [{ midi: 69, start, end: start + 0.4, slurred: false, chord: false, event }], dir: 1, apart: true, staccato: false, quickest: 0.4 });
    const style: BowStyle = { stress: "plain", articulation: "held", expressive: false, baroque: false, seconds: (tick) => tick, dynamics: [], draw: 1 };
    const strokes = Array.from({ length: 24 }, (_, i) => stroke(i * 0.4)); // all down bows
    const ends = strokes.map(({ notes: [n] }) => n.end);
    const { places, ends: cut } = planBow(strokes, ends, strokes.map(() => ({ gap: 0, last: 0.4, tied: false })), style);
    const k = cut.findIndex((end, i) => end < ends[i] - 0.02);
    expect(k).toBeGreaterThanOrEqual(0);
    const drawn = (whole: number, end: number, to: number): Action => {
      const actions: Action[] = [];
      drawBow(actions, [{ ...strokes[k], whole }], [end], style, [], [{ ...places[k], retake: false, from: -to, to }]);
      return actions[0];
    };
    const { force } = drawn(0.4, ends[k], 0.05);
    expect(strokes[k].whole).toBeCloseTo(0.4, 9);
    expect(drawn(strokes[k].whole!, cut[k], 0.05).force! / force!).toBeCloseTo(1, 2);
  });

  it("measures the bow out so that slurs and separate notes go at about one speed", () => {
    const bar = "A4/16 B4/16 A4/16( G4/16 F4/16) G4/16 A4/16 B4/16 C5/16( B4/16 A4/16) B4/16 A4/16 G4/16 F4/16 G4/16";
    const actions = strokes(plan([1, 2, 3, 4, 5, 6].map((n) => `${n} | ${bar}`).join("\n")).actions).slice(12, -12);
    const travels = actions.slice(0, -1).map((a, i) => ({ seconds: actions[i + 1].time - a.time, hair: Math.abs(actions[i + 1].bowX! - a.bowX!) }));
    const speed = (some: typeof travels): number => some.reduce((x, t) => x + t.hair, 0) / some.reduce((x, t) => x + t.seconds, 0);
    const slurs = travels.filter((t) => t.seconds > 0.6);
    expect(slurs.length).toBeGreaterThan(4);
    const ratio = speed(slurs) / speed(travels.filter((t) => t.seconds < 0.3));
    expect(ratio).toBeGreaterThan(0.75);
    expect(ratio).toBeLessThan(1.35);
  });

  it("plays quick joined notes in the smooth part of the bow, and starts a heavy chord at the heel", () => {
    const share = (a: Action): number => (a.bowX! + 1.1) / 2.2;
    const quick = strokes(plan([1, 2, 3].map((n) => `${n} | ${"A4/16 B4/16 ".repeat(8).trim()}`).join("\n")).actions).slice(8, -8).map(share);
    expect(Math.min(...quick)).toBeGreaterThan(0.45);
    expect(Math.max(...quick)).toBeLessThan(0.8);
    const { actions } = plan("1 | r/1\n2 | [G3 D4 B4 G5]/2> r/2\n3 | A4/1");
    expect(share(strokes(actions)[0])).toBeLessThan(0.2);
  });

  it("plays long notes nearer the bridge than quick ones, with a slower bow", () => {
    const placed = (bars: string, quarter: number): number => {
      const { actions, duration, instrument } = planPerformance(score(bars), { tempo: quarter });
      const at = perform(actions, duration, instrument).track.controls.filter((c) => c.name === "bowPosition" && c.time > 0.3 * duration && c.time < 0.7 * duration);
      return 1 - at.reduce((sum, c) => sum + c.value, 0) / at.length;
    };
    const line = [1, 2, 3].map((n) => `${n} | ${"B4/8 C#5/8 ".repeat(4).trim()}`).join("\n");
    const [slow, quick] = [placed(line, 60), placed(line, 240)];
    // of the string that sounds, some 0.85 of it. Violinists: 0.075 to 0.11 in long notes at f, and some 0.15 in quick ones
    expect(slow).toBeLessThan(0.8 * quick);
    expect(slow / 0.85).toBeLessThan(0.13);
  });

  it("goes further from the bridge with a faster bow, and lighter for it, but not where it is loud", () => {
    const event = { beat: 1, beats: 4, tick: 0, beatTicks: 48, loud: 1, item: {} } as unknown as LineNote["event"];
    const style: BowStyle = { stress: "plain", articulation: "held", expressive: false, baroque: false, seconds: (tick) => tick, dynamics: [], draw: 1 };
    const drawn = (to: number, loud: number, wins = false): BowDistance => {
      const stroke: BowStroke = { wins, notes: [{ midi: 69, start: 0, end: 0.75, slurred: false, chord: false, event: { ...event, loud } }], dir: 1, apart: true, staccato: false, quickest: 0.75 };
      const actions: Action[] = [];
      const { distances } = drawBow(actions, [stroke], [0.75], style, [], [{ from: -to, to, retake: false, takes: 0 }]);
      return distances[0];
    };
    const [slow, fast] = [drawn(0.14, 1), drawn(0.6, 1)];
    expect(fast.distance / slow.distance).toBeGreaterThan(1.3);
    expect(fast.further! / slow.further!).toBeCloseTo(fast.distance / slow.distance, 9);
    expect(drawn(0.6, 1, true)).toEqual(fast); // one that wins its hair back too
    // as far as it gets: two strings leave it less room, and there it keeps its weight
    const weight = (stops: number[]): number => {
      const actions: Action[] = [{ time: 0, bow: 1, speed: 0.3, force: 1 }];
      placeContact(actions, [0], [fast], () => stops.map((stop) => ({ stop, start: 0, end: 1 })) as PlannedNote[], "violin");
      return actions[0].force!;
    };
    expect(weight([0.3])).toBeLessThan(0.6);
    expect(weight([0, 0.5])).toBeCloseTo(1, 6);
    // but once only, where two of the times are the same but for rounding
    const actions: Action[] = [{ time: 0.3, bow: 1, speed: 0.3, force: 1 }];
    placeContact(actions, [0.3, 0.1 + 0.2, 0.5], [{ ...fast, time: 0.1 }], () => [{ stop: 0.3, start: 0, end: 1 }] as PlannedNote[], "violin");
    expect(actions.map((a) => a.force).filter(Boolean)).toEqual([expect.closeTo(weight([0.3]), 6)]);
    // and where the hand moves at the same time as the weight changes
    const both: Action[] = [{ time: 0, bow: 1, speed: 0.3, force: 2 }, { time: 0.5, stop: 0.3 }, { time: 0.5, force: 1 }];
    placeContact(both, [0, 0.5], [fast], () => [{ stop: 0.3, start: 0, end: 1 }] as PlannedNote[], "violin");
    expect(both.flatMap((a) => a.force ?? [])).toEqual([2, 1].map((f) => expect.closeTo(f * weight([0.3]), 6)));
    expect(drawn(0.6, 2).distance).toBeCloseTo(drawn(0.2, 2).distance, 6);
  });

  it("comes in again where a slur gets loud on the way", () => {
    const event = { beat: 1, beats: 4, tick: 0, beatTicks: 48, loud: 1, item: {} } as unknown as LineNote["event"];
    const style: BowStyle = { stress: "plain", articulation: "held", expressive: false, baroque: false, seconds: (tick) => tick, dynamics: [{ tick: 0.5, loud: 2 }], draw: 1 };
    const stroke: BowStroke = { notes: [{ midi: 69, start: 0, end: 1, slurred: false, chord: false, event }], dir: 1, apart: true, staccato: false, quickest: 0.5 };
    const { distances } = drawBow([], [stroke], [1], style, [], [{ from: -1, to: 1, retake: false, takes: 0 }]);
    expect(distances.map((d) => d.time)).toEqual([0, 0.5]);
    expect(distances[0].further).toBeGreaterThan(1.2);
    expect(distances[1].further).toBeCloseTo(1, 6);
  });

  it("keeps loud and soft, and strong and weak, apart for all that", () => {
    const speed = (bars: string, header?: string): number[] => strokes(plan(bars, header).actions).map((a) => a.speed!);
    const loud = (mark: string): number => speed(`1 | ${mark} ${"A4/4 B4/4 ".repeat(2).trim()}\n2 | A4/1`).slice(0, 4).reduce((x, y) => x + y) / 4;
    expect(loud("f") / loud("p")).toBeGreaterThan(1.4);
    const [strong, weak] = speed("1 | A4/8 A4/8 A4/8 A4/8 A4/8 A4/8 A4/8 A4/8\n2 | A4/1", "stress: strong\n");
    expect(strong / weak).toBeGreaterThan(1.15);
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

  it("does not go on from a stroke that was not played, where playing starts at the turn or soon after", () => {
    const { actions, duration } = plan("1 | A4/4 A4/4 B4/8( C5/8) A4/4\n2 | A4/1", "stress: strong\n");
    const turns = strokes(actions).map((a) => a.time);
    const slurred = actions.find((a) => a.time > turns[2] + 1e-6 && a.time < turns[3] - 1e-6 && a.stop !== undefined)!.time;
    const piece = prepare(actions, [], duration);
    for (const start of [...turns.slice(1), slurred]) {
      const plain = prepare(actions.map((a) => ({ ...a, leans: 0 })), [], duration).startingAt(start);
      for (const name of ["bowVelocity", "bowForce"] as const) {
        const [there, unleant] = [piece.startingAt(start), plain].map(({ track }) => track.controls.filter((c) => c.name === name));
        for (const since of [0, 0.02, 0.05, 0.1]) expect(at(there, start + since)).toBeCloseTo(at(unleant, start + since), 2);
      }
    }
  });

  it("leaves an accent in the score, and a chord, their start", () => {
    const third = (note: string): number => strokes(plan(`1 | A4/4 B4/4 ${note} B4/4`).actions)[2].leans ?? 0;
    expect([third("A4/4"), third("A4/4>"), third("[D4 A4 F5]/4")]).toEqual([1, 0, 0]);
  });
});

describe("the end of a stroke", () => {
  const steady: Curve = [{ time: 0, value: 0.4 }];

  it("keeps the times at which the controls change", () => {
    const steps: Curve = [{ time: 0, value: 0.4 }, { time: 0.1512, value: 0.1 }];
    const shaped = letGo(steps, [{ time: 0, end: 0.3, rings: 0.1 }], "speed");
    expect(at(shaped, 0.1511)).toBeGreaterThan(0.35);
    expect(at(shaped, 0.1512)).toBeLessThan(0.15);
  });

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

describe("a long note on the cello", () => {
  it("gathers speed once it speaks, and gets as far along the bow", () => {
    const through = Array.from({ length: 1001 }, (_, i) => gathered(0.25, 0.8, (0.8 * i) / 1000));
    expect(through.reduce((sum, v) => sum + v, 0) / through.length).toBeCloseTo(1, 2);
    expect(through[0]).toBeLessThan(0.9);
    expect(Math.max(...through) / through[0]).toBeGreaterThan(1.2);
    expect(through[1000]).toBeGreaterThan(through[0]);
    expect(gathered(0.25, 0.3, 0.1)).toBe(1); // not a short one
  });

  const bars = (instrument: string, last: string): Action[] => {
    const notes = instrument === "cello" ? "D3" : "D4";
    return strokes(planPerformance(parseScore(`instrument: ${instrument}\ntime: 4/4\nsection A\n1 | ${notes}/4 r/4 ${notes}/2${last}`)).actions);
  };

  it("has no bite from the air there, but for an accent, and is as it was on the violin", () => {
    const [cello, accented, violin] = [bars("cello", ""), bars("cello", ">"), bars("violin", "")].map((all) => all[1]);
    expect([cello.bites, cello.gathers]).toEqual([0, 0.25]);
    expect([accented.bites, accented.gathers]).toEqual([undefined, undefined]);
    expect([violin.bites, violin.gathers]).toEqual([undefined, undefined]);
  });

  it("starts with less weight for that", () => {
    const steady: Curve = [{ time: 0, value: 1 }];
    const stroke = { time: 0, end: 0.7, rings: 0 };
    expect(at(letGo(steady, [{ ...stroke, bites: 0, gathers: 0.25 }], "force"), 0.03)).toBeLessThan(0.65);
  });

  /** The force of a stroke on the cello as the pieces play it, every 5 ms. */
  const pressed = (score: string, from?: (a: Action[]) => number): number[] => {
    const { actions, duration } = planPerformance(parseScore(score));
    const start = from?.(actions) ?? strokes(actions)[1].time;
    const { track } = from ? prepare(actions, [], duration, "cello").startingAt(start) : perform(actions, duration, "cello");
    const force = track.controls.filter((c) => c.name === "bowForce");
    return Array.from({ length: 50 }, (_, i) => at(force, start + 0.005 + i * 0.005));
  };
  const cello = "instrument: cello\ntime: 4/4\nshape: 0\nsection A\n";

  it("has no ripple from the player's frames, 30 a second", () => {
    const force = pressed(`${cello}1 | D3/4 r/4 D3/2`);
    const steps = force.slice(1).map((f, i) => f / force[i] - 1);
    const jumps = steps.filter((d, i) => i > 9 && Math.abs(d - steps[i - 1]) > 0.04); // it was 0.09; the bow going further out, in steps of 50 ms, makes 0.033
    expect(jumps).toEqual([]); // from 50 ms on: before that the bow is getting up to speed
    const onset = force.slice(0, 10);
    const turns = onset.filter((f, i) => i > 1 && (f - onset[i - 1]) * (onset[i - 1] - onset[i - 2]) < -1e-6);
    expect(turns.length).toBeLessThan(2);
  });

  it("grips from the first moment to the turn, also on another string of a slur", () => {
    const { actions, notes, duration } = planPerformance(parseScore(`${cello}1 | D3/4 r/4 C2/4( B2/4)`));
    const [, low, high] = notes;
    expect(high.string).not.toBe(low.string);
    const { controls } = perform(actions, duration, "cello").track;
    const [force, speed, place] = (["bowForce", "bowVelocity", "bowPosition"] as const).map((name) => controls.filter((c) => c.name === name));
    for (const { start, end, stop, freq } of [low, high]) {
      // the change itself has a weight of its own
      for (const now of [...(start === low.start ? [0.01, 0.03, 0.06] : []), 0.12, 0.2, 0.3].map((since) => start + since).filter((t) => t < end - 0.1)) {
        const share = (1 - at(place, now)) / (1 - stop);
        expect((at(force, now) * share) / Math.abs(at(speed, now))).toBeGreaterThan(0.95 * gripFor(freq));
      }
    }
  });

  it("starts as gently from the middle of a slur", () => {
    const second = (actions: Action[]): number => actions.find((a) => a.bow === undefined && a.stop !== undefined && a.time > 0.7)!.time;
    const force = pressed(`${cello}1 | D3/2( E3/2)`, second);
    // a bite would be 1.8 times the weight at first
    expect(force[3]).toBeLessThan(1.1 * force[45]);
  });

  it("starts a double stop in the middle of a slur as it does any other", () => {
    const { actions, duration } = planPerformance(parseScore(`${cello}1 | D3/2( [D3 A3]/2)`));
    const pair = actions.find((a) => a.bow === undefined && a.hold)!.time;
    const [gentle, usual] = [actions, actions.map((a) => ({ ...a, gathers: undefined, bites: undefined }))].map((of) =>
      prepare(of, [], duration, "cello").startingAt(pair).track.controls
    );
    for (const name of ["bowVelocity", "bowForce"] as const) {
      const [a, b] = [gentle, usual].map((controls) => controls.filter((c) => c.name === name));
      for (const since of [0.02, 0.1, 0.3]) expect(at(a, pair + since)).toBeCloseTo(at(b, pair + since), 2); // the bow drifts a little differently before the pair
    }
  });

  it("starts a single note gently in the middle of a slur that began on two strings", () => {
    const force = pressed(`${cello}1 | [D3 A3]/2( E3/2)`, (actions) => actions.find((a) => a.bow === undefined && a.stop !== undefined && a.time > 0.7)!.time);
    expect(force[3]).toBeLessThan(force[45]);
  });

  it("leaves a finger that lands early under the same bow its own attack", () => {
    const stroke = { time: 0, end: 0.7, rings: 0, bites: 0, gathers: 0 };
    const steady: Curve = [{ time: 0, value: 1 }, { time: 0.1, value: 1 }];
    const shaped = letGo(steady, [{ ...stroke, bitesUntil: 0.1 }], "force");
    expect(at(shaped, 0.09)).toBeLessThan(0.8);
    expect(at(shaped, 0.1)).toBeCloseTo(1, 6);
  });

  it("leaves a double stop its attack, too", () => {
    const [, single, pair] = strokes(planPerformance(parseScore(`${cello}1 | D3/4 A3/4 [D3 A3]/2`)).actions);
    expect([single.gathers, pair.gathers, pair.bites]).toEqual([0.25, undefined, undefined]);
  });

  it("takes no more than 2% more or less bow for it", () => {
    const { actions, duration } = planPerformance(parseScore(`${cello}1 | D3/4 r/4 D3/2\n2 | E3/4 F3/4 G3/2`));
    const travel = (of: Action[]): number[] => {
      const { track, strokes: starts } = perform(of, duration, "cello");
      const speed = track.controls.filter((c) => c.name === "bowVelocity");
      return starts.map((from, k) => {
        const n = Math.round(((starts[k + 1] ?? duration) - from) / 0.001);
        return Array.from({ length: n }, (_, i) => Math.abs(at(speed, from + (i + 0.5) * 0.001))).reduce((sum, v) => sum + v, 0);
      });
    };
    const plain = travel(actions.map((a) => ({ ...a, gathers: undefined })));
    travel(actions).forEach((cm, k) => expect(Math.abs(cm / plain[k] - 1)).toBeLessThan(0.02));
  });

  it("is in tune at the speed the bow then has", () => {
    expect(ringingSpeed({ rings: 0, gathers: 0.25 }, 0.8, 0.02)).toBeCloseTo(gathered(0.25, 0.8, 0.02), 9);
    expect(ringingSpeed({ rings: 0.2 }, 0.8, 0.4)).toBeCloseTo(at(letGo([{ time: 0, value: 1 }], [{ time: 0, end: 0.8, rings: 0.2 }], "speed"), 0.4), 2);
  });
});

describe("how much of the hair is on the string", () => {
  const hairOf = (head: string, bars: string): Action[] => planPerformance(parseScore(`${head}\ntime: 3/4\ntempo: 60\nsection A\n${bars}`)).actions.filter((a) => a.bow && a.hair !== undefined);

  it("is most of it as a rule, all for strong music, and half for light things", () => {
    const [f, , p] = hairOf("stress: light", "1 | ff D4/4 D4/4 D4/4\n2 | p D4/4 D4/4 D4/4").filter((_, i) => i % 2 === 0 || i === 3);
    expect(f.hair).toBe(1);
    expect(p.hair!).toBeLessThan(0.7);
    const plain = hairOf("stress: light", "1 | D4/4 D4/4 D4/4\n2 | D4/4 D4/4 D4/4").map((a) => a.hair!);
    for (const h of plain) expect(h).toBeGreaterThan(0.7);
  });

  it("is less on the light beat of a sarabande", () => {
    const [one, two, three] = hairOf("beats: strong strong weak", "1 | D4/4 D4/4 D4/4").map((a) => a.hair!);
    expect(three).toBeLessThan(Math.min(one, two) - 0.1);
  });

  it("is less in very quick notes", () => {
    const run = (value: string): string => `1 | ff ${Array.from({ length: Number(value) }, () => `D4/${value}`).join(" ")}`;
    const [quick, slow] = ["32", "4"].map((v) => planPerformance(parseScore(`time: 4/4\ntempo: 96\nsection A\n${run(v)}`), { stress: "plain" }).actions.filter((a) => a.bow && a.hair !== undefined));
    expect(Math.max(...quick.map((a) => a.hair!))).toBeLessThan(0.65); // of 0.08 s
    expect(Math.min(...slow.map((a) => a.hair!))).toBe(1);
  });

  it("never jumps", () => {
    const { actions, duration } = planPerformance(parseScore("time: 4/4\ntempo: 60\nsection A\n1 | ff D4/4 p D4/4 ff D4/4 p D4/4"));
    const rolled = perform(actions, duration).track.controls.filter((c) => c.name === "bowHair");
    for (const [i, { value }] of rolled.slice(1).entries()) expect(Math.abs(value - rolled[i].value)).toBeLessThan(0.16);
  });
});

describe("a strong beat at the top of a swell, on the cello", () => {
  it("gets less extra than on the violin", () => {
    const extra = (instrument: string, note: string): number => {
      const { actions } = planPerformance(parseScore(`instrument: ${instrument}\ntime: 4/4\ntempo: 60\nsection A\n1 | ${note}/4 ${note}/4 ${note}/4 ${note}/4\n2 | ff ${note}/4 ${note}/4 ${note}/4 ${note}/4`), { shape: 0, even: 0 });
      const strong = strokes(actions).filter((a) => a.bow === 1);
      return strong[2].force! / strong[0].force!;
    };
    expect(extra("cello", "D3")).toBeLessThan(0.7 * extra("violin", "D4"));
  });
});

describe("a bow drawn into a string that is still", () => {
  const steady = (value: number): Curve => [{ time: 0, value }];
  const turned = (speed: number, weight: number, drawsIn: boolean): ReturnType<typeof giveAtTurns> =>
    giveAtTurns(steady(speed), steady(weight), steady(speed), [{ time: 1, end: 1.5, crossing: true, period: 0.01, share: 1, give: 1, ...(drawsIn && { drawsIn: "cello" }) }]);

  it("is light as it touches, and as heavy as it is to be once the bow moves", () => {
    const [drawn, pressed] = [true, false].map((drawsIn) => turned(0.3, 1.8, drawsIn).force);
    expect(at(drawn, 1)).toBeLessThan(0.4 * at(pressed, 1));
    expect(at(drawn, 1.12)).toBeCloseTo(1, 1); // 1.8 with the player's own bite, which it does without
    // already moving as it touches, either way
    for (const speed of [0.3, -0.3]) expect(at(turned(speed, 1.8, true).velocity, 1) / speed).toBeCloseTo(0.12, 6);
  });

  it("has the weight that its speed needs, when it needs it, and no longer", () => {
    const { force } = turned(-0.4, 0.5, true);
    expect(at(force, 1.09)).toBeGreaterThan(1.1);
    expect(at(force, 1.4)).toBeLessThan(0.5);
  });

  it("does so from the air too, up bow or down", () => {
    const stroke = { time: 0, end: 0.7, rings: 0, bites: 0, heads: 0.4 };
    expect(at(letGo(steady(0.5), [stroke], "force"), 0.14)).toBeGreaterThan(1.1);
    for (const speed of [0.4, -0.4]) expect(at(letGo(steady(speed), [stroke], "speed"), 0.3)).toBeCloseTo(speed, 6);
  });

  it("does so from the middle of a slur, where playing starts there", () => {
    const { actions, duration } = planPerformance(parseScore("instrument: cello\ntime: 4/4\nshape: 0\nsection A\n1 | p D3/2( E3/2)"));
    const start = actions.find((a) => a.bow === undefined && a.stop !== undefined && a.time > 0.7)!.time;
    const { controls } = prepare(actions, [], duration, "cello").startingAt(start).track;
    const [force, speed] = ["bowForce", "bowVelocity"].map((name) => at(controls.filter((c) => c.name === name), start + 0.15));
    expect(force).toBeGreaterThan(2.7 * Math.abs(speed));
  });

  // a bow that grips the string from the start (grip.ts) would have more weight than this gives it
  const loosely = (actions: Action[]): Action[] => actions.map((a) => ({ ...a, speedsUp: undefined }));

  it("is over once the same stroke comes to a second string", () => {
    const turn = { time: 1, end: 1.5, crossing: true, period: 0.01, share: 1, give: 1 };
    const force = (more: { drawsIn?: "violin"; alone?: number }): Curve => giveAtTurns(steady(0.1), steady(1.8), steady(0.1), [{ ...turn, ...more }]).force;
    const [alone, joined, pressed] = [{ drawsIn: "violin" as const }, { drawsIn: "violin" as const, alone: 1.05 }, {}].map(force);
    expect(at(joined, 1.03)).toBeCloseTo(at(alone, 1.03), 9);
    for (const time of [1.05, 1.1]) expect(at(joined, time)).toBeCloseTo(at(pressed, time), 9);
    // as a plan has it: a new bow on one string, and the next with it
    const { actions, duration } = planPerformance(parseScore("time: 4/4\ntempo: 60\nsection A\n1 | A4/4 G3/8( [G3 D4]/8) A4/2"));
    const second = actions.find((a) => a.bow === undefined && a.hold)!.time;
    const start = strokes(actions)[1].time;
    const early = actions.map((a) => (a.time === second ? { ...a, time: start + 0.05, give: undefined } : a)).sort((a, b) => a.time - b.time);
    const played = perform(loosely(early), duration).track.controls.filter((c) => c.name === "bowForce");
    expect(at(played, start + 0.06)).toBeGreaterThan(2.5 * at(played, start + 0.04));
  });

  it("is for one new string at a time, if there is time for it", () => {
    const starts = (instrument: "cello" | "violin", notes: string): number => {
      const { actions, duration } = planPerformance(parseScore(`instrument: ${instrument}\ntime: 4/4\ntempo: 60\nsection A\n1 | ${notes}`));
      const force = perform(loosely(actions), duration, instrument).track.controls.filter((c) => c.name === "bowForce");
      const { time } = strokes(actions)[1];
      return at(force, time + 0.005) / at(force, time + 0.09);
    };
    expect(starts("cello", "D3/4 G2/4 D3/2")).toBeLessThan(0.6);
    expect(starts("violin", "A4/4 G3/4 A4/2")).toBeLessThan(0.6);
    expect(starts("violin", "A4/4 [G3 D4]/4 A4/2")).toBeGreaterThan(1);
    expect(starts("violin", "A4/32t G3/32t A4/32t G3/32t A4/32t G3/32t r/16 r/8 r/4 A4/2")).toBeGreaterThan(0.9);
  });
});
