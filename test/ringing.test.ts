import { describe, expect, it } from "vitest";
import { ViolinSim } from "../src/audio/dsp/ViolinSim";
import { STRINGS_OF } from "../src/instrument";
import { Player } from "../src/player/player";
import { PLAYER_DEFAULTS } from "../src/state";
import { perform } from "../src/pieces/perform";
import { simViolin } from "./simViolin";
import { keepDown, landEarly } from "../recording/ringing";
import type { PlannedNote } from "../recording/plan";

const OPEN = [55, 62, 69, 76];
/** One after another, a quarter of a second each: string, pitch (midi) and finger, in first position. */
const line = (...notes: [string: number, midi: number, finger: number, hand?: number][]): PlannedNote[] =>
  notes.map(([string, midi, finger, hand = 2], i) => ({
    bar: 1, beat: i + 1, name: String(midi), freq: 440 * 2 ** ((midi - 69) / 12), string, finger, hand,
    stop: 1 - 2 ** ((OPEN[string] - midi) / 12), start: i / 4, end: (i + 1) / 4, slurred: false, rolled: false,
  }));

describe("fingers left down", () => {
  it("lets a broken chord ring until the hand needs the finger", () => {
    // D7, in first position: D4 (4 on the G), F#4 (2 on the D), C5 (2 on the A): F#4's finger has to go to C5
    const kept = keepDown(line([0, 62, 4], [1, 66, 2], [2, 72, 2]), "chord", undefined, () => "D7");
    expect(kept.map((k) => [k.note.name, k.from])).toEqual([["62", 0.25]]);
    expect(kept[0].until).toBeGreaterThan(0.75);
  });

  it("lets go once the string has died away, sooner on a high one, unless the note comes again", () => {
    // then other strings, open
    const long = (n: [number, number, number], ...more: [number, number, number][]): PlannedNote[] =>
      line(n, ...more).map((x) => ({ ...x, start: x.start * 2, end: x.end * 2 })); // half a second each
    expect(keepDown(long([0, 57, 1], [1, 62, 0], [2, 69, 0], [1, 62, 0], [2, 69, 0]), "all")[0].until).toBeCloseTo(1.26, 2);
    expect(keepDown(long([3, 79, 2], [2, 69, 0], [1, 62, 0], [2, 69, 0]), "all")[0].until).toBeCloseTo(0.78, 2);
    expect(keepDown(long([3, 79, 2], [2, 69, 0], [1, 62, 0], [3, 79, 2]), "all")[0].until).toBe(1.5);
  });

  it("lets one voice of a double stop ring on under the other", () => {
    const [low, high] = line([0, 62, 4], [1, 66, 2]);
    const kept = keepDown([{ ...low, end: 0.25 }, { ...high, start: 0, end: 0.75 }], "chord");
    expect(kept.map((k) => [k.note.name, k.from])).toEqual([["62", 0.25]]);
  });

  it("lifts when the harmony changes under a held note", () => {
    const [g, c] = line([1, 67, 3], [2, 72, 2]);
    const chordAt = (t: number): string => (t < 0.5 ? "C" : "F");
    expect(keepDown([g, { ...c, end: 2 }], "chord", undefined, chordAt, [0, 0.5]).map((k) => k.until)).toEqual([0.5]);
  });

  it("lays one finger across a fifth", () => {
    expect(keepDown(line([1, 67, 3], [2, 74, 3]), "chord")).toHaveLength(1);
  });

  it("lifts for a shift, and for the same string", () => {
    expect(keepDown(line([1, 64, 1], [2, 73, 1, 4]), "all")).toEqual([]);
    const [k] = keepDown(line([1, 65, 2], [2, 69, 0], [1, 62, 0]), "all");
    expect(k.until).toBe(0.5);
  });

  it("lifts a neighbour that would smear, unless the harmony has it", () => {
    const scale = line([1, 67, 3], [2, 69, 0]);
    expect(keepDown(scale, "chord")).toEqual([]);
    expect(keepDown(scale, "all")).toHaveLength(1);
    expect(keepDown(scale, "chord", undefined, () => "A7")).toHaveLength(1);
    expect(keepDown(scale, "chord", undefined, () => "D")).toEqual([]);
  });
});

describe("fingers down early", () => {
  const early = (notes: PlannedNote[], kept = keepDown(notes, "off")): [string, number, number?][] => landEarly(notes, kept).map((e) => [e.note.name, e.from, ...e.leaves] as [string, number, number?]);

  it("lands on the next string before the bow, and behind the finger that stops this one", () => {
    expect(early(line([1, 65, 2], [2, 71, 1]))).toEqual([["71", 0.15]]);
    expect(early(line([1, 67, 3], [1, 64, 1]))).toEqual([["64", 0.15]]);
  });

  it("does not where it would stop the note before, has that note to stop, or comes with a shift", () => {
    expect(early(line([1, 64, 1], [1, 67, 3]))).toEqual([]);
    expect(early(line([1, 62, 0], [1, 64, 1]))).toEqual([]);
    expect(early(line([1, 65, 2], [2, 73, 2]))).toEqual([]);
    expect(early(line([1, 65, 2], [2, 76, 1, 7]))).toEqual([]);
  });

  it("remembers a finger that holds a note under many short ones", () => {
    const short = line(...Array.from({ length: 40 }, (_, i): [number, number, number] => (i % 2 ? [2, 71, 1] : [2, 69, 0])), [3, 81, 4]);
    const held = { ...line([1, 65, 4])[0], end: 11 };
    expect(landEarly([held, ...short], []).filter((e) => e.note.finger === 4)).toEqual([]);
  });

  it("takes a finger that was left down away in time", () => {
    // D4 (4 on the G) rings on under the open E, until 4 has to go to D5 on the A
    const notes = line([0, 62, 4], [3, 76, 0], [2, 74, 4]);
    expect(early(notes, keepDown(notes, "all"))).toEqual([["74", 0.4, 0]]);
  });
});

it("plays no further than it is asked to", () => {
  const { frames } = perform([{ time: 0, string: 1, stop: 0.2, bow: 1, bowX: 0, speed: 0.2, force: 0.4 }, { time: 0.5, bow: 0 }, { time: 0.7, keep: [] }], 0.5);
  expect(frames[frames.length - 1].time).toBe(0.5);
  expect(frames.every((f, i) => !i || f.time >= frames[i - 1].time)).toBe(true);
});

it("a string rings on under a finger that is kept down, and dies when it is let go", () => {
  const level = (kept: number, thenGo = false): number => {
    const sim = new ViolinSim(48000, STRINGS_OF.violin.map((s) => s.spec), 1);
    Object.assign(sim, { bowOn: true, bowVelocity: 0.3, bowForce: 0.6, fingerOn: true, fingerPosition: 0.18, fingerPressure: 1 });
    const block = new Float32Array(128);
    const run = (s: number): void => { for (let i = 0; i < (s * 48000) / 128; i++) sim.process(block); };
    run(0.5);
    const before = sim.strings[1].amplitude();
    sim.keptFingers = kept;
    sim.selectString(2);
    sim.fingerOn = false;
    run(0.1);
    if (thenGo) sim.keptFingers = 0;
    run(0.2);
    return 20 * Math.log10(sim.strings[1].amplitude() / before);
  };
  expect(level(2)).toBeGreaterThan(-25);
  expect(level(0)).toBeLessThan(level(2) - 20);
  expect(level(2, true)).toBeLessThan(level(2) - 10);
});

it("shows the finger that stays down, until the bow is back or it lifts", () => {
  const player = new Player({ ...PLAYER_DEFAULTS, tool: "bow", leftMode: "press", stringIdx: 1 }, simViolin(new ViolinSim(48000, STRINGS_OF.violin.map((s) => s.spec), 1)));
  player.stopFinger(0.2);
  player.update(1 / 30);
  player.keepFingers([1]);
  expect(player.keptFingers).toEqual([]);
  player.selectString(2);
  player.stopFinger(0.1);
  player.update(1 / 30);
  expect(player.keptFingers).toEqual([{ string: 1, fingerPos: 0.2 }]);
  player.selectString(1);
  expect(player.keptFingers).toEqual([]);
  player.selectString(2);
  player.keepFingers([]);
  expect(player.keptFingers).toEqual([]);
});
