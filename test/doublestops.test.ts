import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { framePitch } from "../recording/analyse";
import { ViolinSim } from "../src/audio/dsp/ViolinSim";
import { heldFreq } from "../src/harmonics";
import { FINGER_RADIUS, STRINGS } from "../src/instrument";
import { keyBite, keyRamp } from "../src/player/keyAttack";
import { Player } from "../src/player/player";
import type { LeftMode } from "../src/player/player";
import { PLAYER_DEFAULTS, freqToNote, state } from "../src/state";
import { simViolin } from "./simViolin";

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
const initial = { ...state };
afterEach(() => {
  vi.restoreAllMocks();
  Object.assign(state, initial);
});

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

  // one at a time: 5 s of sound each, and all three took up to 4.6 s on a slow CI machine
  it.each([[7, 0], [0, 5], [0, 0]] as [number, number][])("stays bounded under the heaviest bow, and dies away when it lifts, stopped at %i and %i", (...stops) => {
    const sim = violin();
    stopBoth(sim, 1, stops);
    const loud = Math.max(...bow(sim, 1, 4, 0.75).map((x) => x.reduce((a, v) => Math.max(a, Math.abs(v)), 0)));
    expect(loud).toBeLessThan(5);
    sim.bowOn = false;
    bow(sim, 4, 0);
    expect(Math.max(...sim.stringAmplitudes())).toBeLessThan(0.02);
  });
});

describe("the player's double stops", () => {
  const semis = (string: number, n: number) => ({ string, position: n ? place(n) : null });

  function player() {
    const sim = new ViolinSim(FS, STRINGS.map((s) => s.spec), state.stringIdx);
    const hands = new Player(state, simViolin(sim));
    const DT = (12 * BLOCK) / FS;
    return {
      sim,
      hands,
      /** Play on for a while; each string's own signal at the bridge. */
      play(seconds: number): Float32Array[] {
        const n = Math.round(seconds / DT) * 12 * BLOCK;
        const taps = sim.strings.map(() => new Float32Array(n));
        const out = new Float32Array(1);
        for (let i = 0; i < n; i++) {
          if (i % (12 * BLOCK) === 0) hands.update(DT);
          sim.process(out);
          sim.strings.forEach((s, k) => (taps[k][i] = s.bridgeForce));
        }
        return taps;
      },
    };
  }
  const pitch = (string: number, n: number): number => STRINGS[string].spec.f0 * 2 ** (n / 12);
  /** How hard the bow leans on each string, against the pressure setting. */
  const weights = (sim: ViolinSim): number[] => {
    const [a, b] = [sim.playedIndex, sim.secondIndex];
    const w = sim.strings.map(() => 0);
    w[a] = (sim.bowForce * (b < 0 ? 1 : 1 - sim.bowShare)) / state.bowForce;
    if (b >= 0) w[b] = (sim.bowForce * sim.bowShare) / state.bowForce;
    return w;
  };

  it("moves between one string and two, keeping what is held", () => {
    const p = player();
    p.hands.bowDir = 1;
    p.hands.selectString(1);
    p.hands.stopFinger(place(2));
    p.play(0.4);
    // add the A string above; then drop the D below it
    p.hands.doubleStop(semis(1, 2), semis(2, 3));
    let taps = p.play(0.4);
    expect(Math.abs(cents(taps[1], pitch(1, 2)))).toBeLessThan(15);
    expect(Math.abs(cents(taps[2], pitch(2, 3)))).toBeLessThan(15);
    p.hands.selectString(2);
    expect([state.stringIdx, state.fingerOn, p.sim.playedIndex, p.sim.secondIndex]).toEqual([2, true, 2, -1]);
    expect(state.fingerPos).toBeCloseTo(place(3));
    taps = p.play(0.4);
    expect(Math.abs(cents(taps[2], pitch(2, 3)))).toBeLessThan(15);
    expect(p.hands.secondString).toBeNull();
  });

  it("gives each string its own weight: only what changes gets a bite", () => {
    const p = player();
    p.hands.bowDir = 1;
    p.hands.selectString(1);
    p.play(0.5);
    p.hands.doubleStop(semis(1, 0), semis(2, 3)); // the A string is new under a moving bow
    p.hands.update(1 / 240);
    expect(weights(p.sim)[1]).toBeCloseTo(1);
    expect(weights(p.sim)[2]).toBeGreaterThan(2.7);
    p.play(0.5);
    expect(weights(p.sim)).toEqual([0, expect.closeTo(1), expect.closeTo(1), 0]);
    p.hands.doubleStop(semis(1, 0), semis(2, 5)); // its finger moves
    p.hands.update(1 / 240);
    expect(weights(p.sim)[1]).toBeCloseTo(1);
    expect(weights(p.sim)[2]).toBeGreaterThan(1.7);
    expect(weights(p.sim)[2]).toBeLessThan(1.81);
    p.hands.bowDir = -1; // a new stroke: both
    p.hands.update(1 / 240);
    expect(weights(p.sim)[1]).toBeGreaterThan(1.7);
    p.play(0.5);
    p.hands.selectString(2); // back to one: it plays on
    p.hands.update(1 / 240);
    expect(weights(p.sim)[2]).toBeCloseTo(1);
  });

  it("a string common to two double stops plays on, whichever place it had", () => {
    const p = player();
    p.hands.bowDir = 1;
    p.hands.doubleStop(semis(0, 2), semis(1, 4));
    p.play(0.5);
    p.hands.doubleStop(semis(1, 4), semis(2, 1), true);
    p.hands.update(1 / 240);
    expect(weights(p.sim)[1]).toBeCloseTo(1);
    expect(weights(p.sim)[2]).toBeGreaterThan(2.7);
    p.sim.process(new Float32Array(BLOCK));
    // `ready`: that finger was down before the bow came, and the held one never moved
    expect(p.sim.strings[2].fingerPressure).toBe(1);
    expect(p.sim.strings[1].fingerPressure).toBeCloseTo(1, 3);
  });

  it("rolls a four-note chord from the lower pair onto the upper", () => {
    // G3 D4 Bb4 G5. About 1 take in 60 starts on an overtone, so judge several
    let right = 0;
    for (let take = 0; take < 24; take++) {
      const p = player();
      p.hands.bowDir = 1;
      p.hands.doubleStop(semis(0, 0), semis(1, 0));
      p.play(0.13);
      p.hands.doubleStop(semis(2, 1), semis(3, 3), true);
      const taps = p.play(0.45);
      if (Math.abs(cents(taps[2], pitch(2, 1))) < 15 && Math.abs(cents(taps[3], pitch(3, 3))) < 15) right++;
      expect(p.sim.strings.map((s) => s.bowOn)).toEqual([false, false, true, true]);
    }
    expect(right).toBeGreaterThanOrEqual(23);
  });

  it("rolls both fingers when Press becomes Half, so both notes stay put", () => {
    const p = player();
    p.hands.doubleStop(semis(1, 2), semis(2, 5), true);
    p.play(0.2);
    const nodes = (): number[] => [
      state.fingerPos + FINGER_RADIUS * p.hands.fingerPressure,
      p.hands.secondString!.fingerPos + FINGER_RADIUS * p.hands.secondString!.fingerPressure,
    ];
    const before = nodes();
    state.leftMode = "half";
    p.play(1);
    expect(p.hands.secondString!.fingerPressure).toBeCloseTo(0.45, 2);
    nodes().forEach((node, i) => expect(node).toBeCloseTo(before[i], 4));
  });

  it("sounds the notes that the readout names, harmonics included", () => {
    const cases: [LeftMode, number | null, number | null, string][] = [
      ["press", place(5), place(2), "G4 B4"],
      ["half", null, null, "D4 A4"],
      ["touch", 1 / 3, null, "A5 A4"],
      ["touch", 1 / 2, 1 / 3, "D5 E6"],
    ];
    for (const [mode, low, high, names] of cases) {
      const p = player();
      state.leftMode = mode;
      p.hands.doubleStop({ string: 1, position: low }, { string: 2, position: high }, true);
      p.hands.bowDir = 1;
      const taps = p.play(0.6);
      const freqs = [heldFreq(STRINGS[1].spec.f0, low, mode), heldFreq(STRINGS[2].spec.f0, high, mode)];
      expect(freqs.map((f) => freqToNote(f)?.name).join(" ")).toBe(names);
      freqs.forEach((f, i) => expect(Math.abs(cents(taps[i + 1], f))).toBeLessThan(25));
    }
    expect(heldFreq(STRINGS[1].spec.f0, 0.02, "touch")).toBe(0); // no harmonic so near the nut
  });

  it("keeps the bow clear of both fingers", () => {
    const p = player();
    p.hands.doubleStop({ string: 1, position: 0.2 }, { string: 2, position: 0.6 });
    expect(p.hands.implementMin()).toBeCloseTo(0.66);
  });
});

it("rolls onto the edge of the hair for a harmonic on either string, as one bow plays both", () => {
  const hairWith = (leftMode: "press" | "touch", low: number | null, high: number | null): number => {
    const sim = new ViolinSim(48000, STRINGS.map((s) => s.spec), 1);
    const hands = new Player({ ...PLAYER_DEFAULTS, tool: "bow", leftMode, stringIdx: 1 }, simViolin(sim));
    hands.doubleStop({ string: 1, position: low }, { string: 2, position: high });
    hands.update(1 / 60);
    return sim.bowHair;
  };
  expect(hairWith("press", null, 0.5)).toBeCloseTo(0.8, 6);
  expect(hairWith("touch", null, null)).toBeCloseTo(0.8, 6);
  expect(hairWith("touch", null, 0.5)).toBeCloseTo(0.3, 6);
  expect(hairWith("touch", 0.5, null)).toBeCloseTo(0.3, 6);
});

it("has as much of the hair near the bridge whichever of the two strings is the first", () => {
  const hairFrom = (stringIdx: number): number => {
    const sim = new ViolinSim(48000, STRINGS.map((s) => s.spec), stringIdx);
    const hands = new Player({ ...PLAYER_DEFAULTS, tool: "bow", leftMode: "press", stringIdx }, simViolin(sim));
    hands.bowPos = 0.95;
    hands.doubleStop({ string: 1, position: null }, { string: 2, position: 0.5 });
    hands.update(1 / 60);
    return sim.bowHair;
  };
  expect(hairFrom(1)).toBeLessThan(0.6);
  expect(hairFrom(2)).toBeCloseTo(hairFrom(1), 6);
});
