import { describe, expect, it } from "vitest";
import { cleanOnset, KEY_ATTACK, keyDrive, measure } from "./attackHarness";
import type { Scenario, Setup } from "./attackHarness";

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
  const shipped = (s: Setup) => measure(s, keyDrive(KEY_ATTACK), TRIALS);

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
});
