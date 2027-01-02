import { describe, expect, it } from "vitest";
import { detectPitch } from "../src/audio/pitch";
import { ViolinSim } from "../src/audio/dsp/ViolinSim";
import { FINGER_RADIUS, STRINGS } from "../src/instrument";

const FS = 48000;

/** Detected / true pitch of a plucked note, `semis` above open string `k`,
 * read off the instrument's output every 50 ms from 60 ms on. */
function readings(k: number, semis: number): number[] {
  const v = new ViolinSim(FS, STRINGS.map((s) => s.spec), k);
  v.bowPosition = 0.85;
  v.fingerOn = true;
  v.fingerPosition = 1 - 2 ** (-semis / 12) - FINGER_RADIUS;
  v.fingerPressure = 1;
  v.process(new Float32Array(4800)); // let the finger land
  v.pluck(0.5, 0.16);
  const out = new Float32Array(FS / 2);
  v.process(out);
  const f0 = STRINGS[k].spec.f0 * 2 ** (semis / 12);
  return Array.from({ length: 8 }, (_, i) => {
    const at = 2880 + i * 2400;
    const analyser = { getFloatTimeDomainData: (b: Float32Array) => b.set(out.subarray(at, at + b.length)) };
    return detectPitch(analyser as unknown as AnalyserNode, FS) / f0;
  });
}

describe("detectPitch", () => {
  // G#3 and A3 have their odd harmonics between the body's resonances, so the
  // output nearly repeats twice per period
  it.each([1, 2])("does not read the G string an octave high, %i semitones up", (semis) => {
    for (const r of readings(0, semis)) expect(Math.abs(r - 1)).toBeLessThan(0.03);
  });

  it("does not read a high, short-period note an octave low", () => {
    const n = 2048;
    for (const f of [1108.7, 1244.5, 1318.5, 1975.5]) {
      const saw = Float32Array.from({ length: n }, (_, i) => {
        let y = 0;
        for (let h = 1; h * f < 9000; h++) y += Math.sin((2 * Math.PI * h * f * i) / FS) / h;
        return 0.1 * y;
      });
      const analyser = { getFloatTimeDomainData: (b: Float32Array) => b.set(saw) };
      expect(Math.abs(detectPitch(analyser as unknown as AnalyserNode, FS) / f - 1)).toBeLessThan(0.01);
    }
  });

  it("reads high harmonics under a light touch, and low ones as before", () => {
    for (const f of [130.4, 392, 1320, 2150, 2250, 3960, 5280, 7040, 7920, 10560]) {
      const note = Float32Array.from({ length: 2048 }, (_, i) => 0.1 * (Math.sin((2 * Math.PI * f * i) / FS) + 0.3 * Math.sin((4 * Math.PI * f * i) / FS + 1)));
      const analyser = { getFloatTimeDomainData: (b: Float32Array) => b.set(note) } as unknown as AnalyserNode;
      expect(Math.abs(detectPitch(analyser, FS, true) / f - 1)).toBeLessThan(0.005);
    }
  });

  it.each([1760, 2640])("does not take a note under a light touch for its strong overtone (%i Hz)", (f) => {
    const note = Float32Array.from({ length: 2048 }, (_, i) => 0.02 * (Math.sin((2 * Math.PI * f * i) / FS) + 5 * Math.sin((6 * Math.PI * f * i) / FS)));
    const analyser = { getFloatTimeDomainData: (b: Float32Array) => b.set(note) } as unknown as AnalyserNode;
    expect(Math.abs(detectPitch(analyser, FS, true) / f - 1)).toBeLessThan(0.005);
  });
});
