import { describe, expect, it } from "vitest";
import { STRINGS_ONLY, bodyImpulse } from "../src/audio/dsp/body";
import { BODY_OF } from "../src/audio/dsp/bodyModes";
import { ModalBank } from "../src/audio/dsp/ModalBank";
import { BodyOutput } from "../src/audio/dsp/StringSim";

const FS = 48000;

describe.each(["violin", "cello"] as const)("the wooden body of a %s", (instrument) => {
  const [left, right] = bodyImpulse(instrument, FS);

  it("sounds in the middle, convolved, as its resonances do one by one", () => {
    const strings = new BodyOutput(FS, STRINGS_ONLY);
    const whole = new BodyOutput(FS, BODY_OF[instrument]);
    const n = 6000;
    // a sawtooth, much like a bowed string
    const force = Array.from({ length: n }, (_, i) => 0.3 * (((i % 109) / 109) * 2 - 1));
    const sent = force.map((f) => strings.process(f));
    const want = force.map((f) => whole.process(f));
    let [error, all] = [0, 0];
    for (let i = 0; i < n; i += 7) {
      let y = 0;
      for (let j = 0; j <= i; j++) y += (sent[j] * (left[i - j] + right[i - j])) / 2;
      error += (y - want[i]) ** 2;
      all += want[i] ** 2;
    }
    expect(10 * Math.log10(error / all)).toBeLessThan(-40);
  });

  it.each([16000, 44100, 48000, 96000])("rings out as its resonances do at %i Hz", (rate) => {
    const [l, r] = bodyImpulse(instrument, rate);
    const { modes, gain } = BODY_OF[instrument];
    const bank = new ModalBank(modes, rate, gain / STRINGS_ONLY.dry);
    let [error, all] = [0, 0];
    l.forEach((x, i) => {
      const want = bank.process(i ? 0 : 1);
      error += ((x + r[i]) / 2 - want) ** 2;
      all += want ** 2;
    });
    expect(10 * Math.log10(error / all)).toBeLessThan(-85);
  });

  it("is over when the recorded answer ends, at the rates browsers use", () => {
    for (const rate of [16000, 44100, 48000, 96000]) {
      for (const ear of bodyImpulse(instrument, rate)) {
        expect(ear.every(Number.isFinite)).toBe(true);
        const most = ear.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
        expect(Math.max(...Array.from(ear.subarray(-100), Math.abs)) / most).toBeLessThan(1e-3);
      }
    }
  });

  it("leaves out what a low sample rate cannot carry", () => {
    // the same low resonances, so much the same answer at first, whatever is above
    const energy = (rate: number): number => bodyImpulse(instrument, rate)[0].reduce((s, x) => s + x * x, 0) * rate;
    expect(energy(16000)).toBeLessThan(energy(48000));
    expect(energy(16000)).toBeGreaterThan(0);
  });

  it("sounds different to each ear, but not in the low notes", () => {
    const differ = (freq: number): number => {
      const level = (ear: Float32Array): number => {
        let [re, im] = [0, 0];
        ear.forEach((x, i) => ((re += x * Math.cos((2 * Math.PI * freq * i) / FS)), (im += x * Math.sin((2 * Math.PI * freq * i) / FS))));
        return 10 * Math.log10(re * re + im * im);
      };
      return Math.abs(level(left) - level(right));
    };
    expect(differ(200)).toBeLessThan(1);
    const high = Array.from({ length: 40 }, (_, i) => differ(2500 + 50 * i));
    expect(high.reduce((a, b) => a + b, 0) / high.length).toBeGreaterThan(3);
  });
});

it("keeps the resonances that were measured, each about as strong beside its neighbours: D4 on the cello is one", () => {
  const strong = (hz: number): number => Math.abs(BODY_OF.cello.modes.find(([f]) => Math.abs(f - hz) < 0.1)![2]);
  // measured: 1.25 between 1.79 and 2.08
  expect(strong(293.3) / Math.sqrt(strong(266.5) * strong(308.8))).toBeGreaterThan(0.45);
});
