/** Pluck gesture geometry: pure, so it can be tested without a DOM. */

/** Pluck angle out of the bowing plane for a level pull. Not 0: a real pluck
 * is rarely perfectly level, so even this one leaves a little aftersound. */
export const LEVEL_ANGLE = (15 * Math.PI) / 180;
/** Angle for a pull straight along the string. Short of 90 degrees, where the
 * main direction would get nothing and the note would all but vanish. */
export const STEEPEST_ANGLE = (65 * Math.PI) / 180;

/**
 * Read a held pull, from the contact point to the pointer, in world units:
 * `dx` across the string, `along` it. Its length is the bend (held to
 * `maxBend`, keeping its direction) and its slope is the pluck angle, the
 * screen's one spare direction standing in for lifting the string away from
 * the instrument. There is no dead zone: every slope is heard. Up and down
 * mean the same, since only the size of the angle matters to the sound.
 */
export function readPull(
  dx: number,
  along: number,
  maxBend: number
): { dx: number; along: number; bend: number; angle: number } {
  const length = Math.hypot(dx, along);
  const k = length > maxBend ? maxBend / length : 1;
  const slope = Math.atan2(Math.abs(along), Math.abs(dx)) / (Math.PI / 2);
  return {
    dx: dx * k,
    along: along * k,
    bend: length * k,
    angle: LEVEL_ANGLE + (STEEPEST_ANGLE - LEVEL_ANGLE) * slope,
  };
}
