/**
 * Plays a piece on the app's violin or cello: play, pause, stop, and where it is. The sound
 * is the audio worklet's business, so this only says when to start and stop, and
 * follows the audio clock for the picture.
 *
 * The user's own player and settings take no part: they wait as they were, and take over
 * the piece's instrument at the end (see main.ts).
 */
import type { Track } from "../audio/track";
import type { InstrumentName } from "../instrument";
import { acrossStrings } from "../bridge";
import { LEAD_S, TAIL_S } from "./perform";
import type { NowPlaying, Titles } from "./nowPlaying";
import type { Hands, Performance, PreparedPiece } from "./perform";

/** The part of the audio engine this needs. */
export interface TrackEngine {
  ensureStarted(): Promise<void>;
  playTrack(track: Track, from: number, jump?: boolean): void;
  pauseTrack(): void;
  releaseTrack(string: number, second?: number): void;
  readonly trackTime: number;
  onTrack?: ((event: "stalled" | "ended") => void) | null;
}

/** A stall this soon after the last one, in ms, shows that the device cannot keep up for now. */
const STALLED_AGAIN_MS = 10000;

/** The bow is on its way from one string to the next for this long. It is halfway, on both, as the new one takes over, and
 * among quick notes it does not go all the way, like a player's. */
const CROSSING_S = 0.12;

export type Status = "stopped" | "playing" | "paused";

export class PiecePlayer {
  status: Status = "stopped";
  private piece: PreparedPiece | null = null;
  private performance: Performance | null = null;
  private pausedAt = 0;
  private cursor = 0; // the frame last shown
  private shownAt = 0; // and when
  private wakeLock = new WakeLock();
  private stalled = false; // while "playing": silent at pausedAt, to go on as soon as it can
  private recoveredAt = -Infinity;
  private ended = false; // the track is, though its last sound may still be on its way out
  private titles: Titles = { title: "" };

  /** `userStrings` are the string the user has selected, and any second one, `changed` hears of a new status. */
  constructor(
    private engine: TrackEngine,
    private userStrings: () => [string: number, second?: number],
    private changed: (status: Status) => void = () => {},
    /** Told of each pluck as it is heard, to draw it. */
    private plucked: (p: number, dx: number, stoppedAt: number) => void = () => {},
    private nowPlaying?: NowPlaying
  ) {
    engine.onTrack = (event) => {
      if (event === "stalled") this.onStall();
      else {
        // update() sees the end too, but no frames are drawn in the background. This does not ask
        // the clock again: if that lagged, the piece would go on for ever
        const { performance } = this;
        this.ended = true;
        setTimeout(() => {
          if (this.ended && this.performance === performance) this.stop();
        }, 1000);
      }
    };
    globalThis.document?.addEventListener("visibilitychange", () => {
      if (this.stalled && !document.hidden) void this.recover();
    });
    nowPlaying?.connect({
      play: () => void this.resume().catch(() => {}),
      pause: () => this.pause(),
      stop: () => this.stop(),
      seek: (elapsed) => this.seek(elapsed),
    });
  }

  /** Play from the start. A tap or key press may have to unlock the audio first (`unlockAudio` in main.ts). */
  async play(piece: PreparedPiece, titles: Titles = { title: "" }): Promise<void> {
    this.stop();
    this.titles = titles;
    this.recoveredAt = -Infinity;
    this.piece = piece;
    this.performance = piece.whole;
    this.pausedAt = 0;
    await this.start();
  }

  /** Once the music is over, and only rings on, this stops: to go on would play the last chord again. */
  pause(): void {
    if (this.status !== "playing") return;
    if (this.elapsed >= this.total) {
      this.stop();
      return;
    }
    this.pausedAt = this.time;
    this.stalled = false;
    this.engine.pauseTrack();
    this.nowPlaying?.pause();
    this.showPlace();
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
    if (this.status === "playing" && !this.stalled) this.playFrom(this.performance.track, true);
    this.showPlace();
  }

  /** The device gave the sound too little time, and it stopped. Try once more, but not
   * over and over: in the background wait for the user to return, else pause. In the last chord or
   * after it there is nothing to go on to, but that chord once more, so the piece is over. */
  private onStall(): void {
    if (this.status !== "playing" || this.stalled) return;
    this.pausedAt = this.engine.trackTime;
    if (this.piece && this.pausedAt >= this.piece.starts[this.piece.starts.length - 1]) {
      this.stop();
      return;
    }
    this.stalled = true;
    if (performance.now() - this.recoveredAt > STALLED_AGAIN_MS) void this.recover();
    else if (!globalThis.document?.hidden) this.pause();
  }

  /** Go on after a stall, from the start of the note. */
  private async recover(): Promise<void> {
    this.recoveredAt = performance.now();
    this.moveTo(this.pausedAt);
    try {
      await this.engine.ensureStarted();
    } catch {
      this.pause();
      return;
    }
    // stopped, paused or already going on? There may have been a seek, too.
    if (!this.stalled || !this.performance) return;
    this.stalled = false;
    this.playFrom(this.performance.track, true);
    this.showPlace();
  }

  private showPlace(): void {
    this.nowPlaying?.moved(this.elapsed, this.total);
  }

  /** To the start of the note at `time`, which gets a new bow stroke. */
  private moveTo(time: number): void {
    if (!this.piece) return;
    const start = [...this.piece.starts].reverse().find((t) => t <= time + 1e-6) ?? this.piece.starts[0];
    this.performance = this.piece.startingAt(start);
    this.pausedAt = start;
    this.cursor = 0;
  }

  /** Give the instrument to the user. */
  stop(): void {
    if (!this.performance) return;
    this.performance = this.piece = null;
    this.stalled = false;
    this.nowPlaying?.stop();
    this.wakeLock.release();
    this.engine.releaseTrack(...this.userStrings());
    this.setStatus("stopped");
  }

  /** What the piece is played on. */
  get instrument(): InstrumentName {
    return this.performance?.track.instrument ?? "violin";
  }

  /** Seconds of music played, and in all. */
  get elapsed(): number {
    return Math.min(this.total, Math.max(0, this.time - LEAD_S));
  }
  get total(): number {
    return this.performance ? this.performance.track.end - LEAD_S - TAIL_S : 0;
  }

  /** Call every frame: the hands to draw, or null if the instrument is the user's. */
  update(): Hands | null {
    this.stopIfOver();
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

  /** Where the bow is across the strings (see bridge.ts) in the hands last drawn: the mean over a crossing's time. */
  get bowAcross(): number {
    const { frames } = this.performance!;
    const from = this.shownAt - CROSSING_S / 2;
    const to = this.shownAt + CROSSING_S / 2;
    let i = this.cursor;
    while (i > 0 && frames[i].time > from) i--;
    let sum = 0;
    for (; i < frames.length && (i === 0 || frames[i].time < to); i++) {
      const { state, player } = frames[i];
      const start = i === 0 ? from : Math.max(from, frames[i].time);
      const end = Math.min(to, frames[i + 1]?.time ?? to);
      sum += acrossStrings(state.stringIdx, player.secondString?.string) * Math.max(0, end - start);
    }
    return sum / CROSSING_S;
  }

  private stopIfOver(): void {
    if (this.status === "playing" && this.performance && this.time >= this.performance.track.end) this.stop();
  }

  private get time(): number {
    return this.status === "playing" && !this.stalled ? this.engine.trackTime : this.pausedAt;
  }

  private async start(): Promise<void> {
    const { performance } = this;
    if (!performance) return;
    this.cursor = 0;
    this.nowPlaying?.start(this.titles); // before any wait, while the tap still counts
    try {
      await this.engine.ensureStarted();
    } catch (err) {
      if (this.performance === performance) this.stop();
      throw err;
    }
    // stopped, paused or started again meanwhile?
    if (this.performance !== performance || this.status === "playing") return;
    this.playFrom(performance.track, this.pausedAt > 0);
    this.wakeLock.request();
    this.setStatus("playing");
    this.showPlace();
  }

  private playFrom(track: Track, jump: boolean): void {
    this.ended = false;
    this.engine.playTrack(track, this.pausedAt, jump);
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
