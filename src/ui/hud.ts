/** DOM heads-up display: tool/string pickers, technique controls, tuner. */
import { STRINGS_OF, fingerStop } from "../instrument";
import type { InstrumentName } from "../instrument";
import { BOW_HAIR_UI_MAX, LEFT_PRESSURE, Tool, LeftMode, PlayerState } from "../player/player";
import { state, notify, subscribe, freqToNote, GuideMode, MarkersMode } from "../state";
import { heldFreq } from "../harmonics";
import { engine, shownEngine } from "../audio/engine";

/** localStorage flag: the intro help has been dismissed once already. */
const HELP_SEEN_KEY = "stringGame.helpSeen";


/** In the reader's own time zone, with the time: there can be several in a day. */
const lastUpdated = (): string =>
  new Date(__LAST_UPDATED__).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });

/** GitHub's mark, inlined as an SVG (no network fetch, themes via currentColor). */
const GITHUB_ICON = `<svg class="gh-icon" viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.6 7.6 0 0 1 2-.27c.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z"></path></svg>`;

/** What the HUD's buttons ask of the hands. */
export interface HudActions {
  liftFinger(): void;
  /** Play this string open, or with `add` as well as the neighbour held. */
  openString(idx: number, add: boolean): void;
  setInstrument(name: InstrumentName): void;
}

function helpSeen(): boolean {
  try {
    return localStorage.getItem(HELP_SEEN_KEY) === "1";
  } catch {
    return false; // storage unavailable: treat as a first visit
  }
}

/** The basics have been explained: the help no longer opens by itself. */
export function sawHelp(): void {
  try {
    localStorage.setItem(HELP_SEEN_KEY, "1");
  } catch {
    /* storage unavailable (private mode etc.) — just don't persist */
  }
}

/** One finger, or none, on a string. */
interface Held {
  string: number;
  fingerOn: boolean;
  fingerPos: number;
}

export class Hud {
  private root: HTMLElement;
  private noteEl!: HTMLElement;
  private centsEl!: HTMLElement;
  private centsNeedle!: HTMLElement;
  private freqEl!: HTMLElement;
  private slipEl!: HTMLElement;
  private posNoteEl!: HTMLElement;
  private soundHintEl!: HTMLElement;
  private soundHintText = "";
  private userSecond: number | undefined; // the other string of the user's double stop

  constructor(
    parent: HTMLElement,
    private actions: HudActions
  ) {
    this.root = document.createElement("div");
    this.root.id = "hud";
    this.root.innerHTML = this.template();
    parent.appendChild(this.root);
    this.bind();
    subscribe(() => this.sync());
    this.sync();
  }

  private template(): string {
    // named in sync(), for the instrument in hand
    const stringBtns = STRINGS_OF.violin.map(
      (s, i) => `<button class="seg str" data-str="${i}" title="${s.numeral} string"></button>`
    ).join("");
    return `
    <div class="wordmark" aria-hidden="true">String Game<div class="wordmark-rule"></div></div>
    <div class="panel top-left">
      <div class="row seg-group" id="strings">
        <span class="lbl">String</span>${stringBtns}
      </div>
      <div class="row seg-group" id="leftmode">
        <span class="lbl">Finger</span>
        <button class="seg lm" data-lm="press">Press</button>
        <button class="seg lm" data-lm="half" title="Half-pressed: too weak to stop the string cleanly, so it buzzes">Half</button>
        <button class="seg lm" data-lm="touch">Touch<span class="hide-narrow">&nbsp;(harm.)</span></button>
        <button class="seg" id="lift">Lift ⌫</button>
      </div>
    </div>
    <button class="seg menu-btn" id="menuBtn" aria-label="Menu" aria-haspopup="true" aria-expanded="false">☰</button>
    <div class="menu-scrim hidden" id="menuScrim"></div>
    <div class="panel sidebar hidden" id="menu" role="menu" aria-label="Menu">
      <div class="sidebar-head">
        <span class="sidebar-brand">String Game</span>
        <button class="seg close-x" id="menuClose" aria-label="Close menu">✕</button>
      </div>
      <div class="sidebar-divider"><div class="sidebar-diamond"></div></div>
      <button class="seg menu-item" id="menuHelp"><span class="menu-label">How to play…</span></button>
      <button class="seg menu-item" id="menuAbout"><span class="menu-label">About…</span></button>
      <div class="seg menu-item select-row" id="menuInstrument"><label class="menu-label" for="instrumentSel">Instrument</label><select id="instrumentSel" class="scale-sel">
        <option value="violin">Violin</option>
        <option value="cello">Cello</option>
      </select></div>
      <div class="menu-section-label">Practice aids</div>
      <div class="seg menu-item select-row" id="menuNodes"><label class="menu-label" for="nodesSel">Node markers</label><select id="nodesSel" class="scale-sel">
        <option value="off">Off</option>
        <option value="touch">Touch mode</option>
        <option value="always">Always</option>
      </select></div>
      <div class="seg menu-item select-row" id="menuGuides"><label class="menu-label" for="guideSel">Guides</label><select id="guideSel" class="scale-sel">
        <option value="off">Off</option>
        <option value="chromatic">Chromatic</option>
        <option value="major">Major</option>
        <option value="minor">Minor</option>
      </select></div>
      <button class="seg menu-item toggle" id="menuSnap" role="menuitemcheckbox" aria-checked="false"><span class="menu-label">Snap to guides</span><span class="checkbox" aria-hidden="true">✓</span></button>
      <button class="seg menu-item toggle" id="menuSnapNodes" role="menuitemcheckbox" aria-checked="false"><span class="menu-label">Snap to nodes</span><span class="checkbox" aria-hidden="true">✓</span></button>
      <div class="sidebar-spacer"></div>
      <div class="sidebar-divider"><div class="sidebar-diamond"></div></div>
      <div class="attribution">By Patrick Dawkins</div>
      <a class="gh-link" id="menuGithub" href="https://github.com/pjcdawkins/string-game" target="_blank" rel="noopener noreferrer">${GITHUB_ICON}Source on GitHub <span class="ext" aria-hidden="true">↗</span></a>
      <p class="last-updated">Last updated <time datetime="${__LAST_UPDATED__}">${lastUpdated()}</time></p>
    </div>
    <div class="panel tuner">
      <div class="note" id="note">&nbsp;</div>
      <div class="cents-bar"><div class="needle" id="needle"></div></div>
      <div class="tuner-row"><span id="cents" class="cents">±0¢</span><span id="freq" class="freq"></span><span id="slip" class="slip"></span></div>
      <div class="pos-note" id="posnote">&nbsp;</div>
    </div>
    <button class="sound-hint off" id="soundHint" type="button" aria-live="polite"></button>
    <div class="right-station">
      <div class="panel pressure-panel">
        <label>Pressure <input type="range" id="force" min="0.05" max="1.2" step="0.01"></label>
        <label title="Move left for a brighter sound (hair on edge) or right for a warmer sound (hair flat).">Hair <input type="range" id="hair" min="0" max="${BOW_HAIR_UI_MAX}" step="0.005"></label>
      </div>
      <div class="panel tools-panel">
        <div class="row seg-group" id="tools">
          <button class="seg tool" data-tool="bow">🎻 Bow</button>
          <button class="seg tool" data-tool="finger">☝ Pizz</button>
          <button class="seg tool" data-tool="pick">▷ Pick</button>
        </div>
      </div>
    </div>
    <div class="overlay hidden" id="help">
      <div class="card" role="dialog" aria-modal="true" aria-labelledby="helpTitle">
        <div class="card-head">
          <div class="card-title">
            <span class="card-brand">String Game<div class="wordmark-rule"></div></span>
            <h2 id="helpTitle">How to play</h2>
          </div>
          <button class="seg close-x" id="closeHelpX" aria-label="Close help">✕</button>
        </div>
        <div class="card-body">
        <p><b>Bow</b> by dragging sideways below the fingerboard. Reverse at each end.</p>
        <p><b>Change pitch.</b> Tap the fingerboard, then bow again. Drag up or down to slide between notes. Tap <b>Lift</b> for the open string.</p>
        <p><b>Switch strings.</b> Tap <span class="string-names"></span>.</p>
        <p><b>Pluck.</b> Choose <b>Pizz</b> for a soft sound or <b>Pick</b> for a brighter one.
        Pull the string sideways and let go.</p>
        <h3>Try next</h3>
        <p>Hold a note with one finger and bow or pluck with another.</p>
        <p>To play two strings at once, hold a note and put a second finger to its left or right.
        For an open string, tap its button instead.
        <span class="desktop-only">With a mouse, hold <kbd>Shift</kbd> and click the next string or its button.</span></p>
        <p>To play the cello, open ☰ and change the <b>Instrument</b>.</p>
        <p>Tap <b>Listen</b> to watch the violin or the cello play some Bach.</p>
        <p>Bow near the bridge for a glassy sound. Slide <b>Hair</b> right for a warmer tone.
        If the bow scratches, reduce <b>Pressure</b>.</p>
        <p>For a buzz, choose <b>Half</b>, tap a note and bow.</p>
        <p>For a harmonic, choose <b>Touch</b>, tap a dot and bow.
        Open ☰ to adjust the guides, dots and snapping.</p>
        <div class="desktop-only">
          <h3>Keyboard shortcuts</h3>
          <p>Hold <kbd>Space</kbd> to keep bowing, or use <kbd>←</kbd> <kbd>→</kbd> for single strokes.
          In Pizz or Pick, each press plucks once.</p>
          <p><span class="string-keys"></span> Select string · <kbd>Page Up</kbd> <kbd>Page Down</kbd> Step between strings</p>
          <p><kbd>Shift</kbd> + <span class="string-keys"></span> Add the next string. Number keys then move its finger.</p>
          <p><kbd>1</kbd>–<kbd>9</kbd> Add semitones. Hold keys together for higher notes (9 + 3 = octave).<br>
          Hold <kbd>Shift</kbd> to slide. Press <kbd>0</kbd> to lift.</p>
          <p><kbd>S</kbd> Press · <kbd>B</kbd> Half · <kbd>H</kbd> Touch · <kbd>P</kbd> Pizz · <kbd>&#92;</kbd> Pick · Repeat P or &#92; to bow.</p>
          <p><kbd>↑</kbd> <kbd>↓</kbd> Move along the string ·
          <kbd>[</kbd> <kbd>]</kbd> Less or more pressure<br>
          <kbd>,</kbd> <kbd>.</kbd> Slower or faster bow ·
          <kbd>;</kbd> <kbd>'</kbd> Bow hair on edge or flat</p>
          <p><kbd>Esc</kbd> Lift and return to Bow and Press · <kbd>?</kbd> Show help</p>
        </div>
        </div>
        <div class="card-foot">
          <button class="seg accent" id="closeHelp">Close</button>
        </div>
      </div>
    </div>
    <div class="overlay hidden" id="about">
      <div class="card" role="dialog" aria-modal="true" aria-labelledby="aboutTitle">
        <div class="card-head">
          <div class="card-title">
            <span class="card-brand">String Game<div class="wordmark-rule"></div></span>
            <h2 id="aboutTitle">About</h2>
          </div>
          <button class="seg close-x" id="closeAboutX" aria-label="Close about">✕</button>
        </div>
        <div class="card-body">
        <p><b>String Game</b> simulates the four strings of a violin or a cello in your browser.
        Your gestures shape every sound, right down to the scratches and whistles.</p>
        <p>As you bow, the hair grips and releases the string hundreds of times a second.
        The animation slows the motion down so you can see the wave travel.</p>
        <p>All four strings share a bridge. Play an open string, then listen as the other
        strings ring along. Players call this <i>sympathetic resonance</i>.</p>
        </div>
        <div class="card-foot about-foot">
          <a class="gh-link" href="https://github.com/pjcdawkins/string-game" target="_blank" rel="noopener noreferrer">${GITHUB_ICON}Source on GitHub <span class="ext" aria-hidden="true">↗</span></a>
          <button class="seg accent" id="closeAbout">Close</button>
        </div>
      </div>
    </div>`;
  }

  private bind(): void {
    const $ = <T extends HTMLElement>(sel: string): T => this.root.querySelector(sel) as T;
    this.noteEl = $("#note");
    this.centsEl = $("#cents");
    this.centsNeedle = $("#needle");
    this.freqEl = $("#freq");
    this.slipEl = $("#slip");
    this.posNoteEl = $("#posnote");
    this.soundHintEl = $("#soundHint");
    // The pill is a real button so tapping it unlocks audio *without* the tap
    // falling through to the canvas and stopping the string high up (which is
    // a poor place to start). ensureStarted() runs inside the live gesture,
    // which iOS needs to resume the context.
    tap(this.soundHintEl, () => {
      void engine.ensureStarted();
    });

    this.root.querySelectorAll<HTMLButtonElement>(".tool").forEach((b) =>
      tap(b, () => {
        state.tool = b.dataset.tool as Tool;
        notify();
      })
    );
    this.root.querySelectorAll<HTMLButtonElement>(".lm").forEach((b) =>
      tap(b, () => {
        state.leftMode = b.dataset.lm as LeftMode;
        notify();
      })
    );
    this.root.querySelectorAll<HTMLButtonElement>(".str").forEach((b) =>
      tap(b, (e) => {
        const idx = Number(b.dataset.str);
        // two buttons held together, or Shift, make a double stop
        this.actions.openString(idx, e.shiftKey || this.heldStrings.size > 0);
        if (e.type === "pointerdown") this.heldStrings.add((e as PointerEvent).pointerId);
      })
    );
    for (const type of ["pointerup", "pointercancel"] as const) {
      window.addEventListener(type, (e) => this.heldStrings.delete(e.pointerId), true);
    }
    tap($("#lift"), () => this.actions.liftFinger());

    const force = $<HTMLInputElement>("#force");
    force.addEventListener("input", () => (state.bowForce = Number(force.value)));

    // Hair slider = bow tilt (edge ↔ flat), driving the hair-contact width
    const hair = $<HTMLInputElement>("#hair");
    hair.addEventListener("input", () => (state.bowHairWidth = Number(hair.value)));

    const help = $("#help");
    const closeHelp = () => {
      help.classList.add("hidden");
      sawHelp(); // any dismissal counts
    };
    // ☰ menu: meta controls (help, display toggles) live behind one button so
    // they never compete with the play controls for corner space
    const menu = $("#menu");
    const menuBtn = $("#menuBtn");
    const scrim = $("#menuScrim");
    const menuOpen = () => !menu.classList.contains("hidden");
    const setMenu = (open: boolean) => {
      menu.classList.toggle("hidden", !open);
      scrim.classList.toggle("hidden", !open);
      menuBtn.setAttribute("aria-expanded", String(open));
    };
    tap(menuBtn, () => setMenu(!menuOpen()));
    tap($("#menuClose"), () => setMenu(false));
    tap($("#menuHelp"), () => {
      setMenu(false);
      help.classList.remove("hidden");
    });
    // About: same overlay/card treatment as the help, opened from the menu
    const about = $("#about");
    const closeAbout = () => about.classList.add("hidden");
    tap($("#menuAbout"), () => {
      setMenu(false);
      about.classList.remove("hidden");
    });
    const instrumentSel = $<HTMLSelectElement>("#instrumentSel");
    instrumentSel.addEventListener("change", () => {
      this.actions.setInstrument(instrumentSel.value as InstrumentName);
      instrumentSel.blur(); // hand the keys back to playing
    });
    // Node markers: a native select (no tap() — that would preventDefault the
    // pointerdown that opens its dropdown), like Guides below.
    const nodesSel = $<HTMLSelectElement>("#nodesSel");
    nodesSel.addEventListener("change", () => {
      state.markers = nodesSel.value as MarkersMode;
      nodesSel.blur(); // hand the keys back to playing
      notify();
    });
    // Guides: a native select (no tap() — that would preventDefault the very
    // pointerdown that opens its dropdown). The guide lines show in either
    // finger mode, so the select never grays out.
    const guideSel = $<HTMLSelectElement>("#guideSel");
    guideSel.addEventListener("change", () => {
      state.guides = guideSel.value as GuideMode;
      guideSel.blur(); // hand the keys back to playing (G/D/A/E, digits…)
      notify();
    });
    // "Snap to guides" applies to a *pressed* finger, so it grays out in
    // Touch mode (where "Snap to nodes" takes over below) — and with the
    // guides off there is nothing to snap to, so it grays out then too
    tap($("#menuSnap"), () => {
      if (state.leftMode === "touch" || state.guides === "off") return;
      state.snap = !state.snap;
      notify();
    });
    tap($("#menuSnapNodes"), () => {
      if (state.leftMode !== "touch") return; // grayed out under a pressed finger
      state.snapNodes = !state.snapNodes;
      notify();
    });
    // the repo link is a real anchor (default navigation opens a new tab); just
    // close the menu behind it — no tap()/preventDefault, which would swallow
    // the navigation
    $("#menuGithub").addEventListener("click", () => setMenu(false));
    // pressing anywhere outside dismisses the menu (capture phase runs before
    // the target's own tap() handler, and the button itself is excluded so
    // its toggle still sees the menu open)
    window.addEventListener(
      "pointerdown",
      (e) => {
        const t = e.target as Node;
        if (menuOpen() && !menu.contains(t) && !menuBtn.contains(t)) setMenu(false);
      },
      true
    );

    tap($("#closeHelp"), closeHelp);
    tap($("#closeHelpX"), closeHelp);
    tap($("#closeAbout"), closeAbout);
    tap($("#closeAboutX"), closeAbout);
    // tapping the dimmed backdrop (not the card) also dismisses
    help.addEventListener("pointerdown", (e) => {
      if (e.target === help) closeHelp();
    });
    about.addEventListener("pointerdown", (e) => {
      if (e.target === about) closeAbout();
    });
    const helpOpen = () => !help.classList.contains("hidden");
    const aboutOpen = () => !about.classList.contains("hidden");
    // Esc or Enter dismiss the dialog; capture phase so the gameplay Esc
    // handler (lift finger) doesn't also fire while the dialog is up, and so
    // Enter doesn't leak into any focused control
    window.addEventListener(
      "keydown",
      (e) => {
        // Enter dismisses a dialog — unless a link inside it has focus, where
        // Enter must activate the link (the About card's GitHub anchor)
        const dismiss =
          e.key === "Escape" ||
          (e.key === "Enter" && !(document.activeElement instanceof HTMLAnchorElement));
        if (dismiss && helpOpen()) {
          closeHelp();
          e.stopPropagation();
          e.preventDefault();
        } else if (dismiss && aboutOpen()) {
          closeAbout();
          e.stopPropagation();
          e.preventDefault();
        } else if (e.key === "Escape" && menuOpen()) {
          setMenu(false);
          e.stopPropagation();
          e.preventDefault();
        }
      },
      true
    );
    // ? opens the help dialog (mirrors the menu's "How to play…" item)
    window.addEventListener("keydown", (e) => {
      if (e.key === "?" && !helpOpen() && !aboutOpen()) help.classList.remove("hidden");
    });
  }

  showHelp(): void {
    this.root.querySelector("#help")!.classList.remove("hidden");
  }

  /** Open the help on the first visit only; the ☰ menu reopens it. */
  welcome(): void {
    if (!helpSeen()) this.showHelp();
  }

  /** Position (0..1 from the nut) the cursor is hovering over, or null, and
   * the string lane a touch there would catch (it may differ from the
   * selected string — touching another lane moves the finger to it). */
  private hoverS: number | null = null;
  private hoverLane = state.stringIdx;

  setHoverPosition(s: number | null, lane = state.stringIdx): void {
    this.hoverS = s;
    this.hoverLane = lane;
  }

  /** Pointers holding down a string button. */
  private heldStrings = new Set<number>();

  /** The other string of the user's double stop, for the buttons: read each frame. */
  setUserSecond(string: number | undefined): void {
    if (string === this.userSecond) return;
    this.userSecond = string;
    this.sync();
  }

  private named: InstrumentName | null = null;

  /** Show the names of this instrument's strings, wherever they are. */
  private nameStrings(): void {
    if (this.named === state.instrument) return;
    this.named = state.instrument;
    const names = STRINGS_OF[state.instrument].map((s) => s.name);
    this.root.querySelectorAll<HTMLButtonElement>(".str").forEach((b, i) => {
      b.innerHTML = `${names[i][0]}<sub>${names[i].slice(1)}</sub>`;
    });
    const letters = names.map((n) => n[0]);
    this.root.querySelectorAll(".string-names").forEach((e) => {
      e.textContent = `${letters.slice(0, -1).join(", ")} or ${letters[letters.length - 1]}`;
    });
    this.root.querySelectorAll(".string-keys").forEach((e) => {
      e.innerHTML = letters.map((l) => `<kbd>${l}</kbd>`).join(" ");
    });
    (this.root.querySelector("#instrumentSel") as HTMLSelectElement).value = state.instrument;
  }

  /** Reflect state into the controls. */
  private sync(): void {
    this.nameStrings();
    this.root.querySelectorAll<HTMLButtonElement>(".tool").forEach((b) =>
      b.classList.toggle("on", b.dataset.tool === state.tool)
    );
    this.root.querySelectorAll<HTMLButtonElement>(".lm").forEach((b) =>
      b.classList.toggle("on", b.dataset.lm === state.leftMode)
    );
    this.root.querySelectorAll<HTMLButtonElement>(".str").forEach((b) =>
      b.classList.toggle("on", [state.stringIdx, this.userSecond].includes(Number(b.dataset.str)))
    );
    (this.root.querySelector("#force") as HTMLInputElement).value = String(state.bowForce);
    // Hair (bow tilt) only applies to the bow, so grey it out in the pluck tools
    const hairInput = this.root.querySelector("#hair") as HTMLInputElement;
    hairInput.value = String(state.bowHairWidth);
    const hairOff = state.tool !== "bow";
    hairInput.disabled = hairOff;
    (hairInput.closest("label") as HTMLElement).classList.toggle("disabled", hairOff);
    const nodesSel = this.root.querySelector("#nodesSel") as HTMLSelectElement;
    nodesSel.value = state.markers;
    // the Guides select is always live (the lines draw in either finger
    // mode); the two snap rows swap roles with the finger mode — guide
    // snapping works under a pressed finger (and needs guides to exist),
    // node snapping under a harmonic touch
    const touch = state.leftMode === "touch";
    const guideSel = this.root.querySelector("#guideSel") as HTMLSelectElement;
    guideSel.value = state.guides;
    const snap = this.root.querySelector("#menuSnap") as HTMLButtonElement;
    const snapOff = touch || state.guides === "off";
    snap.classList.toggle("disabled", snapOff);
    snap.setAttribute("aria-disabled", String(snapOff));
    snap.classList.toggle("on", state.snap);
    snap.setAttribute("aria-checked", String(state.snap));
    const snapNodes = this.root.querySelector("#menuSnapNodes") as HTMLButtonElement;
    snapNodes.classList.toggle("disabled", !touch);
    snapNodes.setAttribute("aria-disabled", String(!touch));
    snapNodes.classList.toggle("on", state.snapNodes);
    snapNodes.setAttribute("aria-checked", String(state.snapNodes));
  }

  /** Per-frame tuner + position readout update, for the user's hand or a piece's.
   * `second` is the other string of a double stop. */
  updateMeters(
    hand: Pick<PlayerState, "stringIdx" | "fingerOn" | "fingerPos" | "leftMode">,
    second: Held | null
  ): void {
    // Audio-status pill: the engine prewarms at page load but the context
    // stays muted until the first user gesture (autoplay policy) — and on a
    // slow first visit the worklet itself may still be loading. Say which,
    // rather than letting a responsive-but-silent string read as broken.
    const { running, started } = shownEngine();
    const hint = running ? "" : started ? "🔇 Tap for sound" : "🔇 Sound loading…";
    if (hint !== this.soundHintText) {
      this.soundHintText = hint;
      if (hint) this.soundHintEl.textContent = hint;
      this.soundHintEl.classList.toggle("off", hint === "");
    }
    const f = state.detectedFreq;
    const strings = STRINGS_OF[state.instrument];
    // Two notes have no one pitch to detect (a third reads as the note two
    // octaves below), so name the ones that are held, lower string first
    const pair = second
      ? [{ string: hand.stringIdx, fingerOn: hand.fingerOn, fingerPos: hand.fingerPos }, second]
          .sort((a, b) => a.string - b.string)
          .map((h) => freqToNote(heldFreq(strings[h.string].spec.f0, h.fingerOn ? h.fingerPos : null, hand.leftMode))?.name ?? "—")
          .join(" + ")
      : null;
    this.noteEl.classList.toggle("pair", pair !== null);
    this.centsNeedle.classList.toggle("off", pair !== null);
    if (pair !== null) {
      this.noteEl.textContent = pair;
      this.centsEl.textContent = "";
      this.freqEl.textContent = "";
    } else if (f > 0 && state.meter.rms > 0.001) {
      const n = freqToNote(f);
      if (n) {
        this.noteEl.textContent = n.name;
        this.centsEl.textContent = `${n.cents >= 0 ? "+" : ""}${n.cents}¢`;
        this.freqEl.textContent = `${f.toFixed(1)} Hz`;
        this.centsNeedle.style.left = `${50 + Math.max(-50, Math.min(50, n.cents))}%`;
        this.centsNeedle.style.opacity = "1";
      }
    } else {
      // blank (not an em-dash — that reads as a drag handle on the panel);
      // the nbsp holds the line's height so the panel doesn't shrink
      this.noteEl.innerHTML = "&nbsp;";
      this.centsEl.textContent = "";
      this.freqEl.textContent = "";
      this.centsNeedle.style.opacity = "0.2";
    }
    const m = state.meter;
    if (m.bowing && m.rms > 0.002) {
      // prolonged sticking = overpressure ("pressed"/raucous); mostly
      // slipping = the bow skating over the string ("surface" whistle)
      const txt = m.slipRatio < 0.04 ? "pressed" : m.slipRatio > 0.6 ? "surface" : "stick–slip";
      this.slipEl.textContent = txt;
      this.slipEl.className =
        "slip " + (m.slipRatio < 0.04 ? "bad" : m.slipRatio > 0.6 ? "warn" : "good");
    } else {
      this.slipEl.textContent = "";
    }
    // note under the finger, or a guide for the hovered position. The finger
    // acts on the string at its patch's bridge-side edge when pressed but
    // under its middle for a Touch-mode brush (see fingerNode in StringSim)
    const f0 = strings[hand.stringIdx].spec.f0;
    if (second) {
      this.posNoteEl.innerHTML = "&nbsp;";
    } else if (hand.fingerOn) {
      const n = freqToNote(f0 / (1 - stopAt(hand.fingerPos, hand.leftMode)));
      if (n) this.posNoteEl.textContent = `stop: ${n.name} ${n.cents >= 0 ? "+" : ""}${n.cents}¢`;
    } else if (this.hoverS !== null && this.hoverS > 0.01) {
      // guide on the *hovered* lane: a touch there would catch that string
      const hf0 = strings[this.hoverLane].spec.f0;
      const n = freqToNote(hf0 / (1 - stopAt(this.hoverS, hand.leftMode)));
      if (n) this.posNoteEl.textContent = `here: ${n.name} ${n.cents >= 0 ? "+" : ""}${n.cents}¢`;
    } else {
      this.posNoteEl.innerHTML = "&nbsp;";
    }
  }
}

/** Where a finger centred here stops the string, in this finger mode. */
function stopAt(center: number, mode: LeftMode): number {
  return mode === "touch" ? Math.max(0, center) : fingerStop(center, LEFT_PRESSURE[mode]);
}

/**
 * Activate a HUD button on `pointerdown` rather than `click`. Browsers only
 * synthesise `click` for the *primary* pointer, so while one finger holds a
 * bow stroke on the canvas, a second finger tapping a button would otherwise
 * do nothing until the first is lifted — you couldn't switch strings
 * mid-stroke. Reacting on press (not release) also makes switching feel
 * immediate, and it keeps engine.ensureStarted() inside the live user
 * gesture, which iOS requires to unlock audio. Keyboard activation still
 * arrives as a `click` with detail 0 and no preceding pointerdown.
 */
function tap(el: HTMLElement, fn: (e: MouseEvent) => void): void {
  el.addEventListener("pointerdown", (e) => {
    // Only the main button: right/middle clicks must not activate. Every
    // touch contact reports button 0, so this keeps non-primary fingers
    // working — an isPrimary check here would re-break mid-stroke taps.
    if (e.button !== 0) return;
    e.preventDefault(); // keep focus where it is; no compat mouse events
    fn(e);
  });
  el.addEventListener("click", (e) => {
    if (e.detail === 0) fn(e); // keyboard (Enter/Space) only
  });
}
