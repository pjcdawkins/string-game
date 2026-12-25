/**
 * How the player shapes a phrase in time: broad as it starts, flowing on through the middle, and settling
 * at its end. What is borrowed is paid back, so that each phrase is as long as in strict time and the pulse returns.
 * It is interpretation: where phrases start comes from the score's commas, and nothing here knows of the body.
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
