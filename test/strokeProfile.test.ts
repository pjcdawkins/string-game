import { describe, expect, it } from "vitest";
import { EDGE_S, strokeSpeed } from "../src/player/strokeProfile";

const N = 4000;
const samples = (duration: number): number[] =>
  Array.from({ length: N + 1 }, (_, i) => strokeSpeed(i / N, duration));
const peakAt = (v: number[]): number => v.indexOf(Math.max(...v)) / N;

const DURATIONS = [0.15, 0.25, 0.4, 0.6, 0.95, 1.3, 1.5, 2.5, 2.6, 6, 28];

describe("strokeSpeed", () => {
  it("averages 1 at every duration, so it never changes how much bow is used", () => {
    for (const d of DURATIONS) {
      const mean = samples(d).reduce((a, b) => a + b, 0) / (N + 1);
      expect(mean, `${d} s`).toBeCloseTo(1, 2);
    }
  });

  it("starts and ends at rest and never reverses", () => {
    for (const d of DURATIONS) {
      const v = samples(d);
      expect(v[0]).toBe(0);
      expect(v[N]).toBe(0);
      expect(Math.min(...v)).toBeGreaterThanOrEqual(0);
    }
  });

  it("gathers speed no faster than the attack ramp allows", () => {
    for (const d of DURATIONS) {
      const v = samples(d);
      const opening = v.slice(0, N / 5);
      const mostPerSecond = Math.max(...opening.slice(1).map((x, i) => (x - v[i]) * (N / d)));
      const edge = Math.min(EDGE_S, 0.15 * d);
      // the cap is applied before normalising, which shifts it a little
      expect(mostPerSecond, `${d} s`).toBeLessThan(1.12 / edge);
    }
  });

  it("follows the measured shapes", () => {
    const short = samples(0.3);
    expect(peakAt(short)).toBeGreaterThan(0.6);
    expect(peakAt(short)).toBeLessThan(0.75);

    const medium = samples(0.6);
    expect(peakAt(medium)).toBeGreaterThan(0.8);
    expect(peakAt(medium)).toBeLessThan(0.93);
    expect(Math.abs(medium[N / 2] - 1)).toBeLessThan(0.1);

    const long = samples(1.5);
    expect(peakAt(long)).toBeGreaterThan(0.92);
    expect(Math.max(...long)).toBeGreaterThan(1.45);
    expect(long[N / 2]).toBeCloseTo(0.97, 1);
    expect(long[0.7 * N]).toBeLessThan(0.9);
  });

  it("varies smoothly with duration", () => {
    for (let d = 0.2; d < 4; d *= 1.01) {
      for (const u of [0.1, 0.3, 0.5, 0.7, 0.9]) {
        expect(Math.abs(strokeSpeed(u, d * 1.01) - strokeSpeed(u, d))).toBeLessThan(0.05);
      }
    }
  });

  it("keeps the surge the same length in seconds on strokes beyond the data", () => {
    const secondsAbove = (d: number): number =>
      (samples(d).filter((v) => v > 1.2).length / N) * d;
    expect(secondsAbove(10)).toBeCloseTo(secondsAbove(2.5), 1);
    expect(strokeSpeed(0.5, 10)).toBeCloseTo(strokeSpeed(0.3, 10), 5);
  });
});
