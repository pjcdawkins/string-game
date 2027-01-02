/**
 * Light "magnetic" snapping of the stopping finger onto the fingerboard
 * guides' scale, or (in Touch mode) onto the natural-harmonic nodes. The snap
 * is a continuous, monotonic remap of the finger position: exactly on a scale
 * degree it locks in, at the edge of a degree's capture window it leaves the
 * finger untouched, and in between it pulls progressively harder the closer
 * the finger gets — so glissandi still sweep the whole string, they just
 * linger on the notes.
 *
 * The scale itself (rooted on the open string; meantone major/minor, 12-EDO
 * chromatic) lives in ../guides.ts, shared with the drawn guide lines so a
 * guide and its snap target can never drift apart. The snap does outrun the
 * guides, though: they stop at the fingerboard's end, while the snap targets
 * carry on as far as the string can be stopped.
 */
import { LEFT_PRESSURE } from "../player/player";
import { state } from "../state";
import { scaleTargets } from "../guides";
import { ALL_NODES_TO, HARMONIC_NODES } from "../harmonics";

/** Snap targets for Touch mode: the natural-harmonic nodes (from HARMONIC_NODES,
 * the very set the node markers draw) up to the 8th harmonic. Nearer the ends, where
 * the higher ones crowd together, the finger stays where it is put. They are fingertip centres, over the whole
 * string from the nut toward the bridge. A light touch damps the string
 * under the *middle* of the finger (unlike a firm press, which stops it at
 * the patch's bridge-side edge), so the centre aims dead on the node — a
 * finger snapped onto a marker dot sounds its flageolet. */
const NODE_TARGETS = HARMONIC_NODES.filter(({ n }) => n <= ALL_NODES_TO).map(({ p }) => p);

export function nodeTargets(): number[] {
  return NODE_TARGETS;
}

// The magnet has two strengths, because placing a finger and sliding it want
// opposite things (see snapFinger): a TAP should land firmly ON the note, so
// it reaches wider and pulls deeper; a GLISSANDO should stay smooth, so it
// reaches a touch less far and pulls gently, lingering on notes without
// dragging on the slide. Each strength is a (window, ease) pair.
//
// Window — widest capture to either side of a target (fraction of the string).
// Near the nut a meantone whole tone spans ~0.105 of the string, so an
// uncapped half-way window would snap almost everything; capping it leaves a
// free-glide stretch between low notes while high positions — where the notes
// crowd closer than the cap — hand over seamlessly at the midpoints.
//
// Ease — residual curve inside the window: offset' = offset·(|offset|/window)^EASE.
// Continuous at the window edge (offset' = offset), zero at the target, and in
// between the finger keeps ~this fraction of its distance; a bigger ease deepens
// the pull toward the note.
const TAP_WINDOW = 0.056; // capped at the note midpoints, so widest in low positions
const TAP_EASE = 2.8; // firm landing: a placed finger settles onto the degree
const GLISS_WINDOW = 0.044;
const GLISS_EASE = 1.7; // gentle: a slide sweeps the string, only lightly lingering

// Neutral defaults for snapPosition (used when no strength is passed, e.g. in
// tests): the mid-point of the two strengths tuned above.
const SNAP_WINDOW_MAX = 0.0495;
const SNAP_EASE = 2.2;

/** Remap a fingertip-centre position by the light snap toward the nearest of
 * `targets` (sorted ascending), with the given capture `window` and `ease`.
 * Positions outside every capture window pass through unchanged. */
export function snapPosition(
  p: number,
  targets: number[],
  window = SNAP_WINDOW_MAX,
  ease = SNAP_EASE
): number {
  if (targets.length === 0) return p;
  // nearest target (they're sorted; the list is small, so scan)
  let i = 0;
  for (let j = 1; j < targets.length; j++) {
    if (Math.abs(targets[j] - p) < Math.abs(targets[i] - p)) i = j;
  }
  const t = targets[i];
  const d = p - t;
  // window: to the halfway point toward the neighbour on this side, capped. Past the last
  // target it is as wide as on its other side, so that it does not pull from afar
  const nb = (d >= 0 ? targets[i + 1] : targets[i - 1]) ?? (d >= 0 ? targets[i - 1] : targets[i + 1]);
  const w = Math.min(window, nb === undefined ? Infinity : Math.abs(nb - t) / 2);
  if (w <= 0 || Math.abs(d) >= w) return p;
  return t + d * Math.pow(Math.abs(d) / w, ease);
}

/** The snap in force for the current left-hand mode: guide snapping under a
 * pressed finger, node snapping for a harmonic touch (each with its own
 * setting), or the identity when the relevant setting is off — including
 * when there are no guides to snap to. `gliss` picks the gentler, smoother
 * magnet used while sliding, over the firmer one used to place (tap) a finger. */
export function snapFinger(p: number, gliss = false): number {
  const window = gliss ? GLISS_WINDOW : TAP_WINDOW;
  const ease = gliss ? GLISS_EASE : TAP_EASE;
  if (state.leftMode === "touch") {
    return state.snapNodes ? snapPosition(p, nodeTargets(), window, ease) : p;
  }
  return state.snap && state.guides !== "off"
    ? snapPosition(p, scaleTargets(state.guides, LEFT_PRESSURE[state.leftMode]), window, ease)
    : p;
}
