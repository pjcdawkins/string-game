/**
 * The body, as the browser's ConvolverNode plays it. The strings run in the worklet, which hands over
 * the force on the bridge; what the body makes of that is linear, so its answer to a single tap says it all, and
 * the browser applies that far more cheaply than hundreds of resonances one by one. One answer for each ear: a
 * violin sounds different from every side. A phone that adds the two hears just the middle, `BODY_OF`.
 * Pure TypeScript, no Web Audio, so it can be tested in Node.
 */
import { BODY_OF } from "./bodyModes";
import type { BodyModel } from "./bodyModes";
import { CELLO_WOOD, VIOLIN_WOOD } from "./woodenBody";
import type { InstrumentName } from "../../instrument";

/** The worklet's outputs, one for each instrument: they have different bodies, and one may fade out as the other starts. */
export const OUTPUTS: readonly InstrumentName[] = ["violin", "cello"];

/** For the worklet: no body, only the force on the bridge, turned down so far that the output stage never bends it. */
const TURNED_DOWN = 0.02;
export const STRINGS_ONLY: BodyModel = { modes: [], dry: TURNED_DOWN, gain: 1 };

const WOOD = { violin: VIOLIN_WOOD, cello: CELLO_WOOD };
/** The lowest resonances are over by then (seconds). */
const LASTS_S = 0.35;
const OVER = Math.log(1e5); // -100 dB

/** The body's answer to a tap on the bridge (what STRINGS_ONLY makes of one), for the left ear and the right. */
export function bodyImpulse(instrument: InstrumentName, sampleRate: number): [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] {
  const length = Math.round(LASTS_S * sampleRate);
  const [left, right] = [new Float32Array(length), new Float32Array(length)];
  const { gain } = BODY_OF[instrument];
  for (const [freq, q, mid, side] of WOOD[instrument]) {
    if (freq >= 0.45 * sampleRate) continue; // as in ModalBank: some headsets run at 16 kHz
    // the same resonance as in ModalBank, run on its own until it is over
    const w = (2 * Math.PI * freq) / sampleRate;
    const alpha = Math.sin(w) / (2 * q);
    const b = ((gain / TURNED_DOWN) * alpha) / (1 + alpha);
    const a1 = (-2 * Math.cos(w)) / (1 + alpha);
    const a2 = (1 - alpha) / (1 + alpha);
    // it falls by the square root of a2 with each sample
    const until = Math.min(length, Math.ceil((2 * OVER) / -Math.log(a2)));
    let y1 = 0;
    let y2 = 0;
    for (let i = 0; i < until; i++) {
      const y = (i === 0 ? b : i === 2 ? -b : 0) - a1 * y1 - a2 * y2;
      y2 = y1;
      y1 = y;
      left[i] += y * (mid + side);
      right[i] += y * (mid - side);
    }
  }
  return [left, right];
}
