import { describe, expect, it } from "vitest";
import { keyAttack } from "../src/input/keyAttack";
import { cleanOnset, FIXED_ATTACK, keyDrive, measure, shippedAttack } from "./attackHarness";
import type { Scenario, Setup } from "./attackHarness";

const stroke = { node: 0, bowPos: 0.88, speed: 0.32, force: 0.45, reversal: false, touch: false };

describe("keyboard attack envelope", () => {
  it("shortens the ramp as the string is stopped, within its limits", () => {
    const ramp = (semis: number, extra = {}) =>
      keyAttack({ ...stroke, node: 1 - Math.pow(2, -semis / 12), ...extra }).rampS;
    expect(ramp(0)).toBeCloseTo(0.15, 6);
    expect(ramp(4)).toBeLessThan(ramp(2));
    expect(ramp(12)).toBeCloseTo(2 / 30, 6);
    // nearer the bridge, a lighter or a faster bow all need the gentler ramp
    expect(ramp(5, { bowPos: 0.93 })).toBeGreaterThan(ramp(5));
    expect(ramp(5, { force: 0.3 })).toBeGreaterThan(ramp(5));
    expect(ramp(5, { speed: 0.45 })).toBeGreaterThan(ramp(5));
    expect(ramp(0, { bowPos: 0.94, force: 0.05, speed: 0.8 })).toBeCloseTo(0.15, 6);
  });

  it("leaves light-touch harmonics on the original attack", () => {
    expect(keyAttack({ ...stroke, node: 0.5, touch: true })).toEqual(FIXED_ATTACK);
  });

  // shortening these sent more notes to the octave when playing a real piece
  // (MODEL_NOTES "Bow changes keep the original attack")
  it("leaves bow changes on the original attack, wherever the string is stopped", () => {
    for (const node of [0, 0.25, 0.5])
      expect(keyAttack({ ...stroke, node, reversal: true })).toEqual(FIXED_ATTACK);
  });
});

describe("clean-attack detector", () => {
  const T = 100;
  const train = (from: number, to: number, step: number) =>
    Array.from({ length: Math.floor((to - from) / step) }, (_, i): [number, number] => [
      from + i * step,
      from + i * step + 12,
    ]);

  it("dates one slip per period from its first period", () => {
    expect(cleanOnset(train(350, 5000, T), T, 5000)).toBe(350);
  });

  it("rejects double slip, and dates its end", () => {
    expect(cleanOnset(train(0, 5000, T / 2), T, 5000)).toBe(-1);
    const on = cleanOnset([...train(0, 1000, T / 2), ...train(1000, 5000, T)], T, 5000);
    expect(on).toBeGreaterThanOrEqual(950);
    expect(on).toBeLessThanOrEqual(1000);
  });
});

// Coarse guards with wide margins; the real comparison is `npm run attack-maps
// -- compare`. Trials are seeded, so these do not flake.
describe("keyboard attacks reach Helmholtz motion", () => {
  const TRIALS = 12;
  const shipped = (s: Setup) => measure(s, keyDrive(shippedAttack(s)), TRIALS);

  it("lands stopped notes at the right pitch, cleanly, on every string", () => {
    for (let string = 0; string < 4; string++)
      for (const scenario of ["cold", "ring", "land", "change"] as Scenario[]) {
        const r = shipped({ string, semis: 7, scenario });
        const label = `string ${string} ${scenario}`;
        expect(r.pitchRate, label).toBe(1);
        expect(r.rate, label).toBeGreaterThanOrEqual(0.75);
      }
  }, 30000);

  it("a 40-period ramp would break the open E; the shipped one does not", () => {
    const openE: Setup = { string: 3, semis: 0, scenario: "cold" };
    const byPeriod = measure(openE, keyDrive({ rampS: 40 / 660, bite: 0.8 }), TRIALS);
    expect(byPeriod.rate).toBeLessThan(0.6);
    expect(shipped(openE).rate).toBeGreaterThanOrEqual(0.85);
  }, 30000);

  it("a stopped A speaks up sooner than under the fixed ramp", () => {
    const s: Setup = { string: 2, semis: 7, scenario: "cold" };
    expect(shipped(s).medLoudMs).toBeLessThan(measure(s, keyDrive(FIXED_ATTACK), TRIALS).medLoudMs);
  }, 30000);
});
