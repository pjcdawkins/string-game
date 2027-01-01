import { describe, expect, it } from "vitest";
import type { PlannedNote } from "../recording/plan";
import { rollsOver } from "../recording/ringing";
import { FINGER_RADIUS } from "../src/instrument";
import { perform } from "../src/pieces/perform";
import type { Track } from "../src/audio/track";

const value = ({ controls }: Track, name: string, time: number): number => controls.filter((c) => c.name === name && c.time <= time + 1e-9).pop()!.value;

describe("the bow rolling over to the next string under a slur", () => {
  const stop = 0.109;
  const played = (rollsOff?: { string: number; stop: number; seconds: number }): Track =>
    perform([{ time: 0, string: 1, stop, bow: 1, speed: 0.2, force: 0.4, bowX: -1 }, { time: 1, string: 2, stop: 0, give: 1, ...(rollsOff && { rollsOff }) }, { time: 2, bow: 0 }], 2.5).track;
  const [now, before] = [played({ string: 1, stop, seconds: 0.05 }), played()];

  it("stays on both for a moment, with the old string stopped as it was", () => {
    expect(before.strings.map(({ index, second }) => [index, second])).toEqual([[1, undefined], [2, undefined]]);
    expect(now.strings.map(({ index, second }) => [index, second])).toEqual([[1, undefined], [2, 1], [2, undefined]]);
    expect(now.strings[2].time).toBeCloseTo(1.05, 9);
    expect(value(now, "secondFingerOn", 1.01)).toBe(1);
    expect(value(now, "secondFingerPosition", 1.01)).toBeCloseTo(stop - FINGER_RADIUS, 9);
  });

  it("gives the new string what it would have alone, and the old one less and less", () => {
    let last = Infinity;
    for (const time of [1.002, 1.015, 1.03, 1.048]) {
      const [force, share] = [value(now, "bowForce", time), value(now, "bowShare", time)];
      expect((force * (1 - share)) / value(before, "bowForce", time)).toBeCloseTo(1, 1);
      expect(force * share).toBeLessThan(Math.min(last, force * (1 - share) + 1e-9));
      last = force * share;
    }
    for (const time of [0.9, 1.06, 1.3]) expect(value(now, "bowForce", time)).toBeCloseTo(value(before, "bowForce", time), 9);
  });
});

describe("where the bow can be on both", () => {
  const note = (string: number, semis: number, finger: number, more: Partial<PlannedNote> = {}): PlannedNote => ({
    bar: 1, beat: 1, name: "", string, stop: semis ? 1 - 2 ** (-semis / 12) : 0, freq: 440 * (2 / 3) ** (2 - string) * 2 ** (semis / 12), start: 0, end: 1, slurred: true, rolled: false, hand: 2, finger, ...more,
  });
  const seconds = (a: PlannedNote, b: PlannedNote): number | undefined => rollsOver([a, { ...b, start: a.end, end: a.end + (b.end - b.start) }])[0]?.seconds;

  it("is for some 50 ms, or less in quick notes", () => {
    expect(seconds(note(1, 2, 1), note(2, 3, 2))).toBeCloseTo(0.05, 9);
    expect(seconds(note(1, 2, 1, { end: 0.12 }), note(2, 3, 2, { end: 0.12 }))).toBeCloseTo(0.036, 9);
    expect(seconds(note(1, 2, 1), note(2, 3, 2, { end: 0.1 }))).toBeUndefined(); // no time to recover
    expect(seconds(note(1, 2, 1), note(2, 0, 0))).toBeCloseTo(0.05, 9); // an open string needs no finger
  });

  it("is not where one finger has to do both, over a string between, or with a new bow", () => {
    expect(seconds(note(1, 3, 2), note(2, 2, 2))).toBeUndefined();
    expect(seconds(note(0, 2, 1), note(2, 3, 2))).toBeUndefined();
    expect(seconds(note(1, 2, 1), note(2, 3, 2, { slurred: false }))).toBeUndefined();
  });

  it("is not where the old string would pull the new one up an octave", () => {
    expect(seconds(note(2, 7, 4), note(1, 2, 1))).toBeUndefined();
    expect(seconds(note(2, 5, 3), note(1, 2, 1))).toBeCloseTo(0.05, 9);
  });
});
