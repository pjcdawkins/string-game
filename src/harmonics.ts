import { FINGER_RADIUS, STRINGS, fingerStop } from "./instrument";
import { LEFT_PRESSURE } from "./player/player";
import type { LeftMode } from "./player/player";

/**
 * The natural-harmonic node set, shared by the scene's node markers
 * (scene/scene.ts) and the Touch-mode snap targets (input/snap.ts) so the
 * two can never drift apart: a marker dot and the position the finger snaps
 * to are by construction the same node.
 *
 * Nodes are the interior points k/n (n = 2..8, k coprime to n — a shared
 * factor would repeat a lower harmonic's node) of the vibrating string, i.e.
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

export const HARMONIC_NODES: readonly HarmonicNode[] = (() => {
  const byPos = new Map<number, number>(); // position -> lowest harmonic number
  for (let n = 2; n <= 8; n++) {
    for (let k = 1; k < n; k++) {
      if (gcd(k, n) !== 1) continue;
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

/** Lowest standing mode (2..9) with an *interior* node at p, or 0 if none. */
export function lowestNodeMode(p: number): number {
  for (let n = 2; n <= 9; n++) {
    // nearest node index of mode n; k=0 (nut) and k=n (bridge) are the trivial
    // endpoints, not flageolet nodes — without this guard sin(nπp)→0 as p→0|1
    // gives a false low-harmonic hit when the finger is near either end.
    const k = Math.round(n * p);
    if (k <= 0 || k >= n) continue;
    if (Math.abs(Math.sin(n * Math.PI * p)) < 0.2) return n;
  }
  return 0;
}

/** The pitch a string is held at: open (null), stopped, or for a light touch the
 * harmonic with a node there. 0 where a touch finds no harmonic. */
export function heldFreq(string: number, position: number | null, mode: LeftMode): number {
  const { f0 } = STRINGS[string].spec;
  if (position === null) return f0;
  if (mode === "touch") return f0 * lowestNodeMode(position + FINGER_RADIUS * LEFT_PRESSURE.touch);
  return f0 / (1 - fingerStop(position, LEFT_PRESSURE[mode]));
}
