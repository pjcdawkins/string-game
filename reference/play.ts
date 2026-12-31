/** Plays one long note as the app does: the app's own player, on the app's own instrument. */
import { LOUDNESS } from "../recording/bowing";
import { contactFor } from "../recording/plan";
import { BODY_OF } from "../src/audio/dsp/bodyModes";
import { ViolinSim } from "../src/audio/dsp/ViolinSim";
import { FINGER_RADIUS, STRINGS_OF } from "../src/instrument";
import type { InstrumentName } from "../src/instrument";
import { bowFor } from "../src/player/dynamics";
import { Player } from "../src/player/player";
import { PLAYER_DEFAULTS } from "../src/state";
import { simViolin } from "../test/simViolin";
import { measureNote, settles } from "./measure";
import type { NoteSound } from "./measure";

export const RATE = 48000;
const BLOCK = 128;
const UPDATE_BLOCKS = 4; // the player's clock, about 90 times a second

export const DYNAMICS = ["pp", "mf", "ff"] as const;
export type Dynamic = (typeof DYNAMICS)[number];

/** How a stroke is played: shares of the app's default bow speed and pressure, and the contact
 * point (0 nut, 1 bridge), or how far from the bridge it is as a share of where a score's player would have it. */
export interface Bow {
  speed: number;
  pressure: number;
  contact?: number;
  reach?: number; // 1 if neither is given
}

/** A long note as the app's player plays it in a score: its softest mark, p, for pp, no mark for mf, and ff. */
const inScore = (loud: number): Bow => {
  const { speed, pressure, distance } = bowFor(loud, Infinity);
  return { speed, pressure, reach: distance };
};
export const BOWS: Record<Dynamic, Bow> = {
  pp: inScore(LOUDNESS.p),
  mf: inScore(1),
  ff: inScore(LOUDNESS.ff),
};

/** Speed and pressure changed alike, as the player did before, and still does in a hurry. */
export const ALIKE_BOWS: Record<Dynamic, Bow> = {
  pp: { speed: LOUDNESS.p, pressure: LOUDNESS.p },
  mf: { speed: 1, pressure: 1 },
  ff: { speed: LOUDNESS.ff, pressure: LOUDNESS.ff },
};

/** One down bow from rest, `semitone` above open string `string` (0 the lowest). */
export function playNote(instrument: InstrumentName, string: number, semitone: number, bow: Bow, tweak?: (sim: ViolinSim) => void): { heard: Float32Array; bridge: Float32Array } {
  const strings = STRINGS_OF[instrument];
  const sim = new ViolinSim(RATE, strings.map((s) => s.spec), string, BODY_OF[instrument]);
  tweak?.(sim);
  const state = {
    ...PLAYER_DEFAULTS,
    stringIdx: string,
    bowForce: PLAYER_DEFAULTS.bowForce * bow.pressure,
    autoBowSpeed: PLAYER_DEFAULTS.autoBowSpeed * bow.speed,
  };
  const player = new Player(state, simViolin(sim));
  if (semitone > 0) player.stopFinger(1 - 2 ** (-semitone / 12) - FINGER_RADIUS);
  player.bowPos = bow.contact ?? contactFor([{ stop: 1 - 2 ** (-semitone / 12) }], bow.reach, instrument);
  player.bowX = -0.9;
  const seconds = SILENCE_S + strokeSeconds(bow);
  const out = new Float32Array(Math.ceil((seconds * RATE) / BLOCK) * BLOCK);
  // the bowed string alone, at the bridge: what the string does, whatever the body makes of it
  const bridge = new Float32Array(out.length);
  const body = (sim as unknown as { output: { process(force: number): number } }).output;
  const process = body.process.bind(body);
  let at = 0;
  body.process = (force) => {
    bridge[at++] = (sim.strings[string] as unknown as { bridgeForce: number }).bridgeForce;
    return process(force);
  };
  for (let i = 0; i * BLOCK < out.length; i++) {
    if (i % UPDATE_BLOCKS === 0) {
      if (i * BLOCK >= SILENCE_S * RATE) player.bowDir = 1; // the finger is down first
      player.update((UPDATE_BLOCKS * BLOCK) / RATE);
    }
    sim.process(out.subarray(i * BLOCK, (i + 1) * BLOCK));
  }
  return { heard: out, bridge };
}

const SILENCE_S = 0.2;
/** Not so long that the bow runs out of hair, whatever its speed. */
const strokeSeconds = (bow: Bow): number => Math.min(1.8, 2.2 / bow.speed);

/** Plays a note and measures it, from 0.5 s into the stroke. Undefined if the string did not settle on
 * the note asked for. That is judged at the bridge: the body can hide a low note's odd harmonics. */
export function hearNote(instrument: InstrumentName, string: number, semitone: number, bow: Bow, tweak?: (sim: ViolinSim) => void): NoteSound | undefined {
  const { heard, bridge } = playNote(instrument, string, semitone, bow, tweak);
  const f0 = STRINGS_OF[instrument][string].spec.f0 * 2 ** (semitone / 12);
  const steady = { from: Math.round((SILENCE_S + 0.5) * RATE), to: Math.round(heard.length - 0.05 * RATE), start: SILENCE_S * RATE };
  return settles(bridge, RATE, f0, steady) ? measureNote(heard, RATE, f0, { ...steady, known: true }) : undefined;
}
