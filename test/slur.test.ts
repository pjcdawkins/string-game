import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ViolinSim } from "../src/audio/dsp/ViolinSim";
import { FINGER_RADIUS, STRINGS } from "../src/instrument";
import { state } from "../src/state";
import type { SceneView } from "../src/scene/scene";

/**
 * Slurs: the finger or the string changes while the bow keeps moving. The real
 * input layer plays the real instrument here; only the audio engine between
 * them is replaced. See MODEL_NOTES "Slurs that lock onto a harmonic".
 */
const FS = 48000;
const BLOCK = 128;
const FRAME = 12; // audio blocks per input frame: ~31 fps, like the app on a phone

const hands = vi.hoisted(() => ({ sim: null as unknown as Record<string, unknown> }));
vi.mock("../src/audio/engine", () => ({
  engine: {
    ensureStarted: () => Promise.resolve(),
    setBow: (bowOn: boolean, bowVelocity: number, bowForce: number, bowPosition: number) =>
      Object.assign(hands.sim, { bowOn, bowVelocity, bowForce, bowPosition }),
    setBowOn: (bowOn: boolean) => Object.assign(hands.sim, { bowOn }),
    setBowHairWidth: (bowHairWidth: number) => Object.assign(hands.sim, { bowHairWidth }),
    setFinger: (fingerOn: boolean, fingerPosition: number, fingerPressure: number) =>
      Object.assign(hands.sim, { fingerOn, fingerPosition, fingerPressure }),
  },
}));
const { Interactions } = await import("../src/input/interactions");

const stop = (semis: number): number => 1 - 2 ** (-semis / 12) - FINGER_RADIUS;
const initial = { ...state };

function player() {
  const sim = new ViolinSim(FS, STRINGS.map((s) => s.spec), state.stringIdx);
  hands.sim = sim as unknown as Record<string, unknown>;
  const canvas = { addEventListener: () => {} } as unknown as HTMLCanvasElement;
  const input = new Interactions({} as SceneView, canvas);
  return {
    sim,
    input,
    finger: (semis: number) => (semis ? input.placeFingerAt(stop(semis)) : input.liftFinger()),
    string(idx: number) {
      state.stringIdx = idx;
      sim.selectString(idx);
    },
    /** Play on; returns the bowed string's own signal at the bridge. */
    play(frames: number): Float32Array {
      const out = new Float32Array(frames * FRAME * BLOCK);
      const block = new Float32Array(1);
      for (let i = 0; i < out.length; i++) {
        if (i % (FRAME * BLOCK) === 0) input.update((FRAME * BLOCK) / FS);
        sim.process(block);
        out[i] = sim.strings[sim.playedIndex].bridgeForce;
      }
      return out;
    },
  };
}

/** Does the last 0.1 s repeat at this pitch's period, and no sooner? */
function soundsAt(x: Float32Array, freq: number): boolean {
  const tail = x.subarray(x.length - 0.1 * FS);
  const mean = tail.reduce((a, v) => a + v, 0) / tail.length;
  const alike = (seconds: number): number => {
    const lag = Math.round(seconds * FS);
    let ab = 0;
    let aa = 0;
    for (let i = lag; i < tail.length; i++) {
      ab += (tail[i] - mean) * (tail[i - lag] - mean);
      aa += (tail[i] - mean) ** 2;
    }
    return ab / aa;
  };
  return alike(1 / freq) > 0.8 && [2, 3, 4, 5, 6, 7, 8].every((k) => alike(1 / (k * freq)) < 0.8);
}

beforeEach(() => {
  vi.stubGlobal("window", { addEventListener: () => {} });
  Object.assign(state, initial, { snap: false });
});
afterEach(() => {
  vi.unstubAllGlobals();
  Object.assign(state, initial);
});

describe("slurs", () => {
  it("the pitch check tells a note from its harmonics", () => {
    const tone = (partials: number[]): Float32Array =>
      Float32Array.from({ length: 0.2 * FS }, (_, i) =>
        partials.reduce((sum, k) => sum + Math.sin((2 * Math.PI * k * 440 * i) / FS) / k, 0)
      );
    expect(soundsAt(tone([1, 2, 3, 4, 5, 6, 7, 8]), 440)).toBe(true);
    for (const k of [2, 3, 4, 5, 6, 7, 8]) expect(soundsAt(tone([k]), 440)).toBe(false);
  });

  it.each([1, 2, 3])("a finger lifted from the fifth leaves the open string sounding (string %i)", (idx) => {
    for (const frames of [9, 10, 11]) {
      const p = player();
      p.string(idx);
      p.finger(7);
      p.input.keyBowDir = 1;
      p.play(frames);
      p.finger(0);
      expect(soundsAt(p.play(10), STRINGS[idx].spec.f0)).toBe(true);
    }
  });

  it("a moving bow crosses to an open string and catches its fundamental", () => {
    let wrong = 0;
    for (const [from, to] of [[0, 1], [1, 2], [2, 3], [1, 0], [2, 1], [3, 2]]) {
      for (const frames of [9, 10, 11]) {
        const p = player();
        p.string(from);
        p.input.keyBowDir = 1;
        p.play(frames);
        p.string(to); // as by its letter key: no finger moves
        if (!soundsAt(p.play(10), STRINGS[to].spec.f0)) wrong++;
      }
    }
    expect(wrong).toBeLessThanOrEqual(4); // of 18; it was 14 with the ordinary bite
  });

  it("a landing finger is firm within two frames", () => {
    const p = player();
    p.finger(2);
    p.input.update(1 / 60);
    p.input.update(1 / 60);
    expect(p.input.fingerPressure).toBeGreaterThan(0.7);
  });

  it("quick finger changes after a crossing do not keep its extra weight going", () => {
    const p = player();
    p.input.keyBowDir = 1;
    for (let i = 0; i < 20; i++) p.input.update(0.02);
    p.string(1);
    for (let i = 0; i < 30; i++) {
      if (i % 5 === 0) p.finger(2 + (i % 2));
      p.input.update(0.02);
    }
    p.finger(4);
    p.input.update(0.02);
    expect(p.sim.bowForce / state.bowForce).toBeLessThanOrEqual(1.8);
  });

  it("the audio engine accepts the hardest crossing unclipped", async () => {
    let params: { name: string; maxValue: number }[] = [];
    vi.stubGlobal("AudioWorkletProcessor", class {});
    vi.stubGlobal("registerProcessor", (_: string, c: { parameterDescriptors: typeof params }) => {
      params = c.parameterDescriptors;
    });
    await import("../src/audio/processor.worklet");
    const p = player();
    state.bowForce = 1.2;
    state.autoBowSpeed = 0.6;
    p.input.keyBowDir = 1;
    for (let i = 0; i < 40; i++) p.input.update(1 / 60);
    p.string(1);
    p.input.update(1 / 240);
    expect(p.sim.bowForce).toBeGreaterThan(3);
    expect(p.sim.bowForce).toBeLessThan(params.find((d) => d.name === "bowForce")!.maxValue);
  });

  it("a fresh auto-bow stroke gets the ordinary bite, even while changing string", () => {
    state.stringIdx = 2;
    const p = player();
    p.input.keyBowDir = 1;
    for (let i = 0; i < 20; i++) p.input.update(1 / 60);
    p.string(1);
    p.input.keyBowDir = 0;
    state.autoBow = true;
    p.input.update(1 / 60);
    expect(p.sim.bowForce / state.bowForce).toBeCloseTo(1.8, 1); // the crossing's would be 3
  });

  it("a crossing's bite does not multiply the auto-bow's own lean into the surge", () => {
    state.stringIdx = 2;
    const p = player();
    state.autoBow = true;
    // well into the surge: the stroke averages 0.22
    for (let i = 0; i < 300 && Math.abs(p.input.bowVel) < 0.3; i++) p.input.update(1 / 60);
    expect(Math.abs(p.input.bowVel)).toBeGreaterThan(0.3);
    p.string(1);
    p.input.update(1 / 240);
    expect(p.sim.bowForce / state.bowForce).toBeGreaterThan(2.5);
    expect(p.sim.bowForce / state.bowForce).toBeLessThanOrEqual(3);
  });

  it("leans on the new string only when the bow is already moving, and less for a slow one", () => {
    const weight = (speed: number, dir: 1 | -1): number => {
      state.stringIdx = 2;
      state.autoBowSpeed = speed;
      const p = player();
      p.input.keyBowDir = 1;
      for (let i = 0; i < 20; i++) p.input.update(1 / 60);
      p.string(1);
      p.input.keyBowDir = dir;
      p.input.update(1 / 60);
      return p.sim.bowForce / state.bowForce;
    };
    expect(weight(0.22, 1)).toBeGreaterThan(2.7);
    expect(weight(0.05, 1)).toBeLessThan(1.8);
    expect(weight(0.22, -1)).toBeCloseTo(1.8, 5); // a new bow: the ordinary bite
  });
});
