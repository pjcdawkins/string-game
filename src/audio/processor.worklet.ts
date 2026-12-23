/**
 * Thin AudioWorklet wrapper around the pure-TS ViolinSim model (four strings
 * coupled at a shared bridge; the bow/finger controls act on the selected
 * string, or two of them for a double stop, while the others ride along
 * sympathetically).
 * Continuous controls arrive as k-rate AudioParams (smoothed further inside
 * the sim); discrete events (plucks, string selection) arrive via the port.
 * The processor periodically posts state (rms / slip / freq) back for the
 * visualisation.
 */
import { ViolinSim } from "./dsp/ViolinSim";
import { STRINGS } from "../instrument";

class StringProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: "bowOn", defaultValue: 0, minValue: 0, maxValue: 1, automationRate: "k-rate" },
      { name: "bowVelocity", defaultValue: 0, minValue: -1, maxValue: 1, automationRate: "k-rate" },
      // room for the hardest string crossing, on two strings: full pressure, fastest bow (3.65 each)
      { name: "bowForce", defaultValue: 0.3, minValue: 0, maxValue: 8, automationRate: "k-rate" },
      { name: "bowPosition", defaultValue: 0.88, minValue: 0, maxValue: 1, automationRate: "k-rate" },
      { name: "bowHairWidth", defaultValue: 0, minValue: 0, maxValue: 0.2, automationRate: "k-rate" },
      { name: "fingerOn", defaultValue: 0, minValue: 0, maxValue: 1, automationRate: "k-rate" },
      { name: "fingerPosition", defaultValue: 0.3, minValue: -0.1, maxValue: 1, automationRate: "k-rate" },
      { name: "fingerPressure", defaultValue: 0, minValue: 0, maxValue: 1, automationRate: "k-rate" },
      // a double stop's other string: its finger, and its part of the bow's weight
      { name: "secondFingerOn", defaultValue: 0, minValue: 0, maxValue: 1, automationRate: "k-rate" },
      { name: "secondFingerPosition", defaultValue: 0.3, minValue: -0.1, maxValue: 1, automationRate: "k-rate" },
      { name: "secondFingerPressure", defaultValue: 0, minValue: 0, maxValue: 1, automationRate: "k-rate" },
      { name: "bowShare", defaultValue: 0.5, minValue: 0, maxValue: 1, automationRate: "k-rate" },
    ] as const;
  }

  // played index 2 = the A string, matching the app's initial selection
  // (main.ts sends a selectString on startup regardless)
  private sim = new ViolinSim(
    sampleRate,
    STRINGS.map((s) => s.spec),
    2
  );
  private framesSinceState = 0;

  constructor() {
    super();
    this.port.onmessage = (e: MessageEvent) => {
      const m = e.data;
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
    parameters: Record<string, Float32Array>
  ): boolean {
    const out = outputs[0][0];
    const sim = this.sim;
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
