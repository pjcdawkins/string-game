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
  private progress: HTMLElement;
  private statusEl: HTMLElement;
  private timeText = "";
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
          <p>The violin plays these itself, a little differently each time. Touch it to take over.</p>
          <div id="pieceList"></div>
        </div>
      </div>
    </dialog>
    <div class="panel piece-bar hidden" id="pieceBar" role="group" aria-label="Piece">
      <button class="seg" id="pieceToggle"></button>
      <div class="piece-info">
        <div class="piece-title" id="pieceTitle"></div>
        <div class="piece-time" id="pieceTime"></div>
      </div>
      <button class="seg" id="pieceStop" aria-label="Stop">${STOP}</button>
      <div class="piece-progress" id="pieceProgress" aria-hidden="true"></div>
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
    this.progress = $("pieceProgress");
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
        if (player.status === "stopped" || this.dialog.open || e.defaultPrevented) return;
        if (e.key === "Escape") {
          // only stops the piece: on its own instrument Esc would also reset the tools
          e.stopImmediatePropagation();
          e.preventDefault();
          player.stop();
          return;
        }
        const pressed = this.bar.contains(e.target as Node) && (e.key === " " || e.key === "Enter");
        if (!pressed && !e.repeat && isPlayingKey(e)) player.stop();
      },
      true
    );
  }

  private async open(): Promise<void> {
    this.dialog.showModal();
    if (this.list.childElementCount) return;
    this.list.textContent = "Loading…";
    try {
      const catalog = await this.load();
      const lengths = this.fill(catalog);
      // planning a piece takes a slow phone a moment, so the list comes first
      for (const [piece, el] of lengths) {
        await new Promise((resolve) => setTimeout(resolve));
        el.textContent = clock(catalog.pieceLength(piece));
      }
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
        this.player.play(preparePiece(piece)).then(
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
    this.toggle.innerHTML = status === "playing" ? PAUSE : PLAY;
    this.toggle.setAttribute("aria-label", status === "playing" ? "Pause" : "Play");
    this.statusEl.textContent = `${{ playing: "Playing", paused: "Paused", stopped: "Stopped" }[status]}: ${title}`;
    this.update();
  }

  /** Call every frame. */
  update(): void {
    const { elapsed, total, status } = this.player;
    if (status === "stopped") return;
    const text = `${clock(elapsed)} / ${clock(total)}`;
    if (text === this.timeText) return;
    this.timeText = text;
    this.timeEl.textContent = text;
    this.progress.style.transform = `scaleX(${elapsed / total})`;
  }
}

const clock = (seconds: number): string => {
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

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
  p.append("Score: ", source, piece.licence ? `, ${piece.licence}` : "");
  return p;
}
