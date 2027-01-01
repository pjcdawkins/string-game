import { describe, expect, it } from "vitest";
import { evenLine, evenOut } from "../recording/bowing";
import type { BowStroke, BowStyle } from "../recording/bowing";
import { noteLevel } from "../recording/loudness";
import { contactFor, planPerformance } from "../recording/plan";
import type { Event, Plan } from "../recording/plan";
import { parseScore } from "../recording/score";
import { STRINGS_OF } from "../src/instrument";
import sarabanda from "../recording/scores/bwv1004-3-sarabanda.txt?raw";

const planned = (bars: string, more = "stress: plain\n", tempo = 46): Plan => planPerformance(parseScore(`time: 3/4\ntempo: ${tempo}\n${more}section A\n${bars}`), { shape: 0, even: 0, draw: 0 });
/** The bow's speed as each note starts. */
const speeds = ({ notes, actions }: Plan): number[] =>
  notes.map((n) => actions.filter((a) => a.speed !== undefined && a.time <= n.start + 1e-6).pop()!.speed!);

describe("how loud a note comes out", () => {
  const level = (string: number, semitone: number): number => {
    const stop = 1 - 2 ** (-semitone / 12);
    return noteLevel("violin", string, STRINGS_OF.violin[string].spec.f0 / (1 - stop), contactFor([{ stop }]));
  };

  it("knows the notes that bloom: the open A, and C5 on the D string", () => {
    expect(level(1, 10) - level(1, 9)).toBeGreaterThan(4);
    expect(level(2, 0) - level(2, 2)).toBeGreaterThan(4);
  });

  it("goes with the weight of the string, and the nearness of the bow to the bridge", () => {
    expect(noteLevel("violin", 1, 293, 0.94) - noteLevel("violin", 1, 293, 0.88)).toBeCloseTo(6.02, 1);
  });
});

describe("evening out", () => {
  it("hands on what a note gets to the quick ones under its bow, but not to the next bow", () => {
    const deep = { seconds: 0.3, level: 6 };
    const line = [{ seconds: 3, level: 0 }, { ...deep, turns: true }, { seconds: 0.07, level: 0 }, { seconds: 0.07, level: 0, turns: true }];
    const [, first, under, next] = evenLine(line, 1);
    expect(first).toBeLessThan(-5);
    expect(under).toBe(first);
    expect(next).toBeCloseTo(0, 6);
  });

  it("does not change all at once as notes get longer", () => {
    const own = (seconds: number): number => evenLine([{ seconds: 3, level: 0 }, { seconds, level: 6, turns: true }], 1)[1];
    expect(own(0.08)).toBeCloseTo(0, 6);
    expect(Math.abs(own(0.121) - own(0.119))).toBeLessThan(0.5);
  });

  it("gives a note less bow where a slur would make it stick out on a new string", () => {
    const [, b, gSharp] = speeds(planned("1 | B4/4( B4/4 G#4/4)"));
    expect(gSharp).toBeLessThan(0.75 * b);
    expect(gSharp).toBeGreaterThanOrEqual(0.5 * b - 1e-9);
  });

  it("leaves a duller note, one string and a trill's quick notes alone", () => {
    const steady = (bars: string, tempo?: number): void => {
      const all = speeds(planned(bars, undefined, tempo));
      for (const s of all) expect(s).toBeCloseTo(all[0], 6);
    };
    steady("1 | C#4/2( D4/4)");
    steady("1 | A3/4( Bb3/4 A3/4)");
    steady("1 | E4/32( D4/32 C#4/32 D4/32)", 80);
  });

  it("does not add the stress of a beat to a note that is louder anyway, but keeps half of it", () => {
    const beats = "stress: light\nbeats: strong strong weak\n";
    const step = (bars: string): number => {
      const { notes, actions } = planned(bars, beats);
      const at = (bar: number): number => actions.filter((a) => a.speed !== undefined && a.time <= notes.filter((n) => n.bar === bar)[bar === 1 ? 2 : 0].start + 1e-6).pop()!.force!;
      return at(2) / at(1);
    };
    const louder = step("1 | Bb4/4 Bb4/4 Bb4/4\n2 | A4/4 Bb4/4 Bb4/4");
    const duller = step("1 | A4/4 A4/4 A4/4\n2 | Bb4/4 A4/4 A4/4");
    expect(louder).toBeLessThan(0.85 * duller);
    expect(louder).toBeGreaterThan(1.1);
  });

  it("leaves an accent in the score alone, also after a grace note", () => {
    const beats = "stress: light\nbeats: strong strong weak\n";
    const heaviest = (note: string): number => {
      const { notes, actions } = planned(`1 | Bb4/4 Bb4/4 Bb4/4\n2 | ${note} Bb4/4 Bb4/4`, beats);
      const from = notes.find((n) => n.bar === 2)!.start;
      return actions.find((a) => a.bow && Math.abs(a.time - from) < 1e-6)!.force!;
    };
    expect(heaviest("A4/4>")).toBeGreaterThan(1.2 * heaviest("A4/4"));
    expect(heaviest("{G4}A4/4>")).toBeCloseTo(heaviest("{G4}Bb4/4>"), 1);
    expect(heaviest("{Bb4}A4/4>")).toBeGreaterThan(1.2 * heaviest("{Bb4}A4/4"));
  });

  it("leaves the accent on the note itself, where its grace note was on another string", () => {
    for (const note of ["{E4}C#4/4>", "{G5}A4/4>"]) {
      const [grace, main] = speeds(planned(`1 | ${note} E4/4 E4/4`));
      expect(main).toBeCloseTo(grace, 6);
    }
    const [grace, main] = speeds(planned("1 | {B4}F#4/4 E4/4 E4/4"));
    expect(main).toBeLessThan(0.9 * grace);
  });

  it("never takes more than half the bow, though the beat gives some up as well", () => {
    const level = (string: number, db: number, time: number): { time: number; seconds: number; string: number; level: number } => ({ time, seconds: 1, string, level: db });
    const event = (beat: number): Event => ({ beat, beats: 3, pattern: ["strong", "strong", "weak"], beatTicks: 1, tick: beat, item: {} }) as unknown as Event;
    const stroke = (beat: number, start: number, dir: 1 | -1): BowStroke => ({ notes: [{ start, end: start + 1, event: event(beat) }], dir }) as unknown as BowStroke;
    const style = { stress: "light", seconds: (tick: number) => tick } as unknown as BowStyle;
    const shares = evenOut([stroke(3, 0, -1), stroke(1, 1, 1)], [1, 3], [[level(1, 0, 0)], [level(1, 10, 1), level(2, 30, 2)]], [false, true], style);
    expect(shares[1].share).toBeLessThan(0.8);
    expect(shares[2].share).toBeCloseTo(0.5, 6);
  });

  it("does not fade below half the bow over a row of whole bars", () => {
    const row = speeds(planned([1, 2, 3, 4, 5, 6].map((bar) => `${bar} | A4/2.`).join("\n"), "stress: strong\nbeats: strong strong weak\n"));
    const plain = speeds(planned("1 | A4/2.", "stress: strong\nbeats: strong strong weak\n"));
    for (const down of [2, 4]) expect(row[down]).toBeGreaterThanOrEqual(0.5 * plain[0] - 1e-9);
  });

  it("has no accent in the Sarabanda, where the G string takes over at the end of bar 5", () => {
    const plan = planPerformance(parseScore(sarabanda));
    const all = speeds(plan);
    const index = (bar: number, beat: number): number => plan.notes.findIndex((n) => n.bar === bar && Math.abs(n.beat - beat) < 0.01);
    const at = (bar: number, beat: number): number => all[index(bar, beat)];
    const loud = (bar: number, beat: number): number => {
      const n = plan.notes[index(bar, beat)];
      return noteLevel("violin", n.string, n.freq, contactFor([n])) + 20 * Math.log10(at(bar, beat));
    };
    expect(loud(5, 3.5) - loud(5, 3.25)).toBeLessThan(2.5); // it grows a little into the next bar
    // the ten notes of bar 5 under one bow leave it no hair to spare, which few violinists would do
    expect(at(6, 1)).toBeLessThan(2.4 * at(5, 3.25));
  });
});
