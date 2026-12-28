import { describe, expect, it } from "vitest";
import { planPerformance } from "../recording/plan";
import { parseScore } from "../recording/score";
import { tenseness, tensionOf } from "../recording/tension";
import { chordTones, homeOf } from "../recording/chords";
import type { Chord } from "../recording/chords";

const BEAT = 1008;
/** The tension of these notes, one a beat, at `lasts` seconds a beat. */
function along(notes: string, chords: Chord[] = [], phrases = [{ from: 0 }], harmonic = 1, lasts = 0.6): number[] {
  const { items } = parseScore(`time: 4/4\nsection A\n1 | ${notes.trim().split(/\s+/).map((n) => `${n}/4`).join(" ")}`).sections[0].bars[0];
  const tension = tensionOf(items.map((item, i) => ({ tick: i * BEAT, item })), chords, phrases, items.length * BEAT, (tick) => (tick / BEAT) * lasts, harmonic);
  return items.map((_, i) => tension((i + 0.5) * BEAT));
}
const same = (n: number, name = "A4"): string => Array(n).fill(name).join(" ");
const top = (list: number[]): number => list.indexOf(Math.max(...list));

describe("tension", () => {
  it("builds through each phrase and relaxes, more in a long one, with no source but where phrases start", () => {
    const t = along(same(24), [], [{ from: 0 }, { from: 16 * BEAT }]);
    expect(top(t)).toBeGreaterThan(7);
    expect(top(t)).toBeLessThan(12);
    expect(t[15]).toBeLessThan(t[9]);
    expect(Math.max(...t.slice(16))).toBeLessThan(Math.max(...t.slice(0, 16)));
  });

  it("rises with the line, in no key at all", () => {
    const flat = along(same(24));
    const line = along(`${same(4)} ${same(4, "D#5")} ${same(8)} ${same(4, "C#4")} ${same(4)}`);
    expect(line[6]).toBeGreaterThan(flat[6] + 0.1);
    expect(line[18]).toBeLessThan(flat[18] - 0.1);
  });

  it("goes by the clock: the same line comes and goes less, not more often, where the beats are quick", () => {
    const wave = (lasts: number): number => {
      const zigzag = Array.from({ length: 48 }, (_, i) => (Math.floor(i / 2) % 2 ? "D5" : "D4")).join(" ");
      const t = along(zigzag, [], [{ from: 0 }], 1, lasts);
      return Math.max(...t.slice(20, 24)) - Math.min(...t.slice(20, 24));
    };
    expect(wave(0.4)).toBeLessThan(0.25 * wave(2));
  });

  it("knows high from low by how far the piece itself ranges", () => {
    const [narrow, wide] = [["D4", "E4"], ["D4", "D6"]].map(([low, high]) => {
      const t = along(`${same(8, low)} ${same(8, high)} ${same(8, low)}`, [], Array.from({ length: 24 }, (_, i) => ({ from: i * BEAT })));
      return t[9] - t[2];
    });
    expect(narrow).toBeCloseTo(wide, 6);
  });

  it("is most tense where the music is, if that is not far from where a phrase usually is", () => {
    const usual = top(along(same(24)));
    const early = `${same(8)} ${same(4, "D#5")} ${same(12)}`;
    expect(top(along(early))).toBeLessThan(usual);
    expect(top(along(early))).toBeGreaterThanOrEqual(8);
  });

  it("finds a chord more tense the more it grates, and the further it is from home", () => {
    const home = homeOf("D", "minor");
    const tense = (name: string): number => tenseness(chordTones(name), home);
    const [tonic, softer, dominant, away, diminished] = ["Dm", "Gm7", "A7", "E7", "G#o7"].map(tense);
    expect(tonic).toBe(0);
    expect(softer).toBeGreaterThan(tonic);
    expect(dominant).toBeGreaterThan(softer);
    expect(away).toBeGreaterThan(dominant);
    expect(diminished).toBeGreaterThan(away);
    expect(tenseness(chordTones("E7"))).toBeCloseTo(dominant, 9); // in no key, only its notes count
    expect(tenseness(new Set([0, 1, 2, 6]))).toBeGreaterThan(dominant); // and they need have no name
    expect(homeOf()).toBeUndefined();
  });

  it("feels the harmony, if there is any and it is asked for", () => {
    const chord = (at: number, ticks: number, name: string): Chord => ({ tick: at * BEAT, ticks: ticks * BEAT, name });
    const t = along(same(24), [chord(0, 6, "Dm"), chord(6, 4, "C#o7"), chord(10, 14, "Dm")]);
    const flat = along(same(24));
    expect(t[7] - t[2]).toBeGreaterThan(flat[7] - flat[2] + 0.1);
    expect(t[12] - t[2]).toBeCloseTo(flat[12] - flat[2], 1); // it lets go again
    expect(along(same(24), [chord(6, 4, "C#o7")], [{ from: 0 }], 0)).toEqual(flat);
  });

  it("swells with it, and only as asked", () => {
    const bars = Array.from({ length: 6 }, (_, i) => `${i + 1} | D5/8 E5/8 F5/8 G5/8 A5/8 G5/8 F5/8 E5/8`).join("\n");
    const score = parseScore(`time: 4/4\ntempo: 60\nstress: plain\nsection A\n${bars}`);
    const [even, swelled] = [0, 1].map((swell) => planPerformance(score, { swell }));
    expect(planPerformance(score).actions).toEqual(even.actions);
    expect(swelled.notes).toEqual(even.notes);
    const force = ({ actions }: typeof even): number[] => actions.filter((a) => a.bow).map((a) => a.force ?? 0);
    const ratio = force(swelled).map((f, i) => f / force(even)[i]);
    expect(Math.max(...ratio.slice(20, 36))).toBeGreaterThan(ratio[0] * 1.2);
    expect(Math.max(...ratio.slice(1).map((x, i) => Math.abs(Math.log2(x / ratio[i]))))).toBeLessThan(0.2);
  });

  it("does not hear a line in one note repeated, whatever the lengths", () => {
    const events = Array.from({ length: 24 }, (_, i) => (i % 3 ? "8" : "4")).map((length) => parseScore(`time: 4/4\nsection A\n1 | G#4/${length}`).sections[0].bars[0].items[0]);
    const swell = (sounds: boolean, seconds: number): number[] => {
      let tick = 0;
      const line = events.map((item) => {
        const event = { tick, item: sounds ? item : { ...item, pitches: [] } };
        tick += item.length;
        return event;
      });
      const tension = tensionOf(line, [], [{ from: 0 }], tick, (t) => (t / BEAT) * seconds, 0);
      return line.map((e) => tension(e.tick));
    };
    for (const seconds of [0.3, 0.37, 0.6, 0.61]) expect(swell(true, seconds)).toEqual(swell(false, seconds));
  });

  it("goes on with the chord from before, where an excerpt starts under it", () => {
    const bar = "D5/4 E5/4 F5/4 E5/4";
    const score = (second: string): ReturnType<typeof parseScore> => parseScore(`key: D minor\ntime: 4/4\ntempo: 60\nswell: 1\nharmony: 2\nsection A\n1 | ${bar}\n= | Dm . E7 .\n2 | ${bar}\n= | ${second}\n3 | ${bar}\n= | Dm . . .`);
    const speeds = (second: string): (number | undefined)[] => planPerformance(score(second), { bars: [2, 3] }).actions.map((a) => a.speed);
    expect(speeds(". . . .")).toEqual(speeds("E7 . . ."));
    expect(speeds(". . . .")).not.toEqual(speeds("Dm . . ."));
  });
});
