import { afterEach, describe, expect, it, vi } from "vitest";
import { StringSim } from "../src/audio/dsp/StringSim";
import { ViolinSim } from "../src/audio/dsp/ViolinSim";
import { LEVEL_ANGLE, readPull, STEEPEST_ANGLE } from "../src/player/pluck";
import { STRINGS } from "../src/instrument";

const FS = 48000;
const PIZZ = 0.16;
const G = STRINGS[0].spec;

function violin(polarisation: number | undefined, played = 0): ViolinSim {
  return new ViolinSim(FS, STRINGS.map((s) => ({ ...s.spec, polarisation })), played);
}

function render(sim: ViolinSim | StringSim, seconds: number): Float32Array {
  const out = new Float32Array(Math.round(seconds * FS));
  for (let i = 0; i < out.length; i += 128) sim.process(out.subarray(i, Math.min(i + 128, out.length)));
  return out;
}

function plucked(polarisation: number, seconds: number): Float32Array {
  const v = violin(polarisation);
  v.bowPosition = 0.85;
  v.pluck(0.5, PIZZ);
  return render(v, seconds);
}

/** Complex amplitude at frequency f in a 0.25 s Hann window centred on t. */
function partial(buf: Float32Array, f: number, t: number): { db: number; phase: number } {
  const n = Math.round(0.25 * FS);
  const a = Math.round(t * FS) - (n >> 1);
  let re = 0;
  let im = 0;
  for (let i = 0; i < n; i++) {
    const w = 1 - Math.cos((2 * Math.PI * (i + 0.5)) / n);
    const ph = (2 * Math.PI * f * (a + i)) / FS;
    re += buf[a + i] * w * Math.cos(ph);
    im -= buf[a + i] * w * Math.sin(ph);
  }
  return { db: 20 * Math.log10(Math.hypot(re, im) / n + 1e-15), phase: Math.atan2(im, re) };
}

/** Amplitude decay rate (1/s) of a partial between two times. */
function decayRate(buf: Float32Array, f: number, t0: number, t1: number): number {
  return (partial(buf, f, t0).db - partial(buf, f, t1).db) / (8.686 * (t1 - t0));
}

/** The bow's force noise is random; replay the same noise for both runs. */
function seedNoise(): void {
  let x = 12345;
  vi.spyOn(Math, "random").mockImplementation(() => {
    x = (x * 1103515245 + 12345) % 2147483648;
    return x / 2147483648;
  });
}

/** Ramped stroke with a finger landing and a bow change. */
function bow(v: ViolinSim): Float32Array {
  const out = new Float32Array(FS);
  v.bowOn = true;
  v.bowForce = 0.45;
  for (let i = 0; i < out.length; i += 128) {
    const t = i / FS;
    v.bowVelocity = Math.min(1, t / 0.15) * (t > 0.7 ? -0.22 : 0.22);
    v.fingerOn = t > 0.4;
    v.fingerPosition = 0.2;
    v.fingerPressure = 1;
    v.process(out.subarray(i, Math.min(i + 128, out.length)));
  }
  return out;
}

describe("second polarisation (two-stage pluck decay)", () => {
  afterEach(() => vi.restoreAllMocks());

  it("amount 0 is the single-direction string (same as omitting it)", () => {
    const run = (amount: number | undefined): Float32Array => {
      seedNoise();
      const v = violin(amount);
      v.pluck(0.5, PIZZ);
      render(v, 0.2);
      return bow(v);
    };
    expect(run(0)).toEqual(run(undefined));
  });

  it("leaves bowing sample-for-sample unchanged at full amount", () => {
    const run = (amount: number): Float32Array => {
      seedNoise();
      return bow(violin(amount));
    };
    expect(run(1)).toEqual(run(0));
  });

  it("decays in two stages where one direction alone decays in one", () => {
    const one = plucked(0, 5);
    const two = plucked(1, 5);
    // higher partials fade mostly inside the string, which is the same in both directions
    for (const n of [1, 2]) {
      const f = n * G.f0;
      expect(decayRate(one, f, 3, 4) / decayRate(one, f, 0.2, 0.8)).toBeGreaterThan(0.85);
      expect(decayRate(two, f, 3, 4) / decayRate(two, f, 0.2, 0.8)).toBeLessThan(0.75 + 0.06 * n);
      // a quiet aftersound, not a louder pluck
      expect(Math.abs(partial(two, f, 0.15).db - partial(one, f, 0.15).db)).toBeLessThan(1.5);
      expect(partial(two, f, 3).db - partial(one, f, 3).db).toBeGreaterThan(4);
    }
  });

  it("stays in tune and does not beat", () => {
    const one = plucked(0, 4);
    const two = plucked(1, 4);
    for (const n of [1, 2, 3, 4, 5]) {
      const f = n * G.f0;
      // phase drift between the two renders over 0.4 s, as cents
      const drift = (t: number): number => partial(two, f, t).phase - partial(one, f, t).phase;
      let d = drift(0.8) - drift(0.4);
      d -= 2 * Math.PI * Math.round(d / (2 * Math.PI));
      const cents = 1200 * Math.log2(1 + d / (2 * Math.PI * 0.4) / f);
      expect(Math.abs(cents)).toBeLessThan(0.3);
      // the envelope only ever falls
      let prev = Infinity;
      for (let t = 0.2; t < 3.8; t += 0.1) {
        const db = partial(two, f, t).db;
        if (db < -120) break; // rounding noise from here on
        expect(db).toBeLessThan(prev + 0.05);
        prev = db;
      }
    }
  });

  it("a steeper pull starts softer and lingers longer", () => {
    const run = (angle: number): Float32Array => {
      const v = violin(1);
      v.bowPosition = 0.85;
      v.pluck(0.5, PIZZ, angle);
      return render(v, 3.5);
    };
    const level = run(LEVEL_ANGLE);
    const steep = run(STEEPEST_ANGLE);
    expect(partial(steep, G.f0, 0.15).db).toBeLessThan(partial(level, G.f0, 0.15).db - 1);
    expect(partial(steep, G.f0, 3).db).toBeGreaterThan(partial(level, G.f0, 3).db + 1);
  });

  it("an angled pluck still wakes the other strings", () => {
    // open A: D and E share partials with it
    const woken = (amount: number): number[] => {
      const v = violin(amount, 2);
      v.bowPosition = 0.85;
      v.pluck(0.5, PIZZ);
      render(v, 0.5);
      return [v.strings[1].amplitude(), v.strings[3].amplitude()];
    };
    const before = woken(0);
    woken(1).forEach((a, i) => {
      expect(a).toBeGreaterThan(0.8 * before[i]);
      expect(a).toBeLessThan(1.25 * before[i]);
    });
  });

  it("is passive: repeated hard plucks through every contact stay bounded and die away", () => {
    const v = violin(1);
    for (let i = 0; i < 24; i++) {
      v.selectString(i % 4);
      v.bowPosition = 0.6 + 0.39 * ((i * 7) % 10) / 10;
      v.fingerOn = i % 3 !== 0;
      v.fingerPosition = ((i * 3) % 8) / 10;
      v.fingerPressure = i % 3 === 1 ? 1 : 0.12;
      v.pluck(1.5, 0.006);
      render(v, 0.05);
      for (const s of v.strings) expect(s.amplitude()).toBeLessThan(5);
    }
    v.fingerOn = false;
    const tail = render(v, 12);
    expect(tail.every(Number.isFinite)).toBe(true);
    for (const s of v.strings) expect(s.amplitude()).toBeLessThan(1e-3);
  });

  it("a bow landing on the string stops the aftersound", () => {
    // force without speed: the friction junction holds the main direction
    // still and the clamp damps the second, so both must die for this to pass
    const ring = (land: boolean): number => {
      const s = new StringSim(FS);
      s.setString({ ...G, polarisation: 1 });
      s.pluck(0.5, PIZZ);
      render(s, 1);
      s.bowOn = land;
      s.bowForce = 0.45;
      render(s, 0.5);
      return s.amplitude();
    };
    expect(ring(true)).toBeLessThan(0.05 * ring(false));
  });
});

describe("reading a pluck from its pull", () => {
  const MAX = 0.18;

  it("length is the bend and slope is the angle", () => {
    const level = readPull(0.1, 0, MAX);
    expect(level.bend).toBeCloseTo(0.1);
    expect(level.angle).toBeCloseTo(LEVEL_ANGLE);
    expect(readPull(0, 0.1, MAX).angle).toBeCloseTo(STEEPEST_ANGLE);
    // a diagonal pull is not weaker than a level one of the same length
    expect(readPull(0.06, 0.08, MAX).bend).toBeCloseTo(0.1);
  });

  it("has no dead zone, and up/down and left/right are the same", () => {
    const slight = readPull(0.1, 0.002, MAX).angle;
    expect(slight).toBeGreaterThan(LEVEL_ANGLE);
    expect(readPull(0.1, -0.002, MAX).angle).toBe(slight);
    expect(readPull(-0.1, 0.002, MAX).angle).toBe(slight);
  });

  it("a long pull is held to the maximum bend without changing its angle", () => {
    const short = readPull(0.03, 0.04, MAX);
    const long = readPull(0.6, 0.8, MAX);
    expect(long.bend).toBeCloseTo(MAX);
    expect(long.angle).toBeCloseTo(short.angle);
    expect(long.along / long.dx).toBeCloseTo(4 / 3);
  });
});
