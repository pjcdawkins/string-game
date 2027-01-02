import { fingerStop } from "./instrument";
import { LEFT_PRESSURE } from "./player/player";
import type { LeftMode } from "./player/player";

/**
 * The natural-harmonic node set, shared by the scene's node markers
 * (scene/scene.ts) and the Touch-mode snap targets (input/snap.ts) so the
 * two can never drift apart: the finger snaps to the dots of the harmonics up
 * to ALL_NODES_TO. Those above have dots, but lie too close together to snap to.
 *
 * Nodes are the interior points k/n (n = 2..8, k coprime to n — a shared
 * factor would repeat a lower harmonic's node) of the vibrating string, and
 * from the 9th to the 12th harmonic only the outermost two, 1/n and (n-1)/n:
 * the others would crowd out the lower ones between them. They are
 * fractions of nut→bridge for an open string, and of stop→bridge when the
 * markers are drawn relative to a firm stop. The set spans the WHOLE
 * vibrating string, right down toward the bridge — the string can be touched
 * past the fingerboard's end, as it can on a real violin, so the mirrored
 * upper nodes (¾, ⅘, ⅚ …) are as playable as their nut-side twins.
 */
export interface HarmonicNode {
  /** Node position as a fraction of the vibrating length. */
  p: number;
  /** Lowest harmonic number sounding from a touch there. */
  n: number;
}

/** Up to this harmonic all of its nodes are in the set, and the finger snaps to them, */
export const ALL_NODES_TO = 8;
/** and up to this one those nearest the two ends. The string has more, but dots closer together are no help. */
const DOTS_TO = 12;
/** The highest that is looked for under a touch: about as far as a cello's C can be made to speak. */
export const HIGHEST_HARMONIC = 16;

export const HARMONIC_NODES: readonly HarmonicNode[] = (() => {
  const byPos = new Map<number, number>(); // position -> lowest harmonic number
  for (let n = 2; n <= DOTS_TO; n++) {
    for (let k = 1; k < n; k++) {
      if (gcd(k, n) !== 1 || (n > ALL_NODES_TO && k > 1 && k < n - 1)) continue;
      const p = k / n;
      if (!byPos.has(p)) byPos.set(p, n);
    }
  }
  return [...byPos.entries()]
    .sort(([a], [b]) => a - b)
    .map(([p, n]) => ({ p, n }));
})();

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

/** How near to a node counts as on it: the mode's size there, as a share of its largest. Less than
 * sin(pi / HIGHEST_HARMONIC), or a touch on one harmonic's outermost node would be taken for the one below. */
const ON_NODE = 0.19;

/** Lowest standing mode (2 to HIGHEST_HARMONIC) with an *interior* node at p, or 0 if none. */
export function lowestNodeMode(p: number): number {
  for (let n = 2; n <= HIGHEST_HARMONIC; n++) {
    // nearest node index of mode n; k=0 (nut) and k=n (bridge) are the trivial
    // endpoints, not flageolet nodes — without this guard sin(nπp)→0 as p→0|1
    // gives a false low-harmonic hit when the finger is near either end.
    const k = Math.round(n * p);
    if (k <= 0 || k >= n) continue;
    if (Math.abs(Math.sin(n * Math.PI * p)) < ON_NODE) return n;
  }
  return 0;
}

/** The pitch a string tuned to `f0` is held at: open (null), stopped, or for a light touch the
 * harmonic with a node there. 0 where a touch finds no harmonic. */
export function heldFreq(f0: number, position: number | null, mode: LeftMode): number {
  if (position === null) return f0;
  if (mode === "touch") return f0 * lowestNodeMode(fingerStop(position, LEFT_PRESSURE.touch));
  return f0 / (1 - fingerStop(position, LEFT_PRESSURE[mode]));
}
