/**
 * The instrument itself: its strings, and where a finger or the bow can be on
 * them. Positions are fractions of the string length, 0 at the nut and 1 at the
 * bridge. Shared by the violin model, the player and the scene, so nothing here
 * may depend on any of them.
 */
import type { StringSpec } from "./audio/dsp/StringSim";

export interface InstrumentString {
  name: string;
  /** Classical string number, counted from the highest string: I = E on a
   * violin, IV = G ("the fourth string"; a viola's IV would be its C). */
  numeral: "I" | "II" | "III" | "IV";
  spec: StringSpec;
}

/** The instruments the app has. A score says which it is for (recording/). */
export type InstrumentName = "violin" | "cello";

/** Which way a down bow (heel to tip) goes on screen: 1 is right, with the heel on the right,
 * and -1 is left. A cello faces the viewer, so its player's right hand is on the left. The
 * player's own bow directions and travel are always positive for a down bow. */
export const DOWN_BOW: Record<InstrumentName, 1 | -1> = { violin: 1, cello: -1 };

/** Relative string tension for the whole set (see StringSpec.tension). 1 is the
 * model's original reference; above 1 the strings are tighter and more pitch-
 * STABLE, since the tension-modulation drift scales as 1/tension. Set to 2 so
 * ordinary and loud bowing drift about half as much as the floppy reference —
 * modern strings hold pitch well, showing an audible bend only under intense,
 * fast sul-tasto strokes (most on the low G, which keeps the largest base
 * nonlinearity). One global knob: raise it for a stabler set, lower toward 1
 * for a gutty, floppier one. Does not affect f0. */
export const STRING_TENSION = 2.0;

/** How much of each pluck's angle out of the bowing plane counts, 0..1 (see
 * StringSpec.polarisation): the two-stage pluck decay. The angle itself comes
 * from the gesture (player/pluck.ts). 0 turns it off and restores the single-direction string exactly. */
export const PLUCK_POLARISATION = 1;

/** How strongly any string vibrates in Helmholtz motion, as the mean square of its wave at the
 * bridge, under a bow of this speed at a share `beta` of the sounding length. */
export const helmholtzAmp2 = (speed: number, beta: number): number => (speed / beta) ** 2 / 12;

/** The same under an ordinary bow: that of the pieces' double stops, at the usual place. (It was the keyboard's stroke, 0.32, until the pieces got more bow, which then
 * pulled each string sharp by its own amount: MODEL_NOTES "Where on the bow".) A violinist tunes while
 * bowing, so this is where a string sounds its written pitch (StringSpec.nlAmp2Ref), and only
 * stronger playing pushes it sharp. */
const ORDINARY_AMP2 = helmholtzAmp2(0.55, 0.12);

/** A string as a maker would describe it. */
interface RealString {
  f0: number;
  tension: number; // N
  bendLoss: number; // 1/s at 1 kHz: see StringSpec
}

/** How hard a metre's width of the hair is to move lengthwise (kg/s): 58 kg/s for 10 mm, for a cello-like string (Matusiak et al. 2025, after Pitteroff and Woodhouse). */
const HAIR_DAMPING = 5770;

/** What follows from that for an instrument's strings, lowest first. Impedance is T / (2 L f0), and as
 * all are of one length L, that drops out relative to their (geometric) mean. Strings of equal tension,
 * as in many gut sets, would differ more in weight than these: Z goes as 1 / f0 then. */
function physical(strings: RealString[], lengthM: number, hairM: number): (Omit<StringSpec, "loss" | "nonlinearity"> & { impedance: number })[] {
  const z = strings.map(({ tension, f0 }) => tension / f0);
  const mean = Math.exp(z.reduce((sum, v) => sum + Math.log(v), 0) / z.length);
  return strings.map(({ f0, bendLoss }, i) => ({
    f0,
    bendLoss,
    impedance: z[i] / mean,
    hair: { width: hairM / lengthM, gives: z[i] / lengthM / (HAIR_DAMPING * hairM) },
    nlAmp2Ref: ORDINARY_AMP2,
    darkness: 0, // stood in for the damping, by hand; what the bridge still takes is in StringSim
    stiffness: 0, // real strings are stiff, but it did not prove itself: see MODEL_NOTES
  }));
}

/** The set of strings, indexed left to right as seen on the instrument
 * (lowest first) — the same order as the visual lanes in scene/lanes.ts.
 * Tuned in exact 3:2 fifths from A440, as a violinist tunes by ear — not in
 * 12-EDO (which would put E5 at 659.25, D4 at 293.66, G3 at 196.0). Pure
 * fifths make cross-string partial coincidences exact (open A's 3rd partial
 * IS open E's 2nd, 1320 Hz), which is what lets the sympathetic strings
 * genuinely ring; tempered fifths would leave every coincidence ~2 cents
 * off, beating instead of blooming. */
// torsional: how freely the string rolls under the bow (see StringSim), the
// torsional admittance as a fraction of the transverse one. The thicker, wound
// low strings twist more freely relative to their transverse impedance, so
// they carry more of it. The amounts were chosen for an earlier torsional loss that
// acted in slip alone. For the roll, 0.7 to 1.4 times as much makes little
// difference (MODEL_NOTES "The string rolls under the bow"), so they were kept.
// thermal: temperature-dependent (plastic) rosin friction, the hysteresis that
// widens the Helmholtz wedge (see StringSim, MODEL_NOTES). Graded down like the
// torsional amounts — the win concentrates on the low strings, where the hardest
// attacks and the flat-hair pressure whistle live; measured capture on the low-G
// flautando corner climbs from 0% to 100% and holds across ~0.2–0.5, so these
// sit mid-plateau. The high strings, already reliable on ordinary attacks, carry
// a smaller amount that preserves their tone (ponticello unchanged, measured).
// What tells one string from another, beyond pitch: how heavy it is, and how well damped.
// Damping measured by Percival, typical modern tensions; sources and doubts are in MODEL_NOTES
// "What makes one string unlike another".
const VIOLIN = physical([
  { f0: 440 * (2 / 3) ** 2, tension: 44, bendLoss: 5.86 },
  { f0: 440 * (2 / 3), tension: 45, bendLoss: 3.48 },
  { f0: 440, tension: 55, bendLoss: 1.67 },
  { f0: 440 * (3 / 2), tension: 77, bendLoss: 0.12 },
], 0.328, 0.008); // a modern bow, as in the picture; a baroque one has 6 or 7 mm
/** Bow force per unit of Pressure, 1 on the D. The bow is the same on every string, and a lighter one
 * gives way to it more: that is the A and the E. On the G, the heaviest, a player leans in instead. */
const [G_WEIGHT, D_WEIGHT, A_WEIGHT, E_WEIGHT] = VIOLIN.map(({ impedance }, i) => (i ? VIOLIN[1].impedance / impedance : impedance / VIOLIN[1].impedance));
export const STRINGS: InstrumentString[] = [
  { name: "G3", numeral: "IV", spec: { ...VIOLIN[0], loss: 0.35, nonlinearity: 0.35, tension: STRING_TENSION, torsional: 0.55, thermal: 0.4, polarisation: PLUCK_POLARISATION, bowWeight: G_WEIGHT } },
  { name: "D4", numeral: "III", spec: { ...VIOLIN[1], loss: 0.3, nonlinearity: 0.25, tension: STRING_TENSION, torsional: 0.5, thermal: 0.35, polarisation: PLUCK_POLARISATION, bowWeight: D_WEIGHT } },
  { name: "A4", numeral: "II", spec: { ...VIOLIN[2], loss: 0.3, nonlinearity: 0.15, tension: STRING_TENSION, torsional: 0.45, thermal: 0.3, polarisation: PLUCK_POLARISATION, bowWeight: A_WEIGHT } },
  { name: "E5", numeral: "I", spec: { ...VIOLIN[3], loss: 0.25, nonlinearity: 0.06, tension: STRING_TENSION, torsional: 0.4, thermal: 0.25, polarisation: PLUCK_POLARISATION, bowWeight: E_WEIGHT } },
];

// D'Addario Kaplan Solutions, as measured by Mansour, Woodhouse and Scavone (MODEL_NOTES). Their strings lay on a
// granite base. On three real cellos Percival measured 1.4 to 3 times that damping, so it is doubled.
const ON_A_CELLO = 2;
const CELLO = physical([
  { f0: 220 * (2 / 3) ** 3, tension: 131.5, bendLoss: 10 * ON_A_CELLO },
  { f0: 220 * (2 / 3) ** 2, tension: 135.5, bendLoss: 4.8 * ON_A_CELLO },
  { f0: 220 * (2 / 3), tension: 135.9, bendLoss: 2.9 * ON_A_CELLO },
  { f0: 220, tension: 171, bendLoss: 1.3 * ON_A_CELLO },
], 0.69, 0.01);

/** Bow force per unit of Pressure on each of the cello's strings, 1.6 on the D: a cello bow is heavier than a violin's,
 * and its player leans on it more. The most force that a string takes before it chokes grows as its impedance, and the
 * least that holds a note as the square of that (Schelleng). A player keeps nearer to the first: in newtons this grows as the impedance to the
 * power 1.3, and it is without the 1 here, as force acts on a string relative to its impedance. With 1.5, the middle between the two, the C was
 * pressed three times as hard as the D, and started harshly: see MODEL_NOTES "The cello's low strings". */
const CELLO_BOW_WEIGHT = CELLO.map(({ impedance }) => 1.6 * (impedance / CELLO[2].impedance) ** 0.3);

/** A cello's strings: C2 to A3, in pure fifths from the A an octave below the violin's.
 * The model's `loss` acts once per period, and a cello's periods are three times as long, so
 * with the violin's values its strings would ring for three times as long. It may well be
 * above 1 for that reason. The rest follows the violin's grading. See MODEL_NOTES.md, "Cello". */
export const CELLO_STRINGS: InstrumentString[] = [
  { name: "C2", numeral: "IV", spec: { ...CELLO[0], loss: 1.6, nonlinearity: 0.35, tension: STRING_TENSION, torsional: 0.55, thermal: 0.4, polarisation: PLUCK_POLARISATION, bowWeight: CELLO_BOW_WEIGHT[0] } },
  { name: "G2", numeral: "III", spec: { ...CELLO[1], loss: 1.4, nonlinearity: 0.3, tension: STRING_TENSION, torsional: 0.55, thermal: 0.4, polarisation: PLUCK_POLARISATION, bowWeight: CELLO_BOW_WEIGHT[1] } },
  { name: "D3", numeral: "II", spec: { ...CELLO[2], loss: 1.2, nonlinearity: 0.25, tension: STRING_TENSION, torsional: 0.55, thermal: 0.4, polarisation: PLUCK_POLARISATION, bowWeight: CELLO_BOW_WEIGHT[2] } },
  { name: "A3", numeral: "I", spec: { ...CELLO[3], loss: 1, nonlinearity: 0.2, tension: STRING_TENSION, torsional: 0.5, thermal: 0.35, polarisation: PLUCK_POLARISATION, bowWeight: CELLO_BOW_WEIGHT[3] } },
];

/** Each instrument's strings, all in the same order: lowest first. */
export const STRINGS_OF: Record<InstrumentName, InstrumentString[]> = { violin: STRINGS, cello: CELLO_STRINGS };

/** Fraction of the string length (from the nut) covered by the fingerboard.
 * The whole board is playable with the left hand, as on a real violin. */
export const FINGERBOARD_END = 0.84;

/** Highest terminating node the string supports (fraction from the nut). Past
 * the fingerboard's end the string can still be stopped — pressed against
 * nothing but its own tension, or touched as a very high flageolet — and the
 * pitch keeps climbing, as it does on a real violin dragging a finger toward
 * the bridge (less stable up here, but it sounds). The ceiling is set by the
 * bow: it always sits a small clearance on the bridge side of the node and
 * can reach almost to the bridge, so the node can come to within that
 * clearance of the bow's own limit. This matches how far the finger can
 * actually be dragged (see FINGER_DRAG_MAX in player/player.ts). */
export const MAX_STOP_NODE = 0.94;

/** Closest the middle of the hair comes to the bridge, which is at 1, for sul ponticello: 3.3 mm on a
 * violin and 7 on a cello, its edge just clear of it. It is as near as StringSim goes, too. On the bridge itself
 * a bow only hisses, which is not modelled. */
export const BOW_MAX = 0.99;

/** Half-width of the fingertip's contact patch, as a fraction of the string
 * length. A pressed finger is fleshy: it clamps the string to the board over
 * a patch and the note speaks from the *bridge-side edge* of that patch, not
 * from the finger's centre. So `fingerPos` (where the fingertip is centred,
 * i.e. the touch point) and the acoustic stopping node differ by one radius —
 * see {@link fingerStop}. Consequences, both physically real: sliding the
 * centre up onto/over the nut sounds the open string, and this fixed width
 * detunes high stops by more cents than low ones. 0.015 of a ~328 mm violin
 * speaking length ≈ a 5 mm fingertip contact radius. */
export const FINGER_RADIUS = 0.015;

/** How near the bow comes to a light touch, as a share of the string: the edge of the hair, tilted for a
 * harmonic, just clears the fingertip. */
export const TOUCH_BOW_CLEARANCE = 0.04;

/** Pressure of a light touch, for a harmonic. */
export const TOUCH_PRESSURE = 0.13;

/** Pressure above which the finger counts as stopping the string (drawn, and
 * plucked, from the finger to the bridge) rather than brushing it. */
export const STOP_PRESSURE = 0.3;

/** How far past its centre a finger acts on the string, for its pressure. A press flattens the
 * flesh, by more the firmer it is. A light touch does not: it acts under the finger's middle. Even
 * 0.002 of the string matters there, as the 15th and 16th harmonics' nodes are only 0.004 apart. */
export function fleshReach(pressure: number): number {
  const q = Math.min(1, Math.max(0, pressure));
  const flattens = Math.min(1, Math.max(0, (q - TOUCH_PRESSURE) / (STOP_PRESSURE - TOUCH_PRESSURE)));
  return FINGER_RADIUS * q * flattens;
}

/** Acoustic stopping node (fraction from the nut) for a fingertip whose
 * centre is at `center`: the bridge-side edge of the contact patch, flattened
 * fully by a firm press (the default) and less by a lighter one (see fleshReach).
 * Floored at 0 — at or above the nut the string simply speaks open. */
export function fingerStop(center: number, pressure = 1): number {
  return Math.max(0, center + fleshReach(pressure));
}
