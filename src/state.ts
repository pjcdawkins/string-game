import type { StringSpec } from "./audio/dsp/StringSim";

export type Tool = "bow" | "pick" | "finger";
export type LeftMode = "press" | "half" | "touch";

/** Finger pressure each left-hand mode settles at: a firm stop, a half-press
 * in the middle of the zone where the string buzzes against the finger (see
 * HALF_* in audio/dsp/StringSim.ts), and a harmonic touch. */
export const LEFT_PRESSURE: Record<LeftMode, number> = { press: 1, half: 0.45, touch: 0.13 };

/** Pressure above which the finger counts as stopping the string (drawn, and
 * plucked, from the finger to the bridge) rather than brushing it. */
export const STOP_PRESSURE = 0.3;

/** Scale drawn as subtle fret-like guide lines on the fingerboard — and,
 * with "Snap to guides" on, the scale a pressed finger is lightly snapped
 * onto (see guides.ts / input/snap.ts): major/minor are tuned in
 * quarter-comma meantone relative to the open string, chromatic in 12-EDO. */
export type GuideMode = "off" | "major" | "minor" | "chromatic";
/** When the harmonic-node markers are drawn: never, only in Touch mode (where
 * they matter — a light touch on a node sounds its flageolet), or always. */
export type MarkersMode = "off" | "touch" | "always";

export interface ViolinString {
  name: string;
  /** Classical string number, counted from the highest string: I = E on a
   * violin, IV = G ("the fourth string"; a viola's IV would be its C). */
  numeral: "I" | "II" | "III" | "IV";
  spec: StringSpec;
}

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
 * from the gesture (input/pluck.ts). 0 turns it off and restores the single-direction string exactly. */
export const PLUCK_POLARISATION = 1;

/** The set of strings, indexed left to right as seen on the instrument
 * (lowest first) — the same order as the visual lanes in scene/lanes.ts.
 * Tuned in exact 3:2 fifths from A440, as a violinist tunes by ear — not in
 * 12-EDO (which would put E5 at 659.25, D4 at 293.66, G3 at 196.0). Pure
 * fifths make cross-string partial coincidences exact (open A's 3rd partial
 * IS open E's 2nd, 1320 Hz), which is what lets the sympathetic strings
 * genuinely ring; tempered fifths would leave every coincidence ~2 cents
 * off, beating instead of blooming. */
// torsional: the lossy torsional shunt at the bow (see StringSim), the
// torsional admittance as a fraction of the transverse one. The thicker, wound
// low strings twist more freely relative to their transverse impedance, so
// they carry more of it. Measurement (scripts noted in MODEL_NOTES) shows
// capture at the hardest attack corners climbing steadily up to ~0.4–0.5 and
// levelling off there, so these values sit at the top of the useful range while
// leaving the sustained, slow-bow, over-pressure and sul-pont regimes intact.
// thermal: temperature-dependent (plastic) rosin friction, the hysteresis that
// widens the Helmholtz wedge (see StringSim, MODEL_NOTES). Graded down like the
// torsional shunt — the win concentrates on the low strings, where the hardest
// attacks and the flat-hair pressure whistle live; measured capture on the low-G
// flautando corner climbs from 0% to 100% and holds across ~0.2–0.5, so these
// sit mid-plateau. The high strings, already reliable on ordinary attacks, carry
// a smaller amount that preserves their tone (ponticello unchanged, measured).
// nlAmp2Ref: the tension-modulation reference amplitude (bridge-wave amp²) at
// which each string sounds EXACTLY f0 — its ordinario level, because a
// violinist tunes the open string while bowing it ordinario, so f0 is the
// ordinary-bow pitch, not the never-heard zero-amplitude rest pitch (see
// StringSim.delayTargets / StringSpec.nlAmp2Ref). Set to each string's measured
// ordinario amp² under the app's default bow (autoBowSpeed 0.22, bowForce 0.45,
// pos 0.88): ~0.21 (G), 0.25 (D), 0.23 (A), 0.23 (E). Without it the historical
// knee (0.1) sat below every string's ordinario level, so an ordinary bow read
// a few to ~+9 cents sharp — an open A tuned to 440 sounded ~441. Referencing
// each string to its own ordinario keeps ordinary bowing in tune while a
// louder-than-ordinario stroke (higher amp²) still pushes sharp, as it should.
export const STRINGS: ViolinString[] = [
  { name: "G3", numeral: "IV", spec: { f0: 440 * (2 / 3) * (2 / 3), darkness: 0.45, loss: 0.35, stiffness: 0.25, nonlinearity: 0.35, nlAmp2Ref: 0.21, tension: STRING_TENSION, torsional: 0.55, thermal: 0.4, polarisation: PLUCK_POLARISATION } },
  { name: "D4", numeral: "III", spec: { f0: 440 * (2 / 3), darkness: 0.35, loss: 0.3, stiffness: 0.2, nonlinearity: 0.25, nlAmp2Ref: 0.25, tension: STRING_TENSION, torsional: 0.5, thermal: 0.35, polarisation: PLUCK_POLARISATION } },
  { name: "A4", numeral: "II", spec: { f0: 440.0, darkness: 0.28, loss: 0.3, stiffness: 0.15, nonlinearity: 0.15, nlAmp2Ref: 0.23, tension: STRING_TENSION, torsional: 0.45, thermal: 0.3, polarisation: PLUCK_POLARISATION } },
  { name: "E5", numeral: "I", spec: { f0: 440 * (3 / 2), darkness: 0.15, loss: 0.25, stiffness: 0.1, nonlinearity: 0.06, nlAmp2Ref: 0.23, tension: STRING_TENSION, torsional: 0.4, thermal: 0.25, polarisation: PLUCK_POLARISATION } },
];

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
 * actually be dragged (see FINGER_DRAG_MAX in input/interactions.ts). */
export const MAX_STOP_NODE = 0.94;

/** UI range for the bow-hair "Hair" control (the `bowHairWidth` slider and the
 * `;` / `'` keys): a fraction of the open-string length. 0 = on the edge of the
 * hair (point contact, the default); the top is where the low strings' patch
 * averaging saturates — see StringSim.MAX_HAIR_SAMPLES. Shared so the slider and
 * the keyboard ramp clamp to the same maximum. */
export const BOW_HAIR_UI_MAX = 0.08;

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

/** Acoustic stopping node (fraction from the nut) for a fingertip whose
 * centre is at `center`: the bridge-side edge of the contact patch, flattened
 * fully by a firm press (the default) and less by a lighter one. (A light Touch-mode brush instead damps the string
 * under the finger's middle — the centre itself; see fingerNode in
 * audio/dsp/StringSim.ts.) Floored at 0 — at or above the nut the string
 * simply speaks open. */
export function fingerStop(center: number, pressure = 1): number {
  return Math.max(0, center + FINGER_RADIUS * pressure);
}

export interface AudioMeter {
  rms: number;
  slipRatio: number;
  freq: number;
  bowing: boolean;
  /** Per-string vibration amplitude (indexed like STRINGS): how strongly each
   * string is moving right now, played or not — sympathetic resonance and
   * ring-on after leaving a string included. */
  stringLevels: number[];
}

export interface AppState {
  tool: Tool;
  stringIdx: number;
  leftMode: LeftMode;
  autoBow: boolean;
  bowForce: number; // 0..1.5
  bowHairWidth: number; // bow tilt: hair-ribbon width as a fraction of open-string length (0 = on edge / point contact)
  autoBowSpeed: number; // 0..0.6
  fingerOn: boolean;
  fingerPos: number; // 0..1 from nut
  fingerPressure: number;
  markers: MarkersMode; // when the harmonic-node markers show (see MarkersMode)
  guides: GuideMode; // fret-like guide lines on the fingerboard (the snap's scale too)
  snap: boolean; // snap a pressed finger onto the guides
  snapNodes: boolean; // harmonic-node snapping for a Touch-mode finger
  slowMo: number; // visual slow-motion factor (Hz of visual fundamental)
  meter: AudioMeter;
  detectedFreq: number;
}

export const state: AppState = {
  tool: "bow",
  stringIdx: 2, // A string
  leftMode: "press",
  autoBow: false,
  bowForce: 0.45,
  bowHairWidth: 0, // bow-hair width / tilt; 0 = point contact (the original model). Opt-in via the "Hair" slider.
  autoBowSpeed: 0.22,
  fingerOn: false,
  fingerPos: 0.3,
  fingerPressure: 0,
  markers: "touch", // node markers show in Touch mode, hidden while pressing
  guides: "chromatic", // subtle semitone guides out of the box; Off in the ☰ menu
  snap: true, // and a pressed finger gently settles onto them
  snapNodes: true, // as Touch-mode fingers settle onto the harmonic nodes
  slowMo: 2.4,
  meter: { rms: 0, slipRatio: 0, freq: 440, bowing: false, stringLevels: [0, 0, 0, 0] },
  detectedFreq: 0,
};

type Listener = () => void;
const listeners = new Set<Listener>();

export function subscribe(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function notify(): void {
  for (const fn of listeners) fn();
}

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

export function freqToNote(freq: number): { name: string; cents: number } | null {
  if (freq <= 0) return null;
  const midi = 69 + 12 * Math.log2(freq / 440);
  const nearest = Math.round(midi);
  const cents = Math.round((midi - nearest) * 100);
  const name = NOTE_NAMES[((nearest % 12) + 12) % 12] + (Math.floor(nearest / 12) - 1);
  return { name, cents };
}
