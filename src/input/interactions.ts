/**
 * Pointer interaction layer. The fingerboard, directly over and just beside the
 * strings, belongs to the left hand: a tap there stops whichever string lane
 * the touch is nearest — touching a different string moves the finger (and the
 * bow, which always plays the finger's string) over to it — a drag glissandos,
 * and the drag may carry the finger past the board's end toward the bridge.
 * Everything else is the right hand — below the board, or reaching in from the
 * flanks to either side, where a lone touch can bow or pizz sul tasto without a
 * stop. Tapping a latched finger re-places it (just like tapping the empty
 * string there, so it may shift slightly onto the snap target); it lifts when
 * flicked sideways off its string, and a tap above the nut or in the top-left
 * corner of the play area lifts the hand too. Multi-touch works: one finger holds a stop
 * while another bows, and a second touch on the board clearly to the bridge
 * side of a held stop is the right hand playing over the board (sul tasto /
 * pizz).
 *
 * In the pluck tools (pizz / pick) the right hand claims one more thing: any
 * left/right swipe, wherever it starts. Plucking is a gesture ACROSS the
 * string, so a sideways flick that begins on the board grabs and plucks
 * instead of stopping — the stop it laid down on landing is taken back, and a
 * stop already held is left untouched on its own string (see restoreLeftHand)
 * — while taps and drags along the string stay the left hand's, exactly as
 * under the bow. (Bowing needs no such rule: a stroke is a sideways swipe too,
 * but it mostly happens off the board, beside the strings, anyway.)
 */
import { SceneView, STRING_LEN, BRIDGE_RISE } from "../scene/scene";
import { BOW_HAIR_SPAN } from "../scene/tools";
import { laneX, N_LANES } from "../scene/lanes";
import { engine } from "../audio/engine";
import { state, notify, FINGERBOARD_END, FINGER_RADIUS, fingerStop, BOW_HAIR_UI_MAX, LEFT_PRESSURE, STOP_PRESSURE } from "../state";
import { KEY_ATTACK, keyBite, keyRamp } from "./keyAttack";
import { readPull } from "./pluck";
import { snapFinger } from "./snap";
import { EDGE_S, strokeSpeed } from "./strokeProfile";
import type { GrabState } from "../scene/visualString";

/** Bow and plucks alike may reach well over the fingerboard (sul tasto). */
export const BOW_MIN = 0.48;
// The bridge is drawn lifted by BRIDGE_RISE (its base at the f-hole lower-eye
// line), so its crown — where the string breaks and the hair should stop — is
// at sToY(1) + BRIDGE_RISE, i.e. the string coordinate 1 - BRIDGE_RISE/STRING_LEN.
// Stop the bow just there so the hair meets the top of the bridge rather than
// running down toward STRING_BOT (which is below the lifted bridge).
export const BOW_MAX = 1 - BRIDGE_RISE / STRING_LEN;
// Minimum gap kept between a stopped finger and the bow contact: the bow always
// sits on the bridge side of the finger, with at least this much string between
// them (see implementMin) — roughly the width the bow itself needs.
const BOW_CLEARANCE = 0.06;
// fingerPos is the fingertip CENTRE; letting it slide a radius up onto the nut
// puts the note's terminating edge on the nut, i.e. the open string
const FINGER_MIN = -FINGER_RADIUS;
// A tap only ever lands on the fingerboard (s < FINGERBOARD_END), but a drag
// may carry the finger on past the board's end toward the bridge — as far up as
// a bow can still fit between it and the bridge, i.e. one bow-clearance short of
// the bow's own bridge-side limit (about a bow-width from the bridge).
const FINGER_DRAG_MAX = BOW_MAX - BOW_CLEARANCE;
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

// Lateral half-width (world units) of the left-hand catch on the fingerboard: a
// touch within this of the strings' centre line stops the string, while one
// further out to either side is the right hand reaching in (bow contact / pizz)
// — so an open string can be bowed or plucked sul tasto from just beside the
// board, no stop needed. The strings span ~±0.19 and the board ~±0.24, so this
// stays comfortably wider than the board while leaving the flanks to the bow.
export const LEFT_CATCH_X = 0.45;
// A left-hand touch catches the string lane laterally nearest to it, with the
// current string winning near-ties (within this world-unit margin) so a touch
// dead between two lanes doesn't hop strings.
const LANE_STICKY = 0.02;
// A latched finger no longer lifts on a tap (the tap just leaves it latched —
// friendlier under touch, where taps land imprecisely). Instead it lifts when
// flicked sideways off its string: at least this far laterally (world units),
// and clearly more lateral than along the string.
//
// In the pluck tools the same sideways flick means something else — it is the
// pluck itself (see leftUndo / onMove), since a pizzicato is a swipe across
// the string, not along it — so the lift gesture there is the nut tap, the
// corner tap or Esc.
const LIFT_SWIPE_X = 0.12;
// The same touch turns into a glissando drag instead once it travels this far
// (world units) predominantly *along* the string — the world-unit twin of the
// 0.012-of-string-length threshold used for an ordinary placing drag.
const DRAG_ALONG = 0.045;
// Tapping the top-left corner of the play area — nut-ward of this fraction of
// the string, out beyond the board's left flank — lifts the hand (all
// fingers): a big, easy "clear" target for touch play, well away from every
// other tap target (main.ts keeps the tool ghosts out of it too). The right
// flank stays a bow/pizz reach-in zone at every height.
export const LIFT_ZONE_S = 0.3;
// While a finger already holds a stop, a second touch over the strings counts
// as the right hand (sul tasto / pizz over the board) only this far or more
// toward the bridge from the stop; nearer than that it is ambiguous and ignored
// so it can't be taken for a second stop. Comfortably more than BOW_CLEARANCE.
const SECOND_TOUCH_GAP = 0.12;

// How far the bow may travel laterally (in bowX units) before it runs out of
// hair — shared by keyboard strokes and pointer strokes alike.
export const BOW_END = 1.2;

// Pointer acceleration feeds both stroke travel and the audio model.
// On narrow screens bowWorldGain also maps a shorter swipe to the same
// fraction of a stroke, without increasing the audio velocity.
const ACCEL_MAX = 2.2; // gesture gain at very fast speeds
const ACCEL_REF = 4.0; // gesture speed (world units/s) giving half the extra gain

// Keyboard bowing (arrow keys, see input/keyboard.ts): model bow speed while a
// stroke key is held, and how fast that sweeps the bow's normalised travel. The
// travel rate is tuned for a ~3.5 s full-length stroke — a singing medium
// détaché that sits in the same speed band as an unhurried pointer stroke, so
// the keyboard and the mouse feel like the same bow. (The duration is fixed;
// the *visible* speed scales with the bow's on-screen size, faster on a wide
// desktop bow, so a held arrow no longer crawls across a stubby bow.) Also how
// fast the up/down arrows slide the contact point along the string.
// KEY_BOW_SPEED is the manual stroke speed at the *default* bow-speed setting;
// arrow strokes scale with the shared setting (state.autoBowSpeed, nudged by
// , / .) about that default, so one control governs both the manual and the
// auto bow and it responds live even mid-stroke. BOW_SPEED_DEFAULT mirrors the
// state's initial autoBowSpeed.
const KEY_BOW_SPEED = 0.32;
const BOW_SPEED_DEFAULT = 0.22;
const KEY_BOW_XRATE = 2.1;
const KEY_CONTACT_RATE = 0.35;
// The attack of a keyboard stroke (ramp and bite) lives in ./keyAttack.ts.
// Bite when a moving bow crosses to another string. The new string is met at
// full bow speed, with no ramp to help it, so it takes more weight to catch the
// fundamental (MODEL_NOTES "Slurs that lock onto a harmonic"). A slow or heavy bow
// needs less, and would choke the string: the bite scales with speed ÷ force
// from this value at the default keyboard stroke, which is also its ceiling.
const CROSS_BITE_AMP = 2;

// How long the implement's flick lingers after a keyboard pluck (seconds).
const KEY_PLUCK_ANIM_S = 0.13;

// Pluck strength scales with the shared Pressure control (state.bowForce),
// normalised about PRESSURE_DEFAULT so that setting reproduces the original
// bend-only feel. KEY_PLUCK_BEND is the nominal pull a keyboard pluck stands
// in for (a mouse pluck measures the real bend); MAX_BEND maps to 1.
const PRESSURE_DEFAULT = 0.45; // mirrors state's initial bowForce
const KEY_PLUCK_BEND = 0.8;

// [ / ] ramp the bow pressure while held, over the HUD slider's range.
const KEY_FORCE_RATE = 0.35;
const FORCE_MIN = 0.05;
const FORCE_MAX = 1.2;

// ; / ' ramp the bow-hair width (tilt) while held, over the Hair slider's range
// (a full sweep in ~2.5 s, matching the pressure feel scaled to the range).
const KEY_HAIR_RATE = 0.03;

// Portamento (Shift + a finger key): exponential approach rate of the finger
// toward its target position — fast at first, easing in, like a real slide.
const FINGER_GLIDE_RATE = 8;

export class Interactions {
  // public state read by the render loop
  grabbed: GrabState | null = null;
  bowEngaged = false;
  bowPos = 0.88;
  bowVel = 0; // smoothed, model units
  bowX = 0; // lateral bow travel in [-BOW_END, BOW_END], drives the bow mesh
  hover: { s: number; x: number } | null = null;
  fingerPressure = 0; // ramped actual pressure
  // a keyboard pluck has no held gesture to show the implement, so it leaves a
  // brief flick (read by main.ts): `life` runs 1 -> 0 as the implement retracts
  // from its bent offset `dx` at contact point `p` back to rest.
  pluckAnim: { p: number; dx: number; life: number } | null = null;
  // keyboard bowing intents (written by input/keyboard.ts, consumed in update)
  keyBowDir: -1 | 0 | 1 = 0;
  keyContactDir: -1 | 0 | 1 = 0;
  keyForceDir: -1 | 0 | 1 = 0;
  keyHairDir: -1 | 0 | 1 = 0;

  private leftPointer = -1;
  private rightPointer = -1;
  private leftMoved = false;
  private leftDownPos = 0;
  private leftDownX = 0;
  // the left touch landed on the already-latched finger: it waits — a
  // sideways flick lifts, a drag along the string glissandos, a tap leaves it
  private leftOnFinger = false;
  // In the pluck tools a left/right swipe is the RIGHT hand: plucking IS a
  // sideways flick across the string, and one that begins over the board (sul
  // tasto) must not leave a stop behind. The touch still stops the string the
  // instant it lands — placing stays immediate, a tap must not wait to be
  // sure — but provisionally: this remembers what the left hand was doing
  // beforehand so a swipe can put it back and hand the pointer to the pluck.
  // Null in the bow tool, and cleared once the touch commits (a glissando
  // drag, or the pointer lifting on a tap).
  private leftUndo: { on: boolean; pos: number; idx: number } | null = null;
  private pressureTarget = 0;
  private grabS = 0; // string coordinate where the current pluck-grab landed
  private pointerRawX = 0; // raw pointer lateral position (pre-acceleration)
  private gestureDx = 0; // raw pointer movement accumulated since last frame
  private pointerForce = -1; // pen/touch pressure if meaningful
  private autoBowDir = 1;
  private autoBowPhase = 0; // fraction of the way through the current stroke
  private autoBowSpan = 1; // the share of the full hair the current stroke uses
  // whether the auto-bow actually drove the bow last frame (false while a
  // pointer stroke or held arrow overrides it, even though state.autoBow is
  // still on) — resuming starts a new stroke from the bow's real position
  private autoBowActive = false;
  private keyPluckDir: -1 | 1 = 1; // alternates the snap of successive key plucks
  // every stroke starts with a little extra bow weight (the "bite") which
  // reliably pulls the string into the fundamental Helmholtz regime instead
  // of the double-slip octave
  private biteTimer = 999;
  // the heavier bite of a string crossing fades on its own clock, so that quick
  // finger changes after it cannot keep renewing it
  private crossBite = 0;
  private crossTimer = 0;
  private bowedString = state.stringIdx; // the string under the bow last frame
  private wasAutoBow = false;
  private prevKeyBowDir = 0;
  private wasKeyBowing = false;
  private keyStrokeTime = 0; // seconds since the current keyboard stroke began
  private fingerGlideTarget: number | null = null;
  private prevLeftMode = state.leftMode;

  constructor(private view: SceneView, canvas: HTMLCanvasElement) {
    canvas.addEventListener("pointerdown", (e) => this.onDown(e));
    canvas.addEventListener("pointermove", (e) => this.onMove(e));
    canvas.addEventListener("pointerup", (e) => this.onUp(e));
    canvas.addEventListener("pointercancel", (e) => this.onUp(e));
    canvas.addEventListener("contextmenu", (e) => e.preventDefault());
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape") this.liftFinger();
    });
  }

  /** Keep the original swipe range independent of the bow artwork. A
   * full-length bow can extend several screens beyond a phone's edges. */
  private bowWorldGain(): number {
    const hair = BOW_HAIR_SPAN * this.view.bowMeshScale;
    const travel = clamp(this.view.visibleWidth * 0.76, BOW_HAIR_SPAN, hair);
    return travel / (2 * BOW_END);
  }

  /** True while the arrow keys are driving a bow stroke (a held pointer
   * stroke always wins over the keyboard). */
  get keyBowing(): boolean {
    return this.keyBowDir !== 0 && !this.bowEngaged;
  }

  /** Bow weight actually applied to the string: the shared Pressure setting,
   * scaled live by pen/touch pressure when the pointer reports it. */
  private effectiveForce(): number {
    return this.pointerForce > 0 ? state.bowForce * (0.3 + 1.5 * this.pointerForce) : state.bowForce;
  }

  /** The applied bow weight as a 0..1 fraction of the Pressure range, read by
   * the render loop to flex the drawn stick (see tools.setBowFlex). */
  get bowPressure01(): number {
    return clamp(this.effectiveForce() / FORCE_MAX, 0, 1);
  }

  /** Where the left-hand zone ends and the implement zone begins: the end of
   * the fingerboard. The whole board belongs to the left hand — a tap anywhere
   * on it stops the string — while the bow and plucking implements live on the
   * bridge side of the board. They can still be *swept* up onto it (sul tasto)
   * once a stroke is under way; they just can't be started there. */
  zoneBoundary(): number {
    return FINGERBOARD_END;
  }

  /** Lowest position the bow/pluck may take: always on the bridge side of a
   * stopped finger — the nut-side portion of the string is not modelled. */
  implementMin(): number {
    return state.fingerOn ? Math.max(BOW_MIN, state.fingerPos + BOW_CLEARANCE) : BOW_MIN;
  }

  private onDown(e: PointerEvent): void {
    (e.target as Element).setPointerCapture?.(e.pointerId);
    void engine.ensureStarted();
    const c = this.view.screenToString(e.clientX, e.clientY);

    // A tap in the top-left corner of the play area lifts the hand (all
    // fingers) — like the tap above the nut below, but a far bigger target.
    if (c.s < LIFT_ZONE_S && c.x < -LEFT_CATCH_X) {
      this.liftFinger();
      return;
    }

    const onBoard = c.s < this.zoneBoundary();
    const nearStrings = Math.abs(c.x) < LEFT_CATCH_X;

    // The first touch over (or just beside) the strings on the board is the
    // left hand: it stops the nearest string lane — so touching a different
    // string moves the finger (and with it the bow) onto that string.
    if (onBoard && nearStrings && this.leftPointer === -1) {
      // A tap above the nut (s < 0, off the top of the board) lifts the finger
      // — the "clear the hand" gesture; it doesn't begin a drag. The nut is
      // where every string is open, so the tap also selects the lane it lands
      // on: tapping another string at the nut switches to that string, open.
      // (The lanes sit closest together up here — catchLane's stickiness
      // absorbs a tap dead between two of them.)
      if (c.s < 0) {
        const lane = this.catchLane(c);
        if (lane !== state.stringIdx) this.selectString(lane);
        this.liftFinger();
        return;
      }
      this.leftPointer = e.pointerId;
      this.leftMoved = false;
      this.leftDownPos = c.s;
      this.leftDownX = c.x;
      // in the pluck tools the stop this touch is about to place is only
      // provisional until the gesture proves not to be a sideways pluck
      this.leftUndo =
        state.tool === "bow"
          ? null
          : { on: state.fingerOn, pos: state.fingerPos, idx: state.stringIdx };
      const lane = this.catchLane(c);
      this.leftOnFinger =
        state.fingerOn && lane === state.stringIdx && Math.abs(c.s - state.fingerPos) < 0.035;
      // A tap on the already-held finger behaves like a tap on the empty string
      // in that region: it re-places (re-articulates) the finger at the tap
      // point, so the finger may shift slightly — onto the snap target. The
      // flick-to-lift and drag-to-glissando gestures below still key off
      // leftOnFinger (a plain tap just leaves the finger latched where it lands).
      if (lane !== state.stringIdx) this.selectString(lane);
      this.placeFingerAt(c.s);
      return;
    }

    // A second touch over the strings, while a stop is already held, is the
    // right hand playing over the board (sul tasto / pizz) — but only clearly
    // on the bridge side of the stop. Nearer than that, or nut-ward of it, is
    // ambiguous (it could be a second stopping finger), so ignore it.
    if (onBoard && nearStrings) {
      if (this.leftPointer !== -1 && c.s > state.fingerPos + SECOND_TOUCH_GAP) {
        this.startImplement(e, c);
      }
      return;
    }

    // Below the board, or reaching in from the flanks to either side: the
    // right hand (a lone touch here bows/pizzes an open string, no stop).
    this.startImplement(e, c);
  }

  /** Begin a right-hand gesture with this pointer: a bow stroke, or a
   * pluck-grab on the active string. */
  private startImplement(e: PointerEvent, c: { s: number; x: number }): void {
    if (this.rightPointer !== -1) return;
    this.rightPointer = e.pointerId;
    this.pointerForce = e.pointerType !== "mouse" && e.pressure > 0 ? e.pressure : -1;
    if (state.tool === "bow") {
      this.bowEngaged = true;
      this.bowPos = clamp(c.s, this.implementMin(), BOW_MAX);
      this.bowX = clamp(c.x, -BOW_END, BOW_END);
      this.pointerRawX = c.x;
      this.gestureDx = 0;
      this.bowVel = 0;
      this.startStroke();
    } else {
      // Grab the active string wherever the touch lands and bend it toward the
      // finger (displacement measured from the string's own lane — the selected
      // string sits off-centre, see scene/lanes.ts — and clamped to MAX_BEND).
      // Grabbing no longer needs to start right on the string, so a touch out
      // in the flank pulls the string aside from there: reach in and flick to
      // pizz an open string anywhere up its length.
      const p = clamp(c.s, this.implementMin(), BOW_MAX);
      this.grabS = c.s;
      this.grabbed = { p, dx: 0, along: 0 };
      this.pullTo(c);
    }
  }

  /** Bend the grabbed string toward the pointer. The contact point stays where
   * the grab landed; moving along the string from there tilts the pull. */
  private pullTo(c: { s: number; x: number }): void {
    const g = this.grabbed;
    if (!g) return;
    const pull = readPull(c.x - this.view.activeLaneX(g.p), (c.s - this.grabS) * STRING_LEN, MAX_BEND);
    g.dx = pull.dx;
    g.along = pull.along;
  }

  private onMove(e: PointerEvent): void {
    const c = this.view.screenToString(e.clientX, e.clientY);
    if (e.pointerId === this.leftPointer) {
      // A touch waits to see what it means when it landed on the latched
      // finger, and — in the pluck tools — whenever it landed at all, since
      // there any sideways swipe is the right hand plucking.
      if ((this.leftOnFinger || this.leftUndo) && !this.leftMoved) {
        // undecided touch: a sideways flick lifts the finger (or, in the pluck
        // tools, plucks), a pull along the string becomes a glissando drag,
        // anything less waits
        const dx = c.x - this.leftDownX;
        const along = (c.s - this.leftDownPos) * STRING_LEN;
        if (Math.abs(dx) > LIFT_SWIPE_X && Math.abs(dx) > 1.5 * Math.abs(along)) {
          // in the pluck tools the swipe belongs to the right hand: take the
          // provisional stop back off the string and grab it instead, from
          // where the touch landed (unless the right hand is already busy
          // with another pointer, in which case this stays a left-hand touch)
          if (this.leftUndo && state.tool !== "bow" && this.rightPointer === -1) {
            this.leftPointer = -1;
            this.leftOnFinger = false;
            this.restoreLeftHand();
            this.startImplement(e, { s: this.leftDownPos, x: c.x });
            return;
          }
          if (!this.leftUndo) {
            this.leftPointer = -1;
            this.leftOnFinger = false;
            this.liftFinger();
            return;
          }
        }
        if (Math.abs(along) > DRAG_ALONG && Math.abs(along) >= Math.abs(dx)) {
          this.leftMoved = true;
        }
      } else if (Math.abs(c.s - this.leftDownPos) > 0.012) {
        this.leftMoved = true;
      }
      if (this.leftMoved) {
        // a glissando: the stop is the left hand's after all, and committed
        this.leftUndo = null;
        this.moveFinger(c.s);
      }
      return;
    }
    if (e.pointerId === this.rightPointer) {
      this.pointerForce = e.pointerType !== "mouse" && e.pressure > 0 ? e.pressure : -1;
      if (this.bowEngaged) {
        this.gestureDx += c.x - this.pointerRawX;
        this.pointerRawX = c.x;
        this.bowPos = clamp(c.s, this.implementMin(), BOW_MAX);
      } else if (this.grabbed) {
        this.pullTo(c);
      }
      return;
    }
    this.hover = c;
  }

  /** Put the left hand back as it was before the current touch placed its
   * provisional stop (see leftUndo): the swipe turned out to be the right
   * hand, so it leaves no stop behind — it only ever plucks.
   *
   * Which string it plucks follows from the same principle. With the hand
   * lifted, the touch's own lane pick stands and the swipe plucks the lane it
   * crossed — the whole point of reaching over the board, and it makes all
   * four strings pluckable by touch alone. But while a stop is held the lane
   * pick is taken back too: the finger and the sounding string move together
   * here (one finger, one string), so keeping the new lane would carry the
   * held stop onto a string the player never stopped. A swipe must not move
   * the left hand at all, so it plucks the string the hand is stopping —
   * which is the note being fingered, and the only one the model can pluck
   * with that stop in place. */
  private restoreLeftHand(): void {
    const u = this.leftUndo;
    this.leftUndo = null;
    if (!u) return;
    if (u.on && u.idx !== state.stringIdx) this.selectString(u.idx);
    state.fingerOn = u.on;
    state.fingerPos = u.pos;
    this.fingerGlideTarget = null;
    this.pressureTarget = !u.on ? 0 : LEFT_PRESSURE[state.leftMode];
    notify();
  }

  private onUp(e: PointerEvent): void {
    if (e.pointerId === this.leftPointer) {
      // the finger always stays latched — a tap on it no longer lifts it
      // (lifting is the sideways flick in onMove, or the lift tap targets)
      this.leftPointer = -1;
      this.leftOnFinger = false;
      // a tap: the stop it placed is the left hand's, and stands
      this.leftUndo = null;
      return;
    }
    if (e.pointerId === this.rightPointer) {
      this.rightPointer = -1;
      this.pointerForce = -1;
      if (this.bowEngaged) {
        this.bowEngaged = false;
        if (!state.autoBow) engine.setBowOn(false);
      }
      if (this.grabbed) {
        const g = this.grabbed;
        this.grabbed = null;
        const pull = readPull(g.dx, g.along, MAX_BEND);
        const bend = pull.bend / MAX_BEND;
        // a steep pull still sets the string swinging sideways, by its share
        // of the bend, though it was barely held aside
        const swing = Math.max(Math.abs(g.dx), pull.bend * Math.cos(pull.angle));
        if (bend > 0.015) this.doPluck(g.p, this.pluckForce(bend), g.dx < 0 ? -swing : swing, pull.angle);
      }
    }
  }

  /** Which string a left-hand touch at `c` catches: the lane laterally
   * nearest to it, with the current string winning near-ties so a touch dead
   * between two lanes doesn't hop strings. Also drives the hover preview
   * (main.ts), so the ghost finger shows which string a touch would land on. */
  catchLane(c: { s: number; x: number }): number {
    const s = clamp(c.s, 0, 1);
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < N_LANES; i++) {
      const d = Math.abs(c.x - laneX(i, s));
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    const current = Math.abs(c.x - laneX(state.stringIdx, s));
    return current - bestD <= LANE_STICKY ? state.stringIdx : best;
  }

  /** Switch the sounding string — the bow always plays the string the finger
   * is on, so it comes along — pushing the new preset into the engine just as
   * the HUD picker and the keyboard letters do. */
  private selectString(idx: number): void {
    state.stringIdx = idx;
    void engine.ensureStarted().then(() => engine.selectString(idx));
    notify();
  }

  /** Latch or move the finger directly (used by the keyboard shortcuts).
   * With `glide`, a finger already down slides to the new position
   * (portamento) instead of jumping. */
  placeFingerAt(s: number, glide = false): void {
    const p = clamp(snapFinger(s), FINGER_MIN, FINGER_DRAG_MAX);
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
    notify();
  }

  private moveFinger(s: number): void {
    // a drag is a glissando: the gentler, smoother snap so the slide sweeps the
    // string rather than dragging note to note (see snapFinger)
    state.fingerPos = clamp(snapFinger(s, true), FINGER_MIN, FINGER_DRAG_MAX);
    this.prevLeftMode = state.leftMode;
    this.fingerGlideTarget = null; // a pointer drag takes over from any glide
    notify();
  }

  liftFinger(): void {
    state.fingerOn = false;
    this.pressureTarget = 0;
    this.fingerGlideTarget = null;
    // a lift from anywhere else (Esc, the lift targets) becomes the baseline a
    // pending pluck swipe would restore, so undoing its provisional stop can
    // never bring the hand back down
    if (this.leftUndo) this.leftUndo = { on: false, pos: state.fingerPos, idx: state.stringIdx };
    this.rearticulate();
    notify();
  }

  /** Pluck the active string from the keyboard (Space / arrow keys in the
   * pick or pizz tool). The contact point is the current bow position — moved
   * by the up/down arrows — and the strength follows the bow-pressure keys
   * ([ / ]), the same control that sets bow weight. `dir` bends the string
   * that way for the snap animation; omit it to alternate, so a run of plucks
   * flicks side to side like repeated strokes. */
  keyPluck(dir?: -1 | 1): void {
    void engine.ensureStarted();
    const p = clamp(this.bowPos, this.implementMin(), BOW_MAX);
    if (dir === undefined) dir = this.keyPluckDir = (-this.keyPluckDir as -1 | 1);
    // no real bend to measure, so stand in a nominal pull; Pressure scales it
    const force = this.pluckForce(KEY_PLUCK_BEND);
    const dx = dir * MAX_BEND * Math.min(1, force / 1.2);
    this.doPluck(p, force, dx, state.tool === "pick" ? PICK_KEY_ANGLE : PIZZ_KEY_ANGLE);
    // show the plectrum/fingertip flicking off the string (mouse plucks show it
    // via `grabbed`; a key pluck is instantaneous, so animate the retract)
    this.pluckAnim = { p, dx, life: 1 };
  }

  /** Pluck force for a string pulled to `bend01` of the maximum, scaled by the
   * shared Pressure control so the slider/[ ] keys drive pluck strength as well
   * as bow weight (default Pressure reproduces the old bend-only force). */
  private pluckForce(bend01: number): number {
    return clamp(bend01 * 1.2 * (state.bowForce / PRESSURE_DEFAULT), 0.02, 1.4);
  }

  /** Excite the active string and seed its ring-down, shared by the pointer and
   * keyboard plucks. `dx` is the bend for the visual snap, `angle` the
   * pull's tilt out of the bowing plane. */
  private doPluck(p: number, force: number, dx: number, angle: number): void {
    // the string is released from the bend it is holding; each implement sets
    // how much of the pull reaches it and how sharp a corner it leaves behind
    // — a plectrum releases an almost ideal one (bright), a fingertip a
    // rounded one (mellow). See StringSim.pluck.
    if (state.tool === "pick") engine.pluck(p, force * PICK_HOOK, PICK_CONTACT, angle);
    else engine.pluck(p, force * PIZZ_HOOK, PIZZ_CONTACT, angle);
    // vibration starts at the fingertip's bridge-side edge (the node)
    const stopped =
      state.fingerOn && this.fingerPressure > STOP_PRESSURE
        ? fingerStop(state.fingerPos, this.fingerPressure)
        : 0;
    this.view.visual.pluckVisual(p, dx, stopped);
  }

  /** A finger landing or lifting under a live stroke re-triggers the bow
   * "bite" (as a player re-articulates with a touch of extra weight), so the
   * new string length recaptures Helmholtz instead of choking to a whisper. */
  private rearticulate(): void {
    if (this.bowEngaged || this.keyBowing || state.autoBow) this.biteTimer = 0;
  }

  /** A new stroke takes its own bite, whatever was left of a crossing's. */
  private startStroke(): void {
    this.biteTimer = 0;
    this.crossBite = 0;
  }

  /** Per-frame: ramps, auto-bow, and pushing state into the audio engine. */
  update(dt: number): void {
    // decay the keyboard-pluck flick (see keyPluck / main.ts)
    if (this.pluckAnim) {
      this.pluckAnim.life -= dt / KEY_PLUCK_ANIM_S;
      if (this.pluckAnim.life <= 0) this.pluckAnim = null;
    }
    // Press <-> Half under a held finger: the flesh flattens more or less, so
    // the finger rolls that far the other way and the note stays put
    if (state.leftMode !== this.prevLeftMode) {
      if (state.fingerOn && state.leftMode !== "touch" && this.prevLeftMode !== "touch") {
        const roll = LEFT_PRESSURE[this.prevLeftMode] - LEFT_PRESSURE[state.leftMode];
        const from = this.fingerGlideTarget ?? state.fingerPos;
        this.fingerGlideTarget = clamp(from + FINGER_RADIUS * roll, FINGER_MIN, FINGER_DRAG_MAX);
      }
      this.prevLeftMode = state.leftMode;
    }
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
    state.fingerPressure = this.fingerPressure;
    engine.setFinger(state.fingerOn, state.fingerPos, this.fingerPressure);
    // bow-hair width / tilt: a bow property, pushed continuously so a slider
    // move takes effect whether or not a stroke is in progress
    engine.setBowHairWidth(state.bowHairWidth);

    // a finger sliding up under a held bow/stroke pushes it toward the bridge
    this.bowPos = clamp(this.bowPos, this.implementMin(), BOW_MAX);

    // up/down arrows slide the bow's contact point toward the nut/bridge
    if (this.keyContactDir !== 0 && !this.bowEngaged) {
      this.bowPos = clamp(
        this.bowPos + this.keyContactDir * KEY_CONTACT_RATE * dt,
        this.implementMin(),
        BOW_MAX
      );
    }

    // [ / ] lean into / ease off the string, live even mid-stroke
    if (this.keyForceDir !== 0) {
      state.bowForce = clamp(
        state.bowForce + this.keyForceDir * KEY_FORCE_RATE * dt,
        FORCE_MIN,
        FORCE_MAX
      );
      notify();
    }

    // ; / ' tilt the bow-hair flatter / onto the edge — a bow property, so only
    // while bowing (the Hair control greys out in the pluck tools)
    if (this.keyHairDir !== 0 && state.tool === "bow") {
      state.bowHairWidth = clamp(
        state.bowHairWidth + this.keyHairDir * KEY_HAIR_RATE * dt,
        0,
        BOW_HAIR_UI_MAX
      );
      notify();
    }

    const force = this.effectiveForce();

    // a string crossing under a moving bow (a new stroke resets this below)
    if (state.stringIdx !== this.bowedString) {
      this.bowedString = state.stringIdx;
      if (this.bowEngaged || this.keyBowing || state.autoBow) {
        const need = (Math.abs(this.bowVel) / KEY_BOW_SPEED) * (PRESSURE_DEFAULT / Math.max(0.01, force));
        this.crossBite = CROSS_BITE_AMP * Math.min(1, need);
        this.crossTimer = 0;
        this.biteTimer = 0;
      }
    }
    this.biteTimer += dt;
    this.crossTimer += dt;
    const biteOf = (stroke: number): number =>
      Math.max(
        keyBite(this.biteTimer, { ...KEY_ATTACK, bite: stroke }),
        keyBite(this.crossTimer, { ...KEY_ATTACK, bite: this.crossBite })
      );

    if (this.bowEngaged) {
      // Map the accelerated gesture onto the available stroke. Audio
      // velocity depends only on the gesture, independent of framing.
      const dxWorld = this.gestureDx;
      this.gestureDx = 0;
      const raw = dxWorld / Math.max(1e-3, dt);
      const gain = 1 + (ACCEL_MAX - 1) * (Math.abs(raw) / (Math.abs(raw) + ACCEL_REF));
      this.bowX = clamp(this.bowX + (dxWorld * gain) / this.bowWorldGain(), -BOW_END, BOW_END);
      const target = clamp(raw * gain * 0.06, -0.75, 0.75);
      this.bowVel += (target - this.bowVel) * Math.min(1, dt * 12);
      engine.setBow(true, this.bowVel, force * biteOf(0.4), this.bowPos);
    } else if (this.keyBowing) {
      if (this.keyBowDir !== this.prevKeyBowDir) {
        // a fresh stroke or a bow change gets the starting "bite"
        this.startStroke();
        this.keyStrokeTime = 0;
      }
      this.keyStrokeTime += dt;
      // the bow simply meets its limit and stops: the stroke dies away when it
      // runs out of hair at either end, and pressing the same direction again
      // stays put — flipping direction (a bow change) is what recovers travel
      // and keeps the sound going
      const atEnd = this.keyBowDir > 0 ? this.bowX >= BOW_END : this.bowX <= -BOW_END;
      if (atEnd) {
        this.bowVel += (0 - this.bowVel) * Math.min(1, dt * 10);
      } else {
        // linear attack: force held up (the bite) while speed rises gently
        // from zero reliably captures the Helmholtz fundamental instead of
        // a higher slip regime
        const ramp = keyRamp(this.keyStrokeTime);
        // scale the tuned default speed by the shared bow-speed setting, so
        // , / . slow down / speed up the arrow-key strokes too, live
        const speed = KEY_BOW_SPEED * (state.autoBowSpeed / BOW_SPEED_DEFAULT);
        this.bowVel = this.keyBowDir * speed * ramp;
      }
      this.bowX = clamp(this.bowX + this.bowVel * KEY_BOW_XRATE * dt, -BOW_END, BOW_END);
      const kbite = biteOf(KEY_ATTACK.bite);
      engine.setBow(true, this.bowVel, force * kbite, this.bowPos);
    } else if (state.autoBow) {
      // the détaché's stroke length tracks its speed setting, so a faster
      // auto-bow visibly sweeps faster (and a slow one lingers), landing in the
      // same fast→slow band as the manual strokes rather than a fixed tempo.
      const fullStroke = clamp(0.57 / Math.max(0.02, state.autoBowSpeed), 0.6, 40);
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
        this.startStroke();
      }
      const stroke = fullStroke * this.autoBowSpan;
      this.autoBowPhase = Math.min(1, this.autoBowPhase + dt / stroke);
      // speed follows a player's profile through the stroke, starting and
      // ending at rest: keeping the force up while speed gathers avoids kicking
      // the string into the double-slip (octave) regime. The profile averages
      // 1, so it moves bow about within the stroke without using more of it.
      const shape = strokeSpeed(this.autoBowPhase, stroke);
      this.bowVel = this.autoBowDir * state.autoBowSpeed * (1 - EDGE_S / stroke) * shape;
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
      const weight = Math.max(biteOf(KEY_ATTACK.bite), lean);
      engine.setBow(true, this.bowVel, state.bowForce * weight, this.bowPos);
    }
    // releasing the last stroke key or switching auto-bow off ends the stroke
    const bowingNow = this.bowEngaged || this.keyBowing || state.autoBow;
    if (!bowingNow && (this.wasKeyBowing || this.wasAutoBow)) engine.setBowOn(false);
    this.wasKeyBowing = this.keyBowing;
    this.prevKeyBowDir = this.keyBowing ? this.keyBowDir : 0;
    this.wasAutoBow = state.autoBow;
    this.autoBowActive = !this.bowEngaged && !this.keyBowing && state.autoBow;
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}
