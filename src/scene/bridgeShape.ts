/**
 * The two bridges, as solids. They are seen from 15 degrees off straight above, so what shows is as much
 * the ledges that face up (the crown, the shoulders, the feet, the floors of the cut-outs) as the front.
 *
 * In mm from the middle of the feet, at the proportions of blanks that fit a full-size instrument, cut down to the
 * height of a fitted bridge (MODEL_NOTES.md, "The bridges and bodies"). The violin's is widest at the top and the
 * cello's, of the Belgian pattern, stands on long legs that spread to its feet.
 */
import * as THREE from "three";
import type { InstrumentName } from "../instrument";

/** A place to go: in a straight line, or along a cubic by its two control points. */
type Step = [number, number] | [number, number, number, number, number, number];

interface BridgeShape {
  /** From the belly to the top of the crown. */
  height: number;
  /** World units to a mm, across and up. The app's cello strings are further apart than real ones, so its bridge is wider. */
  across: number;
  up: number;
  /** Half the width of the crown, where the side begins. */
  crown: number;
  /** From there down the right side to the middle of the arch between the feet. */
  side: Step[];
  /** The right half of the heart, from the foot of its stem round to its lowest point. */
  heart: [[number, number], ...Step[]];
  /** Front to back. The front is upright, and the side towards the fingerboard slopes to it. */
  thick: { feet: number; top: number };
}

const VIOLIN_MM = 3.72 / 328;
const CELLO_MM = 3.72 / 690;

export const BRIDGE_SHAPES: Record<InstrumentName, BridgeShape> = {
  violin: {
    height: 33, across: VIOLIN_MM, up: VIOLIN_MM, crown: 23.7,
    side: [
      [23, 21, 22.3, 15, 21.9, 11.2],
      [21.8, 10.8, 21.6, 10.6, 21.2, 10.6],
      [12.7, 10.6],
      [12.5, 11.4, 12.6, 12.2, 13.2, 13.1], // the hook of the kidney
      [14.5, 12, 17, 12.1, 18.1, 14.2],
      [18.2, 16.2, 16.4, 16.9, 14.4, 16.9],
      [11.4, 16.9, 8.5, 15, 8.4, 12.9],
      [8.4, 10.6, 10.6, 9.7, 13, 9.5],
      [20, 9.3],
      [21.4, 9.2, 21.6, 7.9, 20.9, 7],
      [21.3, 6.4, 21.3, 5.6, 21.1, 4.7],
      [19.2, 5.3, 17.5, 4.9, 17.6, 3.5], // round notch over the foot
      [17.7, 2.2, 19, 1.8, 20.5, 2],
      [20.7, 0],
      [8.3, 0],
      [8.3, 2],
      [11, 2.2, 12.7, 2.5, 12.6, 3.6],
      [12.5, 4.9, 10, 4.9, 8, 5.2],
      [5, 5.7, 2, 6, 0, 6],
    ],
    heart: [
      [0, 19.4], [1.7, 19.4],
      [1.9, 20.6, 0.7, 21, 0.7, 22.3],
      [0.8, 23.6, 2.3, 24.2, 3.9, 24.1],
      [5.7, 24, 6.8, 22.9, 6.6, 21.8],
      [6.2, 19.6, 3, 18.3, 0, 18.3],
    ],
    thick: { feet: 4.5, top: 1.35 },
  },
  cello: {
    height: 92, across: CELLO_MM * 1.25, up: CELLO_MM, crown: 33,
    side: [
      [31.6, 76, 31, 72, 32, 67],
      [33, 63, 34, 60, 33.8, 57],
      [33.4, 52.6, 28.6, 51, 25, 53.3],
      [22.4, 55, 21.4, 56.6, 21.2, 59],
      [23.6, 58.2, 26, 60, 26.2, 62.6], // inside of the kidney
      [26.2, 66, 22.6, 67.4, 19.6, 67.2],
      [15.8, 67, 14, 64.4, 14.2, 61.4],
      [14.6, 57, 19, 53.4, 22, 50.6],
      [25.4, 47.6, 27.6, 44.6, 29.2, 44.2],
      [31, 46.6, 33.4, 47, 35.6, 47.2], // the knee
      [36.4, 44, 35, 40, 35, 34],
      [35, 28],
      [35, 15, 36.6, 9, 46.6, 6],
      [47, 0],
      [18, 0],
      [18.2, 6.4],
      [24, 7.4, 26, 11, 26, 19],
      [26, 34, 16, 48.4, 0, 48.4],
    ],
    heart: [
      [0, 72.4],
      [1.6, 70.9, 5.4, 70.8, 6.2, 72.4],
      [6.2, 74],
      [3.4, 74, 1.2, 75.6, 1.2, 77.4],
      [1.3, 79.2, 3.2, 80.2, 5, 80.1],
      [8.2, 80, 9.7, 77.4, 9.4, 75],
      [8.8, 71, 4.6, 69, 0, 69],
    ],
    thick: { feet: 11, top: 2.6 },
  },
};

/** In world units: how far the strings' plane is over the belly where the bridge stands. */
export const bridgeHeight = (name: InstrumentName): number => BRIDGE_SHAPES[name].height * BRIDGE_SHAPES[name].up;

/** Right half by `steps`, then the same mirrored back. */
function mirrored(from: [number, number], steps: Step[], divisions: number): THREE.Vector2[] {
  const half = new THREE.Path().moveTo(...from);
  for (const s of steps) {
    if (s.length === 2) half.lineTo(...s);
    else half.bezierCurveTo(...s);
  }
  const right = half.getPoints(divisions);
  return [...right, ...right.slice(1, -1).reverse().map((p) => new THREE.Vector2(-p.x, p.y))];
}

export interface BridgeContours {
  /** The front, clockwise from the middle of the crown, and the heart: across, and up from the belly, in world units. */
  outline: THREE.Vector2[];
  heart: THREE.Vector2[];
  /** Front to back at a height. */
  thickness: (up: number) => number;
}

/** `drop` is how far the crown is below its peak at a place across it. */
export function bridgeContours(name: InstrumentName, drop: (x: number) => number): BridgeContours {
  const { height, across, up, crown, side, heart, thick } = BRIDGE_SHAPES[name];
  const scale = (p: THREE.Vector2): THREE.Vector2 => new THREE.Vector2(p.x * across, p.y * up);
  const top: Step[] = [];
  for (let i = 1; i <= 12; i++) {
    const x = (crown * i) / 12;
    top.push([x, height + drop(x * across) / up]);
  }
  return {
    outline: mirrored([0, height], [...top, ...side], 14).map(scale),
    heart: mirrored(heart[0], heart.slice(1), 8).map(scale),
    thickness: (y) => up * (thick.feet + ((thick.top - thick.feet) * y) / (height * up)),
  };
}

/** Maple as the light falls on it from the upper left. */
const MAPLE = { crown: 0xf7e6c2, face: [0xe6c796, 0xc99b64], ledge: 0xf4deb4, side: [0xe0bd8b, 0xa9784a], floor: [0x8a5a32, 0x3f2412] };

/** The front and every ledge that goes back from it, standing in the x-y plane with its feet at y = 0 and z = 0 in front. */
export function buildBridgeMesh({ outline, heart, thickness }: BridgeContours): THREE.Mesh {
  const positions: number[] = [];
  const colors: number[] = [];
  const c = new THREE.Color();
  const put = (x: number, y: number, z: number, color: THREE.Color): void => {
    positions.push(x, y, z);
    colors.push(color.r, color.g, color.b);
  };
  const height = Math.max(...outline.map((p) => p.y));
  const [hi, lo] = MAPLE.face.map((h) => new THREE.Color(h));
  const all = [...outline, ...heart];
  const face = (p: THREE.Vector2): THREE.Color => c.lerpColors(lo, hi, p.y / height);
  for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(outline, [heart])) {
    for (const p of [all[i], all[j], all[k]]) put(p.x, p.y, 0, face(p));
  }
  const crown = new THREE.Color(MAPLE.crown);
  const ledge = new THREE.Color(MAPLE.ledge);
  const [left, right] = MAPLE.side.map((h) => new THREE.Color(h));
  const [lip, deep] = MAPLE.floor.map((h) => new THREE.Color(h));
  const walls = (loop: THREE.Vector2[], hole: boolean): void => {
    const way = THREE.ShapeUtils.isClockWise(loop) === hole ? 1 : -1;
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i], b = loop[(i + 1) % loop.length];
      const length = a.distanceTo(b);
      if (length < 1e-7) continue;
      // which way out of the wood
      const nx = (way * (b.y - a.y)) / length, ny = (-way * (b.x - a.x)) / length;
      if (ny < -0.2) continue; // faces down, away from the viewer
      // close under another part of the bridge it is in shadow: the floor of a cut-out
      const gap = hole ? 0 : clearance(outline, (a.x + b.x) / 2, Math.max(a.y, b.y) + 1e-4) / (2.5 * thickness(a.y));
      const shadow = 1 - THREE.MathUtils.smoothstep(gap, 0.3, 1);
      const front = new THREE.Color().copy(nx < 0 ? left : right)
        .lerp(a.y > height * 0.7 ? crown : ledge, Math.max(0, ny) ** 1.5);
      const back = front.clone().lerp(lo, 0.25).lerp(deep, shadow);
      front.lerp(lip, shadow);
      const A = -thickness(a.y), B = -thickness(b.y);
      put(a.x, a.y, 0, front); put(b.x, b.y, 0, front); put(b.x, b.y, B, back);
      put(a.x, a.y, 0, front); put(b.x, b.y, B, back); put(a.x, a.y, A, back);
    }
  };
  walls(outline, false);
  walls(heart, true);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }));
}

/** How far up it is from a point to the next wood. */
function clearance(loop: THREE.Vector2[], x: number, y: number): number {
  let nearest = Infinity;
  loop.forEach((a, i) => {
    const b = loop[(i + 1) % loop.length];
    if (a.x > x === b.x > x) return;
    const up = a.y + ((x - a.x) * (b.y - a.y)) / (b.x - a.x) - y;
    if (up > 0) nearest = Math.min(nearest, up);
  });
  return nearest;
}
