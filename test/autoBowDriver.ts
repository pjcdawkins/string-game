/**
 * Plays the automatic détaché offline, exactly as the app does: the real
 * `Player.update` at the render loop's ~30 fps, its controls applied
 * to the real four-string `ViolinSim` in 128-sample blocks. Shared by
 * autoBow.test.ts and by ad-hoc measurement scripts (see "Stroke speed
 * profiles" in MODEL_NOTES.md).
 */
import { ViolinSim } from "../src/audio/dsp/ViolinSim";
import { BODY_OF } from "../src/audio/dsp/bodyModes";
import { fingerStop, STRINGS_OF } from "../src/instrument";
import type { InstrumentName } from "../src/instrument";
import { Player } from "../src/player/player";
import { state } from "../src/state";

export const FS = 48000;
export const FRAME_S = 1 / 30;
const BLOCK = 128;

export interface Setup {
  instrument?: InstrumentName; // the violin, if not given
  string: number;
  /** Bow-speed setting, pressure and contact point. */
  speed: number;
  force?: number;
  contact?: number;
  /** Stopping node (0..1 from the nut), or 0 for the open string. */
  stop?: number;
  hair?: number;
  seconds: number;
  /** Where along its travel the bow rests before Space goes down. */
  bowX?: number;
}

export interface Frame {
  t: number;
  vel: number;
  force: number;
  bowX: number;
}

export interface Take {
  audio: Float32Array;
  frames: Frame[];
  /** Index into `frames` of the first frame of each stroke. */
  strokes: number[];
  /** Pitch the string should sound (Hz). */
  f0: number;
}

/** A player whose bow is handed to `onBow`; the rest of the violin is not there. */
export function playerOf(onBow: (vel: number, force: number, pos: number) => void): Player {
  return new Player(state, {
    setBow: (_on, vel, force, pos) => onBow(vel, force, pos),
    setBowOn: () => {},
    setBowHair: () => {},
    setFinger: () => {},
    setSecondFinger: () => {},
    keepFingers: () => {},
    pluck: () => {},
    selectString: () => {},
  });
}

export function playAutoBow(s: Setup, withAudio = true): Take {
  const stop = s.stop ?? 0;
  state.tool = "bow";
  state.stringIdx = s.string;
  state.autoBowSpeed = s.speed;
  state.bowForce = s.force ?? 0.45;
  state.fingerOn = false;

  const strings = STRINGS_OF[s.instrument ?? "violin"];
  const sim = new ViolinSim(FS, strings.map((x) => x.spec), s.string, BODY_OF[s.instrument ?? "violin"]);
  sim.bowHair = s.hair ?? 0.8; // as in the app
  if (stop > 0) {
    sim.fingerOn = true;
    sim.fingerPosition = stop - fingerStop(0);
    sim.fingerPressure = 1;
  }
  const player = playerOf((vel, force, pos) => {
    sim.bowOn = true;
    sim.bowVelocity = vel;
    sim.bowForce = Math.min(4, force); // the worklet parameter's range
    sim.bowPosition = pos;
  });
  player.bowPos = s.contact ?? 0.88;
  player.bowX = s.bowX ?? 0;
  state.autoBow = true;

  const audio = new Float32Array(withAudio ? Math.ceil(s.seconds * FS) : 0);
  const frames: Frame[] = [];
  const strokes: number[] = [];
  let done = 0;
  let dir = 0;
  for (let i = 0; i * FRAME_S < s.seconds; i++) {
    player.update(FRAME_S);
    if (player.bowVel !== 0 && Math.sign(player.bowVel) !== dir) {
      dir = Math.sign(player.bowVel);
      strokes.push(i);
    }
    frames.push({ t: i * FRAME_S, vel: player.bowVel, force: sim.bowForce, bowX: player.bowX });
    while (done < Math.min(audio.length, (i + 1) * FRAME_S * FS)) {
      sim.process(audio.subarray(done, Math.min(done + BLOCK, audio.length)));
      done += BLOCK;
    }
  }
  state.autoBow = false;
  return { audio, frames, strokes, f0: strings[s.string].spec.f0 / (1 - stop) };
}

/** Normalised autocorrelation at `lag` over n samples from a. */
function corr(x: Float32Array, a: number, n: number, lag: number): number {
  let xy = 0;
  let xx = 1e-12;
  let yy = 1e-12;
  for (let i = a; i < a + n; i++) {
    const p = x[i];
    const q = x[i + lag];
    xy += p * q;
    xx += p * p;
    yy += q * q;
  }
  return xy / Math.sqrt(xx * yy);
}

export type Regime = "ok" | "overtone" | "rough" | "silent";

/** What the 40 ms from `t` sounds like, given the pitch it ought to have:
 * locked on it, on an overtone of it (octave double-slip, whistle), or
 * aperiodic. `cents` is the tuning when locked. */
export function regimeAt(x: Float32Array, t: number, f0: number): { regime: Regime; cents: number } {
  const a = Math.round(t * FS);
  const n = Math.round(0.04 * FS);
  const T = FS / f0;
  let e = 0;
  for (let i = a; i < a + n; i++) e += x[i] * x[i];
  if (Math.sqrt(e / n) < 0.003) return { regime: "silent", cents: 0 };
  let best = -1;
  let lag = 0;
  for (let l = Math.floor(T * 0.96); l <= Math.ceil(T * 1.04); l++) {
    const r = corr(x, a, n, l);
    if (r > best) [best, lag] = [r, l];
  }
  if (best < 0.8) return { regime: "rough", cents: 0 };
  for (let k = 2; k <= 6; k++) {
    for (const l of [Math.floor(lag / k), Math.ceil(lag / k)]) {
      if (corr(x, a, n, l) > 0.92 * best) return { regime: "overtone", cents: 0 };
    }
  }
  const lo = corr(x, a, n, lag - 1);
  const hi = corr(x, a, n, lag + 1);
  const den = lo - 2 * best + hi;
  const fine = lag + (den !== 0 ? (0.5 * (lo - hi)) / den : 0);
  return { regime: "ok", cents: 1200 * Math.log2(T / fine) };
}
