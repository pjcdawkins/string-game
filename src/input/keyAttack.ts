/**
 * The attack of a keyboard (arrow-key) bow stroke, as pure functions of time,
 * so the app and the offline attack harness (test/attackHarness.ts) drive the
 * string with literally the same envelope.
 *
 * Speed rises linearly from rest over `rampS` while an extra-heavy bite
 * (shared with the auto-bow; pointer strokes use 0.4) holds the force up, decaying over KEY_BITE_S.
 * This pairing settles on the right pitch ~100% of the time in single strokes;
 * the measurements, and the alternatives that did not earn their place, are in
 * MODEL_NOTES.md ("Attack maps").
 */
export interface KeyAttack {
  /** seconds for the bow to reach full speed */
  rampS: number;
  /** extra bow force at the start of the stroke, as a fraction of the setting */
  bite: number;
}

export const KEY_ATTACK: KeyAttack = { rampS: 0.15, bite: 0.8 };

/** How long the bite takes to decay away (seconds). */
const KEY_BITE_S = 0.25;

/** Fraction of full bow speed `strokeTime` seconds into the stroke. */
export function keyRamp(strokeTime: number, attack: KeyAttack = KEY_ATTACK): number {
  return Math.min(1, strokeTime / attack.rampS);
}

/** Bow-force multiplier `biteTime` seconds after the stroke (re)articulated. */
export function keyBite(biteTime: number, attack: KeyAttack = KEY_ATTACK): number {
  return 1 + attack.bite * Math.max(0, 1 - biteTime / KEY_BITE_S);
}
