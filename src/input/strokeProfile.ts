/**
 * How bow speed evolves through one automatic stroke.
 *
 * Violinists do not draw the bow at a constant speed. Motion capture (the
 * figure in https://www.virtu.is/p/simulated-violin, speed divided by the
 * stroke's mean) shows a shape that depends on how long the stroke lasts:
 * short ones are a single swell peaking about two thirds through; longer ones
 * settle to a steady speed and then surge into the bow change. The curves
 * below are read off that plot, blended by duration.
 *
 * Pure functions, so the shape can be tested away from the input layer.
 */

/** Fastest the bow may gather speed from rest: seconds per unit of (speed /
 * stroke mean). Accelerating harder than this risks kicking the string into
 * the wrong regime (see MODEL_NOTES.md), whatever the measured curves do. */
export const EDGE_S = 0.09;
/** ...but no more of the stroke than this, or the shortest would be all edge. */
const EDGE_MAX_SHARE = 0.15;

type Curve = readonly (readonly [x: number, speed: number])[];

const SHORT: Curve = [
  [0, 0], [0.05, 0.39], [0.15, 0.77], [0.3, 1.01], [0.45, 1.18], [0.6, 1.41],
  [0.675, 1.45], [0.8, 1.32], [0.9, 0.88], [1, 0],
];
const MEDIUM: Curve = [
  [0, 0], [0.05, 0.63], [0.15, 0.78], [0.28, 0.95], [0.45, 1.0], [0.6, 1.04],
  [0.8, 1.24], [0.9, 1.42], [0.95, 1.11], [1, 0],
];
const LONG: Curve = [
  [0, 0], [0.05, 0.75], [0.15, 0.97], [0.27, 1.05], [0.4, 0.97], [0.5, 0.97],
  [0.6, 0.97], [0.7, 0.83], [0.8, 0.94], [0.88, 1.25], [0.95, 1.6], [1, 0],
];

/** The duration (s) each curve stands for: the middle of its measured band. */
const CLASSES = [
  { at: 0.25, curve: SHORT },
  { at: 0.6, curve: MEDIUM },
  { at: 1.5, curve: LONG },
] as const;

/** Longest stroke (s) the measurements cover. */
const MEASURED_MAX_S = 2.5;

/** Monotone cubic (Fritsch–Carlson) through the knots: smooth, no overshoot. */
function evalCurve(c: Curve, x: number): number {
  let i = 0;
  while (i < c.length - 2 && x > c[i + 1][0]) i++;
  const secant = (k: number): number => (c[k + 1][1] - c[k][1]) / (c[k + 1][0] - c[k][0]);
  const slope = (k: number): number => {
    if (k === 0) return secant(0);
    if (k === c.length - 1) return secant(k - 1);
    const a = secant(k - 1);
    const b = secant(k);
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  };
  const h = c[i + 1][0] - c[i][0];
  const t = (x - c[i][0]) / h;
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    c[i][1] * (2 * t3 - 3 * t2 + 1) +
    slope(i) * h * (t3 - 2 * t2 + t) +
    c[i + 1][1] * (3 * t2 - 2 * t3) +
    slope(i + 1) * h * (t3 - t2)
  );
}

/** Shape before normalisation, `u` in 0..1 through a stroke of `duration` s. */
function rawShape(u: number, duration: number): number {
  const t = u * duration;
  const left = duration - t;
  // Beyond the measured range the opening and the surge keep their length in
  // seconds and only the steady middle stretches, rather than a long slow bow
  // spending several seconds accelerating into its change.
  const ref = Math.min(duration, MEASURED_MAX_S);
  const x = t < ref / 2 ? t / ref : left < ref / 2 ? 1 - left / ref : 0.5;

  let speed: number;
  const [s, m, l] = CLASSES;
  if (duration <= s.at) speed = evalCurve(s.curve, x);
  else if (duration >= l.at) speed = evalCurve(l.curve, x);
  else {
    const [a, b] = duration < m.at ? [s, m] : [m, l];
    const w = Math.log(duration / a.at) / Math.log(b.at / a.at);
    speed = (1 - w) * evalCurve(a.curve, x) + w * evalCurve(b.curve, x);
  }
  const edge = Math.min(EDGE_S, EDGE_MAX_SHARE * duration);
  return Math.max(0, Math.min(speed, t / edge));
}

const MEAN_STEPS = 2000;
let meanFor = -1;
let mean = 1;

/** Bow speed as a multiple of the stroke's mean, `u` (0..1) of the way through
 * a stroke lasting `duration` seconds. Zero at both ends; averages 1. */
export function strokeSpeed(u: number, duration: number): number {
  if (duration !== meanFor) {
    let sum = 0;
    for (let i = 0; i < MEAN_STEPS; i++) sum += rawShape((i + 0.5) / MEAN_STEPS, duration);
    mean = sum / MEAN_STEPS;
    meanFor = duration;
  }
  return rawShape(Math.min(1, Math.max(0, u)), duration) / mean;
}
