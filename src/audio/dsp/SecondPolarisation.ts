/**
 * The string's second direction of motion: toward the instrument, normal to
 * the top plate, where StringSim's own waveguide moves along the bow.
 *
 * Both directions share one string (same length, tension, stiffness and
 * finger) and differ in the bridge. A bridge rocks easily along the bowing
 * direction, which is how it takes energy from the string and drives the body;
 * pushed straight down it hardly yields, so motion that way loses little per
 * bounce, rings longer and is heard more quietly. A pluck released at an angle
 * starts both, and the sum decays in two stages: a prompt sound, then a quiet
 * aftersound (Weinreich's account of the piano).
 *
 * The two lines are the bridge's PRINCIPAL axes, in which its reflection
 * matrix is diagonal, so they run independently: the two-way bridge coupling
 * is already accounted for by how the pluck is resolved onto them. Taking the
 * bowing direction as one axis means a bow cannot start the other.
 *
 * No wave passes between the lines. They do share one tension: StringSim adds
 * both amplitudes when it works out how far loud playing sharpens the string,
 * so each can shift the other's pitch slightly. Every reflection is <= 1, so
 * the line is passive, and it sleeps, costing nothing, until a pluck starts it. See MODEL_NOTES.md.
 */

import { AllpassDispersion, DelayLine, OnePoleLP, Tap } from "./filters";

/** Share of the main direction's broadband bridge loss that this one suffers. */
const BRIDGE_LOSS_SHARE = 0.1;
/** Share of the main bridge filter's lowpass coefficient: less high-frequency
 * loss too. Its shorter phase delay is made up in the line (trimD), so the two
 * directions stay in tune and their partials do not beat. */
const BRIDGE_DARKNESS_SHARE = 0.5;
/** How strongly this direction drives the bridge (and so the body and the
 * other strings), relative to the main one:
 * about sqrt(BRIDGE_LOSS_SHARE), the share of power it hands the bridge. */
const BRIDGE_GAIN = 0.3;
/** Per-bounce reflection left when a bow bears on the string: hair clamps this
 * motion too, so a stroke is not accompanied by an old pluck's aftersound. */
const BOWED_REFLECTION = 0.85;
/** Mean-square wave below which the line goes back to sleep (~-90 dB,
 * about -100 dB at the body). */
const SLEEP_LEVEL2 = 1e-9;

export class SecondPolarisation {
  /** True while ringing. StringSim skips tick() otherwise. */
  active = false;
  /** Wave at the bridge this sample, and its share of the body drive. */
  atBridge = 0;
  bridgeForce = 0;
  /** What it hands the other strings this sample. They hand nothing back, so
   * this adds no feedback loop. */
  transmitted = 0;
  /** Resolution of a pluck onto the two directions (cos, sin of its angle). */
  mainShare = 1;
  share = 0;
  private amount = 0;

  // nut -> finger (A) and finger -> bridge (D: StringSim's B and C as one)
  private aR: DelayLine;
  private aL: DelayLine;
  private dR: DelayLine;
  private dL: DelayLine;
  private tap = new Tap();
  private lp = new OnePoleLP();
  private disp1 = new AllpassDispersion();
  private disp2 = new AllpassDispersion();
  private material = new OnePoleLP(); // the string's own damping (StringSim)
  private trimD = 0;
  private level2 = 0;
  private levelCoeff: number;

  constructor(sampleRate: number, maxDelay: number) {
    this.aR = new DelayLine(maxDelay);
    this.aL = new DelayLine(maxDelay);
    this.dR = new DelayLine(maxDelay);
    this.dL = new DelayLine(maxDelay);
    this.levelCoeff = 1 - Math.exp(-1 / (0.03 * sampleRate));
  }

  setAmount(amount: number): void {
    this.amount = Math.min(1, Math.max(0, amount));
    if (this.amount === 0) this.clear();
  }

  /** Point the coming pluck `angle` radians out of the bowing plane. */
  aim(angle: number): void {
    const a = this.amount * Math.min(Math.PI / 2, Math.max(0, angle));
    this.mainShare = Math.cos(a);
    this.share = Math.sin(a);
  }

  /** Per-block: follow the main direction's bridge filter, then sleep if the
   * motion has died away. */
  beginBlock(lp: OnePoleLP, dispersion: number, material: OnePoleLP): void {
    if (!this.active) return;
    this.lp.a = BRIDGE_DARKNESS_SHARE * lp.a;
    this.trimD = 0.5 * (lp.phaseDelay() - this.lp.phaseDelay());
    this.lp.gain = 1 - BRIDGE_LOSS_SHARE * (1 - lp.gain);
    this.disp1.c = this.disp2.c = dispersion;
    this.material.a = material.a;
    if (this.level2 < SLEEP_LEVEL2) this.clear();
  }

  /** Release the held shape in this direction. `profile` is the main
   * direction's right-going wave against signed distance from the contact
   * point; dA is 0 when a firm finger isolates the nut side. */
  pluck(profile: (s: number) => number, dA: number, dB: number, dC: number, held: number): void {
    if (this.share === 0) return;
    this.active = true;
    this.level2 = Math.max(this.level2, 1); // awake until measured otherwise
    const load = (line: DelayLine, len: number, posAt: (tau: number) => number, dir: 1 | -1): void => {
      for (let tau = 1; tau <= Math.ceil(len) + 2; tau++) {
        const s = Math.max(-(dA + dB + held), Math.min(dC, posAt(tau)));
        line.addAt(tau, dir * this.share * profile(s));
      }
    };
    load(this.dR, dB + dC, (tau) => tau - dB, 1);
    load(this.dL, dB + dC, (tau) => dC - tau, -1);
    this.material.addSteady(this.share * profile(-dB - held));
    if (dA > 0) {
      load(this.aL, dA, (tau) => -(dB + held + tau), -1);
      load(this.aR, dA, (tau) => -(dB + held + dA - tau), 1);
    }
  }

  /** One sample, with the main direction's current geometry and contacts
   * (`rf`, `flesh`: the finger's damping and its extra loss on the nut side). */
  tick(dA: number, dD: number, nut: number, rf: number, flesh: number, bowForce: number): void {
    const tap = this.tap.set(dA);
    const atNut = this.aL.readAt(tap);
    const aFng = this.aR.readAt(tap);
    tap.set(dD + this.trimD);
    const dFng = this.dL.readAt(tap);
    const atBridge = this.dR.readAt(tap);

    const filtered = this.lp.process(atBridge);
    let out = -this.disp2.process(this.disp1.process(filtered));
    if (bowForce > 1e-4) out *= 1 - (1 - BOWED_REFLECTION) * Math.min(1, bowForce / 0.1);

    const vF = (2 / (2 + rf)) * (aFng + dFng);
    this.aR.write(-nut * atNut);
    this.aL.write((1 - flesh) * (vF - aFng));
    this.dR.write(this.material.process(vF - dFng));
    this.dL.write(out);

    this.level2 += this.levelCoeff * (atBridge * atBridge - this.level2);
    this.atBridge = atBridge;
    this.transmitted = BRIDGE_GAIN * filtered;
    this.bridgeForce = BRIDGE_GAIN * atBridge;
  }

  clear(): void {
    this.active = false;
    this.atBridge = this.bridgeForce = this.transmitted = this.level2 = 0;
    for (const d of [this.aR, this.aL, this.dR, this.dL]) d.clear();
    this.material.clear();
    this.lp.clear();
    this.disp1.clear();
    this.disp2.clear();
  }
}
