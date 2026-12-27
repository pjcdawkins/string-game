/**
 * How tense the music is from moment to moment: one slow curve, which the player follows both in time, moving on
 * as it builds and easing as it falls, and in loudness, swelling and fading. That it is one keeps the two together.
 *
 * It is interpretation, and knows nothing of the violin. Several sources each have a say, and any may be silent:
 * - the phrase builds up and relaxes again, the more so the longer it is;
 * - the line: higher than it has been of late is more tense, whatever the key, or without any;
 * - the harmony, where the score writes it out ("=" lines) and asks for it (`harmony:`): a seventh wants to go on, a diminished chord
 *   more so, and a chord with notes from outside the key is far from home. It relaxes where that resolves.
 */
import { midi } from "../src/intonation";
import type { Phrase } from "./phrasing";
import type { Item } from "./score";
import { chordTones } from "./weight";
import type { Chord } from "./weight";

/** How much each source says. */
const SAYS = { phrase: 0.6, line: 0.4, harmony: 0.6 };
/** A phrase is at its most tense this far through, and one of so many beats builds up in full. */
const SUMMIT = 0.62;
const LONG = 14;
/** Beats: how widely the line is heard as one height, and what that is compared with. Semitones: how far above that is high. */
const NEAR = 1.5;
const FAR = 7;
const HIGH = 6;
/** Beats: a harmony is not felt all at once. */
const FELT = 0.7;
/** How tense a chord is by its kind, and more for each of its notes from outside the key. */
const CHORD = { seventh: 0.35, diminished: 0.7, foreign: 0.3, most: 1.2 };
/** Points a beat, between which it is a straight line: the notes are no quicker than a tempo can be felt to change. */
const FINE = 4;

const smooth = (x: number): number => (1 - Math.cos(Math.PI * Math.max(0, Math.min(1, x)))) / 2;
export function tenseness({ name, home }: Pick<Chord, "name" | "home">): number {
  const foreign = home ? [...chordTones(name)].filter((tone) => !home.has(tone)).length : 0;
  return Math.min(CHORD.most, (/o|b5/.test(name) ? CHORD.diminished : /7/.test(name) ? CHORD.seventh : 0) + CHORD.foreign * foreign);
}

interface Placed {
  tick: number;
  item: Item;
}

/** Spread, as a share of a wave's length, that leaves a quarter of the wave. Anything shorter than half of that goes altogether. */
const HUSHES = 0.25;

/** Tension at each tick, 0 on average and within about 1 of that. `phrases` in order, `total` where the music ends, `harmonic` scales what the harmony says.
 * The line and the harmony make no wave shorter than about `span` beats: in a quick dance, where beats go by fast, they would have the music come and go every few notes. */
export function tensionOf(events: Placed[], chords: Chord[], phrases: Pick<Phrase, "from">[], total: number, beat: number, harmonic = 0, span = 0): (tick: number) => number {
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
  const least = HUSHES * span;
  const [here, late] = [near(line, Math.max(NEAR, least)), near(line, Math.max(FAR, 3 * least))];
  // beat by beat, so that a chord that is held is not only felt at its middle
  const harmony = near(chords.flatMap((c) => Array.from({ length: Math.round(c.ticks / beat) }, (_, i) => ({ at: c.tick + i * beat, lasts: beat, value: tenseness(c) }))), Math.max(FELT, least));
  let k = 0;
  for (let i = 0; i < count; i++) {
    const tick = (i / FINE) * beat;
    while (phrases[k + 1]?.from <= tick) k++;
    const [from, to] = [phrases[k]?.from ?? 0, phrases[k + 1]?.from ?? total];
    const x = to > from ? (tick - from) / (to - from) : 0;
    const arc = smooth(x < SUMMIT ? x / SUMMIT : (1 - x) / (1 - SUMMIT)) * Math.min(1, (to - from) / beat / LONG);
    curve[i] = SAYS.phrase * arc + SAYS.line * Math.tanh((here[i] - late[i]) / HIGH) + harmonic * SAYS.harmony * harmony[i];
  }
  const mean = curve.reduce((a, b) => a + b, 0) / count;
  return (tick) => {
    const x = Math.max(0, Math.min(count - 1, (tick / beat) * FINE));
    const i = Math.min(count - 2, Math.floor(x));
    return count < 2 ? 0 : curve[i] + (curve[i + 1] - curve[i]) * (x - i) - mean;
  };
}
