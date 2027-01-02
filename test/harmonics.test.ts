import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { StringSim } from "../src/audio/dsp/StringSim";
import { HARMONIC_NODES, HIGHEST_HARMONIC, heldFreq, lowestNodeMode } from "../src/harmonics";
import { nodeTargets, snapPosition } from "../src/input/snap";
import { ViolinSim } from "../src/audio/dsp/ViolinSim";
import { Player } from "../src/player/player";
import { PLAYER_DEFAULTS } from "../src/state";
import { simViolin } from "./simViolin";
import { BOW_MAX, CELLO_STRINGS, STRINGS, TOUCH_BOW_CLEARANCE, TOUCH_PRESSURE } from "../src/instrument";
import type { InstrumentString } from "../src/instrument";

const FS = 48000;
const ends = (n: number): number[] => [1 / n, (n - 1) / n];

const noise = Math.random;
beforeAll(() => {
  let a = 1;
  Math.random = () => (a = (a * 48271) % 2147483647) / 2147483647;
});
afterAll(() => {
  Math.random = noise;
});

describe("the harmonics' nodes", () => {
  it("names each for its own harmonic, up to the 16th", () => {
    for (let n = 2; n <= HIGHEST_HARMONIC; n++) for (const p of ends(n)) expect(lowestNodeMode(p)).toBe(n);
    for (const { p, n } of HARMONIC_NODES) {
      expect(lowestNodeMode(p)).toBe(n);
      expect(heldFreq(100, p, "touch")).toBe(100 * n);
    }
    for (const p of [0, 0.02, 0.98, 1]) expect(lowestNodeMode(p)).toBe(0);
  });

  it("has the same dots from the bridge as from the nut, those above the 8th near the ends only, to the 12th", () => {
    const at = HARMONIC_NODES.map(({ p }) => p);
    at.forEach((p, i) => expect(1 - p).toBeCloseTo(at[at.length - 1 - i], 9));
    expect(Math.max(...HARMONIC_NODES.map(({ n }) => n))).toBe(12);
    for (const { p, n } of HARMONIC_NODES) if (n > 8) expect(Math.min(p, 1 - p)).toBeCloseTo(1 / n, 9);
  });

  it("pulls a finger aimed at any of them nowhere else", () => {
    for (let n = 2; n <= HIGHEST_HARMONIC; n++) for (const p of ends(n)) expect(snapPosition(p, nodeTargets())).toBeCloseTo(p, 9);
    // from the 9th on they are too close together to snap to: the finger stays where it is put
    for (let p = 0.01; p < 1 / 9; p += 0.001) for (const q of [p, 1 - p]) expect(snapPosition(q, nodeTargets(), 0.056)).toBe(q);
  });
});

/** The harmonic that sounds under a light touch at `p`: the highest of whose multiples the sound is made. */
function sounds({ spec }: InstrumentString, p: number, bow: number): number {
  const sim = new StringSim(FS);
  sim.setString(spec);
  sim.fingerOn = sim.bowOn = true;
  sim.fingerPosition = p;
  sim.fingerPressure = TOUCH_PRESSURE;
  sim.bowPosition = bow;
  sim.bowHair = 0.3; // as the player has it for a harmonic
  sim.bowForce = 0.6;
  const wave = new Float64Array(FS / 4);
  const from = FS;
  for (let i = 0; i < from + wave.length; i++) {
    if (i % 128 === 0) {
      sim.bowVelocity = 0.32 * Math.min(1, i / (0.15 * FS));
      sim.beginBlock();
    }
    sim.tickBridgeRead();
    sim.tickComplete();
    if (i >= from) wave[i - from] = sim.bridgeForce * (0.5 - 0.5 * Math.cos((2 * Math.PI * (i - from)) / wave.length));
  }
  const energy = (freq: number): number => {
    const c = 2 * Math.cos((2 * Math.PI * freq) / FS);
    let s1 = 0;
    let s2 = 0;
    for (const v of wave) [s1, s2] = [v + c * s1 - s2, s1];
    return s1 * s1 + s2 * s2 - c * s1 * s2;
  };
  const partials = [0];
  for (let k = 1; k <= 32; k++) {
    let most = 0;
    for (let off = -0.008; off < 0.0081; off += 0.0008) most = Math.max(most, energy(k * spec.f0 * (1 + off)));
    partials.push(most);
  }
  const all = partials.reduce((sum, e) => sum + e, 0);
  for (let n = 32; n > 1; n--) if (partials.reduce((sum, e, k) => sum + (k % n ? 0 : e), 0) > 0.85 * all) return n;
  return 1;
}

describe("high harmonics, with the bow near the bridge", () => {
  // not all: a neighbour speaks now and then, or the open string, as on a real one. Before, the E gave its 6th for all of them from the bridge
  const cases = [
    ...STRINGS.map((s) => ({ name: s.name, s, to: 12 })),
    { name: CELLO_STRINGS[0].name, s: CELLO_STRINGS[0], to: 16 },
  ];
  it.each(cases)("speak on the $name from the nut and from the bridge, most of them to the $to", ({ s, to }) => {
    const heard: string[] = [];
    let right = 0;
    for (let n = 6; n <= to; n++)
      for (const p of ends(n)) {
        const h = sounds(s, p, 0.98);
        heard.push(`${n}:${h}`);
        if (h === n) right++;
      }
    expect(right / heard.length, heard.join(" ")).toBeGreaterThanOrEqual(0.65);
  });
});

describe("a light touch near the bridge", () => {
  const E = STRINGS[3].spec;
  const touching = (spec = E): StringSim => {
    const sim = new StringSim(FS);
    sim.setString(spec);
    sim.fingerOn = sim.bowOn = true;
    sim.fingerPressure = TOUCH_PRESSURE;
    sim.bowPosition = 0.98;
    sim.bowVelocity = 0.3;
    return sim;
  };
  const block = new Float32Array(128);
  type Inside = { dA: { value: number }; rfSm: { value: number }; clampedPositions(): [number, number] };

  it("is never dragged over the nodes between, as it goes over to the nut's side and back", () => {
    const sim = touching();
    const { dA, rfSm } = sim as unknown as Inside;
    const half = FS / (4 * E.f0);
    let [near, far] = [0, 0];
    for (const [from, to] of [[0.7, 0.9], [0.9, 0.7]])
      for (let i = 0; i <= 400; i++) {
        sim.fingerPosition = from + ((to - from) * i) / 400;
        sim.beginBlock();
        for (let k = 0; k < 128; k++) {
          sim.tickBridgeRead();
          sim.tickComplete();
          if (Math.abs(dA.value - half) < 0.3 * half) expect(rfSm.value).toBeLessThan(0.01);
        }
        if (i > 100) {
          if (dA.value < half) near++;
          else far++;
        }
      }
    expect(Math.min(near, far)).toBeGreaterThan(100); // it did go over, and back
  });

  it("leaves the bow where the player has it", () => {
    const sim = touching(CELLO_STRINGS[0].spec);
    sim.fingerPosition = 15 / 16;
    sim.bowPosition = 15 / 16 + TOUCH_BOW_CLEARANCE;
    for (let i = 0; i < 100; i++) sim.process(block);
    expect((sim as unknown as Inside).clampedPositions()[1]).toBeCloseTo(sim.bowPosition, 9);
  });

  it.each([null, 0.9375])("is brought back to where a finger can press, also in mid-glide (to %f)", (glideTo) => {
    const state = { ...PLAYER_DEFAULTS, tool: "bow" as const, leftMode: "touch" as "touch" | "press", stringIdx: 3 };
    const hands = new Player(state, simViolin(new ViolinSim(FS, STRINGS.map((s) => s.spec), 3)));
    hands.stopFinger(glideTo === null ? 0.9375 : 0.6);
    hands.update(1 / 60);
    if (glideTo !== null) hands.stopFinger(glideTo, true);
    hands.update(1 / 60);
    state.leftMode = "press";
    for (let i = 0; i < 120; i++) hands.update(1 / 60);
    expect(state.fingerPos).toBeCloseTo(0.918, 3);
  });

  it("does nothing to the bow once it is on the nut", () => {
    const sim = touching();
    sim.fingerPosition = 0;
    for (let i = 0; i < 100; i++) sim.process(block);
    expect((sim as unknown as { tgtNearer: number }).tgtNearer).toBe(0);
  });

  it("stays where it is when the bow goes to another string, until it lifts", () => {
    const v = new ViolinSim(FS, STRINGS.map((s) => s.spec), 3);
    const left = v.strings[3] as unknown as { mirrored: boolean; rfSm: { value: number } };
    v.fingerOn = v.bowOn = true;
    v.fingerPosition = 0.9;
    v.fingerPressure = TOUCH_PRESSURE;
    v.bowPosition = 0.98;
    for (let i = 0; i < 200; i++) v.process(block);
    expect(left.mirrored).toBe(true);
    v.selectString(2);
    for (let i = 0; i < 40; i++) {
      v.process(block);
      expect(left.mirrored).toBe(true);
      expect(left.rfSm.value).toBeGreaterThan(0.5);
    }
    for (let i = 0; i < 200; i++) v.process(block);
    expect(left.mirrored).toBe(false);
  });

  it("neither rubs nor damps on its way, when it is pressed harder", () => {
    const sim = touching();
    sim.fingerPosition = 0.9;
    for (let i = 0; i < 200; i++) sim.process(block);
    const inside = sim as unknown as { hopping: boolean; halfSm: { value: number }; rfSm: { value: number } };
    sim.fingerPressure = 0.2;
    let hops = 0;
    for (let i = 0; i < 40; i++) {
      sim.process(block);
      if (!inside.hopping) continue;
      hops++;
      expect(inside.halfSm.value + inside.rfSm.value).toBeLessThan(1e-3);
    }
    expect(hops).toBeGreaterThan(0);
  });

  it("is brought back on both strings of a double stop, with the bow in reach meanwhile", () => {
    const state = { ...PLAYER_DEFAULTS, tool: "bow" as const, leftMode: "touch" as "touch" | "press", stringIdx: 2 };
    const hands = new Player(state, simViolin(new ViolinSim(FS, STRINGS.map((s) => s.spec), 2)));
    hands.doubleStop({ string: 2, position: 0.9375 }, { string: 3, position: 0.9375 });
    hands.update(1 / 60);
    state.leftMode = "press";
    hands.slideFinger(0.5, state.stringIdx); // before the next frame
    for (let i = 0; i < 120; i++) {
      expect(hands.implementMin()).toBeLessThanOrEqual(BOW_MAX);
      hands.update(1 / 60);
    }
    expect(hands.secondString!.fingerPos).toBeLessThan(0.919);
  });
});
