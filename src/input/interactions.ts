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
 * DOUBLE STOPS. Under the bow, a second finger on the glass (within a hand's
 * reach of the first) stops a neighbouring string as well, and each then slides
 * on its own. Which neighbour depends on the side of the first finger it lands,
 * not on the lane it touches: a fingertip is wider than two lanes on a phone. A
 * mouse adds a string with Shift. Both fingers stay latched, and any ordinary
 * touch goes back to one string.
 *
 * In the pluck tools (pizz / pick) the right hand claims one more thing: any
 * left/right swipe, wherever it starts. Plucking is a gesture ACROSS the
 * string, so a sideways flick that begins on the board grabs and plucks
 * instead of stopping — the stop it laid down on landing is taken back, and a
 * stop already held is left untouched on its own string (see restoreLeftHand)
 * — while taps and drags along the string stay the left hand's, exactly as
 * under the bow. (Bowing needs no such rule: a stroke is a sideways swipe too,
 * but it mostly happens off the board, beside the strings, anyway.)
 *
 * What a gesture means is worked out here; how it is played is the player's
 * business (player/player.ts).
 */
import { SceneView, STRING_LEN } from "../scene/scene";
import { BOW_HAIR_SPAN } from "../scene/tools";
import { laneX, N_LANES } from "../scene/lanes";
import { engine } from "../audio/engine";
import { DOWN_BOW, FINGERBOARD_END } from "../instrument";
import { BOW_END } from "../player/player";
import type { Player } from "../player/player";
import { state } from "../state";
import { snapFinger } from "./snap";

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
// so it can't be taken for a second stop. Comfortably more than BOW_CLEARANCE
// in player/player.ts.
const SECOND_TOUCH_GAP = 0.12;
// Under the bow a second finger on the glass, no further than this toward the
// bridge from the first, stops the next string instead: a hand's reach, enough
// for an octave (0.22 in first position). Beyond it is the right hand, as above.
const HAND_SPAN = 0.25;

export class Interactions {
  hover: { s: number; x: number } | null = null; // read by the render loop

  private leftPointer = -1;
  private rightPointer = -1;
  private leftString = 0; // the string the left touch stopped
  private leftX = 0; // where the left touch is now, across the strings
  private leftS = 0; // and along them
  // the left hand's second finger, on the other string of a double stop
  private second: { pointer: number; string: number; downS: number; moved: boolean; s: number; x: number } | null = null;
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
  private grabS = 0; // string coordinate where the current pluck-grab landed
  private pointerRawX = 0; // raw pointer lateral position (pre-acceleration)

  constructor(
    private view: SceneView,
    canvas: HTMLCanvasElement,
    private player: Player
  ) {
    canvas.addEventListener("pointerdown", (e) => this.onDown(e));
    canvas.addEventListener("pointermove", (e) => this.onMove(e));
    canvas.addEventListener("pointerup", (e) => {
      this.onUp(e);
      // it hovers where the drag ended; over a panel, pointerleave comes next
      this.setHover(e, this.view.screenToString(e.clientX, e.clientY));
    });
    canvas.addEventListener("pointercancel", (e) => this.onCancel(e));
    canvas.addEventListener("pointerleave", (e) => this.setHover(e, null));
    canvas.addEventListener("contextmenu", (e) => e.preventDefault());
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape") this.liftFinger();
    });
  }

  /** Keep the original swipe range independent of the bow artwork. A
   * full-length bow can extend several screens beyond a phone's edges. On narrow
   * screens a shorter swipe maps to the same fraction of a stroke, without
   * increasing the audio velocity. */
  private bowWorldGain(): number {
    const hair = BOW_HAIR_SPAN * this.view.bowMeshScale;
    const travel = clamp(this.view.visibleWidth * 0.76, BOW_HAIR_SPAN, hair);
    return travel / (2 * BOW_END);
  }

  /** Where the left-hand zone ends and the implement zone begins: the end of
   * the fingerboard. The whole board belongs to the left hand — a tap anywhere
   * on it stops the string — while the bow and plucking implements live on the
   * bridge side of the board. They can still be *swept* up onto it (sul tasto)
   * once a stroke is under way; they just can't be started there. */
  zoneBoundary(): number {
    return FINGERBOARD_END;
  }

  /** Where the pointer hovers, if a tap there would stop a string. */
  get hoverStop(): { s: number; x: number } | null {
    const h = this.hover;
    return h && h.s >= 0 && h.s < this.zoneBoundary() && Math.abs(h.x) < LEFT_CATCH_X ? h : null;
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

    this.player.leavePair();
    const onBoard = c.s < this.zoneBoundary();
    const nearStrings = Math.abs(c.x) < LEFT_CATCH_X;

    if (onBoard && nearStrings && this.addFinger(e, c)) return;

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
        if (lane !== state.stringIdx || this.player.secondString) this.player.selectString(lane);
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
      if (this.player.secondString) this.player.selectString(lane); // back to one string
      this.leftString = lane;
      this.leftS = c.s;
      this.leftX = c.x;
      this.leftOnFinger =
        state.fingerOn && lane === state.stringIdx && Math.abs(c.s - state.fingerPos) < 0.035;
      // A tap on the already-held finger behaves like a tap on the empty string
      // in that region: it re-places (re-articulates) the finger at the tap
      // point, so the finger may shift slightly — onto the snap target. The
      // flick-to-lift and drag-to-glissando gestures below still key off
      // leftOnFinger (a plain tap just leaves the finger latched where it lands).
      if (lane !== state.stringIdx) this.player.selectString(lane);
      this.player.stopFinger(snapFinger(c.s));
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

  /** Add this touch as a second finger, on the string next to the one held. With a
   * mouse that is Shift; on glass, a second touch in reach of the first. */
  private addFinger(e: PointerEvent, c: { s: number; x: number }): boolean {
    if (state.tool !== "bow") return false;
    // above the nut every string is open
    const at = c.s < 0 ? null : snapFinger(c.s);
    if (this.leftPointer === -1) {
      if (!e.shiftKey) return false;
      const lane = this.catchLane(c);
      if (!this.player.addString(lane, at)) return false;
      if (at === null) return true;
      this.leftPointer = e.pointerId;
      this.leftString = lane;
      this.leftDownPos = this.leftS = c.s;
      this.leftDownX = this.leftX = c.x;
      this.leftMoved = this.leftOnFinger = false;
      return true;
    }
    if (e.pointerType !== "touch" || this.second || c.s > this.leftS + HAND_SPAN) return false;
    // the outer strings have only one neighbour, whichever side this is
    const side = c.x < this.leftX ? -1 : 1;
    const string = this.leftString + (this.leftString + side >= 0 && this.leftString + side < N_LANES ? side : -side);
    if (!this.player.addString(string, at)) return false;
    // the first finger is staying: it is no longer a tap that may lift or pluck
    this.leftOnFinger = false;
    if (at !== null) this.second = { pointer: e.pointerId, string, downS: c.s, moved: false, s: c.s, x: c.x };
    return true;
  }

  /** The string buttons: play this one open, or with `add` this one as well. A
   * finger held on the board also adds: the button is then the other string. */
  openString(idx: number, add = false): void {
    if (state.tool === "bow" && (add || this.leftPointer !== -1) && this.player.addString(idx, null)) {
      this.leftOnFinger = false;
      return;
    }
    if (this.player.secondString) this.player.selectString(idx);
    // the picker names the *open* strings, so it plays one: any latched
    // finger lifts (a left-hand touch on another lane keeps the stop
    // instead — that's the way to change string with the finger down)
    if (state.fingerOn) this.liftFinger();
    this.player.selectString(idx);
  }

  /** Is this string still under the hand? A choice made elsewhere may have left it. */
  private holds(string: number): boolean {
    return string === state.stringIdx || string === this.player.secondString?.string;
  }

  /** Begin a right-hand gesture with this pointer: a bow stroke, or a
   * pluck-grab on the active string. */
  private startImplement(e: PointerEvent, c: { s: number; x: number }): void {
    if (this.rightPointer !== -1) return;
    this.rightPointer = e.pointerId;
    this.player.penPressure = penPressure(e);
    if (state.tool === "bow") {
      this.pointerRawX = c.x;
      this.player.startStroke(c.s, c.x * DOWN_BOW[state.instrument]);
    } else {
      // Grab the active string wherever the touch lands and bend it toward the
      // finger (displacement measured from the string's own lane — the selected
      // string sits off-centre, see scene/lanes.ts). Grabbing no longer needs to
      // start right on the string, so a touch out in the flank pulls the string
      // aside from there: reach in and flick to pizz an open string anywhere up
      // its length.
      this.grabS = c.s;
      this.player.grab(c.s);
      this.pullTo(c);
    }
  }

  /** Bend the grabbed string toward the pointer. The contact point stays where
   * the grab landed; moving along the string from there tilts the pull. */
  private pullTo(c: { s: number; x: number }): void {
    const g = this.player.grabbed;
    if (g) this.player.pull(c.x - this.view.activeLaneX(g.p), (c.s - this.grabS) * STRING_LEN);
  }

  private onMove(e: PointerEvent): void {
    const c = this.view.screenToString(e.clientX, e.clientY);
    if (e.pointerId === this.second?.pointer) {
      const f = this.second;
      f.s = c.s;
      f.x = c.x;
      if (Math.abs(c.s - f.downS) > 0.012) f.moved = true;
      if (f.moved && this.holds(f.string)) this.player.slideFinger(snapFinger(c.s, true), f.string);
      return;
    }
    if (e.pointerId === this.leftPointer) {
      this.leftS = c.s;
      this.leftX = c.x;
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
        // the gentler, smoother snap, so the slide sweeps the string rather
        // than dragging note to note (see snapFinger)
        // (from a double stop, unless its string has been dropped since)
        const string = this.player.secondString ? this.leftString : state.stringIdx;
        if (this.holds(string)) this.player.slideFinger(snapFinger(c.s, true), string);
      }
      return;
    }
    if (e.pointerId === this.rightPointer) {
      this.player.penPressure = penPressure(e);
      if (this.player.bowEngaged) {
        this.player.moveStroke(c.s, (c.x - this.pointerRawX) * DOWN_BOW[state.instrument], this.bowWorldGain());
        this.pointerRawX = c.x;
      } else if (this.player.grabbed) {
        this.pullTo(c);
      }
      return;
    }
    this.setHover(e, c);
  }

  /** A touch never hovers, and leaves alone the hover of a mouse beside it. */
  private setHover(e: PointerEvent, at: { s: number; x: number } | null): void {
    if (e.pointerType !== "touch") this.hover = at;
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
    if (u.on && u.idx !== state.stringIdx) this.player.selectString(u.idx);
    this.player.restoreFinger(u.on, u.pos);
  }

  private onUp(e: PointerEvent): void {
    if (e.pointerId === this.second?.pointer) {
      this.second = null; // latched, like the first
      return;
    }
    if (e.pointerId === this.leftPointer && this.second) {
      // the finger still down becomes the one the next touch joins, so either
      // finger can move while the other holds
      const f = this.second;
      this.second = null;
      this.leftPointer = f.pointer;
      this.leftString = f.string;
      this.leftMoved = f.moved;
      this.leftDownPos = f.downS;
      this.leftDownX = this.leftX = f.x;
      this.leftS = f.s;
      this.leftOnFinger = false;
      return;
    }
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
      this.player.penPressure = -1;
      if (this.player.bowEngaged) this.player.endStroke();
      this.player.release();
    }
  }

  /** The system took the pointer away (a notification, a palm): the string
   * was never let go, so nothing plucks. Otherwise it ends as a lift does. */
  private onCancel(e: PointerEvent): void {
    if (e.pointerId === this.rightPointer) this.player.cancelGrab();
    this.onUp(e);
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

  /** Lift the left hand, from here or a key: of a double stop both fingers, which
   * leaves one open string. Goes through this layer so that a pointer gesture under
   * way knows of it. */
  liftFinger(): void {
    if (this.player.secondString) this.player.selectString(state.stringIdx);
    // a lift from anywhere else (Esc, the lift targets) becomes the baseline a
    // pending pluck swipe would restore, so undoing its provisional stop can
    // never bring the hand back down
    if (this.leftUndo) this.leftUndo = { on: false, pos: state.fingerPos, idx: state.stringIdx };
    this.player.liftFinger();
  }
}

/** Pen or touch pressure, or -1 where the device has none to report. */
function penPressure(e: PointerEvent): number {
  return e.pointerType !== "mouse" && e.pressure > 0 ? e.pressure : -1;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}
