import { describe, expect, it } from "vitest";
import { drifts, flatAtFirst, grip, gripFor, restless, unsteady } from "../src/player/grip";
import type { Curve } from "../src/player/wrist";

const at = (curve: Curve, time: number): number => curve.filter((e) => e.time <= time + 1e-9).slice(-1)[0].value;
const steady = (value: number): Curve => [{ time: 0, value }];
/** A bow that is up to speed only after 0.15 s, in steps, and light at first. */
const slowly: Curve = Array.from({ length: 6 }, (_, i) => ({ time: 1 + i * 0.03, value: 0.06 * (i + 1) }));
const lightly: Curve = [{ time: 0, value: 0.1 }, { time: 1.1, value: 0.4 }];
const stroke = [{ time: 1, end: 1.6, upS: 0.05 }];
const played = (more: Partial<Parameters<typeof grip>[0]> = {}): { velocity: Curve; force: Curve } =>
  grip({ velocity: slowly, force: lightly, place: steady(0.87), length: steady(1), freq: steady(200), ...more }, stroke);

describe("a bow that grips the string", () => {
  it("is up to speed when it should be, never slower than planned, and then as planned", () => {
    const { velocity } = played();
    expect(at(velocity, 1.055)).toBeCloseTo(0.36, 2);
    for (const { time, value } of slowly) expect(at(velocity, time)).toBeGreaterThan(value - 0.03); // a step of the curve later
    expect(at(velocity, 1.4)).toBeCloseTo(0.36, 9);
    // no step on the way
    for (let i = 1; i < velocity.length; i++) if (velocity[i].time > 1.004) expect(Math.abs(velocity[i].value - velocity[i - 1].value)).toBeLessThan(0.06);
  });

  it("heads for the speed of the first note under it, not of the next, but with the weight for both", () => {
    // a light note of 0.15 s, slurred to one three times as fast
    const velocity = [{ time: 0, value: 0.1 }, { time: 1.15, value: 0.3 }];
    const first = (noteEnd?: number): { velocity: Curve; force: Curve } => grip({ velocity, force: lightly, place: steady(0.87), length: steady(1), freq: steady(200) }, [{ ...stroke[0], noteEnd }]);
    expect(at(first().velocity, 1.1)).toBeCloseTo(0.3, 2);
    expect(at(first(1.15).velocity, 1.1)).toBeCloseTo(0.1, 6);
    expect(at(first(1.15).velocity, 1.3)).toBeCloseTo(0.3, 6);
    expect(at(first(1.15).force, 1.02)).toBeCloseTo(at(first().force, 1.02), 6);
  });

  it("is up to speed early in a short stroke, however slowly the wrist would have it", () => {
    const short = { velocity: slowly, force: lightly, place: steady(0.87), length: steady(1), freq: steady(200) };
    const { velocity } = grip(short, [{ time: 1, end: 1.1, upS: 0.08 }]);
    expect(at(velocity, 1.041)).toBeGreaterThan(0.95 * 0.18); // what it heads for, in 0.4 of the stroke and not in 0.08 s
  });

  it("has weight for its speed and its distance from the bridge all through, ahead of the speed at first", () => {
    const { velocity, force } = played();
    for (const t of [1, 1.02, 1.1, 1.3, 1.55]) expect((at(force, t) * 0.13) / at(velocity, t)).toBeGreaterThan(0.699);
    expect((at(force, 1) * 0.13) / 0.36).toBeGreaterThan(0.55);
    // nearer the bridge it takes more, and on a string stopped half way as if it were twice as far
    expect(at(played({ place: steady(0.935) }).force, 1.3)).toBeCloseTo(2 * at(force, 1.3), 6);
    expect(at(played({ length: steady(0.5) }).force, 1.3)).toBeCloseTo(0.5 * at(force, 1.3), 6);
    // a firmer plan stays, up to where the string would crackle
    expect(at(played({ force: steady(3) }).force, 1.3)).toBe(3);
    expect((at(played({ force: steady(9) }).force, 1.3) * 0.13) / at(velocity, 1.3)).toBeCloseTo(1.1, 6);
  });

  it("bears less weight on a very high note, and as much as ever on those below", () => {
    const most = (freq: number): number => {
      const { velocity, force } = played({ force: steady(9), freq: steady(freq) });
      return (at(force, 1.3) * 0.13) / at(velocity, 1.3);
    };
    expect(most(1000)).toBeCloseTo(1.1, 6);
    expect(most(1175)).toBeLessThan(0.85); // La Folia's D6 crackled from here on
    expect(most(1760)).toBeLessThan(most(1175));
    expect(most(1760)).toBeGreaterThan(1.3 * gripFor(1760)); // and there is room between too much and too little: with more of it the highest notes hissed
    // of two notes the higher decides
    const both = played({ force: steady(20), freq: steady(440), top: steady(1175), strings: steady(2) });
    expect((at(both.force, 1.3) * 0.13) / at(both.velocity, 1.3)).toBeCloseTo(2 * most(1175), 6);
  });

  it("grips both of two strings until they sound, also the one with less of the weight, and then the two together like one", () => {
    const one = at(played().force, 1.08);
    expect(at(played({ strings: steady(2), share: steady(0.5) }).force, 1.08)).toBeCloseTo(2 * one, 6);
    expect(at(played({ strings: steady(2), share: steady(0.6) }).force, 1.08) * 0.4).toBeCloseTo(one, 6);
    expect(at(played({ strings: steady(2), share: steady(0.95) }).force, 1.08)).toBeLessThan(3 * one);
    const later = at(played().force, 1.4);
    expect(at(played({ strings: steady(2), share: steady(0.5) }).force, 1.4)).toBeCloseTo(0.65 * later, 6); // on a violin, or it goes sharp
  });

  it("eases off a violin's string once it swings, but not before the next note, nor on a cello", () => {
    const long = [{ time: 1, end: 4, upS: 0.05, noteEnd: 3 }];
    const curves = { velocity: [{ time: 0, value: 0.4 }], force: [{ time: 0, value: 0.1 }], place: steady(0.9), length: steady(1), freq: steady(200) };
    const violin = grip(curves, long).force;
    const usual = (0.7 * 0.4) / 0.1;
    expect(at(violin, 1.3)).toBeCloseTo(usual, 6);
    expect(at(violin, 2.3)).toBeCloseTo(0.75 * usual, 6);
    for (const time of [3.05, 3.6]) expect(at(violin, time)).toBeCloseTo(usual, 6);
    // also where the next are two at once, for which the speed does not wait
    const toTwo = grip(curves, [{ time: 1, end: 4, upS: 0.05, movesAt: 3 }]).force;
    expect(at(toTwo, 2.3)).toBeCloseTo(0.75 * usual, 6);
    expect(at(toTwo, 3.05)).toBeCloseTo(usual, 6);
    const cello = grip(curves, long, undefined, "cello").force;
    expect(at(cello, 2.3)).toBeCloseTo(at(cello, 1.3), 6);
  });

  it("keeps its grip with an unsteady arm", () => {
    const { velocity, force } = grip({ velocity: slowly, force: lightly, place: steady(0.87), length: steady(1), freq: steady(200) }, stroke, { speed: () => 0.1, weight: () => -0.3 });
    expect((at(force, 1.3) * 0.13) / at(velocity, 1.3)).toBeCloseTo(0.7, 6);
  });

  it("takes less for high notes, which only hiss with more", () => {
    expect(gripFor(100)).toBe(gripFor(400));
    expect(gripFor(1050)).toBeLessThan(0.6 * gripFor(400));
    expect(gripFor(3000)).toBe(gripFor(2500));
  });

  it("leaves alone what is before and after its strokes", () => {
    const velocity = [{ time: 0, value: -0.2 }, ...slowly, { time: 1.7, value: 0.1 }];
    const out = grip({ velocity, force: lightly, place: steady(0.87), length: steady(1), freq: steady(200) }, stroke).velocity;
    expect(at(out, 0.5)).toBe(-0.2);
    expect(at(out, 1.65)).toBeCloseTo(0.36, 9);
    expect(at(out, 1.8)).toBe(0.1);
  });
});

describe("the hair under it", () => {
  const strokes = [{ time: 1, end: 2, upS: 0 }];
  const hair = Array.from({ length: 150 }, (_, i) => ({ time: i * 0.02, value: 0.7 }));

  it("is flat at first and rolls a little off the string, without a jump", () => {
    const out = flatAtFirst(hair, strokes, steady(200));
    expect(at(out, 1.05)).toBe(1);
    expect(at(out, 1.6)).toBeCloseTo(0.92, 6);
    const under = out.filter(({ time }) => time > 1 && time < 2);
    for (let i = 1; i < under.length; i++) expect(Math.abs(under[i].value - under[i - 1].value)).toBeLessThan(0.03);
  });

  it("is as planned under a high note", () => {
    expect(at(flatAtFirst(hair, strokes, steady(1200)), 1.05)).toBeCloseTo(0.7, 9);
  });
});

describe("an arm that is not quite steady", () => {
  it("wanders a little to both sides, always alike", () => {
    for (const what of ["speed", "weight", "distance"] as const) {
      const off = Array.from({ length: 4000 }, (_, i) => unsteady(what)(i * 0.05));
      expect(Math.max(...off.map(Math.abs))).toBeLessThan(0.3);
      expect(Math.abs(off.reduce((a, b) => a + b, 0) / off.length)).toBeLessThan(0.02);
      expect(off.some((x) => x > 0.03) && off.some((x) => x < -0.03)).toBe(true);
    }
    expect(drifts(steady(0.87), 2)).toEqual(drifts(steady(0.87), 2));
  });

  it("rolls a finger by a few cents on a held note, and not on an open string or a quick one", () => {
    const finger = [{ time: 0, value: -0.015 }, { time: 1, value: 0.185 }, { time: 2, value: 0.3 }, { time: 2.1, value: 0.2 }];
    const out = restless(finger, 0.015, 2.2);
    const cents = out.filter(({ time }) => time > 1 && time < 2).map(({ value }) => Math.abs(1200 * Math.log2((1 - value - 0.015) / 0.8)));
    expect(Math.max(...cents)).toBeGreaterThan(0.5);
    expect(Math.max(...cents)).toBeLessThan(6);
    expect(at(out, 1.98)).toBe(0.185);
    expect(out.filter(({ time }) => time < 1 || time >= 2)).toEqual([finger[0], finger[2], finger[3]]);
  });
});
