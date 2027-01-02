/**
 * Physical model of a single bowed/plucked string.
 *
 * Topology: a digital waveguide split into three segments by two scattering
 * junctions, using velocity waves (string wave impedance normalised to Z = 1):
 *
 *   nut |--- segment A ---| finger |--- segment B ---| bow |--- segment C ---| bridge
 *
 * - The NUT reflects with a near-unity inverting coefficient.
 * - The FINGER junction is a variable damper of resistance Rf pressed against
 *   the string. Rf = 0 is a transparent (open string) junction; small Rf is a
 *   light harmonic touch (it absorbs every mode that does not have a node at
 *   the touch point, leaving the natural harmonic); large Rf approaches a
 *   rigid stop, which shortens the speaking length to finger->bridge. Held
 *   part-way between, the contact is dry friction instead: it grips and slips,
 *   and the string buzzes (see HALF_* and fingerVelocity).
 * - The BOW junction applies the classic stick-slip friction model
 *   (McIntyre/Schumacher/Woodhouse): a hyperbolic kinetic friction curve,
 *   solved in closed form (quadratic) each sample, optionally with the friction
 *   coefficients thermally modulated (temperature-dependent rosin, a hysteresis
 *   that widens the Helmholtz regime — see THERMAL_* and StringSpec.thermal).
 *   Plucks (plectrum/finger pizz) happen at the same point, but are not
 *   injected at all: a pluck is a RELEASE, so pluck() loads the held triangle
 *   into the delay lines as an initial condition and lets it go (see there).
 * - The BRIDGE reflects through a one-pole loss/brightness filter and a pair
 *   of allpasses that model string stiffness (dispersion / inharmonicity).
 *   The transmitted bridge force drives a modal body filter (bodyModes.ts).
 *
 * Everything is pure TypeScript with no Web Audio dependency, so the model is
 * unit-testable in Node and runs comfortably in real time inside an
 * AudioWorklet (single string, ~10 arithmetic-light ops per sample — no WASM
 * required).
 */

import {
  AllpassDispersion,
  DCBlocker,
  DelayLine,
  OnePoleLP,
  Smoother,
  Tap,
  flushed,
} from "./filters";
import { MEASURED_BODY } from "./bodyModes";
import type { BodyModel } from "./bodyModes";
import { ModalBank } from "./ModalBank";
import { SecondPolarisation } from "./SecondPolarisation";
import { MAX_STOP_NODE, TOUCH_BOW_CLEARANCE, fleshReach } from "../../instrument";

export interface StringSpec {
  /** Open-string fundamental in Hz. */
  f0: number;
  /** Bridge reflection brightness: 0 = bright, 1 = dark. */
  darkness: number;
  /** Round-trip loss, 0..1 (0.999 rings long). */
  loss: number;
  /** Stiffness/dispersion amount 0..1. */
  stiffness: number;
  /**
   * Tension-modulation coefficient (geometric nonlinearity): large-amplitude
   * vibration stretches the string and raises its pitch, most audibly on the
   * low, floppy strings when driven hard sul tasto. 0 disables the effect.
   * This is the coefficient at the reference tension (see `tension`).
   */
  nonlinearity: number;
  /**
   * Relative string tension, 1 = the model's reference (omitted => 1). The
   * geometric pitch-drift coefficient is ~EA/T₀ (axial stiffness over rest
   * tension), so it scales as 1/tension: a tighter string stretches less for a
   * given vibration amplitude and drifts less in pitch. Raising this above 1
   * makes the string more pitch-STABLE — the drift shrinks everywhere in
   * proportion, leaving an audible bend only under the hardest, fastest
   * sul-tasto strokes on the low strings — which is how modern high-tension
   * strings behave. It does NOT change f0 (the string stays tuned to the same
   * note; physically a higher-tension string at this pitch is a heavier one),
   * only the amplitude-dependent sharpening. The effective nonlinearity is
   * `nonlinearity / tension`, so tension = 2 halves the cents of drift.
   */
  tension?: number;
  /**
   * Reference vibration amplitude (bridge-wave amp², the quantity
   * `StringSim.amplitude()` squares) at which the tension-modulation detune is
   * zero — i.e. the amplitude the open string sounds *exactly* f0. A real
   * string is always vibrating when its pitch is heard, and a violinist tunes
   * it while bowing ORDINARIO, so f0 is by definition the ordinary-bow pitch,
   * not the (never-heard) zero-amplitude rest pitch. Set this to the string's
   * measured ordinario amp² so an ordinary bow reads f0 and only louder-than-
   * ordinario amplitude sharpens (see NL_AMP2_* and delayTargets). Omitted, it
   * defaults to NL_AMP2_REF_DEFAULT — the historical knee — so a bare spec (the
   * unit tests) keeps the original curve unchanged.
   */
  nlAmp2Ref?: number;
  /**
   * How freely the string rolls under the bow, ~0..1 (0, or omitted, disables
   * it): the torsional admittance as a fraction of the transverse one. The bow
   * drives the string *surface*, which twists as well as translates, and the
   * twist is heavily damped. So the bow point is not a rigid stop while it sticks,
   * and an attack's aperiodic energy has somewhere to go.
   * See ROLL_RETURN and StringSim.tickComplete.
   */
  torsional?: number;
  /**
   * Thermal (plastic) friction amount, ~0..1 (0, or omitted, disables it).
   * Real rosin friction is temperature-dependent, not velocity-dependent
   * (Smith & Woodhouse 2000): the contact flash-heats as it slips, the rosin
   * softens, and the friction coefficients drop — but the heat (and so the
   * softening) LAGS the sliding by the flash-contact time constant, which turns
   * the friction curve into a hysteresis loop that stabilises attacks and
   * widens the Helmholtz regime. This amount scales how strongly the modelled
   * contact temperature softens the coefficients (see THERMAL_* and
   * StringSim.tickComplete); 0 leaves the classic velocity curve untouched.
   */
  thermal?: number;
  /**
   * How much of a pluck's angle out of the bowing plane counts, 0..1 (0, or
   * omitted, disables it). The part of the pull aimed at the instrument rings
   * in a second, longer-lived direction and gives the note a two-stage decay
   * (see SecondPolarisation). Bowing from silence is unaffected at any amount.
   * Bowing while a pluck still rings, on this string or another, is not:
   * mainly because the pluck left less motion in the bowing plane, and slightly
   * through the shared tension and the bow damping the second direction.
   */
  polarisation?: number;
  /** Internal damping: how fast (1/s) a wave of 1 kHz fades by bending the string. It grows
   * with the square of the frequency. 0, or omitted, for none beyond `darkness` and `loss`. */
  bendLoss?: number;
  /** Characteristic impedance, sqrt(tension x mass per length), relative to the average of the
   * instrument's strings (1, or omitted). The same motion of a heavier string pushes the bridge harder. The
   * bow needs no such term: a player presses a heavier string more, and `bowForce` is that already. */
  impedance?: number;
  /** The bow's hair: how wide the ribbon is, as a fraction of the open string (0, or omitted, for a point),
   * and how much the whole of it gives lengthwise, as a share of the string's own give. See MAX_BUNDLES. */
  hair?: { width: number; gives: number };
  /** Bow force on the string per unit of `bowForce`: 1, or omitted, for a violin's bow. */
  bowWeight?: number;
}

export interface SimState {
  rms: number;
  slipRatio: number; // fraction of recent samples in slip phase (bowing texture)
  freq: number; // current fundamental implied by delay lengths
  bowing: boolean;
}

const MU_S = 0.8; // static friction coefficient
const MU_D = 0.3; // dynamic friction coefficient

// Thermal (plastic) friction. Rosin's friction is set by contact temperature,
// not sliding speed (Smith & Woodhouse 2000): the flash-contact heats while the
// string slips, the rosin softens and the friction falls — then recovers as the
// contact cools between slips. Because the heat lags the sliding by the (short)
// flash time constant, the coefficient the friction curve uses this sample
// depends on the RECENT slip history, not just the instantaneous velocity: the
// curve opens into a hysteresis loop. That lag damps the runaway that makes the
// velocity curve over-capture spurious regimes, so it stabilises attacks and
// widens the Helmholtz wedge. See MODEL_NOTES.md.
//
// Cheap lumped model (cf. the torsional note): one scalar contact temperature T
// per string, first-order like a Smoother. Heating during slip is the
// frictional power T += THERMAL_KHEAT · fFric · |vSlip|; cooling every sample is
// T -= T / tauCool. The DYNAMIC coefficient is softened by θ(T) = 1/(1 + β·T),
// falling with heat, and fed into the existing quadratic in place of the
// constant. We modulate only muD (the slip branch), not the muS stick threshold:
// softening the threshold destabilises working Helmholtz (a non-monotone capture
// hole, lost ponticello brightness), so this is
// gated to slip. The per-string `thermal` amount scales β (so it is a
// no-op at 0 and monotone above it). The faithful version would replace this
// single pole with the 1-D heat-diffusion memory kernel (~1/√t half-order
// memory) of a real contact — heavier, but a truer temperature history.
const THERMAL_TAU_S = 0.0004; // flash-contact cooling time constant (~0.4 ms)
const THERMAL_KHEAT = 2.0; // frictional-power -> temperature gain
const THERMAL_BETA = 1.0; // base coefficient-softening sensitivity (scaled by spec.thermal)

// How fast a rolled string turns back, as a multiple of the open string's
// frequency. The bow holds the string's SURFACE, so the string can roll under the
// hair: at once and freely (the twist runs off along the string and is lost), but
// not for long, as the twist is a spring that takes over the force. Without the
// spring the bow would slip away over the rolling string and never drag it far
// enough to sound. Below this frequency the string moves with the bow; well above
// it, where the short piece between bow and bridge rings (f0 / beta), it gives way.
// See MODEL_NOTES "The string rolls under the bow".
const ROLL_RETURN = 0.3;

// Bow-speed gate for the attack-wedge effects (the string's roll and the
// thermal softening). Both widen the Helmholtz CAPTURE region — that is what
// makes an attack lock the fundamental — and both belong to a bow drawn ACROSS
// the string. When the bow is instead dragged ALONG the string with almost no
// transverse motion, the tiny residual |vBow| (pointer jitter) is all the model
// sees, and a widened capture region lets that jitter lock the string into a
// spurious, sustained, over-loud pitched tone — where a real motionless-across
// bow leaves the string silent (only the hair sounds). So fade both effects out
// below WEDGE_V1: a genuine stroke (|vBow| well above it, slow bows included)
// keeps the full wedge, while a near-stationary transverse contact reverts to
// the plain friction curve. The window sits far under real playing speeds
// (~0.05–0.3) yet above jitter, and — because it only scales the torsional/
// thermal DEVIATIONS, which are zero when those amounts are zero — it leaves the
// torsional = 0 / thermal = 0 behaviour byte-for-byte unchanged. See MODEL_NOTES.
const WEDGE_V0 = 0.005; // below this transverse speed: no wedge (plain curve)
const WEDGE_V1 = 0.02; // at/above this: full torsional + thermal wedge

// The bow's hair has a width: 8 to 10 mm of the string. While the string slides back under it, the two edges
// see the corner of its motion at different times, so one edge may slip while the other still holds. So the
// hair is a row of bundles, a sample apart along the string, each of which sticks or slides by itself, with its
// own share of the weight, its own heat and twist, and its own stretch lengthwise. Under a narrow
// ribbon part of the twist is one for them all, as there the string rolls largely as one piece (ROLLS_AS_ONE). Tilting the stick takes the
// weight off the bundles nearest the bridge (`bowHair`). See MODEL_NOTES.md, "The width of the hair".
const MAX_BUNDLES = 12;
/** Where the ribbon is narrower than this (samples: the cello's A and the violin's A and E) they are half a sample apart instead, and take two steps a sample. A sample apart there
 * would be two of them, and a tilted stick leaves the weight on one alone: under a point the string soon slips several times a period, which is harsh. */
const NARROW = 1.8;
/** How much of the string's twist is the same for all of the hair that touches it, where the ribbon is that narrow: the twist runs across it in no time. With none
 * the bundles fight one another, which hisses, most on the E. More of it is no better there, and shared under a wide ribbon too it costs right notes. */
const ROLLS_AS_ONE = 0.3;
/** Of the two steps a sample, how much of what leaves the hair at the first goes into the sample besides the second: with none of it what the hair does in between folds back as noise. */
const BETWEEN = 0.25;
/** Below this (Hz) the hair's own spring holds a bundle, and above it the bundle gives: sqrt(stiffness / mass) of the hair. */
const HAIR_SPRING_HZ = 540;
/** How much less weight the inner edge has than the outer, with the bow half tilted or more. */
const TILTED = 0.8;
/** The hand rolls the stick from one amount of hair to another in about this long (seconds). */
const HAIR_ROLLS_S = 0.03;
const BLOCK = 128;

/** Sul ponticello. The weight that it takes to keep a full note going grows steeply towards the bridge, so there an ordinary one only keeps
 * the upper harmonics going: the glassy sound. But the string beyond the bow cannot be shorter than a few samples, which on a violin's E is a
 * tenth of it, and the bow would play on as if it were there. So by as much as it is too far away it has less weight (`lighter` is the power: between 1 for the
 * most weight a full note bears and 2 for the least it needs), but no less than `least` for its speed, if it had that, or a high note would not sound. And it is heard louder, as the same bow moves the bridge more from nearer (`louder`: by the whole of it in theory, and here by what the G and D do). From `from` (the distance as a share of the string that
 * sounds) this comes in, and at `at` it is all there. Nothing is taken to be nearer than that, as the G and D hardly are. See MODEL_NOTES.md, "Sul ponticello". */
const GLASS = { from: 0.07, at: 0.04, lighter: 1.5, louder: 0.6, least: 0.5 };

/** A light touch nearer the bridge than this (samples) is worked out at the same distance from the nut. Every harmonic is as
 * strong at the one place as at the other, so it picks out the same ones, and between it and the bridge there is no room for the bow:
 * held off by the shortest segments, on a violin's E it never got past the 6th harmonic's node. See MODEL_NOTES "High harmonics". */
const TOUCH_ROOM = 8;
/** It goes back only this much further out, so that a finger that rests there does not go to and fro. */
const TOUCH_ROOM_BACK = 9;

// Terminating-node positions (fraction of the string from the nut) over which
// a stopped finger releases into the open string as it nears the nut. With the
// node at or below NUT_OPEN the string is fully open; the damping ramps back to
// a firm stop over the next NUT_FADE. Kept well clear of the first real stopped
// note (node ~0.056, a semitone above the open string).
const NUT_OPEN = 0.015;
const NUT_FADE = 0.03;

// Half-pressed finger: dry friction instead of a damper (see fingerVelocity and
// MODEL_NOTES "Half-pressed finger"). Pressed part-way, the fingertip pinches
// the string against the board too weakly to hold it: the string sticks until
// the tangential force beats the grip, then slides, and every re-grip catches
// the flesh a little differently — a buzz. The zone is a window of pressure
// between the harmonic touch (0.13) and the firm stop (1), both of which keep
// the plain linear damper untouched.
const HALF_IN0 = 0.18; // fades in over IN0..IN1 (clear of the harmonic touch)
const HALF_IN1 = 0.3;
const HALF_OUT0 = 0.65; // and back out over OUT0..OUT1 into the firm stop
const HALF_OUT1 = 0.8;
// Grip: the free string velocity at the finger (peaks ~0.7 under an ordinary
// bow) that breaks the hold. Exponential in pressure, as finger force is.
const HALF_GRIP = 0.025; // at pressure 0.3
const HALF_GRIP_SLOPE = 1.7; // decades per unit pressure
// A player leans on a half-pressed finger as they lean on the bow. A fixed grip
// is overpowered by a heavy bow (the string escapes to the open note or a
// harmonic) and stops cleanly under a light one, so the grip follows the bow
// force, as (force / REF)^EXP. HALF_GRIP is the value at the default force.
const HALF_BOW_REF = 0.45;
const HALF_BOW_EXP = 1.2;
const HALF_BOW_MIN = 0.6; // of REF: any looser and a light bow slips free too
// Each re-grip scales it log-uniformly by 10^±this. Without the scatter the
// slips phase-lock to the bow and the "buzz" is a clean, periodic tone.
const HALF_GRIP_SCATTER = 1;
// The flesh creeps while it holds, so the grip is re-drawn this often even
// without a slip — else one strong draw that a soft bow cannot break would
// hold for good, and the buzz would fall silent into a clean stop.
const HALF_REGRIP_S = 0.003;
// Only a HELD half-press buzzes: the contact fades out as the pressure runs
// ahead of its own ~40 ms average by LAG0..LAG1. A finger landing or lifting
// crosses the zone far too fast to qualify, so note changes and the attacks on
// them stay exactly as they were.
const HALF_HOLD_S = 0.04;
const HALF_LAG0 = 0.03;
const HALF_LAG1 = 0.08;
/** Damper resistance of a finger at pressure `q` (0..1). */
const fingerRf = (q: number): number => 200 * q * q * q + 8 * q;
const RF_FIRM = fingerRf(1); // while it grips, a half-press holds like a firm stop

// Tension-modulation reference amplitude (see delayTargets and
// StringSpec.nlAmp2Ref). The geometric (stretching) nonlinearity raises pitch
// with vibration amplitude — but a real string is ALWAYS vibrating when its
// pitch is heard, and a violinist tunes the open string while bowing it
// ORDINARIO. So the string's nominal f0 is by definition the pitch it sounds
// under an ordinary bow, NOT its (never-heard) zero-amplitude rest pitch: the
// detune is referenced to the ordinary-playing amplitude (per-string
// nlAmp2Ref), reading exactly f0 there and sharpening only ABOVE it (a hard
// sul-tasto stroke on the low, floppy strings audibly pushes sharp — the effect
// this models). Only the excess amplitude above the reference detunes: a window
// NL_AMP2_SPAN wide, scaled by NL_AMP2_GAIN to keep the ceiling (nl × 0.033,
// ~+20 cents on the G driven hard) for the loudest strokes.
//
// NL_AMP2_REF_DEFAULT is the historical knee (0.1), used when a spec omits
// nlAmp2Ref — a bare spec (the unit tests) keeps the original curve. The four
// real strings (instrument.ts) set nlAmp2Ref to their MEASURED ordinario amp²
// (~0.20–0.25), which sat WELL ABOVE this old knee — so every ordinary bow
// carried detune, a few to ~+9 cents sharp, worst on the low strings: an open A
// tuned to 440 sounded ~441 under an ordinary bow. Referencing each string to
// its own ordinario level fixes that while leaving the louder-than-ordinario
// sharpening (a bare spec's amp² still exceeds a real string's ordinario ref).
const NL_AMP2_REF_DEFAULT = 0.1;
const NL_AMP2_SPAN = 0.2;
const NL_AMP2_GAIN = 0.165;

// Pluck loudness compensation. A low pizzicato carries as much signal energy as
// a high one, but the ear's low-frequency roll-off (equal-loudness) makes it
// read far quieter — an open G thuds where the E rings. Tilt the pluck
// amplitude up toward the low end so the strings sound balanced, anchored at
// PLUCK_LF_REF_HZ (~the top string) with a gentle exponent, never attenuating
// (min gain 1) so the bright top strings are untouched, and capped so a very
// low string can't overdrive the model.
const PLUCK_LF_REF_HZ = 660;
const PLUCK_LF_TILT = 0.5;
const PLUCK_LF_MAX = 2.0;

// Pluck loudness vs string tension. A pluck is a DISPLACEMENT-controlled
// gesture — the player hooks the string, pulls it aside by however far the
// fingertip or plectrum carries it, and lets go — but the model excites the
// string with a FORCE pulse. The bridge force a released string carries is the
// tension resolved through the bend angle, F ~ T·y₀/(L·β(1−β)): for the same
// pull, a tighter string pushes back harder and speaks louder. So the bend ->
// force conversion has to follow spec.tension, which is why raising the set's
// tension (state.STRING_TENSION) left the plucks sounding thin — the strings
// got tighter but their plucks kept injecting the slack-string force. Bowing
// needs no such term: its force is set by bow weight and the friction curve,
// not by how far the string is displaced.
//
// Exponent 1 is the physical law; tension defaults to 1 (a bare spec — the
// unit tests) so this is neutral unless a spec opts into a tension.
const PLUCK_TENSION_TILT = 1;

// Travelling-wave amplitude of a centred pluck at unit force, before the
// low-frequency and tension tilts (see StringSim.pluck). Off-centre plucks
// scale from here by each leg's share of the vibrating length.
const PLUCK_GAIN = 0.105;

// Shortest leg a pluck can bend, as a fraction of the vibrating length. The
// released triangle's wave amplitude is the bend over the leg's length, which
// runs away as the contact point nears a termination — where a real string is
// far too stiff to take the bend at all, so the pull flattens out instead. The
// floor stands in for that stiffness, and keeps a hard pizz right at the bridge
// from arriving ~25 dB hot. 1/12 of the length is well outside normal playing.
const PLUCK_MIN_LEG = 1 / 12;

// Pluck angle out of the bowing plane when the caller gives none (radians).
const PLUCK_ANGLE = Math.PI / 4;

// Loss the finger's flesh adds to the wave it sends back up the nut side. The
// finger junction is a single point, so an open-string mode with a node exactly
// there (stops at 5/4, 4/3, 3/2...) never moves it, escapes its damping, and
// outlives the rest of the stopped note. A real fingertip also covers string on
// the nut side of the node. Grows with the damper resistance above
// FLESH_RF_MIN, so light touches, which need the nut side alive for their
// harmonics, are untouched. See MODEL_NOTES "Firm stops on open-string nodes".
const FLESH_LOSS = 0.3; // fraction lost per reflection at a full press
const FLESH_RF_MIN = 8; // damper resistance at pressure ~0.3
const FLESH_RF_SPAN = 200; // reaches FLESH_LOSS at full pressure (rf = 208)
// The loss acts only above this: bowing leaves a steady offset in the waves, and
// damping that too would let more of it through the finger into every string.
// Neither the output nor amplitude() sees it, so it is best left as it was.
const FLESH_DC_HZ = 20;
const fleshLoss = (rf: number): number =>
  (FLESH_LOSS * Math.max(0, rf - FLESH_RF_MIN)) / FLESH_RF_SPAN;

// How fast the finger's damping follows its pressure (seconds). A lift must be
// much quicker than a landing: while the damping fades, the finger is a light
// touch, and one lingering at a simple ratio of the string plays that harmonic
// (a fifth lifted to the open string locked onto the 3rd). See MODEL_NOTES
// "Slurs that lock onto a harmonic".
const FINGER_TAU_S = 0.003;
const FINGER_LIFT_TAU_S = 0.0005;

// Safety saturation at the very end: a tanh that is close to linear for anything
// played and only stops runaway levels. Levels are kept by the limiter behind the
// worklet (engine.ts), which turns loud notes down instead of bending their
// waveform. The ceiling is above 1 on purpose: samples stay floating point until
// after that limiter. It used to be 0.72, which distorted every loud note.
const OUTPUT_CEILING = 2.88;
const OUTPUT_GAIN = 1.008;

/**
 * Bridge force -> ear: DC blocking, the modal body-filter bank, dry/wet mix,
 * master gain, a gentle safety saturation, and 512-sample RMS metering of
 * the result. The ONE output chain for both the solo StringSim path (tests,
 * offline harnesses) and the whole instrument (ViolinSim, which feeds it the
 * summed bridge force of all four strings) — so a tweak to the mix or
 * saturation cannot diverge between the two.
 */
export class BodyOutput {
  bodyMix = 1; // 0 = raw string, 1 = full body filter
  masterGain = 0.9;

  private dc = new DCBlocker();
  private body: ModalBank;
  private bypass: number;
  private rmsAcc = 0;
  private rmsVal = 0;
  private rmsCount = 0;

  constructor(sampleRate: number, model: BodyModel = MEASURED_BODY) {
    this.body = new ModalBank(model.modes, sampleRate, model.gain);
    this.bypass = model.dry;
  }

  /** One sample: bridge force in, speaker sample out. */
  process(force: number): number {
    const dry = this.dc.process(force);
    const wet = this.bypass * dry + this.body.process(dry);
    let y = this.masterGain * ((1 - this.bodyMix) * dry + this.bodyMix * wet);
    y = OUTPUT_CEILING * Math.tanh((OUTPUT_GAIN * y) / OUTPUT_CEILING);

    this.rmsAcc += y * y;
    this.rmsCount++;
    if (this.rmsCount >= 512) {
      this.rmsVal = Math.sqrt(this.rmsAcc / this.rmsCount);
      this.rmsAcc = 0;
      this.rmsCount = 0;
      this.dc.flush();
      this.body.flush();
    }
    return y;
  }

  get rms(): number {
    return this.rmsVal;
  }

  clear(): void {
    this.dc.clear();
    this.body.clear();
  }
}

/** 0 below `lo`, 1 above `hi`, linear between. */
function ramp(x: number, lo: number, hi: number): number {
  return Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
}

/** What the tension-modulation coefficient acts on (see NL_AMP2_*), at amplitude^2 `amp2`. */
const stretch = (amp2: number, ref: number): number => NL_AMP2_GAIN * Math.max(0, Math.min(ref + NL_AMP2_SPAN, amp2) - ref);

/** How sharp a string sounds, in cents, when it vibrates with `amp2` (StringSim.amplitude() squared). */
export const sharpness = ({ nonlinearity, tension = 1, nlAmp2Ref = NL_AMP2_REF_DEFAULT }: StringSpec, amp2: number): number =>
  1200 * Math.log2(1 + (nonlinearity / tension) * stretch(amp2, nlAmp2Ref));

export class StringSim {
  readonly fs: number;

  // --- public control inputs (set freely from outside; smoothed internally)
  bowOn = false;
  bowVelocity = 0; // signed, ~[-0.6, 0.6]
  bowForce = 0.3; // >= 0, useful range ~[0.02, 1.5]
  bowPosition = 0.88; // 0 = nut, 1 = bridge (clamped to playable range)
  fingerOn = false;
  fingerPosition = 0.3; // fingertip CENTRE; 0 = nut, 1 = bridge (may go slightly
  // negative when the finger slides up onto the nut). The terminating/damping
  // node sits up to one FINGER_RADIUS toward the bridge — see fingerNode().
  fingerPressure = 0; // 0 = off, ~0.1 = harmonic touch, 1 = firm stop
  /** True when a bow or plucking implement rides at bowPosition (a solo
   * string always: the contact-point colour applies to plucks and to the
   * ring after a bow lift alike). ViolinSim clears it on unplayed strings —
   * nothing touches them, so their bridge filter must stay at the string's
   * neutral darkness rather than follow the player's bow as it moves over a
   * DIFFERENT string, which would otherwise alter (and, via the filter's
   * phase delay, subtly retune) a freely ringing string's decay. */
  contact = true;
  bodyMix = 1; // 0 = raw string, 1 = full body filter
  masterGain = 0.9;
  /** How much of the hair is on the string, 0 to 1: flat, or tilted onto its outer edge. */
  bowHair = 1;

  private spec: StringSpec = {
    f0: 220,
    darkness: 0.3,
    loss: 0.4,
    stiffness: 0.2,
    nonlinearity: 0.15,
    torsional: 0,
    thermal: 0,
  };

  // delay lines: right-going (toward bridge) and left-going (toward nut)
  private aR: DelayLine;
  private aL: DelayLine;
  private bR: DelayLine;
  private bL: DelayLine;
  private cR: DelayLine;
  private cL: DelayLine;
  private lines: DelayLine[];
  private tapA = new Tap();
  private tapB = new Tap();
  private tapC = new Tap();

  private dA: Smoother;
  private dB: Smoother;
  private dC: Smoother;
  private rfSm: Smoother;
  // half-pressed finger (see HALF_* and fingerVelocity)
  private halfSm: Smoother; // 0 = linear damper, 1 = dry friction
  private gripSm: Smoother;
  private pressSlow: Smoother;
  private gripRand = 1;
  private gripAge = 0; // samples since the grip was last drawn
  private gripped = true;
  private fleshDc = 0; // steady part of the wave sent to the nut (FLESH_DC_HZ)
  private fleshDcCoeff: number;
  private bowVelSm: Smoother;
  private bowForceSm: Smoother;

  private bridgeLP = new OnePoleLP();
  private disp1 = new AllpassDispersion();
  private disp2 = new AllpassDispersion();
  // How much of the two samples that disp1 and disp2 take is left out, 0 to 1, under a light touch on
  // a short string, so that the bow gets nearer the bridge (see brushes)
  private nearer = 0;
  private tgtNearer = 0;
  private mirrored = false; // a touch near the bridge is worked out near the nut (see TOUCH_ROOM)
  private hopping = false; // and is on its way there or back, off the string meanwhile
  private nutCoeff = 0.997;
  private impedance = 1; // see StringSpec.impedance
  // the string's own damping, all in one place: on the way from the finger (or the nut) to the bow
  private material = new OnePoleLP();
  private pol2: SecondPolarisation;

  // The string's roll under the bow (see ROLL_RETURN and tickComplete): the
  // torsional admittance as a fraction of the transverse one, and the part of the
  // friction force that the twist's spring carries by now, in velocity units like
  // the excursion (it follows the force with coefficient rollReturn).
  private roll = 0;
  private rollSpring = 0;
  private rollReturn = 0;

  // Thermal (plastic) friction (see THERMAL_* and tickComplete). `temp` is the
  // lumped contact temperature T; `thermalBeta` is the per-string softening
  // sensitivity (THERMAL_BETA · spec.thermal, so 0 when thermal is off);
  // `thermalCool` is the per-sample cooling fraction 1/(tauCool in samples).
  private temp = 0;
  private thermalBeta = 0;
  private thermalCool = 0;
  // instrumentation for the friction-velocity hysteresis loop: the signed
  // transverse friction force and the signed bow-string sliding velocity from
  // the last bow sample (see bowFriction / bowSlipVel).
  private fricLast = 0;
  private slipVelLast = 0;

  // bridge force -> body filter -> ear, for the solo (uncoupled) path
  private output: BodyOutput;

  // a row of bundles of hair a sample apart along the string, each of which holds it or slides by itself
  private wide = 1; // as many as the ribbon has
  private bundles = 1; // and as there is room for
  private steps = 1; // how many of them there are to a sample along the string: see NARROW
  private lastB = 0; // what arrived at the row from its two sides a sample ago
  private lastC = 0;
  private bowToB = 0; // what leaves it
  private bowToC = 0;
  private pulls = 0; // the bow's weight just now
  private hairRests = true; // off the string, with nothing left of its last stroke
  private hairReturn = 0; // the share of its stretch that the hair makes up in a step
  private goesOn = new Float64Array(MAX_BUNDLES); // the wave toward the bridge that arrives at each
  private comesBack = new Float64Array(MAX_BUNDLES); // and the one from the bridge
  private twist = new Float64Array(MAX_BUNDLES); // each one's rollSpring
  private touching = 1; // how many of them the tilt leaves on the string
  private heat = new Float64Array(MAX_BUNDLES);
  private hairMoves = new Float64Array(MAX_BUNDLES); // the hair's stretch, as rollSpring is the twist's
  private carries = new Float64Array(MAX_BUNDLES).fill(1); // the share of the weight
  private hairOn = -1; // how much of it is on the string now, on the way to bowHair

  // metering (rms lives in the BodyOutput; slip is bow-junction-local)
  private slipAcc = 0;
  private slipVal = 0;
  private slipCount = 0;

  // slow EMA of squared string amplitude, drives tension-modulation detune.
  // Measured about ampMean, the bridge wave's own running mean: a bow also bends
  // the string steadily to one side, and that offset is not vibration (see
  // MODEL_NOTES "The amplitude tracker ignores the steady bend").
  private amp2 = 0;
  private ampMean = 0;
  private amp2Coeff = 0;
  private readonly louderCoeff: number;
  // amplitude at which the tension-modulation detune is zero (the string sounds
  // exactly f0): the ordinario reference, from spec.nlAmp2Ref (see delayTargets).
  private nlAmp2Ref = NL_AMP2_REF_DEFAULT;
  // effective tension-modulation coefficient: spec.nonlinearity / spec.tension
  // (see delayTargets). Precomputed in setString; a tighter string drifts less.
  private nlCoeff = 0.15;

  // block-level targets computed by beginBlock()
  private tgtA = 0;
  private tgtB = 0;
  private tgtC = 0;
  private tgtRf = 0;
  private tgtPress = 0;
  private tgtHalf = 0;
  private tgtGrip = 0;
  private tgtVel = 0;
  private tgtForce = 0;
  private tgtLouder = 1;
  /** How much louder than it is the string is heard, right at the bridge (see GLASS). */
  louder = 1;
  private vcKnee = 0.015;

  // per-sample intermediates carried from tickBridgeRead() to tickComplete()
  private sAtNut = 0;
  private sAFng = 0;
  private sBFng = 0;
  private sBBow = 0;
  private sCBow = 0;
  private sAtBridge = 0;
  private sBridgeR = 0;
  atTheBridge = 0; // what this string hands to the bridge
  bridgeIn = 0; // and gets from it

  constructor(sampleRate: number, minF0 = 60) {
    this.fs = sampleRate;
    const maxDelay = Math.ceil(sampleRate / (2 * minF0)) + 8;
    this.aR = new DelayLine(maxDelay);
    this.aL = new DelayLine(maxDelay);
    this.bR = new DelayLine(maxDelay);
    this.bL = new DelayLine(maxDelay);
    this.cR = new DelayLine(maxDelay);
    this.cL = new DelayLine(maxDelay);
    this.lines = [this.aR, this.aL, this.bR, this.bL, this.cR, this.cL];

    this.pol2 = new SecondPolarisation(sampleRate, maxDelay);

    const slew = sampleRate * 0.004; // ~4 ms position/parameter glide
    this.dA = new Smoother(10, slew);
    this.dB = new Smoother(10, slew);
    this.dC = new Smoother(10, slew);
    this.rfSm = new Smoother(0, sampleRate * FINGER_TAU_S);
    this.halfSm = new Smoother(0, sampleRate * FINGER_TAU_S);
    this.gripSm = new Smoother(0, sampleRate * FINGER_TAU_S);
    this.pressSlow = new Smoother(0, sampleRate * HALF_HOLD_S);
    this.fleshDcCoeff = 1 - Math.exp((-2 * Math.PI * FLESH_DC_HZ) / sampleRate);
    this.bowVelSm = new Smoother(0, sampleRate * 0.006);
    this.bowForceSm = new Smoother(0, sampleRate * 0.004);
    this.amp2Coeff = 1 - Math.exp(-1 / (0.03 * sampleRate)); // ~30 ms tracker
    this.louderCoeff = this.amp2Coeff;

    this.output = new BodyOutput(sampleRate);

    this.setString(this.spec);
    // start delays at their targets to avoid an initial glide
    const t = this.delayTargets();
    this.dA.jump(t[0]);
    this.dB.jump(t[1]);
    this.dC.jump(t[2]);
  }

  setString(spec: StringSpec): void {
    this.spec = { ...spec };
    this.bridgeLP.a = 0.12 + 0.5 * spec.darkness;
    this.bridgeLP.gain = 1 - 0.0015 - 0.006 * spec.loss;
    const c = -0.12 * spec.stiffness;
    this.disp1.c = c;
    this.disp2.c = c;
    this.pol2.setAmount(spec.polarisation ?? 0);
    this.roll = Math.max(0, spec.torsional ?? 0);
    this.rollReturn = 1 - Math.exp((-2 * Math.PI * ROLL_RETURN * spec.f0) / this.fs);
    // thermal friction: β scaled by the per-string amount (0 => θ ≡ 1, off);
    // cooling fraction from the flash-contact time constant in samples.
    this.thermalBeta = THERMAL_BETA * Math.max(0, spec.thermal ?? 0);
    this.thermalCool = 1 / Math.max(1, THERMAL_TAU_S * this.fs);
    // tension-modulation reference: the ordinario amplitude the string reads as
    // exactly f0 (see delayTargets). Defaults to the historical knee so a bare
    // spec keeps the original curve.
    this.nlAmp2Ref = Math.max(0, spec.nlAmp2Ref ?? NL_AMP2_REF_DEFAULT);
    // effective nonlinearity: the geometric coefficient falls as 1/tension, so
    // a tighter string drifts less in pitch. tension defaults to 1 (a bare spec
    // keeps the original coefficient), clamped away from 0 to stay finite.
    this.nlCoeff = spec.nonlinearity / Math.max(0.05, spec.tension ?? 1);
    this.impedance = spec.impedance ?? 1;
    this.updateMaterial();
    this.setBundles();
  }

  /** As many as are as wide as the ribbon (rms). */
  private setBundles(): void {
    const { hair, f0 } = this.spec;
    const asWide = (samples: number): number => Math.max(1, Math.min(MAX_BUNDLES, Math.round(Math.hypot(1, samples))));
    const samples = hair ? (hair.width * this.fs) / (2 * f0) : 0;
    this.steps = samples > 0 && samples < NARROW ? 2 : 1;
    // an odd number of half samples apart, so that what goes through comes out on a whole sample
    this.bundles = this.wide = this.steps === 2 ? 1 + 2 * Math.max(1, Math.round((asWide(2 * samples) - 1) / 2)) : asWide(samples);
    this.hairReturn = 1 - Math.exp((-2 * Math.PI * HAIR_SPRING_HZ) / (this.steps * this.fs));
    this.hairOn = -1;
    this.shareWeight();
  }

  /** More or fewer of the bundles from here on. The string under them goes to the segments beside them, or comes from them, with the waves that are on it. */
  private fitHair(count: number): void {
    const was = this.across;
    const mean = (a: Float64Array): number => a.subarray(0, this.bundles).reduce((sum, v) => sum + v, 0) / this.bundles;
    for (const a of [this.twist, this.heat, this.hairMoves]) a.fill(mean(a));
    this.bundles = count;
    const dB = Math.max(1, this.dB.value + was - this.across);
    const dC = Math.max(1, this.dC.value + was - this.across);
    this.dB.jump(dB);
    this.dC.jump(dC);
    for (let i = 0; i < count; i++) {
      this.goesOn[i] = this.bR.read(dB + i / this.steps);
      this.comesBack[i] = this.cL.read(dC + (count - 1 - i) / this.steps);
    }
    this.shareWeight();
  }

  /** The string under the hair lies between the segments to its two sides: half of it (samples), from the contact point. */
  private get across(): number {
    // what comes out half a sample late counts too
    return (this.bundles - 1) / (2 * this.steps) + (this.bundles > 1 && this.steps > 1 ? BETWEEN / 4 : 0);
  }

  /** The weight over the width: even when flat; tilted, less and less toward the bridge, until only the edge is left. */
  private shareWeight(): void {
    const n = this.bundles;
    const { bowHair } = this;
    if (this.hairOn < 0 || Math.abs(bowHair - this.hairOn) < 1e-3) this.hairOn = bowHair;
    else this.hairOn += (bowHair - this.hairOn) * (1 - Math.exp(-BLOCK / (HAIR_ROLLS_S * this.fs)));
    const tilt = 1 - Math.max(0, Math.min(1, this.hairOn));
    const reach = Math.max(1 / n, 1 - tilt) * n; // bundles' worth of width in contact
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const on = Math.max(0, Math.min(1, reach - i));
      if (on > 0) this.touching = i + 1;
      const w = on * (1 - Math.min(1, 2 * tilt) * ((i + 0.5) / n) * TILTED);
      this.carries[i] = w;
      sum += w;
    }
    for (let i = 0; i < n; i++) this.carries[i] /= sum;
  }

  /** The string damps itself along the length that sounds: all of it, or finger to bridge. */
  private updateMaterial(): void {
    const { f0, bendLoss = 0 } = this.spec;
    const firm = ramp(this.effectiveRf(), 4, 24);
    const length = 1 - firm * Math.min(MAX_STOP_NODE, Math.max(0, this.fingerNode()));
    // over a round trip of length / f0 seconds; bendLoss is for 1 kHz
    this.material.setLoss((bendLoss * length * (this.fs / (2000 * Math.PI)) ** 2) / f0);
  }

  getSpec(): StringSpec {
    return { ...this.spec };
  }

  /**
   * Pluck: RELEASE the string from a bend held at the current bowPosition.
   *
   * Not an excitation signal but an initial condition. A plucked string starts
   * as a triangle — straight from each termination up to the fingertip — held
   * at rest and let go. d'Alembert splits that shape into two half-amplitude
   * travelling waves, and in the velocity variables this waveguide carries,
   *
   *   v± = ∓(c/2)·∂y/∂x
   *
   * so each leg of the triangle, having constant slope, becomes a CONSTANT
   * block of velocity wave: −g on the nut side and +g on the bridge side for
   * the right-going wave, and its exact negative for the left-going one. The
   * two cancel everywhere at t = 0 — the string is displaced but stationary,
   * which is what "held, then released" means — and the note grows as they
   * separate. Loading those blocks into the delay lines IS the pluck; nothing
   * is injected afterwards.
   *
   * This replaces a force pulse whose duration stood in for the implement's
   * hardness. Duration is bandwidth: a raised-cosine pulse spanning k periods
   * is a lowpass with its first null at (2/k)·f0, so the soft setting (k = 1.5)
   * nulled every even harmonic and left a sine. Here the implement is a LENGTH
   * instead — `contactWidth`, the span over which the held string leaves the
   * fingertip, as a FRACTION OF THE VIBRATING LENGTH. It rounds the triangle's
   * corner, lowpassing the initial shape: a wider, softer implement darkens the
   * attack. Being a length rather than a duration is what makes it safe — its
   * first null sits at harmonic 2/contactWidth, and since the width cannot
   * exceed the whole string that null cannot come below the second harmonic,
   * so the fundamental is structurally out of reach. 0 gives an ideal corner.
   *
   * `force` is the pull (the bend). Loudness follows from it and from the
   * contact point: each leg's slope is the bend over that leg's length, so
   * plucking near the bridge gives a short, steep, bright kick and plucking
   * over the board a long, gentle one — the ~1/(β(1−β)) law, now emergent
   * rather than asserted. Legs are measured as FRACTIONS of the vibrating
   * length, not in samples, so the amplitude tracks the gesture rather than
   * the string's pitch (the pitch/loudness relation stays with PLUCK_LF_*).
   *
   * `angle` (radians) is how far the pull points out of the bowing plane; it
   * splits the bend between the two directions (see SecondPolarisation) and
   * does nothing unless spec.polarisation is set.
   *
   * `at` (fraction from the nut) plucks somewhere other than the contact point, for a
   * left hand that plucks beside its own fingers. The bow stays where it is, so the
   * segments need not move and nothing already sounding is disturbed.
   */
  pluck(force: number, contactWidth = 0, angle = PLUCK_ANGLE, at?: number): void {
    this.pol2.aim(angle);
    this.updateMaterial();
    // Settle the geometry first. The segment delays normally GLIDE toward the
    // contact point (4 ms, so moving the bow doesn't zipper), but a pluck is an
    // event at a definite place: the string is caught, bent and released right
    // there. Loading a shape into lines that are still travelling toward their
    // lengths would stretch that shape out from under itself and smear the
    // contact point's comb. Snapping costs nothing when the pluck point has not
    // moved, which is the common case.
    const [tA, tB, tC] = this.delayTargets();
    this.dA.jump(tA);
    this.dB.jump(tB);
    this.dC.jump(tC);
    this.tgtA = tA;
    this.tgtB = tB;
    this.tgtC = tC;
    const dA = tA;
    const dB = tB;
    const dC = tC;
    // A stopped string is plucked between the finger's node and the bridge;
    // the nut side of the finger stays where it is (a firm stop leaves it at
    // rest, and the finger junction handles what little couples across).
    const stopped = this.effectiveRf() > 4;
    if (at !== undefined) {
      // the finger that plucks is the one that lets go: were it still slackening, it
      // would soak up the pluck
      this.rfSm.jump(this.effectiveRf());
      this.halfSm.jump(0);
      this.pressSlow.jump(this.fingerOn ? Math.min(1, this.fingerPressure) : 0);
    }
    const held = this.material.phaseDelay() / 2; // the part of the string that `material` stands for
    const { across } = this;
    const nutSide = (stopped ? dB : dA + dB) + held + across;
    const bridgeSide = dC + across;
    const total = nutSide + bridgeSide;
    if (!(total > 2)) return;
    // the pluck's distance from the contact point (samples, negative toward the nut)
    const from = stopped ? this.clampedPositions()[0] : 0;
    const shift = at === undefined ? 0 : Math.min(1, Math.max(0, (at - from) / (1 - from))) * total - nutSide;

    // boost the low strings so they read as present as the highs (see the
    // PLUCK_LF_* notes) — a √-frequency tilt anchored at the top string
    const comp = this.atBridgeDelay();
    const freq = this.fs / Math.max(1, 2 * total + comp);
    const lfGain = Math.min(PLUCK_LF_MAX, Math.max(1, Math.pow(PLUCK_LF_REF_HZ / freq, PLUCK_LF_TILT)));
    // a tighter string turns the same pull into a bigger bridge force (see the
    // PLUCK_TENSION_TILT notes) — the player's bend becoming a force, so it
    // sits outside the force clamp
    const tensionGain = Math.pow(Math.max(0.05, this.spec.tension ?? 1), PLUCK_TENSION_TILT);
    // the pull is a force, so a heavy string moves less for it, and the bridge feels the same
    const amp = (PLUCK_GAIN * Math.min(1.5, Math.max(0, force)) * lfGain * tensionGain) / this.impedance;

    // Each leg's wave amplitude is the bend over that leg's length. Right at a
    // termination the string is far too stiff to pull a real corner into — the
    // bend flattens out instead of growing without bound — so the legs are held
    // to PLUCK_MIN_LEG of the vibrating length. Halves so a centred pluck
    // (both legs ½) lands at `amp` exactly.
    const fracN = Math.max(PLUCK_MIN_LEG, (nutSide + shift) / total);
    const fracB = Math.max(PLUCK_MIN_LEG, (bridgeSide - shift) / total);
    const gN = amp / (2 * fracN);
    const gB = amp / (2 * fracB);

    // Right-going wave: a step from −gN to +gB at the contact point, rounded
    // over the implement's contact width (the integral of a raised cosine, so
    // the corner meets both legs smoothly). `s` is signed distance from the
    // pluck in samples, negative toward the nut.
    const w = Math.max(1, contactWidth * total);
    const profile = (fromContact: number): number => {
      const s = fromContact - shift;
      if (s <= -w) return -gN;
      if (s >= w) return gB;
      const t = 0.5 * (1 + s / w + Math.sin((Math.PI * s) / w) / Math.PI);
      return -gN + (gN + gB) * t;
    };

    // Scatter the profile along the delay lines. Each line is written at one
    // end of its segment and read at the other, so the sample `tau` steps back
    // sits `tau` samples along from the writing end — which fixes where in the
    // string each buffer slot lives. Two extra samples past each segment cover
    // the fractional read's interpolation.
    const load = (
      line: DelayLine,
      len: number,
      /** signed position of the sample `tau` steps back */
      posAt: (tau: number) => number,
      /** +1 for a line running toward the bridge, −1 toward the nut */
      dir: 1 | -1,
    ): void => {
      const n = Math.ceil(len) + 2;
      for (let tau = 1; tau <= n; tau++) {
        const s = Math.max(-nutSide, Math.min(bridgeSide, posAt(tau)));
        line.addAt(tau, dir * this.pol2.mainShare * profile(s));
      }
    };
    // C: written at the bow, read at the bridge (cR) and vice versa (cL)
    load(this.cR, dC, (tau) => across + tau, 1);
    load(this.cL, dC, (tau) => across + dC - tau, -1);
    // B: written at the bow (bL) / at the finger (bR)
    load(this.bL, dB, (tau) => -(across + tau), -1);
    load(this.bR, dB, (tau) => -(across + dB - tau), 1);
    for (let i = 0; i < this.bundles && across; i++) {
      const there = this.pol2.mainShare * profile(i / this.steps - across);
      this.goesOn[i] += there;
      this.comesBack[i] -= there;
    }
    this.material.addSteady(this.pol2.mainShare * profile(-across - dB - held));
    // A: nut side of the finger — only in play on an open string
    if (!stopped) {
      load(this.aL, dA, (tau) => -(across + dB + held + tau), -1);
      load(this.aR, dA, (tau) => -(across + dB + held + dA - tau), 1);
    }
    this.pol2.pluck(profile, stopped ? 0 : dA, dB + across, dC + across, held);
  }

  /** Instantly silence the string. */
  reset(): void {
    this.clearWaves();
    this.output.clear();
    this.temp = 0;
    this.fricLast = 0;
    this.slipVelLast = 0;
    this.rollSpring = 0;
    this.halfSm.jump(0);
    this.gripRand = 1;
    this.gripAge = 0;
    this.gripped = true;
  }

  /** Bring the string itself to rest: its waves and everything fed by them. */
  private clearWaves(): void {
    for (const d of this.lines) d.clear();
    this.bridgeLP.clear();
    this.disp1.clear();
    this.disp2.clear();
    for (const a of [this.goesOn, this.comesBack, this.twist, this.heat, this.hairMoves]) a.fill(0);
    this.material.clear();
    this.pol2.clear();
    this.lastB = 0;
    this.lastC = 0;
    this.fleshDc = 0;
    this.amp2 = 0;
    this.ampMean = 0;
  }

  /** Zero whatever has decayed to nothing, before it goes denormal (see
   * NEGLIGIBLE in filters.ts). The bow's own states die within a second of a
   * lift; the waves go all together, and only once the whole string is silent
   * (the second polarisation puts itself to sleep, far above this level). */
  private flush(): void {
    this.rfSm.flush();
    this.pressSlow.flush();
    this.bowVelSm.flush();
    this.bowForceSm.flush();
    this.nearer = flushed(this.nearer);
    this.temp = flushed(this.temp);
    this.rollSpring = flushed(this.rollSpring);
    if (this.bundles > 1) for (const a of [this.goesOn, this.comesBack, this.twist, this.heat, this.hairMoves]) for (let i = 0; i < this.bundles; i++) a[i] = flushed(a[i]);
    this.hairRests = [this.twist, this.heat, this.hairMoves].every((a) => a.every((v, i) => i >= this.bundles || v === 0));
    if (!this.pol2.active && this.lines.every((d) => d.isSilent())) this.clearWaves();
  }

  getState(): SimState {
    const total = this.dA.value + this.dB.value + this.dC.value;
    const comp = this.atBridgeDelay();
    const vibLen = (this.effectiveRf() > 4 ? this.dB.value + this.dC.value : total) + 2 * this.across + this.material.phaseDelay() / 2;
    const roundTrip = 2 * vibLen + comp;
    return {
      rms: this.output.rms,
      slipRatio: this.slipVal,
      freq: this.fs / Math.max(4, roundTrip),
      bowing: this.bowOn,
    };
  }

  private effectiveRf(): number {
    if (!this.fingerOn || this.fingerPressure <= 0) return 0;
    // light touch ~ a few units (harmonic-selecting damper); firm press is a
    // near-rigid termination (kept finite so a trace of nut-side coupling
    // and finger damping remains, as on a real fingerboard)
    const q = Math.min(1, this.fingerPressure);
    const rf = fingerRf(q);
    // As the terminating node (see fingerNode) reaches the nut, fade the
    // damping out so the full string length speaks (the true open pitch)
    // instead of terminating a hair short and sounding slightly sharp — the
    // min-segment clamp in delayTargets() would otherwise hold the junction
    // ~2 samples off the nut. This also releases the stop smoothly into the
    // open string as the finger slides up, like a glissando from the open note.
    return rf * this.nutFade();
  }

  /** Bow force on this string (see StringSpec.bowWeight). */
  private weight(): number {
    return this.bowForce * (this.spec.bowWeight ?? 1);
  }

  /** How much too far from the bridge the bow is, right at it on a short string: 1 is not at all (see GLASS). `dC` is the segment beyond the hair. */
  private tooFar(dC: number): number {
    const [pf, pb] = this.clampedPositions();
    const sounds = this.effectiveRf() > 4 ? 1 - pf : 1;
    const meant = (1 - pb) / sounds;
    const near = 1 - ramp(meant, GLASS.at, GLASS.from);
    // what sounds under a light touch is a harmonic, a small part of the string, and the bow is not near the bridge for that
    if (!this.bowOn || near === 0 || this.brushes()) return 1;
    const comp = this.atBridgeDelay();
    const is = ((dC + this.across + comp / 2) * 2 * this.spec.f0) / (this.fs * sounds);
    return Math.max(1, is / Math.max(GLASS.at, meant)) ** near;
  }

  /** Under a finger that touches the string lightly, for a harmonic, and stays: not one on its way down or up, nor one on the nut. */
  private brushes(): boolean {
    const q = this.fingerPressure;
    return this.contact && this.fingerOn && q > 0 && q <= HALF_IN0 && this.fingerNode() > NUT_OPEN && Math.abs(q - this.pressSlow.value) < HALF_LAG0;
  }

  /** See TOUCH_ROOM. The finger itself hardly moves as this changes, so it must not be dragged over all the nodes in between. */
  private mirror(): void {
    const room = ((1 - this.fingerNode()) * this.fs) / (2 * this.spec.f0);
    // one left on a string that the bow has gone from stays as it is until it lifts
    const left = this.mirrored && this.fingerOn && !this.contact;
    const mirrored = left || (this.brushes() && room < (this.mirrored ? TOUCH_ROOM_BACK : TOUCH_ROOM));
    if (mirrored === this.mirrored) return;
    this.mirrored = mirrored;
    this.hopping = true;
    this.rfSm.jump(0);
    this.halfSm.jump(0);
  }

  /** The delay of the filters at the bridge, in samples. */
  private atBridgeDelay(): number {
    return this.bridgeLP.phaseDelay() + (this.disp1.delayAtDC() + this.disp2.delayAtDC()) * (1 - this.tgtNearer);
  }

  private nutFade(): number {
    return ramp(this.fingerNode(), NUT_OPEN, NUT_OPEN + NUT_FADE);
  }

  /** Targets for the half-pressed contact (see HALF_*). */
  private updateHalfPress(): void {
    const q = this.fingerOn ? Math.min(1, Math.max(0, this.fingerPressure)) : 0;
    this.tgtPress = q;
    this.tgtHalf = 0;
    // not on a string the hand has left: the finger ViolinSim relaxes there
    // crosses the zone slowly, and is meant to damp the string, not rattle it
    if (this.hopping || !this.contact || q <= HALF_IN0 || q >= HALF_OUT1) return;
    const lag = Math.abs(q - this.pressSlow.value);
    this.tgtHalf =
      ramp(q, HALF_IN0, HALF_IN1) *
      (1 - ramp(q, HALF_OUT0, HALF_OUT1)) *
      (1 - ramp(lag, HALF_LAG0, HALF_LAG1)) *
      this.nutFade();
    const lean = this.bowOn
      ? Math.pow(Math.min(6, Math.max(HALF_BOW_MIN, this.weight() / HALF_BOW_REF)), HALF_BOW_EXP)
      : 1;
    this.tgtGrip = HALF_GRIP * lean * Math.pow(10, HALF_GRIP_SLOPE * (q - 0.3));
  }

  /** String velocity under a finger that half presses, given the free velocity `vh` (the sum
   * of the two incoming waves) and the linear damper `rf`. The force on the
   * finger is 2(vh − v), so ANY v between 0 and vh only takes energy out;
   * both the damper and the dry contact stay in that range whatever their
   * state, which is what makes the switching unconditionally stable. */
  private fingerVelocity(vh: number, rf: number): number {
    const w = this.halfSm.tick(this.tgtHalf);
    const grip = w * this.gripSm.tick(this.tgtGrip) * this.gripRand;
    const a = Math.abs(vh);
    if (a > grip) {
      // sliding: friction takes `grip` off the motion, the damper fades away
      this.gripped = false;
      return (2 / (2 + rf * (1 - w))) * Math.sign(vh) * (a - grip);
    }
    if (!this.gripped || ++this.gripAge > HALF_REGRIP_S * this.fs) {
      this.gripped = true;
      this.gripAge = 0;
      this.gripRand = Math.pow(10, HALF_GRIP_SCATTER * (2 * Math.random() - 1));
    }
    return (2 / (2 + rf + w * (RF_FIRM - rf))) * vh;
  }

  /** Where the finger acts on the string (unclamped; fraction from the nut).
   * A firm press flattens the fleshy fingertip against the board and the note
   * speaks from the *bridge-side edge* of the contact patch, one FINGER_RADIUS
   * past the centre; a light harmonic touch barely dents the flesh, so the
   * string is damped under the finger's *middle*. The offset scales with
   * pressure between those extremes — the flesh flattens as the finger leans
   * in — which also keeps a mode switch under a latched finger continuous. */
  private fingerNode(): number {
    return this.fingerPosition + fleshReach(this.fingerPressure);
  }

  private clampedPositions(): [number, number] {
    // Slid up onto the nut the node reaches 0 and the string speaks open. The
    // node may run well past the fingerboard's end toward the bridge — the
    // pitch (and, for a light touch, the selected flageolet) keeps rising into
    // the very high register up to MAX_STOP_NODE, where the bow only just fits.
    const node = Math.max(0, this.fingerNode());
    if (this.mirrored) return [Math.max(0, 1 - node), Math.min(0.99, this.bowPosition)];
    const pf = Math.min(MAX_STOP_NODE, node);
    const pb = Math.min(0.99, Math.max(pf + (this.brushes() ? TOUCH_BOW_CLEARANCE : 0.05), this.bowPosition));
    return [pf, pb];
  }

  private delayTargets(): [number, number, number] {
    const comp = this.atBridgeDelay();
    const MIN = 2; // samples in each segment
    // tension modulation: vibration amplitude stretches the string slightly,
    // raising the pitch — shorten all segments by the same factor. The detune is
    // referenced to the string's ORDINARY-playing amplitude (nlAmp2Ref), so the
    // open string sounds exactly f0 under an ordinary bow — the condition a
    // violinist actually tunes in — and only louder-than-ordinary amplitude
    // sharpens it (see the NL_AMP2_* notes above). Amplitudes at or below the
    // reference carry no detune; the excess above it is windowed (NL_AMP2_SPAN)
    // and scaled (NL_AMP2_GAIN) to hold the loud-stroke ceiling.
    const ref = this.nlAmp2Ref;
    const detune = 1 + this.nlCoeff * stretch(this.amp2, ref);
    const oneWay = this.fs / (2 * this.spec.f0 * detune);
    const [pf, pb] = this.clampedPositions();
    // the reflection filters live at the bridge, so their delay is taken
    // entirely out of segment C — tuning then stays exact for stopped notes
    let dA = pf * oneWay;
    // past the fingerboard's end what sounds can be shorter than the hair is wide: then only some of it fits
    const stopped = this.effectiveRf() > 4;
    const room = (stopped ? 1 - pf : 1) * oneWay - (this.material.phaseDelay() + comp) / 2 - 2 * MIN;
    // on a short string the hair's width would keep the bow from the bridge, where it has to be for a high harmonic
    const fits = this.steps > 1 && this.brushes() ? 1 : Math.max(1, Math.min(this.wide, 1 + this.steps * Math.floor(room)));
    if (fits !== this.bundles) this.fitHair(fits);
    const { across } = this;
    let dB = (pb - pf) * oneWay - this.material.phaseDelay() / 2 - across;
    let dC = (1 - pb) * oneWay - comp / 2 - across;
    // enforce minimum segment lengths without changing the total: clamp every
    // short segment up, then recover the added delay from segments that still
    // have slack — otherwise bowing near the bridge (tiny C) or a finger near
    // the nut (tiny A) would lengthen the loop and play flat
    let deficit = 0;
    if (dA < MIN) {
      deficit += MIN - dA;
      dA = MIN;
    }
    if (dB < MIN) {
      deficit += MIN - dB;
      dB = MIN;
    }
    if (dC < MIN) {
      deficit += MIN - dC;
      dC = MIN;
    }
    if (deficit > 0) {
      const take = (d: number): number => {
        const t = Math.min(deficit, d - MIN);
        deficit -= t;
        return d - t;
      };
      dB = take(dB);
      dC = take(dC);
      dA = take(dA);
    }
    return [dA, dB, dC];
  }

  /** Compute the per-block control targets. Call once before a run of
   * tickBridgeRead()/tickComplete() pairs (process() does this itself). */
  beginBlock(): void {
    if (this.bundles > 1) this.shareWeight();
    this.updateMaterial();
    this.mirror();
    if (this.contact) {
      const beta = 1 - this.clampedPositions()[1]; // bow-bridge distance fraction

      // contact-point colour: near the bridge the Helmholtz corner stays sharp
      // (less Cremer rounding) and the bridge passes more upper partials; over
      // the fingerboard the tone rounds off and darkens
      this.vcKnee = 0.015 + 0.19 * beta; // friction-curve knee
      this.bridgeLP.a = Math.min(0.6, (0.12 + 0.5 * this.spec.darkness) * (0.45 + 2.1 * beta));
    } else {
      // untouched string: plain termination at the string's own darkness
      this.bridgeLP.a = 0.12 + 0.5 * this.spec.darkness;
    }

    this.tgtNearer = this.steps > 1 && this.spec.stiffness === 0 && this.brushes() ? 1 : 0;
    const [tA, tB, tC] = this.delayTargets();
    this.tgtA = tA;
    this.tgtB = tB;
    this.tgtC = tC;
    if (Math.abs(tA - this.dA.value) < 1) this.hopping = false;
    this.tgtRf = this.hopping ? 0 : this.effectiveRf();
    this.updateHalfPress();
    const fingerTau = this.fs * (this.fingerOn ? FINGER_TAU_S : FINGER_LIFT_TAU_S);
    this.rfSm.setTimeConstant(fingerTau);
    this.halfSm.setTimeConstant(fingerTau); // a half-press must not linger either
    this.tgtVel = this.bowOn ? this.bowVelocity : 0;
    const tooFar = this.tooFar(tC);
    const weight = this.weight();
    this.tgtForce = this.bowOn ? Math.max(Math.min(weight, GLASS.least * Math.abs(this.bowVelocity)), weight / tooFar ** GLASS.lighter) : 0;
    this.tgtLouder = tooFar ** GLASS.louder;
    this.pol2.beginBlock(this.bridgeLP, this.disp1.c, this.material);
  }

  /** Phase 1 of one sample: advance the delay smoothers, read the travelling
   * waves off the lines and push the wave arriving at the bridge through the
   * termination's loss filter. Returns that loss-filtered wave (plus the
   * second polarisation's share while one is ringing) — the signal this
   * string hands to the bridge. A shared bridge junction (ViolinSim)
   * collects it from every string before any reflection is written back;
   * tickComplete() must follow exactly once per call.
   * What it hands to the bridge is then in `atTheBridge`: this and tickComplete run for every string and sample, and what a call takes or
   * returns that is not an integer can become an object on the heap. The audio thread stops now and then to clear those away (they were 40 MB a second of
   * sound), so these two neither take nor return any, and have no small functions of their own in the usual case. */
  tickBridgeRead(): void {
    const { dA, dB, dC, tapA, tapB, tapC } = this;
    dA.value += dA.coeff * (this.tgtA - dA.value);
    dB.value += dB.coeff * (this.tgtB - dB.value);
    dC.value += dC.coeff * (this.tgtC - dC.value);
    this.nearer += dC.coeff * (this.tgtNearer - this.nearer);
    if (dA.value !== tapA.delay) {
      tapA.delay = dA.value;
      tapA.aim();
    }
    if (dB.value !== tapB.delay) {
      tapB.delay = dB.value;
      tapB.aim();
    }
    if (dC.value !== tapC.delay) {
      tapC.delay = dC.value;
      tapC.aim();
    }

    // --- waves arriving at each end/junction: DelayLine.readAt, for lines that are all of one length and written together
    const { mask, writeIdx } = this.aR;
    const aR = this.aR.buf;
    const aL = this.aL.buf;
    const bR = this.bR.buf;
    const bL = this.bL.buf;
    const cR = this.cR.buf;
    const cL = this.cL.buf;
    const { before: a0, at: a1, next: a2, after: a3 } = tapA;
    const { before: b0, at: b1, next: b2, after: b3 } = tapB;
    const { before: c0, at: c1, next: c2, after: c3 } = tapC;
    const ai = writeIdx - tapA.whole;
    const bi = writeIdx - tapB.whole;
    const ci = writeIdx - tapC.whole;
    this.sAtNut = a0 * aL[(ai - 1) & mask] + a1 * aL[ai & mask] + a2 * aL[(ai + 1) & mask] + a3 * aL[(ai + 2) & mask];
    this.sAFng = a0 * aR[(ai - 1) & mask] + a1 * aR[ai & mask] + a2 * aR[(ai + 1) & mask] + a3 * aR[(ai + 2) & mask];
    this.sBFng = b0 * bL[(bi - 1) & mask] + b1 * bL[bi & mask] + b2 * bL[(bi + 1) & mask] + b3 * bL[(bi + 2) & mask];
    this.sBBow = b0 * bR[(bi - 1) & mask] + b1 * bR[bi & mask] + b2 * bR[(bi + 1) & mask] + b3 * bR[(bi + 2) & mask];
    this.sCBow = c0 * cL[(ci - 1) & mask] + c1 * cL[ci & mask] + c2 * cL[(ci + 1) & mask] + c3 * cL[(ci + 2) & mask];
    const atBridge = c0 * cR[(ci - 1) & mask] + c1 * cR[ci & mask] + c2 * cR[(ci + 1) & mask] + c3 * cR[(ci + 2) & mask];
    this.sAtBridge = atBridge;

    // amplitude tracker for the tension-modulation detune: exponentially
    // weighted mean and variance (never negative, no extra time constant)
    const dev = atBridge - this.ampMean;
    this.ampMean += this.amp2Coeff * dev;
    let sq = dev * dev;
    if (this.pol2.active) {
      // both directions stretch the string, so both count; the second is never
      // bowed, so it carries no steady offset to take out
      const rf = this.rfSm.value;
      this.pol2.tick(dA.value, dB.value + dC.value + 2 * this.across - this.nearer, this.nutCoeff, rf, fleshLoss(rf), this.bowForceSm.value);
      sq += this.pol2.atBridge * this.pol2.atBridge;
    }
    this.amp2 = (1 - this.amp2Coeff) * (this.amp2 + this.amp2Coeff * sq);

    const { bridgeLP } = this;
    bridgeLP.y1 = (1 - bridgeLP.a) * atBridge + bridgeLP.a * bridgeLP.y1;
    const lossy = bridgeLP.gain * bridgeLP.y1;
    const late = this.disp2.process(this.disp1.process(lossy));
    this.sBridgeR = late + this.nearer * (lossy - late);
    // the siblings also feel the second direction, as faintly as the body does
    this.atTheBridge = this.pol2.active ? lossy + this.pol2.transmitted : lossy;
  }

  /** Phase 2 of one sample: junctions, excitation, and the delay-line writes.
   * The field `bridgeIn` is the wave the shared bridge junction transmits INTO this
   * string from its siblings (0 when the string stands alone). */
  tickComplete(): void {
    const { rfSm, bowVelSm, bowForceSm, pressSlow } = this;
    rfSm.value += rfSm.coeff * (this.tgtRf - rfSm.value);
    bowVelSm.value += bowVelSm.coeff * (this.tgtVel - bowVelSm.value);
    bowForceSm.value += bowForceSm.coeff * (this.tgtForce - bowForceSm.value);
    this.louder += this.louderCoeff * (this.tgtLouder - this.louder);
    const rf = rfSm.value;
    const vBow = bowVelSm.value;
    const weight = bowForceSm.value;
    // a little noise in the force, so that no two strokes are quite alike. More spoils the
    // starts of notes, and is hardly heard as breath (MODEL_NOTES "What keeps a note from speaking cleanly")
    const fb = weight * (1 + 0.02 * (Math.random() - 0.5));

    // --- nut reflection
    const nutOut = -this.nutCoeff * this.sAtNut;

    // --- bridge reflection (loss + stiffness) plus cross-string transmission
    const bridgeOut = -this.sBridgeR + this.bridgeIn;

    // --- finger junction (damper of resistance rf, Z = 1 both sides; dry
    // friction instead while a half-press is held)
    pressSlow.value += pressSlow.coeff * (this.tgtPress - pressSlow.value);
    let vF: number;
    if (this.tgtHalf === 0 && this.halfSm.value < 1e-4) {
      this.halfSm.value = 0;
      this.gripSm.value = this.tgtGrip;
      vF = (2 / (2 + rf)) * (this.sAFng + this.sBFng);
    } else vF = this.fingerVelocity(this.sAFng + this.sBFng, rf);
    const fngToB = vF - this.sBFng;
    // the flesh behind a firm stop soaks up part of what goes back to the nut
    const flesh = fleshLoss(rf);
    const toNut = vF - this.sAFng;
    this.fleshDc += this.fleshDcCoeff * (toNut - this.fleshDc);
    const fngToA = toNut - flesh * (toNut - this.fleshDc);

    // --- bow junction: stick-slip friction on a string that can roll, with
    // optional thermal (temperature-dependent) coefficients.
    // The bow rides on the string SURFACE, which twists as well as translates.
    // Friction that moves the string by an excursion e from its free velocity also
    // rolls it, at roll · (e − rollSpring): freely at first, then less as the twist's
    // spring takes over the force. A dashpot and a spring only, so the junction
    // stays passive. The surface moves at vh + e + rolling speed, and that is what
    // sticks to the bow or slides under it. Written out, this is the plain junction
    // with the bow's lead raised by roll · rollSpring and with friction acting
    // through give = 1 + roll: roll = 0 recovers the purely transverse bow.
    //
    // It matters most while the string STICKS. Without it the bow is then a rigid
    // stop, and the pieces of string on its two sides ring on by themselves.
    //
    // Thermal friction (spec.thermal > 0) layers on top: the contact flash-heats
    // as it slips, softening the DYNAMIC friction coefficient muD via θ(T) below,
    // with the heat lagging the sliding (a hysteresis loop). It modulates
    // only the slip branch's coefficient (muD), NOT the static stick threshold
    // muS: softening the threshold would let working Helmholtz break into slip
    // too easily (measurably: a non-monotone capture hole and lost ponticello
    // brightness), whereas softening only the dynamic branch widens the attack
    // wedge cleanly and leaves the stick-dominated extremes intact. Both effects
    // compose, and each is a no-op at its 0 setting. See MODEL_NOTES.md.
    if (this.bundles > 1) {
      if (weight === 0 && this.hairRests) this.passHair();
      else {
        this.pulls = fb;
        this.bowAcross();
      }
    } else {
    const bBow = this.sBBow;
    const cBow = this.sCBow;
    const vh = bBow + cBow; // free transverse velocity at the bow point
    // Thermal (plastic) friction: soften the DYNAMIC friction coefficient by
    // θ(T), where T is the lumped contact temperature carried between samples
    // (see THERMAL_*). θ = 1/(1 + β·T) drops with heat, so muD falls as the
    // contact flash-heats and recovers as it cools — and because T lags the
    // sliding, the slip branch traces a hysteresis loop rather than a fixed
    // velocity curve. thermalBeta = 0 (thermal off) makes θ ≡ 1, so muD is the
    // plain constant and every downstream test is byte-for-byte the classic
    // curve. The STATIC coefficient muS (the stick threshold) is deliberately
    // left unmodulated — see the note in tickComplete below and MODEL_NOTES.md.
    // Wedge activation: 0 for a near-stationary transverse contact (bow dragged
    // along the string), rising to 1 for a genuine stroke (see WEDGE_V0/WEDGE_V1).
    // At wedge = 0 the string neither rolls nor heats and the friction is the plain
    // velocity curve, so a vertical drag does not capture it into a sustained tone.
    const av = Math.abs(vBow);
    const wedge = av <= WEDGE_V0 ? 0 : av >= WEDGE_V1 ? 1 : (av - WEDGE_V0) / (WEDGE_V1 - WEDGE_V0);
    const roll = wedge * this.roll;
    const give = 1 + roll;
    const muS = MU_S;
    let muD = MU_D;
    if (this.thermalBeta > 0) muD = MU_D / (1 + this.thermalBeta * wedge * this.temp);
    let vJ = vh;
    let slipping = 0;
    let fExc = 0; // signed transverse velocity excursion vJ − vh (½ the force)
    let vSlip = 0; // signed bow-string sliding velocity = vBow − surface
    if (fb > 1e-4) {
      const k = 0.5 * fb; // F/(2Z)
      const kg = k * give;
      const d = vBow - vh + roll * this.rollSpring;
      const ad = Math.abs(d);
      if (ad <= kg * muS) {
        // stick: the string's surface moves with the bow.
        // No sliding, so no heating.
        fExc = d / give; // held-stick force excursion (no sliding: vSlip = 0)
      } else {
        // slip: solve s^2 + B s + C = 0 for slip speed s = |vBow - surface|
        const B = this.vcKnee - ad + kg * muD;
        const C = this.vcKnee * (kg * muS - ad); // < 0 here => one positive root
        const s = 0.5 * (-B + Math.sqrt(B * B - 4 * C));
        fExc = (Math.sign(d) * (ad - s)) / give;
        vSlip = Math.sign(d) * s;
        slipping = 1;
        // Frictional heating (thermal only): power = friction force × sliding
        // speed. The
        // friction force at the contact is 2Z·|fExc|, with the roll already
        // taken into account; the surface slides at s. Heat lags this by the
        // flash time constant, which is the hysteresis.
        // scale the heating by the same wedge that gates the softening, so the
        // contact temperature only banks heat while the thermal effect is
        // actually engaged — a near-stationary contact (wedge = 0) neither
        // softens nor heats, and the two stay consistent across the gate ramp.
        if (this.thermalBeta > 0) this.temp += THERMAL_KHEAT * 2 * Math.abs(fExc) * s * wedge;
      }
      vJ = vh + fExc;
    }
    // Cooling every sample (thermal only): first-order relaxation of the flash
    // contact. Runs in stick and silence too, so heat bleeds off between slips —
    // that recovery is the other half of the hysteresis.
    if (this.thermalBeta > 0) this.temp -= this.temp * this.thermalCool;
    this.rollSpring += this.rollReturn * (fExc - this.rollSpring);
    this.fricLast = 2 * fExc; // 2Z·excursion = the transverse friction force
    this.slipVelLast = vSlip;
    this.bowToC = vJ - cBow;
    this.bowToB = vJ - bBow;

    // (a pluck needs nothing here: it is an initial condition loaded straight
    // into the delay lines by pluck(), not a signal injected over time)

    this.slipAcc += slipping;
    }

    // also under a single bundle, for when there is room for more
    this.lastB = this.sBBow;
    this.lastC = this.sCBow;

    // --- advance delay lines
    const { aR, aL, bR, bL, cR, cL, material } = this;
    const at = aR.writeIdx & aR.mask;
    material.y1 = (1 - material.a) * fngToB + material.a * material.y1;
    aR.buf[at] = nutOut;
    aL.buf[at] = fngToA;
    bR.buf[at] = material.gain * material.y1;
    bL.buf[at] = this.bowToB;
    cR.buf[at] = this.bowToC;
    cL.buf[at] = bridgeOut;
    aR.writeIdx++;
    aL.writeIdx++;
    bR.writeIdx++;
    bL.writeIdx++;
    cR.writeIdx++;
    cL.writeIdx++;
    this.slipCount++;
    if (this.slipCount >= 512) {
      this.slipVal = this.slipAcc / this.slipCount;
      this.slipAcc = 0;
      this.slipCount = 0;
      this.flush();
    }
  }

  /** The bow junction with a width: the plain one of tickComplete at each bundle, and the string a step long between them. */
  private bowAcross(): void {
    const vBow = this.bowVelSm.value;
    const fb = this.pulls;
    this.hairRests = false;
    const n = this.bundles;
    const { goesOn, comesBack, twist, heat, hairMoves, carries, newPull, steps } = this;
    const av = Math.abs(vBow);
    const wedge = av <= WEDGE_V0 ? 0 : av >= WEDGE_V1 ? 1 : (av - WEDGE_V0) / (WEDGE_V1 - WEDGE_V0);
    const roll = wedge * this.roll;
    const hairGives = this.spec.hair!.gives * n; // the fewer the hairs, the more they give
    const g = 1 + roll + hairGives;
    const springy = this.hairReturn;
    const twistReturns = this.rollReturn / steps;
    const cools = this.thermalCool / steps;
    const heats = (THERMAL_KHEAT * 2 * n * wedge) / steps;
    const half = 0.5 * fb;
    const { thermalBeta, vcKnee } = this;
    const softens = thermalBeta * wedge;
    let slid = 0; // the share of the weight that does
    let force = 0;
    let fastest = 0;
    const asOne = steps > 1 ? ROLLS_AS_ONE : 0;
    const own = roll * (1 - asOne);
    const { touching } = this;
    for (let step = 1; step <= steps; step++) {
      // half way to this sample, what arrives is half way too
      const late = 1 - step / steps;
      goesOn[0] = this.sBBow + late * (this.lastB - this.sBBow);
      comesBack[n - 1] = this.sCBow + late * (this.lastC - this.sCBow);
      slid = force = fastest = 0;
      let twists = 0;
      for (let i = 0; i < touching; i++) twists += twist[i];
      const shared = (roll * asOne * twists) / touching;
      for (let i = 0; i < n; i++) {
        const vh = goesOn[i] + comesBack[i];
        let e = 0;
        const k = half * carries[i];
        if (k > 1e-5) {
          const d = vBow - vh + shared + own * twist[i] + hairGives * hairMoves[i];
          const ad = Math.abs(d);
          const kg = k * g;
          if (ad <= kg * MU_S) e = d / g;
          else {
            const muD = thermalBeta > 0 ? MU_D / (1 + softens * heat[i]) : MU_D;
            const B = vcKnee - ad + kg * muD;
            const C = vcKnee * (kg * MU_S - ad);
            const s = 0.5 * (-B + Math.sqrt(B * B - 4 * C));
            e = (Math.sign(d) * (ad - s)) / g;
            slid += carries[i];
            if (s > Math.abs(fastest)) fastest = Math.sign(d) * s;
            // by area, as each has only its own share of the contact to heat
            if (thermalBeta > 0) heat[i] += heats * Math.abs(e) * s;
          }
        }
        if (thermalBeta > 0) heat[i] -= heat[i] * cools;
        twist[i] += twistReturns * (e - twist[i]);
        hairMoves[i] += springy * (e - hairMoves[i]);
        force += e;
        newPull[i] = e;
      }
      const toB = comesBack[0] + newPull[0];
      const toC = goesOn[n - 1] + newPull[n - 1];
      this.bowToB = step === 1 ? toB : toB + BETWEEN * (this.bowToB - toB);
      this.bowToC = step === 1 ? toC : toC + BETWEEN * (this.bowToC - toC);
      for (let i = n - 1; i > 0; i--) goesOn[i] = goesOn[i - 1] + newPull[i - 1];
      for (let i = 0; i < n - 1; i++) comesBack[i] = comesBack[i + 1] + newPull[i + 1];
    }
    this.fricLast = 2 * force;
    // half of the hair or more, but of so few bundles all: while the string sticks, two of three let go for a moment at every ripple
    const slips = slid > (steps > 1 ? 0.99 : 0.5);
    this.slipVelLast = slips ? fastest : 0;
    this.slipAcc += slips ? 1 : 0;
  }

  /** The same for a string without a bow on it: what comes from one side goes to the other. */
  private passHair(): void {
    const { goesOn, comesBack, steps } = this;
    const last = this.bundles - 1;
    for (let step = 1; step <= steps; step++) {
      const late = 1 - step / steps;
      goesOn[0] = this.sBBow + late * (this.lastB - this.sBBow);
      comesBack[last] = this.sCBow + late * (this.lastC - this.sCBow);
      this.bowToB = step === 1 ? comesBack[0] : comesBack[0] + BETWEEN * (this.bowToB - comesBack[0]);
      this.bowToC = step === 1 ? goesOn[last] : goesOn[last] + BETWEEN * (this.bowToC - goesOn[last]);
      for (let i = last; i > 0; i--) goesOn[i] = goesOn[i - 1];
      for (let i = 0; i < last; i++) comesBack[i] = comesBack[i + 1];
    }
    this.fricLast = 0;
    this.slipVelLast = 0;
  }

  /** What each bundle does to the string's speed. That they also twist it for one another is left out: worked out a sample late, it made them chatter. */
  private newPull = new Float64Array(MAX_BUNDLES);

  /** The raw wave that arrived at the bridge this sample, plus the second
   * polarisation's share while one is ringing, times the impedance: the string's contribution to
   * the total bridge force. Valid after tickBridgeRead(). */
  get bridgeForce(): number {
    return this.louder * this.impedance * (this.pol2.active ? this.sAtBridge + this.pol2.bridgeForce : this.sAtBridge);
  }

  /** The second polarisation's share of the wave in bridgeForce (0 while it sleeps). */
  get secondForce(): number {
    return this.pol2.bridgeForce;
  }

  /** The wave a rigid bridge would send back (sign flipped): the incoming one
   * after loss and stiffness, main direction only. Valid after tickBridgeRead(). */
  get bridgeWave(): number {
    return this.sBridgeR;
  }

  /** Signed transverse friction force injected at the bow last sample (2Z times
   * the velocity excursion). Instrumentation for the friction–velocity
   * hysteresis loop; pair with {@link bowSlipVel}. Valid after tickComplete(). */
  get bowFriction(): number {
    return this.fricLast;
  }

  /** Signed bow-string sliding velocity last sample (0 while stuck). The x-axis
   * of the friction–velocity loop that thermal friction opens. */
  get bowSlipVel(): number {
    return this.slipVelLast;
  }

  /** Lumped bow-contact temperature (thermal friction state); 0 when thermal is
   * off. Exposed for the thermal-model harnesses. */
  get contactTemp(): number {
    return this.temp;
  }

  /** Slow (~30 ms) envelope of the bridge-wave amplitude — how strongly the
   * string is vibrating right now, independent of the output chain. */
  amplitude(): number {
    return Math.sqrt(Math.max(0, this.amp2));
  }

  /** Render `out.length` mono samples (single string, own body filter). */
  process(out: Float32Array): void {
    this.beginBlock();
    this.output.bodyMix = this.bodyMix;
    this.output.masterGain = this.masterGain;
    for (let n = 0; n < out.length; n++) {
      this.tickBridgeRead();
      this.tickComplete();
      out[n] = this.output.process(this.bridgeForce);
    }
  }
}
