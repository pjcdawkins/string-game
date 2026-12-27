/**
 * How tense the music is from moment to moment: one slow curve, which the player follows both in time, moving on
 * as it builds and easing as it falls, and in loudness, swelling and fading. That it is one keeps the two together.
 *
 * It is interpretation, and knows nothing of the violin. Several sources each have a say, and any may be silent:
 * - the phrase builds up and relaxes again, the more so the longer it is;
 * - the line: higher than it has been of late is more tense, whatever the key, or without any;
 * - the harmony, where the score writes it out ("=" lines): a seventh wants to go on, a diminished chord more so.
 */
import { midi } from "../src/intonation";
import type { Phrase } from "./phrasing";
import type { Item } from "./score";
import type { Chord } from "./weight";

/** How much each source says. */
const SAYS = { phrase: 0.6, line: 0.4, harmony: 0.25 };
/** A phrase is at its most tense this far through, and one of so many beats builds up in full. */
const SUMMIT = 0.62;
const LONG = 14;
/** Beats: how widely the line is heard as one height, and what that is compared with. Semitones: how far above that is high. */
const NEAR = 1.5;
const FAR = 7;
const HIGH = 6;
/** Beats: a harmony is not felt all at once. */
const FELT = 1.2;
/** Points a beat, between which it is a straight line: the notes are no quicker than a tempo can be felt to change. */
const FINE = 4;

const smooth = (x: number): number => (1 - Math.cos(Math.PI * Math.max(0, Math.min(1, x)))) / 2;
const tenseness = (name: string): number => (/o|b5/.test(name) ? 1 : /7/.test(name) ? 0.5 : 0);

interface Placed {
  tick: number;
  item: Item;
}

/** Tension at each tick, 0 on average and within about 1 of that. `phrases` in order, `total` where the music ends. */
export function tensionOf(events: Placed[], chords: Chord[], phrases: Pick<Phrase, "from">[], total: number, beat: number): (tick: number) => number {
  const count = Math.ceil((total / beat) * FINE) + 1;
  const curve = new Float64Array(count);
  /** The mean of what is given (from where, how long, and what), near each point. */
  const near = (spans: { at: number; lasts: number; value: number }[], wide: number): Float64Array => {
    const [sum, weight] = [new Float64Array(count), new Float64Array(count)];
    for (const { at, lasts, value } of spans) {
      const middle = (at + lasts / 2) / beat;
      for (let i = Math.max(0, Math.ceil((middle - 3 * wide) * FINE)); i < count && i / FINE <= middle + 3 * wide; i++) {
        const w = (lasts / beat) * Math.exp(-0.5 * ((i / FINE - middle) / wide) ** 2);
        sum[i] += w * value;
        weight[i] += w;
      }
    }
    return sum.map((s, i) => (weight[i] > 1e-6 ? s / weight[i] : 0));
  };

  const line = events.flatMap(({ tick, item: { pitches, length } }) => (pitches.length ? [{ at: tick, lasts: length, value: pitches.reduce((sum, p) => sum + midi(p), 0) / pitches.length }] : []));
  const [here, late] = [near(line, NEAR), near(line, FAR)];
  const harmony = near(chords.map(({ tick, ticks, name }) => ({ at: tick, lasts: ticks, value: tenseness(name) })), FELT);
  let k = 0;
  for (let i = 0; i < count; i++) {
    const tick = (i / FINE) * beat;
    while (phrases[k + 1]?.from <= tick) k++;
    const [from, to] = [phrases[k]?.from ?? 0, phrases[k + 1]?.from ?? total];
    const x = to > from ? (tick - from) / (to - from) : 0;
    const arc = smooth(x < SUMMIT ? x / SUMMIT : (1 - x) / (1 - SUMMIT)) * Math.min(1, (to - from) / beat / LONG);
    curve[i] = SAYS.phrase * arc + SAYS.line * Math.tanh((here[i] - late[i]) / HIGH) + SAYS.harmony * harmony[i];
  }
  const mean = curve.reduce((a, b) => a + b, 0) / count;
  return (tick) => {
    const x = Math.max(0, Math.min(count - 1, (tick / beat) * FINE));
    const i = Math.min(count - 2, Math.floor(x));
    return count < 2 ? 0 : curve[i] + (curve[i + 1] - curve[i]) * (x - i) - mean;
  };
}
