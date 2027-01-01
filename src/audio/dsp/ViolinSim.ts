/**
 * The whole instrument: four StringSim waveguides terminated on ONE bridge.
 *
 * On a real violin the strings are not independent — they all bear on the
 * same bridge, and the bridge is where sympathetic resonance lives: the
 * played string shakes the bridge, the bridge shakes the other strings, and
 * only partials that coincide with a sibling string's own modes accumulate
 * (everything else cancels within a round trip). This class models that
 * junction physically rather than faking it with resonators:
 *
 * With velocity waves and per-string impedance Z = 1, a bridge of admittance
 * Y_B(z) common to all N strings gives a bridge velocity
 *
 *   v_B = Γ(z) · Σ_k v_k⁺,   Γ = 2·Y_B / (1 + N·Y_B),
 *
 * and each string's reflection v_k⁻ = v_B − v_k⁺. The uncoupled model's
 * reflection is −H_k(v_k⁺), i.e. the (1 − H_k) shortfall per bounce is
 * exactly what the bridge takes out of string k — partly dissipated, partly
 * radiated through the body (the output tap), partly handed to the other
 * strings. So each string keeps its own termination filter (loss +
 * dispersion, unchanged), and the junction adds the cross-transmission term:
 * string k receives γ · Σ_{j≠k} H_j(v_j⁺), the loss-filtered waves its
 * siblings delivered to the bridge this very sample. Using the H_j-filtered
 * wave as the transmitted signal is the physical choice — it is the part of
 * the wave the bridge actually receives — and the shared filtering means the
 * coupling, like a real bridge, passes mid/high frequencies more readily.
 *
 * The coupling is two-way: the played string also loses energy into (and is
 * minutely pulled by) its sympathizers, as on the instrument. γ is small, so
 * the worst-case coupled loop gain stays comfortably below the strings' own
 * round-trip losses — see the stability test in test/violinsim.test.ts.
 *
 * The body is likewise shared: one modal filter bank driven by the SUM of
 * the bridge forces, because the top plate feels one bridge, not four.
 * Consequences that fall out for free, all real: switching strings leaves
 * the old string ringing until it decays (under the finger that stopped it,
 * see FINGER_RELAX_S); a lifted finger leaves the open string sounding quietly;
 * sympathetic ring-on is audible after the played note stops; slightly
 * detuned near-coincidences beat instead of blooming.
 *
 * DOUBLE STOPS. One bow can sound two neighbouring strings, each with its own
 * finger. Both see the same bow speed and contact point, and the bow's weight is
 * shared between them (see `bowShare`). The two bowed strings meet only at the
 * bridge, like any others. See MODEL_NOTES "Double stops".
 */

import { BRIDGE_ADMITTANCE, MEASURED_BODY } from "./bodyModes";
import type { BodyModel } from "./bodyModes";
import { ModalBank } from "./ModalBank";
import { BodyOutput, StringSim } from "./StringSim";
import type { SimState, StringSpec } from "./StringSim";

/**
 * The finger left behind by a string crossing. Whisking it off at once drops
 * the stopped note's energy into the open string, which then rings on under the
 * next note. A player leaves the finger down but stops pressing: so it relaxes,
 * from pressure FINGER_RELAX_FROM to FINGER_RELAX_TO (about a harmonic touch)
 * over FINGER_RELAX_S, and is then gone. A slack finger soaks up the string's
 * motion, so the old note fades under it instead of ringing on or being cut
 * off, and the open string is soon free to ring in sympathy.
 * One that the player keeps down (keptFingers) does so only when it is let go.
 * See MODEL_NOTES "Fingers left down".
 */
const FINGER_RELAX_S = 0.35;
const FINGER_RELAX_FROM = 0.6;
const FINGER_RELAX_TO = 0.1;

/**
 * Bridge cross-transmission γ: the fraction of each string's loss-filtered
 * incoming bridge wave handed to EACH other string per reflection. Physically
 * this is a small share of the termination's (1 − H) energy shortfall. The
 * audible sympathetic level is γ amplified by the receiving string's Q — a
 * receiving round-trip gain of ~0.994 builds an on-coincidence resonance up
 * by ~×160 — so γ ≈ 1e-3 lands the open-string ring around 15–20 dB below
 * the played note at a perfect unison: clearly there, gently, as on the
 * instrument. It also keeps the coupled system safely passive: the worst
 * fully-coincident loop eigenvalue grows by only (N−1)·γ ≈ 0.003.
 */
const BRIDGE_COUPLING = 0.0015;

/**
 * String wave impedances G, D, A, E in kg/s, for `bodyCoupling`: a violin's, from the
 * tensions in src/instrument.ts. Typical values, not measurements of the violin the body
 * comes from.
 */
const STRING_IMPEDANCE = [0.343, 0.234, 0.191, 0.178];

export class ViolinSim {
  readonly strings: StringSim[];
  /** Seconds since the bow and hand left each string (unused on the played one). */
  private sinceLeft: number[];

  // --- control inputs, mirroring StringSim's; they act on the played string
  bowOn = false;
  bowVelocity = 0;
  bowForce = 0.3;
  bowPosition = 0.88;
  bowHair = 0.8; // how much of the hair is on the string: see StringSim.bowHair
  fingerOn = false;
  fingerPosition = 0.3;
  fingerPressure = 0;
  // --- a double stop's other string (see selectString): its own finger, the same bow
  secondFingerOn = false;
  secondFingerPosition = 0.3;
  secondFingerPressure = 0;
  /** The part of the bow's weight resting on the second string of a double stop,
   * 0..1. It is the angle of the bow in units that do not depend on the violin.
   * Each string gives way under the hair like a spring of stiffness
   * k = T / (L b (1 - b)), some 1.2 to 2.2 N/mm at the usual contact point b, so
   * a bow of weight F tilted by an angle a from the level where it rests on both
   * alike, over strings d apart, moves k d a / 2 of its weight to one of them.
   * Within the 2F / (k d) (3 to 5 degrees for 1 N, less the hair's own give)
   * between lifting off one and off the other, the share is linear in the angle.
   * A finger lowers its string by a fraction of a millimetre, which is
   * as much as the string gives, so a player has to tilt for it: here the player
   * asks for the share, and the tilt that achieves it is taken as done. */
  bowShare = 0.5;
  /** The strings whose finger stays firmly down once the bow has left them, so that they ring on: 1 for the
   * lowest, 2, 4 and 8, added up. When a string is taken out, its finger relaxes and lifts (FINGER_RELAX_S). */
  keptFingers = 0;
  bodyMix = 1;
  masterGain = 0.9;

  /** EXPERIMENTAL, off by default. 0 = the strings meet at a nearly rigid
   * bridge (BRIDGE_COUPLING only). Above 0 they share the MEASURED bridge
   * admittance, scaled by this factor (1 = as measured): the bridge then moves,
   * and body resonances damp, detune and couple the strings. Replaces the γ
   * coupling. Passive at any value >= 0; see MODEL_NOTES.md for what it does to
   * tuning and why it is not on. */
  bodyCoupling = 0;

  private played: number;
  private second = -1; // the other string under the bow, or none

  // shared body: one bridge drives one top plate (the same output chain the
  // solo StringSim path uses — see BodyOutput)
  private output: BodyOutput;

  // bridge admittance for bodyCoupling, and the string impedances loading it
  private bridge: ModalBank;
  private z: Float64Array;
  private zSum: number;
  private bridgeLive = false; // the bridge holds motion from a coupled block

  // per-sample scratch for the junction (no allocation in process())
  private rWave: Float64Array;

  constructor(sampleRate: number, specs: StringSpec[], playedIdx = 0, body: BodyModel = MEASURED_BODY) {
    this.strings = specs.map((spec) => {
      const sim = new StringSim(sampleRate);
      sim.setString(spec);
      return sim;
    });
    this.sinceLeft = specs.map(() => Infinity);
    this.played = Math.min(this.strings.length - 1, Math.max(0, playedIdx));
    this.rWave = new Float64Array(this.strings.length);
    this.output = new BodyOutput(sampleRate, body);
    this.bridge = new ModalBank(BRIDGE_ADMITTANCE, sampleRate);
    this.z = Float64Array.from(specs, (_, k) => STRING_IMPEDANCE[k] ?? STRING_IMPEDANCE[0]);
    this.zSum = this.z.reduce((a, b) => a + b, 0);
  }

  /** Move the bow/finger to another string. Nothing is reset: the string
   * just left keeps ringing and decays on its own, as on the instrument, and
   * a finger stopping it relaxes and lifts (FINGER_RELAX_S).
   *
   * With a neighbouring `second` string the bow rests on both. A string that
   * stays under the bow, in either place, plays on. */
  selectString(idx: number, second = -1): void {
    if (!(idx >= 0 && idx < this.strings.length)) return;
    // one bow reaches no further than the next string
    if (Math.abs(second - idx) !== 1 || !(second >= 0 && second < this.strings.length)) second = -1;
    for (const left of [this.played, this.second]) {
      if (left >= 0 && left !== idx && left !== second) this.sinceLeft[left] = 0;
    }
    this.played = idx;
    this.second = second;
  }

  get playedIndex(): number {
    return this.played;
  }

  /** The other string of a double stop, or -1. */
  get secondIndex(): number {
    return this.second;
  }

  /** Pluck the played string (at its current bow position, or `at`: see StringSim.pluck). A pluck happens
   * between blocks, so the string first needs the controls as they are now:
   * process() last gave them to it a block ago, or never, if this string has
   * only just been selected. */
  pluck(force: number, contactWidth?: number, angle?: number, at?: number): void {
    const s = this.strings[this.played];
    this.applyControls(s);
    s.beginBlock(); // the bridge filter follows the contact point too
    s.pluck(force, contactWidth, angle, at);
  }

  private applyControls(s: StringSim): void {
    s.contact = true;
    s.bowOn = this.bowOn;
    s.bowVelocity = this.bowVelocity;
    s.bowForce = this.bowForce;
    s.bowPosition = this.bowPosition;
    s.bowHair = this.bowHair;
    s.fingerOn = this.fingerOn;
    s.fingerPosition = this.fingerPosition;
    s.fingerPressure = this.fingerPressure;
    if (this.second >= 0) s.bowForce *= 1 - this.bowShare;
  }

  private applySecondControls(s: StringSim): void {
    this.applyControls(s);
    s.bowForce = this.bowForce * this.bowShare;
    s.fingerOn = this.secondFingerOn;
    s.fingerPosition = this.secondFingerPosition;
    s.fingerPressure = this.secondFingerPressure;
  }

  /** Instantly silence the whole instrument. */
  reset(): void {
    this.sinceLeft.fill(Infinity);
    for (const s of this.strings) s.reset();
    this.output.clear();
    this.bridge.clear();
  }

  getState(): SimState {
    // pitch/slip/bowing describe the played string; level describes the mix
    const st = this.strings[this.played].getState();
    st.rms = this.output.rms;
    return st;
  }

  /** Per-string vibration amplitudes (each StringSim's slow bridge-wave
   * envelope), indexed like `strings`. Feeds the visualisation: an unplayed
   * string ringing — sympathetically, or decaying after the bow left it —
   * brightens in proportion. */
  stringAmplitudes(): number[] {
    return this.strings.map((s) => s.amplitude());
  }

  /** Render `out.length` mono samples of the whole instrument. */
  process(out: Float32Array): void {
    const sims = this.strings;
    const n = sims.length;
    for (let k = 0; k < n; k++) {
      const s = sims[k];
      if (k === this.played) {
        this.applyControls(s);
      } else if (k === this.second) {
        this.applySecondControls(s);
      } else {
        // nothing touches an unplayed string: no bow, no finger (but for the
        // one still lifting off a string just left) — and no inherited
        // geometry either. Positions keep their last values (the
        // transparent finger junction makes them acoustically moot), and
        // contact=false pins the bridge filter to the string's neutral
        // darkness so the played string's bow can't colour or retune a
        // string that is merely ringing.
        s.contact = false;
        s.bowOn = false;
        if ((this.keptFingers >> k) & 1 && this.sinceLeft[k] === 0) {
          s.beginBlock();
          continue;
        }
        const relaxed = this.sinceLeft[k] / FINGER_RELAX_S;
        if (relaxed >= 1) s.fingerOn = false;
        else {
          s.fingerPressure = Math.min(
            s.fingerPressure,
            FINGER_RELAX_FROM + (FINGER_RELAX_TO - FINGER_RELAX_FROM) * relaxed
          );
        }
        this.sinceLeft[k] += out.length / s.fs;
      }
      s.beginBlock();
    }

    this.output.bodyMix = this.bodyMix;
    this.output.masterGain = this.masterGain;

    if (this.bodyCoupling > 0) {
      this.processCoupled(out);
      this.bridgeLive = true;
      return;
    }
    if (this.bridgeLive) {
      // don't keep the bridge's motion for whenever coupling is next turned on
      this.bridge.clear();
      this.bridgeLive = false;
    }

    const r = this.rWave;
    for (let i = 0; i < out.length; i++) {
      // gather every string's loss-filtered incoming bridge wave first…
      let sum = 0;
      for (let k = 0; k < n; k++) {
        sims[k].tickBridgeRead();
        r[k] = sims[k].atTheBridge;
        sum += r[k];
      }
      // …then reflect, each string receiving its siblings' transmission,
      // and sum the raw bridge forces into the one top plate
      let force = 0;
      for (let k = 0; k < n; k++) {
        sims[k].bridgeIn = BRIDGE_COUPLING * (sum - r[k]);
        sims[k].tickComplete();
        force += sims[k].bridgeForce;
      }

      // --- output: total bridge force -> the shared body/output chain
      out[i] = this.output.process(force);
    }
  }

  /**
   * The same loop with all strings on one moving bridge. String k arrives with
   * the lossy, dispersed wave u_k and pushes with Z_k (2 u_k - v), so with the
   * bridge admittance split into its instantaneous part d and its memory m,
   *
   *   v = d F + m,   F = S - v ΣZ,   S = 2 Σ Z_k u_k   =>   v = (d S + m) / (1 + d ΣZ)
   *
   * and the reflection is v - u_k. No delay-free loop is approximated away, all
   * modes have positive mobility and u_k has passed only losses and allpasses,
   * so the junction can never return more energy than it received.
   *
   * Only the main direction meets the junction. A plucked string's second one
   * (SecondPolarisation) keeps its own passive termination and is still heard
   * through the body, but the other strings do not feel it here: its one-way
   * share would be energy that its own line never gives up.
   */
  private processCoupled(out: Float32Array): void {
    const { strings: sims, bridge, z } = this;
    const c = this.bodyCoupling;
    const n = sims.length;
    const d = c * bridge.direct;
    const norm = 1 / (1 + d * this.zSum);
    // the body hears the net force that moves the bridge, in the units of the
    // uncoupled path (one incoming wave) for a string of average impedance
    const toWave = n / (2 * this.zSum);
    for (let i = 0; i < out.length; i++) {
      let s = 0;
      for (let k = 0; k < n; k++) {
        sims[k].tickBridgeRead();
        s += 2 * z[k] * sims[k].bridgeWave;
      }
      const v = (d * s + c * bridge.memory()) * norm;
      let force = s - v * this.zSum;
      bridge.process(force);
      for (let k = 0; k < n; k++) {
        sims[k].bridgeIn = v;
        sims[k].tickComplete();
        // heard louder right at the bridge (StringSim.louder), which the bridge itself does not feel
        const { louder, bridgeWave, secondForce } = sims[k];
        force += z[k] * ((louder - 1) * (2 * bridgeWave - v) + louder * 2 * secondForce);
      }
      out[i] = this.output.process(force * toWave);
    }
    bridge.flush();
  }
}
