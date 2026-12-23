import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { framePitch } from "../recording/analyse";
import { ViolinSim } from "../src/audio/dsp/ViolinSim";
import { FINGER_RADIUS, STRINGS } from "../src/instrument";
import { keyBite, keyRamp } from "../src/player/keyAttack";

/** One bow on two strings. See MODEL_NOTES "Double stops"; the wide sweeps are in
 * scripts/double-stops.mjs. */
const FS = 48000;
const BLOCK = 128;
const FORCE = 0.45;

const place = (semis: number): number => 1 - 2 ** (-semis / 12) - FINGER_RADIUS;

/** Repeatable bow noise. */
beforeEach(() => {
  let s = 1;
  vi.spyOn(Math, "random").mockImplementation(() => {
    s = (Math.imul(s, 48271) >>> 0) % 2147483647;
    return s / 2147483647;
  });
});
afterEach(() => void vi.restoreAllMocks());

const violin = (): ViolinSim => new ViolinSim(FS, STRINGS.map((s) => s.spec), 0);

function stopBoth(sim: ViolinSim, lower: number, stops: [number, number]): void {
  sim.selectString(lower, lower + 1);
  Object.assign(sim, { fingerOn: stops[0] > 0, fingerPosition: place(stops[0]), fingerPressure: 1 });
  Object.assign(sim, { secondFingerOn: stops[1] > 0, secondFingerPosition: place(stops[1]), secondFingerPressure: 1 });
}

/** Bow for a while; each string's own signal at the bridge. */
function bow(sim: ViolinSim, seconds: number, force = 2 * FORCE, speed = 0.32): Float32Array[] {
  const blocks = Math.round((seconds * FS) / BLOCK);
  const taps = sim.strings.map(() => new Float32Array(blocks * BLOCK));
  const out = new Float32Array(1);
  sim.bowOn = force > 0;
  for (let i = 0; i < blocks * BLOCK; i++) {
    sim.bowVelocity = speed * keyRamp(i / FS);
    sim.bowForce = force * keyBite(i / FS);
    sim.process(out);
    sim.strings.forEach((s, k) => (taps[k][i] = s.bridgeForce));
  }
  return taps;
}

const cents = (x: Float32Array, freq: number): number =>
  1200 * Math.log2(framePitch(x, x.length - 0.08 * FS, FS, freq) / freq);

describe("double stops", () => {
  it.each([
    ["open strings", [0, 0]],
    ["a third", [5, 2]],
    ["a sixth", [2, 4]],
    ["an octave", [0, 5]],
    ["a unison", [7, 0]],
  ] as [string, [number, number]][])("one bow sounds both notes of %s, on every pair", (_, stops) => {
    for (let lower = 0; lower < 3; lower++) {
      const sim = violin();
      stopBoth(sim, lower, stops);
      const taps = bow(sim, 0.4);
      stops.forEach((semis, i) => {
        const freq = STRINGS[lower + i].spec.f0 * 2 ** (semis / 12);
        expect(Math.abs(cents(taps[lower + i], freq))).toBeLessThan(15);
      });
    }
  });

  it("the bow's weight is shared, and one string alone takes it all", () => {
    const sim = violin();
    sim.selectString(1, 2);
    Object.assign(sim, { bowOn: true, bowForce: 1, bowShare: 0.3 });
    sim.process(new Float32Array(BLOCK));
    expect(sim.strings[1].bowForce).toBeCloseTo(0.7);
    expect(sim.strings[2].bowForce).toBeCloseTo(0.3);
    expect(sim.strings.map((s) => s.bowOn)).toEqual([false, true, true, false]);
    sim.selectString(1);
    sim.process(new Float32Array(BLOCK));
    expect(sim.strings[1].bowForce).toBe(1);
    expect(sim.strings[2].bowOn).toBe(false);
  });

  it("only neighbouring strings can share the bow", () => {
    const sim = violin();
    sim.selectString(0, 2);
    expect([sim.playedIndex, sim.secondIndex]).toEqual([0, -1]);
    sim.selectString(3, 4);
    expect([sim.playedIndex, sim.secondIndex]).toEqual([3, -1]);
    sim.selectString(3, 2);
    expect([sim.playedIndex, sim.secondIndex]).toEqual([3, 2]);
  });

  it("a string that stays under the bow keeps its finger, and one that is left relaxes it", () => {
    const sim = violin();
    stopBoth(sim, 1, [2, 4]);
    bow(sim, 0.1);
    // the A string's note goes on, now as the first of A and E
    sim.selectString(2, 3);
    Object.assign(sim, { fingerOn: true, fingerPosition: place(4), secondFingerOn: false });
    bow(sim, 0.1);
    expect(sim.strings[2].fingerPressure).toBe(1);
    expect(sim.strings[2].bowOn).toBe(true);
    expect(sim.strings[1].bowOn).toBe(false);
    expect(sim.strings[1].fingerPressure).toBeLessThan(0.6);
  });

  it("stays bounded under the heaviest bow, and dies away when it lifts", () => {
    for (const stops of [[7, 0], [0, 5], [0, 0]] as [number, number][]) {
      const sim = violin();
      stopBoth(sim, 1, stops);
      const loud = Math.max(...bow(sim, 1, 4, 0.75).map((x) => x.reduce((a, v) => Math.max(a, Math.abs(v)), 0)));
      expect(loud).toBeLessThan(5);
      sim.bowOn = false;
      bow(sim, 4, 0);
      expect(Math.max(...sim.stringAmplitudes())).toBeLessThan(0.02);
    }
  });
});
