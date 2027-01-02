import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { StringSim } from "../src/audio/dsp/StringSim";
import { HARMONIC_NODES, HIGHEST_HARMONIC, heldFreq, lowestNodeMode } from "../src/harmonics";
import { nodeTargets, snapPosition } from "../src/input/snap";
import { CELLO_STRINGS, STRINGS, TOUCH_PRESSURE } from "../src/instrument";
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
