/**
 * Shows the system that a piece is playing. Web Audio by itself does not count as
 * media: Android sees no player, and soon gives the browser in the background too
 * little time to make the sound. So an audio element plays along, as good as silent,
 * and brings the media notification, the lock screen's controls and the media keys.
 */
export interface Controls {
  play(): void;
  pause(): void;
  stop(): void;
  /** To `elapsed` seconds of music. */
  seek(elapsed: number): void;
}

export interface Titles {
  title: string;
  artist?: string;
  album?: string;
}

const RATE = 8000;
const SECONDS = 10; // Chrome takes anything up to 5 s for a sound effect

/** A WAV file of the quietest square wave there is (-90 dB). */
export function quietWav(): ArrayBuffer {
  const samples = RATE * SECONDS;
  const buffer = new ArrayBuffer(44 + 2 * samples);
  const view = new DataView(buffer);
  const text = (at: number, s: string): void => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + 2 * samples, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, RATE, true);
  view.setUint32(28, 2 * RATE, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, 2 * samples, true);
  for (let i = 0; i < samples; i++) view.setInt16(44 + 2 * i, i % 80 < 40 ? 1 : -1, true);
  return buffer;
}

export class NowPlaying {
  private audio: HTMLAudioElement | null = null;
  private url = "";
  private wanted = false;
  private interrupted = false; // paused by the system, for a phone call say
  private controls: Controls | null = null;

  connect(controls: Controls): void {
    this.controls = controls;
  }

  /** Call it from a tap or key press, if start() can only follow later: Safari lets an element play
   * by itself once it was loaded in a tap. */
  unlock(): void {
    if (!this.audio?.src) this.loaded().load();
  }

  /** Call it from a tap or key press, or after unlock(): the browser may refuse it otherwise. */
  start(titles: Titles): void {
    this.wanted = true;
    this.interrupted = false;
    const audio = this.loaded();
    audio.play().catch(() => {}); // the piece plays on without it
    const session = navigator.mediaSession;
    if (!session) return;
    if (typeof MediaMetadata !== "undefined") session.metadata = new MediaMetadata(titles);
    session.playbackState = "playing";
    this.handle({
      play: () => this.controls?.play(),
      pause: () => this.controls?.pause(),
      stop: () => this.controls?.stop(),
      seekto: ({ seekTime }) => seekTime !== undefined && seekTime !== null && this.controls?.seek(seekTime),
    });
  }

  pause(): void {
    this.wanted = false;
    this.audio?.pause();
    if (navigator.mediaSession) navigator.mediaSession.playbackState = "paused";
  }

  stop(): void {
    this.wanted = this.interrupted = false;
    if (!this.audio) return;
    this.audio.pause();
    // without a source there is no player left to show
    this.audio.removeAttribute("src");
    this.audio.load();
    const session = navigator.mediaSession;
    if (!session) return;
    session.metadata = null;
    session.playbackState = "none";
    this.handle({ play: null, pause: null, stop: null, seekto: null });
  }

  /** Where the piece is, or else the few seconds of the silence would be shown. */
  moved(elapsed: number, total: number): void {
    try {
      navigator.mediaSession?.setPositionState?.({ duration: total, position: Math.min(elapsed, total), playbackRate: 1 });
    } catch {
      // only for show
    }
  }

  private loaded(): HTMLAudioElement {
    const audio = (this.audio ??= this.makeAudio());
    if (!audio.src) audio.src = this.url ||= URL.createObjectURL(new Blob([quietWav()], { type: "audio/wav" }));
    return audio;
  }

  private makeAudio(): HTMLAudioElement {
    const audio = new Audio();
    audio.loop = true;
    // The system pauses the element when another app wants the sound, and may start it
    // again. These events come late, so they only count if they still hold.
    audio.addEventListener("pause", () => {
      if (!this.wanted || !audio.paused) return;
      this.interrupted = true;
      this.controls?.pause();
    });
    audio.addEventListener("play", () => {
      if (this.wanted || !this.interrupted || audio.paused) return;
      this.controls?.play();
    });
    return audio;
  }

  private handle(handlers: Partial<Record<MediaSessionAction, MediaSessionActionHandler | null>>): void {
    for (const [action, handler] of Object.entries(handlers)) {
      try {
        navigator.mediaSession.setActionHandler(action as MediaSessionAction, handler);
      } catch {
        // not every browser knows every action
      }
    }
  }
}
