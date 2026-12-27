import { describe, expect, it } from "vitest";
import { planPerformance } from "../recording/plan";
import { parseScore } from "../recording/score";
import { tenseness, tensionOf } from "../recording/tension";
import { homeOf } from "../recording/weight";
import type { Chord } from "../recording/weight";

const BEAT = 1008;
/** The tension of these notes, one a beat. */
function along(notes: string, chords: Chord[] = [], phrases = [{ from: 0 }], harmonic = 1): number[] {
  const { items } = parseScore(`time: 4/4\nsection A\n1 | ${notes.trim().split(/\s+/).map((n) => `${n}/4`).join(" ")}`).sections[0].bars[0];
  const tension = tensionOf(items.map((item, i) => ({ tick: i * BEAT, item })), chords, phrases, items.length * BEAT, BEAT, harmonic);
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

  it("makes no waves shorter than it is told, but keeps the longer ones", () => {
    const wave = (half: number, span: number): number => {
      const pitches = Array.from({ length: 48 }, (_, i) => ({ tick: i * BEAT, item: parseScore(`time: 4/4\nsection A\n1 | ${Math.floor(i / half) % 2 ? "D5" : "D4"}/1`).sections[0].bars[0].items[0] }));
      const tension = tensionOf(pitches.map((p) => ({ ...p, item: { ...p.item, length: BEAT } })), [], [{ from: 0 }], 48 * BEAT, BEAT, 0, span);
      const one = tensionOf(pitches.map((p) => ({ ...p, item: { ...p.item, length: BEAT, pitches: pitches[0].item.pitches } })), [], [{ from: 0 }], 48 * BEAT, BEAT);
      const middle = Array.from({ length: 24 }, (_, i) => tension((12 + i) * BEAT) - one((12 + i) * BEAT));
      return Math.max(...middle) - Math.min(...middle);
    };
    expect(wave(2, 8)).toBeLessThan(0.25 * wave(2, 0));
    expect(wave(8, 8)).toBeGreaterThan(0.5 * wave(8, 0));
  });

  it("finds a chord more tense the further it is from home", () => {
    const home = homeOf("D", "minor");
    const [tonic, dominant, away, diminished] = ["Dm", "A7", "E7", "G#o7"].map((name) => tenseness({ name, home }));
    expect(tonic).toBe(0);
    expect(dominant).toBeGreaterThan(tonic);
    expect(away).toBeGreaterThan(dominant);
    expect(diminished).toBeGreaterThan(away);
    expect(tenseness({ name: "E7" })).toBe(dominant); // in no key, only its kind counts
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
});
