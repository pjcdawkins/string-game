/**
 * Thin AudioWorklet wrapper around the pure-TS ViolinSim model (four strings
 * coupled at a shared bridge; the bow/finger controls act on the selected
 * string, or two of them for a double stop, while the others ride along
 * sympathetically).
 * Continuous controls arrive as k-rate AudioParams (smoothed further inside
 * the sim); discrete events (plucks, string selection) arrive via the port.
 * A piece arrives whole, as a track, and is then played from here in place of the
 * live controls until it is released (see track.ts).
 * The processor periodically posts state (rms / slip / freq) back for the
 * visualisation.
 */
import { ViolinSim } from "./dsp/ViolinSim";
import { CONTROLS, TrackReader, controlDefaults } from "./track";
import type { ControlValues, Pluck } from "./track";
import { STRINGS } from "../instrument";

/** Jumping within a piece: the old place fades out over FADE blocks, then the hands get
 * SETTLE silent blocks in the new place, so that no control is still moving when the
 * bow starts, on strings at rest. At 48 kHz, 21 and 43 ms. */
const FADE = 8;
const SETTLE = 16;

class StringProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return CONTROLS;
  }

  // played index 2 = the A string, matching the app's initial selection
  // (main.ts sends a selectString on startup regardless)
  private sim = new ViolinSim(
    sampleRate,
    STRINGS.map((s) => s.spec),
    2
  );
  private framesSinceState = 0;
  private piece: TrackReader | null = null;
  private live = controlDefaults(); // the live controls as they last were, during a piece too
  private pieceMoving = false; // false while paused, and once it is over
  /** Under way to another place in a piece, or back to the live controls (null). */
  private jump: { to: TrackReader | null; id: number; age: number; paused: boolean } | null = null;

  constructor() {
    super();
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
          // a pluck may follow before the next block, and needs the user's own finger
          this.apply(this.live);
          // a fade has to finish before the strings are heard again
          if (this.jump) this.jump = this.jump.age < FADE ? { ...this.jump, to: null } : null;
          return;
      }
      if (this.piece) return; // the violin is in other hands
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
    };
  }

  private play(to: TrackReader, id: number, jump: boolean): void {
    if (jump || this.jump) {
      this.jump = { to, id, age: Math.min(this.jump?.age ?? 0, FADE), paused: false };
      return;
    }
    this.piece = to;
    this.pieceMoving = true;
    this.port.postMessage({ type: "playing", id, time: currentTime });
  }

  /** One block of a jump. Returns true while the bow has to wait. */
  private continueJump(): boolean {
    const { jump, sim } = this;
    if (!jump) return false;
    if (jump.age === FADE) {
      sim.reset();
      if (!jump.to) {
        this.jump = null;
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

  private apply(parameters: ControlValues): void {
    const { sim } = this;
    sim.bowOn = parameters.bowOn[0] > 0.5;
    sim.bowVelocity = parameters.bowVelocity[0];
    sim.bowForce = parameters.bowForce[0];
    sim.bowPosition = parameters.bowPosition[0];
    sim.bowHairWidth = parameters.bowHairWidth[0];
    sim.fingerOn = parameters.fingerOn[0] > 0.5;
    sim.fingerPosition = parameters.fingerPosition[0];
    sim.fingerPressure = parameters.fingerPressure[0];
    sim.secondFingerOn = parameters.secondFingerOn[0] > 0.5;
    sim.secondFingerPosition = parameters.secondFingerPosition[0];
    sim.secondFingerPressure = parameters.secondFingerPressure[0];
    sim.bowShare = parameters.bowShare[0];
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
    const out = outputs[0][0];
    const sim = this.sim;
    const fading = this.jump && this.jump.age < FADE ? this.jump.age : -1;
    const settling = this.continueJump();
    if (this.piece && this.pieceMoving) this.pieceMoving = this.piece.advance(this.selectString, this.pluck);
    if (this.piece) for (const { name } of CONTROLS) this.live[name][0] = live[name][0];
    this.apply(this.piece?.controls ?? live);
    if (settling) sim.bowOn = false;
    sim.process(out);
    if (settling) out.fill(0);
    if (fading >= 0) {
      for (let i = 0; i < out.length; i++) out[i] *= 1 - (fading + (i + 1) / out.length) / FADE;
    }

    this.framesSinceState += out.length;
    if (this.framesSinceState >= 512) {
      this.framesSinceState = 0;
      this.port.postMessage({ type: "state", ...sim.getState(), levels: sim.stringAmplitudes() });
    }
    return true;
  }
}

registerProcessor("bowed-string", StringProcessor);
