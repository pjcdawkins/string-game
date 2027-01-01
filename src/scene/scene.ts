/**
 * Three.js scene: four strings stretched vertically across the whole
 * viewport (G, D, A, E left to right, or C, G, D, A — lanes IV..I, see ./lanes.ts), nut at
 * the top, bridge at the bottom, fingerboard behind the upper part. The
 * selected string is a live VisualString drawn at full contrast over the
 * three faint idle ones.
 * Provides the screen<->string mapping used by the input layer
 * (the camera's own projection of the strings' plane, so it is exact).
 *
 * The instrument is drawn as a flat "vector illustration": layered
 * ShapeGeometry fills with crisp Line2 outlines, no lights and no lit
 * materials — deterministic on every GPU, cheap to render, and it reads
 * cleanly on both the light and dark themes (see ./theme.ts). The only
 * texture is a small canvas-generated varnish gradient baked onto the top
 * plate. The body proportions follow the Le Brun Stradivarius of 1712.
 * A cello is drawn with its strings to the same length and spacing, so that
 * both play alike; its body, bridge and bow are its own (see LOOKS).
 */
import * as THREE from "three";
import { profile } from "./profile";
import { Line2 } from "three/examples/jsm/lines/Line2.js";
import { LineGeometry } from "three/examples/jsm/lines/LineGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { VisualString } from "./visualString";
import { hairOnString, makeBow, makeTools, stickLean, ToolSet, BOW_LENGTH } from "./tools";
import { BOW_MAX, DOWN_BOW, FINGERBOARD_END, FINGER_RADIUS, STRINGS_OF } from "../instrument";
import type { InstrumentName } from "../instrument";
import { bowRoll } from "../bridge";
import { GuideMode, state } from "../state";
import { guidePositions } from "../guides";
import { HARMONIC_NODES } from "../harmonics";
import { laneX, N_LANES, LANE_LINEWIDTH, CELLO_LINEWIDTH } from "./lanes";
import { currentTheme, onThemeChange, SceneTheme } from "./theme";
import { Stars } from "./stars";
import { FHOLE_OUTLINE } from "./fholeOutline";

export const STRING_TOP = 2.1;
// the bottom end leaves room below for the bridge (and a glimpse of the
// belly) to stay visible above the bottom control panel, so you can see how
// close to it you bow
export const STRING_BOT = -1.62;
export const STRING_LEN = STRING_TOP - STRING_BOT;
// The fingerboard below the strings' plane: at the nut and at its end, some 4 mm; how much it is curved
// (1 / twice its radius, 42 mm), and how thick it is at the edges, 5.5 mm.
const BOARD_Z = { nut: -0.03, end: -0.05 };
const BOARD_CURVE = 1.06;
const BOARD_THICK = 0.062;

// Fingerboard footprint, shared by the board fill and the guide lines ruled
// across it. Widths follow the reference photograph: ≈24 mm across at the
// nut and ≈42 mm at the bridge end (1 world unit ≈ 88 mm), so the board
// reads as slim as the real one against the body.
const NUT_HEIGHT = 0.05;
const BOARD_TOP_Y = STRING_TOP + NUT_HEIGHT;
const BOARD_HALF_W_TOP = 0.137;
const BOARD_HALF_W_END = 0.24;

// Guide lines (☰ menu "Guides"): subtle fret-like markers on the board only,
// visual analogues of a learner's finger tapes. Light gray, faint enough to
// sit in the default view without shouting — the ebony stays ebony. Lines
// falling on notes that would be BLACK keys on a piano are drawn lighter
// (GUIDE_BLACK_FRACTION of the contrast), so the "white" notes read a touch
// more clearly — which black/white a degree is depends on the open string, so
// the geometry rebuilds when the string changes as well as the mode.
const GUIDE_COLOR = 0xbdbdbd;
const GUIDE_OPACITY = 0.3;
const GUIDE_BLACK_FRACTION = 0.6;
const GUIDE_OPACITY_BLACK = GUIDE_OPACITY * GUIDE_BLACK_FRACTION;
const GUIDE_FADE_S = 0.15; // how long the lines take to come or go with the left hand
// Pitch classes (semitones from C) that are black keys on a piano.
const BLACK_PITCH_CLASSES = new Set([1, 3, 6, 8, 10]);

// Sympathetic-resonance shimmer: an idle string that is ringing — driven
// sympathetically through the shared bridge, or still decaying after the
// player left it — draws slightly whiter than the idle gray (in both themes:
// the strings lie over the ebony board and amber plate, never the page
// background — see resonantString in ./theme.ts), the contrast in
// proportion to its live amplitude. Deliberately subtle: even a
// full bloom stays well below the played string, which keeps the wave
// visualisation and the blue glow to itself. The amplitude scale comes from
// the audio model (StringSim.amplitude()): a strong open-string unison ring
// measures ≈0.03, and non-coincident strings ≈0.001 for a moderate stroke
// (≈0.003 for the hardest) — the floor sits above that, so bowing leaves
// those neighbours dark while a genuine coincidence clearly blooms.
const SYMP_AMP_FLOOR = 0.006;
const SYMP_AMP_FULL = 0.03;
// at full bloom: how far the colour shifts toward the resonant tint, and how
// much opacity is added on top of the theme's idle value
const SYMP_COLOR_MIX = 0.8;
const SYMP_OPACITY_BOOST = 0.35;
// smoothing rate (per second) toward the target shimmer — fast enough to
// follow a bloom, slow enough not to flicker with the 512-sample meter
const SYMP_SMOOTH = 8;

// Matches the phone control layout in style.css.
const SMALL_SCREEN_MAX = 600;

// The body is drawn in true proportions; the viewport simply crops the lower bout.
//
// The picture is seen from the bridge's end, at this angle to straight above the strings: a violin
// as by its player, whose eye is over the bridge, and a cello as by a listener straight in front,
// as it leans back to some 75 degrees to the ground. So the bridge stands up, and the bow slants
// as it rolls from string to string. The strings lie in the plane z = 0, which the pointer is
// mapped to exactly; heights above the belly are true to scale, but the strings' own curve is left out.
const TILT = (15 * Math.PI) / 180;
/** A bow, leaning as it usually does, for where the strings are seen from (MODEL_NOTES.md, "The bows"). */
const bowFor = (name: InstrumentName): THREE.Group => makeBow(name, TILT + stickLean(name, 0.8), TILT);
/** How thick the edge of the bridge is that the strings cross: 1.4 mm on a violin. */
const BRIDGE_EDGE = 0.016;
// The bridge's natural break point sits at STRING_BOT (s = 1), which lands its
// base below the f-hole lower eyes. Lift the whole bridge (and its break line)
// to keep it clear of the bottom controls. Purely visual: STRING_BOT and the
// s<->y mapping are untouched (fingering and pitch are unaffected); the string
// breaks over the lifted bridge and the afterlength runs on to the tail. The
// rise puts its top where the bow's travel ends (BOW_MAX), so the hair meets
// the top of the bridge. Rounding drops the float error: it is 0.082.
export const BRIDGE_RISE = Number(((1 - BOW_MAX) * STRING_LEN).toFixed(9));
/** World y of the bridge. */
const BRIDGE_Y = STRING_BOT + BRIDGE_RISE;
/** In the bridge's own drawing, how high its crown is over the strings' plane at its peak. */
const CROWN_PEAK = -0.015;

/** How far the crown of the bridge is below its peak at a lateral offset `x`: the curve drawn in buildBridge(). */
function crownDrop(x: number): number {
  const t = (x / 0.235 + 1) / 2; // parameter along the quadratic
  return -0.055 + 2 * t * (1 - t) * 0.11;
}

/** World y where a string at lateral offset `x` seems to break over the bridge: as the outer ones
 * break lower, and the strings are drawn in one plane, a little nearer the viewer. */
function bridgeBreakY(x: number): number {
  return BRIDGE_Y + crownDrop(x) * Math.tan(TILT);
}
const BODY_LEN = 3.9; // outline design length (see OUTLINE_HALF)
const BRIDGE_AT = 0.54; // bridge at 54% of the body, as measured on the photo
const BODY_TOP_S = 0.4; // body top edge at 40% of the string, as on a violin
const PURFLING_INSET = 0.048; // purfling inset from the outline, design units

// Afterlength: below the bridge the strings fan in again toward the
// tailpiece, which hangs below both camera frames. The lines run off-screen
// aimed at it. TAIL_GAP is the lane spacing at the lines' (off-screen) end:
// the nut spacing, since the strings never sit closer together than at the
// nut — everything visible stays wider than that.
const TAIL_Y = STRING_BOT - 1.12;
const TAIL_Z = -0.3; // the strings come down to it
const TAIL_GAP = 0.062;

function tailX(idx: number): number {
  return (idx - 1.5) * TAIL_GAP;
}

// instrument palette: wood tones shared by both themes, matched to the
// golden-amber varnish of the Le Brun Strad reference.
const WOOD = {
  edge: 0x40170b, // dark outline around the top plate
  rim: 0xffbd58, // the rounded edge overhang catching the light
  purfling: 0x461803,
  fhole: 0x120a04,
  board: 0x100e11, // ebony fingerboard
  boardEnd: 0x2c2527,
  nut: 0x2a221b, // ebony like the board, only just distinguishable
  nutEdge: 0x554738, // faint warm line where the string breaks over it
  bridgeTop: 0xf3e3bd, // the bridge's top edge, which the strings cross
  bridgeLine: 0x6b4826,
  bridgeHi: 0xe8caa0, // maple, crown of the bridge…
  bridgeLo: 0xd0a878, // …shading down to its feet
};

// varnish gradient (baked into the plate texture): centre out to the edges
type Stops = [number, string][];
const VIOLIN_VARNISH: Stops = [
  [0, "#da8327"],
  [0.42, "#c96618"],
  [0.74, "#aa430e"],
  [1, "#69200b"],
];
// a redder brown
const CELLO_VARNISH: Stops = [
  [0, "#c0661f"],
  [0.42, "#a94a17"],
  [0.74, "#87300f"],
  [1, "#4f170a"],
];

/** What sets one instrument's picture apart from the other's. */
interface Look {
  outline: number[][];
  varnish: Stops;
  /** The bridge's legs, as a multiple of the violin's. */
  legs: number;
  /** Lengths in mm of the bow and of the string, which sets the scale. */
  bow: number;
  string: number;
  lineWidths: number[];
}

export class SceneView {
  readonly renderer: THREE.WebGLRenderer;
  readonly camera: THREE.PerspectiveCamera;
  readonly scene = new THREE.Scene();
  readonly instrument = new THREE.Group();
  // Behind everything that moves, and drawn first: the body, bridge and board. A bow rolled over
  // an outer string would dip into the belly where the real one has the curve of the strings.
  private readonly behind = new THREE.Scene();
  private readonly furniture = new THREE.Group();
  readonly visual: VisualString;
  readonly tools: ToolSet;

  // A 740 mm violin bow alongside a 328 mm nut-to-bridge span. Both are in the
  // same camera frame, even when the bow extends past the viewport edges. A
  // cello's is hardly longer than its strings, so it is drawn far smaller.
  bowMeshScale = 0;
  private instrumentName: InstrumentName | null = null;
  private bodies: Partial<Record<InstrumentName, THREE.Group>> = {}; // and bridges, as drawn so far
  private bows: Partial<Record<InstrumentName, THREE.Group>> = {};
  private lineWidths = LANE_LINEWIDTH;

  private nodeMarkers = new THREE.Group();
  // fret-like guide lines across the board: 1-px hairlines (LineBasicMaterial
  // ignores linewidth everywhere that matters). Two draw calls — the "white"
  // notes at full contrast and the "black" notes lighter (see GUIDE_* above);
  // a single LineSegments can't vary opacity per line.
  private guideLinesWhite = guideLineSegments(GUIDE_OPACITY);
  private guideLinesBlack = guideLineSegments(GUIDE_OPACITY_BLACK);
  private guideMode: GuideMode | null = null;
  private guideLevel = 0; // 0 hidden … 1 shown (see fadeGuides)
  private guideStringIdx = -1;
  private guidePressure = 1;
  private fingerContact: THREE.Mesh;
  private fatLineMats: LineMaterial[] = [];
  // the four strings at rest, one per lane; the selected lane's idle line is
  // hidden and the live VisualString vibrates over the others in its place
  private idleStrings: Line2[] = [];
  private idleStringMats: LineMaterial[] = [];
  // smoothed sympathetic shimmer per lane (0 = idle gray, 1 = full bloom)
  private sympMix = [0, 0, 0, 0];
  private theme: SceneTheme = currentTheme();
  readonly stars: Stars;
  private idleColor = new THREE.Color();
  private resonantColor = new THREE.Color();
  private afterLength!: Line2; // the selected string below the bridge
  private activeString = -1;
  // the other string of a double stop, drawn like the selected one; made when
  // there first is one
  private second: { index: number; visual: VisualString; afterLength: Line2 } | null = null;
  private secondOn = false;

  // cached mapping of (x lateral world units, s along string) to screen px and back, in homogeneous coordinates
  private toScreen = new THREE.Matrix3();
  private fromScreen = new THREE.Matrix3();

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));

    this.camera = new THREE.PerspectiveCamera(40, 1, 0.1, 50);
    this.camera.position.set(0, 0, 6.4);

    this.renderer.autoClear = false; // see render()

    // from the bridge's end (see TILT): the instrument leans back, which with the eye over the bridge is the same
    this.instrument.rotation.x = this.furniture.rotation.x = -TILT;
    this.scene.add(this.instrument);
    this.stars = new Stars(this.renderer.getPixelRatio());
    this.behind.add(this.stars.points, this.furniture);

    this.buildFurniture();
    this.visual = new VisualString(STRING_TOP, STRING_BOT);
    this.instrument.add(this.visual.group);
    this.tools = makeTools(this.instrument, bowFor(state.instrument));
    this.bows[state.instrument] = this.tools.bow;
    this.setInstrument(state.instrument);
    this.setActiveString(state.stringIdx);

    this.fingerContact = new THREE.Mesh(
      // sized with the finger circle in tools.ts: within one string lane
      new THREE.CircleGeometry(0.05, 24),
      new THREE.MeshBasicMaterial({
        color: 0xffd27f,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      })
    );
    this.fingerContact.position.z = 0.01;
    this.instrument.add(this.fingerContact);

    this.applyTheme(currentTheme());
    onThemeChange((t) => this.applyTheme(t));

    this.resize();
    window.addEventListener("resize", () => this.resize());
  }

  /** Everything the system colour scheme changes at runtime. */
  private applyTheme(t: SceneTheme): void {
    this.theme = t;
    this.idleColor.set(t.string);
    this.resonantColor.set(t.resonantString);
    this.renderer.setClearColor(t.bg);
    this.visual.setTheme(t);
    for (const m of this.idleStringMats) {
      m.color.set(t.string);
      m.opacity = t.idleStringOpacity;
    }
    (this.afterLength.material as LineMaterial).color.set(t.string);
    if (this.second) {
      this.second.visual.setTheme(t);
      (this.second.afterLength.material as LineMaterial).color.set(t.string);
    }
    const fc = this.fingerContact.material as THREE.MeshBasicMaterial;
    fc.blending = THREE.AdditiveBlending;
    fc.needsUpdate = true;
  }

  /** Call every frame: stars behind the instrument, if it is dark. */
  updateStars(shown: boolean, dt: number): void {
    this.stars.update(shown && !this.theme.light, dt);
  }

  /** Draw this instrument. */
  setInstrument(name: InstrumentName): void {
    if (name === this.instrumentName) return;
    this.instrumentName = name;
    const look = LOOKS[name];
    if (!this.bodies[name]) {
      const g = (this.bodies[name] = new THREE.Group());
      g.add(this.buildBody(look), this.buildBridge(look.legs));
      this.furniture.add(g);
      for (const m of this.fatLineMats) m.resolution.set(window.innerWidth, window.innerHeight);
    }
    for (const [n, g] of Object.entries(this.bodies)) g.visible = n === name;
    this.bowMeshScale = ((STRING_LEN - BRIDGE_RISE) * look.bow) / (look.string * BOW_LENGTH);
    this.tools.bow.visible = false;
    if (!this.bows[name]) this.instrument.add((this.bows[name] = bowFor(name)));
    this.tools.bow = this.bows[name];
    this.tools.bow.scale.set(this.bowMeshScale * DOWN_BOW[name], this.bowMeshScale, this.bowMeshScale);
    this.lineWidths = look.lineWidths;
    this.idleStringMats.forEach((m, i) => (m.linewidth = look.lineWidths[i]));
    this.activeString = -1; // re-seat the live strings, for their thickness
    if (this.second) this.second.index = -1;
    this.guideMode = null; // which lines are black notes depends on the strings
    this.applyZoom(); // a cello's bridge is taller
  }

  private flat(color: number): THREE.MeshBasicMaterial {
    return new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide });
  }

  /** A crisp screen-space outline through `pts` (closed), at depth `z`. */
  private outline(pts: THREE.Vector2[], z: number, color: number, px: number, opacity = 1): Line2 {
    const pos: number[] = [];
    for (const p of pts) pos.push(p.x, p.y, z);
    pos.push(pts[0].x, pts[0].y, z);
    const geo = new LineGeometry();
    geo.setPositions(pos);
    const mat = new LineMaterial({ color, linewidth: px, worldUnits: false });
    if (opacity < 1) {
      mat.transparent = true;
      mat.opacity = opacity;
      mat.depthWrite = false;
    }
    this.fatLineMats.push(mat);
    return new Line2(geo, mat);
  }

  private buildFurniture(): void {
    this.buildBoardAndNut();
    this.buildStrings();
    this.buildNodeMarkers();
    // guide lines lie just under the strings, where the finger goes, and every marker;
    // setGuides() fills the geometry in when a mode is first selected
    for (const g of [this.guideLinesWhite, this.guideLinesBlack]) {
      g.position.z = -0.015;
      g.visible = false;
      this.instrument.add(g);
    }
  }

  /** The four strings at rest: faint polylines, one per lane, fanning out
   * from the nut to their break point on the bridge crown and back in below
   * it, down to the out-of-view tailpiece. Drawn just in front of the
   * bridge, as the strings pass over it. */
  private buildStrings(): void {
    for (let i = 0; i < N_LANES; i++) {
      const xBridge = laneX(i, 1);
      const geo = new LineGeometry();
      geo.setPositions([
        laneX(i, 0), STRING_TOP, -0.01,
        xBridge, bridgeBreakY(xBridge), -0.01,
        tailX(i), TAIL_Y, TAIL_Z,
      ]);
      const mat = new LineMaterial({
        color: 0xffffff, // themed in applyTheme
        linewidth: this.lineWidths[i],
        worldUnits: false,
        transparent: true,
        opacity: 0.3,
        depthWrite: false,
      });
      this.fatLineMats.push(mat);
      this.idleStringMats.push(mat);
      const line = new Line2(geo, mat);
      this.idleStrings.push(line);
      this.instrument.add(line);
    }

    // the selected string's own afterlength (its idle polyline is hidden,
    // and the live VisualString stops at the bridge, where it is pinned)
    this.afterLength = new Line2(
      new LineGeometry(),
      new LineMaterial({ color: 0xffffff, linewidth: 2.6, worldUnits: false })
    );
    this.fatLineMats.push(this.afterLength.material as LineMaterial);
    this.instrument.add(this.afterLength);
  }

  /** Select the sounding string: the live VisualString moves onto its lane
   * (vibrating over the idle neighbours) and that lane's idle line hides,
   * while its full-contrast afterlength keeps the string continuing over
   * the bridge toward the tailpiece. */
  setActiveString(idx: number): void {
    if (idx === this.activeString) return;
    this.activeString = idx;
    this.hideIdleStrings();
    this.seat(this.visual, this.afterLength, idx);
    this.nodeBase = -1; // re-seat the harmonic markers onto the new lane
  }

  /** Put a live string and its afterlength on lane `idx`. */
  private seat(visual: VisualString, afterLength: Line2, idx: number): void {
    const xBridge = laneX(idx, 1);
    visual.setLane(idx, bridgeBreakY(xBridge), this.lineWidths[idx]);
    afterLength.geometry.setPositions([
      xBridge, bridgeBreakY(xBridge), -0.005,
      tailX(idx), TAIL_Y, TAIL_Z,
    ]);
    (afterLength.material as LineMaterial).linewidth = this.lineWidths[idx];
  }

  /** A live string takes the place of its idle line. */
  private hideIdleStrings(): void {
    const second = this.secondOn ? this.second?.index : -1;
    this.idleStrings.forEach((l, i) => (l.visible = i !== this.activeString && i !== second));
  }

  /** The other string of a double stop, live like the selected one, or null.
   * Returns it, for its motion to be updated. */
  setSecondString(idx: number | null): VisualString | null {
    if (idx === null) {
      if (this.secondOn) {
        this.secondOn = false;
        this.second!.visual.group.visible = this.second!.afterLength.visible = false;
        this.hideIdleStrings();
      }
      return null;
    }
    if (!this.second) {
      const visual = new VisualString(STRING_TOP, STRING_BOT);
      const mat = new LineMaterial({ color: this.theme.string, linewidth: 2.6, worldUnits: false });
      const afterLength = new Line2(new LineGeometry(), mat);
      visual.setTheme(this.theme);
      visual.setResolution(window.innerWidth, window.innerHeight);
      mat.resolution.set(window.innerWidth, window.innerHeight);
      this.fatLineMats.push(mat);
      this.instrument.add(visual.group, afterLength);
      this.second = { index: -1, visual, afterLength };
    }
    const s = this.second;
    if (!this.secondOn || s.index !== idx) {
      if (!this.secondOn) s.visual.reset();
      this.secondOn = true;
      s.index = idx;
      s.visual.group.visible = s.afterLength.visible = true;
      this.seat(s.visual, s.afterLength, idx);
    }
    this.hideIdleStrings();
    return s.visual;
  }

  /** Put the bow's contact line at `s` along the strings and its middle at `x` if it were level, rolled over to
   * the place `across` them (see bridge.ts). It turns about the place that it plays, square to the strings. */
  placeBow(x: number, s: number, across: number): void {
    const { position, quaternion } = this.tools.bow;
    const roll = bowRoll(this.instrumentName!, across);
    const pivot = laneX(across, s);
    // it is drawn from the side: stood up on its hair, leant over, and rolled
    quaternion.setFromAxisAngle(new THREE.Vector3(0, -1, 0), roll);
    const { lean, along, up, reach } = hairOnString(this.tools.bow);
    quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2 - lean));
    // the hair that plays is on the contact line, wherever that is on the bow, but for right at the bridge: there its edge stops at the crown
    const y = Math.max(this.sToY(s), bridgeBreakY(pivot) + reach * this.bowMeshScale);
    const [out, off] = [x - pivot, up * this.bowMeshScale];
    position.set(pivot + out * Math.cos(roll) + off * Math.sin(roll), y - along * this.bowMeshScale, 0.01 + out * Math.sin(roll) - off * Math.cos(roll));
  }

  /** Lateral world-x of the active string at position `s` along it. */
  activeLaneX(s: number): number {
    return laneX(this.activeString, s);
  }

  /** Feed the idle strings their live vibration amplitudes (see the SYMP_*
   * notes above): a ringing string brightens toward the theme's resonant
   * tint, proportionally to how strongly it is moving. The active lane's
   * material is updated too — its idle line is hidden while selected, but
   * this way a string left ringing by a switch shows its ring-down the
   * moment its line reappears. */
  updateStringLevels(levels: number[], dt: number): void {
    const k = Math.min(1, dt * SYMP_SMOOTH);
    for (let i = 0; i < this.idleStringMats.length; i++) {
      const amp = levels[i] ?? 0;
      const target = Math.min(1, Math.max(0, (amp - SYMP_AMP_FLOOR) / (SYMP_AMP_FULL - SYMP_AMP_FLOOR)));
      this.sympMix[i] += (target - this.sympMix[i]) * k;
      const m = this.idleStringMats[i];
      m.color.copy(this.idleColor).lerp(this.resonantColor, this.sympMix[i] * SYMP_COLOR_MIX);
      m.opacity = this.theme.idleStringOpacity + this.sympMix[i] * SYMP_OPACITY_BOOST;
    }
  }

  /** The top plate (upper/lower bouts, deep C-bout with protruding
   * corners, purfling inset from a dark edge, varnish gradient baked into a
   * canvas texture) in true proportions, fitted to the Le Brun Strad. The
   * fingerboard overhangs the top edge; the lower bout runs off the bottom
   * of the view. */
  private buildBody({ outline, varnish, legs }: Look): THREE.Group {
    const zPlate = legY(-0.335, legs) - CROWN_PEAK; // what the bridge stands on

    const body = new THREE.Group();
    const bodyTopY = this.sToY(BODY_TOP_S);
    body.position.set(0, bodyTopY, 0);

    // scale the design outline so the bridge fraction of the body lands
    // exactly on the string's end
    const yScale = (bodyTopY - STRING_BOT) / (BODY_LEN * BRIDGE_AT);
    const pts = dedupe(bodyOutline(outline).getPoints(12)).map(
      (p) => new THREE.Vector2(p.x, p.y * yScale)
    );

    const plateGeo = new THREE.ShapeGeometry(new THREE.Shape(pts));
    // map the varnish texture over the plate's bounding box
    plateGeo.computeBoundingBox();
    const bb = plateGeo.boundingBox!;
    const uv = plateGeo.attributes.uv as THREE.BufferAttribute;
    const posA = plateGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(
        i,
        (posA.getX(i) - bb.min.x) / (bb.max.x - bb.min.x),
        (posA.getY(i) - bb.min.y) / (bb.max.y - bb.min.y)
      );
    }
    const plate = new THREE.Mesh(
      plateGeo,
      new THREE.MeshBasicMaterial({ map: varnishTexture(varnish, pts, bb, bodyTopY - this.sToY(FINGERBOARD_END)), side: THREE.DoubleSide })
    );
    plate.position.z = zPlate;
    body.add(plate);

    body.add(this.outline(pts, zPlate + 0.015, WOOD.edge, 2.4));
    // the rounded edge overhang catches the light between edge and purfling
    body.add(this.outline(offsetLoop(outline, 0.022, yScale), zPlate + 0.01, WOOD.rim, 1.6, 0.85));
    body.add(this.outline(offsetLoop(outline, PURFLING_INSET, yScale), zPlate + 0.012, WOOD.purfling, 1.7));

    // f-holes flanking the raised bridge
    for (const side of [-1, 1] as const) {
      const f = this.makeFHole();
      f.position.set(side * 0.415, STRING_BOT + BRIDGE_RISE - bodyTopY, zPlate + 0.02);
      f.rotation.z = side * 0.08;
      f.scale.y = 1.12;
      f.scale.x = side;
      body.add(f);
    }

    return body;
  }

  /** One f-hole (right-hand variant; mirror with scale.x = -1): the real
   * openclipart "Violin f hole" vector, fitted to the Le Brun Strad. It is a
   * single filled path (the eyes are the solid rounded ends of the slot), so
   * it draws as one shape — see FHOLE_OUTLINE / scripts/fit-svg-fhole.mjs. */
  private makeFHole(): THREE.Group {
    const g = new THREE.Group();
    const shape = new THREE.Shape(FHOLE_OUTLINE.map(([x, y]) => new THREE.Vector2(x, y)));
    g.add(new THREE.Mesh(new THREE.ShapeGeometry(shape), this.flat(WOOD.fhole)));
    return g;
  }

  /** Tapered ebony board with narrow polished edges, curved across, and its end as seen from the bridge. */
  private buildBoardAndNut(): void {
    const boardTopY = BOARD_TOP_Y;
    const boardEndY = this.sToY(FINGERBOARD_END);

    const stops: [number, number][] = [
      [0, WOOD.board], [0.028, 0x675548], [0.055, 0x221d1d],
      [0.26, 0x393333], [0.56, 0x1b191b], [0.92, WOOD.board],
      [0.97, 0x413635], [1, WOOD.board],
    ];
    const board = profile([
      [-BOARD_HALF_W_TOP, boardTopY, BOARD_HALF_W_TOP, boardTopY],
      [-BOARD_HALF_W_END, boardEndY, BOARD_HALF_W_END, boardEndY],
    ], finer(stops));
    // further below the strings towards its end
    const surface = (x: number, y: number): number => {
      const along = (boardTopY - y) / (boardTopY - boardEndY);
      return BOARD_Z.nut + (BOARD_Z.end - BOARD_Z.nut) * along - BOARD_CURVE * x * x;
    };
    const pos = board.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) pos.setZ(i, surface(pos.getX(i), pos.getY(i)));
    const end = new THREE.Shape();
    const steps = 24;
    for (let i = 0; i <= steps; i++) {
      const x = BOARD_HALF_W_END * ((2 * i) / steps - 1);
      if (i) end.lineTo(x, surface(x, boardEndY));
      else end.moveTo(x, surface(x, boardEndY));
    }
    const under = surface(BOARD_HALF_W_END, boardEndY) - BOARD_THICK;
    end.lineTo(BOARD_HALF_W_END, under);
    end.lineTo(-BOARD_HALF_W_END, under);
    const endMesh = new THREE.Mesh(new THREE.ShapeGeometry(end), this.flat(WOOD.boardEnd));
    endMesh.rotation.x = Math.PI / 2; // upright
    endMesh.position.y = boardEndY;
    this.furniture.add(board, endMesh);

    // nut: ebony like the board (as on the real instrument), so it reads as
    // little more than a break line right at the top of the string — a finger
    // can stop all the way up to it (on it, the string is effectively open)
    const nut = new THREE.Mesh(
      new THREE.ShapeGeometry(roundedRect(0.3, NUT_HEIGHT, 0.012)),
      this.flat(WOOD.nut)
    );
    nut.position.set(0, STRING_TOP + NUT_HEIGHT / 2, -0.02);
    const nutEdge = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.011), this.flat(WOOD.nutEdge));
    nutEdge.position.set(0, STRING_TOP + 0.008, -0.019);
    this.furniture.add(nut, nutEdge);
  }

  /** Maple bridge carrying the string's end, with its traditional carving:
   * curled ears, deep waist notches, splayed legs around a high arch, a
   * heart (lobes up, apex down) and slim comma kidneys tilted toward the
   * ears — all cut through as holes. No tailpiece — the picture stops at
   * the playable string, and below the bridge only a glimpse of the belly
   * remains. It stands upright on the belly. The crown quadratic is load-bearing: crownDrop() mirrors it. */
  private buildBridge(legs: number): THREE.Group {
    const leg = (y: number): number => legY(y, legs);
    const b = new THREE.Shape();
    b.moveTo(-0.235, -0.07);
    b.quadraticCurveTo(0, 0.04, 0.235, -0.07); // crown
    b.quadraticCurveTo(0.272, -0.085, 0.258, -0.12); // ear, curling under
    b.quadraticCurveTo(0.21, -0.148, 0.208, -0.19); // waist notch, a deep half-round
    b.quadraticCurveTo(0.207, leg(-0.23), 0.256, leg(-0.255)); // flaring back out to the leg
    b.lineTo(0.29, leg(-0.307));
    b.quadraticCurveTo(0.3, leg(-0.327), 0.28, leg(-0.335)); // foot
    b.lineTo(0.13, leg(-0.335));
    b.quadraticCurveTo(0.1, leg(-0.335), 0.095, leg(-0.28)); // inside of the leg
    b.quadraticCurveTo(0, -0.09, -0.095, leg(-0.28)); // arch between the feet
    b.quadraticCurveTo(-0.1, leg(-0.335), -0.13, leg(-0.335));
    b.lineTo(-0.28, leg(-0.335));
    b.quadraticCurveTo(-0.3, leg(-0.327), -0.29, leg(-0.307));
    b.lineTo(-0.256, leg(-0.255));
    b.quadraticCurveTo(-0.207, leg(-0.23), -0.208, -0.19);
    b.quadraticCurveTo(-0.21, -0.148, -0.258, -0.12);
    b.quadraticCurveTo(-0.272, -0.085, -0.235, -0.07);
    b.closePath();
    b.holes.push(bridgeHeart(), bridgeKidney(1), bridgeKidney(-1));

    const geo = new THREE.ShapeGeometry(b, 10);
    // vertical maple gradient, baked as vertex colours (crown light, feet deep)
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const hi = new THREE.Color(WOOD.bridgeHi);
    const lo = new THREE.Color(WOOD.bridgeLo);
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const t = (0.04 - pos.getY(i)) / (0.04 - leg(-0.335)); // 0 at the crown peak, 1 at the feet
      c.lerpColors(hi, lo, Math.min(1, Math.max(0, t)));
      colors.set([c.r, c.g, c.b], i * 3);
    }
    geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));

    const bridge = new THREE.Group();
    bridge.rotation.x = Math.PI / 2;
    bridge.position.set(0, BRIDGE_Y, -CROWN_PEAK);
    bridge.add(
      new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide })),
      this.outline(dedupe(b.getPoints(8)), 0.005, WOOD.bridgeLine, 1.4)
    );
    // its edge, which the strings cross, over the crown and away from the viewer
    const edge = new THREE.PlaneGeometry(0.47, BRIDGE_EDGE, 24, 1).translate(0, BRIDGE_EDGE / 2, 0).rotateX(-Math.PI / 2);
    const at = edge.attributes.position;
    for (let i = 0; i < at.count; i++) at.setY(i, crownDrop(at.getX(i)) + CROWN_PEAK);
    bridge.add(new THREE.Mesh(edge, this.flat(WOOD.bridgeTop)));
    return bridge;
  }

  private buildNodeMarkers(): void {
    // natural-harmonic node markers: the shared node set (harmonics.ts) also
    // feeds the Touch-mode snap, so a dot and a snap target can never drift
    for (const { p, n } of HARMONIC_NODES) {
      const c = new THREE.Color().setHSL(0.52 + (n - 2) * 0.07, 0.8, 0.6);
      const dot = new THREE.Mesh(
        new THREE.CircleGeometry(0.025, 20),
        new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.85 })
      );
      dot.userData.p = p;
      dot.position.set(0, this.sToY(p), 0.005);
      this.nodeMarkers.add(dot);
    }
    this.instrument.add(this.nodeMarkers);
  }

  /** Reposition the harmonic node markers for the vibrating portion of the
   * string: relative to a firm stop at `stop` (0 = open string). */
  private nodeBase = -1;

  updateNodeMarkers(stop: number): void {
    if (stop === this.nodeBase) return;
    this.nodeBase = stop;
    for (const d of this.nodeMarkers.children) {
      const p = (d.userData as { p: number }).p;
      // beads sitting on the string itself: touch the dot, get the harmonic.
      // They run the whole vibrating length — nut (or stop) to bridge — since
      // the string can be touched past the fingerboard's end too.
      const abs = stop + p * (1 - stop);
      d.position.x = laneX(this.activeString, abs);
      d.position.y = this.sToY(abs);
    }
  }

  sToY(s: number): number {
    return STRING_TOP - s * STRING_LEN;
  }

  setNodeMarkersVisible(visible: boolean): void {
    this.nodeMarkers.visible = visible;
  }

  /** Show the guide scale as faint full-width lines across the fingerboard
   * (☰ menu "Guides"). Each line marks where the *middle of the finger*
   * goes — like a learner's tape, a radius nut-ward of where the note
   * speaks — and IS the snap target from the shared scale in guides.ts, so
   * a snapped finger sits dead-centre on its line. The guides are
   * the same *shape* for every string (degrees are fractions of the speaking
   * length, whatever the open pitch) and stay rooted on the nut regardless of
   * any stop — but which degrees are "black" notes depends on the open string,
   * so the geometry rebuilds when the mode or the string changes. */
  setGuides(mode: GuideMode, stringIdx: number, pressure = 1): void {
    if (
      mode === this.guideMode &&
      stringIdx === this.guideStringIdx &&
      pressure === this.guidePressure
    )
      return;
    this.guidePressure = pressure;
    this.guideMode = mode;
    this.guideStringIdx = stringIdx;
    if (mode === "off") return;
    const boardEndY = this.sToY(FINGERBOARD_END);
    const openPc = pitchClass(STRINGS_OF[this.instrumentName!][stringIdx].spec.f0);
    const white: number[] = [];
    const black: number[] = [];
    for (const p of guidePositions(mode, pressure)) {
      const y = this.sToY(p);
      // full width of the tapering board at this height
      const hw =
        BOARD_HALF_W_TOP +
        ((BOARD_HALF_W_END - BOARD_HALF_W_TOP) * (BOARD_TOP_Y - y)) / (BOARD_TOP_Y - boardEndY);
      (isBlackDegree(p, openPc, pressure) ? black : white).push(-hw, y, 0, hw, y, 0);
    }
    setLineSegPositions(this.guideLinesWhite, white);
    setLineSegPositions(this.guideLinesBlack, black);
  }

  /** Fade the guides in while the left hand is at the board, and out when it goes.
   * Guides that are off (see setGuides) are hidden at once. */
  fadeGuides(shown: boolean, dt: number): void {
    const step = dt / GUIDE_FADE_S;
    // from nothing when they come back on, so that a hand now gone leaves no flash
    this.guideLevel = this.guideMode === "off" ? 0 : Math.min(1, Math.max(0, this.guideLevel + (shown ? step : -step)));
    for (const [lines, opacity] of [
      [this.guideLinesWhite, GUIDE_OPACITY],
      [this.guideLinesBlack, GUIDE_OPACITY_BLACK],
    ] as const) {
      lines.visible = this.guideLevel > 0;
      (lines.material as THREE.LineBasicMaterial).opacity = opacity * this.guideLevel;
    }
  }

  showFingerContact(s: number, strength: number): void {
    const mat = this.fingerContact.material as THREE.MeshBasicMaterial;
    mat.opacity = strength * 0.55;
    this.fingerContact.position.x = laneX(this.activeString, s);
    this.fingerContact.position.y = this.sToY(s);
  }

  resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.applyZoom();
    this.visual.setResolution(w, h);
    this.second?.visual.setResolution(w, h);
    for (const m of this.fatLineMats) m.resolution.set(w, h);
    this.updateMapping();
  }

  /** Frame the phone from the nut to the bridge feet, for the longest fingerboard there is room for. Leave a small
   * margin above the nut and a little of the lower bout on larger screens. The eye stays over the
   * bridge: only the frame moves, like a shift lens. */
  private applyZoom(): void {
    const phone = window.innerWidth <= SMALL_SCREEN_MAX;
    const { camera } = this;
    this.instrument.updateMatrixWorld();
    const at = (y: number, z: number): THREE.Vector3 => this.instrument.localToWorld(new THREE.Vector3(0, y, z));
    camera.position.y = at(BRIDGE_Y, 0).y;
    camera.updateMatrixWorld(); // resize updates touch coordinates before the next render
    const slope = ({ y, z }: THREE.Vector3): number => (y - camera.position.y) / (camera.position.z - z);
    const top = slope(at(BOARD_TOP_Y + (phone ? 0 : 0.055), 0));
    const feet = legY(-0.335, LOOKS[this.instrumentName!].legs) - CROWN_PEAK;
    const bottom = slope(at(phone ? BRIDGE_Y - 0.015 : -1.9, feet));
    const near = camera.near;
    const half = (near * camera.aspect * (top - bottom)) / 2;
    camera.projectionMatrix.makePerspective(-half, half, near * top, near * bottom, near, camera.far, camera.coordinateSystem);
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  }

  /** Width of the viewport where the bow usually is, in world units. */
  get visibleWidth(): number {
    const { clientY } = this.stringToScreen(0.88, 0);
    return this.screenToString(window.innerWidth, clientY).x - this.screenToString(0, clientY).x;
  }

  /** Recompute the mapping of the strings' plane to the screen. */
  updateMapping(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.instrument.updateWorldMatrix(true, false);
    const toClip = new THREE.Matrix4()
      .multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse)
      .multiply(this.instrument.matrixWorld);
    // where (x, s, 1) goes, in homogeneous pixels: a step in x, a step in s, and the nut
    const column = (x: number, y: number, one: number): number[] => {
      const c = new THREE.Vector4(x, y, 0, one).applyMatrix4(toClip);
      return [((c.x + c.w) * w) / 2, ((c.w - c.y) * h) / 2, c.w];
    };
    const [a, b, c] = [column(1, 0, 0), column(0, -STRING_LEN, 0), column(0, STRING_TOP, 1)];
    this.toScreen.set(a[0], b[0], c[0], a[1], b[1], c[1], a[2], b[2], c[2]);
    this.fromScreen.copy(this.toScreen).invert();
  }

  /** Inverse of screenToString: string coordinates to client pixels. */
  stringToScreen(s: number, x: number): { clientX: number; clientY: number } {
    const p = new THREE.Vector3(x, s, 1).applyMatrix3(this.toScreen);
    return { clientX: p.x / p.z, clientY: p.y / p.z };
  }

  /** Convert client pixels to string coordinates {s: 0..1 nut->bridge, x: world units}. */
  screenToString(clientX: number, clientY: number): { s: number; x: number } {
    const p = new THREE.Vector3(clientX, clientY, 1).applyMatrix3(this.fromScreen);
    return { s: p.y / p.z, x: p.x / p.z };
  }

  render(): void {
    this.renderer.clear();
    this.renderer.render(this.behind, this.camera);
    this.renderer.clearDepth();
    this.renderer.render(this.scene, this.camera);
  }
}

/** Right half of the violin outline (top centre at the origin, y downward),
 * as cubic segments [c1x, c1y, c2x, c2y, x, y]. The shoulders flow into
 * short, rounded corner tips. Mirror this in e2e/body-harness.mjs. */
const OUTLINE_HALF: number[][] = [
  [0.2, 0, 0.385, -0.01, 0.55, -0.098],
  [0.793, -0.228, 0.913, -0.45, 0.913, -0.738],
  [0.913, -1.02, 0.754, -1.116, 0.836, -1.338],
  [0.852, -1.376, 0.84, -1.383, 0.816, -1.375],
  [0.647, -1.32, 0.581, -1.47, 0.588, -1.68],
  [0.595, -1.912, 0.653, -2.305, 0.951, -2.26],
  [0.99, -2.254, 1.002, -2.268, 0.989, -2.3],
  [0.911, -2.49, 1.139, -2.676, 1.139, -3.09],
  [1.139, -3.623, 0.731, -3.9, 0, -3.9],
];

/** The same for a cello: broader in the waist and lower bout for its length (350, 250
 * and 440 mm across on a 755 mm body), with fuller shoulders. */
const CELLO_OUTLINE_HALF: number[][] = [
  [0.2, 0, 0.42, 0.01, 0.6, -0.075],
  [0.83, -0.2, 0.935, -0.43, 0.935, -0.72],
  [0.935, -0.99, 0.79, -1.1, 0.866, -1.318],
  [0.882, -1.356, 0.87, -1.363, 0.846, -1.355],
  [0.7, -1.31, 0.65, -1.46, 0.655, -1.68],
  [0.66, -1.9, 0.715, -2.29, 0.985, -2.25],
  [1.024, -2.244, 1.036, -2.258, 1.023, -2.29],
  [0.95, -2.48, 1.17, -2.67, 1.17, -3.07],
  [1.17, -3.62, 0.76, -3.9, 0, -3.9],
];

const LOOKS: Record<InstrumentName, Look> = {
  violin: { outline: OUTLINE_HALF, varnish: VIOLIN_VARNISH, legs: 1, bow: 740, string: 328, lineWidths: LANE_LINEWIDTH },
  cello: { outline: CELLO_OUTLINE_HALF, varnish: CELLO_VARNISH, legs: 1.6, bow: 716, string: 690, lineWidths: CELLO_LINEWIDTH },
};

/** Height of a point of the bridge below its waist, with legs this many times the violin's. */
function legY(y: number, legs: number): number {
  return -0.19 + (y + 0.19) * legs;
}

/** The same colours at more places, for a surface that curves. */
function finer(stops: [number, number][], steps = 24): [number, number][] {
  const places = [...new Set([...stops.map(([t]) => t), ...Array.from({ length: steps + 1 }, (_, i) => i / steps)])].sort((a, b) => a - b);
  return places.map((t) => {
    const k = Math.max(1, stops.findIndex(([at]) => at >= t));
    const [[from, a], [to, b]] = [stops[k - 1], stops[k]];
    return [t, new THREE.Color(a).lerp(new THREE.Color(b), (t - from) / (to - from)).getHex()];
  });
}

type P2 = [number, number];

function cubicAt(p0: P2, c1: P2, c2: P2, p3: P2, t: number): P2 {
  const u = 1 - t;
  const a = u * u * u,
    b = 3 * u * u * t,
    c = 3 * u * t * t,
    d = t * t * t;
  return [
    a * p0[0] + b * c1[0] + c * c2[0] + d * p3[0],
    a * p0[1] + b * c1[1] + c * c2[1] + d * p3[1],
  ];
}

function cubicTanAt(p0: P2, c1: P2, c2: P2, p3: P2, t: number): P2 {
  const u = 1 - t;
  return [
    3 * u * u * (c1[0] - p0[0]) + 6 * u * t * (c2[0] - c1[0]) + 3 * t * t * (p3[0] - c2[0]),
    3 * u * u * (c1[1] - p0[1]) + 6 * u * t * (c2[1] - c1[1]) + 3 * t * t * (p3[1] - c2[1]),
  ];
}

/** Sample the full closed outline (right half + mirrored left half),
 * y-scaled by `yScale`, returning points and unit tangents in path order. */
function sampleOutline(half: number[][], yScale: number, perSeg = 28): { pts: P2[]; tans: P2[] } {
  const segs: [P2, P2, P2, P2][] = [];
  let prev: P2 = [0, 0];
  for (const [c1x, c1y, c2x, c2y, x, y] of half) {
    segs.push([prev, [c1x, c1y], [c2x, c2y], [x, y]]);
    prev = [x, y];
  }
  for (let i = half.length - 1; i >= 0; i--) {
    const [c1x, c1y, c2x, c2y] = half[i];
    const [ex, ey] = i === 0 ? [0, 0] : [half[i - 1][4], half[i - 1][5]];
    segs.push([prev, [-c2x, c2y], [-c1x, c1y], [-ex, ey]]);
    prev = [-ex, ey];
  }
  const pts: P2[] = [],
    tans: P2[] = [];
  for (const [p0, c1, c2, p3] of segs) {
    for (let i = 0; i < perSeg; i++) {
      const t = i / perSeg;
      const p = cubicAt(p0, c1, c2, p3, t);
      const tn = cubicTanAt(p0, c1, c2, p3, t);
      const ty = tn[1] * yScale;
      const n = Math.hypot(tn[0], ty) || 1;
      pts.push([p[0], p[1] * yScale]);
      tans.push([tn[0] / n, ty / n]);
    }
  }
  return { pts, tans };
}

function segIntersect(a: P2, b: P2, c: P2, d: P2): P2 | null {
  const rx = b[0] - a[0],
    ry = b[1] - a[1];
  const sx = d[0] - c[0],
    sy = d[1] - c[1];
  const denom = rx * sy - ry * sx;
  if (Math.abs(denom) < 1e-12) return null;
  const t = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / denom;
  const u = ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / denom;
  if (t <= 0 || t >= 1 || u <= 0 || u >= 1) return null;
  return [a[0] + t * rx, a[1] + t * ry];
}

/** Inward offset of the closed outline by `d` (in the y-scaled body frame),
 * with the self-intersection loops that appear at the sharp corner tips
 * clipped out, so the purfling mitres to a clean point toward each corner
 * and otherwise simply follows the curve. */
function offsetLoop(half: number[][], d: number, yScale: number): THREE.Vector2[] {
  const { pts, tans } = sampleOutline(half, yScale);
  // the path runs clockwise (y-up frame), so inward is the right-hand normal
  let off: P2[] = pts.map((p, i) => [p[0] + tans[i][1] * d, p[1] - tans[i][0] * d]);
  const maxLoop = Math.floor(off.length / 6);
  let cut = true;
  while (cut) {
    cut = false;
    outer: for (let i = 0; i < off.length; i++) {
      for (let k = 2; k <= maxLoop; k++) {
        const j = (i + k) % off.length;
        const x = segIntersect(off[i], off[(i + 1) % off.length], off[j], off[(j + 1) % off.length]);
        if (x) {
          if (j > i) off = [...off.slice(0, i + 1), x, ...off.slice(j + 1)];
          else off = [...off.slice(j + 1, i + 1), x];
          cut = true;
          break outer;
        }
      }
    }
  }
  return off.map((p) => new THREE.Vector2(p[0], p[1]));
}

// --------------------------------------------------------------------------
// Bridge cutouts (fitted in e2e/body-harness.mjs — keep in sync).

/** Heart cutout, lobes up, apex down, centred on (0, cy). */
function bridgeHeart(cy = -0.155, w = 0.058, h = 0.082): THREE.Path {
  const x = w / 2,
    top = cy + h * 0.42,
    apex = cy - h * 0.58;
  const p = new THREE.Path();
  p.moveTo(0, cy + h * 0.1);
  p.bezierCurveTo(0.004, top + 0.012, x * 0.55, top + 0.01, x * 0.8, top);
  p.bezierCurveTo(x * 1.15, top - 0.016, x, cy - h * 0.1, 0, apex);
  p.bezierCurveTo(-x, cy - h * 0.1, -x * 1.15, top - 0.016, -x * 0.8, top);
  p.bezierCurveTo(-x * 0.55, top + 0.01, -0.004, top + 0.012, 0, cy + h * 0.1);
  p.closePath();
  return p;
}

/** Kidney cutout (a slim comma, outer end raised toward the ear), side = ±1. */
function bridgeKidney(side: number, cx = 0.132, cy = -0.142, tilt = 0.55, size = 1.18): THREE.Path {
  const cos = Math.cos(tilt) * size,
    sin = Math.sin(tilt) * size;
  // local coords: long axis x (outward), rounded fat outer end, tapered inner
  const m = (x: number, y: number): [number, number] => [
    side * (cx + x * cos - y * sin),
    cy + x * sin + y * cos,
  ];
  const p = new THREE.Path();
  p.moveTo(...m(-0.038, 0.002));
  p.bezierCurveTo(...m(-0.032, 0.016), ...m(-0.005, 0.02), ...m(0.016, 0.016));
  p.bezierCurveTo(...m(0.037, 0.011), ...m(0.038, -0.013), ...m(0.02, -0.018));
  p.bezierCurveTo(...m(0.0, -0.023), ...m(-0.026, -0.016), ...m(-0.036, -0.007));
  p.bezierCurveTo(...m(-0.041, -0.003), ...m(-0.041, -0.001), ...m(-0.038, 0.002));
  p.closePath();
  return p;
}

// --------------------------------------------------------------------------
// Bake only the colour field. The silhouette and inlay remain vector paths.
function varnishTexture(varnish: Stops, pts: THREE.Vector2[], bounds: THREE.Box3, boardLength: number): THREE.CanvasTexture {
  const W = 768, H = 1280;
  const cv = document.createElement("canvas");
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext("2d")!;
  const scaleX = W / (bounds.max.x - bounds.min.x);
  const scaleY = H / (bounds.max.y - bounds.min.y);
  ctx.save();
  ctx.scale(1, 1.6);
  const rad = ctx.createRadialGradient(W * 0.4, H * 0.28, 0, W * 0.4, H * 0.28, W * 0.64);
  for (const [o, c] of varnish) rad.addColorStop(o, c);
  ctx.fillStyle = rad;
  ctx.fillRect(0, 0, W, H);
  ctx.restore();

  // Broad reflections over the arch of the soundboard.
  const light = ctx.createLinearGradient(0, 0, W, 0);
  light.addColorStop(0, "#ffbd4400");
  light.addColorStop(0.19, "#ffc04b70");
  light.addColorStop(0.32, "#ffb33222");
  light.addColorStop(0.5, "#73210738");
  light.addColorStop(0.71, "#ffb63340");
  light.addColorStop(1, "#5e1c0800");
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "#5c1b050a";
  for (let x = 4; x < W; x += 9) ctx.fillRect(x, 0, 2, H);

  // Follow the recurved channel just inside the rim.
  ctx.beginPath();
  for (const p of pts) ctx.lineTo(W / 2 + p.x * scaleX, -p.y * scaleY);
  ctx.closePath();
  ctx.lineJoin = "round";
  ctx.strokeStyle = "#60170188";
  ctx.lineWidth = 22;
  ctx.shadowColor = "#501200";
  ctx.shadowBlur = 42;
  ctx.stroke();

  // Soft shadow cast by the projecting fingerboard. Only the shadow: from the bridge's end one
  // sees a little way under the board, so the shape that casts it is drawn out of the picture.
  ctx.shadowBlur = 34;
  ctx.shadowOffsetX = 9 + 2 * W;
  ctx.shadowOffsetY = 14;
  ctx.fillStyle = "#000";
  ctx.beginPath();
  const half = BOARD_HALF_W_END * scaleX;
  const middle = W / 2 - 2 * W;
  ctx.moveTo(middle - half * 0.7, -40);
  ctx.lineTo(middle + half * 0.7, -40);
  ctx.lineTo(middle + half, boardLength * scaleY);
  ctx.lineTo(middle - half, boardLength * scaleY);
  ctx.fill();

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function bodyOutline(half: number[][]): THREE.Shape {
  const sh = new THREE.Shape();
  sh.moveTo(0, 0);
  for (const [c1x, c1y, c2x, c2y, x, y] of half) sh.bezierCurveTo(c1x, c1y, c2x, c2y, x, y);
  for (let i = half.length - 1; i >= 0; i--) {
    const [c1x, c1y, c2x, c2y] = half[i];
    const [ex, ey] = i === 0 ? [0, 0] : [half[i - 1][4], half[i - 1][5]];
    sh.bezierCurveTo(-c2x, c2y, -c1x, c1y, -ex, ey);
  }
  return sh;
}

function roundedRect(w: number, h: number, r: number): THREE.Shape {
  const sh = new THREE.Shape();
  const x = -w / 2;
  const y = -h / 2;
  sh.moveTo(x + r, y);
  sh.lineTo(x + w - r, y);
  sh.quadraticCurveTo(x + w, y, x + w, y + r);
  sh.lineTo(x + w, y + h - r);
  sh.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  sh.lineTo(x + r, y + h);
  sh.quadraticCurveTo(x, y + h, x, y + h - r);
  sh.lineTo(x, y + r);
  sh.quadraticCurveTo(x, y, x + r, y);
  return sh;
}

/** An empty set of fret-like guide hairlines at the given opacity; setGuides()
 * fills in the geometry. */
function guideLineSegments(opacity: number): THREE.LineSegments {
  return new THREE.LineSegments(
    new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({
      color: GUIDE_COLOR,
      transparent: true,
      opacity,
      depthWrite: false,
    })
  );
}

/** Replace a LineSegments object's positions (each pair of xyz triples is one
 * segment). */
function setLineSegPositions(seg: THREE.LineSegments, pos: number[]): void {
  seg.geometry.dispose();
  seg.geometry = new THREE.BufferGeometry();
  seg.geometry.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
}

/** Pitch class (0 = C … 11 = B) of a frequency, to the nearest semitone. */
function pitchClass(freq: number): number {
  const midi = Math.round(69 + 12 * Math.log2(freq / 440));
  return ((midi % 12) + 12) % 12;
}

/** Whether the guide line whose fingertip centre sits at `centerPos` sounds a
 * note that would be a black key on a piano, given the open string's pitch
 * class. The note it speaks is one FINGER_RADIUS bridge-ward of the centre
 * (see fingerStop / centsToCenter), rounded to the nearest semitone. */
function isBlackDegree(centerPos: number, openPc: number, pressure: number): boolean {
  const stop = centerPos + FINGER_RADIUS * pressure;
  const semis = Math.round((-1200 * Math.log2(1 - stop)) / 100);
  return BLACK_PITCH_CLASSES.has(((openPc + semis) % 12 + 12) % 12);
}

/** Drop consecutive duplicates (curve joints repeat their endpoints), which
 * would otherwise produce zero-length tangents in inset(). */
function dedupe(pts: THREE.Vector2[]): THREE.Vector2[] {
  const out: THREE.Vector2[] = [];
  for (const p of pts) {
    if (out.length === 0 || out[out.length - 1].distanceTo(p) > 1e-5) out.push(p);
  }
  if (out.length > 1 && out[0].distanceTo(out[out.length - 1]) < 1e-5) out.pop();
  return out;
}
