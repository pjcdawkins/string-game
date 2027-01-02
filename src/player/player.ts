/**
 * The player: the technique that turns musical intentions into violin controls.
 *
 * Its callers (pointer gestures, the keyboard, the recording script) say what to
 * play: stop a finger here, start a stroke, bow that way. The player works out
 * how: the attack and its bite, bow changes and string crossings, the auto-bow's
 * speed profile, how a finger lands and glides, how far the bow can travel. It
 * plays a `Violin`, which is the audio engine in the app and can be the violin
 * model itself in a test, and shows what the scene needs to draw the hands.
 *
 * It knows nothing of the screen, the scene or the browser, and advances only
 * when `update(dt)` is called. Finger positions are taken as given: snapping
 * them to a guide is the input layer's business.
 */
import { BOW_MAX, FINGER_RADIUS, STOP_PRESSURE, TOUCH_BOW_CLEARANCE, TOUCH_PRESSURE, fingerStop } from "../instrument";
import { KEY_ATTACK, keyBite, keyRamp } from "./keyAttack";
import { readPull } from "./pluck";
import { EDGE_S, strokeSpeed } from "./strokeProfile";

export type Tool = "bow" | "pick" | "finger";
export type LeftMode = "press" | "half" | "touch";

/** Finger pressure each left-hand mode settles at: a firm stop, a half-press
 * in the middle of the zone where the string buzzes against the finger (see
 * HALF_* in audio/dsp/StringSim.ts), and a harmonic touch. */
export const LEFT_PRESSURE: Record<LeftMode, number> = { press: 1, half: 0.45, touch: TOUCH_PRESSURE };

/** How much of the hair the "Hair" slider and the `;` / `'` keys can put on the string: from its edge to all of it. */
export const BOW_HAIR = { least: 0.1, most: 1 };
/** Whatever that says, a player rolls onto the edge for a glassy sound right at the bridge, from `near` to `at` (the distance from it, as
 * a share of the string that sounds), and to bring out a harmonic: no more than `least` is left on the string. */
const ON_EDGE = { near: 0.08, at: 0.04, least: 0.3 };

/** What the player plays: the controls of the violin model. */
export interface Violin {
  /** `share` is the part of the force on the second string, when there is one. */
  setBow(on: boolean, velocity: number, force: number, position: number, share?: number): void;
  setBowOn(on: boolean): void;
  setBowHair(share: number): void;
  setFinger(on: boolean, position: number, pressure: number): void;
  /** `angle` is out of the bowing plane, in radians, and `at` where the string is
   * plucked if not at the bow's `position`: see StringSim.pluck. */
  pluck(position: number, force: number, contactWidth: number, angle: number, at?: number): void;
  /** Put the bow and finger on this string, or the bow on two neighbours. */
  selectString(index: number, second?: number): void;
  /** The finger on the second string. */
  setSecondFinger(on: boolean, position: number, pressure: number): void;
  /** The strings whose finger stays down, firmly, when the bow leaves them. */
  keepFingers(strings: number[]): void;
}

/** Where one string is held: the finger's centre, or null for the open string. */
export interface Stop {
  string: number;
  position: number | null;
}

/** The extra weight one bowed string is getting, and since when (seconds). */
interface Bite {
  biteTimer: number;
  // the heavier bite of a string crossing fades on its own clock, so that quick
  // finger changes after it cannot keep renewing it
  crossBite: number;
  crossTimer: number;
  crossShift: number; // how far from bowPos the last crossing met the string
}

/** The other string of a double stop. The first is in PlayerState. */
interface SecondString {
  string: number;
  fingerOn: boolean;
  fingerPos: number;
  fingerPressure: number;
  glideTarget: number | null;
  eased: number | null; // see slideFinger
  bite: Bite;
  fresh: boolean; // not yet met by the bow
}

/** How the player is asked to play, and where its left hand is. The app's
 * controls write these directly (its `state` is one of these objects) and the
 * player follows from its next update; it changes some of them itself. */
export interface PlayerState {
  tool: Tool;
  stringIdx: number;
  leftMode: LeftMode;
  autoBow: boolean;
  bowForce: number;
  bowHair: number;
  autoBowSpeed: number;
  fingerOn: boolean;
  fingerPos: number;
  fingerPressure: number;
}

export interface PlayerEvents {
  /** The player changed its state. */
  changed?(): void;
  /** The string was let go at `p`, from `dx` aside; it is stopped at `stoppedAt`. */
  plucked?(p: number, dx: number, stoppedAt: number): void;
}

/** A string held aside for a pluck. */
export interface Grab {
  p: number; // 0..1 from nut
  dx: number; // world-unit lateral displacement
  along: number; // world-unit displacement along the string (the pluck angle)
}

/** A held control: one way, the other, or neither. */
export type Direction = -1 | 0 | 1;

/** Bow and plucks alike may reach well over the fingerboard (sul tasto). */
export const BOW_MIN = 0.48;
// Minimum gap kept between a stopped finger and the bow contact: the bow always
// sits on the bridge side of the finger, with at least this much string between
// them (see implementMin) — roughly the width the bow itself needs.
const BOW_CLEARANCE = 0.06;
// fingerPos is the fingertip CENTRE; letting it slide a radius up onto the nut
// puts the note's terminating edge on the nut, i.e. the open string
const FINGER_MIN = -FINGER_RADIUS;
// A tap only ever lands on the fingerboard (s < FINGERBOARD_END), but a drag
// may carry the finger on past the board's end toward the bridge — as far up as
// a bow can still fit between it and the bridge: a bow-clearance short of 7 mm
// from a violin's bridge. (The bow itself can go nearer, BOW_MAX.)
const FINGER_DRAG_MAX = 0.917957;
// A light touch goes on to the 16th harmonic's last node, with the bow closer behind it (TOUCH_BOW_CLEARANCE).
const TOUCH_DRAG_MAX = 15 / 16;
// Furthest the string can be pulled aside for a pluck (world units), and the
// displacement at which the pluck reaches full force. Kept within a few lane
// widths (the lanes sit 0.062..0.128 apart, see scene/lanes.ts) so the bend
// and the ring-down that starts from it read as one string among four — the
// same reasoning as the bowed swing's VIB_AMP_MAX in scene/visualString.ts.
// Everything downstream scales with it consistently: the grab clamps here,
// the release seeds the visual ring-down at the held displacement, and the
// audio force maps off the same range.
const MAX_BEND = 0.18;
// The span over which the held string leaves each implement, as a fraction of
// the vibrating length — the length that rounds the corner of the released
// triangle (see StringSim.pluck). This is the implement's whole tone control:
// wider rounds the corner more and darkens the attack. Over the range used
// here it is a plain roll-off, and it can never reach the fundamental however
// wide it goes, which is exactly what the duration-based pulse it replaced
// could not promise.
//
// A plectrum touches the string over about a millimetre of a ~330 mm string,
// so it releases an almost ideal corner: 0.006 is generous for one.
//
// The fingertip figure is NOT the geometric contact patch, which is only ~8 mm
// (0.025) and on its own would leave pizz and pick all but indistinguishable —
// the honest reading of the physics being that a real pizzicato is a bright
// sound. It is a lumped effective width, in the same spirit as the torsional
// and thermal contact models elsewhere in the DSP: the flesh deforms and the
// string peels off it over an arc, and the finger goes on damping the string
// as it leaves, both of which soften the corner. Set by ear against the
// plectrum, not measured off a fingertip. Modelling the damping separately
// would let this drop back toward the geometric width.
const PICK_CONTACT = 0.006;
const PIZZ_CONTACT = 0.16;

// How much of the gesture's pull actually reaches the string. A plectrum is
// rigid and delivers the measured bend whole; a fingertip is the compliant
// half of the pair (the same softness that widens its release above), so part
// of the pull goes into squashing flesh rather than displacing string.
//
// Between this and the corner rounding — which spends a little level of its
// own — pizz lands ~2.5 dB under pick, A-weighted, with pick left at the level
// it already had. A bit under, not far under.
const PICK_HOOK = 1.0;
const PIZZ_HOOK = 0.8;

// Pluck angle out of the bowing plane for keyboard plucks, which have no pull
// to read one from (radians): a pick crosses the string, a finger lifts it.
const PICK_KEY_ANGLE = (15 * Math.PI) / 180;
const PIZZ_KEY_ANGLE = (45 * Math.PI) / 180;

/** How far the bow may travel laterally (in bowX units) before it runs out of
 * hair — shared by steady strokes and pointer strokes alike. */
export const BOW_END = 1.2;

// Pointer acceleration feeds both stroke travel and the audio model.
const ACCEL_MAX = 2.2; // gesture gain at very fast speeds
const ACCEL_REF = 4.0; // gesture speed (world units/s) giving half the extra gain

// Steady strokes (the arrow keys, see input/keyboard.ts, and the recording):
// model bow speed while the stroke is held, and how fast that sweeps the bow's
// normalised travel. The travel rate is tuned for a ~3.5 s full-length stroke —
// a singing medium détaché that sits in the same speed band as an unhurried
// pointer stroke, so the keyboard and the mouse feel like the same bow. (The
// duration is fixed; the *visible* speed scales with the bow's on-screen size,
// faster on a wide desktop bow, so a held arrow no longer crawls across a stubby
// bow.) Also how fast the up/down arrows slide the contact point along the
// string. KEY_BOW_SPEED is the manual stroke speed at the *default* bow-speed
// setting; arrow strokes scale with the shared setting (autoBowSpeed, nudged by
// , / .) about that default, so one control governs both the manual and the
// auto bow and it responds live even mid-stroke. BOW_SPEED_DEFAULT mirrors the
// app state's initial autoBowSpeed.
const KEY_BOW_SPEED = 0.32;
const BOW_SPEED_DEFAULT = 0.22;
/** What a steady stroke gets up to at this bow-speed setting. */
export const steadySpeed = (setting: number): number => KEY_BOW_SPEED * (setting / BOW_SPEED_DEFAULT);
const KEY_BOW_XRATE = 2.1;
const KEY_CONTACT_RATE = 0.35;
// The attack of a steady stroke (ramp and bite) lives in ./keyAttack.ts.
// A pointer stroke, whose speed is the hand's own, gets a lighter bite.
const POINTER_BITE = 0.4;
// Bite when a moving bow crosses to another string. The new string is met at
// full bow speed, with no ramp to help it, so it takes more weight to catch the
// fundamental (MODEL_NOTES "Slurs that lock onto a harmonic"). A slow or heavy bow
// needs less, and would choke the string: the bite scales with speed ÷ force
// from this value at the default keyboard stroke, which is also its ceiling.
const CROSS_BITE_AMP = 2;
// The bow also meets the new string at least this share of the speaking length
// from the bridge, then eases back to where it is held. Any nearer, a string met
// at full speed slips several times a period, and can stay an octave or more high.
// A string stopped high enough is there already: from a fourth up, at the default
// contact point. See MODEL_NOTES "Crossings: where the bow meets the string".
const CROSS_BRIDGE_DISTANCE = 0.16;
const CROSS_SHIFT_HOLD_S = 0.1;
const CROSS_SHIFT_EASE_S = 0.15;

// Left-hand pizzicato: a finger pulls the string off sideways.
const LEFT_CONTACT = 0.08; // a fingertip, but its corner, not its pad
const LEFT_PLUCK_FORCE = [1, 1, 1, 1.5]; // by string: the E rings least

// How long the implement's flick lingers after a keyboard pluck (seconds).
const KEY_PLUCK_ANIM_S = 0.13;

// Pluck strength scales with the shared Pressure control (bowForce),
// normalised about PRESSURE_DEFAULT so that setting reproduces the original
// bend-only feel. KEY_PLUCK_BEND is the nominal pull a keyboard pluck stands
// in for (a mouse pluck measures the real bend); MAX_BEND maps to 1.
const PRESSURE_DEFAULT = 0.45; // mirrors the app state's initial bowForce
const KEY_PLUCK_BEND = 0.8;

// [ / ] ramp the bow pressure while held, over the HUD slider's range.
const KEY_FORCE_RATE = 0.35;
const FORCE_MIN = 0.05;
const FORCE_MAX = 1.2;

// ; / ' roll the hair off and onto the string while held (a full sweep in ~2.5 s, as for the pressure).
const KEY_HAIR_RATE = 0.36;

// Portamento (Shift + a finger key): exponential approach rate of the finger
// toward its target position — fast at first, easing in, like a real slide.
const FINGER_GLIDE_RATE = 8;

export class Player {
  // --- held intentions, consumed in update

  /** A steady stroke: down bow, up bow, or none. A pointer stroke overrides it. */
  bowDir: Direction = 0;
  /** The next steady stroke sets the bow down already moving, at this share of its speed;
   * then it is 0 again, for strokes from rest. */
  landing = 0;
  /** Slide the contact point toward the bridge (1) or the nut (-1). */
  contactDir: Direction = 0;
  /** Lean into the string (1) or ease off (-1). */
  forceDir: Direction = 0;
  /** Flatten the bow hair (1) or tilt it onto its edge (-1). */
  hairDir: Direction = 0;
  /** Pen or touch pressure, scaling the bow weight live; -1 if there is none. */
  penPressure = -1;

  // --- what the scene draws

  /** True during a pointer stroke (startStroke to endStroke). */
  bowEngaged = false;
  bowPos = 0.88;
  bowVel = 0; // smoothed, model units
  bowX = 0; // lateral bow travel in [-BOW_END, BOW_END], drives the bow mesh
  grabbed: Grab | null = null;
  fingerPressure = 0; // ramped actual pressure
  // a keyboard pluck has no held gesture to show the implement, so it leaves a
  // brief flick (read by main.ts): `life` runs 1 -> 0 as the implement retracts
  // from its bent offset `dx` at contact point `p` back to rest.
  pluckAnim: { p: number; dx: number; life: number } | null = null;

  private pressureTarget = 0;
  private strokeDx = 0; // pointer movement accumulated since last update (world units)
  private worldPerTravel = 1; // pointer movement that makes one unit of bowX
  private autoBowDir = 1;
  private autoBowPhase = 0; // fraction of the way through the current stroke
  private autoBowSpan = 1; // the share of the full hair the current stroke uses
  // whether the auto-bow actually drove the bow last frame (false while a
  // pointer or steady stroke overrides it, even though state.autoBow is
  // still on) — resuming starts a new stroke from the bow's real position
  private autoBowActive = false;
  private keyPluckDir: -1 | 1 = 1; // alternates the snap of successive key plucks
  // every stroke starts with a little extra bow weight (the "bite") which
  // reliably pulls the string into the fundamental Helmholtz regime instead
  // of the double-slip octave
  private mainBite: Bite = { biteTimer: 999, crossBite: 0, crossTimer: 0, crossShift: 0 };
  private second: SecondString | null = null;
  private kept: number[] = []; // see keepFingers
  private fingerAt: number[] = []; // where each string was last stopped
  private latest = -1; // the string last chosen, added or fingered: see handString
  private bowedString: number; // the string under the bow last frame
  private wasAutoBow = false;
  private prevBowDir: Direction = 0;
  private wasSteadyBowing = false;
  private strokeTime = 0; // seconds since the current steady stroke began
  private fingerGlideTarget: number | null = null;
  private eased: number | null = null; // the finger's pressure on a slide, if not full
  private prevLeftMode: LeftMode;

  constructor(
    private state: PlayerState,
    private violin: Violin,
    private events: PlayerEvents = {}
  ) {
    this.bowedString = state.stringIdx;
    this.prevLeftMode = state.leftMode;
  }

  /** True while `bowDir` is driving a stroke (a pointer stroke always wins). */
  get steadyBowing(): boolean {
    return this.holdsBow && this.bowDir !== 0 && !this.bowEngaged;
  }

  /** Auto-bow is on, and there is a bow to do it with. */
  private get autoBowing(): boolean {
    return this.holdsBow && this.state.autoBow;
  }

  /** The right hand has the bow, not the pick or a plucking finger. */
  private get holdsBow(): boolean {
    return this.state.tool === "bow";
  }

  /** True while the bow is on the string, whatever moves it. */
  get bowing(): boolean {
    return this.bowEngaged || this.steadyBowing || this.autoBowing;
  }

  /** Bow weight actually applied to the string: the shared Pressure setting,
   * scaled live by pen/touch pressure when the pointer reports it. */
  private effectiveForce(): number {
    const { bowForce } = this.state;
    return this.penPressure > 0 ? bowForce * (0.3 + 1.5 * this.penPressure) : bowForce;
  }

  /** The applied bow weight as a 0..1 fraction of the Pressure range, read by
   * the render loop to flex the drawn stick (see tools.setBowFlex). */
  get bowPressure01(): number {
    return clamp(this.effectiveForce() / FORCE_MAX, 0, 1);
  }

  /** How near the bridge the finger goes, in its present mode. */
  private get fingerMax(): number {
    return this.state.leftMode === "touch" ? TOUCH_DRAG_MAX : FINGER_DRAG_MAX;
  }

  /** Lowest position the bow/pluck may take: always on the bridge side of a
   * stopped finger — the nut-side portion of the string is not modelled. */
  implementMin(): number {
    const { fingerOn, fingerPos } = this.state;
    const clearance = this.state.leftMode === "touch" ? TOUCH_BOW_CLEARANCE : BOW_CLEARANCE;
    const min = fingerOn ? Math.max(BOW_MIN, fingerPos + clearance) : BOW_MIN;
    // (a touch right at the bridge that now presses is still on its way back)
    return Math.min(BOW_MAX, this.second?.fingerOn ? Math.max(min, this.second.fingerPos + clearance) : min);
  }

  /** The other string of a double stop, for the scene to draw. */
  get secondString(): Readonly<Pick<SecondString, "string" | "fingerOn" | "fingerPos" | "fingerPressure">> | null {
    return this.second;
  }

  /** The fingers left down on strings without the bow, for the scene to draw. */
  get keptFingers(): { string: number; fingerPos: number }[] {
    return this.kept
      .filter((string) => string !== this.state.stringIdx && string !== this.second?.string && this.fingerAt[string] !== undefined)
      .map((string) => ({ string, fingerPos: this.fingerAt[string] }));
  }

  /** The string that a finger moves on when none is named (the number keys):
   * of a double stop, the one chosen, added or fingered last. */
  get handString(): number {
    return this.second?.string === this.latest ? this.latest : this.state.stringIdx;
  }

  // --- the left hand

  /** Switch the sounding string: the finger and the bow go to it together. From
   * a double stop, one of its strings plays on just as it is. */
  selectString(idx: number): void {
    if (this.second?.string === idx) this.swapStrings();
    this.second = null;
    this.latest = idx;
    this.state.stringIdx = idx;
    this.violin.selectString(idx);
    this.events.changed?.();
  }

  /**
   * Hold two neighbouring strings under one bow. A string already sounding stays
   * as it is unless its finger moves, and only what changes gets a new bite. With
   * `ready` the fingers are down before the bow arrives, as for the upper notes of
   * a chord, instead of landing now. stopFinger or liftFinger then act on the
   * first string (state.stringIdx), and selectString goes back to one.
   */
  doubleStop(a: Stop, b: Stop, ready = false): void {
    const { state } = this;
    // keep a string that plays on where it is, or make it the first
    if (this.second && ![a.string, b.string].includes(state.stringIdx) && [a.string, b.string].includes(this.second.string)) {
      this.swapStrings();
    }
    const [first, other] = b.string === state.stringIdx ? [b, a] : [a, b];
    if (this.second?.string !== other.string) {
      this.second = {
        string: other.string,
        fingerOn: false,
        fingerPos: 0,
        fingerPressure: 0,
        glideTarget: null,
        eased: null,
        bite: { biteTimer: 999, crossBite: 0, crossTimer: 0, crossShift: 0 },
        fresh: true,
      };
    }
    const moved = first.string !== state.stringIdx;
    state.stringIdx = first.string;
    this.violin.selectString(first.string, other.string);

    const target = LEFT_PRESSURE[state.leftMode];
    if (first.position === null) {
      if (state.fingerOn) this.liftFinger();
    } else {
      const p = clamp(first.position, FINGER_MIN, this.fingerMax);
      if (moved || !state.fingerOn || state.fingerPos !== p) this.stopFinger(p);
      if (ready || this.kept.includes(first.string)) this.fingerPressure = target;
    }
    const s = this.second;
    const p = other.position === null ? s.fingerPos : clamp(other.position, FINGER_MIN, this.fingerMax);
    const on = other.position !== null;
    if (on !== s.fingerOn || p !== s.fingerPos) s.bite.biteTimer = 0;
    s.fingerOn = on;
    s.fingerPos = p;
    s.glideTarget = null;
    s.eased = null;
    if (on && (ready || (s.fresh && this.kept.includes(s.string)))) s.fingerPressure = target;
    this.events.changed?.();
  }

  /**
   * Bow this string as well, open (null) or with a finger at `position`, along with
   * the neighbour already held. If it is held already, only its finger moves. False,
   * with nothing done, when no neighbour of it is held.
   */
  addString(idx: number, position: number | null): boolean {
    const { state, second } = this;
    if (state.stringIdx !== idx && Math.abs(state.stringIdx - idx) === 1 && second?.string !== idx) {
      this.doubleStop({ string: state.stringIdx, position: state.fingerOn ? state.fingerPos : null }, { string: idx, position });
    } else if (second && state.stringIdx !== idx && second.string !== idx && Math.abs(second.string - idx) === 1) {
      const at = second.glideTarget ?? second.fingerPos;
      this.doubleStop({ string: second.string, position: second.fingerOn ? at : null }, { string: idx, position });
    } else if (second && (state.stringIdx === idx || second.string === idx)) {
      if (position === null) this.liftFinger(idx);
      else this.stopFinger(position, false, idx);
    } else return false;
    this.latest = idx;
    return true;
  }

  /** Of a double stop, the string that the next finger is for (see handString). */
  fingerNext(idx: number): void {
    this.latest = idx;
  }

  /** Only a bow sounds two strings. For a pluck, keep the one fingered last. The
   * tool can change at any time, so whatever plucks asks for this first. */
  leavePair(): void {
    if (this.second && !this.holdsBow) this.selectString(this.handString);
  }

  /** The second string's part of a finger landing, moving or lifting. */
  private moveSecond(s: SecondString, on: boolean, position: number, glide: boolean): void {
    const p = clamp(position, FINGER_MIN, this.fingerMax);
    s.eased = null;
    if (glide && s.fingerOn) s.glideTarget = p;
    else {
      s.fingerPos = p;
      s.glideTarget = null;
      if (this.bowing) s.bite.biteTimer = 0;
    }
    s.fingerOn = on;
    this.latest = s.string;
    this.events.changed?.();
  }

  /** The two strings of a double stop change places: nothing is heard. */
  private swapStrings(): void {
    const { state, second: s } = this;
    if (!s) return;
    this.second = {
      string: state.stringIdx,
      fingerOn: state.fingerOn,
      fingerPos: this.fingerGlideTarget ?? state.fingerPos,
      fingerPressure: this.fingerPressure,
      glideTarget: null,
      eased: this.eased,
      bite: this.mainBite,
      fresh: this.bowedString !== state.stringIdx,
    };
    state.stringIdx = s.string;
    state.fingerOn = s.fingerOn;
    state.fingerPos = s.glideTarget ?? s.fingerPos;
    this.fingerPressure = s.fingerPressure;
    this.pressureTarget = s.fingerOn ? LEFT_PRESSURE[state.leftMode] : 0;
    this.fingerGlideTarget = null;
    this.eased = s.eased;
    this.mainBite = s.bite;
    if (!s.fresh) this.bowedString = s.string; // already under the bow: no crossing
  }

  /** Put the finger down with its centre at `position`, or move it there. With
   * `glide`, a finger already down slides there (portamento) instead of jumping.
   * `string` is either string of a double stop. */
  stopFinger(position: number, glide = false, string = this.state.stringIdx): void {
    const { state } = this;
    if (this.second?.string === string) return this.moveSecond(this.second, true, position, glide);
    this.eased = null;
    this.latest = state.stringIdx;
    const p = clamp(position, FINGER_MIN, this.fingerMax);
    this.prevLeftMode = state.leftMode; // placed for this mode: nothing to roll
    if (glide && state.fingerOn) {
      this.fingerGlideTarget = p;
    } else {
      state.fingerPos = p;
      this.fingerGlideTarget = null;
      this.rearticulate();
    }
    state.fingerOn = true;
    this.pressureTarget = LEFT_PRESSURE[state.leftMode];
    if (this.kept.includes(state.stringIdx) && this.bowedString !== state.stringIdx) this.fingerPressure = this.pressureTarget;
    this.events.changed?.();
  }

  /** Carry the finger along the string by hand: a glissando, with no new attack. With
   * `pressure`, it has only that much of its weight, until it is moved again. */
  slideFinger(position: number, string = this.state.stringIdx, pressure?: number): void {
    this.latest = string;
    const eased = pressure === undefined ? null : pressure * LEFT_PRESSURE[this.state.leftMode];
    if (this.second?.string === string) {
      this.second.eased = eased;
      this.second.fingerPos = clamp(position, FINGER_MIN, this.fingerMax);
      this.second.glideTarget = null;
      this.events.changed?.();
      return;
    }
    this.eased = eased;
    this.state.fingerPos = clamp(position, FINGER_MIN, this.fingerMax);
    this.prevLeftMode = this.state.leftMode;
    this.fingerGlideTarget = null; // the hand takes over from any glide
    this.events.changed?.();
  }

  /** Leave the fingers on these strings down when the bow goes elsewhere, so that they ring on; the
   * others relax. A finger that was down does not land again when the bow comes back. */
  keepFingers(strings: number[]): void {
    this.kept = strings;
    this.violin.keepFingers(strings);
  }

  liftFinger(string = this.state.stringIdx): void {
    if (this.second?.string === string) return this.moveSecond(this.second, false, this.second.fingerPos, false);
    this.state.fingerOn = false;
    this.eased = null;
    this.pressureTarget = 0;
    this.fingerGlideTarget = null;
    this.rearticulate();
    this.events.changed?.();
  }

  /** Put the finger back as it was before a stop that turned out not to be
   * meant, with no new attack. */
  restoreFinger(on: boolean, position: number): void {
    const { state } = this;
    state.fingerOn = on;
    state.fingerPos = position;
    this.fingerGlideTarget = null;
    this.pressureTarget = !on ? 0 : LEFT_PRESSURE[state.leftMode];
    this.events.changed?.();
  }

  // --- pointer strokes: the hand moves the bow

  /** Set the bow on the string at `position`, with `bowX` of its travel there. */
  startStroke(position: number, bowX: number): void {
    this.bowEngaged = true;
    this.bowPos = clamp(position, this.implementMin(), BOW_MAX);
    this.bowX = clamp(bowX, -BOW_END, BOW_END);
    this.strokeDx = 0;
    this.bowVel = 0;
    this.newBite();
  }

  /** Move the bow `dx` world units across the string, `worldPerTravel` of them
   * to a unit of bowX. The travel does not affect the sounding speed. */
  moveStroke(position: number, dx: number, worldPerTravel: number): void {
    this.strokeDx += dx;
    this.worldPerTravel = worldPerTravel;
    this.bowPos = clamp(position, this.implementMin(), BOW_MAX);
  }

  endStroke(): void {
    this.bowEngaged = false;
    if (!this.autoBowing) this.violin.setBowOn(false);
  }

  // --- plucks

  /** Take hold of the string at `position`. */
  grab(position: number): void {
    this.leavePair();
    this.grabbed = { p: clamp(position, this.implementMin(), BOW_MAX), dx: 0, along: 0 };
  }

  /** Bend the grabbed string, by world units across and along it. The contact
   * point stays where it was grabbed; moving along the string tilts the pull. */
  pull(dx: number, along: number): void {
    if (!this.grabbed) return;
    const pull = readPull(dx, along, MAX_BEND);
    this.grabbed.dx = pull.dx;
    this.grabbed.along = pull.along;
  }

  /** Let go of the grabbed string without plucking it: the gesture was taken
   * away (a cancelled touch), not finished. */
  cancelGrab(): void {
    this.grabbed = null;
  }

  /** Let the grabbed string go. */
  release(): void {
    const g = this.grabbed;
    if (!g) return;
    this.grabbed = null;
    const pull = readPull(g.dx, g.along, MAX_BEND);
    const bend = pull.bend / MAX_BEND;
    // a steep pull still sets the string swinging sideways, by its share
    // of the bend, though it was barely held aside
    const swing = Math.max(Math.abs(g.dx), pull.bend * Math.cos(pull.angle));
    if (bend > 0.015) this.doPluck(g.p, this.pluckForce(bend), g.dx < 0 ? -swing : swing, pull.angle);
  }

  /** Pluck the active string in one go, with no pull to measure (Space / arrow
   * keys in the pick or pizz tool). The contact point is the current bow
   * position — moved by the up/down arrows — and the strength follows the
   * bow-pressure keys ([ / ]), the same control that sets bow weight. `dir`
   * bends the string that way for the snap animation; omit it to alternate, so a
   * run of plucks flicks side to side like repeated strokes. */
  pluck(dir?: -1 | 1): void {
    this.leavePair();
    const p = clamp(this.bowPos, this.implementMin(), BOW_MAX);
    if (dir === undefined) dir = this.keyPluckDir = (-this.keyPluckDir as -1 | 1);
    // no real bend to measure, so stand in a nominal pull; Pressure scales it
    const force = this.pluckForce(KEY_PLUCK_BEND);
    const dx = dir * MAX_BEND * Math.min(1, force / 1.2);
    this.doPluck(p, force, dx, this.state.tool === "pick" ? PICK_KEY_ANGLE : PIZZ_KEY_ANGLE);
    // show the plectrum/fingertip flicking off the string (mouse plucks show it
    // via `grabbed`; a key pluck is instantaneous, so animate the retract)
    this.pluckAnim = { p, dx, life: 1 };
  }

  /** Left-hand pizzicato, `at` (fraction from the nut) just past the finger now on the
   * string, or on the open string, while the right hand holds the bow off it. */
  pluckLeftHand(at: number): void {
    const { state } = this;
    this.bowDir = 0;
    if (state.fingerOn) this.fingerPressure = LEFT_PRESSURE.press; // down before the pull
    this.violin.setBowOn(false);
    this.violin.pluck(Math.max(this.bowPos, this.implementMin()), LEFT_PLUCK_FORCE[state.stringIdx], LEFT_CONTACT, PIZZ_KEY_ANGLE, at);
    this.events.plucked?.(at, MAX_BEND * 0.6, state.fingerOn ? fingerStop(state.fingerPos) : 0);
  }

  /** Pluck force for a string pulled to `bend01` of the maximum, scaled by the
   * shared Pressure control so the slider/[ ] keys drive pluck strength as well
   * as bow weight (default Pressure reproduces the old bend-only force). */
  private pluckForce(bend01: number): number {
    return clamp(bend01 * 1.2 * (this.state.bowForce / PRESSURE_DEFAULT), 0.02, 1.4);
  }

  /** Excite the active string and report its release, for its ring-down to be
   * drawn. `dx` is the bend for the visual snap, `angle` the pull's tilt out of
   * the bowing plane. */
  private doPluck(p: number, force: number, dx: number, angle: number): void {
    // the string is released from the bend it is holding; each implement sets
    // how much of the pull reaches it and how sharp a corner it leaves behind
    // — a plectrum releases an almost ideal one (bright), a fingertip a
    // rounded one (mellow). See StringSim.pluck.
    const { tool, fingerOn, fingerPos } = this.state;
    if (tool === "pick") this.violin.pluck(p, force * PICK_HOOK, PICK_CONTACT, angle);
    else this.violin.pluck(p, force * PIZZ_HOOK, PIZZ_CONTACT, angle);
    // vibration starts at the fingertip's bridge-side edge (the node)
    const stopped =
      fingerOn && this.fingerPressure > STOP_PRESSURE ? fingerStop(fingerPos, this.fingerPressure) : 0;
    this.events.plucked?.(p, dx, stopped);
  }

  // --- the attack

  /** A finger landing or lifting under a live stroke re-triggers the bow
   * "bite" (as a player re-articulates with a touch of extra weight), so the
   * new string length recaptures Helmholtz instead of choking to a whisper. */
  private rearticulate(): void {
    if (this.bowing) this.mainBite.biteTimer = 0;
  }

  /** A new stroke takes its own bite, whatever was left of a crossing's. */
  private newBite(): void {
    for (const b of this.bites()) {
      b.biteTimer = 0;
      b.crossBite = 0;
      b.crossShift = 0;
    }
  }

  private bites(): Bite[] {
    return this.second ? [this.mainBite, this.second.bite] : [this.mainBite];
  }

  /** Force multiplier now on one string, for a stroke whose own bite is `stroke`. */
  private bite(stroke: number, on = this.mainBite): number {
    return Math.max(
      keyBite(on.biteTimer, { ...KEY_ATTACK, bite: stroke }),
      keyBite(on.crossTimer, { ...KEY_ATTACK, bite: on.crossBite })
    );
  }

  /** Where the bow touches the string: at bowPos, but for a moment after a
   * crossing further from the bridge. One bow has one contact point, so of two
   * strings the one that needs more decides. */
  private contactPoint(): number {
    const shifts = this.bites().map((b) => {
      const left = 1 - (b.crossTimer - CROSS_SHIFT_HOLD_S) / CROSS_SHIFT_EASE_S;
      return b.crossShift * clamp(left, 0, 1);
    });
    return Math.max(this.implementMin(), this.bowPos - Math.max(...shifts));
  }

  /** Move the bow at bowVel, with `force` and its bite on each string. Two strings
   * each take the weight they would alone, so the bow leans in with the sum and
   * tilts toward the one that needs more (MODEL_NOTES "Double stops"). */
  private draw(force: number, stroke: number, atLeast = 1): void {
    const weight = Math.max(this.bite(stroke), atLeast);
    if (!this.second) {
      this.violin.setBow(true, this.bowVel, force * weight, this.contactPoint());
      return;
    }
    const other = Math.max(this.bite(stroke, this.second.bite), atLeast);
    this.violin.setBow(true, this.bowVel, force * (weight + other), this.contactPoint(), other / (weight + other));
  }

  // --- playing on

  /** Advance by `dt` seconds and set the violin's controls. */
  update(dt: number): void {
    // decay the keyboard-pluck flick (see pluck / main.ts)
    if (this.pluckAnim) {
      this.pluckAnim.life -= dt / KEY_PLUCK_ANIM_S;
      if (this.pluckAnim.life <= 0) this.pluckAnim = null;
    }
    this.leavePair();
    this.updateFinger(dt);
    // pushed continuously, so that a slider move takes effect whether or not a stroke is in progress
    this.violin.setBowHair(this.bowHair);
    this.updateHeldControls(dt);
    this.updateBow(dt);
  }

  private updateFinger(dt: number): void {
    const { state } = this;
    // Press <-> Half under a held finger: the flesh flattens more or less, so
    // the finger rolls that far the other way and the note stays put
    if (state.leftMode !== this.prevLeftMode) {
      if (state.fingerOn && state.leftMode !== "touch" && this.prevLeftMode !== "touch") {
        const roll = LEFT_PRESSURE[this.prevLeftMode] - LEFT_PRESSURE[state.leftMode];
        const from = this.fingerGlideTarget ?? state.fingerPos;
        this.fingerGlideTarget = clamp(from + FINGER_RADIUS * roll, FINGER_MIN, this.fingerMax);
      }
      const s = this.second;
      if (s?.fingerOn && state.leftMode !== "touch" && this.prevLeftMode !== "touch") {
        const roll = LEFT_PRESSURE[this.prevLeftMode] - LEFT_PRESSURE[state.leftMode];
        s.glideTarget = clamp((s.glideTarget ?? s.fingerPos) + FINGER_RADIUS * roll, FINGER_MIN, this.fingerMax);
      }
      this.prevLeftMode = state.leftMode;
    }
    // a touch right at the bridge, or on its way there, is too near it to press
    if (state.fingerOn && (this.fingerGlideTarget ?? state.fingerPos) > this.fingerMax) this.fingerGlideTarget = this.fingerMax;
    if (this.second?.fingerOn && (this.second.glideTarget ?? this.second.fingerPos) > this.fingerMax) this.second.glideTarget = this.fingerMax;
    // portamento: the finger slides toward its target position
    if (this.fingerGlideTarget !== null && state.fingerOn) {
      const d = this.fingerGlideTarget - state.fingerPos;
      if (Math.abs(d) < 0.002) {
        state.fingerPos = this.fingerGlideTarget;
        this.fingerGlideTarget = null;
      } else {
        state.fingerPos += d * Math.min(1, dt * FINGER_GLIDE_RATE);
      }
    }

    // finger pressure ramp: a landing finger is firm within a frame or two. Any
    // slower and it lingers as a light touch, which can start a harmonic
    const rate = this.pressureTarget > this.fingerPressure ? 30 : 22;
    this.fingerPressure +=
      (this.pressureTarget * (state.fingerOn ? 1 : 0) - this.fingerPressure) *
      Math.min(1, dt * rate);
    if (state.fingerOn) this.pressureTarget = LEFT_PRESSURE[state.leftMode];
    if (this.eased !== null) this.fingerPressure = this.eased;
    state.fingerPressure = this.fingerPressure;
    this.violin.setFinger(state.fingerOn, state.fingerPos, this.fingerPressure);
    if (state.fingerOn) this.fingerAt[state.stringIdx] = state.fingerPos;

    const s = this.second;
    if (s) {
      if (s.glideTarget !== null) {
        const d = s.glideTarget - s.fingerPos;
        const there = Math.abs(d) < 0.002;
        s.fingerPos = there ? s.glideTarget : s.fingerPos + d * Math.min(1, dt * FINGER_GLIDE_RATE);
        if (there) s.glideTarget = null;
      }
      const target = s.fingerOn ? LEFT_PRESSURE[state.leftMode] : 0;
      s.fingerPressure += (target - s.fingerPressure) * Math.min(1, dt * (target > s.fingerPressure ? 30 : 22));
      if (s.eased !== null) s.fingerPressure = s.eased;
      this.violin.setSecondFinger(s.fingerOn, s.fingerPos, s.fingerPressure);
      if (s.fingerOn) this.fingerAt[s.string] = s.fingerPos;
    }
  }

  /** How much of the hair is on the string: see ON_EDGE. Also for the scene to draw. */
  get bowHair(): number {
    const { state, second } = this;
    // of two strings the longer decides, as the bow is nearest the bridge for that
    const sounding = Math.max(...[state, ...(second ? [second] : [])].map((s) => (s.fingerOn ? Math.max(0.05, 1 - s.fingerPos) : 1)));
    const away = (1 - this.contactPoint()) / sounding;
    const flat = Math.max(0, Math.min(1, (away - ON_EDGE.at) / (ON_EDGE.near - ON_EDGE.at)));
    const touched = state.leftMode === "touch" && (state.fingerOn || !!second?.fingerOn); // one bow for both
    const most = touched ? ON_EDGE.least : ON_EDGE.least + (1 - ON_EDGE.least) * flat;
    return Math.min(state.bowHair, most);
  }

  /** The contact point, pressure and hair, as their keys are held. */
  private updateHeldControls(dt: number): void {
    const { state } = this;
    // a finger sliding up under a held bow/stroke pushes it toward the bridge
    this.bowPos = clamp(this.bowPos, this.implementMin(), BOW_MAX);

    // slide the bow's contact point toward the nut/bridge
    if (this.contactDir !== 0 && !this.bowEngaged) {
      this.bowPos = clamp(
        this.bowPos + this.contactDir * KEY_CONTACT_RATE * dt,
        this.implementMin(),
        BOW_MAX
      );
    }

    // lean into / ease off the string, live even mid-stroke
    if (this.forceDir !== 0) {
      state.bowForce = clamp(
        state.bowForce + this.forceDir * KEY_FORCE_RATE * dt,
        FORCE_MIN,
        FORCE_MAX
      );
      this.events.changed?.();
    }

    // tilt the bow-hair flatter / onto the edge — a bow property, so only
    // while bowing (the Hair control greys out in the pluck tools)
    if (this.hairDir !== 0 && state.tool === "bow") {
      state.bowHair = clamp(state.bowHair + this.hairDir * KEY_HAIR_RATE * dt, BOW_HAIR.least, BOW_HAIR.most);
      this.events.changed?.();
    }
  }

  private updateBow(dt: number): void {
    const { state } = this;
    const force = this.effectiveForce();

    // the bow was put down mid-stroke, for the pick or to pluck
    if (this.bowEngaged && !this.holdsBow) this.endStroke();

    // a string crossing under a moving bow (a new stroke resets this below)
    const cross = (b: Bite, stoppedAt: number): void => {
      if (!this.bowing) return;
      // in a steady stroke still gathering speed, as in a rolled chord, lean in for the
      // speed it is heading for: weight for the speed so far is soon too little
      const ramp = this.steadyBowing ? Math.max(0.01, keyRamp(this.strokeTime)) : 1;
      const speed = Math.abs(this.bowVel) / ramp;
      const need = (speed / KEY_BOW_SPEED) * (PRESSURE_DEFAULT / Math.max(0.01, force));
      b.crossBite = CROSS_BITE_AMP * Math.min(1, need);
      b.crossShift = Math.max(0, this.bowPos - (1 - CROSS_BRIDGE_DISTANCE * (1 - stoppedAt)));
      b.crossTimer = 0;
      b.biteTimer = 0;
    };
    if (state.stringIdx !== this.bowedString) {
      this.bowedString = state.stringIdx;
      cross(this.mainBite, state.fingerOn ? fingerStop(state.fingerPos) : 0);
    }
    if (this.second?.fresh) {
      const s = this.second;
      s.fresh = false;
      cross(s.bite, s.fingerOn ? fingerStop(s.fingerPos) : 0);
    }
    for (const b of this.bites()) {
      b.biteTimer += dt;
      b.crossTimer += dt;
    }

    if (this.bowEngaged) this.pointerStroke(dt, force);
    else if (this.steadyBowing) this.steadyStroke(dt, force);
    else if (this.autoBowing) this.autoStroke(dt);

    // letting go of a steady stroke or switching auto-bow off lifts the
    // bow, and so does changing to a pluck tool while either plays
    if (!this.bowing && (this.wasSteadyBowing || this.wasAutoBow)) this.violin.setBowOn(false);
    this.wasSteadyBowing = this.steadyBowing;
    this.prevBowDir = this.steadyBowing ? this.bowDir : 0;
    this.wasAutoBow = this.autoBowing;
    this.autoBowActive = !this.bowEngaged && !this.steadyBowing && this.autoBowing;
  }

  private pointerStroke(dt: number, force: number): void {
    // Map the accelerated gesture onto the available stroke. Audio
    // velocity depends only on the gesture, independent of framing.
    const dxWorld = this.strokeDx;
    this.strokeDx = 0;
    const raw = dxWorld / Math.max(1e-3, dt);
    const gain = 1 + (ACCEL_MAX - 1) * (Math.abs(raw) / (Math.abs(raw) + ACCEL_REF));
    this.bowX = clamp(this.bowX + (dxWorld * gain) / this.worldPerTravel, -BOW_END, BOW_END);
    const target = clamp(raw * gain * 0.06, -0.75, 0.75);
    this.bowVel += (target - this.bowVel) * Math.min(1, dt * 12);
    this.draw(force, POINTER_BITE);
  }

  private steadyStroke(dt: number, force: number): void {
    if (this.bowDir !== this.prevBowDir) {
      // a fresh stroke or a bow change gets the starting "bite"
      this.newBite();
      this.strokeTime = this.landing * KEY_ATTACK.rampS;
      this.landing = 0;
    }
    this.strokeTime += dt;
    // the bow simply meets its limit and stops: the stroke dies away when it
    // runs out of hair at either end, and pressing the same direction again
    // stays put — flipping direction (a bow change) is what recovers travel
    // and keeps the sound going
    const atEnd = this.bowDir > 0 ? this.bowX >= BOW_END : this.bowX <= -BOW_END;
    if (atEnd) {
      this.bowVel += (0 - this.bowVel) * Math.min(1, dt * 10);
    } else {
      // linear attack: force held up (the bite) while speed rises gently
      // from zero reliably captures the Helmholtz fundamental instead of
      // a higher slip regime
      const ramp = keyRamp(this.strokeTime);
      // scale the tuned default speed by the shared bow-speed setting, so
      // , / . slow down / speed up the arrow-key strokes too, live
      this.bowVel = this.bowDir * steadySpeed(this.state.autoBowSpeed) * ramp;
    }
    this.bowX = clamp(this.bowX + this.bowVel * KEY_BOW_XRATE * dt, -BOW_END, BOW_END);
    this.draw(force, KEY_ATTACK.bite);
  }

  private autoStroke(dt: number): void {
    const { autoBowSpeed, bowForce } = this.state;
    // the détaché's stroke length tracks its speed setting, so a faster
    // auto-bow visibly sweeps faster (and a slow one lingers), landing in the
    // same fast→slow band as the manual strokes rather than a fixed tempo.
    const fullStroke = clamp(0.57 / Math.max(0.02, autoBowSpeed), 0.6, 40);
    if (!this.autoBowActive || this.autoBowPhase >= 1) {
      // a new stroke. Taking over (a fresh Space, or resuming after a
      // pointer/arrow override) it heads for the far end of the hair;
      // otherwise the last one is out of hair and this is the bow change.
      // Either way it starts from rest, wherever the bow actually is, and is
      // as long as the hair it has left — so the bow never jumps, and never
      // hits the string already at speed.
      this.autoBowDir = this.autoBowActive ? -this.autoBowDir : this.bowX > 0 ? -1 : 1;
      this.autoBowSpan = Math.abs(this.autoBowDir * BOW_END - this.bowX) / (2 * BOW_END);
      this.autoBowPhase = 0;
      this.newBite();
    }
    const stroke = fullStroke * this.autoBowSpan;
    this.autoBowPhase = Math.min(1, this.autoBowPhase + dt / stroke);
    // speed follows a player's profile through the stroke, starting and
    // ending at rest: keeping the force up while speed gathers avoids kicking
    // the string into the double-slip (octave) regime. The profile averages
    // 1, so it moves bow about within the stroke without using more of it.
    const shape = strokeSpeed(this.autoBowPhase, stroke);
    this.bowVel = this.autoBowDir * autoBowSpeed * (1 - EDGE_S / stroke) * shape;
    // the drawn bow travels at the speed that is sounding (positive bowVel
    // sweeps frog -> tip, as for pointer/arrow strokes)
    this.bowX = clamp(
      this.bowX + this.autoBowDir * ((2 * BOW_END) / fullStroke) * shape * dt,
      -BOW_END,
      BOW_END
    );
    // lean in as the bow runs faster than its average, keeping the force
    // the string can take in step with the speed (measurably steadier into
    // the bow change); never ease off below the setting, which would thin
    // out the attack
    const lean = Math.max(1, shape);
    // Starting from rest wants the keyboard strokes' heavier bite. The two
    // don't multiply: a string crossing's bite already allows for the speed.
    this.draw(bowForce, KEY_ATTACK.bite, lean);
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}
