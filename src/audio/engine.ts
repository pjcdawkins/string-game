/**
 * Main-thread audio engine: owns the AudioContext, the bowed-string
 * AudioWorklet node and an analyser for pitch detection. Exposes a small
 * imperative API used by the input layer and HUD.
 */
import { HeardClock } from "./heardClock";
import workletUrl from "./processor.worklet.ts?worker&url";
import { bodyImpulse, OUTPUTS } from "./dsp/body";
import { reloadIfReplaced } from "../replaced";
import { firstEchoes, roomImpulse } from "./reverb";
import { STRINGS_OF } from "../instrument";
import type { InstrumentName } from "../instrument";
import type { AudioMeter } from "../state";
import { peakCatcher } from "./peakCatcher";
import { controlSetters, packTrack } from "./track";
import type { ControlName, Track } from "./track";

/** Where it is heard from: a step back, not with an ear at the bow, where the hair hisses. From there the room says more, and the highs, which leave the instrument in narrow
 * beams, less: a shelf of `treble` dB around `from` Hz. */
const HEARD = { treble: -3.5, from: 2500 };
/** Wet mix level: the reverb is an ambience, not an effect. The convolver normalises by the response's own energy and length, so re-measure
 * the wet level whenever `roomImpulse` changes. */
const REVERB_WET = 0.275;

/** Level into the limiter (-5 dB): most strokes at the default speed and pressure
 * just fit under it, so soft and loud are heard as played and only louder peaks
 * are held. Higher flattens the dynamics, lower is quieter: see MODEL_NOTES.md,
 * "The limiter was flattening the dynamics". */
const OUTPUT_LEVEL = 0.56;
/** A piece is played with much more bow than the keys give, and is some 6 to 9 dB louder than they are (3.5 dB before its strokes went at one speed, and 3 to 6 more since): this much
 * of the level then, 10 dB down, or the limiter would be at work all the time and flatten the swells. Its peaks still reach the limiter 2 to 6% of the time. */
const PIECE_LEVEL = 0.3;
/** ...reached in about this time (seconds). */
const LEVEL_S = 0.03;
const LIMIT_DB = -2;
const LIMIT_RATIO = 20;
/** Gain every browser's DynamicsCompressor adds by itself (Web Audio spec, for a
 * hard knee). It is taken out again, so quiet notes are not turned up. */
const LIMITER_MAKEUP = 10 ** ((0.6 * -LIMIT_DB * (1 - 1 / LIMIT_RATIO)) / 20);

/** The strings come turned down (see STRINGS_ONLY in body.ts). This turns them up again for the tuner and the meter, to about the level of the
 * whole instrument. */
const STRINGS_LEVEL = 25;

/** An instrument's body. */
function makeBody(ctx: AudioContext, instrument: InstrumentName): ConvolverNode {
  const channels = bodyImpulse(instrument, ctx.sampleRate);
  const buffer = ctx.createBuffer(2, channels[0].length, ctx.sampleRate);
  channels.forEach((data, ch) => buffer.copyToChannel(data, ch));
  const body = ctx.createConvolver();
  body.normalize = false; // only counts if it comes before the buffer
  body.buffer = buffer;
  return body;
}

/** The room's response, with independent noise per channel for stereo width. */
function makeImpulseResponse(ctx: AudioContext): AudioBuffer {
  return stereo(ctx, [roomImpulse(ctx.sampleRate), roomImpulse(ctx.sampleRate)]);
}

function stereo(ctx: AudioContext, channels: Float32Array<ArrayBuffer>[]): AudioBuffer {
  const buffer = ctx.createBuffer(2, channels[0].length, ctx.sampleRate);
  channels.forEach((data, ch) => buffer.copyToChannel(data, ch));
  return buffer;
}

/** Behind the clock by this many seconds, the audio is started afresh before it is used. */
const BEHIND_S = 0.5;
/** The buffer for pieces, in seconds. Longer rides out longer hold-ups of the audio thread,
 * but a pause or a jump is heard later. An "interactive" one is some 10 ms on a phone. */
const PIECES_BUFFER_S = 0.1;
/** Put aside, an engine is turned down for this long before it stops, in ms. */
const PUT_ASIDE_MS = 300;
/** After a piece its strings may ring on for this long, in ms... */
const RING_MS = 3000;
/** ...and woken for a piece that does not come, the engine sleeps again after this. */
const NO_PIECE_MS = 20000;
/** The most levels kept until they are heard: some 4 s, for when no frames are drawn. */
const MAX_COMING = 400;

/** The most the audio's clock and the page's may differ in rate. */
const CLOCK_DRIFT = 0.001;

/** The worklet is given this long to load, in ms, then it is asked for again, with twice the
 * time at each attempt, up to LOAD_MOST_MS: a request made as the phone went to sleep or woke may never be answered. */
const LOAD_MS = 8000;
const LOAD_MOST_MS = 30000;

class TooSlow extends Error {}

/** Rejects if `loading` is not done within `ms`. */
async function within(ms: number, loading: Promise<void>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TooSlow("The audio worklet did not load in time")), ms);
  });
  try {
    await Promise.race([loading, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Resolves once the page is in view. */
async function inView(): Promise<void> {
  while (globalThis.document?.hidden) {
    await new Promise<void>((resolve) => document.addEventListener("visibilitychange", () => resolve(), { once: true }));
  }
}

export class Engine {
  private ctx: AudioContext | null = null;
  private node: AudioWorkletNode | null = null;
  private heard: HeardClock | null = null;
  analyser: AnalyserNode | null = null;
  private starting: Promise<void> | null = null;
  private unlockHandlersInstalled = false;

  meter: AudioMeter = { rms: 0, slipRatio: 0, freq: 440, bowing: false, stringLevels: [0, 0, 0, 0] };
  private coming: { time: number; meter: AudioMeter }[] = [];

  /** Aside, the engine sleeps, whatever the user touches, and leaves the phone's time to
   * the other one. */
  private aside: boolean;
  private asideTimer: ReturnType<typeof setTimeout> | undefined;

  /** One engine is for the user's own playing, and answers at once. The other is only `forPieces`:
   * it has a big buffer, and is awake only for them. */
  constructor(private forPieces = false) {
    this.aside = forPieces;
  }

  get isAside(): boolean {
    return this.aside;
  }

  /** Fade out, and sleep until takeUp(). */
  putAside(): void {
    this.aside = true;
    this.setLevel(0);
    this.sleepIn(PUT_ASIDE_MS);
  }

  takeUp(): void {
    clearTimeout(this.asideTimer);
    if (!this.aside) return;
    this.aside = false;
    this.setLevel(OUTPUT_LEVEL);
    if (!globalThis.document?.hidden) this.resumeNow();
  }

  private sleepIn(ms: number): void {
    clearTimeout(this.asideTimer);
    this.asideTimer = setTimeout(() => {
      this.aside = true;
      this.mute(); // or it would ring on from here when next woken
      this.meter = { ...this.meter, rms: 0, slipRatio: 0, bowing: false, stringLevels: [0, 0, 0, 0] };
      this.coming = [];
      this.rest();
    }, ms);
  }

  /** The meter of the sound being heard now, where the buffer is big enough to matter. */
  get heardMeter(): AudioMeter {
    const now = this.heard?.time ?? 0;
    while (this.coming.length && this.coming[0].time <= now) this.meter = this.coming.shift()!.meter;
    return this.meter;
  }

  async ensureStarted(): Promise<void> {
    if (this.forPieces) this.takeUp();
    await this.wake();
    // only now, as loading may take longer than that
    if (this.forPieces && !this.piece) this.sleepIn(NO_PIECE_MS);
  }

  private async wake(): Promise<void> {
    if (this.node) {
      // Already built. Safari/iOS suspends the context (e.g. after the tab is
      // backgrounded, or if the very first resume lost its gesture), so make
      // sure it is awake again. This runs inside the triggering user gesture.
      if (this.behind) this.dropBacklog();
      else this.resumeNow();
      return;
    }
    if (this.starting) {
      // Still building (worklet module loading): retry the unlock with this
      // gesture too, in case the one that kicked off start() didn't take.
      this.resumeNow();
      return this.starting;
    }
    return this.begin();
  }

  get started(): boolean {
    return this.node !== null;
  }

  /** True once the graph exists and the context is actually rendering audio —
   * i.e. sound would be heard right now. Polled by the HUD's sound hint. */
  get running(): boolean {
    return this.node !== null && this.ctx?.state === "running";
  }

  /** Build the whole audio graph ahead of the first gesture. Fetching and
   * compiling the worklet module is the slow part — a network round trip plus
   * compile, easily over a second on a phone's cache-cold first visit — and
   * deferring it to the first pointerdown used to spend the opening stroke(s)
   * in silence. Creating the context without user activation is fine: it just
   * starts suspended, and the first gesture merely resume()s it (near-instant)
   * via ensureStarted() / the unlock handlers. A prewarm failure is swallowed:
   * build() has already torn down and begin() cleared `starting`, so the first
   * gesture, or the page coming back into view, retries from scratch exactly as it did before prewarming. */
  prewarm(): void {
    if (this.node || this.starting) return;
    this.begin().catch(() => {});
  }

  /** start(), and if it fails, leave the way free for another try. */
  private begin(): Promise<void> {
    const starting = this.start();
    this.starting = starting;
    starting.catch(() => {
      if (this.starting === starting) this.starting = null;
    });
    return starting;
  }

  /** Resume the context synchronously from within a user gesture. iOS only
   * honours resume() while the gesture's activation is still live, so this
   * must be invoked directly from the event handler, never after an await. */
  private resumeNow(): void {
    const ctx = this.ctx;
    if (this.aside) return;
    if (!ctx || (ctx.state === "running" && !this.resting)) return;
    this.resting = false;
    void ctx.resume().catch(() => {});
  }

  private resting = false; // suspended by rest(), though `state` may not say so yet
  private stalled = false; // the worklet fell behind, and has gone silent
  private clockLead = Infinity; // of the page's clock over the audio's, at its least
  private comparedAt = 0;

  /** How far the audio has fallen behind the clock, in seconds. */
  private compareClocks(): number {
    if (this.ctx?.state !== "running") return 0;
    const now = performance.now() / 1000;
    const lead = now - this.ctx.currentTime;
    // no two clocks run at quite the same rate: let the least creep up, or in an hour or
    // two that would look like falling behind
    this.clockLead = Math.min(this.clockLead + CLOCK_DRIFT * (now - this.comparedAt), lead);
    this.comparedAt = now;
    return lead - this.clockLead;
  }

  private get behind(): boolean {
    return this.stalled || this.compareClocks() > BEHIND_S;
  }

  /** However the audio fell behind, the browser may still want every block it missed, and
   * whatever is asked of the worklet waits for them. It forgets them when the context is
   * suspended. Nothing is awaited, as iOS wants the resume() within the gesture: the two
   * take effect in order. */
  private dropBacklog(): void {
    this.rest();
    this.resumeNow();
  }

  private rest(): void {
    this.stalled = false;
    this.clockLead = Infinity;
    this.resting = true;
    void this.ctx?.suspend().catch(() => {});
  }

  /** In the background only a piece needs the sound. Left running for nothing the audio
   * would fall behind, as the system gives it little time. */
  private restWhileHidden(): void {
    if (!globalThis.document?.hidden) this.resumeNow();
    else if (!this.pieceMoving) this.rest();
  }

  /** iOS mutes Web Audio entirely while the device is in Silent Mode, because
   * an AudioContext defaults to the "ambient" audio-session category. Media
   * playback ignores the silent switch, so opt into that category where the
   * Audio Session API exists (Safari 17+). */
  private static requestPlaybackSession(): void {
    const session = (navigator as unknown as { audioSession?: { type: string } }).audioSession;
    if (session) {
      try {
        session.type = "playback";
      } catch {
        // older WebKit builds expose the object but reject assignment
      }
    }
  }

  /** iOS WebKit grants the audio-unlock user activation reliably on the
   * *release* half of a gesture (pointerup / touchend / click); a
   * touch-derived pointerdown — where the app starts the engine — often does
   * not count. Keep permanent capture-phase listeners that retry resume();
   * they are no-ops once the context is running, and double as recovery when
   * iOS suspends the context after backgrounding the tab. The press-half
   * events matter too now that the graph is prewarmed before any gesture:
   * where the browser does grant activation on press (desktop, Android), they
   * unlock the very first touch anywhere on the page, not just the canvas. */
  private installUnlockHandlers(): void {
    if (this.unlockHandlersInstalled) return; // start() may be retried after a failure
    this.unlockHandlersInstalled = true;
    const unlock = (): void => this.resumeNow();
    window.addEventListener("pointerdown", unlock, true);
    window.addEventListener("pointerup", unlock, true);
    window.addEventListener("touchstart", unlock, true);
    window.addEventListener("touchend", unlock, true);
    window.addEventListener("click", unlock, true);
    globalThis.document?.addEventListener("visibilitychange", () => {
      this.restWhileHidden();
      if (!document.hidden) this.prewarm(); // if it failed before: the network may be back
    });
  }

  private async start(): Promise<void> {
    this.installUnlockHandlers();
    Engine.requestPlaybackSession();
    for (let attempt = 0; ; attempt++) {
      // another address, or the browser may wait for the request that hangs
      const url = attempt ? `${workletUrl}${workletUrl.includes("?") ? "&" : "?"}again=${attempt}` : workletUrl;
      try {
        return await this.build(url, Math.min(LOAD_MS * 2 ** attempt, LOAD_MOST_MS));
      } catch (err) {
        if (!(err instanceof TooSlow)) {
          void reloadIfReplaced(workletUrl);
          throw err;
        }
      }
      await inView();
    }
  }

  /** One attempt, with so many ms to load the worklet. */
  private async build(url: string, ms: number): Promise<void> {
    // Older iPads only expose the webkit-prefixed constructor.
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) throw new Error("Web Audio API is not supported in this environment");
    const ctx = new Ctor({ latencyHint: this.forPieces ? PIECES_BUFFER_S : "interactive" });
    this.ctx = ctx;
    this.heard = new HeardClock(ctx);
    try {
      // Kick the resume off *before* the async addModule below: on iOS Safari
      // the context starts suspended and can only be unlocked while the user
      // gesture that called build() is still active. Awaiting addModule first
      // would drop that activation and leave the context muted. On a
      // pre-gesture prewarm this resume is premature — some browsers hold the
      // promise pending until activation arrives, others reject — which is
      // why it is never awaited on the main path below.
      // Aside, it must not run at all, though once the page was touched it would by itself.
      const unlocked = (this.aside ? ctx.suspend() : ctx.resume()).catch(() => {});
      await within(ms, ctx.audioWorklet.addModule(url));
      const node = new AudioWorkletNode(ctx, "bowed-string", {
        numberOfInputs: 0,
        numberOfOutputs: OUTPUTS.length,
        outputChannelCount: OUTPUTS.map(() => 1),
        processorOptions: { instrument: this.instrument },
      });
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = LIMIT_DB;
      limiter.knee.value = 0;
      limiter.ratio.value = LIMIT_RATIO;
      limiter.attack.value = 0.002;
      limiter.release.value = 0.1;
      // The tuner listens to the strings, where a pitch is plainest.
      const strings = ctx.createGain();
      strings.gain.value = STRINGS_LEVEL;
      strings.connect(analyser);
      const heard = ctx.createBiquadFilter();
      heard.type = "highshelf";
      heard.frequency.value = HEARD.from;
      heard.gain.value = HEARD.treble;
      OUTPUTS.forEach((instrument, i) => {
        const body = makeBody(ctx, instrument);
        node.connect(strings, i);
        node.connect(body, i);
        body.connect(heard);
      });
      // Light room reverb, mixed in parallel with the instrument.
      const convolver = ctx.createConvolver();
      convolver.buffer = makeImpulseResponse(ctx);
      const wetGain = ctx.createGain();
      wetGain.gain.value = REVERB_WET;
      const level = ctx.createGain();
      level.gain.value = OUTPUT_LEVEL;
      level.connect(limiter);
      heard.connect(level);
      heard.connect(convolver);
      // the first echoes are as strong as they say, so not normalised
      const echoes = ctx.createConvolver();
      echoes.normalize = false;
      echoes.buffer = stereo(ctx, firstEchoes(ctx.sampleRate));
      heard.connect(echoes);
      echoes.connect(level);
      convolver.connect(wetGain);
      wetGain.connect(level);
      // Overshoots the limiter is too slow for: see peakCatcher.ts.
      const catcher = peakCatcher();
      const intoShaper = ctx.createGain();
      intoShaper.gain.value = catcher.inputGain / LIMITER_MAKEUP;
      const shaper = ctx.createWaveShaper();
      shaper.curve = catcher.curve;
      limiter.connect(intoShaper);
      intoShaper.connect(shaper);
      shaper.connect(ctx.destination);
      node.port.onmessage = (e: MessageEvent) => {
        if (e.data?.type === "playing" && e.data.id === this.pieceId && this.piece) {
          this.piece.startedAt = e.data.time;
        } else if (e.data?.type === "stalled" && e.data.id === this.pieceId && this.piece) {
          this.stalled = true;
          this.piece.stalledAt = e.data.time;
          this.onTrack?.("stalled");
        } else if (e.data?.type === "ended" && e.data.id === this.pieceId && this.piece) {
          this.onTrack?.("ended");
        } else if (e.data?.type === "state") {
          this.compareClocks();
          this.heard?.measure(e.data.time, e.data.sentAt);
          const meter = {
            rms: e.data.rms * STRINGS_LEVEL,
            slipRatio: e.data.slipRatio,
            freq: e.data.freq,
            bowing: e.data.bowing,
            stringLevels: e.data.levels ?? this.meter.stringLevels,
          };
          if (this.forPieces) {
            this.coming.push({ time: e.data.time, meter });
            if (this.coming.length > MAX_COMING) this.coming.shift();
          } else this.meter = meter;
        }
      };
      ctx.onstatechange = () => {
        this.clockLead = Infinity;
        this.heard?.restart();
      };
      this.node = node;
      this.level = level.gain;
      this.analyser = analyser;
      // Retry the resume once the early attempt settles, in case the gesture
      // had expired by the time addModule resolved. Deliberately not awaited:
      // on a pre-gesture prewarm that promise can stay pending until the
      // first real gesture, and start() must still resolve so the graph is
      // usable the moment the unlock handlers get the context running.
      void unlocked.then(() => this.resumeNow());
    } catch (err) {
      // Worklet load failed (network, parse, CORS) or the context could not be
      // built. Tear down so the leaked context is released and a later attempt
      // starts from scratch.
      void ctx.close().catch(() => {});
      this.ctx = null;
      this.heard = null;
      this.level = null;
      this.node = null;
      this.analyser = null;
      throw err;
    }
  }

  private controls = controlSetters((name, value) => this.setParam(name, value));

  private setParam(name: ControlName, v: number): void {
    const p = this.node?.parameters.get(name);
    if (p) p.value = v;
  }

  /** `share` is a double stop's: the part of the force on its second string. */
  setBow(on: boolean, velocity: number, force: number, position: number, share?: number): void {
    this.controls.setBow(on, velocity, force, position, share);
  }

  setBowOn(on: boolean): void {
    this.controls.setBowOn(on);
  }

  /** How much of the bow's hair is on the string, from the edge (brighter) to flat (rounder). The
   * input layer pushes it every frame, so dragging the Hair slider takes effect in mid-stroke. */
  setBowHair(share: number): void {
    this.controls.setBowHair(share);
  }

  setFinger(on: boolean, pos: number, pressure: number): void {
    this.controls.setFinger(on, pos, pressure);
  }

  /** The strings whose finger stays down when the bow leaves them. */
  keepFingers(strings: number[]): void {
    this.controls.keepFingers(strings);
  }

  /** The finger on a double stop's other string. */
  setSecondFinger(on: boolean, pos: number, pressure: number): void {
    this.controls.setSecondFinger(on, pos, pressure);
  }

  /** `angle` (radians out of the bowing plane) and `at`: see StringSim.pluck. */
  pluck(position: number, force: number, contactWidth?: number, angle?: number, at?: number): void {
    if (!this.node) return;
    this.setParam("bowPosition", position);
    this.node.port.postMessage({ type: "pluck", position, force, contactWidth, angle, at });
  }

  /** Move the bow/finger to another string. The strings all keep sounding —
   * the one just left rings on and decays naturally in the worklet's coupled
   * four-string model — so this is a selection, not a preset swap. With a
   * neighbouring `second` string the bow sounds both (see setSecondFinger). */
  selectString(index: number, second?: number): void {
    this.node?.port.postMessage({ type: "selectString", index, ...(second !== undefined && { second }) });
    this.meter.freq = STRINGS_OF[this.instrument][index].spec.f0;
  }

  private instrument: InstrumentName = "violin";

  /** Take up another instrument; the one put down is damped. Say which string next, as
   * for a piece handed back (selectString). A piece now playing keeps its own. */
  setInstrument(name: InstrumentName): void {
    this.instrument = name;
    this.node?.port.postMessage({ type: "instrument", name });
  }

  mute(): void {
    this.node?.port.postMessage({ type: "mute" });
  }

  // --- pieces: a track plays in place of the live controls (see track.ts)

  private pieceId = 0;
  private pieceMoving = false;
  private level: AudioParam | null = null; // into the limiter
  private setLevel(value: number): void {
    this.level?.setTargetAtTime(value, this.ctx!.currentTime, LEVEL_S);
  }
  private piece: { from: number; end: number; startedAt: number | null; stalledAt?: number } | null = null;

  /** Told when a track is over (its last sound may still be on its way out), or has
   * stalled: it is then silent until ensureStarted() and playTrack(). */
  onTrack: ((event: "stalled" | "ended") => void) | null = null;

  /** Play a track from `from` seconds into it. The live controls are ignored,
   * but kept, until releaseTrack(). With `jump`, whatever sounds is faded out first. */
  playTrack(track: Track, from: number, jump = false): void {
    if (!this.node) return;
    clearTimeout(this.asideTimer);
    const packed = packTrack(track);
    this.setLevel(OUTPUT_LEVEL * PIECE_LEVEL);
    this.pieceMoving = true;
    this.piece = { from, end: track.end, startedAt: null };
    this.node.port.postMessage({ type: "play", id: ++this.pieceId, track: packed, from, jump }, [
      packed.times.buffer,
      packed.names.buffer,
      packed.values.buffer,
    ]);
  }

  /** Lift the bow and stop there. The fingers stay down, so the string rings on. */
  pauseTrack(): void {
    this.node?.port.postMessage({ type: "pause" });
    this.pieceMoving = false;
    this.restWhileHidden();
  }

  /** Give the user's instrument back to the live controls, on string `index`, and
   * `second` too if the user holds a double stop. */
  releaseTrack(index: number, second?: number): void {
    this.piece = null;
    this.setLevel(OUTPUT_LEVEL);
    this.node?.port.postMessage({ type: "release" });
    this.pieceMoving = false;
    if (!globalThis.document?.hidden && this.behind) this.dropBacklog();
    else this.restWhileHidden(); // which drops it too
    this.selectString(index, second);
    if (this.forPieces) this.sleepIn(RING_MS);
  }

  /** How far into the track the sound now leaving the speaker is, in seconds. */
  get trackTime(): number {
    const { heard, piece } = this;
    if (!heard || !piece) return 0;
    if (piece.startedAt === null) return piece.from;
    return Math.min(piece.end, piece.from + Math.max(0, Math.min(heard.time, piece.stalledAt ?? Infinity) - piece.startedAt));
  }
}

/** For the user's own playing. */
export const engine = new Engine();
/** For Listen. */
export const pieceEngine = new Engine(true);
/** The one to show: the user's, unless a piece has taken over. */
export const shownEngine = (): Engine => (engine.isAside ? pieceEngine : engine);
