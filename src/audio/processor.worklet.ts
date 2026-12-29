/**
 * Thin AudioWorklet wrapper around the pure-TS ViolinSim model (four strings
 * coupled at a shared bridge; the bow/finger controls act on the selected
 * string, or two of them for a double stop, while the others ride along
 * sympathetically).
 * Continuous controls arrive as k-rate AudioParams (smoothed further inside
 * the sim); discrete events (plucks, string selection) arrive via the port.
 * What comes out is the force on the bridge, at an output for each instrument: its body follows in the graph (dsp/body.ts).
 * A piece arrives whole, as a track, and is then played from here in place of the
 * live controls until it is released (see track.ts). It says which instrument it is for, and
 * is played on that one whichever the user has.
 * The processor periodically posts state (rms / slip / freq) back for the
 * visualisation.
 */
import { ViolinSim } from "./dsp/ViolinSim";
import { CONTROLS, TrackReader, controlDefaults } from "./track";
import type { ControlValues, Pluck } from "./track";
import { OUTPUTS, STRINGS_ONLY } from "./dsp/body";
import { STRINGS_OF } from "../instrument";
import type { InstrumentName } from "../instrument";

/** Jumping within a piece: the old place fades out over FADE blocks, then the hands get
 * SETTLE silent blocks in the new place, so that no control is still moving when the
 * bow starts, on strings at rest. At 48 kHz, 21 and 43 ms. */
const FADE = 8;
const SETTLE = 16;

/** A piece this many seconds behind the clock has stalled: the device gave the audio
 * thread too little time, as it may in the background. The browser keeps asking for the
 * missed blocks, and once there is time they all come at once, so without a stop the
 * piece would race through them. */
const STALL_S = 0.5;

/** What the user does to the strings, besides the controls. */
type LiveAction = ({ type: "pluck" } & Omit<Pluck, "time">) | { type: "selectString"; index: number; second?: number } | { type: "mute" };

class StringProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return CONTROLS;
  }

  // played index 2 = the A string, matching the app's initial selection
  // (main.ts sends a selectString on startup regardless)
  private made: Partial<Record<InstrumentName, ViolinSim>> = {};
  private instrument: InstrumentName; // the user's own
  private playing: InstrumentName;
  private sim: ViolinSim; // the one being played
  /** The instrument just put down, fading out over FADE blocks. */
  private leaving: { name: InstrumentName; age: number } | null = null;
  private framesSinceState = 0;
  private piece: TrackReader | null = null;
  private live = controlDefaults(); // the live controls as they last were, during a piece too
  private pieceMoving = false; // false while paused, and once it is over
  /** Under way to another place in a piece, or back to the live controls (null), with what
   * the user did meanwhile `waiting` for the strings to be at rest. */
  private jump: { to: TrackReader | null; id: number; age: number; paused: boolean; waiting: LiveAction[] } | null = null;

  private pieceId = 0;
  private stalled = false; // silent, until told to play, or the piece is over
  private clockLead = Infinity; // of the wall clock over the audio's, at its least

  constructor(options?: unknown) {
    super();
    const given = options as { processorOptions?: { instrument?: InstrumentName } } | undefined;
    this.instrument = given?.processorOptions?.instrument ?? "violin";
    this.playing = this.instrument;
    this.sim = this.simOf(this.playing);
    this.port.onmessage = (e: MessageEvent) => {
      const m = e.data;
      switch (m.type) {
        case "play":
          this.play(new TrackReader(m.track, m.from, sampleRate / 128), m.id, m.jump);
          return;
        case "pause":
          if (this.jump) this.jump.paused = true;
          this.piece?.liftBow();
          this.pieceMoving = false;
          return;
        case "release":
          this.piece = null;
          if (this.take(this.instrument)) this.jump = null; // the piece's instrument is fading out already
          if (this.stalled) {
            this.stalled = false;
            this.sim.reset();
          }
          // a fade has to finish before the strings are heard again
          if (this.jump) this.jump = this.jump.age <= FADE ? { ...this.jump, to: null, waiting: [] } : null;
          // a pluck may follow before the next block, and needs the user's own finger
          if (!this.jump) this.apply(this.live);
          return;
        case "instrument":
          this.instrument = m.name;
          // a piece on its way keeps its own, but one that was stopped is fading out already
          if (!this.piece && !this.jump?.to && this.take(m.name) && this.jump) {
            this.jump = null;
            this.apply(this.live); // as for a release
          }
          return;
      }
      if (this.piece) return; // the instrument is in other hands
      if (this.jump) this.jump.waiting.push(m);
      else this.act(m);
    };
  }

  private act(m: LiveAction): void {
    switch (m.type) {
      case "pluck":
        // the bowPosition param only arrives with the next process() call
        this.pluckNow(m);
        break;
      case "selectString":
        // no reset: the string just left keeps ringing sympathetically
        this.sim.selectString(m.index, m.second);
        break;
      case "mute":
        this.sim.reset();
        break;
    }
  }

  private simOf(name: InstrumentName): ViolinSim {
    return (this.made[name] ??= new ViolinSim(sampleRate, STRINGS_OF[name].map((s) => s.spec), 2, STRINGS_ONLY));
  }

  /** Play this instrument from now on. False if it is in hand already. */
  private take(name: InstrumentName): boolean {
    const next = this.simOf(name);
    if (next === this.sim) return false;
    if (this.leaving?.name === name) next.reset(); // taken up again at once
    // for a jump it may be fading out already, or have done so
    const age = this.jump?.age ?? 0;
    if (age >= FADE) this.sim.reset();
    this.leaving = age < FADE ? { name: this.playing, age } : null;
    this.playing = name;
    this.sim = next;
    return true;
  }

  /** What is left of the instrument just put down. */
  private fadeLeaving(outputs: Float32Array[][]): void {
    if (!this.leaving) return;
    const sim = this.simOf(this.leaving.name);
    const out = outputs[OUTPUTS.indexOf(this.leaving.name)][0];
    sim.process(out);
    for (let i = 0; i < out.length; i++) out[i] *= (1 - (this.leaving.age + (i + 1) / out.length) / FADE);
    if (++this.leaving.age < FADE) return;
    sim.reset();
    this.leaving = null;
  }

  private play(to: TrackReader, id: number, jump: boolean): void {
    this.take(to.track.instrument);
    if (jump || this.jump || this.stalled) {
      // after a stall there is nothing to fade out
      const age = this.stalled ? FADE : Math.min(this.jump?.age ?? 0, FADE);
      this.stalled = false;
      this.jump = { to, id, age, paused: false, waiting: [] };
      return;
    }
    this.piece = to;
    this.pieceId = id;
    this.pieceMoving = true;
    this.clockLead = Infinity;
    this.port.postMessage({ type: "playing", id, time: currentTime });
  }

  /** One block of a jump. Returns true while the bow has to wait. */
  private continueJump(live: ControlValues): boolean {
    const { jump, sim } = this;
    if (!jump) return false;
    if (jump.age === FADE) {
      sim.reset();
      if (!jump.to) {
        this.jump = null;
        this.apply(live);
        for (const m of jump.waiting) this.act(m);
        return false;
      }
      this.piece = jump.to;
      this.pieceMoving = false;
      jump.to.prepare(this.selectString);
    }
    if (jump.age === FADE + SETTLE) {
      sim.reset(); // the old stroke's weight took a moment to leave the string
      this.jump = null;
      if (jump.paused) jump.to!.liftBow();
      else this.play(jump.to!, jump.id, false);
      return false;
    }
    return jump.age++ >= FADE;
  }

  /** Has the moving piece just fallen behind the clock? */
  private hasStalled(): boolean {
    const lead = Date.now() / 1000 - currentTime;
    this.clockLead = Math.min(this.clockLead, lead);
    return lead - this.clockLead > STALL_S;
  }

  private apply(parameters: ControlValues): void {
    const { sim } = this;
    sim.bowOn = parameters.bowOn[0] > 0.5;
    sim.bowVelocity = parameters.bowVelocity[0];
    sim.bowForce = parameters.bowForce[0];
    sim.bowPosition = parameters.bowPosition[0];
    sim.bowTilt = parameters.bowTilt[0];
    sim.bowHairWidth = parameters.bowHairWidth[0];
    sim.fingerOn = parameters.fingerOn[0] > 0.5;
    sim.fingerPosition = parameters.fingerPosition[0];
    sim.fingerPressure = parameters.fingerPressure[0];
    sim.secondFingerOn = parameters.secondFingerOn[0] > 0.5;
    sim.secondFingerPosition = parameters.secondFingerPosition[0];
    sim.secondFingerPressure = parameters.secondFingerPressure[0];
    sim.bowShare = parameters.bowShare[0];
    sim.keptFingers = parameters.keptFingers[0];
  }

  private pluckNow({ position, force, contactWidth, angle, at }: Omit<Pluck, "time">): void {
    this.sim.bowPosition = position;
    this.sim.pluck(force, contactWidth, angle, at);
  }

  /** A pluck in a piece: the hands are where the piece has them now. */
  private pluck = (p: Pluck): void => {
    this.apply(this.piece!.controls);
    this.pluckNow(p);
  };

  private selectString = (index: number, second?: number): void => this.sim.selectString(index, second);

  process(
    _inputs: Float32Array[][],
    outputs: Float32Array[][],
    live: ControlValues
  ): boolean {
    const quiet = outputs[0][0];
    if (this.piece && this.pieceMoving && !this.jump && this.hasStalled()) {
      this.stalled = true;
      this.pieceMoving = false;
      this.port.postMessage({ type: "stalled", id: this.pieceId, time: currentTime });
    }
    if (this.stalled) {
      quiet.fill(0); // and no more work, to be through the missed blocks soon
      return true;
    }
    const fading = this.jump && this.jump.age < FADE ? this.jump.age : -1;
    const settling = this.continueJump(live);
    const sim = this.sim;
    if (this.piece && this.pieceMoving) {
      this.pieceMoving = this.piece.advance(this.selectString, this.pluck);
      if (!this.pieceMoving) this.port.postMessage({ type: "ended", id: this.pieceId });
    }
    if (this.piece) for (const { name } of CONTROLS) this.live[name][0] = live[name][0];
    // the user's hands come with what is waiting, once the piece's strings have faded out
    const handingBack = this.jump && !this.jump.to;
    if (!handingBack) this.apply(this.piece?.controls ?? live);
    if (settling || handingBack) sim.bowOn = false;
    const out = outputs[OUTPUTS.indexOf(this.playing)][0];
    sim.process(out);
    if (settling) out.fill(0);
    if (fading >= 0) {
      for (let i = 0; i < out.length; i++) out[i] *= 1 - (fading + (i + 1) / out.length) / FADE;
    }
    this.fadeLeaving(outputs);

    this.framesSinceState += out.length;
    if (this.framesSinceState >= 512) {
      this.framesSinceState = 0;
      this.port.postMessage({ type: "state", ...sim.getState(), levels: sim.stringAmplitudes() });
    }
    return true;
  }
}

registerProcessor("bowed-string", StringProcessor);
