/**
 * Desktop keyboard play, hands sitting like on the instrument. The left hand
 * lives on the number row: each held digit contributes its value in semitones
 * above the open string (1 = semitone, 2 = whole tone … 9), and chords of
 * digits ADD — 4+3 stops a fifth, 9+3 an octave — so intervals beyond nine
 * semitones are quick to build. Chords peel as fingers lift, but the finger
 * latches: releasing every digit leaves it stopped at the last position (0 or
 * Esc lift it), and a chord released all at once latches at the full chord. Holding Shift makes pitch changes portamento — the finger
 * glides instead of jumping. The right hand lives on the arrows: → and ← move
 * the bow that way (→ is a down bow on the violin, ← on the cello), ↑/↓ slide the contact point toward the nut/bridge, and
 * holding [ / ] eases off / leans into the string (bow pressure), and ; / '
 * tilt the bow hair onto its edge / flat (how much is on the string). Holding
 * Space sustains an automatic détaché instead (release to stop); the arrows
 * stay fully manual, and override it while held. In the pick/pizz tools the
 * right hand plucks instead: → and ← each pluck (as does Space), ↑/↓ still
 * place where the pluck lands, and [ / ] set how hard. All of it combines
 * mid-stroke. The string is chosen with Page Up/Page Down (one string at a
 * time, no looping) or by its letter name (G/D/A/E, or C/G/D/A on the cello). Shift + a letter adds that
 * string to its neighbour, open, for a double stop: the digits (and 0) then
 * finger the string named last, and a plain letter goes back to one. , and . nudge the bow
 * speed down/up (manual and auto alike, even mid-stroke); S sets the firm
 * Press stop, H the light Touch (harmonics) and B the Half press (buzz). P toggles pizzicato and \
 * toggles the pick, each dropping back to the bow when pressed a second time.
 * Esc lifts the left hand and returns the right to an ordinary arco.
 */
import { engine } from "../audio/engine";
import { DOWN_BOW, STRINGS_OF, FINGER_RADIUS } from "../instrument";
import { LEFT_PRESSURE } from "../player/player";
import type { Player } from "../player/player";
import { state, notify, subscribe } from "../state";
import type { Interactions } from "./interactions";
import { N_LANES } from "../scene/lanes";
import { snapFinger } from "./snap";

/** Semitones above the open string contributed by each held finger key. */
const FINGER_KEYS: Record<string, number> = {
  Digit1: 1,
  Digit2: 2,
  Digit3: 3,
  Digit4: 4,
  Digit5: 5,
  Digit6: 6,
  Digit7: 7,
  Digit8: 8,
  Digit9: 9,
};

const BOW_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]);

/** The open string that a letter key jumps straight to (G/D/A/E on a violin,
 * C/G/D/A on a cello), or -1. */
const stringOfLetter = (letter: string): number =>
  STRINGS_OF[state.instrument].findIndex((s) => s.name[0] === letter);

/** Releasing a chord of digits "together" really means several keyup events a
 * few milliseconds apart. Wait this long before treating a lone keyup as
 * "peel this interval off", so a chord released together latches at the full
 * chord's position instead of snapping to whichever digit's release happened
 * to straggle in last. */
const CHORD_RELEASE_GRACE_MS = 80;

// , / . nudge the auto-bow speed down / up over the model's range.
const BOW_SPEED_STEP = 0.03;
const BOW_SPEED_MIN = 0.02;
const BOW_SPEED_MAX = 0.6;

/** The letters for the left hand's modes and for pizz, besides the strings' names. */
const MODE_LETTERS = new Set(["S", "H", "B", "P"]);
const PLAYING_CODES = new Set([
  ...Object.keys(FINGER_KEYS),
  ...BOW_KEYS,
  "Digit0", "Escape", "PageUp", "PageDown", "Comma", "Period", "Space",
  "BracketLeft", "BracketRight", "Semicolon", "Quote",
]);

/** Would this key do something to the violin? */
export function isPlayingKey(e: KeyboardEvent): boolean {
  if (isEditable(e.target)) return false;
  if (PLAYING_CODES.has(e.code)) return true;
  if (e.ctrlKey || e.metaKey) return false;
  if (e.key === "\\") return true;
  const letter = e.key.toUpperCase();
  return !e.altKey && (stringOfLetter(letter) >= 0 || MODE_LETTERS.has(letter));
}

export class Keyboard {
  /** Finger keys currently held; their semitone values add up. */
  private heldFingers = new Set<string>();
  /** Pending "peel the released digit off the chord" from a finger keyup;
   * cancelled if the rest of the chord releases within the grace period. */
  private peelTimer: ReturnType<typeof setTimeout> | null = null;
  /** Finger keys still down from another string of a double stop: they stay out
   * of the sum on this one. */
  private leftBehind = new Set<string>();
  private heldArrows = new Set<string>();
  private heldBrackets = new Set<string>();
  private heldHair = new Set<string>();
  private shiftHeld = false;

  constructor(
    private player: Player,
    private input: Interactions
  ) {
    window.addEventListener("keydown", (e) => this.onKeyDown(e));
    window.addEventListener("keyup", (e) => this.onKeyUp(e));
    // key releases can't be observed while the window is unfocused
    window.addEventListener("blur", () => this.releaseAll());
    // a held arrow goes on pointing the same way on another instrument
    let instrument = state.instrument;
    subscribe(() => {
      if (state.instrument === instrument) return;
      instrument = state.instrument;
      if (this.heldArrows.size) this.syncArrows();
    });
  }

  private onKeyDown(e: KeyboardEvent): void {
    if (isEditable(e.target)) return;
    if (e.key === "Shift") {
      this.shiftHeld = true; // portamento: pitch changes glide while held
      return;
    }
    if (e.code in FINGER_KEYS) {
      e.preventDefault();
      if (e.repeat) return;
      void engine.ensureStarted();
      this.shiftHeld = e.shiftKey;
      this.cancelPeel();
      this.heldFingers.add(e.code);
      this.applyFinger();
      return;
    }
    if (e.code === "Digit0") {
      e.preventDefault();
      this.cancelPeel();
      this.heldFingers.clear();
      // of a double stop, 0 opens the string being fingered
      if (this.player.secondString) this.player.liftFinger(this.player.handString);
      else this.input.liftFinger();
      return;
    }
    // Esc resets to the default hand: Interactions' own Esc listener lifts the
    // left hand (open string); here the right hand returns to an ordinary bow.
    // Neither a pending peel nor digits still physically held may survive the
    // lift — either would re-latch the finger on a later keyup (0 clears the
    // held digits for the same reason).
    if (e.code === "Escape") {
      this.cancelPeel();
      this.heldFingers.clear();
      state.tool = "bow";
      state.leftMode = "press";
      notify();
      return;
    }
    // \ toggles the pick; pressing it again drops back to the bow (arco).
    // Match the produced character, not e.code "Backslash": the physical
    // backslash sits on different keys across layouts (e.g. IntlBackslash on
    // UK/ISO boards), but they all type "\".
    if (e.key === "\\" && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      if (e.repeat) return;
      state.tool = state.tool === "pick" ? "bow" : "pick";
      notify();
      return;
    }
    // string switching: Page Up/Down step one string (no looping past the ends)
    if (e.code === "PageUp" || e.code === "PageDown") {
      e.preventDefault();
      if (e.repeat) return;
      this.selectString(state.stringIdx + (e.code === "PageUp" ? 1 : -1));
      return;
    }
    // letter keys jump to a named open string
    if (!e.ctrlKey && !e.metaKey && !e.altKey) {
      const letter = e.key.toUpperCase();
      const named = stringOfLetter(letter);
      if (named >= 0) {
        e.preventDefault();
        if (e.repeat) return;
        if (!e.shiftKey || !this.addString(named)) this.selectString(named);
        return;
      }
      // S = "stop" with the left hand: the firm Press mode (as in the HUD)
      if (letter === "S") {
        e.preventDefault();
        if (e.repeat) return;
        state.leftMode = "press";
        notify();
        return;
      }
      // H = the light Touch mode for natural harmonics (as in the HUD)
      if (letter === "H") {
        e.preventDefault();
        if (e.repeat) return;
        state.leftMode = "touch";
        notify();
        return;
      }
      // B = "buzz": the Half press (as in the HUD)
      if (letter === "B") {
        e.preventDefault();
        if (e.repeat) return;
        state.leftMode = "half";
        notify();
        return;
      }
      // P toggles pizzicato (the finger tool); a second press returns to arco.
      if (letter === "P") {
        e.preventDefault();
        if (e.repeat) return;
        state.tool = state.tool === "finger" ? "bow" : "finger";
        notify();
        return;
      }
    }
    // , / . decrease / increase the (auto-)bow speed; repeat to sweep
    if (e.code === "Comma" || e.code === "Period") {
      e.preventDefault();
      const dir = e.code === "Period" ? 1 : -1;
      state.autoBowSpeed = clamp(
        state.autoBowSpeed + dir * BOW_SPEED_STEP,
        BOW_SPEED_MIN,
        BOW_SPEED_MAX
      );
      notify();
      return;
    }
    if (e.code === "Space") {
      e.preventDefault();
      if (e.repeat) return;
      // in a pluck tool Space plucks the active string instead of auto-bowing
      if (state.tool !== "bow") {
        this.pluck();
        return;
      }
      void engine.ensureStarted();
      state.autoBow = true;
      notify();
      return;
    }
    if (BOW_KEYS.has(e.code)) {
      e.preventDefault();
      if (e.repeat) return;
      void engine.ensureStarted();
      // in a pluck tool, ← / → each pluck the string (up-/down-stroke) rather
      // than bowing; ↑ / ↓ still slide the contact point where the pluck lands
      if (state.tool !== "bow" && (e.code === "ArrowLeft" || e.code === "ArrowRight")) {
        this.pluck(e.code === "ArrowRight" ? 1 : -1);
        return;
      }
      // bowing from the keyboard implies the bow tool
      if ((e.code === "ArrowLeft" || e.code === "ArrowRight") && state.tool !== "bow") {
        state.tool = "bow";
        notify();
      }
      // the resting ghost bow follows the keys now, not the last mouse hover
      // (one over the fingerboard is the left hand's, and stays)
      if (!this.input.hoverStop) this.input.hover = null;
      this.heldArrows.add(e.code);
      this.syncArrows();
      return;
    }
    if (e.code === "BracketLeft" || e.code === "BracketRight") {
      e.preventDefault();
      if (e.repeat) return;
      this.heldBrackets.add(e.code);
      this.syncBrackets();
    }
    // ; / ' tilt the bow hair onto the edge / flat (how much is on the string), held-ramp
    if (e.code === "Semicolon" || e.code === "Quote") {
      e.preventDefault();
      if (e.repeat) return;
      this.heldHair.add(e.code);
      this.syncHair();
    }
  }

  private onKeyUp(e: KeyboardEvent): void {
    if (e.key === "Shift") {
      this.shiftHeld = false;
      return;
    }
    if (e.code in FINGER_KEYS) {
      if (this.leftBehind.delete(e.code)) return;
      this.heldFingers.delete(e.code);
      // While other digits are still down the interval peels off; releasing
      // the last one leaves the finger latched where it is (like a mouse
      // click). 0 or Esc lift it. The peel waits out a short grace period:
      // if the remaining digits release within it, the whole chord was let
      // go together and the finger stays latched at the chord's position.
      this.cancelPeel();
      if (this.heldFingers.size) {
        this.peelTimer = setTimeout(() => {
          this.peelTimer = null;
          this.applyFinger();
        }, CHORD_RELEASE_GRACE_MS);
      }
      return;
    }
    if (e.code === "Space") {
      state.autoBow = false;
      notify();
      return;
    }
    if (BOW_KEYS.has(e.code)) {
      this.heldArrows.delete(e.code);
      this.syncArrows();
      return;
    }
    if (e.code === "BracketLeft" || e.code === "BracketRight") {
      this.heldBrackets.delete(e.code);
      this.syncBrackets();
    }
    if (e.code === "Semicolon" || e.code === "Quote") {
      this.heldHair.delete(e.code);
      this.syncHair();
    }
  }

  private releaseAll(): void {
    this.cancelPeel();
    if (this.heldFingers.size) this.input.liftFinger();
    this.heldFingers.clear();
    this.leftBehind.clear();
    this.heldArrows.clear();
    this.heldBrackets.clear();
    this.heldHair.clear();
    this.shiftHeld = false;
    state.autoBow = false;
    this.syncArrows();
    this.syncBrackets();
    this.syncHair();
  }

  private cancelPeel(): void {
    if (this.peelTimer !== null) {
      clearTimeout(this.peelTimer);
      this.peelTimer = null;
    }
  }

  /** Latch the finger onto the equal-tempered position for the sum of all
   * held digits' semitones (gliding there if Shift asks for portamento). */
  private applyFinger(): void {
    if (this.heldFingers.size === 0) return;
    let semis = 0;
    for (const code of this.heldFingers) semis += FINGER_KEYS[code];
    // A press speaks from the fingertip's bridge-side edge, so aim the centre
    // a radius short of the node; a Touch-mode brush damps under the centre,
    // so aim it dead on (9+3 then touches the octave's ½-node flageolet).
    const stop = 1 - Math.pow(2, -semis / 12);
    const centre = state.leftMode === "touch" ? stop : stop - FINGER_RADIUS * LEFT_PRESSURE[state.leftMode];
    this.player.stopFinger(snapFinger(centre), this.shiftHeld, this.player.handString);
  }

  private syncArrows(): void {
    const a = this.heldArrows;
    this.player.bowDir = sign(
      ((a.has("ArrowRight") ? 1 : 0) - (a.has("ArrowLeft") ? 1 : 0)) * DOWN_BOW[state.instrument]
    );
    this.player.contactDir = sign(
      (a.has("ArrowDown") ? 1 : 0) - (a.has("ArrowUp") ? 1 : 0)
    );
  }

  private syncBrackets(): void {
    const b = this.heldBrackets;
    this.player.forceDir = sign(
      (b.has("BracketRight") ? 1 : 0) - (b.has("BracketLeft") ? 1 : 0)
    );
  }

  private syncHair(): void {
    const h = this.heldHair;
    // ' flattens the hair (wider), ; tilts onto the edge (narrower)
    this.player.hairDir = sign((h.has("Quote") ? 1 : 0) - (h.has("Semicolon") ? 1 : 0));
  }

  private pluck(dir?: -1 | 1): void {
    void engine.ensureStarted();
    this.player.pluck(dir);
  }

  /** Play string `idx` too, open, or if it is one of the two already, finger it
   * next. False if it has no neighbour to join. */
  private addString(idx: number): boolean {
    if (state.tool !== "bow") return false;
    const { secondString } = this.player;
    if (secondString && (idx === state.stringIdx || idx === secondString.string)) this.player.fingerNext(idx);
    else if (!this.player.addString(idx, null)) return false;
    void engine.ensureStarted();
    this.cancelPeel();
    for (const code of this.heldFingers) this.leftBehind.add(code);
    this.heldFingers.clear();
    return true;
  }

  /** Switch to string `idx`, clamped to the ends (no wrap-around). */
  private selectString(idx: number): void {
    const next = Math.max(0, Math.min(N_LANES - 1, idx));
    if (next !== state.stringIdx || this.player.secondString) this.player.selectString(next);
  }
}

function sign(v: number): -1 | 0 | 1 {
  return v < 0 ? -1 : v > 0 ? 1 : 0;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function isEditable(t: EventTarget | null): boolean {
  return t instanceof HTMLElement && t.closest("input, textarea, select, [contenteditable]") !== null;
}
