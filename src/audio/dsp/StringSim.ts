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
  RibbonAverager,
  Smoother,
  Tap,
  flushed,
} from "./filters";
import { MEASURED_BODY } from "./bodyModes";
import type { BodyModel } from "./bodyModes";
import { ModalBank } from "./ModalBank";
import { SecondPolarisation } from "./SecondPolarisation";
import { FINGER_RADIUS, MAX_STOP_NODE } from "../../instrument";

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
   * and how much the whole of it gives lengthwise, as a share of the string's own give. See BowHair in StringSim. */
  hair?: { width: number; gives: number; tilt?: number };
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

// Finite bow-hair width. A real bow contacts the string over a ribbon of hair
// (~8-10 mm) rather than a mathematical point, so the friction at any instant
// responds to the string velocity *averaged over the contact patch*, not to a
// single sample of it. The Helmholtz corner takes a finite time to sweep under
// that patch; averaging over that time rounds the corner the friction curve
// sees, which spreads (averages) the moment of slip across the patch and rounds
// off the top of the tone. See Pitteroff & Woodhouse, and MODEL_NOTES.md
// ("Finite bow-hair width").
//
// The averaging is CENTRE-WEIGHTED (a triangular window, RibbonAverager): the
// hair presses hardest at the ribbon's middle, and a triangle keeps far more of
// the bright sul-ponticello partials than a flat boxcar of the same span.
//
// The width is a fraction of the OPEN-string length. The patch-crossing time in
// samples is the time for a transverse wave (speed c = 2·L·f0, constant along
// the string) to cross that fixed patch: w·(2L)/c = w/(2·f0) seconds =
// w·fs/(2·f0) samples — independent of where the string is stopped or bowed,
// because the patch and the wave speed are both fixed. So each string carries
// one constant window; low strings (slow, long) average over more samples than
// the high ones, exactly as a fixed-width bow behaves in practice. That span is
// the triangle's base (2L-1); the RibbonAverager's boxcar half-length L is half
// of it.
// Default OFF (point contact): the ribbon darkens the low strings, ponticello
// most of all, so the model ships as the original single-point friction and the
// ribbon is opt-in via bowHairWidth (the "Hair" control), the bow's tilt from
// edge (0) to flat. MAX_HAIR_SAMPLES caps the safe span.
const MAX_BUNDLES = 8;
/** Below this (Hz) a bundle's own spring holds it. */
const HAIR_SPRING_HZ = 540;
const BOW_HAIR_WIDTH = 0; // default: point contact (a fraction of the open-string length when set)
// Ceiling on the patch span (triangular base). The averaging over-rounds the
// fundamental's own corner and flips the string into a bright, over-smoothed
// pseudo-flautando once the boxcar half-length reaches 5 — on every string. A
// span of 7 caps the half-length at 4 (the last well-behaved value), so no
// bowHairWidth, however large, can push any string over that edge: the low
// strings saturate here while the shorter/faster high strings never reach it.
const MAX_HAIR_SAMPLES = 7;
const MAX_HAIR_HALF = Math.ceil((MAX_HAIR_SAMPLES + 1) / 2); // = 4, boxcar buffer size

/** `e` limited to the range between 0 and `full`, whichever sign `full` has. */
const between = (e: number, full: number): number =>
  full > 0 ? Math.min(full, Math.max(0, e)) : Math.max(full, Math.min(0, e));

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
  /** Bow-hair ribbon width, as a fraction of the OPEN-string length. Sets the
   * contact-patch averaging window at the bow junction (see BOW_HAIR_WIDTH).
   * 0 collapses to a point contact — the classic single-sample friction model.
   * Constant per instrument in normal use; exposed so a point-vs-ribbon
   * comparison is testable and a bow can, in principle, be re-haired. */
  bowHairWidth = BOW_HAIR_WIDTH;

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
  private tap = new Tap();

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

  // finite bow-hair width: a centre-weighted (triangular) average of the free
  // bow-point velocity over the contact patch (see BOW_HAIR_WIDTH). A half-
  // length of 1 collapses to the point-contact model exactly.
  private ribbon = new RibbonAverager(MAX_HAIR_HALF);
  // a row of bundles of hair a sample apart along the string, each of which holds it or slides by itself
  private bundles = 1;
  private goesOn = new Float64Array(MAX_BUNDLES); // the wave toward the bridge that arrives at each
  private comesBack = new Float64Array(MAX_BUNDLES); // and the one from the bridge
  private pull = new Float64Array(MAX_BUNDLES); // what each does to the string's speed
  private twist = new Float64Array(MAX_BUNDLES); // each one's rollSpring
  private heat = new Float64Array(MAX_BUNDLES);
  private hairMoves = new Float64Array(MAX_BUNDLES); // the hair's stretch, as rollSpring is the twist's
  private carries = new Float64Array(MAX_BUNDLES).fill(1); // the share of the weight
  /** How far the stick leans to the fingerboard: 0 flat, 1 on the edge of the hair. */
  bowTilt = 0;
  private hairHalf = 1;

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
  private vcKnee = 0.015;

  // per-sample intermediates carried from tickBridgeRead() to tickComplete()
  private sAtNut = 0;
  private sAFng = 0;
  private sBFng = 0;
  private sBBow = 0;
  private sCBow = 0;
  private sAtBridge = 0;
  private sBridgeR = 0;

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
    this.updateHairWindow();
    this.setBundles();
  }

  /** Recompute the bow-hair averaging window from bowHairWidth and the open-
   * string pitch; the patch-crossing span is constant per string regardless of
   * stopping (see BOW_HAIR_WIDTH). The span is the triangular window's base;
   * the RibbonAverager's boxcar half-length is half of it. */
  private updateHairWindow(): void {
    const span = Math.round((this.bowHairWidth * this.fs) / (2 * this.spec.f0));
    const base = Math.min(MAX_HAIR_SAMPLES, Math.max(1, span));
    this.hairHalf = Math.max(1, Math.round((base + 1) / 2));
    this.ribbon.setHalfLength(this.hairHalf);
  }

  private setBundles(): void {
    const { hair, f0 } = this.spec;
    this.bowTilt = hair?.tilt ?? this.bowTilt;
    this.bundles = hair ? Math.max(1, Math.min(MAX_BUNDLES, Math.round(Math.hypot(1, (hair.width * this.fs) / (2 * f0))))) : 1;
    this.shareWeight();
  }

  /** The weight over the width: even when flat; tilted, less and less toward the bridge, until only the edge is left. */
  private shareWeight(): void {
    const n = this.bundles;
    const reach = Math.max(1 / n, 1 - this.bowTilt) * n; // bundles' worth of width in contact
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const on = Math.max(0, Math.min(1, reach - i));
      const w = on * (1 - Math.min(1, 2 * this.bowTilt) * ((i + 0.5) / Math.max(n, 1)) * 0.8);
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
    const nutSide = (stopped ? dB : dA + dB) + held;
    const bridgeSide = dC;
    const total = nutSide + bridgeSide;
    if (!(total > 2)) return;
    // the pluck's distance from the contact point (samples, negative toward the nut)
    const from = stopped ? this.clampedPositions()[0] : 0;
    const shift = at === undefined ? 0 : Math.min(1, Math.max(0, (at - from) / (1 - from))) * total - nutSide;

    // boost the low strings so they read as present as the highs (see the
    // PLUCK_LF_* notes) — a √-frequency tilt anchored at the top string
    const comp = this.bridgeLP.phaseDelay() + this.disp1.delayAtDC() + this.disp2.delayAtDC();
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
    load(this.cR, dC, (tau) => tau, 1);
    load(this.cL, dC, (tau) => dC - tau, -1);
    // B: written at the bow (bL) / at the finger (bR)
    load(this.bL, dB, (tau) => -tau, -1);
    load(this.bR, dB, (tau) => -(dB - tau), 1);
    this.material.addSteady(this.pol2.mainShare * profile(-dB - held));
    // A: nut side of the finger — only in play on an open string
    if (!stopped) {
      load(this.aL, dA, (tau) => -(dB + held + tau), -1);
      load(this.aR, dA, (tau) => -(dB + held + dA - tau), 1);
    }
    this.pol2.pluck(profile, stopped ? 0 : dA, dB, dC, held);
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
    for (const a of [this.goesOn, this.comesBack, this.pull, this.twist, this.heat, this.hairMoves]) a.fill(0);
    this.ribbon.clear();
    this.material.clear();
    this.pol2.clear();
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
    this.temp = flushed(this.temp);
    this.rollSpring = flushed(this.rollSpring);
    if (!this.pol2.active && this.lines.every((d) => d.isSilent())) this.clearWaves();
  }

  getState(): SimState {
    const total = this.dA.value + this.dB.value + this.dC.value;
    const comp = this.bridgeLP.phaseDelay() + this.disp1.delayAtDC() + this.disp2.delayAtDC();
    const vibLen = (this.effectiveRf() > 4 ? this.dB.value + this.dC.value : total) + this.material.phaseDelay() / 2;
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
    if (!this.contact || q <= HALF_IN0 || q >= HALF_OUT1) return;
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

  /** String velocity under the finger, given the free velocity `vh` (the sum
   * of the two incoming waves) and the linear damper `rf`. The force on the
   * finger is 2(vh − v), so ANY v between 0 and vh only takes energy out;
   * both the damper and the dry contact stay in that range whatever their
   * state, which is what makes the switching unconditionally stable. */
  private fingerVelocity(vh: number, rf: number): number {
    if (this.tgtHalf === 0 && this.halfSm.value < 1e-4) {
      this.halfSm.jump(0);
      this.gripSm.jump(this.tgtGrip);
      return (2 / (2 + rf)) * vh;
    }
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
    return this.fingerPosition + FINGER_RADIUS * Math.min(1, Math.max(0, this.fingerPressure));
  }

  private clampedPositions(): [number, number] {
    // Slid up onto the nut the node reaches 0 and the string speaks open. The
    // node may run well past the fingerboard's end toward the bridge — the
    // pitch (and, for a light touch, the selected flageolet) keeps rising into
    // the very high register up to MAX_STOP_NODE, where the bow only just fits.
    const pf = Math.min(MAX_STOP_NODE, Math.max(0, this.fingerNode()));
    const pb = Math.min(0.99, Math.max(pf + 0.05, this.bowPosition));
    return [pf, pb];
  }

  private delayTargets(): [number, number, number] {
    const comp = this.bridgeLP.phaseDelay() + this.disp1.delayAtDC() + this.disp2.delayAtDC();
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
    const across = (this.bundles - 1) / 2; // the hair's own width of string lies between the two, half taken from each
    let dB = (pb - pf) * oneWay - this.material.phaseDelay() / 2 - across;
    let dC = (1 - pb) * oneWay - comp / 2 - across;
    // enforce minimum segment lengths without changing the total: clamp every
    // short segment up, then recover the added delay from segments that still
    // have slack — otherwise bowing near the bridge (tiny C) or a finger near
    // the nut (tiny A) would lengthen the loop and play flat
    const MIN = 2;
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
    this.updateHairWindow();
    this.updateMaterial();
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

    const [tA, tB, tC] = this.delayTargets();
    this.tgtA = tA;
    this.tgtB = tB;
    this.tgtC = tC;
    this.tgtRf = this.effectiveRf();
    this.updateHalfPress();
    const fingerTau = this.fs * (this.fingerOn ? FINGER_TAU_S : FINGER_LIFT_TAU_S);
    this.rfSm.setTimeConstant(fingerTau);
    this.halfSm.setTimeConstant(fingerTau); // a half-press must not linger either
    this.tgtVel = this.bowOn ? this.bowVelocity : 0;
    this.tgtForce = this.bowOn ? this.weight() : 0;
    this.pol2.beginBlock(this.bridgeLP, this.disp1.c, this.material);
  }

  /** Phase 1 of one sample: advance the delay smoothers, read the travelling
   * waves off the lines and push the wave arriving at the bridge through the
   * termination's loss filter. Returns that loss-filtered wave (plus the
   * second polarisation's share while one is ringing) — the signal this
   * string hands to the bridge. A shared bridge junction (ViolinSim)
   * collects it from every string before any reflection is written back;
   * tickComplete() must follow exactly once per call. */
  tickBridgeRead(): number {
    const dA = this.dA.tick(this.tgtA);
    const dB = this.dB.tick(this.tgtB);
    const dC = this.dC.tick(this.tgtC);

    // --- waves arriving at each end/junction
    const tap = this.tap.set(dA);
    this.sAtNut = this.aL.readAt(tap);
    this.sAFng = this.aR.readAt(tap);
    tap.set(dB);
    this.sBFng = this.bL.readAt(tap);
    this.sBBow = this.bR.readAt(tap);
    tap.set(dC);
    this.sCBow = this.cL.readAt(tap);
    const atBridge = this.cR.readAt(tap);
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
      this.pol2.tick(dA, dB + dC, this.nutCoeff, rf, fleshLoss(rf), this.bowForceSm.value);
      sq += this.pol2.atBridge * this.pol2.atBridge;
    }
    this.amp2 = (1 - this.amp2Coeff) * (this.amp2 + this.amp2Coeff * sq);

    const lossy = this.bridgeLP.process(atBridge);
    this.sBridgeR = this.disp2.process(this.disp1.process(lossy));
    // the siblings also feel the second direction, as faintly as the body does
    return this.pol2.active ? lossy + this.pol2.transmitted : lossy;
  }

  /** Phase 2 of one sample: junctions, excitation, and the delay-line writes.
   * `bridgeIn` is the wave the shared bridge junction transmits INTO this
   * string from its siblings (0 when the string stands alone). */
  tickComplete(bridgeIn: number): void {
    const rf = this.rfSm.tick(this.tgtRf);
    const vBow = this.bowVelSm.tick(this.tgtVel);
    // a little noise in the force, so that no two strokes are quite alike. More spoils the
    // starts of notes, and is hardly heard as breath (MODEL_NOTES "What keeps a note from speaking cleanly")
    const fb = this.bowForceSm.tick(this.tgtForce) * (1 + 0.02 * (Math.random() - 0.5));

    // --- nut reflection
    const nutOut = -this.nutCoeff * this.sAtNut;

    // --- bridge reflection (loss + stiffness) plus cross-string transmission
    const bridgeOut = -this.sBridgeR + bridgeIn;

    // --- finger junction (damper of resistance rf, Z = 1 both sides; dry
    // friction instead while a half-press is held)
    this.pressSlow.tick(this.tgtPress);
    const vF = this.fingerVelocity(this.sAFng + this.sBFng, rf);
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
      this.bowAcross(vBow, fb, fngToB, fngToA, nutOut, bridgeOut);
      return;
    }
    const bBow = this.sBBow;
    const cBow = this.sCBow;
    const vh = bBow + cBow; // free transverse velocity at the bow point
    // finite bow-hair width: centre-weighted average of the free velocity over
    // the contact patch. The friction curve reacts to this smeared velocity
    // (vhBar) rather than the point value, spreading the moment of slip across
    // the patch (see RibbonAverager); the resulting increment is applied to the
    // TRUE point velocity vh. A half-length of 1 leaves vhBar = vh (point
    // contact, the default), recovering the plain junction exactly.
    // The averager is causal, so on its own it reports the string L−1 samples
    // late. The waves about to reach the bow are already in the delay lines, so
    // read them that much early: the patch then sits centred on the bow point.
    const flat = this.hairHalf > 1;
    let vhIn = vh;
    if (flat) {
      const lead = this.hairHalf - 1;
      vhIn =
        this.bR.read(Math.max(1, this.dB.value - lead)) +
        this.cL.read(Math.max(1, this.dC.value - lead));
    }
    const vhBar = this.ribbon.process(vhIn);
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
      const d = vBow - vhBar + roll * this.rollSpring;
      const ad = Math.abs(d);
      if (ad <= kg * muS) {
        // stick: the string's surface moves with the bow. With a finite patch
        // this rides the averaged velocity (then bounded, see below).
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
        // speed, both in the patch-averaged sense the decision above used. The
        // friction force at the contact is 2Z·|fExc|, with the roll already
        // taken into account; the surface slides at s. Heat lags this by the
        // flash time constant, which is the hysteresis.
        // scale the heating by the same wedge that gates the softening, so the
        // contact temperature only banks heat while the thermal effect is
        // actually engaged — a near-stationary contact (wedge = 0) neither
        // softens nor heats, and the two stay consistent across the gate ramp.
        if (this.thermalBeta > 0) this.temp += THERMAL_KHEAT * 2 * Math.abs(fExc) * s * wedge;
      }
      if (flat) {
        // Friction opposes sliding: it can pull the string's surface toward the
        // bow's speed, never past it and never away from it. A point contact
        // obeys that by construction, but a force worked out from the average
        // vhBar and applied at vh need not — when the average also lagged vh, the
        // junction PUMPED the string (a bow at rest kept it sounding forever).
        // So hold the excursion between none and the one that would make the
        // surface stick at the TRUE point velocity, in stick and slip alike.
        const lead = vBow - vh + roll * this.rollSpring;
        fExc = between(fExc, lead / give);
        if (slipping) vSlip = lead - give * fExc;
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
    const bowToC = vJ - cBow;
    const bowToB = vJ - bBow;

    // (a pluck needs nothing here: it is an initial condition loaded straight
    // into the delay lines by pluck(), not a signal injected over time)

    // --- advance delay lines
    this.aR.write(nutOut);
    this.aL.write(fngToA);
    this.bR.write(this.material.process(fngToB));
    this.bL.write(bowToB);
    this.cR.write(bowToC);
    this.cL.write(bridgeOut);

    this.slipAcc += slipping;
    this.slipCount++;
    if (this.slipCount >= 512) {
      this.slipVal = this.slipAcc / this.slipCount;
      this.slipAcc = 0;
      this.slipCount = 0;
      this.flush();
    }
  }

  /** The bow junction, with a width. */
  private bowAcross(vBow: number, fb: number, fngToB: number, fngToA: number, nutOut: number, bridgeOut: number): void {
    const n = this.bundles;
    const { goesOn, comesBack, pull, twist, heat, hairMoves, carries } = this;
    goesOn[0] = this.sBBow;
    comesBack[n - 1] = this.sCBow;
    const av = Math.abs(vBow);
    const wedge = av <= WEDGE_V0 ? 0 : av >= WEDGE_V1 ? 1 : (av - WEDGE_V0) / (WEDGE_V1 - WEDGE_V0);
    const roll = wedge * this.roll;
    const hairGives = this.spec.hair!.gives * n; // the fewer the hairs, the more they give
    const springy = 1 - Math.exp((-2 * Math.PI * HAIR_SPRING_HZ) / this.fs);
    const twistReturns = this.rollReturn;
    let before = 0; // what all the others did a sample ago also twists the string here
    for (let i = 0; i < n; i++) before += pull[i];
    let slid = 0;
    let force = 0;
    let fastest = 0;
    for (let i = 0; i < n; i++) {
      const vh = goesOn[i] + comesBack[i];
      let e = 0;
      let s = 0;
      const k = 0.5 * fb * carries[i];
      if (k > 1e-5) {
        const g = 1 + roll + hairGives;
        const d = vBow - vh + roll * (twist[i] - (before - pull[i])) + hairGives * hairMoves[i];
        const ad = Math.abs(d);
        const muD = this.thermalBeta > 0 ? MU_D / (1 + this.thermalBeta * wedge * heat[i]) : MU_D;
        if (ad <= k * g * MU_S) e = d / g;
        else {
          const B = this.vcKnee - ad + k * g * muD;
          const C = this.vcKnee * (k * g * MU_S - ad);
          s = 0.5 * (-B + Math.sqrt(B * B - 4 * C));
          e = (Math.sign(d) * (ad - s)) / g;
          slid += carries[i];
          if (s > Math.abs(fastest)) fastest = Math.sign(d) * s;
          // by area, as each has only its own share of the contact to heat
          if (this.thermalBeta > 0) heat[i] += THERMAL_KHEAT * 2 * Math.abs(e) * n * s * wedge;
        }
      }
      if (this.thermalBeta > 0) heat[i] -= heat[i] * this.thermalCool;
      twist[i] += twistReturns * (e + (before - pull[i]) - twist[i]);
      hairMoves[i] += springy * (e - hairMoves[i]);
      force += e;
      this.newPull[i] = e;
    }
    const bowToB = comesBack[0] + this.newPull[0];
    const bowToC = goesOn[n - 1] + this.newPull[n - 1];
    for (let i = n - 1; i > 0; i--) goesOn[i] = goesOn[i - 1] + this.newPull[i - 1];
    for (let i = 0; i < n - 1; i++) comesBack[i] = comesBack[i + 1] + this.newPull[i + 1];
    pull.set(this.newPull);
    this.fricLast = 2 * force;
    this.slipVelLast = slid > 0.5 ? fastest : 0;
    this.aR.write(nutOut);
    this.aL.write(fngToA);
    this.bR.write(this.material.process(fngToB));
    this.bL.write(bowToB);
    this.cR.write(bowToC);
    this.cL.write(bridgeOut);
    this.slipAcc += slid > 0.5 ? 1 : 0;
    this.slipCount++;
    if (this.slipCount >= 512) {
      this.slipVal = this.slipAcc / this.slipCount;
      this.slipAcc = 0;
      this.slipCount = 0;
      this.flush();
    }
  }
  private newPull = new Float64Array(MAX_BUNDLES);

  /** The raw wave that arrived at the bridge this sample, plus the second
   * polarisation's share while one is ringing, times the impedance: the string's contribution to
   * the total bridge force. Valid after tickBridgeRead(). */
  get bridgeForce(): number {
    return this.impedance * (this.pol2.active ? this.sAtBridge + this.pol2.bridgeForce : this.sAtBridge);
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
      this.tickComplete(0);
      out[n] = this.output.process(this.bridgeForce);
    }
  }
}
