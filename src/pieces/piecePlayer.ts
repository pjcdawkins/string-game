/**
 * Plays a piece on the app's violin: play, pause, stop, and where it is. The sound
 * is the audio worklet's business, so this only says when to start and stop, and
 * follows the audio clock for the picture.
 *
 * The user's own player and settings take no part: they wait as they were, and have
 * the violin back at the end.
 */
import type { Track } from "../audio/track";
import { LEAD_S, TAIL_S } from "./perform";
import type { Hands, Performance, PreparedPiece } from "./perform";

/** The part of the audio engine this needs. */
export interface TrackEngine {
  ensureStarted(): Promise<void>;
  playTrack(track: Track, from: number, jump?: boolean): void;
  pauseTrack(): void;
  releaseTrack(string: number, second?: number): void;
  readonly trackTime: number;
}

export type Status = "stopped" | "playing" | "paused";

export class PiecePlayer {
  status: Status = "stopped";
  private piece: PreparedPiece | null = null;
  private performance: Performance | null = null;
  private pausedAt = 0;
  private cursor = 0; // the frame last shown
  private shownAt = 0; // and when
  private wakeLock = new WakeLock();

  /** `userStrings` are the string the user has selected, and any second one, `changed` hears of a new status. */
  constructor(
    private engine: TrackEngine,
    private userStrings: () => [string: number, second?: number],
    private changed: (status: Status) => void = () => {},
    /** Told of each pluck as it is heard, to draw it. */
    private plucked: (p: number, dx: number, stoppedAt: number) => void = () => {}
  ) {}

  /** Play from the start. Call it from a tap or key press, which may have to unlock the audio. */
  async play(piece: PreparedPiece): Promise<void> {
    this.stop();
    this.piece = piece;
    this.performance = piece.whole;
    this.pausedAt = 0;
    await this.start();
  }

  pause(): void {
    if (this.status !== "playing") return;
    this.pausedAt = this.engine.trackTime;
    this.engine.pauseTrack();
    this.wakeLock.release();
    this.setStatus("paused");
  }

  /** Is there a piece, even one still waiting for the audio to start? */
  get active(): boolean {
    return this.performance !== null;
  }

  /** Go on from the note it was in. */
  async resume(): Promise<void> {
    if (this.status !== "paused") return;
    this.moveTo(this.pausedAt);
    await this.start();
  }

  /** Go to the note at `elapsed` seconds of music. A paused piece stays paused. */
  seek(elapsed: number): void {
    if (this.status === "stopped" || !this.performance) return;
    this.moveTo(elapsed + LEAD_S);
    if (this.status === "playing") this.engine.playTrack(this.performance.track, this.pausedAt, true);
  }

  /** To the start of the note at `time`, which gets a new bow stroke. */
  private moveTo(time: number): void {
    if (!this.piece) return;
    const start = [...this.piece.starts].reverse().find((t) => t <= time + 1e-6) ?? this.piece.starts[0];
    this.performance = this.piece.startingAt(start);
    this.pausedAt = start;
    this.cursor = 0;
  }

  /** Give the violin back. */
  stop(): void {
    if (!this.performance) return;
    this.performance = this.piece = null;
    this.wakeLock.release();
    this.engine.releaseTrack(...this.userStrings());
    this.setStatus("stopped");
  }

  /** Seconds of music played, and in all. */
  get elapsed(): number {
    return Math.min(this.total, Math.max(0, this.time - LEAD_S));
  }
  get total(): number {
    return this.performance ? this.performance.track.end - LEAD_S - TAIL_S : 0;
  }

  /** Call every frame: the hands to draw, or null if the violin is the user's. */
  update(): Hands | null {
    if (this.status === "playing" && this.performance && this.time >= this.performance.track.end) this.stop();
    if (!this.performance) return null;
    const { frames, plucks } = this.performance;
    const { time } = this;
    if (this.status === "playing") {
      // after a jump or a long pause between frames, only what is just heard
      for (const { p, dx, stoppedAt } of plucks.filter((x) => x.time <= time && x.time > Math.max(this.shownAt, time - 0.1))) {
        this.plucked(p, dx, stoppedAt);
      }
    }
    this.shownAt = time;
    if (frames[this.cursor].time > time) this.cursor = 0;
    while (frames[this.cursor + 1]?.time <= time) this.cursor++;
    const shown = frames[this.cursor];
    const next = frames[this.cursor + 1];
    if (this.status === "paused") return { state: shown.state, player: { ...shown.player, bowing: false } };
    if (!next || next.player.bowVel * shown.player.bowVel <= 0) return shown;
    // the bow moves smoothly between the player's frames
    const part = Math.max(0, time - shown.time) / (next.time - shown.time);
    return { state: shown.state, player: { ...shown.player, bowX: shown.player.bowX + part * (next.player.bowX - shown.player.bowX) } };
  }

  private get time(): number {
    return this.status === "playing" ? this.engine.trackTime : this.pausedAt;
  }

  private async start(): Promise<void> {
    const { performance } = this;
    if (!performance) return;
    this.cursor = 0;
    try {
      await this.engine.ensureStarted();
    } catch (err) {
      if (this.performance === performance) this.stop();
      throw err;
    }
    // stopped, paused or started again meanwhile?
    if (this.performance !== performance || this.status === "playing") return;
    this.engine.playTrack(performance.track, this.pausedAt, this.pausedAt > 0);
    this.wakeLock.request();
    this.setStatus("playing");
  }

  private setStatus(status: Status): void {
    this.status = status;
    this.changed(status);
  }
}

/** Keeps the screen on, where the browser can. */
class WakeLock {
  private wanted = false;
  private lock: { release(): Promise<void> } | null = null;

  constructor() {
    // the browser drops it whenever the page is hidden
    globalThis.document?.addEventListener("visibilitychange", () => {
      if (this.wanted && document.visibilityState === "visible") this.request();
    });
  }

  request(): void {
    this.wanted = true;
    void globalThis.navigator?.wakeLock?.request("screen").then(
      (lock) => {
        if (this.wanted) {
          void this.lock?.release();
          this.lock = lock;
        } else void lock.release();
      },
      () => {} // refused, on low battery for one: the piece plays on
    );
  }

  release(): void {
    this.wanted = false;
    void this.lock?.release();
    this.lock = null;
  }
}
