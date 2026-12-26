/**
 * How loud a bowed note comes out, as its player hears it: by ear, the violinist knows which
 * notes bloom and which are dull, and shares out the bow accordingly.
 */
import { BODY_OF } from "../src/audio/dsp/bodyModes";
import type { BodyModel } from "../src/audio/dsp/bodyModes";
import { STRINGS_OF } from "../src/instrument";
import type { InstrumentName } from "../src/instrument";

/** What the body makes of a force at the bridge of this frequency: the gain of its resonances together. */
function bodyGain({ modes, dry, gain }: BodyModel, freq: number): number {
  let re = dry;
  let im = 0;
  for (const [f, q, g] of modes) {
    const a = freq / (f * q);
    const b = 1 - (freq / f) ** 2;
    const size = (gain * g * a) / (a * a + b * b);
    re += size * a;
    im += size * b;
  }
  return Math.hypot(re, im);
}

/** The ear's own response (A-weighting), as a gain. */
function earGain(freq: number): number {
  const f = freq * freq;
  return (1.259 * 12194 ** 2 * f * f) / ((f + 20.6 ** 2) * Math.sqrt((f + 107.7 ** 2) * (f + 737.9 ** 2)) * (f + 12194 ** 2));
}

/**
 * The level (dB, only good for comparing) of a string stopped to sound `freq`, bowed at a given speed at
 * `contact` (a fraction from the nut). In its ideal motion the force on the bridge is a sawtooth, in
 * proportion to the string's weight and to the bow's speed over its distance from the bridge.
 */
export function noteLevel(instrument: InstrumentName, string: number, freq: number, contact: number): number {
  const { f0, impedance = 1 } = STRINGS_OF[instrument][string].spec;
  const share = ((1 - contact) * freq) / f0; // of the string that sounds
  let power = 0;
  for (let n = 1; n * freq < 8000; n++) {
    const f = n * freq;
    power += ((bodyGain(BODY_OF[instrument], f) * earGain(f)) / n) ** 2;
  }
  return 10 * Math.log10(power * (impedance / share) ** 2);
}
