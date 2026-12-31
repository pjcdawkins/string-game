import { describe, expect, it } from "vitest";
import { BiquadBP } from "../src/audio/dsp/filters";
import { firstEchoes, roomImpulse } from "../src/audio/reverb";

const dot = (a: Float32Array, b: Float32Array) => a.reduce((s, x, i) => s + x * b[i], 0);

/** Decay time (to -60 dB) around `freq`, from the -5 to -25 dB stretch of the
 * backward-integrated energy (Schroeder). */
function decayTime(ir: Float32Array, freq: number, fs: number): number {
  const stages = [new BiquadBP(), new BiquadBP()];
  for (const s of stages) s.set(freq, 2, 1, fs);
  const left = Float64Array.from(ir, (x) => stages[1].process(stages[0].process(x)) ** 2);
  for (let i = left.length - 2; i >= 0; i--) left[i] += left[i + 1];
  const reaches = (dB: number) => left.findIndex((e) => e <= left[0] * 10 ** (dB / 10)) / fs;
  return 3 * (reaches(-25) - reaches(-5));
}

describe.each([44100, 48000])("room reverb at %i Hz", (fs) => {
  it("rings long at low and mid frequencies, and clearly less in the treble", () => {
    const ir = roomImpulse(fs);
    expect(decayTime(ir, 500, fs)).toBeGreaterThan(1.35);
    expect(decayTime(ir, 500, fs)).toBeLessThan(1.85);
    expect(decayTime(ir, 1000, fs)).toBeGreaterThan(1.2);
    expect(decayTime(ir, 4000, fs)).toBeLessThan(1.25);
    expect(decayTime(ir, 8000, fs)).toBeLessThan(0.75);
  });

  it("is finite and starts and ends without a click", () => {
    const ir = roomImpulse(fs);
    const peak = (x: Float32Array) => x.reduce((m, y) => Math.max(m, Math.abs(y)), 0);
    expect(ir.every(Number.isFinite)).toBe(true);
    expect(ir[0]).toBe(0);
    expect(peak(ir.subarray(0, Math.round(0.001 * fs)))).toBeLessThan(0.11 * peak(ir));
    expect(peak(ir.subarray(-Math.round(0.01 * fs)))).toBeLessThan(0.01 * peak(ir));
  });

  it("starts with a few echoes, not alike in both ears, that are softer than the sound itself and over before the reverb is", () => {
    const [left, right] = firstEchoes(fs);
    const energy = dot(left, left);
    expect(10 * Math.log10(energy)).toBeGreaterThan(-20);
    expect(10 * Math.log10(energy)).toBeLessThan(-3);
    expect(left.subarray(0, Math.round(0.006 * fs)).every((x) => x === 0)).toBe(true);
    expect(Math.abs(dot(left, right)) / energy).toBeLessThan(0.7);
    expect(firstEchoes(fs)[0]).toEqual(left);
  });

  it("gives each channel its own noise", () => {
    const [l, r] = [roomImpulse(fs), roomImpulse(fs)];
    expect(Math.abs(dot(l, r)) / Math.sqrt(dot(l, l) * dot(r, r))).toBeLessThan(0.1);
  });
});
