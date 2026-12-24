/**
 * The Listen button, the list of pieces it opens, and the bar shown while one plays.
 * The other controls are hidden then (body.performing), as they are the user's own
 * and have no part in the piece.
 */
import type { Piece } from "../pieces/catalog";
import type { PiecePlayer, Status } from "../pieces/piecePlayer";
import { isPlayingKey } from "../input/keyboard";

const icon = (path: string): string => `<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="${path}"/></svg>`;
const PLAY = icon("M4 2.5v11l9-5.5z");
const PAUSE = icon("M4 2.5h3v11H4zM9 2.5h3v11H9z");
const STOP = icon("M3.5 3.5h9v9h-9z");

type Catalog = typeof import("../pieces/catalog");

export class Listen {
  private button: HTMLButtonElement;
  private dialog: HTMLDialogElement;
  private list: HTMLElement;
  private bar: HTMLElement;
  private toggle: HTMLButtonElement;
  private timeEl: HTMLElement;
  private slider: HTMLInputElement;
  private dragging = false; // the slider shows where the thumb is, not the music
  private statusEl: HTMLElement;
  private shown = "";
  private piece: Piece | null = null;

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
          <p>The violin and the cello play these by themselves, a little differently each time. Touch the strings to take over.</p>
          <div id="pieceList"></div>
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
    <div class="visually-hidden" id="pieceStatus" role="status"></div>`;
    parent.appendChild(root);
    const $ = <T extends HTMLElement>(id: string): T => root.querySelector(`#${id}`) as T;
    this.button = $("listenBtn");
    this.dialog = $("pieces");
    this.list = $("pieceList");
    this.bar = $("pieceBar");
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

    // keys meant for these buttons are not for the violin
    this.dialog.addEventListener("keydown", (e) => e.stopPropagation());
    for (const el of [this.button, this.bar]) {
      el.addEventListener("keydown", (e) => {
        if (e.key === " " || e.key === "Enter") e.stopPropagation();
      });
    }

    // Touching the violin or a playing key takes it back. This runs before the touch
    // or key is played, so it already acts on the user's own instrument.
    window.addEventListener("pointerdown", (e) => e.target === canvas && player.stop(), true);
    window.addEventListener(
      "keydown",
      (e) => {
        if (!player.active || this.dialog.open || e.defaultPrevented) return;
        if (e.key === "Escape") {
          // only stops the piece: on its own instrument Esc would also reset the tools
          e.stopImmediatePropagation();
          e.preventDefault();
          player.stop();
          return;
        }
        const onButton = this.bar.contains(e.target as Node) || e.target === this.button;
        const pressed = onButton && (e.key === " " || e.key === "Enter");
        if (!pressed && !e.repeat && isPlayingKey(e)) player.stop();
      },
      true
    );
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
    this.slider.setAttribute("aria-valuetext", `${clock(elapsed)} of ${clock(total)}`);
  }

  private async open(): Promise<void> {
    this.dialog.showModal();
    if (this.list.childElementCount) return;
    this.list.textContent = "Loading…";
    try {
      const catalog = await this.load();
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
  private fill({ pieces, preparePiece }: Catalog): Map<Piece, HTMLElement> {
    const lengths = new Map<Piece, HTMLElement>();
    this.list.replaceChildren();
    let work = "";
    let group!: HTMLElement;
    for (const piece of pieces) {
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
      length.className = "piece-length";
      lengths.set(piece, length);
      button.append(title, length);
      button.addEventListener("click", (e) => {
        this.unlockAudio(); // while the tap still counts
        this.piece = piece;
        this.dialog.close();
        const byKey = e.detail === 0;
        this.player.play(preparePiece(piece), { title: piece.title, artist: piece.composer, album: piece.work }).then(
          () => byKey && this.toggle.focus(),
          () => (this.statusEl.textContent = "The sound could not be started.")
        );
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
    if (!on && this.bar.contains(document.activeElement)) this.button.focus();
    document.body.classList.toggle("performing", on);
    this.bar.classList.toggle("hidden", !on);
    const title = this.piece?.title ?? "";
    this.bar.querySelector("#pieceTitle")!.textContent = title;
    this.slider.max = String(this.player.total);
    this.dragging = false;
    this.toggle.innerHTML = status === "playing" ? PAUSE : PLAY;
    this.toggle.setAttribute("aria-label", status === "playing" ? "Pause" : "Play");
    this.statusEl.textContent = `${{ playing: "Playing", paused: "Paused", stopped: "Stopped" }[status]}: ${title}`;
    this.update();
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
