/**
 * The Listen button, the list of pieces it opens, and the bar shown while one plays.
 * The other controls are hidden then (body.performing), as they are the user's own
 * and have no part in the piece. On a phone the bar would cover the bow, so it folds
 * away to a line that shows the progress, until the line or the violin is tapped.
 */
import type { Piece } from "../pieces/catalog";
import type { PreparedPiece } from "../pieces/perform";
import type { PiecePlayer, Status } from "../pieces/piecePlayer";
import { isPlayingKey } from "../input/keyboard";
import type { InstrumentName } from "../instrument";

const icon = (path: string): string => `<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="${path}"/></svg>`;
const PLAY = icon("M4 2.5v11l9-5.5z");
const PAUSE = icon("M4 2.5h3v11H4zM9 2.5h3v11H9z");
const STOP = icon("M3.5 3.5h9v9h-9z");

const FOLD_AFTER = 3000; // ms the bar stays when left alone

/** Shown in a button while its piece is not ready to play. */
const WAIT = `<span class="piece-wait"><span class="spinner" aria-hidden="true"></span>Preparing…</span>`;
/** Tells a screen reader so. A dialog needs its own, as the rest of the page is out of reach. */
const WAIT_STATUS = `<div class="visually-hidden wait-status" role="status"></div>`;

/** When what has just changed on the page can be seen. */
const painted = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)));

type Catalog = typeof import("../pieces/catalog");

/** What becomes of an invitation to hear a piece. */
export interface Invitation {
  /** Closed without playing it, or there is no such piece. */
  declined(): void;
  /** It is over, and the user has been told how to play. */
  explained(): void;
  /** They want to know more. */
  help(): void;
}

export class Listen {
  private button: HTMLButtonElement;
  private dialog: HTMLDialogElement;
  private list: HTMLElement;
  private bar: HTMLElement;
  private line: HTMLButtonElement;
  private folding: ReturnType<typeof setTimeout> | undefined;
  private toggle: HTMLButtonElement;
  private timeEl: HTMLElement;
  private slider: HTMLInputElement;
  private dragging = false; // the slider shows where the thumb is, not the music
  private statusEl: HTMLElement;
  private shown = "";
  private piece: Piece | null = null;
  private catalog: Catalog | null = null; // once it is loaded
  private waiting: HTMLElement | null = null; // the button of the piece that is to play once it is ready
  private cards: HTMLDialogElement[]; // of an invitation
  private invited: Invitation | null = null; // from Play until the piece is over
  private down = new Set<string | number>(); // the keys and pointers held down

  constructor(
    parent: HTMLElement,
    canvas: HTMLElement,
    private player: PiecePlayer,
    private load: () => Promise<Catalog>,
    private unlockAudio: () => void
  ) {
    const root = document.createElement("div");
    root.id = "listen";
    root.innerHTML = `
    <button class="seg listen-btn" id="listenBtn" aria-haspopup="dialog"><span class="note-icon" aria-hidden="true">♪ </span>Listen</button>
    <dialog class="overlay" id="pieces" aria-labelledby="piecesTitle">
      <div class="card">
        <div class="card-head">
          <div class="card-title">
            <span class="card-brand" id="piecesTitle">Listen<div class="wordmark-rule"></div></span>
          </div>
          <button class="seg close-x" id="closePieces" aria-label="Close">✕</button>
        </div>
        <div class="card-body">
          <p>The violin and the cello play these by themselves, a little differently each time.</p>
          <div id="pieceList"></div>
          ${WAIT_STATUS}
        </div>
      </div>
    </dialog>
    <dialog class="overlay invite" id="invite" aria-labelledby="inviteTitle">
      <div class="card">
        <div class="card-head">
          <div class="card-title">
            <span class="card-brand" id="inviteTitle"></span>
            <h2 id="inviteBy"></h2>
          </div>
          <button class="seg close-x" id="closeInvite" aria-label="Close">✕</button>
        </div>
        <div class="card-body">
          <p id="inviteText"></p>
          <button class="seg accent invite-play" id="invitePlay">${PLAY}<span>Play</span>${WAIT}</button>
          <div id="inviteCredit"></div>
          ${WAIT_STATUS}
        </div>
      </div>
    </dialog>
    <dialog class="overlay invite" id="yourTurn" aria-labelledby="yourTurnTitle">
      <div class="card">
        <div class="card-head">
          <div class="card-title">
            <span class="card-brand" id="yourTurnTitle">Now you try<div class="wordmark-rule"></div></span>
          </div>
          <button class="seg close-x" id="closeYourTurn" aria-label="Close">✕</button>
        </div>
        <div class="card-body">
          <p id="yourTurnText"></p>
          <p><b>Bow</b> by dragging sideways below the fingerboard. Reverse at each end.</p>
          <p><b>Change pitch.</b> Tap the fingerboard, then bow again.</p>
          <p><b>Hear more.</b> Tap <b>Listen</b> at the top for other pieces.</p>
          ${WAIT_STATUS}
        </div>
        <div class="card-foot">
          <button class="seg" id="yourTurnHelp">More tips</button>
          <button class="seg" id="yourTurnAgain"><span>Hear it again</span>${WAIT}</button>
          <button class="seg accent" id="yourTurnStart">Start playing</button>
        </div>
      </div>
    </dialog>
    <div class="panel piece-bar hidden" id="pieceBar" role="group" aria-label="Piece">
      <button class="seg" id="pieceToggle"></button>
      <div class="piece-info">
        <div class="piece-head">
          <span class="piece-title" id="pieceTitle"></span>
          <span class="piece-time" id="pieceTime"></span>
        </div>
        <input type="range" id="pieceSeek" min="0" step="0.1" value="0" aria-label="Position in the piece">
      </div>
      <button class="seg" id="pieceStop" aria-label="Stop">${STOP}</button>
    </div>
    <button class="piece-line hidden" id="pieceLine" aria-label="Player controls" aria-controls="pieceBar"></button>
    <div class="visually-hidden" id="pieceStatus" role="status"></div>`;
    parent.appendChild(root);
    const $ = <T extends HTMLElement>(id: string): T => root.querySelector(`#${id}`) as T;
    this.cards = [$("invite"), $("yourTurn")];
    this.button = $("listenBtn");
    this.dialog = $("pieces");
    this.list = $("pieceList");
    this.bar = $("pieceBar");
    this.line = $("pieceLine");
    this.toggle = $("pieceToggle");
    this.timeEl = $("pieceTime");
    this.slider = $("pieceSeek");
    this.statusEl = $("pieceStatus");

    this.button.addEventListener("click", () => void this.open());
    $("closePieces").addEventListener("click", () => this.dialog.close());
    this.dialog.addEventListener("click", (e) => {
      if (e.target === this.dialog) this.dialog.close(); // the dimmed surround
    });
    this.toggle.addEventListener("click", () => {
      if (player.status === "playing") player.pause();
      else void player.resume();
    });
    $("pieceStop").addEventListener("click", () => player.stop());

    this.bindSlider();

    this.line.addEventListener("click", (e) => {
      this.fold(!this.folded);
      if (!this.folded && e.detail === 0) this.toggle.focus();
    });
    for (const type of ["pointerdown", "pointerup", "keydown"]) this.bar.addEventListener(type, () => this.fold(false));

    // keys meant for these buttons are not for the violin
    for (const d of root.querySelectorAll("dialog")) {
      d.addEventListener("keydown", (e) => e.stopPropagation());
      d.addEventListener("close", () => this.waitAt(null)); // they have changed their mind
    }
    for (const el of [this.button, this.bar, this.line]) {
      el.addEventListener("keydown", (e) => {
        if (e.key === " " || e.key === "Enter") e.stopPropagation();
      });
    }

    this.trackHeld();
    // the list may have been open when the piece ended
    this.dialog.addEventListener("close", () => this.explain());

    // During a piece a touch on the violin does not play it, but shows or folds the bar.
    window.addEventListener(
      "pointerdown",
      (e) => {
        if (e.target !== canvas || !player.active) return;
        e.stopPropagation();
        if (player.status === "playing") this.unlockAudio(); // the system may have silenced it
        if (e.isPrimary) this.fold(!this.folded);
      },
      true
    );
    // A playing key takes the violin back. This runs before the key is played, so it
    // already acts on the user's own instrument.
    window.addEventListener(
      "keydown",
      (e) => {
        if (!player.active || root.querySelector("dialog[open]") || e.defaultPrevented) return;
        if (e.key === "Escape") {
          // only stops the piece: on its own instrument Esc would also reset the tools
          e.stopImmediatePropagation();
          e.preventDefault();
          player.stop();
          return;
        }
        const onButton = this.bar.contains(e.target as Node) || e.target === this.button || e.target === this.line;
        const pressed = onButton && (e.key === " " || e.key === "Enter");
        if (!pressed && !e.repeat && isPlayingKey(e)) player.stop();
      },
      true
    );
  }

  /** The file name of the piece last played. */
  get pieceId(): string | undefined {
    return this.piece?.id;
  }

  /** Is a Christmas piece on offer, playing or just over? */
  get christmas(): boolean {
    return this.piece?.score.meta.season === "christmas" && (this.player.active || this.cards.some((c) => c.open));
  }

  /** Know what is held down, so as not to interrupt a stroke, and explain once it is let go. */
  private trackHeld(): void {
    const released = (id?: string | number): void => {
      if (id === undefined) this.down.clear();
      else this.down.delete(id);
      setTimeout(() => this.explain()); // after the instrument has heard of it
    };
    window.addEventListener("pointerdown", (e) => this.down.add(e.pointerId), true);
    // a Mac does not report the release of a key pressed with Cmd
    window.addEventListener("keydown", (e) => e.metaKey || this.down.add(e.code), true);
    window.addEventListener("pointerup", (e) => released(e.pointerId), true);
    window.addEventListener("pointercancel", (e) => released(e.pointerId), true);
    window.addEventListener("keyup", (e) => released(e.code), true);
    window.addEventListener("blur", () => released());
  }

  /** Offer to play a piece, for someone who followed a link to it: a browser makes no sound
   * before a tap. When it is over, say how to play. */
  async invite(id: string, instrument: InstrumentName, invitation: Invitation): Promise<void> {
    let catalog!: Catalog;
    let piece: Piece | undefined;
    try {
      catalog = this.catalog = await this.load();
      piece = catalog.pieces.find((p) => p.id === id && (p.score.meta.instrument ?? "violin") === instrument);
    } catch {
      // as if it did not exist
    }
    if (!piece) return invitation.declined();
    const found = (this.piece = piece);
    const $ = <T extends HTMLElement>(sel: string): T => document.querySelector(sel) as T;
    const dialog = $<HTMLDialogElement>("#invite");
    $("#inviteTitle").textContent = found.title;
    $("#inviteBy").textContent = [found.composer, found.work !== found.title && found.work].filter(Boolean).join(" · ");
    $("#inviteText").textContent = `A ${instrument} plays this by itself, in slow motion you can see. Your device makes the sound as you listen, so it is a little different each time.`;
    $("#inviteCredit").replaceChildren(credit(found));
    $("#yourTurnText").textContent = `That was a simulated ${instrument}, not a recording.`;
    let accepted = false;
    $("#invitePlay").addEventListener("click", (e) => {
      void this.choose(catalog, found, e, () => {
        accepted = true;
        this.invited = invitation;
      });
    });
    $("#closeInvite").addEventListener("click", () => dialog.close());
    dialog.addEventListener("close", () => accepted || invitation.declined());
    const after = $<HTMLDialogElement>("#yourTurn");
    for (const sel of ["#closeYourTurn", "#yourTurnStart"]) $(sel).addEventListener("click", () => after.close());
    $("#yourTurnHelp").addEventListener("click", () => {
      after.close();
      invitation.help();
    });
    $("#yourTurnAgain").addEventListener("click", (e) => void this.choose(catalog, found, e));
    dialog.showModal();
    $("#invitePlay").focus();
    void catalog.planAhead(found, true).catch(() => {}); // so that Play need not wait, or not for long
  }

  /** If the piece of an invitation is over, say how to play: once nothing is held down, and no
   * other card is open. */
  private explain(): void {
    const { invited } = this;
    if (!invited || this.player.active || this.down.size || document.querySelector("dialog[open]")) return;
    this.invited = null;
    invited.explained();
    this.cards[1].showModal();
    (document.querySelector("#yourTurnStart") as HTMLElement).focus();
  }

  /** Play the piece of the button clicked, as soon as it is ready. Until then the button says so, and its
   * dialog stays open: to close it, or to choose another piece, is to do without this one. */
  private async choose(catalog: Catalog, piece: Piece, e: MouseEvent, starting?: () => void): Promise<void> {
    const button = e.currentTarget as HTMLElement;
    this.unlockAudio(); // while the tap still counts
    if (this.waiting === button) return;
    const dialog = button.closest("dialog")!;
    const planned = catalog.planAhead(piece, true); // before waitAt() has all but one stop
    this.waitAt(button, piece);
    let prepared: PreparedPiece;
    try {
      // preparing it holds the page up for a moment, too
      await Promise.all([painted(), planned]);
      // its close event comes a little after a dialog has closed
      if (this.waiting !== button || !dialog.open) return;
      prepared = catalog.preparePiece(piece);
    } catch (err) {
      if (this.waiting === button) this.waitAt(null);
      throw err;
    }
    starting?.();
    dialog.close();
    this.start(prepared, piece, e.detail === 0);
    this.waitAt(null);
  }

  /** Show that the piece of this button is on its way, and of no other. */
  private waitAt(button: HTMLElement | null, piece?: Piece): void {
    const mark = (el: HTMLElement, text: string): void => {
      el.classList.toggle("preparing", !!text);
      el.closest("dialog")!.querySelector(".wait-status")!.textContent = text;
    };
    if (this.waiting) mark(this.waiting, "");
    this.waiting = button;
    if (button) mark(button, `Preparing: ${piece!.title}`);
    this.setPace();
  }

  /** The other pieces are planned slowly while one plays or somebody waits for it. */
  private setPace(): void {
    this.catalog?.planGently(!!this.waiting || this.player.active);
  }

  private start(prepared: PreparedPiece, piece: Piece, byKey: boolean): void {
    this.piece = piece;
    this.player.play(prepared, { title: piece.title, artist: piece.composer, album: piece.work }).then(
      () => byKey && this.toggle.focus(),
      () => (this.statusEl.textContent = "The sound could not be started.")
    );
  }

  private get folded(): boolean {
    return this.bar.classList.contains("folded");
  }

  /** Fold the bar away, or show it until it has been left alone for a while. It only
   * looks different on a phone (style.css). */
  private fold(folded: boolean): void {
    clearTimeout(this.folding);
    // keep the focus, or Space would next stop the piece (does nothing where the line is not shown)
    if (folded && this.bar.contains(document.activeElement)) this.line.focus();
    this.bar.classList.toggle("folded", folded);
    this.line.setAttribute("aria-expanded", String(!folded));
    if (folded || this.player.status !== "playing") return; // paused, it waits for the user
    this.folding = setTimeout(() => {
      // not under a thumb, nor from someone moving through it by keyboard
      this.fold(!this.dragging && !this.bar.querySelector(":focus-visible"));
    }, FOLD_AFTER);
  }

  /** The jump comes on release; until then only the time shown follows the thumb. */
  private bindSlider(): void {
    const { slider } = this;
    const jump = (): void => {
      if (!this.dragging) return;
      this.dragging = false;
      this.shown = "";
      this.player.seek(Number(slider.value));
      this.update();
    };
    slider.addEventListener("pointerdown", () => (this.dragging = true));
    slider.addEventListener("input", () => {
      this.dragging = true;
      this.showTime(Number(slider.value));
    });
    slider.addEventListener("change", jump); // keys and screen readers, too
    slider.addEventListener("pointerup", () => {
      jump();
      slider.blur(); // hand the keys back to playing
    });
    slider.addEventListener("pointercancel", () => (this.dragging = false));
    slider.addEventListener("keydown", (e) => {
      const step = { ArrowLeft: -5, ArrowDown: -5, ArrowRight: 5, ArrowUp: 5, PageDown: -20, PageUp: 20 }[e.key];
      if (step === undefined) return;
      e.preventDefault();
      slider.value = String(Number(slider.value) + step);
      this.dragging = true;
      jump();
    });
  }

  private showTime(elapsed: number): void {
    const { total } = this.player;
    this.timeEl.textContent = `${clock(elapsed)} / ${clock(total)}`;
    this.line.style.setProperty("--played", String(total ? Math.min(1, elapsed / total) : 0));
    this.slider.setAttribute("aria-valuetext", `${clock(elapsed)} of ${clock(total)}`);
  }

  private async open(): Promise<void> {
    this.dialog.showModal();
    if (this.list.childElementCount) return;
    this.list.innerHTML = `<p class="pieces-loading"><span class="spinner" aria-hidden="true"></span>Loading…</p>`;
    try {
      const catalog = (this.catalog = await this.load());
      this.setPace();
      const lengths = this.fill(catalog);
      // these take a moment, so the list comes first
      await catalog.planAll((piece) => (lengths.get(piece)!.textContent = clock(catalog.pieceLength(piece))));
    } catch {
      this.list.textContent = "";
      const p = document.createElement("p");
      p.textContent = "The pieces could not be loaded. Close this and try again.";
      this.list.append(p);
      // the next opening tries again
      this.dialog.addEventListener("close", () => this.list.replaceChildren(), { once: true });
    }
  }

  /** Returns where each piece's length is to be shown. */
  private fill(catalog: Catalog): Map<Piece, HTMLElement> {
    const lengths = new Map<Piece, HTMLElement>();
    this.list.replaceChildren();
    let work = "";
    let group!: HTMLElement;
    for (const piece of catalog.pieces) {
      if (piece.work !== work) {
        work = piece.work;
        const heading = document.createElement("h3");
        heading.textContent = [piece.composer, work].filter(Boolean).join(": ");
        group = document.createElement("ul");
        group.className = "piece-group";
        this.list.append(heading, group, credit(piece));
      }
      const button = document.createElement("button");
      button.className = "seg piece";
      const title = document.createElement("span");
      title.textContent = piece.title;
      const length = document.createElement("span");
      length.className = "piece-length"; // while it is empty, a spinner (style.css)
      lengths.set(piece, length);
      button.append(title, length);
      button.insertAdjacentHTML("beforeend", WAIT);
      button.addEventListener("click", (e) => {
        this.invited = null; // they have found their way
        void this.choose(catalog, piece, e);
      });
      const item = document.createElement("li");
      item.append(button);
      group.append(item);
    }
    return lengths;
  }

  /** Show a new status of the player. */
  sync(status: Status): void {
    const on = status !== "stopped";
    // the bar is about to go, with the focus in it
    if (!on && (this.bar.contains(document.activeElement) || document.activeElement === this.line)) this.button.focus();
    document.body.classList.toggle("performing", on);
    this.bar.classList.toggle("hidden", !on);
    this.line.classList.toggle("hidden", !on);
    const title = this.piece?.title ?? "";
    this.bar.querySelector("#pieceTitle")!.textContent = title;
    this.slider.max = String(this.player.total);
    this.dragging = false;
    this.toggle.innerHTML = status === "playing" ? PAUSE : PLAY;
    this.toggle.setAttribute("aria-label", status === "playing" ? "Pause" : "Play");
    this.fold(false);
    this.statusEl.textContent = `${{ playing: "Playing", paused: "Paused", stopped: "Stopped" }[status]}: ${title}`;
    this.update();
    this.setPace();
    if (!on) this.explain();
  }

  /** Call every frame. */
  update(): void {
    const { elapsed, status } = this.player;
    if (status === "stopped" || this.dragging) return;
    // a few times a second is all that can be seen
    const shown = elapsed.toFixed(1);
    if (shown === this.shown) return;
    this.shown = shown;
    this.slider.value = shown;
    this.showTime(elapsed);
  }
}

const clock = (seconds: number): string => {
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** A Creative Commons licence asks to be linked to: "CC BY-NC-SA 4.0". */
function licence(name: string): HTMLElement | string {
  const [, terms, version] = /^CC (BY[A-Z-]*) (\d\.\d)$/.exec(name) ?? [];
  if (!terms) return name;
  const a = document.createElement("a");
  a.href = `https://creativecommons.org/licenses/${terms.toLowerCase()}/${version}/`;
  a.target = "_blank";
  a.rel = "noopener noreferrer license";
  a.textContent = name;
  return a;
}

/** Whose score it is, in small print. */
function credit(piece: Piece): HTMLElement {
  const p = document.createElement("p");
  p.className = "piece-credit";
  if (!piece.source && !piece.sourceUrl) return p;
  let source: HTMLElement | string = piece.source ?? "source";
  if (piece.sourceUrl) {
    const a = document.createElement("a");
    a.href = piece.sourceUrl;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.textContent = source;
    source = a;
  }
  p.append("Score: ", source);
  if (piece.licence) p.append(", ", licence(piece.licence));
  return p;
}
