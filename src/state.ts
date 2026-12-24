import type { InstrumentName } from "./instrument";
import type { PlayerState } from "./player/player";

/** Scale drawn as subtle fret-like guide lines on the fingerboard — and,
 * with "Snap to guides" on, the scale a pressed finger is lightly snapped
 * onto (see guides.ts / input/snap.ts): major/minor are tuned in
 * quarter-comma meantone relative to the open string, chromatic in 12-EDO. */
export type GuideMode = "off" | "major" | "minor" | "chromatic";
/** When the harmonic-node markers are drawn: never, only in Touch mode (where
 * they matter — a light touch on a node sounds its flageolet), or always. */
export type MarkersMode = "off" | "touch" | "always";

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

/** Everything the controls show and set. The player follows its own part of it
 * (PlayerState); the rest is for the display and the input layer. */
export interface AppState extends PlayerState {
  instrument: InstrumentName; // the user's own; a piece is played on the one its score names
  markers: MarkersMode; // when the harmonic-node markers show (see MarkersMode)
  guides: GuideMode; // fret-like guide lines on the fingerboard (the snap's scale too)
  snap: boolean; // snap a pressed finger onto the guides
  snapNodes: boolean; // harmonic-node snapping for a Touch-mode finger
  slowMo: number; // visual slow-motion factor (Hz of visual fundamental)
  meter: AudioMeter;
  detectedFreq: number;
}

/** How the app starts, and how a piece is played whatever the controls now say. */
export const PLAYER_DEFAULTS: Readonly<PlayerState> = {
  tool: "bow",
  stringIdx: 2, // A string (D on a cello)
  leftMode: "press",
  autoBow: false,
  bowForce: 0.45,
  bowHairWidth: 0, // bow-hair width / tilt; 0 = point contact (the original model). Opt-in via the "Hair" slider.
  autoBowSpeed: 0.22,
  fingerOn: false,
  fingerPos: 0.3,
  fingerPressure: 0,
};

export const state: AppState = {
  ...PLAYER_DEFAULTS,
  instrument: "violin",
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
