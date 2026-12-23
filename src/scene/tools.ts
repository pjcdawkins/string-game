/** Meshes for the playing implements: bow, plectrum, plucking finger, and the
 * left-hand stopping finger. Drawn in the same flat "vector illustration"
 * style as the instrument (see scene.ts): layered unlit shapes. */
import * as THREE from "three";
import { profile } from "./profile";

function flat(color: number): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide });
}

// Playable hair span in the bow's own (unscaled) coordinates: the tip end sits
// at the head's hair mortise, the frog end just past the ferrule. A bow stroke
// sweeps the string's contact point across exactly this range, so these bound
// how far the contact travels (see main.ts / interactions.ts). They are pulled
// a touch inside the drawn hair ribbon so the contact sits on hair, not on the
// head wood or the ferrule.
export const BOW_HAIR_TIP = -1.5;
export const BOW_HAIR_FROG = 1.22;
export const BOW_HAIR_SPAN = BOW_HAIR_FROG - BOW_HAIR_TIP; // 2.72, the base hair length

// Pressed onto the string, the stick flexes toward the hair (see setBowFlex):
// a simply supported beam — the hair's anchor points at the head and the frog
// hold the stick's ends still — sagging under a point load at the contact.
// That shape is deepest under the contact itself and greatest when the
// contact is mid-hair; near the head or the frog the load sits beside a
// support and the stick barely gives, exactly as on a real bow. FLEX_MAX is
// the worst-case sag (full pressure, mid-hair), sized to bring the stick's
// underside (y ≈ 0.04 mid-bow) just short of the hair ribbon's top edge
// (y = 0.007) — the camber closes until the hair almost touches the wood.
const FLEX_TIP = -1.56; // support at the head, where the stick outline ends
const FLEX_FROG = 1.26; // support at the frog's front edge
const FLEX_SPAN = FLEX_FROG - FLEX_TIP;
const FLEX_MAX = 0.03;

interface BowFlex {
  strips: { mesh: THREE.Mesh; base: Float32Array }[];
  pressure: number; // smoothed applied weight, 0..1
  contact: number; // smoothed contact point, bow-local x
  flexed: boolean; // geometry currently differs from base
}

/**
 * Violin bow, lying along x with the hair ribbon through the group origin
 * (y = 0 is the contact line on the string). Frog to the right (+x), tip to
 * the left. Drawn slim, at the proportions of a real bow, and — like the frog
 * — in profile (side view): a fine tapered stick with a gentle camber that
 * brings it closest to the hair mid-bow, a Tourte swan head whose forward-
 * leaning face drops to an ivory-plated beak at the hair line, a compact
 * ebony frog with a pearl eye and silver ferrule, and a
 * short silver winding and leather thumb grip near the frog. (The whole group
 * is uniformly scaled to size on screen — see SceneView.applyBowScale — so
 * these proportions hold at every size.)
 */
export function makeBow(): THREE.Group {
  const g = new THREE.Group();

  const ebony = 0x141419;
  const silver: [number, number][] = [
    [0, 0x595660], [0.3, 0xb6b5b5], [0.67, 0xfff9e5], [1, 0x898992],
  ];
  function add(mesh: THREE.Mesh, z: number): void {
    mesh.position.z = z;
    g.add(mesh);
  }
  function fill(shape: THREE.Shape, color: number, z: number): void {
    add(new THREE.Mesh(new THREE.ShapeGeometry(shape, 12), flat(color)), z);
  }
  function band(left: number, right: number, bottom: number, top: number,
    stops: [number, number][], z: number): void {
    add(profile([[left, bottom, left, top], [right, bottom, right, top]], stops), z);
  }

  // Straight horsehair, with a warm lower edge against the light theme.
  band(-1.595, 1.27, -0.007, 0.007, [
    [0, 0x896b4a], [0.22, 0xe4c691], [0.62, 0xfffce8], [1, 0xc8ab75],
  ], 0);

  // Sample the stick across its length so even the silver and leather
  // sections follow the local curvature under pressure.
  const sticks: THREE.Mesh[] = [];
  function shaft(start: number, end: number, padding: number, stops: [number, number][]): void {
    const steps = Math.ceil((end - start) / 0.035);
    const stations: [number, number, number, number][] = [];
    for (let i = 0; i <= steps; i++) {
      const x = start + (end - start) * i / steps;
      const y = 0.04 + 0.019 * (x + 0.16) ** 2;
      const thickness = 0.018 + 0.003 * (x - FLEX_TIP);
      stations.push([x, y - padding, x, y + thickness + padding]);
    }
    const mesh = profile(stations, stops);
    sticks.push(mesh);
    add(mesh, 0.02);
  }
  const wood: [number, number][] = [
    [0, 0x321415], [0.28, 0x732919], [0.66, 0xb94d25],
    [0.78, 0xe68b4d], [1, 0x56201a],
  ];
  shaft(FLEX_TIP, 1.025, 0, wood);
  shaft(1.025, 1.17, 0.002, silver);
  shaft(1.17, FLEX_FROG, 0.005, [
    [0, 0x09090c], [0.65, 0x565157], [1, ebony],
  ]);
  shaft(FLEX_FROG, 1.45, 0, wood);

  // Rounded crest, swept nose and a deeply cut, almost vertical throat.
  const head = new THREE.Shape();
  head.moveTo(-1.56, 0.095);
  head.bezierCurveTo(-1.604, 0.099, -1.61, 0.105, -1.619, 0.083);
  head.bezierCurveTo(-1.628, 0.06, -1.633, 0.024, -1.66, 0.03);
  head.lineTo(-1.661, 0.023);
  head.quadraticCurveTo(-1.62, 0.009, -1.577, 0.006);
  head.bezierCurveTo(-1.578, 0.053, -1.58, 0.078, -1.56, 0.077);
  fill(head, 0x612219, 0.021);
  const bevel = new THREE.Shape();
  bevel.moveTo(-1.56, 0.092);
  bevel.quadraticCurveTo(-1.606, 0.099, -1.609, 0.086);
  bevel.lineTo(-1.626, 0.039);
  bevel.quadraticCurveTo(-1.601, 0.081, -1.56, 0.084);
  fill(bevel, 0xb84d27, 0.022);
  const plate = new THREE.Shape();
  plate.moveTo(-1.661, 0.026);
  plate.quadraticCurveTo(-1.618, 0.012, -1.577, 0.009);
  plate.lineTo(-1.577, 0.004);
  plate.quadraticCurveTo(-1.62, 0.006, -1.662, 0.021);
  fill(plate, 0xffe7b7, 0.023);

  // The frog seats against the stick, with an open U above the ferrule.
  const frog = new THREE.Shape();
  frog.moveTo(1.26, 0.082);
  frog.lineTo(1.41, 0.091);
  frog.lineTo(1.41, -0.008);
  frog.lineTo(1.28, -0.008);
  frog.lineTo(1.28, 0.012);
  frog.bezierCurveTo(1.308, 0.012, 1.308, 0.058, 1.28, 0.058);
  frog.lineTo(1.26, 0.058);
  fill(frog, 0x28262b, 0.015);
  // Polished bottom and rear edges keep the ebony legible in dark mode.
  const heel = new THREE.Shape();
  heel.moveTo(1.28, -0.008);
  heel.lineTo(1.41, -0.008);
  heel.lineTo(1.41, 0.088);
  heel.lineTo(1.406, 0.087);
  heel.lineTo(1.405, -0.004);
  heel.lineTo(1.28, -0.005);
  fill(heel, 0x675a51, 0.016);
  band(1.255, 1.284, -0.009, 0.013, silver, 0.025);
  for (const [radius, color, z] of [[0.016, 0x79706a, 0.026], [0.012, 0xfff4d9, 0.027]]) {
    const eye = new THREE.Mesh(new THREE.CircleGeometry(radius, 32), flat(color));
    eye.position.set(1.355, 0.038, z);
    g.add(eye);
  }
  band(1.45, 1.499, 0.088, 0.119, silver, 0.022);
  band(1.463, 1.485, 0.088, 0.119, [[0, ebony], [1, 0x32333b]], 0.023);

  const flex: BowFlex = {
    strips: sticks.map(mesh => ({
      mesh, base: new Float32Array(mesh.geometry.getAttribute("position").array),
    })),
    pressure: 0,
    contact: 0.5 * (BOW_HAIR_TIP + BOW_HAIR_FROG),
    flexed: false,
  };
  g.userData.flex = flex;
  return g;
}

/**
 * Flex the bow's stick under the applied weight (see the FLEX_* notes above).
 * `pressure` is the bow weight as a 0..1 fraction (0 while the bow is off the
 * string), `contactX` the string contact point in the bow's own coordinates,
 * and `dt` drives the easing so a landing or lifting bow settles rather than
 * pops. Only the stick geometry (and the winding/grip riding on it) deforms;
 * the head and frog sit at the supports, where the deflection is zero.
 */
export function setBowFlex(bow: THREE.Group, pressure: number, contactX: number, dt: number): void {
  const flex = bow.userData.flex as BowFlex;
  const target = Math.min(1, Math.max(0, pressure));
  flex.pressure += (target - flex.pressure) * Math.min(1, dt * 12);
  // the contact only tracks while pressing, so a lifting bow relaxes in
  // place instead of sliding its bend toward wherever the ghost hovers next
  if (target > 0.01) flex.contact += (contactX - flex.contact) * Math.min(1, dt * 18);
  if (flex.pressure < 1e-3) {
    if (!flex.flexed) return; // fully relaxed and already drawn that way
    flex.pressure = 0;
  }

  const L = FLEX_SPAN;
  const a = Math.min(Math.max(flex.contact - FLEX_TIP, 0.02 * L), 0.98 * L); // load, from the head support
  const b = L - a;
  // point-load deflection of a simply supported beam, normalised by the
  // mid-span case's maximum (L³/48) so FLEX_MAX is the worst-case sag
  const amp = (FLEX_MAX * flex.pressure * 48) / (L * L * L);
  const sag = (x: number): number => {
    const u = Math.min(Math.max(x - FLEX_TIP, 0), L);
    return u <= a
      ? (amp * b * u * (L * L - b * b - u * u)) / (6 * L)
      : (amp * a * (L - u) * (L * L - a * a - (L - u) * (L - u))) / (6 * L);
  };
  for (const { mesh, base } of flex.strips) {
    const pos = mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      pos.setY(i, base[i * 3 + 1] - sag(base[i * 3]));
    }
    pos.needsUpdate = true;
  }
  flex.flexed = flex.pressure > 0;
}

export function makePlectrum(): THREE.Group {
  const g = new THREE.Group();
  const shape = new THREE.Shape();
  shape.moveTo(0, -0.16);
  shape.quadraticCurveTo(0.13, 0.02, 0.09, 0.14);
  shape.quadraticCurveTo(0, 0.2, -0.09, 0.14);
  shape.quadraticCurveTo(-0.13, 0.02, 0, -0.16);
  const base = new THREE.Mesh(new THREE.ShapeGeometry(shape, 12), flat(0xe08a3c));
  // smaller, lighter copy: a simple two-tone highlight
  const hi = new THREE.Mesh(new THREE.ShapeGeometry(shape, 12), flat(0xf2ab63));
  hi.scale.setScalar(0.62);
  hi.position.set(-0.01, 0.025, 0.01);
  g.add(base, hi);
  return g;
}

/** A finger is shown as a simple flat circle in a neutral yellow (used for
 * both hands), with a thin darker rim for contrast against the string. Kept
 * small — about a fingertip at the drawn instrument's scale — so it covers
 * only its own string lane (the lanes sit just 0.062 apart at the nut, see
 * ./lanes.ts) and the touch can read which string it is stopping. */
export function makeFinger(): THREE.Group {
  const g = new THREE.Group();
  const pad = new THREE.Mesh(new THREE.CircleGeometry(0.055, 32), flat(0xe3c284));
  const rim = new THREE.Mesh(new THREE.RingGeometry(0.055, 0.068, 32), flat(0x93794a));
  rim.position.z = 0.001;
  g.add(pad, rim);
  return g;
}

export interface ToolSet {
  bow: THREE.Group;
  pick: THREE.Group;
  rightFinger: THREE.Group;
  leftFinger: THREE.Group;
}

export function makeTools(parent: THREE.Group): ToolSet {
  const bow = makeBow();
  const pick = makePlectrum();
  const rightFinger = makeFinger();
  const leftFinger = makeFinger();
  for (const t of [bow, pick, rightFinger, leftFinger]) {
    t.visible = false;
    parent.add(t);
  }
  return { bow, pick, rightFinger, leftFinger };
}

/** Fade helper: tools render semi-transparent when hovering, solid when engaged. */
export function setToolOpacity(tool: THREE.Group, opacity: number): void {
  tool.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh) {
      const m = mesh.material as THREE.MeshBasicMaterial;
      m.transparent = opacity < 1;
      m.opacity = opacity;
    }
  });
}
