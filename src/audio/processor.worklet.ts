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
import { CONTROLS, TrackReader } from "./track";
import { STRINGS } from "../instrument";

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
  private pieceMoving = false; // false while paused, and once it is over

  constructor() {
    super();
    this.port.onmessage = (e: MessageEvent) => {
      const m = e.data;
      switch (m.type) {
        case "play":
          this.piece = new TrackReader(m.track, m.from, sampleRate / 128);
          this.pieceMoving = true;
          this.port.postMessage({ type: "playing", id: m.id, time: currentTime });
          return;
        case "pause":
          this.piece?.liftBow();
          this.pieceMoving = false;
          return;
        case "release":
          this.piece = null;
          return;
      }
      if (this.piece) return; // the violin is in other hands
      switch (m.type) {
        case "pluck":
          // the bowPosition param only arrives with the next process() call
          this.sim.bowPosition = m.position;
          this.sim.pluck(m.force, m.contactWidth, m.angle);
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

  process(
    _inputs: Float32Array[][],
    outputs: Float32Array[][],
    live: Record<string, Float32Array>
  ): boolean {
    const out = outputs[0][0];
    const sim = this.sim;
    if (this.piece && this.pieceMoving) {
      this.pieceMoving = this.piece.advance((index, second) => sim.selectString(index, second));
    }
    const parameters = this.piece?.controls ?? live;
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
    sim.process(out);

    this.framesSinceState += out.length;
    if (this.framesSinceState >= 512) {
      this.framesSinceState = 0;
      this.port.postMessage({ type: "state", ...sim.getState(), levels: sim.stringAmplitudes() });
    }
    return true;
  }
}

registerProcessor("bowed-string", StringProcessor);
