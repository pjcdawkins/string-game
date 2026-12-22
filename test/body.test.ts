import { describe, expect, it } from "vitest";
import { ModalBank } from "../src/audio/dsp/ModalBank";
import { BRIDGE_ADMITTANCE, CLASSIC_BODY, MEASURED_BODY } from "../src/audio/dsp/bodyModes";
import type { BodyModel } from "../src/audio/dsp/bodyModes";
import { BiquadBP } from "../src/audio/dsp/filters";
import { ViolinSim } from "../src/audio/dsp/ViolinSim";
import { STRINGS } from "../src/state";

const FS = 48000;
const SPECS = STRINGS.map((s) => s.spec);

/** Deterministic white noise in [-1, 1). */
function noise(n: number): Float64Array {
  let s = 12345;
  return Float64Array.from({ length: n }, () => {
    s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff;
    return s / 0x40000000 - 1;
  });
}

function rms(x: ArrayLike<number>): number {
  let acc = 0;
  for (let i = 0; i < x.length; i++) acc += x[i] * x[i];
  return Math.sqrt(acc / x.length);
}

function bow(v: ViolinSim, seconds: number, force = 0.4): Float32Array {
  v.bowOn = true;
  v.bowForce = force;
  v.bowPosition = 0.88;
  const out = new Float32Array(Math.round((seconds * FS) / 128) * 128);
  for (let i = 0; i < out.length; i += 128) {
    v.bowVelocity = 0.2 * Math.min(1, i / FS / 0.15);
    v.process(out.subarray(i, i + 128));
  }
  return out;
}

/** Autocorrelation pitch of the last ~0.2 s, searched within ±`span` of f0. */
function pitchNear(x: Float32Array, f0: number, span = 0.45): number {
  const n = 8192;
  const lo = Math.floor(FS / (f0 * (1 + span)));
  const hi = Math.ceil(FS / (f0 * (1 - span)));
  const a = x.length - n - hi - 1;
  const r: number[] = [];
  let best = lo + 1;
  for (let t = lo; t <= hi; t++) {
    let s = 0;
    for (let i = 0; i < n; i++) s += x[a + i] * x[a + i + t];
    r[t] = s;
    if (t > lo && t < hi && s > r[best]) best = t;
  }
  const [p, q, w] = [r[best - 1], r[best], r[best + 1]];
  return FS / (best + (p - w) / (2 * (p - 2 * q + w)));
}

describe("ModalBank", () => {
  it("equals the same modes run as separate biquads", () => {
    const bank = new ModalBank(MEASURED_BODY.modes, FS);
    const singles = MEASURED_BODY.modes.map(([f, q, g]) => {
      const b = new BiquadBP();
      b.set(f, q, g, FS);
      return b;
    });
    for (const x of noise(4000)) {
      const want = singles.reduce((s, b) => s + b.process(x), 0);
      expect(Math.abs(bank.process(x) - want)).toBeLessThan(1e-9);
    }
  });

  it("splits its next output into memory plus direct gain times input", () => {
    const bank = new ModalBank(BRIDGE_ADMITTANCE, FS);
    for (const x of noise(500)) {
      const predicted = bank.memory() + bank.direct * x;
      expect(bank.process(x)).toBeCloseTo(predicted, 10);
    }
  });

  it("goes to exact zero in silence instead of lingering in denormals", () => {
    const bank = new ModalBank(MEASURED_BODY.modes, FS);
    bank.process(1);
    let y = 1;
    for (let i = 0; i < 20 * FS; i++) {
      y = bank.process(5e-324); // what a decayed DC blocker feeds it for ever
      if (i % 512 === 0) bank.flush();
    }
    expect(y).toBe(0);
  });
});

describe("measured body", () => {
  it("is stable and finite at the sample rates browsers use", () => {
    for (const fs of [44100, 48000, 96000]) {
      const bank = new ModalBank(MEASURED_BODY.modes, fs);
      bank.process(1);
      let tail = 0;
      for (let i = 1; i < fs; i++) {
        const y = bank.process(0);
        if (i > 0.9 * fs) tail = Math.max(tail, Math.abs(y));
      }
      expect(tail).toBeLessThan(1e-9);
    }
  });

  it("has a passive bridge admittance: it never returns net energy", () => {
    expect(BRIDGE_ADMITTANCE.every(([, , g]) => g > 0)).toBe(true);
    const bank = new ModalBank(BRIDGE_ADMITTANCE, FS);
    let energy = 0;
    // noise, then silence, then a reversed burst: force x velocity, summed
    for (const f of [...noise(5000), ...new Float64Array(3000), ...noise(5000).reverse()]) {
      energy += f * bank.process(f);
      expect(energy).toBeGreaterThanOrEqual(0);
    }
  });

  it("is as loud as the body it replaced, and the output stage does not distort it", () => {
    const level = (body: BodyModel) => {
      const notes = [0, 1, 2, 3].map((k) => bow(new ViolinSim(FS, SPECS, k, body), 0.8).subarray(0.3 * FS));
      return notes.reduce((s, x) => s + 20 * Math.log10(rms(x)), 0) / 4;
    };
    const [classic, measured] = [level(CLASSIC_BODY), level(MEASURED_BODY)];
    expect(Math.abs(measured - classic)).toBeLessThan(2.5);
    // a loud open A, the resonance peak of this body: the saturator's bend,
    // against the same note rendered too quietly to reach it
    const loud = (gain: number) => {
      const random = Math.random;
      let s = 1;
      Math.random = () => (s = (s * 48271) % 2147483647) / 2147483647;
      const v = new ViolinSim(FS, SPECS, 2);
      v.masterGain *= gain;
      const x = bow(v, 0.8, 0.5).subarray(0.3 * FS);
      Math.random = random;
      return x;
    };
    const [x, y] = [loud(0.02), loud(1)];
    const dot = (a: Float32Array, b: Float32Array) => a.reduce((acc, q, i) => acc + q * b[i], 0);
    const share = 1 - dot(x, y) ** 2 / (dot(x, x) * dot(y, y));
    expect(10 * Math.log10(share)).toBeLessThan(-25); // it was -15 with a 0.72 ceiling
  });
});

describe("bodyCoupling (experimental, off by default)", () => {
  it("is off by default", () => {
    expect(new ViolinSim(FS, SPECS).bodyCoupling).toBe(0);
  });

  it("stays bounded under a crushing bow and then only loses energy", () => {
    for (const c of [1, 4]) {
      const v = new ViolinSim(FS, SPECS, 0);
      v.bodyCoupling = c;
      const loud = bow(v, 1.5, 1.4);
      expect(loud.every(Number.isFinite)).toBe(true);
      v.bowOn = false;
      const buf = new Float32Array(FS / 2);
      const total = () => v.stringAmplitudes().reduce((s, a) => s + a * a, 0);
      let last = Infinity;
      for (let i = 0; i < 6; i++) {
        v.process(buf);
        expect(total()).toBeLessThan(last);
        last = total();
      }
    }
  });

  it("keeps bowed open strings within 5 cents at a quarter of the measured mobility", () => {
    SPECS.forEach((spec, k) => {
      const v = new ViolinSim(FS, SPECS, k);
      v.bodyCoupling = 0.25;
      v.bodyMix = 0;
      const cents = 1200 * Math.log2(pitchNear(bow(v, 1), spec.f0) / spec.f0);
      expect(Math.abs(cents)).toBeLessThan(5);
    });
  });

  it("damps the open A, which sits on this violin's B1- mode", () => {
    const ring = (c: number) => {
      const v = new ViolinSim(FS, SPECS, 2);
      v.bodyCoupling = c;
      v.pluck(0.5, 0.02, 0); // in the bowing plane: the body cannot damp the other
      v.process(new Float32Array(0.4 * FS));
      return v.strings[2].amplitude();
    };
    expect(ring(1)).toBeLessThan(0.3 * ring(0));
  });

  it("lets opposite string forces cancel before they reach the body", () => {
    // feed the junction directly: two strings whose waves are in inverse
    // proportion to the impedances ViolinSim gives them (0.343 and 0.234)
    const play = (waves: number[]) => {
      const v = new ViolinSim(FS, SPECS.slice(0, 2), 0);
      v.bodyCoupling = 0.5;
      let t = 0;
      v.strings.forEach((s, k) => {
        s.tickBridgeRead = () => (k === 0 ? t++ : 0);
        const wave = { get: () => waves[k] * Math.sin(0.06 * t) };
        Object.defineProperties(s, { bridgeWave: wave, bridgeForce: wave });
      });
      const out = new Float32Array(4800);
      v.process(out);
      return rms(out);
    };
    expect(play([0.234, 0])).toBeGreaterThan(0.01);
    expect(play([0.234, -0.343])).toBeLessThan(1e-6);
  });

  it("does not replay an old bridge state when switched off and on again", () => {
    const v = new ViolinSim(FS, SPECS, 2);
    v.bodyCoupling = 1;
    bow(v, 0.5);
    v.bowOn = false;
    v.bodyCoupling = 0;
    const buf = new Float32Array(FS);
    v.process(buf);
    for (const s of v.strings) s.reset(); // the strings are silent...
    v.process(buf);
    v.bodyCoupling = 1;
    v.process(buf);
    expect(v.stringAmplitudes().every((a) => a < 1e-9)).toBe(true); // ...and stay so
  });

  it("only loses energy after a pluck in any direction, the second one included", () => {
    for (const angle of [0, Math.PI / 4, Math.PI / 2]) {
      for (const c of [1, 4]) {
        const v = new ViolinSim(FS, SPECS, 0);
        v.bodyCoupling = c;
        v.pluck(1, 0.02, angle);
        const buf = new Float32Array(FS / 4);
        v.process(buf);
        const total = () => v.stringAmplitudes().reduce((s, a) => s + a * a, 0);
        let last = total();
        expect(last).toBeGreaterThan(0);
        for (let i = 0; i < 8; i++) {
          v.process(buf);
          expect(total()).toBeLessThan(last);
          last = total();
        }
      }
    }
  });
});

describe("the second polarisation and the body", () => {
  it("sounds through the measured body, coupled or not, at its 0.3 share", () => {
    const play = (angle: number, c: number) => {
      const v = new ViolinSim(FS, SPECS, 0);
      v.bodyCoupling = c;
      v.masterGain = 0.05; // well below the saturator: levels compare directly
      v.pluck(0.5, 0.16, angle);
      const out = new Float32Array(0.1 * FS);
      v.process(out);
      return rms(out);
    };
    for (const c of [0, 0.25]) {
      // before the decays part ways, straight at the instrument is the same
      // note at the second direction's body gain
      const ratio = play(Math.PI / 2, c) / play(0, c);
      expect(ratio).toBeGreaterThan(0.25);
      expect(ratio).toBeLessThan(0.45);
    }
  });
});
