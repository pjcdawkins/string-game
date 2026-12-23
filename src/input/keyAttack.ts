/**
 * The attack of a keyboard (arrow-key) bow stroke, as pure functions, so the
 * app and the offline attack harness (test/attackHarness.ts) drive the string
 * with literally the same envelope.
 *
 * Speed rises linearly from rest over `rampS` while an extra-heavy bite
 * (vs 0.4 for pointer/auto-bow) holds the force up, decaying over KEY_BITE_S.
 * How fast a ramp the string accepts depends above all on where the bow sits
 * within the SPEAKING length: beta = bow-to-bridge distance / speaking length.
 * Stopping the string raises beta, and the wedge of clean attacks moves to
 * much higher accelerations, so stopped notes can start faster from rest
 * (bow changes cannot, see keyAttack). Scaling by the
 * period instead (the obvious guess) breaks the open E. The maps behind this
 * are in MODEL_NOTES.md ("Attack maps").
 */
export interface KeyAttack {
  /** seconds for the bow to reach full speed */
  rampS: number;
  /** extra bow force at the start of the stroke, as a fraction of the setting */
  bite: number;
}

/** Model bow speed of a keyboard stroke at the default bow-speed setting. */
export const KEY_BOW_SPEED = 0.32;
const REF_FORCE = 0.45; // the default Pressure setting

const RAMP_S = 0.15; // open string, default bow position; also the longest ramp
const RAMP_BETA = 0.12; // the beta of that open string
const RAMP_MIN_S = 2 / 30; // two input frames: a one-frame ramp is a step
const BITE = 1.2; // a stroke from rest
const BITE_GENTLE = 0.8; // bow changes and flageolets: a heavier one costs reliability

/** How long the bite takes to decay away (seconds). */
const KEY_BITE_S = 0.25;

export interface KeyStroke {
  /** acoustic stopping node (fraction from the nut), 0 for the open string */
  node: number;
  bowPos: number;
  /** full speed of the stroke, model units */
  speed: number;
  /** bow force setting, before the bite */
  force: number;
  /** the bow reversed without leaving the string */
  reversal: boolean;
  /** a finger is lightly touching a harmonic node */
  touch: boolean;
}

/** The attack for a stroke, fixed when it starts. */
export function keyAttack(s: KeyStroke): KeyAttack {
  // Bow changes keep the original attack: in continuous playing, where the
  // finger or string changes with the bow, a shorter ramp sends clearly more
  // notes to the octave. So do flageolets, which gain nothing overall.
  if (s.touch || s.reversal) return { rampS: RAMP_S, bite: BITE_GENTLE };
  const beta = (1 - s.bowPos) / Math.max(0.01, 1 - s.node);
  // what the string feels is acceleration per unit force, so a fast or light
  // stroke gives back some of the speed-up (never past RAMP_S)
  const strain = Math.max(1, (s.speed / KEY_BOW_SPEED) * (REF_FORCE / Math.max(0.01, s.force)));
  const ramp = RAMP_S * (RAMP_BETA / Math.max(0.01, beta)) ** 2 * strain;
  return {
    rampS: Math.min(RAMP_S, Math.max(RAMP_MIN_S, ramp)),
    bite: BITE,
  };
}

/** Fraction of full bow speed `strokeTime` seconds into the stroke. */
export function keyRamp(strokeTime: number, attack: KeyAttack): number {
  return Math.min(1, strokeTime / attack.rampS);
}

/** Bow-force multiplier `biteTime` seconds after the stroke (re)articulated. */
export function keyBite(biteTime: number, attack: KeyAttack): number {
  return 1 + attack.bite * Math.max(0, 1 - biteTime / KEY_BITE_S);
}
