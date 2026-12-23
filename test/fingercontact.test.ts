import { describe, expect, it } from "vitest";
import { StringSim } from "../src/audio/dsp/StringSim";
import { ViolinSim } from "../src/audio/dsp/ViolinSim";
import { FINGER_RADIUS, STRINGS } from "../src/instrument";
import { LEFT_PRESSURE } from "../src/player/player";

const FS = 48000;
const { press: PRESS, half: HALF, touch: TOUCH } = LEFT_PRESSURE;

/** The private bits of the finger contact the tests look inside. */
interface Internals {
  halfSm: { value: number };
  pressSlow: { value: number };
  fingerVelocity(vh: number, rf: number): number;
}
const inside = (sim: StringSim): Internals => sim as unknown as Internals;

/** A string with the finger's NODE at `node`, whatever the pressure. Heard at
 * the bridge, not through the body: these tests are about what the string does,
 * and body resonances can favour the open note over the stopped one. */
function fingered(idx: number, node: number, pressure: number): StringSim {
  const sim = new StringSim(FS);
  sim.setString(STRINGS[idx].spec);
  sim.bodyMix = 0;
  sim.fingerOn = true;
  sim.fingerPosition = node - FINGER_RADIUS * pressure;
  sim.fingerPressure = pressure;
  return sim;
}

/** Render a keyboard-style stroke (150 ms ramp, +80% bite); `each` runs every
 * 128-sample block with the time in seconds. */
function bow(
  sim: StringSim,
  seconds: number,
  each?: (t: number) => void,
  { force = 0.45, speed = 0.32 } = {}
): Float32Array {
  const out = new Float32Array(Math.round(seconds * FS));
  sim.bowOn = true;
  sim.bowPosition = 0.88;
  for (let i = 0; i < out.length; i += 128) {
    const t = i / FS;
    sim.bowVelocity = speed * Math.min(1, t / 0.15);
    sim.bowForce = force * (1 + 0.8 * Math.max(0, 1 - t / 0.25));
    each?.(t);
    sim.process(out.subarray(i, Math.min(i + 128, out.length)));
  }
  return out;
}

/** Magnitude of the strongest of the first three harmonics of `f`. */
function toneAt(x: Float32Array, f: number, from: number, seconds: number): number {
  const a = Math.round(from * FS);
  const n = Math.round(seconds * FS);
  let best = 0;
  for (let h = 1; h <= 3; h++) {
    let re = 0;
    let im = 0;
    for (let i = 0; i < n; i++) {
      const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / n));
      re += w * x[a + i] * Math.cos((2 * Math.PI * h * f * i) / FS);
      im += w * x[a + i] * Math.sin((2 * Math.PI * h * f * i) / FS);
    }
    best = Math.max(best, Math.hypot(re, im));
  }
  return best;
}

/** Share of the signal that does not repeat: 1 − the best normalised
 * autocorrelation over plausible periods. ~0 for a note, large for a buzz. */
function aperiodicity(x: Float32Array, from: number, seconds: number): number {
  const a = Math.round(from * FS);
  const n = Math.round(seconds * FS);
  let best = 0;
  for (let lag = 18; lag <= 600; lag++) {
    let xy = 0;
    let xx = 0;
    let yy = 0;
    for (let i = a; i < a + n; i++) {
      xy += x[i] * x[i + lag];
      xx += x[i] * x[i];
      yy += x[i + lag] * x[i + lag];
    }
    best = Math.max(best, xy / Math.sqrt(xx * yy + 1e-30));
  }
  return 1 - best;
}

describe("half-pressed finger", () => {
  for (const [idx, s] of STRINGS.entries()) {
    it(`buzzes on the ${s.name}, between a clean touch and a clean stop`, () => {
      const at = (q: number): number => {
        const nodes = [0.28, 0.41]; // off the low harmonics' nodes
        const v = nodes.map((node) => aperiodicity(bow(fingered(idx, node, q), 0.8), 0.55, 0.15));
        return v.reduce((x, y) => x + y) / v.length;
      };
      expect(at(HALF)).toBeGreaterThan(0.1);
      expect(at(TOUCH)).toBeLessThan(0.02);
      expect(at(PRESS)).toBeLessThan(0.02);
    });
  }

  it("keeps its note and its buzz at full bow pressure (the grip follows the bow)", () => {
    // with a fixed grip a heavy bow overpowered the finger: the string slipped
    // free and sounded the open note or a harmonic, almost cleanly
    for (const [idx, s] of STRINGS.entries()) {
      for (const node of [0.28, 0.41]) {
        const x = bow(fingered(idx, node, HALF), 0.9, undefined, { force: 1.2, speed: 0.22 });
        const stopped = toneAt(x, s.spec.f0 / (1 - node), 0.5, 0.35);
        const open = toneAt(x, s.spec.f0, 0.5, 0.35);
        expect(stopped, `${s.name} at ${node}`).toBeGreaterThan(open);
        expect(aperiodicity(x, 0.55, 0.15), `${s.name} at ${node}`).toBeGreaterThan(0.1);
      }
    }
  });

  it("never engages while a finger lands, lifts or changes mode, at any frame rate", () => {
    // the app's pressure ramps (player/player.ts): 30/s down onto the string,
    // 22/s easing off, stepped once per animation frame. At halfSm = 0 the
    // junction is the plain linear damper, so note changes are unaffected.
    const ramps: Array<[number, number]> = [[0, PRESS], [0, TOUCH], [TOUCH, PRESS], [PRESS, TOUCH], [PRESS, 0]];
    for (const fps of [30, 60, 120]) {
      for (const [from, to] of ramps) {
        const sim = fingered(2, 0.28, from);
        let next = 0.3;
        let peak = 0;
        bow(sim, 0.8, (t) => {
          for (; t >= next; next += 1 / fps) {
            sim.fingerPressure += (to - sim.fingerPressure) * Math.min(1, (to > from ? 30 : 22) / fps);
            sim.fingerOn = to > 0;
          }
          peak = Math.max(peak, inside(sim).halfSm.value);
        });
        expect(peak, `${from} -> ${to} at ${fps} fps`).toBe(0);
      }
    }
    // ...whereas the same landing stopped half way does, once it is held
    const sim = fingered(2, 0.28, 0);
    bow(sim, 0.6, () => {
      sim.fingerPressure += (HALF - sim.fingerPressure) * ((30 * 128) / FS);
    });
    expect(inside(sim).halfSm.value).toBeGreaterThan(0.95);
  });

  it("stays off a string the hand has left, whose finger relaxes through the zone", () => {
    for (const pressure of [PRESS, HALF]) {
      const violin = new ViolinSim(FS, STRINGS.map((x) => x.spec), 2);
      violin.fingerOn = true;
      violin.fingerPosition = 0.28 - FINGER_RADIUS * pressure;
      violin.fingerPressure = pressure;
      violin.bowOn = true;
      violin.bowVelocity = 0.2;
      violin.bowForce = 0.45;
      const block = new Float32Array(128);
      for (let i = 0; i < 200; i++) violin.process(block);
      violin.selectString(1);
      const left = inside(violin.strings[2]);
      for (let i = 0; i < 10; i++) violin.process(block); // let a half-press fade out
      let peak = 0;
      for (let i = 0; i < 180; i++) {
        violin.process(block);
        peak = Math.max(peak, left.halfSm.value);
      }
      expect(peak).toBeLessThan(1e-3);
    }
  });

  it("comes to rest at exactly zero after a lift", () => {
    // see MODEL_NOTES "Silence is exactly zero"; test/denormals.test.ts is too
    // short to catch the slow pressure average
    const sim = fingered(2, 0.28, HALF);
    bow(sim, 0.4);
    expect(inside(sim).halfSm.value).toBeGreaterThan(0.9);
    sim.fingerOn = false;
    bow(sim, 3.5);
    expect(inside(sim).halfSm.value).toBe(0);
    expect(inside(sim).pressSlow.value).toBe(0);
  });

  it("is passive: the finger only ever takes energy out", () => {
    // force on the finger is 2(vh − v), so power in = 2v(vh − v) >= 0 exactly
    // when v lies between 0 and vh
    const sim = fingered(2, 0.28, HALF);
    bow(sim, 0.4);
    for (let i = 0; i < 20000; i++) {
      const vh = 4 * (Math.random() - 0.5);
      const v = inside(sim).fingerVelocity(vh, 300 * Math.random());
      expect(v * vh).toBeGreaterThanOrEqual(0);
      expect(Math.abs(v)).toBeLessThanOrEqual(Math.abs(vh));
    }
  });

  it("stays finite and bounded under wild fingering", () => {
    const sim = fingered(0, 0.28, HALF);
    let peak = 0;
    let block = 0;
    const out = bow(sim, 4, () => {
      if (block++ % 4 === 0) {
        sim.fingerPosition = Math.random();
        sim.fingerPressure = block % 800 < 400 ? HALF : Math.random();
        sim.bowPosition = Math.random();
        if (Math.random() < 0.05) sim.pluck(1.4, 0.02);
      }
      peak = Math.max(peak, sim.amplitude());
    });
    expect(out.every(Number.isFinite)).toBe(true);
    expect(peak).toBeLessThan(2);
  });
});
