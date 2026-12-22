import { describe, expect, it } from "vitest";
import { catchPeak, MAKEUP_GAIN, PEAK_CEILING, peakCatcher } from "../src/audio/peakCatcher";

describe("peakCatcher", () => {
  it("leaves settled levels alone and never lets a peak reach full scale", () => {
    for (const x of [0, 0.1, -0.5, 0.85, -0.85]) expect(catchPeak(x)).toBe(x);
    for (const x of [1, 1.5, 3, 100]) {
      expect(catchPeak(x)).toBeLessThanOrEqual(PEAK_CEILING);
      expect(catchPeak(-x)).toBe(-catchPeak(x));
    }
    let last = -Infinity;
    for (let x = -2; x <= 2; x += 0.01) {
      expect(catchPeak(x)).toBeGreaterThanOrEqual(last);
      last = catchPeak(x);
    }
  });

  it("gives a wave shaper the same thing, silence included", () => {
    const { inputGain, curve } = peakCatcher();
    // what a WaveShaperNode does: linear interpolation over -1..1, ends held
    const shape = (x: number) => {
      const at = Math.min(1, Math.max(0, (x * inputGain + 1) / 2)) * (curve.length - 1);
      const i = Math.min(curve.length - 2, Math.floor(at));
      return curve[i] + (at - i) * (curve[i + 1] - curve[i]);
    };
    expect(shape(0)).toBe(0);
    for (const x of [0.001, 0.3, -0.7, 0.9, 1.3, 50]) expect(shape(x)).toBeCloseTo(catchPeak(x * MAKEUP_GAIN), 4);
  });
});
