/**
 * Which strokes speak: one note, by the app's own player on the app's own instrument, at any speed,
 * pressure and contact point, from rest or in a passage. scripts/bow-range.mjs plays many of them;
 * what came of it is in MODEL_NOTES "Dynamics".
 */
import { framePitch } from "../recording/analyse";
import { BODY_OF } from "../src/audio/dsp/bodyModes";
import { StringSim } from "../src/audio/dsp/StringSim";
import { ViolinSim } from "../src/audio/dsp/ViolinSim";
import { FINGER_RADIUS, STRINGS_OF } from "../src/instrument";
import type { InstrumentName } from "../src/instrument";
import { Player } from "../src/player/player";
import { PLAYER_DEFAULTS } from "../src/state";
import { cleanOnset } from "../test/attackHarness";
import { simViolin } from "../test/simViolin";
import { cents, measureNote, slower } from "./measure";
import type { NoteSound } from "./measure";
import type { Bow } from "./play";

/** How the note is come to: from silence; with a new bow on another note, on this string or the next;
 * or under a slur, from the next string or on this one. */
export const WAYS = ["rest", "turn", "cross", "slur"] as const;
export type Way = (typeof WAYS)[number];

/** The lengths a note is judged at (seconds). */
export const LENGTHS = [0.1, 0.15, 0.2, 0.3, 0.5, 0.9] as const;

const RATE = 48000;
const BLOCK = 128;
const FRAME = 12; // blocks to one of the player's, about 30 a second, as in a performance
const BEFORE_S = 0.4; // the note before
const HOP_S = 0.01;

export interface Trial {
  instrument: InstrumentName;
  string: number; // 0 the lowest
  semitone: number; // above it
  way: Way;
  bow: Bow;
  /** For the note before, if it has a bow of its own. */
  before?: Bow;
  /** Which neighbour it comes from, and so on: any whole number. */
  variant?: number;
  measured?: boolean; // measure the sound as well
}

export interface Outcome {
  /** By LENGTHS: was it, once over the attack, mostly the note asked for? */
  right: boolean[];
  /** Seconds to one slip a period for good, or Infinity: see cleanOnset. */
  clean: number;
  sound?: NoteSound;
}

export function playStroke({ instrument, string, semitone, way, bow, before = bow, variant = 0, measured }: Trial): Outcome {
  const strings = STRINGS_OF[instrument];
  const sim = new ViolinSim(RATE, strings.map((s) => s.spec), string, BODY_OF[instrument]);
  const state = { ...PLAYER_DEFAULTS, stringIdx: string };
  const player = new Player(state, simViolin(sim));
  const take = (b: Bow): void => {
    state.autoBowSpeed = PLAYER_DEFAULTS.autoBowSpeed * b.speed;
    state.bowForce = PLAYER_DEFAULTS.bowForce * b.pressure;
    player.bowPos = b.contact ?? 0.88;
  };
  const hold = (s: number, semis: number): void => {
    if (s !== state.stringIdx) player.selectString(s);
    if (semis) player.stopFinger(1 - 2 ** (-semis / 12) - FINGER_RADIUS);
    else player.liftFinger();
  };
  const block = new Float32Array(BLOCK);
  const run = (seconds: number, each?: (out: Float32Array, at: number) => void): void => {
    const blocks = Math.round((seconds * RATE) / BLOCK);
    for (let i = 0; i < blocks; i++) {
      if (i % FRAME === 0) player.update((FRAME * BLOCK) / RATE);
      sim.process(block);
      each?.(block, i * BLOCK);
    }
  };

  const dir = variant % 4 < 2 ? 1 : -1;
  player.bowX = -dir;
  if (way === "rest") {
    hold(string, semitone);
    run(0.1);
  } else {
    const next = string === 0 ? 1 : string === strings.length - 1 ? string - 1 : string + (variant % 2 ? 1 : -1);
    const other = way === "cross" || (way === "turn" && variant % 2) ? next : string;
    hold(other, (semitone > 1 ? semitone - 2 : 2) + (variant % 3));
    take(before);
    player.bowDir = way === "turn" ? (-dir as 1 | -1) : dir;
    player.bowX = way === "turn" ? 0 : -dir;
    run(BEFORE_S + (0.05 * (variant % 7)) / 7);
    if (way === "turn") player.bowX = -dir;
    hold(string, semitone);
  }
  take(bow);
  player.bowDir = dir;

  const length = LENGTHS[LENGTHS.length - 1] + 0.1;
  const n = Math.round((length * RATE) / BLOCK) * BLOCK;
  const heard = new Float32Array(n);
  const bridge = new Float32Array(n);
  const slips: [number, number][] = [];
  let since = -1;
  let k = 0;
  const played = sim.strings[string];
  played.tickComplete = (bridgeIn) => {
    StringSim.prototype.tickComplete.call(played, bridgeIn);
    bridge[k] = played.bridgeForce;
    const slipping = played.bowSlipVel !== 0;
    if (slipping && since < 0) since = k;
    else if (!slipping && since >= 0) {
      slips.push([since, k]);
      since = -1;
    }
    k++;
  };
  run(length, (out, at) => heard.set(out, at));

  const f0 = strings[string].spec.f0 * 2 ** (semitone / 12);
  const copy = slower(bridge, RATE, f0, 60);
  const good: boolean[] = [];
  for (let t = 0; t < length - 0.05; t += HOP_S) {
    const f = framePitch(copy.x, t * copy.rate, copy.rate, f0);
    good.push(f > 0 && Math.abs(cents(f, f0)) < 50);
  }
  const right = LENGTHS.map((l) => {
    const judged = good.slice(Math.ceil(Math.min(0.12, l / 2) / HOP_S), Math.floor((l - 0.005) / HOP_S));
    return judged.filter(Boolean).length > judged.length / 2;
  });
  const on = cleanOnset(slips, RATE / f0, n);
  const sound = measured ? measureNote(heard, RATE, f0, { from: 0.3 * RATE, to: 0.95 * RATE, known: true }) : undefined;
  return { right, clean: on >= 0 ? on / RATE : Infinity, ...(sound && { sound }) };
}
