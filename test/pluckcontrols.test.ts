import { describe, expect, it } from "vitest";
import { ViolinSim } from "../src/audio/dsp/ViolinSim";
import { STRINGS } from "../src/instrument";

const FS = 48000;
const A = 2;
const D = 1;

/** Render a pluck made right after `change`, with or without a block of
 * silence between the two for the controls to reach the string. */
function pluckAfter(change: (v: ViolinSim) => void, settle: boolean): Float32Array {
  const v = new ViolinSim(FS, STRINGS.map((s) => s.spec), A);
  const block = new Float32Array(128);
  v.bowPosition = 0.9;
  v.process(block);
  change(v);
  if (settle) v.process(block);
  v.pluck(0.5, 0.02);
  const out = new Float32Array(9600);
  v.process(out);
  return out;
}

function largestDifference(a: Float32Array, b: Float32Array): number {
  let d = 0;
  for (let i = 0; i < a.length; i++) d = Math.max(d, Math.abs(a[i] - b[i]));
  return d;
}

const peak = (b: Float32Array) => b.reduce((m, x) => Math.max(m, Math.abs(x)), 0);

/** RMS of a string's 0.1 s after a left-hand pluck `at` that lifts a finger from `stop`, or
 * from a string already open. */
function leftHand(at: number, stop: number): number {
  const v = new ViolinSim(FS, STRINGS.map((s) => s.spec), 3);
  Object.assign(v, { bowPosition: 0.88, fingerOn: stop > 0, fingerPosition: stop, fingerPressure: 1 });
  v.process(new Float32Array(4800));
  v.fingerOn = false;
  v.pluck(1, 0.08, 0.7, at);
  const out = new Float32Array(4800);
  v.process(out);
  return Math.sqrt(out.reduce((sum, x) => sum + x * x, 0) / out.length);
}

describe("a left-hand pluck", () => {
  it("is about as loud beside the hand as at the same distance from the bridge", () => {
    for (const d of [0.12, 0.2, 0.3]) expect(Math.abs(20 * Math.log10(leftHand(d, 0) / leftHand(1 - d, 0)))).toBeLessThan(1.5);
  });

  it("is not soaked up by the finger that lets go", () => {
    expect(20 * Math.log10(leftHand(0.25, 0.25) / leftHand(0.25, 0))).toBeGreaterThan(-1);
  });
});

describe("a pluck uses the controls of its own moment", () => {
  const cases: [string, number, (v: ViolinSim) => void][] = [
    ["a new pluck position", 0.02, (v) => (v.bowPosition = 0.6)],
    [
      "a stop on a string only just selected",
      0.1, // the finger still takes its few milliseconds to land
      (v) => {
        v.selectString(D);
        v.fingerOn = true;
        v.fingerPosition = 0.3;
        v.fingerPressure = 1;
      },
    ],
  ];
  it.each(cases)("%s", (_name, tolerance, change) => {
    const settled = pluckAfter(change, true);
    expect(peak(settled)).toBeGreaterThan(0.01);
    expect(largestDifference(pluckAfter(change, false), settled)).toBeLessThan(peak(settled) * tolerance);
  });
});
