/**
 * Bow-attack measurement: how many string periods a stroke takes to settle
 * into stable Helmholtz motion at the right pitch. Shared by the regression
 * test (keyAttack.test.ts) and the slow sweeps (`npm run attack-maps`, see
 * scripts/attack-maps.mjs). Findings are in MODEL_NOTES.md ("Attack maps").
 *
 * Criterion. The simulator knows whether the bow is sticking or slipping, so
 * the regime is read off directly rather than inferred from a spectrum:
 * Helmholtz motion is exactly ONE slip per period of the intended pitch.
 * Double slip (the octave), whistles and raucous motion all break that. A
 * stroke is clean from the first slip that starts CLEAN_RUN good periods in a
 * row and after which at least CLEAN_FRACTION of the remaining stroke is good,
 * so a note that locks and then loses it is not counted as clean early.
 *
 * This is stricter than having the right PITCH: a stroke often locks to the
 * fundamental at once but carries a small second slip per period for a while
 * (hundreds of ms on the open G). `pitchOk` reports the looser classification
 * by autocorrelation of the settled bridge wave, as the older notes used.
 */
export { KEY_ATTACK } from "../src/player/keyAttack";
import { StringSim } from "../src/audio/dsp/StringSim";
import { ViolinSim } from "../src/audio/dsp/ViolinSim";
import { KEY_ATTACK, keyBite, keyRamp } from "../src/player/keyAttack";
import type { KeyAttack } from "../src/player/keyAttack";
import { FINGER_RADIUS, STRINGS } from "../src/instrument";

const FS = 48000;
const BLOCK = 128; // AudioWorklet quantum: parameters are read once per block
const FRAME_S = 1 / 30; // main.ts caps the input/update loop at ~30 fps

const CLEAN_RUN = 10; // consecutive good periods that count as "speaking"
const CLEAN_FRACTION = 0.95; // of the stroke after that point
const PERIOD_TOL = 0.05; // slip-to-slip interval, relative to the period
const MAX_SLIP = 0.5; // longest slip in one period (longer = skating)
const MIN_SLIP = 0.02; // shorter slips are force-noise slivers, ignored
const STROKE_S = 1.0; // measured length of the stroke
const LATEST_S = 0.8; // clean later than this counts as a failure
const PITCH_FROM_S = 0.6; // where the settled pitch is classified

/** Finger pressure approach rate in player/player.ts (a landing finger). */
const FINGER_LAND_RATE = 30;
const TOUCH_PRESSURE = 0.13; // Touch mode's finger, likewise

/**
 * - cold:   from silence
 * - ring:   the string still rings from another note; the finger is already in
 *           place for a stopped note, already lifted for an open one
 * - land:   the string rings open and the finger lands with the stroke
 * - repeat: the same note again after a brief lift
 * - change: a bow change on the same note (arrow reversed mid-stroke)
 * - moved:  a bow change with a new finger position in the same frame, as in any
 *           run of separate bows
 * - cross:  a bow change onto this string from a neighbour, finger already down;
 *           this string is silent (needs `coupled`, and forces it)
 * - slur:   a finger change under a moving bow, which restarts only the bite
 *           (drive it with slurDrive)
 * In ring, land and repeat the stroke runs opposite to the one before the lift;
 * repeating in the same direction is not covered.
 */
export type Scenario = "cold" | "ring" | "land" | "repeat" | "change" | "moved" | "cross" | "slur";

export interface Setup {
  string: number; // index into STRINGS
  semis: number; // stopped pitch, semitones above the open string
  /** instead of a stop: a light touch at 1/n of the string, sounding the nth
   * harmonic (semis is then ignored) */
  harmonic?: number;
  scenario: Scenario;
  force?: number; // Pressure setting
  speed?: number; // full bow speed, model units
  bowPos?: number;
  /** drive all four coupled strings (slower) instead of the played one */
  coupled?: boolean;
}

/** Bow speed and force at `t` seconds into the measured stroke. */
export type Drive = (t: number) => { vel: number; force: number };

export interface AttackResult {
  /** reached sustained Helmholtz motion */
  ok: boolean;
  /** settled at the intended pitch, whatever the slip pattern */
  pitchOk: boolean;
  /** time from the key press to clean motion (Infinity if never) */
  seconds: number;
  periods: number;
  /** time until the bridge wave is within 6 dB of its settled level: a clean
   * start under a barely moving bow is still a quiet one */
  loudSeconds: number;
}

export function pitchOf(string: number, semis: number): number {
  return STRINGS[string].spec.f0 * Math.pow(2, semis / 12);
}

/**
 * An attack tried and not adopted (MODEL_NOTES "Attack maps"): from rest, a
 * ramp that shortens as beta, the bow-to-bridge distance over the speaking
 * length, grows, with a heavier bite. A fast or light stroke gives some of the
 * speed-up back. Bow changes and light touches keep the shipped attack.
 */
export function betaAttack(s: Setup): KeyAttack {
  if (s.harmonic || ["change", "moved", "cross"].includes(s.scenario)) return KEY_ATTACK;
  const beta = (1 - (s.bowPos ?? 0.88)) * Math.pow(2, s.semis / 12);
  const strain = Math.max(1, ((s.speed ?? 0.32) / 0.32) * (0.45 / (s.force ?? 0.45)));
  return { rampS: Math.min(0.15, Math.max(2 / 30, 0.15 * (0.12 / beta) ** 2 * strain)), bite: 1.2 };
}

/** What the note sounds at: the stopped pitch, or the touched harmonic. */
export function soundingPitch(s: Setup): number {
  return s.harmonic ? pitchOf(s.string, 0) * s.harmonic : pitchOf(s.string, s.semis);
}

/** Deterministic force noise per trial (mulberry32). */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The keyboard stroke exactly as player/player.ts steps it: on the frame of
 * the key press the bite clock reads 0 and the stroke clock one frame. */
export function keyDrive(attack: KeyAttack, speed = 0.32, force = 0.45): Drive {
  return (t) => {
    const n = Math.floor(t / FRAME_S + 1e-9);
    return {
      vel: speed * keyRamp((n + 1) * FRAME_S, attack),
      force: force * keyBite(n * FRAME_S, attack),
    };
  };
}

/** A finger change mid-stroke: the bow is already at speed, the bite restarts. */
export function slurDrive(attack: KeyAttack, speed = 0.32, force = 0.45): Drive {
  return (t) => ({ vel: speed, force: force * keyBite(Math.floor(t / FRAME_S + 1e-9) * FRAME_S, attack) });
}

/** Constant force and constant acceleration up to `cap`: a Guettler attack. */
export function guettlerDrive(accel: number, force: number, cap = 0.32): Drive {
  return (t) => ({ vel: Math.min(cap, accel * t), force });
}

/** The onset (in samples) of sustained Helmholtz motion, or -1. `slips` holds
 * [onset, end] pairs. */
export function cleanOnset(slips: [number, number][], period: number, end: number): number {
  const s = slips.filter(([a, b]) => b - a >= Math.max(1.5, MIN_SLIP * period));
  const good = s.map(([a, b], i) => {
    if (i + 1 >= s.length) return false;
    const interval = s[i + 1][0] - a;
    return Math.abs(interval - period) <= Math.max(1.01, PERIOD_TOL * period) && b - a <= MAX_SLIP * period;
  });
  // walk back from the end, accumulating good time and the current good run
  let goodTime = 0;
  let run = 0;
  let onset = -1;
  for (let i = s.length - 1; i >= 0; i--) {
    if (good[i]) {
      run++;
      goodTime += s[i + 1][0] - s[i][0];
    } else run = 0;
    if (run >= CLEAN_RUN && goodTime >= CLEAN_FRACTION * (end - s[i][0] - period)) onset = s[i][0];
  }
  return onset;
}

/** Does `x` repeat at `period` and not at a simple fraction of it (an octave
 * or a whistle on a higher partial)? */
function hasPitch(x: Float32Array, period: number): boolean {
  const from = Math.round(PITCH_FROM_S * FS);
  const n = Math.round(Math.max(8 * period, 0.03 * FS));
  const corr = (lag: number) => {
    let best = -1;
    for (let l = Math.floor(lag * 0.985); l <= Math.ceil(lag * 1.015); l++) {
      let xy = 0;
      let xx = 1e-12;
      let yy = 1e-12;
      for (let i = from; i < from + n; i++) {
        xy += x[i] * x[i + l];
        xx += x[i] * x[i];
        yy += x[i + l] * x[i + l];
      }
      best = Math.max(best, xy / Math.sqrt(xx * yy));
    }
    return best;
  };
  const full = corr(period);
  return full > 0.8 && [2, 3, 4, 5].every((k) => corr(period / k) < 0.9 * full);
}

/** When `x` first comes within 6 dB of its settled level (seconds). */
function loudAt(x: Float32Array, period: number): number {
  const w = Math.round(Math.max(period, 0.004 * FS));
  const rms = (a: number, b: number) => {
    let e = 0;
    for (let i = a; i < b; i++) e += x[i] * x[i];
    return Math.sqrt(e / (b - a));
  };
  const settled = rms(Math.round(LATEST_S * FS), x.length);
  for (let a = 0; a + w <= x.length; a += w) if (rms(a, a + w) >= 0.5 * settled) return (a + w) / FS;
  return Infinity;
}

/** Play one stroke and time its attack. `drive` is the stroke under test; the
 * preparation before it is always the same 150 ms, +80% stroke. */
export function runAttack(setup: Setup, drive: Drive, seed: number): AttackResult {
  const { string, semis, scenario } = setup;
  const noise = Math.random;
  Math.random = prng(seed * 7919 + 1);
  try {
    const all = setup.coupled || scenario === "cross" ? new ViolinSim(FS, STRINGS.map((s) => s.spec), string) : null;
    const solo = new StringSim(FS);
    if (!all) solo.setString(STRINGS[string].spec);
    const ctl = all ?? solo;
    const played = all ? all.strings[string] : solo;
    const block = new Float32Array(BLOCK);
    ctl.bowPosition = setup.bowPos ?? 0.88;

    const stopAt = (s: number) => 1 - Math.pow(2, -s / 12) - FINGER_RADIUS;
    const finger = (s: number, pressure: number) => {
      if (setup.harmonic && s === semis) {
        ctl.fingerOn = true;
        ctl.fingerPosition = 1 / setup.harmonic;
        ctl.fingerPressure = TOUCH_PRESSURE * pressure;
        return;
      }
      ctl.fingerOn = s > 0;
      ctl.fingerPosition = stopAt(s);
      ctl.fingerPressure = s > 0 ? pressure : 0;
    };
    // run `seconds`, calling `ctrl` once per audio block and `each` per sample
    const run = (seconds: number, ctrl: (t: number) => void, each?: (i: number) => void) => {
      const n = Math.round(seconds * FS);
      for (let i = 0; i < n; i += BLOCK) {
        ctrl(i / FS);
        const len = Math.min(BLOCK, n - i);
        if (all) {
          // whole blocks, as the worklet renders them; the samples inside are
          // observed by hooking the played string's own tick
          let k = i;
          played.tickComplete = (bridgeIn) => {
            StringSim.prototype.tickComplete.call(played, bridgeIn);
            each?.(k++);
          };
          all.process(block.subarray(0, len));
        } else {
          solo.beginBlock();
          for (let k = i; k < i + len; k++) {
            solo.tickBridgeRead();
            solo.tickComplete(0);
            each?.(k);
          }
        }
      }
    };
    const bow = (d: Drive, sign: 1 | -1) => (t: number) => {
      const { vel, force } = d(t);
      ctl.bowOn = true;
      ctl.bowVelocity = sign * vel;
      ctl.bowForce = force;
    };
    const lift = () => {
      ctl.bowOn = false;
    };

    const prep = keyDrive({ rampS: 0.15, bite: 0.8 }); // fixed, so candidates compare like for like
    if (scenario === "ring") {
      finger(semis > 0 ? Math.max(0, semis - 2) : 3, 1);
      run(0.35, bow(prep, -1));
      finger(semis, 1);
      run(2 * FRAME_S, lift);
    } else if (scenario === "land") {
      finger(0, 0);
      run(0.35, bow(prep, -1));
      run(FRAME_S, lift);
    } else if (scenario === "repeat") {
      finger(semis, 1);
      run(0.35, bow(prep, -1));
      run((1 + (seed % 3)) * FRAME_S, lift);
    } else if (scenario === "slur") {
      finger(semis > 0 ? Math.max(0, semis - 2) : 2, 1);
      run(0.35 + (0.05 * (seed % 16)) / 16, bow(prep, 1));
    } else if (scenario === "moved") {
      finger(semis > 0 ? Math.max(0, semis - 2) : 2, 1);
      run(0.35 + (0.05 * (seed % 16)) / 16, bow(prep, -1));
    } else if (scenario === "cross") {
      all!.selectString(string > 0 ? string - 1 : 1);
      finger(2, 1);
      run(0.35 + (0.05 * (seed % 16)) / 16, bow(prep, -1));
      all!.selectString(string);
    } else if (scenario === "change") {
      finger(semis, 1);
      run(0.35 + (0.05 * (seed % 16)) / 16, bow(prep, -1)); // vary the phase
    } else {
      finger(semis, 1);
      run(0.02, lift); // let the segment lengths glide home
    }

    const stroke = bow(drive, 1);
    let pressure = scenario === "land" ? 0 : 1;
    let frame = -1;
    const slips: [number, number][] = [];
    let since = -1;
    const wave = new Float32Array(Math.round(STROKE_S * FS));
    run(
      STROKE_S,
      (t) => {
        const f = Math.floor(t / FRAME_S + 1e-9);
        if (f !== frame) {
          frame = f;
          pressure += (1 - pressure) * Math.min(1, FRAME_S * FINGER_LAND_RATE);
          finger(semis, pressure);
        }
        stroke(t);
      },
      (i) => {
        wave[i] = played.bridgeForce;
        const slipping = played.bowSlipVel !== 0;
        if (slipping && since < 0) since = i;
        else if (!slipping && since >= 0) {
          slips.push([since, i]);
          since = -1;
        }
      }
    );
    const period = FS / soundingPitch(setup);
    const on = cleanOnset(slips, period, STROKE_S * FS);
    const ok = on >= 0 && on <= LATEST_S * FS;
    return {
      ok,
      pitchOk: hasPitch(wave, period),
      seconds: ok ? on / FS : Infinity,
      periods: ok ? on / period : Infinity,
      loudSeconds: loudAt(wave, period),
    };
  } finally {
    Math.random = noise;
  }
}

export interface AttackStats {
  trials: number;
  rate: number; // fraction that reached clean Helmholtz motion
  pitchRate: number; // fraction that settled at the right pitch
  medMs: number; // over all trials, a failure counting as Infinity
  p90Ms: number;
  medPeriods: number;
  medLoudMs: number;
}

export function measure(setup: Setup, drive: Drive, trials: number, seed0 = 1): AttackStats {
  const secs: number[] = [];
  const loud: number[] = [];
  let ok = 0;
  let pitchOk = 0;
  for (let k = 0; k < trials; k++) {
    const r = runAttack(setup, drive, seed0 + k);
    secs.push(r.seconds);
    loud.push(r.loudSeconds);
    if (r.ok) ok++;
    if (r.pitchOk) pitchOk++;
  }
  const quantile = (v: number[], p: number) =>
    v.sort((a, b) => a - b)[Math.min(v.length - 1, Math.floor(p * v.length))];
  return {
    trials,
    rate: ok / trials,
    pitchRate: pitchOk / trials,
    medMs: 1000 * quantile(secs, 0.5),
    p90Ms: 1000 * quantile(secs, 0.9),
    medPeriods: quantile(secs, 0.5) * soundingPitch(setup),
    medLoudMs: 1000 * quantile(loud, 0.5),
  };
}
