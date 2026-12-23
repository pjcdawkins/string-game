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
