/** Meshes for the playing implements: bow, plectrum, plucking finger, and the
 * left-hand stopping finger. Drawn in the same flat "vector illustration"
 * style as the instrument (see scene.ts): layered unlit shapes. */
import * as THREE from "three";
import { profile } from "./profile";
import type { InstrumentName } from "../instrument";

function flat(color: number): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide });
}

// Tip plate to adjuster, including the non-playing ends.
export const BOW_LENGTH = 1.5 - (-1.662);

// Playable hair span in the bow's own (unscaled) coordinates: the tip end sits
// at the head's hair mortise, the frog end just past the ferrule. A bow stroke
// sweeps the string's contact point across exactly this range, so these bound
// how far the contact travels (see main.ts / player/player.ts). They are pulled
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
// the worst-case sag (full pressure, mid-hair; a cello's has half, see BOWS), sized to bring the stick's
// underside (y ≈ 0.04 mid-bow) just short of the hair ribbon's top edge
// (y = 0.007) — the camber closes until the hair almost touches the wood.
const FLEX_TIP = -1.56; // support at the head, where the stick outline ends
const FLEX_FROG = 1.26; // support at the frog's front edge
const FLEX_SPAN = FLEX_FROG - FLEX_TIP;
const FLEX_MAX = 0.03;

/** How a cello's bow differs, for its length, from the violin's drawn below. It is 716 mm
 * long to the violin's 740, but some 80 g to 60: a stouter stick, a wider ribbon of hair, a
 * broader head, and a taller, bigger frog with its heel rounded off, where the violin's
 * is square. The weights, lengths and shapes are from makers' and dealers' descriptions; no
 * drawing with measurements was found, so these proportions are by eye, all but the stick's
 * (see MODEL_NOTES.md, "The bows"). */
interface BowDesign {
  /** Everything across the bow: the stick, its clearance over the hair, head and frog. */
  depth: number;
  /** The head, along the bow. */
  head: number;
  /** Where the frog ends, and the radius of its heel. */
  frogEnd: number;
  heel: number;
  eye: number;
  /** How far the stick gives at most, as a share of FLEX_MAX. */
  give: number;
  /** The ribbon of hair in mm, as the string has it (instrument.ts). */
  hair: number;
  /** The stick's diameter in mm at the head and at the frog, of a bow so long (MODEL_NOTES.md, "The bows"). */
  stick: { head: number; frog: number; length: number };
}
const BOWS: Record<InstrumentName, BowDesign> = {
  violin: { depth: 1, head: 1, frogEnd: 1.41, heel: 0, eye: 1, give: 1, hair: 8,
    stick: { head: 5.4, frog: 8.1, length: 740 } },
  cello: { depth: 1.28, head: 1.2, frogEnd: 1.428, heel: 0.042, eye: 1.3, give: 0.5, hair: 10,
    stick: { head: 6.7, frog: 10.3, length: 716 } },
};
const THROAT = -1.5785; // the inside of the head, where it meets the hair

/** How thick the ribbon is (mm). */
const HAIR_THICK = 1;
/** Everything but the hair's own width and the frog's is drawn in this plane, through the middle of the bow. */
const MIDDLE = 0.02;

/** The stick's lean towards the fingerboard, in degrees: with all of the hair on the string, with the usual 0.8, and with hardly any.
 * The violin's is what the model's weight across the hair stands for, and what players were measured to do. The cello's rolls about as far, from
 * where a photograph of a cellist has it (MODEL_NOTES.md, "The hair: drawn as it is played"). */
const LEANS: Record<InstrumentName, [number, number, number]> = { violin: [12, 25, 55], cello: [47, 60, 74] };
/** How far the hair gives in mid-bow at full pressure, in mm. */
const HAIR_GIVES: Record<InstrumentName, number> = { violin: 3.5, cello: 3 };

/** How far the stick leans with this much of the hair on the string, in radians. */
export function stickLean(name: InstrumentName, share: number): number {
  const [flat, usual, edge] = LEANS[name];
  const less = 1 - Math.max(0, 0.8 - share) / 0.8;
  const degrees = share > 0.8 ? usual + ((share - 0.8) / 0.2) * (flat - usual) : usual + (1 - less * less) * (edge - usual);
  return (degrees * Math.PI) / 180;
}

interface Hair {
  mesh: THREE.Mesh;
  name: InstrumentName;
  mm: number; // in the bow's own coordinates
  width: number;
  seenFrom: number; // the angle to straight above the strings
  lean: number; // of the stick now, from straight above its hair
  share: number; // of it on the string, smoothed
  /** See hairOnString. */
  along: number;
  up: number;
  reach: number;
}

/** The strands across the ribbon that are drawn. */
const STRANDS = 10;
const HAIR_ENDS = [-1.587, 1.27];

/** The underside of the stick at rest, in the violin's depth. */
const camber = (x: number): number => 0.04 + 0.019 * (x + 0.16) ** 2;
/** The stick stays at least this far off the hair (mm). */
const CLEARS = 0.5;

interface BowFlex {
  most: number; // how far the stick gives at full pressure, mid-hair
  clearance: (x: number) => number; // from the contact line to the underside of the stick at rest
  strips: { mesh: THREE.Mesh; base: Float32Array; round: Float32Array }[];
  pressure: number; // smoothed applied weight, 0..1
  contact: number; // smoothed contact point, bow-local x
  hair: Hair;
}

/**
 * A bow, lying along x with the hair ribbon through the group origin
 * (y = 0 is the contact line on the string). Frog to the right (+x), tip to
 * the left; the scene mirrors a cello's (see DOWN_BOW). Drawn slim, at the proportions of a real bow, and — like the frog
 * — in profile (side view): a fine tapered stick with a gentle camber that
 * brings it closest to the hair mid-bow, a Tourte swan head whose forward-
 * leaning face drops to an ivory-plated beak at the hair line, a compact
 * ebony frog with a pearl eye and silver ferrule, and a
 * short silver winding and leather thumb grip near the frog. The coordinates are
 * the violin's; a cello's are reshaped from them at the end (see BowDesign).
 *
 * The stick, head and frog are flat, in a plane through the middle of the bow, but the hair and what holds it have a width. `seenAt` is the angle to that
 * plane from which it is seen to begin with (a quarter turn is from its side), and `seenFrom` the part of it that is the viewer's, not the stick's lean.
 * A round stick looks as thick from anywhere, so it is turned to face the viewer.
 */
export function makeBow(name: InstrumentName = "violin", seenAt = Math.PI / 2, seenFrom = 0): THREE.Group {
  const { hair: hairMm, depth, head: headScale, frogEnd, heel: r, eye: eyeScale, give, stick: size } = BOWS[name];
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

  /** A surface across the bow, each station from one edge to the other in all three directions. */
  function sheet(stations: [THREE.Vector3Tuple, THREE.Vector3Tuple][], colors: number[]): THREE.Mesh {
    const mesh = profile(stations.map(() => [0, 0, 0, 0]), colors.map((c, i) => [i / (colors.length - 1), c]));
    const { position } = mesh.geometry.attributes;
    stations.forEach(([from, to], i) => colors.forEach((_, k) => {
      const t = k / (colors.length - 1);
      position.setXYZ(i * colors.length + k, ...(from.map((v, n) => v + t * (to[n] - v)) as THREE.Vector3Tuple));
    }));
    g.add(mesh);
    return mesh;
  }

  type Station = [number, number, number, number];
  const mm = BOW_LENGTH / size.length;
  const width = hairMm * mm;
  const near = MIDDLE + width / 2 + 1.2 * mm; // the side of the frog and of the head's plate, a little wider than the hair

  const wood: [number, number][] = [
    [0, 0x321415], [0.28, 0x732919], [0.66, 0xb94d25],
    [0.78, 0xe68b4d], [1, 0x56201a],
  ];

  /** The stick and all that is round with it, this many times as thick. */
  function shafts(thicker: number): THREE.Mesh[] {
    // Follow the camber for every fitting, including the adjuster. Extra
    // cross-sections at the ends of the leather and button round their edges.
    function section(x: number, padding = 0): Station {
      const y = camber(x);
      const along = Math.min(1, (x - FLEX_TIP) / FLEX_SPAN);
      const diameter = size.head + along * (size.frog - size.head);
      const thickness = ((diameter * BOW_LENGTH) / (size.length * depth)) * thicker;
      return [x, y - padding, x, y + thickness + padding];
    }
    const made: THREE.Mesh[] = [];
    function shaft(stations: Station[], stops: [number, number][]): THREE.Mesh {
      const mesh = profile(stations, stops);
      made.push(mesh);
      return mesh;
    }
    // Sweep the very same wood and highlight around the crest into the head.
    // Each pair runs from the inside of the throat to the outer face.
    const contour: Station[] = [
      [-1.577, 0.006, -1.661, 0.023],
      [-1.578, 0.014, -1.66, 0.03],
      [-1.5785, 0.022, -1.652, 0.029],
      [-1.579, 0.03, -1.645, 0.031],
      [-1.579, 0.039, -1.638, 0.036],
      [-1.579, 0.047, -1.632, 0.045],
      [-1.5785, 0.054, -1.627, 0.058],
      [-1.5775, 0.061, -1.619, 0.084],
      [-1.576, 0.066, -1.616, 0.091],
      [-1.574, 0.07, -1.612, 0.096],
      [-1.571, 0.0735, -1.607, 0.098],
      [-1.568, 0.0757, -1.6, 0.0985],
      [-1.564, 0.077, -1.582, 0.0965],
      section(FLEX_TIP),
    ];
    // The crest rises to meet the stick, as these are for a thinner one.
    const crest = section(FLEX_TIP)[3] - 0.0952;
    for (const edges of contour.slice(0, -1)) {
      edges[3] += crest * THREE.MathUtils.smoothstep(edges[3], 0.03, 0.0965);
    }
    // Interpolate both contours so the crest stays round in close-up.
    const throat = new THREE.SplineCurve(contour.map(([x, y]) => new THREE.Vector2(x, y)));
    const face = new THREE.SplineCurve(contour.map(([, , x, y]) => new THREE.Vector2(x, y)));
    const head: Station[] = [];
    for (let i = 0; i <= 64; i++) {
      const inner = throat.getPoint(i / 64);
      const outer = face.getPoint(i / 64);
      head.push([inner.x, inner.y, outer.x, outer.y]);
    }
    const winding = 1.025;
    const steps = Math.ceil((winding - FLEX_TIP) / 0.035);
    for (let i = 1; i <= steps; i++) {
      head.push(section(FLEX_TIP + (winding - FLEX_TIP) * i / steps));
    }
    // Let the bright reflection fade as the head broadens towards the nose.
    const stick = shaft(head, wood);
    const { position, color } = stick.geometry.attributes;
    const shade = new THREE.Color(0x461916);
    const tint = new THREE.Color();
    for (let i = 0; i < position.count; i++) {
      if (position.getX(i) >= FLEX_TIP) continue;
      const fade = THREE.MathUtils.smoothstep(position.getY(i), 0.018, 0.086);
      tint.fromBufferAttribute(color, i).lerp(shade, (1 - fade) * 0.92);
      color.setXYZ(i, tint.r, tint.g, tint.b);
    }

    shaft([section(winding), section(1.027, 0.001), section(1.1, 0.001),
      section(1.17, 0.001)], silver);
    shaft([
      section(1.17, 0.001), section(1.171, 0.0028), section(1.174, 0.004),
      section(1.182, 0.0046), section(1.245, 0.0046), section(1.255, 0.004),
      section(1.259, 0.0025), section(FLEX_FROG),
    ], [
      [0, 0x09090c], [0.65, 0x48464e], [1, ebony],
    ]);
    shaft([section(FLEX_FROG), section(1.35), section(1.45)], wood);

    // A regular hexagon seen side-on shows three faces in a 1:2:1 ratio.
    // Double the colour stops at the ridges for crisp edges across both rings.
    function facets(lower: number, middle: number, upper: number): [number, number][] {
      return [[0, lower], [0.25, lower], [0.25, middle], [0.75, middle],
        [0.75, upper], [1, upper]];
    }
    const ring = facets(0x77777d, 0xfff7df, 0xbabcc2);
    const core = facets(0x101119, 0x242632, 0x444752);
    const button = 0.0008;
    shaft([section(1.45, button), section(1.463, button)], ring);
    shaft([section(1.463, button), section(1.485, button)], core);
    shaft([section(1.485, button), section(1.497, button)], ring);
    // A narrow planar chamfer leaves a broad, flat end.
    shaft([section(1.497, button), section(1.5, -0.0022)],
      facets(0x56575d, 0xc3bfb1, 0x92949e));

    return made;
  }
  // It is as thick at any angle, so that much of it is turned to face the viewer (`round`: see shape).
  const sticks = shafts(1);
  const twice = shafts(2);
  for (const mesh of sticks) add(mesh, MIDDLE);

  // The frog seats against the stick, with an open U above the ferrule.
  const frog = new THREE.Shape();
  frog.moveTo(1.26, 0.078);
  frog.lineTo(frogEnd, 0.0865);
  // the heel is round in the finished bow, so flatter here by its depth
  frog.lineTo(frogEnd, -0.008 + r / depth);
  frog.quadraticCurveTo(frogEnd, -0.008, frogEnd - r, -0.008);
  frog.lineTo(1.28, -0.008);
  frog.lineTo(1.28, 0.012);
  frog.bezierCurveTo(1.308, 0.012, 1.308, 0.058, 1.28, 0.058);
  frog.lineTo(1.26, 0.058);
  fill(frog, 0x28262b, near);
  // Polished bottom and rear edges keep the ebony legible in dark mode.
  const heel = new THREE.Shape();
  heel.moveTo(1.28, -0.008);
  heel.lineTo(frogEnd - r, -0.008);
  heel.quadraticCurveTo(frogEnd, -0.008, frogEnd, -0.008 + r / depth);
  heel.lineTo(frogEnd, 0.0865);
  heel.lineTo(frogEnd - 0.004, 0.086);
  heel.lineTo(frogEnd - 0.005, -0.004 + r / depth);
  heel.quadraticCurveTo(frogEnd - 0.005, -0.004, frogEnd - 0.005 - r, -0.004);
  heel.lineTo(1.28, -0.005);
  fill(heel, 0x675a51, near + 0.001);
  band(1.255, 1.284, -0.009, 0.013, silver, near + 0.002);
  const eyes: THREE.Mesh[] = [];
  for (const [radius, color, z] of [[0.016, 0x79706a, near + 0.002], [0.012, 0xfff4d9, near + 0.003]]) {
    const eye = new THREE.Mesh(new THREE.CircleGeometry(radius * eyeScale, 32), flat(color));
    eye.position.set((1.3 + frogEnd) / 2, 0.038 * depth, z);
    eyes.push(eye);
    g.add(eye);
  }
  if (depth !== 1) {
    for (const mesh of [...g.children, ...twice] as THREE.Mesh[]) {
      if (eyes.includes(mesh)) continue;
      const { position: p } = mesh.geometry.attributes;
      for (let i = 0; i < p.count; i++) {
        const beyond = Math.min(0, p.getX(i) - THROAT);
        p.setXY(i, p.getX(i) + beyond * (headScale - 1), p.getY(i) * depth);
      }
    }
  }

  // What is seen of the bow's width, from above: the ferrule, the frog beside the stick, and the head's cheek, which
  // broadens towards the plate and narrows towards the nose.
  const far = 2 * MIDDLE - near;
  sheet([[[1.255, 0.013 * depth, far], [1.255, 0.013 * depth, near]], [[1.284, 0.013 * depth, far], [1.284, 0.013 * depth, near]]], [0x898992, 0xd9d5cc, 0xfff9e5, 0xb6b5b5]);
  sheet([[[1.26, 0.078 * depth, MIDDLE - 0.006], [1.26, 0.078 * depth, near]], [[frogEnd, 0.0865 * depth, MIDDLE - 0.006], [frogEnd, 0.0865 * depth, near]]], [0x1b191e, 0x454049]);
  const cheek = [0, 0.15, 0.3, 0.45, 0.6, 0.75, 0.88, 0.96, 1].map((t): [THREE.Vector3Tuple, THREE.Vector3Tuple, THREE.Vector3Tuple] => {
    const x = THROAT - t * 0.082 * headScale;
    const edge = (0.009 + 0.017 * t ** 1.6) * depth;
    const z = MIDDLE + (near - MIDDLE) * Math.sqrt(1 - t);
    return [[x, (0.05 - 0.024 * t) * depth, MIDDLE], [x, edge, z], [x, edge - 0.005 * depth, z]];
  });
  sheet(cheek.map(([middle, edge]) => [middle, edge]), [0x461916, 0x5a2018, 0x732919]);
  sheet(cheek.map(([, edge, below]) => [edge, below]), [0xffe7b7, 0xe8cf9c]); // the ivory plate

  // The ribbon, from above and its near edge. Its shape is set in shape(), in three stations: at its ends and at the string.
  const strands = Array.from({ length: STRANDS + 1 }, (_, i) => {
    const tone = new THREE.Color(0xc8a970).lerp(new THREE.Color(0xfffbe6), 0.72 + 0.24 * Math.sin(i * 2.4));
    return tone.getHex();
  });
  const hairMesh = profile([[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]], [...strands, 0xc4a06a, 0x896b4a].map((c) => [0, c]));
  hairMesh.frustumCulled = false; // it is shaped later
  g.add(hairMesh);

  const flex: BowFlex = {
    most: FLEX_MAX * depth * give,
    clearance: (x) => camber(x) * depth,
    strips: sticks.map((mesh, i) => {
      const base = new Float32Array(mesh.geometry.getAttribute("position").array);
      const { position } = twice[i].geometry.attributes;
      return { mesh, base, round: Float32Array.from({ length: position.count }, (_, k) => position.getY(k) - base[k * 3 + 1]) };
    }),
    pressure: 0,
    contact: 0.5 * (BOW_HAIR_TIP + BOW_HAIR_FROG),
    hair: { mesh: hairMesh, name, mm, width, seenFrom, lean: seenAt - seenFrom, share: 0.8, along: 0, up: 0, reach: 0 },
  };
  g.userData.flex = flex;
  shape(flex, flex.contact);
  return g;
}

/** Roll the stick over as this much of the hair is on the string. setBowFlex then draws it. */
export function rollBow(bow: THREE.Group, share: number, dt: number): void {
  const { hair } = bow.userData.flex as BowFlex;
  hair.share += (share - hair.share) * Math.min(1, dt * 18);
  hair.lean = stickLean(hair.name, hair.share);
}

/** From the bow's origin to the middle of the hair that touches the string, with the stick leaning as it does: along the strings, towards
 * the nut, and away from them. `reach` is from there to where the hair's other edge is seen, towards the bridge. In the bow's own coordinates. */
export function hairOnString(bow: THREE.Group): { lean: number; along: number; up: number; reach: number } {
  const { hair: { lean, along, up, reach } } = bow.userData.flex as BowFlex;
  return { lean, along, up, reach };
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
  if (flex.pressure < 1e-3) flex.pressure = 0;
  shape(flex, contactX);
}

/** Draw the stick and the hair as they are now, with the string at `contactX`. */
function shape(flex: BowFlex, contactX: number): void {
  const { hair } = flex;
  const L = FLEX_SPAN;
  const a = Math.min(Math.max(flex.contact - FLEX_TIP, 0.02 * L), 0.98 * L); // load, from the head support
  const b = L - a;
  // point-load deflection of a simply supported beam, normalised by the
  // mid-span case's maximum (L³/48) so FLEX_MAX is the worst-case sag
  const amp = (flex.most * flex.pressure * 48) / (L * L * L);
  const sag = (x: number): number => {
    const u = Math.min(Math.max(x - FLEX_TIP, 0), L);
    return u <= a
      ? (amp * b * u * (L * L - b * b - u * u)) / (6 * L)
      : (amp * a * (L - u) * (L * L - a * a - (L - u) * (L - u))) / (6 * L);
  };
  // Each hair is a string of its own, stretched from the head to the frog and bent only where it meets the played one. That
  // pushes those it touches, from the edge on the fingerboard's side, level with one another; the others stay up, on the slope.
  const { lean, share, width, mm } = hair;
  const [sin, cos] = [Math.sin(lean), Math.cos(lean)];
  const [tip, frog] = HAIR_ENDS;
  const at = Math.min(Math.max(contactX, tip + 0.01), frog - 0.01);
  const part = (at - tip) / (frog - tip);
  const on = THREE.MathUtils.smoothstep(flex.pressure, 0, 0.03);
  const pressed = HAIR_GIVES[hair.name] * mm * flex.pressure * 4 * part * (1 - part);
  // Together they close the gap by as much as the stick would alone, so it does the rest, and never comes down onto the hair, whose
  // highest strand is the one at the fingerboard's edge. What is round faces the viewer.
  const closes = sag(at);
  const highest = HAIR_THICK * mm + (pressed + on * share * width * sin) * cos;
  const rest = closes > 0 ? Math.max(0, Math.min(closes - pressed * cos, flex.clearance(at) - highest - CLEARS * mm)) / closes : 0;
  const seenAt = lean + hair.seenFrom;
  const [faces, turns] = [Math.sin(seenAt), Math.cos(seenAt)];
  for (const { mesh, base, round } of flex.strips) {
    const pos = mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      pos.setY(i, base[i * 3 + 1] - (1 - faces) * round[i] - rest * sag(base[i * 3]));
      pos.setZ(i, -turns * round[i]);
    }
    pos.needsUpdate = true;
  }

  const edge = MIDDLE - width / 2;
  const bent = (x: number): [number, number] => {
    const up = pressed + on * Math.max(0, share * width - x) * sin; // straight away from the string
    return [up * cos, up * sin];
  };
  const pos = hair.mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
  const n = STRANDS + 3; // the strands, and the near edge's top and bottom
  for (let i = 0; i < n; i++) {
    const x = (Math.min(i, STRANDS) / STRANDS) * width;
    const y = i === n - 1 ? 0 : HAIR_THICK * mm;
    const [dy, dz] = bent(x);
    pos.setXYZ(i, tip, y, edge + x);
    pos.setXYZ(n + i, at, y + dy, edge + x + dz);
    pos.setXYZ(2 * n + i, frog, y, edge + x);
  }
  pos.needsUpdate = true;
  const middle = (share * width) / 2;
  const [dy, dz] = bent(middle);
  const z = edge + middle + dz;
  const face = (HAIR_THICK * mm) / 2; // what shows of it is from the top of one edge to the foot of the other
  hair.along = (face + dy) * sin - z * cos;
  hair.up = dy * cos + z * sin;
  const [edgeY, edgeZ] = bent(width);
  const over = edge + width + edgeZ;
  hair.reach = hair.along - (edgeY * sin - over * cos) - (edgeY * cos + over * sin - hair.up) * Math.tan(hair.seenFrom);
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
  /** On the other string of a double stop; made when there first is one. */
  secondFinger?: THREE.Group;
  /** Left down on strings without the bow; made as they are needed. */
  keptFingers: THREE.Group[];
}

export function makeTools(parent: THREE.Group, bow: THREE.Group): ToolSet {
  const pick = makePlectrum();
  const rightFinger = makeFinger();
  const leftFinger = makeFinger();
  for (const t of [bow, pick, rightFinger, leftFinger]) {
    t.visible = false;
    parent.add(t);
  }
  return { bow, pick, rightFinger, leftFinger, keptFingers: [] };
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
