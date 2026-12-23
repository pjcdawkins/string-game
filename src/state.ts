export type Tool = "bow" | "pick" | "finger";
export type LeftMode = "press" | "half" | "touch";

/** Finger pressure each left-hand mode settles at: a firm stop, a half-press
 * in the middle of the zone where the string buzzes against the finger (see
 * HALF_* in audio/dsp/StringSim.ts), and a harmonic touch. */
export const LEFT_PRESSURE: Record<LeftMode, number> = { press: 1, half: 0.45, touch: 0.13 };

/** Scale drawn as subtle fret-like guide lines on the fingerboard — and,
 * with "Snap to guides" on, the scale a pressed finger is lightly snapped
 * onto (see guides.ts / input/snap.ts): major/minor are tuned in
 * quarter-comma meantone relative to the open string, chromatic in 12-EDO. */
export type GuideMode = "off" | "major" | "minor" | "chromatic";
/** When the harmonic-node markers are drawn: never, only in Touch mode (where
 * they matter — a light touch on a node sounds its flageolet), or always. */
export type MarkersMode = "off" | "touch" | "always";

/** UI range for the bow-hair "Hair" control (the `bowHairWidth` slider and the
 * `;` / `'` keys): a fraction of the open-string length. 0 = on the edge of the
 * hair (point contact, the default); the top is where the low strings' patch
 * averaging saturates — see StringSim.MAX_HAIR_SAMPLES. Shared so the slider and
 * the keyboard ramp clamp to the same maximum. */
export const BOW_HAIR_UI_MAX = 0.08;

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
