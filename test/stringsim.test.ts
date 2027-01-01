import { describe, expect, it, vi } from "vitest";
import { StringSim } from "../src/audio/dsp/StringSim";
import type { StringSpec } from "../src/audio/dsp/StringSim";
import { CELLO_STRINGS, FINGER_RADIUS, STRINGS } from "../src/instrument";

const FS = 48000;

/** A middling implement for the tests: the span over which the string leaves
 * it, as a fraction of the vibrating length (see StringSim.pluck). Sharp
 * enough to excite a full harmonic series, well short of the fingertip's. */
const PLUCK_CONTACT = 0.02;

function render(sim: StringSim, seconds: number): Float32Array {
  const out = new Float32Array(Math.round(seconds * FS));
  for (let i = 0; i < out.length; i += 128) {
    sim.process(out.subarray(i, Math.min(i + 128, out.length)));
  }
  return out;
}

function rms(buf: Float32Array, from: number, to: number): number {
  const a = Math.round(from * FS);
  const b = Math.round(to * FS);
  let acc = 0;
  for (let i = a; i < b; i++) acc += buf[i] * buf[i];
  return Math.sqrt(acc / (b - a));
}

/** Autocorrelation pitch estimate with parabolic interpolation. */
function estimatePitch(buf: Float32Array, from: number, to: number): number {
  const a = Math.round(from * FS);
  const n = Math.round(to * FS) - a;
  const x = buf.subarray(a, a + n);
  const maxLag = Math.floor(FS / 50);
  const minLag = Math.floor(FS / 2000);
  let bestLag = -1;
  let bestVal = -Infinity;
  const r0 = autocorr(x, 0);
  for (let lag = minLag; lag <= maxLag; lag++) {
    const r = autocorr(x, lag);
    if (r > bestVal) {
      bestVal = r;
      bestLag = lag;
    }
  }
  if (bestLag <= 0 || bestVal < 0.2 * r0) return 0;
  // refine with neighbours
  const rm = autocorr(x, bestLag - 1);
  const rp = autocorr(x, bestLag + 1);
  const denom = rm - 2 * bestVal + rp;
  const shift = denom !== 0 ? (0.5 * (rm - rp)) / denom : 0;
  return FS / (bestLag + shift);
}

/** Magnitude at a single frequency over a Hann-windowed slice. */
function goertzel(buf: Float32Array, f: number, from: number, to: number): number {
  const a = Math.round(from * FS);
  const b = Math.min(buf.length, Math.round(to * FS));
  const n = b - a;
  let re = 0;
  let im = 0;
  for (let i = 0; i < n; i++) {
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / n));
    const ph = (2 * Math.PI * f * i) / FS;
    re += buf[a + i] * w * Math.cos(ph);
    im += buf[a + i] * w * Math.sin(ph);
  }
  return (2 * Math.sqrt(re * re + im * im)) / n;
}

function autocorr(x: Float32Array, lag: number): number {
  let acc = 0;
  for (let i = 0; i + lag < x.length; i++) acc += x[i] * x[i + lag];
  return acc;
}

function expectNoNaN(buf: Float32Array): void {
  for (let i = 0; i < buf.length; i++) {
    if (!Number.isFinite(buf[i])) throw new Error(`non-finite sample at ${i}: ${buf[i]}`);
  }
}

describe("StringSim", () => {
  it("plucked open string sounds at f0", () => {
    const sim = new StringSim(FS);
    sim.setString({ f0: 220, darkness: 0.3, loss: 0.3, stiffness: 0.1, nonlinearity: 0 });
    sim.bowPosition = 0.85;
    sim.pluck(0.6, PLUCK_CONTACT);
    const out = render(sim, 0.8);
    expectNoNaN(out);
    const f = estimatePitch(out, 0.2, 0.6);
    expect(f).toBeGreaterThan(220 * 0.98);
    expect(f).toBeLessThan(220 * 1.02);
  });

  it("low-string pluck is boosted to at least match a high string (loudness tilt)", () => {
    // a low pizz carries as much energy as a high one but reads far quieter to
    // the ear; the low-frequency tilt lifts it so raw levels favour the low
    // string. Same force, same darkness/loss — only f0 differs.
    const base = { darkness: 0.3, loss: 0.3, stiffness: 0.1, nonlinearity: 0 };
    const low = new StringSim(FS);
    low.setString({ ...base, f0: 196 }); // open G
    low.bowPosition = 0.85;
    low.pluck(0.6, PLUCK_CONTACT);
    const lowRms = rms(render(low, 0.4), 0.02, 0.2);

    const high = new StringSim(FS);
    high.setString({ ...base, f0: 659 }); // open E (the tilt's anchor: no boost)
    high.bowPosition = 0.85;
    high.pluck(0.6, PLUCK_CONTACT);
    const highRms = rms(render(high, 0.4), 0.02, 0.2);

    expect(lowRms).toBeGreaterThan(highRms);
  });

  it("the pluck point combs the harmonics out (a released triangle, not a pulse)", () => {
    // The defining signature of a displacement release: the string starts as a
    // triangle with its apex at the contact point, so mode n is excited in
    // proportion to sin(n·pi·beta) and every mode with a node AT the contact
    // point gets nothing. Plucked dead centre that silences the whole even
    // series; plucked at a quarter, every fourth partial. No force pulse
    // injected at a point can do this — it is the initial shape that does it.
    const harmonics = (pos: number, ns: number[]): number[] => {
      const sim = new StringSim(FS);
      sim.setString({ f0: 220, darkness: 0.3, loss: 0.3, stiffness: 0.1, nonlinearity: 0 });
      sim.bodyMix = 0; // the raw string, with no body resonance filling holes in
      sim.bowPosition = pos;
      sim.pluck(0.12, 0.004); // gentle and sharp: no saturation, full series
      const out = render(sim, 0.5);
      expectNoNaN(out);
      return ns.map((n) => goertzel(out, n * 220, 0.02, 0.25));
    };

    // dead centre: the even partials should be far below their odd neighbours
    const mid = harmonics(0.5, [1, 2, 3, 4, 5, 6]);
    for (const even of [1, 3, 5]) {
      expect(mid[even]).toBeLessThan(0.05 * mid[0]); // >26 dB below the fundamental
      expect(mid[even]).toBeLessThan(0.12 * mid[even - 1]); // and below its neighbour
    }

    // at a quarter of the way from the bridge, every 4th partial drops out
    const quarter = harmonics(0.75, [1, 2, 3, 4, 5, 6, 7, 8]);
    expect(quarter[3]).toBeLessThan(0.1 * quarter[0]); // H4
    expect(quarter[7]).toBeLessThan(0.1 * quarter[0]); // H8
    expect(quarter[1]).toBeGreaterThan(0.3 * quarter[0]); // H2 survives
  });

  it("a softer implement rolls the top off and leaves the fundamental alone", () => {
    // The implement is a LENGTH — the span over which the string leaves it —
    // rounding the triangle's apex, which lowpasses the released shape. The
    // force pulse this replaced set the implement by DURATION instead, i.e. by
    // bandwidth measured in PERIODS, and its soft setting put the first null
    // at 1.33·f0: below the second harmonic, leaving a sine. A width cannot do
    // that. It is a fraction of the string, so its first null sits at harmonic
    // 2/width and even rounding over the WHOLE string only reaches H2 — the
    // fundamental is structurally out of reach.
    //
    // Measured at a pluck point whose own comb null (~H10) is clear of the
    // range, so what is left is the implement's transfer alone.
    const harmonics = (contact: number): number[] => {
      const sim = new StringSim(FS);
      sim.setString({ f0: 220, darkness: 0.3, loss: 0.3, stiffness: 0.1, nonlinearity: 0 });
      sim.bodyMix = 0;
      sim.bowPosition = 0.9;
      sim.pluck(0.12, contact);
      const out = render(sim, 0.5);
      expectNoNaN(out);
      return [1, 2, 3, 4, 5, 6, 7, 8].map((n) => goertzel(out, n * 220, 0.02, 0.25));
    };
    const sharp = harmonics(0.004); // a hard plectrum: near-ideal corner
    const soft = harmonics(0.16); // the fingertip
    const ratio = soft.map((m, i) => m / sharp[i]);

    // the fundamental comes through untouched...
    expect(ratio[0]).toBeGreaterThan(0.95);
    // ...and above it the transfer falls away monotonically — a roll-off, not
    // a notch: every partial is attenuated at least as much as the one below
    for (let n = 1; n < ratio.length; n++) expect(ratio[n]).toBeLessThan(ratio[n - 1]);
    expect(ratio[7]).toBeLessThan(0.3); // and by H8 it has genuinely bitten

    const centroid = (h: number[]) =>
      h.reduce((a, m, i) => a + (i + 1) * m, 0) / h.reduce((a, m) => a + m, 0);
    expect(centroid(soft)).toBeLessThan(centroid(sharp));
  });

  it("a tighter string plucked with the same pull speaks louder", () => {
    // a pluck is displacement-controlled: the same bend on a tighter string
    // resolves into a proportionally bigger bridge force (PLUCK_TENSION_TILT).
    // Bowing is force-controlled and gets no such term.
    const base = {
      f0: 220,
      darkness: 0.3,
      loss: 0.3,
      stiffness: 0.1,
      nonlinearity: 0,
    };
    const level = (tension: number | undefined): number => {
      const sim = new StringSim(FS);
      sim.setString({ ...base, tension });
      sim.bowPosition = 0.85;
      sim.pluck(0.5, PLUCK_CONTACT);
      const out = render(sim, 0.4);
      expectNoNaN(out);
      return rms(out, 0, 0.2);
    };
    const slack = level(undefined); // omitted => the model's reference tension
    const unit = level(1);
    const tight = level(2);
    expect(unit).toBeCloseTo(slack, 6); // an omitted tension is tension 1
    // ~+6 dB for double the tension, less the output stage's gentle saturation
    expect(tight).toBeGreaterThan(slack * 1.7);
    expect(tight).toBeLessThan(slack * 2.05);
  });

  it("pluck decays over time", () => {
    const sim = new StringSim(FS);
    sim.setString({ f0: 220, darkness: 0.3, loss: 0.5, stiffness: 0.1, nonlinearity: 0 });
    sim.pluck(0.6, PLUCK_CONTACT);
    const out = render(sim, 1.6);
    const early = rms(out, 0.05, 0.25);
    const late = rms(out, 1.3, 1.5);
    expect(early).toBeGreaterThan(0.005);
    expect(late).toBeLessThan(early * 0.5);
  });

  it("bowing sustains a tone at f0 (Helmholtz regime)", () => {
    const sim = new StringSim(FS);
    sim.setString({ f0: 220, darkness: 0.3, loss: 0.3, stiffness: 0.1, nonlinearity: 0 });
    sim.bowOn = true;
    sim.bowVelocity = 0.2;
    sim.bowForce = 0.5;
    sim.bowPosition = 0.88;
    const out = render(sim, 1.5);
    expectNoNaN(out);
    const mid = rms(out, 0.6, 0.9);
    const late = rms(out, 1.2, 1.5);
    expect(mid).toBeGreaterThan(0.01); // actually sounding
    expect(late).toBeGreaterThan(mid * 0.5); // sustained, not dying away
    const f = estimatePitch(out, 0.8, 1.4);
    expect(f).toBeGreaterThan(220 * 0.97);
    expect(f).toBeLessThan(220 * 1.03);
  });

  it("firm finger stop raises pitch to f0 / (1 - position)", () => {
    const sim = new StringSim(FS);
    sim.setString({ f0: 220, darkness: 0.3, loss: 0.3, stiffness: 0.1, nonlinearity: 0 });
    sim.fingerOn = true;
    // centre the fingertip so its bridge-side edge (the node) lands a quarter of
    // the string from the nut -> perfect fourth
    sim.fingerPosition = 0.25 - FINGER_RADIUS;
    sim.fingerPressure = 1;
    sim.bowOn = true;
    sim.bowVelocity = 0.2;
    sim.bowForce = 0.5;
    sim.bowPosition = 0.88;
    const out = render(sim, 1.4);
    expectNoNaN(out);
    const expected = 220 / 0.75; // 293.3 Hz
    const f = estimatePitch(out, 0.7, 1.3);
    expect(f).toBeGreaterThan(expected * 0.97);
    expect(f).toBeLessThan(expected * 1.03);
  });

  it("a firm finger at the nut sounds the open string, not sharp", () => {
    // regression: dragging a pressed finger up onto the nut should release
    // into the fully open string (f0), not terminate a hair short and play
    // slightly sharp
    const sim = new StringSim(FS);
    sim.setString({ f0: 220, darkness: 0.3, loss: 0.3, stiffness: 0.1, nonlinearity: 0 });
    sim.fingerOn = true;
    sim.fingerPosition = -FINGER_RADIUS; // fingertip slid up onto the nut -> open string
    sim.fingerPressure = 1;
    sim.bowOn = true;
    sim.bowVelocity = 0.2;
    sim.bowForce = 0.5;
    sim.bowPosition = 0.88;
    const out = render(sim, 1.4);
    expectNoNaN(out);
    const f = estimatePitch(out, 0.7, 1.3);
    expect(f).toBeGreaterThan(220 * 0.99);
    expect(f).toBeLessThan(220 * 1.01);
  });

  it("a stop dragged past the fingerboard end keeps raising the pitch", () => {
    // regression: the terminating node used to be clamped at 0.85 (~the board's
    // end), so dragging a firm stop on toward the bridge froze the pitch. A real
    // string keeps climbing up here. The pitch is well above the autocorrelation
    // estimator's ceiling, so assert on the fundamental implied by the speaking
    // length (getState().freq = f0 / (1 - node) for a firm stop) — the quantity
    // the old clamp pinned — while still checking the string genuinely sounds.
    const soundAtNode = (node: number): { freq: number; rms: number } => {
      const sim = new StringSim(FS);
      sim.setString({ f0: 196, darkness: 0.45, loss: 0.35, stiffness: 0.25, nonlinearity: 0 });
      sim.fingerOn = true;
      sim.fingerPosition = node - FINGER_RADIUS;
      sim.fingerPressure = 1;
      sim.bowOn = true;
      sim.bowVelocity = 0.2;
      sim.bowForce = 0.55;
      sim.bowPosition = 0.96;
      const out = render(sim, 0.8);
      expectNoNaN(out);
      return { freq: sim.getState().freq, rms: rms(out, 0.4, 0.75) };
    };
    const atCap = soundAtNode(0.85); // the old ceiling
    const beyond = soundAtNode(0.92); // well past the board's end
    // f0/(1-node): 196/0.15 ≈ 1307 Hz at the cap, 196/0.08 ≈ 2450 Hz past it
    expect(atCap.freq).toBeGreaterThan((196 / 0.15) * 0.95);
    expect(atCap.freq).toBeLessThan((196 / 0.15) * 1.05);
    expect(beyond.freq).toBeGreaterThan(atCap.freq * 1.3); // pitch really climbs
    expect(beyond.rms).toBeGreaterThan(0.01); // and still sounds up there
  });

  it("light touch at the midpoint produces the octave harmonic", () => {
    const sim = new StringSim(FS);
    sim.setString({ f0: 220, darkness: 0.25, loss: 0.3, stiffness: 0.05, nonlinearity: 0 });
    sim.fingerOn = true;
    // a light touch damps under the finger's *middle* (unlike a firm stop,
    // which speaks from the patch edge), so centre the fingertip on the node
    sim.fingerPosition = 0.5;
    sim.fingerPressure = 0.12; // light harmonic touch
    sim.bowPosition = 0.88;
    sim.pluck(0.7, PLUCK_CONTACT);
    const out = render(sim, 1.0);
    expectNoNaN(out);
    const f = estimatePitch(out, 0.45, 0.95);
    expect(f).toBeGreaterThan(440 * 0.97);
    expect(f).toBeLessThan(440 * 1.03);
  });

  it("bow position affects spectrum (sul ponticello is brighter)", () => {
    // each contact point gets a force a player would use there: ponticello
    // takes more weight, sul tasto a light bow (otherwise the tasto stroke
    // exceeds its maximum-bow-force limit and goes raucous-bright)
    const spectrumCentroid = (pos: number, force: number): number => {
      const sim = new StringSim(FS);
      sim.setString({ f0: 220, darkness: 0.3, loss: 0.3, stiffness: 0.1, nonlinearity: 0 });
      sim.bodyMix = 0; // compare the raw string signal
      sim.bowOn = true;
      sim.bowPosition = pos;
      sim.bowForce = force;
      const out = new Float32Array(Math.round(1.4 * FS));
      let t = 0;
      for (let i = 0; i + 128 <= out.length; i += 128) {
        t += 128 / FS;
        sim.bowVelocity = 0.2 * Math.min(1, t / 0.12); // gentle attack
        sim.process(out.subarray(i, i + 128));
      }
      // crude spectral centroid via zero-crossing-weighted derivative energy
      let num = 0;
      let den = 0;
      const a = Math.round(0.7 * FS);
      for (let i = a + 1; i < out.length; i++) {
        const d = out[i] - out[i - 1];
        num += d * d;
        den += out[i] * out[i];
      }
      return num / Math.max(1e-12, den);
    };
    const pont = spectrumCentroid(0.94, 0.6);
    const tasto = spectrumCentroid(0.62, 0.25); // over the fingerboard
    expect(pont).toBeGreaterThan(tasto * 2.0);
  });

  /** Harmonics from the 12th to the 28th against the first five (dB), in the middle of a long steady stroke on the open D a tenth of the way along, over a few places of the bow. */
  const edgeOf = (share: number): number => {
    const { spec } = STRINGS[1];
    let [low, high] = [0, 0];
    for (const beta of [10.2, 10.7, 11.3, 11.9].map((b) => 1 / b)) {
      const sim = new StringSim(FS);
      sim.setString(spec);
      sim.bodyMix = 0;
      sim.bowHair = share;
      sim.bowOn = true;
      sim.bowForce = 2;
      sim.bowPosition = 1 - beta;
      const out = new Float32Array(FS);
      for (let i = 0; i + 128 <= out.length; i += 128) {
        sim.bowVelocity = 0.35 * Math.min(1, 0.15 + i / FS / 0.2);
        sim.process(out.subarray(i, i + 128));
      }
      expectNoNaN(out);
      for (let n = 1; n <= 28; n++) {
        const power = goertzel(out, n * spec.f0, 0.5, 1) ** 2;
        if (n <= 5) low += power;
        else if (n >= 12) high += power;
      }
    }
    return 10 * Math.log10(high / low);
  };

  it("sounds rounder with the hair flat than on its edge", () => {
    expect(edgeOf(0.1) - edgeOf(1)).toBeGreaterThan(0.5);
  }, 30000);

  it("says what it sounds, with the string under the hair counted", () => {
    for (const { spec } of [...STRINGS, ...CELLO_STRINGS])
      for (const stop of [0, 0.5]) {
        const sim = new StringSim(FS, 30);
        sim.setString({ ...spec, nonlinearity: 0 });
        sim.fingerOn = stop > 0;
        sim.fingerPosition = stop - FINGER_RADIUS;
        sim.fingerPressure = 1;
        render(sim, 0.2);
        expect(Math.abs(1200 * Math.log2(sim.getState().freq / (spec.f0 / (1 - stop)))), `${spec.f0} Hz, stop ${stop}`).toBeLessThan(5);
      }
  });

  it("is in tune past the fingerboard too, as far as with a point, where the hair is wider than what sounds", () => {
    for (const { spec } of [...STRINGS, ...CELLO_STRINGS])
      for (const stop of [0.84, 0.9, 0.93]) {
        const [hair, point] = [spec, { ...spec, hair: undefined }].map((of) => {
          const sim = new StringSim(FS, 30);
          sim.setString({ ...of, nonlinearity: 0 });
          sim.fingerOn = true;
          sim.fingerPosition = stop - FINGER_RADIUS;
          sim.fingerPressure = 1;
          sim.bowPosition = 1 - 0.13 * (1 - stop);
          render(sim, 0.2);
          return sim.getState().freq;
        });
        expect(Math.abs(1200 * Math.log2(hair / point)), `${spec.f0} Hz, stop ${stop}`).toBeLessThan(5);
      }
  });

  it("slides past the fingerboard and back under the bow without a click or a wrong pitch", () => {
    // the hair that fits changes on the way
    for (const k of [1, 2]) {
      const [hair, point] = [STRINGS[k].spec, { ...STRINGS[k].spec, hair: undefined }].map((spec) => {
        const sim = new StringSim(FS);
        sim.setString(spec);
        sim.bodyMix = 0;
        sim.fingerOn = true;
        sim.fingerPressure = 1;
        sim.bowOn = true;
        sim.bowForce = 0.5;
        const out = new Float32Array(128 * 750);
        for (let i = 0; i < out.length; i += 128) {
          const t = i / FS;
          const stop = t < 0.5 ? 0.7 : 0.7 + 0.23 * Math.sin(Math.PI * Math.min(1, (t - 0.5) / 0.8));
          sim.fingerPosition = stop - FINGER_RADIUS;
          sim.bowPosition = 1 - 0.15 * (1 - stop);
          sim.bowVelocity = 0.2 * Math.min(1, t / 0.1);
          sim.process(out.subarray(i, i + 128));
        }
        expectNoNaN(out);
        const jump = (from: number, to: number): number => {
          let most = 0;
          for (let i = Math.round(from * FS); i < to * FS; i++) most = Math.max(most, Math.abs(out[i] - out[i - 1]));
          return most;
        };
        // back in time: it repeats after five periods of the note, to the sample
        const tail = out.subarray(Math.round(1.5 * FS), Math.round(1.95 * FS));
        const again = autocorr(tail, Math.round((5 * FS * 0.3) / STRINGS[k].spec.f0)) / autocorr(tail, 0);
        return { click: jump(0.5, 1.3) / jump(0.2, 0.5), again };
      });
      expect(hair.click, `string ${k}`).toBeLessThan(2 * point.click);
      expect(hair.again, `string ${k}`).toBeGreaterThan(point.again - 0.1);
      expect(hair.again, `string ${k}`).toBeGreaterThan(0.8);
    }
  }, 30000);

  describe("a ribbon too narrow for more than two bundles a sample apart", () => {
    /** A stroke from rest, by itself: `slip` is called with every sample's sliding speed. */
    const stroke = (spec: StringSpec, share: number, seed: number, { speed, force, at }: { speed: number; force: number; at: number }, slip?: (v: number, i: number) => void): Float32Array => {
      let state = seed;
      const noise = vi.spyOn(Math, "random").mockImplementation(() => (state = (state * 16807) % 2147483647) / 2147483647);
      const sim = new StringSim(FS, 30);
      sim.setString(spec);
      sim.bodyMix = 0;
      sim.bowHair = share;
      sim.bowOn = true;
      sim.bowPosition = at;
      const out = new Float32Array(Math.round(0.4 * FS));
      for (let i = 0; i < out.length; i++) {
        if (i % 128 === 0) {
          // drawn in, with the weight that its speed needs (DRAWN_IN in src/player/wrist.ts)
          const t = i / FS;
          sim.bowVelocity = speed * Math.min(1, 0.12 + t / 0.1);
          sim.bowForce = Math.max(force * Math.min(1, 0.3 + t / 0.1), t < 0.2 ? 3 * speed * Math.min(1, 0.2 + t / 0.1) : 0);
          sim.beginBlock();
        }
        sim.tickBridgeRead();
        sim.tickComplete();
        out[i] = sim.bridgeForce;
        slip?.(sim.bowSlipVel, i);
      }
      noise.mockRestore();
      return out;
    };
    /** Harmonics 5 to 14 against 1 to 4 (dB), over 80 ms. */
    const harshness = (out: Float32Array, period: number, from: number): number => {
      const n = Math.round(Math.round((0.08 * FS) / period) * period);
      const power = Array.from({ length: 14 }, (_, h) => {
        let [re, im] = [0, 0];
        for (let i = 0; i < n; i++) {
          const v = out[Math.round(from * FS) + i] * (1 - Math.cos((2 * Math.PI * i) / n));
          re += v * Math.cos((2 * Math.PI * (h + 1) * i) / period);
          im += v * Math.sin((2 * Math.PI * (h + 1) * i) / period);
        }
        return re * re + im * im;
      });
      const sum = (a: number, b: number): number => power.slice(a, b).reduce((x, y) => x + y, 0);
      return 10 * Math.log10(sum(4, 14) / sum(0, 4));
    };

    it("still leaves more than a point when it is tilted, so the string slips once a period", () => {
      const { spec } = CELLO_STRINGS[3];
      let harsh = 0;
      for (const at of [0.84, 0.87])
        for (const [speed, force] of [[0.35, 1.1], [0.5, 2.2]])
          for (let seed = 1; seed <= 8; seed++) if (harshness(stroke(spec, 0.6, seed, { speed, force, at }), FS / spec.f0, 0.04) > -1) harsh++;
      expect(harsh).toBeLessThanOrEqual(3); // of 32; with two bundles 19
    });

    it("counts a slip only where all of it slides", () => {
      const { spec } = STRINGS[2];
      const slips: number[] = []; // when each starts
      let was = 0;
      stroke(spec, 0.8, 3, { speed: 0.3, force: 0.8, at: 0.86 }, (v, i) => {
        if (v !== 0 && was === 0 && i > 0.3 * FS) slips.push(i);
        was = v;
      });
      const period = FS / spec.f0;
      expect(slips.length).toBeGreaterThan(40);
      for (let i = 1; i < slips.length; i++) expect(Math.abs((slips[i] - slips[i - 1]) / period - 1)).toBeLessThan(0.05);
    });

    it("does not hiss on a high note, as the string rolls largely as one under the hair", () => {
      const { spec } = STRINGS[3];
      const out = stroke({ ...spec, f0: spec.f0 * 2 ** (7 / 12) }, 1, 3, { speed: 0.4, force: 3.1, at: 0.87 });
      // what does not come again a period later
      const from = Math.round(0.3 * FS);
      let least = Infinity;
      for (let period = 46; period < 52; period += 0.02) {
        const [whole, part] = [Math.floor(period), period % 1];
        let [differs, all] = [0, 0];
        for (let i = from; i < from + 2400; i++) {
          differs += (out[i] - (out[i - whole] * (1 - part) + out[i - whole - 1] * part)) ** 2 / 2;
          all += out[i] ** 2;
        }
        least = Math.min(least, differs / all);
      }
      expect(10 * Math.log10(least)).toBeLessThan(-23); // -18 with only a roll for each bundle
    });

    it("is a point where it has no width", () => {
      const { spec } = STRINGS[3];
      const [none, point] = [{ width: 0, gives: 0.01 }, undefined].map((hair) => stroke({ ...spec, hair }, 0.8, 1, { speed: 0.3, force: 0.8, at: 0.86 }));
      expect(none.every((v, i) => v === point[i])).toBe(true);
    });
  });

  it("the hair takes energy from a ringing string when the bow is still, and adds none", () => {
    for (const { spec } of [...STRINGS, ...CELLO_STRINGS])
      for (const share of [0.3, 0.8, 1])
        for (const force of [0.15, 1]) {
          const sim = new StringSim(FS, 30);
          sim.setString(spec);
          sim.bowHair = share;
          sim.bowPosition = 0.88;
          sim.pluck(0.8);
          sim.bowOn = true;
          sim.bowForce = force;
          sim.bowVelocity = 0;
          const out = new Float32Array(128 * 700);
          for (let i = 0; i < out.length; i += 128) sim.process(out.subarray(i, i + 128));
          const rms = (from: number, to: number): number => Math.sqrt(out.subarray(from, to).reduce((sum, v) => sum + v * v, 0) / (to - from));
          expect(rms(out.length - 12800, out.length), `${spec.f0} Hz, hair ${share}, force ${force}`).toBeLessThan(0.05 * rms(0, 12800) + 1e-6);
        }
  }, 30000);

  it("flat hair does not jump to the octave on high stops", () => {
    // Regression: the pumping junction locked the octave on ~a quarter of these
    // strokes on the D. The true period must correlate clearly better than half
    // of it, whatever the force, speed and contact point.
    for (const pos of [0.83, 0.88])
      for (const force of [0.3, 0.45, 0.7])
        for (const speed of [0.12, 0.22, 0.35]) {
          const node = 0.6;
          const spec = STRINGS[1].spec;
          const sim = new StringSim(FS);
          sim.setString(spec);
          sim.bodyMix = 0;
          sim.bowHair = 1;
          sim.fingerOn = true;
          sim.fingerPosition = node - FINGER_RADIUS;
          sim.fingerPressure = 1;
          sim.bowOn = true;
          sim.bowPosition = pos;
          const out = new Float32Array(Math.round((0.75 * FS) / 128) * 128);
          for (let i = 0; i < out.length; i += 128) {
            const t = (i + 128) / FS;
            sim.bowVelocity = speed * (1 - Math.exp(-t / 0.083)); // the app's pointer stroke
            sim.bowForce = force * (1 + 0.4 * Math.max(0, 1 - t / 0.25));
            sim.process(out.subarray(i, i + 128));
          }
          const tail = out.subarray(Math.round(0.6 * FS));
          const period = FS / (spec.f0 / (1 - node));
          const full = autocorr(tail, Math.round(period));
          const half = autocorr(tail, Math.round(period / 2));
          expect(half, `pos ${pos} force ${force} speed ${speed}`).toBeLessThan(0.93 * full);
        }
  }, 30000);

  it("stays in tune when bowing very close to the bridge", () => {
    // regression: the bridge-side delay segment used to hit its minimum
    // length near the bridge, lengthening the loop and playing flat
    const sim = new StringSim(FS);
    sim.setString({ f0: 440, darkness: 0.28, loss: 0.3, stiffness: 0.15, nonlinearity: 0 });
    sim.bowOn = true;
    sim.bowVelocity = 0.18;
    sim.bowForce = 0.6;
    sim.bowPosition = 0.97; // extreme sul ponticello
    const out = render(sim, 1.4);
    expectNoNaN(out);
    const f = estimatePitch(out, 0.8, 1.3);
    expect(f).toBeGreaterThan(440 * 0.99);
    expect(f).toBeLessThan(440 * 1.01);
  });

  it("tension modulation sharpens loud playing on a nonlinear string", () => {
    const pitchWith = (nl: number): number => {
      const sim = new StringSim(FS);
      sim.setString({ f0: 196, darkness: 0.45, loss: 0.35, stiffness: 0.25, nonlinearity: nl });
      sim.bowOn = true;
      sim.bowVelocity = 0.4; // fast bow
      sim.bowForce = 0.5;
      sim.bowPosition = 0.7; // sul tasto
      const out = render(sim, 1.4);
      expectNoNaN(out);
      return estimatePitch(out, 0.8, 1.35);
    };
    const linear = pitchWith(0);
    const nonlinear = pitchWith(0.5);
    const cents = 1200 * Math.log2(nonlinear / linear);
    expect(cents).toBeGreaterThan(3); // audibly sharp...
    expect(cents).toBeLessThan(40); // ...but not absurdly so
  });

  it("stays silent and finite with no excitation", () => {
    const sim = new StringSim(FS);
    const out = render(sim, 0.3);
    expectNoNaN(out);
    expect(rms(out, 0.1, 0.3)).toBeLessThan(1e-6);
  });

  describe("the string rolls under the bow", () => {
    const base = { f0: 196, darkness: 0.45, loss: 0.35, stiffness: 0.25, nonlinearity: 0.35 };

    // A sustained bowed stroke, reaching model speed 0.3 at the given force and
    // contact, with a gentle 120 ms attack. `spec` carries the torsional value
    // (or omits it). Returns the raw string signal.
    const bowedSpec = (spec: object, speed: number, force: number, pos: number, secs = 1.5): Float32Array => {
      const sim = new StringSim(FS);
      sim.setString(spec as Parameters<StringSim["setString"]>[0]);
      sim.bodyMix = 0;
      sim.bowOn = true;
      sim.bowPosition = pos;
      sim.bowForce = force;
      const out = new Float32Array(Math.round(secs * FS));
      let t = 0;
      for (let i = 0; i + 128 <= out.length; i += 128) {
        t += 128 / FS;
        sim.bowVelocity = speed * Math.min(1, t / 0.12);
        sim.process(out.subarray(i, i + 128));
      }
      return out;
    };
    const bowed = (torsional: number, speed: number, force: number, pos: number, secs = 1.5): Float32Array =>
      bowedSpec({ ...base, torsional }, speed, force, pos, secs);
    // mean steady RMS over several strokes — the friction noise makes any one
    // stroke's level vary ~±20%, so the invariants below average it out
    const meanLevel = (torsional: number, n = 5): number => {
      let s = 0;
      for (let i = 0; i < n; i++) s += rms(bowed(torsional, 0.3, 0.5, 0.85), 0.6, 1.1);
      return s / n;
    };

    it("torsional = 0 is the pure-transverse bow (same as omitting it)", () => {
      // the field defaults to 0; with it explicitly 0 the friction path is
      // byte-for-byte the no-field case. Pin the friction noise to a fixed
      // sequence so the two strokes are directly comparable, and assert they
      // are identical (not merely close) — torsional = 0 must change nothing.
      const orig = Math.random;
      const seeded = () => {
        let s = 0x2545f491;
        return () => {
          s = (s * 1103515245 + 12345) & 0x7fffffff;
          return s / 0x7fffffff;
        };
      };
      let withZero: Float32Array;
      let omitted: Float32Array;
      try {
        Math.random = seeded();
        withZero = bowedSpec({ ...base, torsional: 0 }, 0.3, 0.5, 0.85);
        Math.random = seeded();
        omitted = bowedSpec({ ...base }, 0.3, 0.5, 0.85);
      } finally {
        Math.random = orig;
      }
      let maxDiff = 0;
      for (let i = 0; i < withZero.length; i++) maxDiff = Math.max(maxDiff, Math.abs(withZero[i] - omitted[i]));
      expect(maxDiff).toBe(0);
    });

    it("sustains Helmholtz at f0 with a rolling string", () => {
      const out = bowed(0.55, 0.3, 0.5, 0.85);
      expectNoNaN(out);
      const f = estimatePitch(out, 0.8, 1.4);
      expect(f).toBeGreaterThan(196 * 0.97);
      expect(f).toBeLessThan(196 * 1.03);
      // the loss must not choke the tone nor pump it up: the mean level
      // stays a healthy fraction of the pure-transverse one
      const rolling = meanLevel(0.55);
      const plain = meanLevel(0);
      expect(rolling).toBeGreaterThan(plain * 0.6);
      // (averages of 5 strokes scatter over 1.2-1.55 now that the output stage no
      // longer squashes loud strokes together)
      expect(rolling).toBeLessThan(plain * 1.8);
    });

    it("leaves the stick-dominated extremes intact (slow bow, over-pressure)", () => {
      // the roll springs back, so the bow still drags the string far enough to
      // slip: these stick-heavy regimes must speak, not choke to silence
      const slow = bowed(0.55, 0.06, 0.4, 0.85, 1.6);
      expectNoNaN(slow);
      expect(rms(slow, 0.9, 1.5)).toBeGreaterThan(0.02);

      const heavy = bowed(0.55, 0.3, 1.4, 0.85, 1.5); // crushing over-pressure
      expectNoNaN(heavy);
      expect(rms(heavy, 0.8, 1.4)).toBeGreaterThan(0.05);
    });

    it("does not sound a second note, as if stopped at the bow", () => {
      // Regression: a bow that holds the string rigidly while it sticks lets the
      // piece between bow and bridge ring on, at f0 / beta. Heard as a rasp, or a
      // bitone. It is out of step with the note, so look between the harmonics
      // there: 8.5 f0 with the bow at 0.88 (f0 / beta = 8.33 f0).
      const between = (spec: StringSpec): number => {
        let tone = 0;
        let all = 0;
        for (let i = 0; i < 6; i++) {
          const out = bowedSpec(spec, 0.22, 0.45, 0.88, 1.4);
          for (let h = 8.2; h < 8.8; h += 0.02) tone += goertzel(out, h * spec.f0, 0.7, 1.4) ** 2;
          all += rms(out, 0.7, 1.4) ** 2;
        }
        return 10 * Math.log10(tone / all);
      };
      // a violin's G, and a cello's C, where it was worst
      const low = { ...base, f0: 65.2, darkness: 0.8, loss: 1.6, torsional: 0.55, thermal: 0.4 };
      // measured -62 and -65 dB; -40 and -51 while the bow was a rigid stop
      expect(between(low)).toBeLessThan(-57);
      expect(between(STRINGS[0].spec)).toBeLessThan(-57);
    }, 30000);

    it("keeps sul ponticello brighter than sul tasto with a rolling string", () => {
      const bright = (out: Float32Array): number => {
        let num = 0, den = 0;
        const a = Math.round(0.8 * FS);
        for (let i = a + 1; i < out.length; i++) {
          const d = out[i] - out[i - 1];
          num += d * d;
          den += out[i] * out[i];
        }
        return num / Math.max(1e-12, den);
      };
      const pont = bright(bowed(0.55, 0.22, 0.7, 0.96));
      const tasto = bright(bowed(0.55, 0.2, 0.32, 0.6));
      expect(pont).toBeGreaterThan(tasto * 1.6);
    });
  });

  describe("thermal (plastic) friction", () => {
    const base = { f0: 196, darkness: 0.45, loss: 0.35, stiffness: 0.25, nonlinearity: 0.35 };

    // A ramped, optionally bitten stroke driven with the app's 30 fps parameter
    // quantisation. `node`/`land` add a stopped note whose finger is still
    // landing (pressure ramps in) — the hardest attack corner. `spec` carries
    // the thermal (and any other) fields; returns the raw string signal.
    const bowStroke = (
      spec: object,
      opts: { speed: number; force: number; pos: number; ramp: number; bite?: number; node?: number; land?: boolean; secs?: number },
    ): Float32Array => {
      const sim = new StringSim(FS);
      sim.setString(spec as Parameters<StringSim["setString"]>[0]);
      sim.bodyMix = 0;
      sim.bowPosition = opts.pos;
      if (opts.node !== undefined) {
        sim.fingerOn = true;
        sim.fingerPosition = opts.node - FINGER_RADIUS;
      }
      sim.bowOn = true;
      const out = new Float32Array(Math.round((opts.secs ?? 1.0) * FS));
      let t = 0;
      const FRAME = 1 / 30;
      let lastFrame = -1;
      for (let i = 0; i + 128 <= out.length; i += 128) {
        t += 128 / FS;
        const frame = Math.floor(t / FRAME);
        if (frame !== lastFrame) {
          lastFrame = frame;
          sim.bowVelocity = opts.speed * Math.min(1, t / opts.ramp);
          sim.bowForce = opts.force * (1 + (opts.bite ?? 0) * Math.exp(-t / 0.25));
          if (opts.node !== undefined) sim.fingerPressure = opts.land ? Math.min(1, t / 0.12) : 1;
        }
        sim.process(out.subarray(i, i + 128));
      }
      return out;
    };

    // fraction of strokes that settle within ~half a semitone of `target`, over
    // several stochastic strokes (the friction has force noise).
    const captureRate = (spec: object, opts: Parameters<typeof bowStroke>[1], target: number, trials: number): number => {
      let ok = 0;
      for (let k = 0; k < trials; k++) {
        const f = estimatePitch(bowStroke(spec, opts), 0.55, 0.95);
        if (f > 0 && Math.abs(1200 * Math.log2(f / target)) < 55) ok++;
      }
      return ok / trials;
    };

    it("thermal = 0 is the classic velocity curve (same as omitting it)", () => {
      // the field defaults to 0; with it explicitly 0 the friction path is
      // byte-for-byte the no-field case (θ ≡ 1, muD untouched). Pin the force
      // noise to a fixed sequence and assert the two strokes are identical.
      const orig = Math.random;
      const seeded = () => {
        let s = 0x51ed2701;
        return () => {
          s = (s * 1103515245 + 12345) & 0x7fffffff;
          return s / 0x7fffffff;
        };
      };
      const opts = { speed: 0.3, force: 0.5, pos: 0.85, ramp: 0.12, bite: 0.4 };
      let withZero: Float32Array;
      let omitted: Float32Array;
      try {
        Math.random = seeded();
        withZero = bowStroke({ ...base, thermal: 0 }, opts);
        Math.random = seeded();
        omitted = bowStroke({ ...base }, opts);
      } finally {
        Math.random = orig;
      }
      let maxDiff = 0;
      for (let i = 0; i < withZero.length; i++) maxDiff = Math.max(maxDiff, Math.abs(withZero[i] - omitted[i]));
      expect(maxDiff).toBe(0);
    });

    it("widens the attack wedge at the hardest low-G corner", () => {
      // A high stop (node 0.7) bowed over the fingerboard on the G is flautando
      // territory: a fast-ramp attack with the finger still landing often locks the
      // octave with the classic curve. A single setting here flips with the smallest
      // change to the string, so this is the average over its neighbours.
      const g = STRINGS[0].spec;
      const captured = (thermal: number): number => {
        const rates = [0.8, 0.83, 0.86].flatMap((pos) =>
          [0.35, 0.5].flatMap((force) => [0.03, 0.1].map((ramp) => captureRate({ ...g, thermal }, { speed: 0.3, force, pos, ramp, node: 0.7, land: true }, g.f0 / 0.3, 5))),
        );
        return rates.reduce((a, b) => a + b, 0) / rates.length;
      };
      expect(captured(0.4)).toBeGreaterThan(captured(0) + 0.2);
    }, 60000);

    it("opens a friction–velocity hysteresis loop", () => {
      // With the classic curve the friction is a single-valued function of the
      // sliding velocity, so the (vSlip, friction) trajectory over a Helmholtz
      // cycle retraces itself — negligible enclosed area (only force-noise
      // scatter). Thermal makes the coefficient depend on the lagging contact
      // temperature, so the slip branch traces a genuine loop with area. Drive
      // the sim sample-by-sample and integrate the enclosed area (shoelace).
      const loopArea = (thermal: number): number => {
        const sim = new StringSim(FS);
        sim.setString({ ...base, nonlinearity: 0, thermal });
        sim.bodyMix = 0;
        sim.bowOn = true;
        sim.bowPosition = 0.85;
        sim.bowForce = 0.5;
        const N = Math.round(1.0 * FS);
        const vs: number[] = [];
        const fr: number[] = [];
        let t = 0;
        sim.beginBlock();
        for (let i = 0; i < N; i++) {
          t += 1 / FS;
          sim.bowVelocity = 0.2 * Math.min(1, t / 0.12);
          if (i % 128 === 0) sim.beginBlock();
          sim.tickBridgeRead();
          sim.tickComplete();
          if (i > 0.6 * FS && i < 0.6 * FS + 4000) {
            vs.push(sim.bowSlipVel);
            fr.push(sim.bowFriction);
          }
        }
        let area = 0;
        for (let i = 0; i < vs.length; i++) {
          const j = (i + 1) % vs.length;
          area += vs[i] * fr[j] - vs[j] * fr[i];
        }
        return Math.abs(0.5 * area);
      };
      const off = loopArea(0);
      const on = loopArea(0.4);
      expect(on).toBeGreaterThan(off * 4); // the loop genuinely opens
      expect(on).toBeGreaterThan(0.5);
    }, 30000);

    it("sustains Helmholtz at f0 with thermal engaged, without choking or pumping", () => {
      const level = (thermal: number, n = 5): number => {
        let s = 0;
        for (let i = 0; i < n; i++) s += rms(bowStroke({ ...base, thermal }, { speed: 0.3, force: 0.5, pos: 0.85, ramp: 0.12, bite: 0.4, secs: 1.4 }), 0.6, 1.1);
        return s / n;
      };
      const out = bowStroke({ ...base, thermal: 0.4 }, { speed: 0.3, force: 0.5, pos: 0.85, ramp: 0.12, bite: 0.4, secs: 1.4 });
      expectNoNaN(out);
      const f = estimatePitch(out, 0.8, 1.35);
      expect(f).toBeGreaterThan(196 * 0.97);
      expect(f).toBeLessThan(196 * 1.03);
      const on = level(0.4);
      const off = level(0);
      expect(on).toBeGreaterThan(off * 0.6);
      expect(on).toBeLessThan(off * 1.6);
    }, 30000);

    it("leaves the stick-dominated extremes intact (slow bow, over-pressure, sul pont)", () => {
      const th = 0.4;
      const slow = bowStroke({ ...base, thermal: th }, { speed: 0.06, force: 0.4, pos: 0.85, ramp: 0.12, secs: 1.4 });
      expectNoNaN(slow);
      expect(rms(slow, 0.8, 1.3)).toBeGreaterThan(0.02); // a slow bow still speaks

      const heavy = bowStroke({ ...base, thermal: th }, { speed: 0.3, force: 1.4, pos: 0.85, ramp: 0.12 });
      expectNoNaN(heavy);
      expect(rms(heavy, 0.6, 0.95)).toBeGreaterThan(0.05); // over-pressure still crunches

      const bright = (out: Float32Array): number => {
        let num = 0, den = 0;
        const a = Math.round(0.6 * FS);
        for (let i = a + 1; i < out.length; i++) {
          const d = out[i] - out[i - 1];
          num += d * d;
          den += out[i] * out[i];
        }
        return num / Math.max(1e-12, den);
      };
      const pont = bright(bowStroke({ ...base, thermal: th }, { speed: 0.22, force: 0.7, pos: 0.96, ramp: 0.12 }));
      const tasto = bright(bowStroke({ ...base, thermal: th }, { speed: 0.2, force: 0.32, pos: 0.6, ramp: 0.12 }));
      expect(pont).toBeGreaterThan(tasto * 1.6); // ponticello still ≫ tasto
    }, 30000);

    it("holds the low G under heavy near-bridge pressure with the hair flat, thermal or not", () => {
      // The flat hair, leaned on hard near the bridge, used to tip the low open
      // G into a surface whistle (a high mode locks and the fundamental is
      // lost) unless thermal friction resisted it. That whistle was the ribbon
      // junction pumping energy into the string; with the friction bounded (see
      // tickComplete) the fundamental holds with the classic curve too. Fraction
      // of heavy near-bridge strokes that keep the ~196 Hz fundamental, hair
      // flat, thermal off and on.
      const fundamentalRate = (thermal: number, trials: number): number => {
        let ok = 0;
        for (let k = 0; k < trials; k++) {
          const sim = new StringSim(FS);
          sim.setString({ ...base, thermal, hair: STRINGS[0].spec.hair });
          sim.bodyMix = 0;
          sim.bowHair = 1;
          sim.bowOn = true;
          sim.bowPosition = 0.9; // heavy and near the bridge
          sim.bowForce = 1.3;
          const out = new Float32Array(Math.round(1.0 * FS));
          let t = 0;
          for (let i = 0; i + 128 <= out.length; i += 128) {
            t += 128 / FS;
            sim.bowVelocity = 0.18 * Math.min(1, t / 0.1);
            sim.process(out.subarray(i, i + 128));
          }
          const f = estimatePitch(out, 0.55, 0.95);
          if (f > 0 && Math.abs(1200 * Math.log2(f / 196)) < 90) ok++;
        }
        return ok / trials;
      };
      const off = fundamentalRate(0, 28);
      const on = fundamentalRate(0.4, 28);
      expect(off).toBeGreaterThan(0.85);
      expect(on).toBeGreaterThan(0.85);
    }, 60000);
  });

  describe("bow-speed gate on the attack wedge", () => {
    // The torsional slip-loss and thermal softening widen the Helmholtz capture
    // region — wanted for a bow drawn ACROSS the string, but not for one dragged
    // ALONG it (a vertical drag), where the only transverse velocity is pointer
    // jitter. There a widened wedge let that jitter lock the string into a
    // spurious, over-loud sustained tone. The bow-speed gate fades both effects
    // out below WEDGE_V1, so at jitter-level speeds the string reverts to the
    // plain friction curve and no longer "activates".
    const base = { f0: 196, darkness: 0.45, loss: 0.35, stiffness: 0.25, nonlinearity: 0.35 };

    const settledLevel = (spec: object, bowVel: number, pos: number): number => {
      const sim = new StringSim(FS);
      sim.setString(spec as Parameters<StringSim["setString"]>[0]);
      sim.bodyMix = 0;
      sim.bowOn = true;
      sim.bowForce = 0.5;
      sim.bowPosition = pos;
      sim.bowVelocity = bowVel;
      const out = new Float32Array(Math.round(2.5 * FS));
      for (let i = 0; i + 128 <= out.length; i += 128) sim.process(out.subarray(i, i + 128));
      return rms(out, 1.6, 2.4);
    };

    it("at jitter-level bow speed the wedge is off (tors+therm ≈ plain curve)", () => {
      const on = { ...base, torsional: 0.55, thermal: 0.4 };
      const off = { ...base, torsional: 0, thermal: 0 };
      // below WEDGE_V0 (0.005) the wedge is fully closed: the two effects add
      // essentially nothing over the plain curve, so a vertical-drag jitter no
      // longer speaks louder than it did before torsion/thermal existed.
      for (const bv of [0.002, 0.004]) {
        const lvlOn = settledLevel(on, bv, 0.7);
        const lvlOff = settledLevel(off, bv, 0.7);
        expect(lvlOn).toBeLessThan(lvlOff * 1.15);
      }
    });

    it("a genuine stroke still gets the full wedge (unchanged at playing speed)", () => {
      // Well above WEDGE_V1 the gate is wide open, so a real détaché is driven
      // by the full torsional + thermal wedge exactly as before the gate.
      const on = { ...base, torsional: 0.55, thermal: 0.4 };
      const fast = settledLevel(on, 0.2, 0.85);
      expect(fast).toBeGreaterThan(0.06); // the string speaks strongly when actually bowed
      // and the wedge is meaningfully engaged relative to the closed-gate case
      const off = { ...base, torsional: 0, thermal: 0 };
      const slowOn = settledLevel(on, 0.003, 0.85);
      const slowOff = settledLevel(off, 0.003, 0.85);
      expect(slowOn).toBeLessThan(slowOff * 1.15); // gate closed at jitter speed
    });
  });
});

describe("sul ponticello", () => {
  /** The share of `x` (0 to 1) that is within some 10 Hz of f0: in short pieces, as the pitch need not be exact. */
  const fundamental = (x: Float32Array, f0: number): number => {
    const piece = FS / 20;
    let first = 0;
    let all = 0;
    for (let from = 0; from + piece <= x.length; from += piece) {
      let re = 0;
      let im = 0;
      for (let i = from; i < from + piece; i++) {
        const turn = (2 * Math.PI * f0 * i) / FS;
        re += x[i] * Math.cos(turn);
        im += x[i] * Math.sin(turn);
        all += x[i] ** 2;
      }
      first += (2 * (re * re + im * im)) / piece;
    }
    return first / all;
  };

  /** A steady bow by the edge of its hair, once it has settled. */
  const bowed = (string: number, f0: number, bowPosition: number): Float32Array => {
    const { spec } = STRINGS[string];
    const sim = new StringSim(FS);
    sim.setString(spec);
    sim.bodyMix = 0; // the string itself: the body rings at some of these notes
    if (f0 > spec.f0) {
      sim.fingerOn = true;
      sim.fingerPressure = 1;
      sim.fingerPosition = 1 - spec.f0 / f0 - FINGER_RADIUS;
    }
    Object.assign(sim, { bowOn: true, bowVelocity: 0.25, bowForce: 0.45, bowHair: 0.35, bowPosition });
    return render(sim, 1.2).subarray(FS / 2);
  };

  it("is told from a note a little out of tune", () => {
    for (const cents of [-10, 0, 10]) {
      const sine = Float32Array.from({ length: FS / 2 }, (_, i) => Math.sin((2 * Math.PI * 440 * 2 ** (cents / 1200) * i) / FS));
      expect(fundamental(sine, 440)).toBeGreaterThan(0.9);
    }
  });

  it("thins the E and the A right at the bridge, as the D", () => {
    for (const [string, semis] of [[1, 0], [2, 0], [2, 4], [3, 0], [3, 4]]) {
      const f0 = STRINGS[string].spec.f0 * 2 ** (semis / 12);
      expect(fundamental(bowed(string, f0, 0.985), f0), `string ${string}, ${semis} semitones up`).toBeLessThan(0.25);
    }
  });
});
