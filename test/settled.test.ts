import { describe, expect, it } from "vitest";
import { BRIEF_S, SETTLE_S, Settled } from "../src/ui/settled";

const DT = 1 / 30; // the app draws at 30 frames a second
const hz = (semitones: number): number => 440 * 2 ** (semitones / 12);
/** What is shown in each frame of a pitch (semitones from A440, null for silence). */
function shown(seconds: number, pitch: (t: number) => number | null, meter = new Settled()): number[] {
  return Array.from({ length: Math.round(seconds / DT) }, (_, i) => {
    const at = pitch(i * DT);
    return meter.update(at === null ? 0 : hz(at), null, DT)?.freq ?? 0;
  });
}

describe("the tuner's pitch", () => {
  it("shows a held note once it has settled, and steadily", () => {
    const frames = shown(1, () => 3);
    const first = frames.findIndex((f) => f > 0);
    expect(first * DT).toBeGreaterThanOrEqual(SETTLE_S - 1e-6);
    expect(first * DT).toBeLessThan(SETTLE_S + 2 * DT);
    for (const f of frames.slice(first)) expect(f).toBeCloseTo(hz(3), 6);
  });

  it("shows nothing in a quick run, in steps down to a semitone", () => {
    for (const step of [1, 2, 7]) {
      expect(Math.max(...shown(3, (t) => step * (Math.floor(t / 0.115) % 8)))).toBe(0);
    }
  });

  it("does not flash up one brief note after another", () => {
    const meter = new Settled();
    const steps = shown(3, (t) => Math.floor(t / 0.25) % 2 ? 4 : 0, meter);
    expect(steps.slice(Math.round(0.3 / DT)).every((f) => f === 0)).toBe(true); // only the first
    const long = shown(1, () => 9, meter);
    expect(long.findIndex((f) => f > 0) * DT).toBeCloseTo(BRIEF_S, 1);
    const after = shown(1, () => 2, meter); // it has calmed down
    expect(after.findIndex((f) => Math.abs(f - hz(2)) < 1) * DT).toBeLessThan(BRIEF_S - DT);
  });

  it("drops a note soon after the pitch moves on, and finds the next", () => {
    const frames = shown(1, (t) => (t < 0.5 ? 0 : 5));
    const at = (t: number): number => frames[Math.round(t / DT)];
    expect(at(0.45)).toBeCloseTo(440, 6);
    expect(at(0.6)).toBe(0);
    expect(at(0.75)).toBeCloseTo(hz(5), 6);
  });

  it("holds a note through a vibrato and through a frame's slip or gap", () => {
    for (const slip of [-12, null]) {
      const frames = shown(2, (t) => (Math.round(t / DT) === 30 ? slip : 0.35 * Math.sin(2 * Math.PI * 5.5 * t))).slice(8);
      for (const f of frames) expect(Math.abs(12 * Math.log2(f / 440))).toBeLessThan(0.25);
    }
  });

  it("follows a slow slide, and goes out when the sound stops", () => {
    const meter = new Settled();
    const slide = shown(2, (t) => 2 * t, meter);
    expect(12 * Math.log2(slide[slide.length - 1] / 440)).toBeGreaterThan(3.5);
    expect(shown(0.2, () => null, meter).pop()).toBe(0);
  });

  it("names two held notes once both have stayed", () => {
    const meter = new Settled();
    const seen = Array.from({ length: 12 }, (_, i) => meter.update(0, i < 3 ? "D4 + A4" : "E4 + C5", DT)?.names ?? null);
    expect(seen.slice(0, 6)).toEqual(Array(6).fill(null));
    expect(seen[11]).toBe("E4 + C5");
  });
});
