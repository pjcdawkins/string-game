/**
 * How tense the music is from moment to moment: one slow curve, which the player follows both in time, moving on
 * as it builds and easing as it falls, and in loudness, swelling and fading. That it is one keeps the two together.
 *
 * It is interpretation, and knows nothing of the violin. Several sources each have a say, and any may be silent:
 * - the phrase builds up and relaxes again, the more so the longer it is, and most where the other two do;
 * - the line: higher than it has been of late is more tense, whatever the key, or without any;
 * - the harmony, where the score writes it out ("=" lines) and asks for it (`harmony:`): the more its notes grate on each other,
 *   and the more of them are from outside the key, the more it wants to go on. It relaxes where that resolves.
 *
 * It goes by the clock and not by beats, as a listener does: a quick dance and a slow one swell at the same pace.
 */
import { midi } from "../src/intonation";
import { chordTones } from "./chords";
import type { Chord } from "./chords";
import type { Phrase } from "./phrasing";
import type { Item } from "./score";

/** How much each source says. These, and SWELL_DB in plan.ts, are taste; the rest is how music is heard. */
const SAYS = { phrase: 0.6, line: 0.4, harmony: 0.6 };
/** Without a word from the others a phrase is at its most tense this far through. They may move that, but not beyond `least`
 * and `most`, and the more tense the music has to be there, the further it is (`strays`). */
const SUMMIT = { usual: 0.62, least: 0.3, most: 0.85, strays: 10 };
/** Seconds: a phrase of so long builds up in full. */
const LONG_S = 8;
/** Seconds: how widely the line is heard as one height, and what that is compared with. */
const NEAR_S = 1.5;
const FAR_S = 5;
/** How far above that is high, as a share of how widely the piece itself ranges (a standard deviation). */
const HIGH = 1.2;
/** A line with less range than this, in semitones, stays on one note: what is left is rounding. */
const LEVEL = 1e-6;
/** Seconds: a harmony is not felt all at once. */
const FELT_S = 1;
/** How much two notes of a chord grate, by the semitones between them, or from one to the other's octave... */
const GRATES: Record<number, number> = { 1: 0.25, 2: 0.1, 6: 0.35 };
/** ...and how much each of its notes adds that is from outside the key. */
const FOREIGN = 0.3;
const TENSEST = 1.2;
/** Points a second, between which it is a straight line. */
const FINE = 4;

const smooth = (x: number): number => (1 - Math.cos(Math.PI * Math.max(0, Math.min(1, x)))) / 2;

/** How tense a chord is. It is read from its notes, so any set of them will do. */
export function tenseness(tones: Set<number>, home?: Set<number>): number {
  const list = [...tones];
  const grating = list.flatMap((a, i) => list.slice(i + 1).map((b) => GRATES[Math.min((a - b + 12) % 12, (b - a + 12) % 12)] ?? 0));
  const foreign = home ? list.filter((tone) => !home.has(tone)).length : 0;
  return Math.min(TENSEST, grating.reduce((sum, g) => sum + g, 0) + FOREIGN * foreign);
}

interface Placed {
  tick: number;
  item: Item;
}
/** Something that sounds from `at` on for `lasts` seconds, and what it says. */
interface Said {
  at: number;
  lasts: number;
  value: number;
}

/** Tension at each tick, 0 on average and within about 1 of that. `phrases` in order, `total` where the music ends, `seconds` when each tick
 * comes in strict time. `harmonic` scales what the harmony says. */
export function tensionOf(events: Placed[], chords: Chord[], phrases: Pick<Phrase, "from">[], total: number, seconds: (tick: number) => number, harmonic = 0): (tick: number) => number {
  const at = (tick: number): number => seconds(tick) - seconds(0);
  const count = Math.max(2, Math.ceil(at(total) * FINE) + 1);
  /** The mean of what is said around each point, within some `wide` seconds. */
  const near = (said: Said[], wide: number): number[] => {
    const [sum, weight] = [new Float64Array(count), new Float64Array(count)];
    for (const { at, lasts, value } of said) {
      // what lasts is heard all the while, not only at its middle
      const parts = Math.max(1, Math.ceil(lasts / wide));
      for (let part = 0; part < parts; part++) {
        const middle = at + ((part + 0.5) * lasts) / parts;
        for (let i = Math.max(0, Math.ceil((middle - 3 * wide) * FINE)); i < count && i / FINE <= middle + 3 * wide; i++) {
          const w = (lasts / parts) * Math.exp(-0.5 * ((i / FINE - middle) / wide) ** 2);
          sum[i] += w * value;
          weight[i] += w;
        }
      }
    }
    return Array.from(sum, (s, i) => (weight[i] > 1e-6 ? s / weight[i] : 0));
  };
  const during = (tick: number, ticks: number): { at: number; lasts: number } => ({ at: at(tick), lasts: at(tick + ticks) - at(tick) });

  const line = events.flatMap(({ tick, item: { pitches, length } }) => (pitches.length ? [{ ...during(tick, length), value: pitches.reduce((sum, p) => sum + midi(p), 0) / pitches.length }] : []));
  const mean = (of: (n: Said) => number): number => line.reduce((sum, n) => sum + n.lasts * of(n), 0) / line.reduce((sum, n) => sum + n.lasts, 0);
  const middle = mean((n) => n.value);
  const range = Math.sqrt(mean((n) => (n.value - middle) ** 2));
  const [here, late] = [near(line, NEAR_S), near(line, FAR_S)];
  const harmony = near(chords.map((c) => ({ ...during(c.tick, c.ticks), value: tenseness(chordTones(c.name), c.home) })), FELT_S);
  const curve = here.map((h, i) => SAYS.line * (range > LEVEL ? Math.tanh((h - late[i]) / (HIGH * range)) : 0) + harmonic * SAYS.harmony * harmony[i]);

  phrases.forEach(({ from }, k) => {
    const start = at(from);
    const lasts = at(phrases[k + 1]?.from ?? total) - start;
    const points = curve.flatMap((said, i) => (i / FINE >= start && i / FINE < start + lasts ? [{ i, said, x: (i / FINE - start) / lasts }] : []));
    let [summit, most] = [SUMMIT.usual, -Infinity];
    for (const { said, x } of points) {
      const there = said - SUMMIT.strays * (x - SUMMIT.usual) ** 2;
      if (there > most && x >= SUMMIT.least && x <= SUMMIT.most) [summit, most] = [x, there];
    }
    for (const { i, x } of points) curve[i] += SAYS.phrase * smooth(x < summit ? x / summit : (1 - x) / (1 - summit)) * Math.min(1, lasts / LONG_S);
  });
  const usual = curve.reduce((a, b) => a + b, 0) / count;
  return (tick) => {
    const x = Math.max(0, Math.min(count - 1, at(tick) * FINE));
    const i = Math.min(count - 2, Math.floor(x));
    return curve[i] + (curve[i + 1] - curve[i]) * (x - i) - usual;
  };
}
