import { describe, expect, it } from "vitest";
import { BiquadBP } from "../src/audio/dsp/filters";
import { BodyOutput } from "../src/audio/dsp/StringSim";
import { ViolinSim } from "../src/audio/dsp/ViolinSim";
import { STRINGS } from "../src/instrument";

const FS = 48000;
const MIN_NORMAL_64 = 2.2250738585072014e-308;
const MIN_NORMAL_32 = 1.1754943508222875e-38;

/** So few in one delay line are samples of a fading wave that happen to lie next to zero. */
const STRAY = 8;

/** Paths of every number reachable from `obj` that is denormal, private state
 * included — so a state added later is covered without touching this test. */
function denormals(obj: object, path = ""): string[] {
  const found: string[] = [];
  const check = (v: number, limit: number, p: string): void => {
    if (v !== 0 && Math.abs(v) < limit) found.push(p);
  };
  for (const [key, v] of Object.entries(obj) as [string, unknown][]) {
    const p = `${path}.${key}`;
    if (typeof v === "number") check(v, MIN_NORMAL_64, p);
    else if (v instanceof Float32Array) {
      if (v.filter((x) => x !== 0 && Math.abs(x) < MIN_NORMAL_32).length > STRAY) found.push(p);
    }
    else if (v instanceof Float64Array) v.forEach((x) => check(x, MIN_NORMAL_64, p));
    else if (typeof v === "object" && v !== null) found.push(...denormals(v, p));
  }
  return [...new Set(found)];
}

// Denormal state is several times slower to compute, so an instrument left
// alone must come to rest at exactly zero (see MODEL_NOTES "Silence is exactly
// zero"). Checked on the state itself: timing would be flaky.
describe("decay to silence", () => {
  it("empties the output chain", () => {
    const out = new BodyOutput(FS);
    out.process(1);
    let y = 1;
    // the slowest body mode (463 Hz, Q 87) takes ~4 s to fall 600 dB
    for (let i = 0; i < 6 * FS; i++) y = out.process(0);
    expect(y).toBe(0);
    expect(denormals(out)).toEqual([]);
  });

  it("empties the output chain under a steady force too", () => {
    const out = new BodyOutput(FS);
    let y = 1;
    for (let i = 0; i < 6 * FS; i++) y = out.process(0.1);
    expect(y).toBe(0);
    expect(denormals(out)).toEqual([]);
  });

  it("leaves a bandpass alone while its input is still sounding", () => {
    // at Nyquist the input cancels itself, so the output dies under a loud input
    const bp = new BiquadBP();
    bp.set(1000, 7, 1, FS);
    for (let i = 0; i < FS; i++) bp.process(i % 2 ? -1 : 1);
    bp.flush();
    for (let i = 0; i < 100; i++) expect(bp.process(i % 2 ? -1 : 1)).toBe(0);
  });

  it.each([0, 0.5])("never leaves a denormal in the instrument, and ends at exactly zero (bodyCoupling %f)", (coupling) => {
    // lossier strings than the real ones, only to get to silence sooner
    const specs = STRINGS.map((s) => ({ ...s.spec, loss: 5 }));
    const v = new ViolinSim(FS, specs, 0);
    v.bodyCoupling = coupling;
    const block = new Float32Array(128);
    const run = (seconds: number): void => {
      for (let i = 0; i < (seconds * FS) / 128; i++) v.process(block);
    };
    // engage every state: bow with torsion and heat, half and firm finger, hair ribbon,
    // string crossing, pluck
    v.bowHair = 1;
    v.bowOn = v.fingerOn = true;
    v.bowVelocity = 0.2;
    v.fingerPressure = 0.45; // half-pressed: the finger grips and slips
    run(0.3);
    v.fingerPressure = 1;
    run(0.5);
    v.selectString(3); // a light touch on a short string, let go
    v.fingerPressure = 0.13;
    run(0.3);
    v.fingerOn = false;
    run(0.1);
    v.fingerOn = true;
    v.fingerPressure = 1;
    run(0.1);
    v.selectString(1); // the finger left behind relaxes, then lifts
    v.bowOn = v.fingerOn = false;
    v.pluck(1, 0.02);
    for (let s = 0; s < 20; s++) {
      run(1);
      expect(denormals(v), `${s + 1} s after the pluck`).toEqual([]);
    }
    expect(block.every((x) => x === 0)).toBe(true);
    expect(v.stringAmplitudes()).toEqual([0, 0, 0, 0]);
  });
});
