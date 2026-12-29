import { describe, expect, it } from "vitest";
import { ViolinSim } from "../src/audio/dsp/ViolinSim";
import { FINGER_RADIUS, STRINGS } from "../src/instrument";

const FS = 48000;

/** A middling implement for the tests: the span over which the string leaves
 * it, as a fraction of the vibrating length (see StringSim.pluck). Sharp
 * enough to excite a full harmonic series, well short of the fingertip's. */
const PLUCK_CONTACT = 0.02;

const SPECS = STRINGS.map((s) => s.spec);
const G = 0;
const D = 1;
const A = 2;
const E = 3;

function makeViolin(played: number): ViolinSim {
  return new ViolinSim(FS, SPECS, played);
}

function render(sim: ViolinSim, seconds: number): Float32Array {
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

function expectNoNaN(buf: Float32Array): void {
  for (let i = 0; i < buf.length; i++) {
    if (!Number.isFinite(buf[i])) throw new Error(`non-finite sample at ${i}: ${buf[i]}`);
  }
}

/** Bow the played string with a ramped attack (as the app's stroke envelopes
 * do — a cold instant onset lands outside the Guettler wedge and captures a
 * wrong regime, see MODEL_NOTES.md), then lift the bow. */
function bowRamped(v: ViolinSim, vel: number, force: number, seconds: number): Float32Array {
  v.bowOn = true;
  v.bowForce = force;
  v.bowPosition = 0.88;
  const out = new Float32Array(Math.round(seconds * FS));
  let t = 0;
  for (let i = 0; i + 128 <= out.length; i += 128) {
    t += 128 / FS;
    v.bowVelocity = vel * Math.min(1, t / 0.15);
    v.process(out.subarray(i, i + 128));
  }
  v.bowOn = false;
  return out;
}

/** Stop the played string so its fundamental lands on `freq`. */
function stopAt(v: ViolinSim, playedF0: number, freq: number): void {
  v.fingerOn = true;
  v.fingerPosition = 1 - playedF0 / freq - FINGER_RADIUS;
  v.fingerPressure = 1;
}

const FS_NODE = 48000;

/** Peak level (dB) within ±6 cents of `freq`, over 0.2 s from `at` seconds. */
function level(out: Float32Array, freq: number, at: number): number {
  const n = FS_NODE * 0.2;
  const start = Math.round(at * FS_NODE);
  let best = 0;
  for (let cents = -6; cents <= 6; cents++) {
    const w = (2 * Math.PI * freq * Math.pow(2, cents / 1200)) / FS_NODE;
    let re = 0;
    let im = 0;
    for (let i = 0; i < n; i++) {
      const x = out[start + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));
      re += x * Math.cos(w * i);
      im += x * Math.sin(w * i);
    }
    best = Math.max(best, Math.hypot(re, im));
  }
  return 20 * Math.log10(best + 1e-15);
}

describe("ViolinSim (four strings coupled at the bridge)", () => {
  it("a stopped unison makes the matching open string ring sympathetically", () => {
    // stop E5 on the A string: exact unison with the open E (pure-fifth tuning)
    const unison = makeViolin(A);
    render(unison, 0.1); // settle from silence
    stopAt(unison, SPECS[A].f0, SPECS[E].f0);
    expectNoNaN(bowRamped(unison, 0.15, 0.4, 1.4));
    const eDuring = unison.strings[E].amplitude();
    const playedAmp = unison.strings[A].amplitude();

    // control: stop a semitone lower (D#5) — no coincidence with open E
    const control = makeViolin(A);
    render(control, 0.1);
    stopAt(control, SPECS[A].f0, SPECS[E].f0 / Math.pow(2, 1 / 12));
    expectNoNaN(bowRamped(control, 0.15, 0.4, 1.4));
    const eCtrlDuring = control.strings[E].amplitude();

    // the coincident open string blooms well above the little off-resonance
    // vibration the detuned control's E collects…
    expect(eDuring).toBeGreaterThan(3 * eCtrlDuring);
    // …and stays a gentle halo well below the played note, not a duet
    expect(eDuring).toBeGreaterThan(0.04 * playedAmp);
    expect(eDuring).toBeLessThan(0.4 * playedAmp);

    // after the bow lifts the resonantly accumulated energy keeps ringing —
    // the audible halo
    expectNoNaN(render(unison, 0.3));
    expectNoNaN(render(control, 0.3));
    expect(unison.strings[E].amplitude()).toBeGreaterThan(3 * control.strings[E].amplitude());
  });

  it("amplitude() reads vibration, not the steady bend a bow puts in the string", () => {
    // regression: a steady bow leaves a DC offset in every string's velocity
    // waves. It is inaudible, but made up most of an idle string's reading.
    const v = makeViolin(A);
    render(v, 0.1);
    stopAt(v, SPECS[A].f0, SPECS[E].f0 / Math.pow(2, 1 / 12)); // no coincidence with open E
    bowRamped(v, 0.15, 0.4, 1.1);
    v.bowOn = true;
    const n = Math.round(0.3 * FS);
    const one = new Float32Array(1);
    const sum = [0, 0, 0, 0];
    const sq = [0, 0, 0, 0];
    const reading = [0, 0, 0, 0]; // mean square of amplitude()
    for (let i = 0; i < n; i++) {
      v.process(one);
      v.strings.forEach((s, k) => {
        const wave = s.bridgeForce / SPECS[k].impedance!;
        sum[k] += wave / n;
        sq[k] += wave ** 2 / n;
        reading[k] += s.amplitude() ** 2 / n;
      });
    }
    for (const k of [G, D, A, E]) {
      const ac = Math.sqrt(sq[k] - sum[k] ** 2);
      if (k !== A) expect(Math.abs(sum[k])).toBeGreaterThan(3 * ac); // the offset is there…
      expect(Math.sqrt(reading[k]) / ac).toBeGreaterThan(0.9); // …and is not counted
      expect(Math.sqrt(reading[k]) / ac).toBeLessThan(1.1);
    }
  });

  it("a plucked open A wakes the D string through their shared 880 Hz partial", () => {
    // open A 440: D's 3rd partial = A's 2nd (880), E's 2nd = A's 3rd (1320) —
    // both exact in pure fifths. G shares nothing below its 9th partial.
    const v = makeViolin(A);
    v.bowPosition = 0.85;
    v.pluck(0.8, PLUCK_CONTACT);
    expectNoNaN(render(v, 0.5));
    const g = v.strings[G].amplitude();
    const d = v.strings[D].amplitude();
    const e = v.strings[E].amplitude();
    expect(d).toBeGreaterThan(6 * g);
    expect(e).toBeGreaterThan(2 * g);
  });

  it("sympathetic ring persists after the played string is damped", () => {
    const v = makeViolin(A);
    render(v, 0.1);
    stopAt(v, SPECS[A].f0, SPECS[E].f0);
    bowRamped(v, 0.2, 0.5, 1.2);
    // lift the finger and damp the played string by hand (as a player would)
    v.fingerOn = false;
    render(v, 0.05);
    v.strings[A].reset();
    const after = render(v, 0.6);
    expectNoNaN(after);
    // the open E keeps sounding on its own
    expect(rms(after, 0.1, 0.5)).toBeGreaterThan(1e-4);
    expect(v.strings[E].amplitude()).toBeGreaterThan(1e-4);
  });

  it("switching strings leaves the old string ringing (no reset)", () => {
    const v = makeViolin(A);
    v.bowPosition = 0.85;
    v.pluck(0.8, PLUCK_CONTACT);
    const before = render(v, 0.3);
    expectNoNaN(before);
    const ringing = v.strings[A].amplitude();
    expect(ringing).toBeGreaterThan(1e-3);

    v.selectString(E);
    const after = render(v, 0.3);
    expectNoNaN(after);
    // the A string is still sounding, merely decaying
    expect(v.strings[A].amplitude()).toBeGreaterThan(0.1 * ringing);
    expect(rms(after, 0.05, 0.3)).toBeGreaterThan(1e-4);
  });

  describe("the finger left behind by a crossing", () => {
    /** 0.4 s of the app's keyboard stroke on a stopped note, `semis` up. */
    const stoppedNote = (string: number, semis: number): ViolinSim => {
      const v = makeViolin(string);
      stopAt(v, SPECS[string].f0, SPECS[string].f0 * Math.pow(2, semis / 12));
      render(v, 0.1);
      bowRamped(v, 0.32, 0.45, 0.4);
      return v;
    };
    /** What one string alone sends to the bridge over the next `seconds`. */
    const listen = (v: ViolinSim, string: number, seconds: number): Float32Array => {
      const s = v.strings[string];
      const heard: number[] = [];
      const complete = s.tickComplete.bind(s);
      s.tickComplete = (x) => {
        complete(x);
        heard.push(s.bridgeForce);
      };
      render(v, seconds);
      s.tickComplete = complete;
      return Float32Array.from(heard);
    };

    it.each([
      [G, 2],
      [G, 5],
      [D, 2],
      [A, 2],
      [E, 2],
    ])("does not leave string %i ringing open after a stop %i semitones up", (string, semis) => {
      const v = stoppedNote(string, semis);
      const open = SPECS[string].f0;
      v.selectString(string === E ? A : string + 1);
      const left = listen(v, string, 0.8);
      const note = level(left, open * Math.pow(2, semis / 12), 0); // under the finger
      // was 32 to 53 dB ABOVE it, the finger having vanished at the crossing
      expect(level(left, open, 0) - note).toBeLessThan(-35);
      expect(level(left, open, 0.4) - note).toBeLessThan(-35);
    });

    it("still lets a finger be lifted to a ringing open string", () => {
      const v = stoppedNote(G, 2);
      v.fingerOn = false;
      const out = listen(v, G, 0.4);
      expect(level(out, SPECS[G].f0, 0.1) - level(out, SPECS[G].f0 * Math.pow(2, 2 / 12), 0.1)).toBeGreaterThan(20);
      expect(v.strings[G].amplitude()).toBeGreaterThan(0.01);
    });

    it("leaves an open string ringing through a crossing", () => {
      const v = makeViolin(G);
      bowRamped(v, 0.32, 0.45, 0.4);
      const before = v.strings[G].amplitude();
      v.selectString(D);
      render(v, 0.35);
      expect(v.strings[G].amplitude()).toBeGreaterThan(0.3 * before);
    });

    it("is gone in time for the open string to ring in sympathy", () => {
      // leave a stopped G5 on the E, then play its open pitch (E5) on the A
      const v = stoppedNote(E, 3);
      v.selectString(A);
      stopAt(v, SPECS[A].f0, SPECS[E].f0);
      bowRamped(v, 0.15, 0.4, 1.0);
      const fresh = makeViolin(A);
      stopAt(fresh, SPECS[A].f0, SPECS[E].f0);
      render(fresh, 0.1);
      bowRamped(fresh, 0.15, 0.4, 1.0);
      expect(v.strings[E].amplitude()).toBeGreaterThan(0.8 * fresh.strings[E].amplitude());
    });

    it("is firm again when the hand returns with the finger down", () => {
      const v = stoppedNote(D, 2);
      v.selectString(A);
      render(v, 0.2); // the finger on the D is slack by now
      expect(v.strings[D].fingerPressure).toBeLessThan(0.5);
      v.selectString(D);
      bowRamped(v, 0.32, 0.45, 0.4);
      expect(v.strings[D].fingerPressure).toBe(1);
      const out = listen(v, D, 0.3);
      expect(level(out, SPECS[D].f0 * Math.pow(2, 2 / 12), 0) - level(out, SPECS[D].f0, 0)).toBeGreaterThan(20);
    });

    it("lifts at once when the hand returns open", () => {
      const v = stoppedNote(D, 2);
      v.selectString(A);
      render(v, 0.05); // still down on the D
      v.selectString(D);
      v.fingerOn = false;
      render(v, 0.05);
      const out = listen(v, D, 0.3);
      expect(level(out, SPECS[D].f0, 0) - level(out, SPECS[D].f0 * Math.pow(2, 2 / 12), 0)).toBeGreaterThan(20);
    });
  });

  it("moving bow/finger over the played string leaves a ringing string untouched", () => {
    // regression (review finding): unplayed strings used to inherit the
    // played string's bow/finger positions, so its bridge filter — and, via
    // the filter's phase delay, its tuning — followed the player's hand.
    // A freely ringing string's sound must not depend on where the bow
    // hovers over a DIFFERENT (silent) string.
    // track the A string's OWN bridge wave (the played E string is fair game
    // — the player's hand really is at it, and it genuinely carries a little
    // sympathetic energy), sampled once per block: phase-sensitive, so a
    // retune drifts the series apart within a fraction of a second.
    const run = (wander: boolean): Float64Array => {
      const v = makeViolin(A);
      v.bowPosition = 0.85;
      v.pluck(0.8, PLUCK_CONTACT);
      render(v, 0.3);
      v.selectString(E);
      const blocks = Math.floor((0.6 * FS) / 128);
      const trace = new Float64Array(blocks);
      const out = new Float32Array(128);
      for (let i = 0; i < blocks; i++) {
        if (wander) {
          const ph = i / blocks;
          v.bowPosition = 0.6 + 0.37 * ph; // sweep tasto -> ponticello
          v.fingerPosition = 0.1 + 0.5 * ph;
          v.fingerPressure = 1; // finger hovering, not pressed (fingerOn off)
        }
        v.process(out);
        trace[i] = v.strings[A].bridgeForce;
      }
      return trace;
    };
    const still = run(false);
    const wandering = run(true);
    // the old bug detuned the ringing A by ~0.1% (the bridge filter's phase
    // delay follows its cutoff), drifting the traces to O(1) relative
    // difference. What remains is the genuine second-order (γ²) coupling —
    // A's ring reaches the played E, whose recolouring feeds back to A.
    let diff = 0;
    let ref = 0;
    for (let i = 0; i < still.length; i++) {
      diff += (still[i] - wandering[i]) ** 2;
      ref += still[i] ** 2;
    }
    expect(ref).toBeGreaterThan(0); // the A string is genuinely ringing
    expect(Math.sqrt(diff / ref)).toBeLessThan(0.02);
  });

  it("a firm stop on an open-string node leaves no partial ringing on", () => {
    // A fifth up, the 2nd partial has a node of the open string's 3rd mode
    // right under the finger: a point damper never touches it.
    const lateSecondPartial = (ratio: number): number => {
      const v = new ViolinSim(FS_NODE, STRINGS.map((s) => s.spec), 0);
      v.bowPosition = 0.85;
      v.fingerOn = true;
      v.fingerPressure = 1;
      v.fingerPosition = 1 - 1 / ratio - FINGER_RADIUS;
      v.process(new Float32Array(FS_NODE * 0.1)); // let the finger settle
      v.pluck(0.48, 0.16);
      const out = new Float32Array(FS_NODE * 2.3);
      v.process(out);
      const f = STRINGS[0].spec.f0 * ratio;
      return level(out, 2 * f, 2.0) - level(out, f, 0.2);
    };
    expect(lateSecondPartial(3 / 2)).toBeLessThan(-60); // was -35 dB
  });

  it("stays finite and bounded under hard playing (coupling is passive)", () => {
    const v = makeViolin(G);
    v.bowOn = true;
    v.bowVelocity = 0.5;
    v.bowForce = 1.4;
    v.bowPosition = 0.7; // sul tasto, hard: the nastiest regime
    const out = render(v, 3.0);
    expectNoNaN(out);
    for (const s of v.strings) {
      expect(Number.isFinite(s.amplitude())).toBe(true);
      expect(s.amplitude()).toBeLessThan(5);
    }
  });

  it("stays silent and finite with no excitation", () => {
    const v = makeViolin(A);
    const out = render(v, 0.3);
    expectNoNaN(out);
    expect(rms(out, 0.1, 0.3)).toBeLessThan(1e-6);
  });
});

describe("a still or barely moving bow with the hair laid flat", () => {
  // Regression: the finite-hair junction applied a friction force worked out
  // from a lagging average of the string's velocity to the velocity itself, so
  // it pumped the string. With the Hair control up, a motionless bow resting on
  // a string kept it sounding forever (rms 0.02-0.1, ordinary bowing being
  // 0.1-0.35). A bow at rest has no energy to give: it can only damp.
  const SHARES = [0.5, 0.8, 1]; // of the hair on the string

  /** Bow string `k` until it speaks, change the bow speed to `vel`, and return
   * the level `seconds` later (the bow stays on the string throughout). */
  const levelAfter = (k: number, share: number, node: number, vel: number, seconds: number): number => {
    const v = makeViolin(k);
    v.bowHair = share;
    if (node > 0) {
      v.fingerOn = true;
      v.fingerPosition = node - FINGER_RADIUS;
      v.fingerPressure = 1;
    }
    v.bowOn = true; // default force 0.3 and position 0.88
    v.bowVelocity = 0.2;
    render(v, 1);
    expect(v.getState().rms).toBeGreaterThan(0.05);
    v.bowVelocity = vel;
    expectNoNaN(render(v, seconds));
    return v.getState().rms;
  };

  it("lets every string die away under a still bow, open and stopped", () => {
    for (const share of SHARES)
      for (const k of [G, D, A, E])
        for (const node of [0, 0.33])
          expect(levelAfter(k, share, node, 0, 2.5), `string ${k} node ${node} hair ${share}`).toBeLessThan(1e-3);
  }, 60000);

  it("sounds a creeping bow no louder than a point contact does", () => {
    for (const k of [G, D])
      for (const vel of [0.0005, 0.002]) {
        const point = levelAfter(k, 0, 0, vel, 2.5);
        expect(levelAfter(k, 1, 0, vel, 2.5), `string ${k} speed ${vel}`).toBeLessThan(point * 2.5);
      }
  }, 60000);

  it("damps a string plucked at an angle, in both its directions", () => {
    // stringAmplitudes() counts the second polarisation as well as the bowed
    // direction, so neither may keep ringing under a still bow.
    const ring = (k: number, node: number, share: number, bow: boolean): number => {
      const v = makeViolin(k);
      v.bowHair = share;
      if (node > 0) {
        v.fingerOn = true;
        v.fingerPosition = node - FINGER_RADIUS;
        v.fingerPressure = 1;
        render(v, 0.05);
      }
      v.pluck(0.7, PLUCK_CONTACT, Math.PI / 4);
      render(v, 0.1);
      v.bowOn = bow; // default force and position, velocity 0
      render(v, 1.5);
      return v.stringAmplitudes()[k];
    };
    for (const k of [G, D, A, E])
      for (const node of [0, 0.33]) {
        const lifted = ring(k, node, 0, false);
        for (const share of [0, ...SHARES])
          expect(ring(k, node, share, true), `string ${k} node ${node} hair ${share}`).toBeLessThan(
            Math.max(1e-4, lifted * 0.1),
          );
      }
  }, 60000);

  it("damps a plucked string in the slip branch too", () => {
    // so light a bow that the ringing string keeps breaking away and slipping
    const ring = (share: number, bow: boolean): number => {
      const v = makeViolin(G);
      v.bowHair = share;
      v.bowForce = 0.004;
      v.pluck(0.7, PLUCK_CONTACT);
      v.bowOn = bow;
      render(v, 0.2);
      if (bow) expect(v.getState().slipRatio).toBeGreaterThan(0.2);
      render(v, 0.6);
      return v.stringAmplitudes()[G];
    };
    for (const share of SHARES) expect(ring(share, true)).toBeLessThan(ring(share, false) * 0.8);
  }, 30000);
});
