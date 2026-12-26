/**
 * How the player shapes a phrase. It is interpretation: where phrases start, and where each is at its
 * highest, comes from the marks in the score, and nothing here knows of the body.
 *
 * - In time (shapePhrases): broad as it starts, flowing on through the middle, and settling at its end. What is
 *   borrowed is paid back, so that each phrase is as long as in strict time and the pulse returns.
 * - With the bow (arcOf): growing to its high point, and easing off to its end. The two are separate options.
 */

/** How much slower than written a phrase starts and ends; the middle is faster to make up for it. */
const START = 0.09;
const END = 0.15;

/** `seconds`, shaped between each two of `starts` (ticks, in order; the last is where the music ends). */
export function shapePhrases(seconds: (tick: number) => number, starts: number[], phrasing: number): (tick: number) => number {
  const [a, b] = [phrasing * START, phrasing * END];
  return (tick) => {
    const time = seconds(tick);
    const next = starts.findIndex((s) => s > tick);
    if (next < 1) return time;
    const from = seconds(starts[next - 1]);
    const lasts = seconds(starts[next]) - from;
    const x = (time - from) / lasts;
    // the cubic that is 0 at both ends, and rises there by a and b
    return time + lasts * x * (1 - x) * (a - (a + b) * x);
  };
}

/** A phrase, in seconds. */
export interface Phrase {
  from: number;
  high: number;
  to: number;
}

/** How far a phrase is from its softest to its loudest, in doublings of the loudness: p is one below the usual. */
const RANGE = 0.3;
/** It starts this far up that range, and ends at the bottom: the next one starts afresh. */
const OPENS = 0.35;
/** The usual loudness is this far up, about the mean over a phrase, so that the piece is as loud as without. */
const USUAL = 0.6;
/** Where a phrase is at its highest if the score does not say, as a share of its length. */
export const HIGH = 0.65;

/** How loud the player is at `time`, as a share of what is written, for an arc of this strength (1 is RANGE). */
export function arcOf({ from, high, to }: Phrase, time: number, arc: number): number {
  const rising = time < high;
  const [foot, span] = rising ? [from, high - from] : [to, to - high];
  const away = span > 0 ? Math.min(1, Math.abs(time - foot) / span) : 1; // 0 at the start or the end, 1 at the high point
  const least = rising ? OPENS : 0;
  const up = least + ((1 - least) * (1 - Math.cos(Math.PI * away))) / 2;
  return 2 ** (arc * RANGE * (up - USUAL));
}
