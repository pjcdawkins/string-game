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

/** How much of each pitch is heard, as a gain, of what is music and not a whisper: broadcast loudness (ITU-R BS.1770, the K curve), which is level down to some 100 Hz and a little more in the treble.
 * The A curve is for faint sounds, and has a cello's low notes hardly count. */
function earGain(freq: number): number {
  const second = (x: number, q: number): number => (x * x) / Math.hypot(1 - x * x, x / q);
  const low = second(freq / 38.1, 0.5);
  const s = (freq / 1682) ** 2;
  const high = (1 + 1.585 * s) / (1 + s);
  const room = (1 + 0.668 * (freq / 2500) ** 2) / (1 + (freq / 2500) ** 2); // the app's own shelf (HEARD)
  return low * high * room;
}

/** A short string under a bow as wide as that does not swing so ideally: from so many Hz up a note comes out softer by this much (dB) for each octave. Measured on every string of the violin; a cello hardly gets there. */
export const SHORT = { from: 850, perOctave: 5.7 };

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
  return 10 * Math.log10(power * (impedance / share) ** 2) - SHORT.perOctave * Math.max(0, Math.log2(freq / SHORT.from));
}
