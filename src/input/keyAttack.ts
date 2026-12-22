/**
 * The attack of a keyboard (arrow-key) bow stroke, as a pure function of time,
 * so the app and the offline attack harness (test/attackHarness.ts) drive the
 * string with literally the same envelope.
 *
 * Speed rises linearly from rest over `rampS` while an extra-heavy bite
 * (`bite`, vs 0.4 for pointer/auto-bow) holds the force up, decaying over
 * KEY_BITE_S. The measurements behind the numbers are in MODEL_NOTES.md.
 */
export interface KeyAttack {
  /** seconds for the bow to reach full speed */
  rampS: number;
  /** extra bow force at the start of the stroke, as a fraction of the setting */
  bite: number;
}

export const KEY_ATTACK: KeyAttack = { rampS: 0.15, bite: 0.8 };

/** How long the bite takes to decay away (seconds). */
export const KEY_BITE_S = 0.25;

/** Fraction of full bow speed `strokeTime` seconds into the stroke. */
export function keyRamp(strokeTime: number, attack: KeyAttack = KEY_ATTACK): number {
  return Math.min(1, strokeTime / attack.rampS);
}

/** Bow-force multiplier `biteTime` seconds after the stroke (re)articulated. */
export function keyBite(biteTime: number, attack: KeyAttack = KEY_ATTACK): number {
  return 1 + attack.bite * Math.max(0, 1 - biteTime / KEY_BITE_S);
}
