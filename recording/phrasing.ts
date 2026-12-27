/**
 * How the player shapes a phrase in time: broad as it starts, flowing on through the middle, and settling
 * at its end. What is borrowed is paid back, so that each phrase is as long as in strict time and the pulse returns.
 * It is interpretation: where phrases start comes from the score's commas, and nothing here knows of the body.
 *
 * That arch is for a song. Baroque music in long lines goes differently (`settlePhrases`): in time, until it settles
 * onto the note that closes the phrase, the more so the firmer the close.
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

export interface Phrase {
  from: number; // tick
  arrives: number; // the last beat in it that a note starts on
  close: 0 | 1 | 2 | 3; // not at all, as in an excerpt; a comma; a full close; the end of a section
}

/** How much slower than written a phrase arrives, by how firmly it closes. */
const SETTLES = [0, 0.07, 0.15, 0.3];
/** The tempo falls away over so long before that (seconds), hardly at first... */
const LEAD_S = 2.5;
const LATE = 2; // ...later, the higher this is
/** ...and picks up again over so long, once the next phrase starts: longer after a firmer close, or it lurches. */
const RECOVER_S = [0, 1.6, 2, 3];
/** From 0 to 1 with no corner at either end: any is heard as a jolt. */
const gently = (x: number): number => (1 - Math.cos(Math.PI * x)) / 2;
/**
 * The pulse is regular on the whole. What a close takes is given back over so long on either side of it, so that the chord it arrives on, a pillar, falls in time and only what is between them bends.
 * The end of a section is not given back: the pulse starts afresh there.
 */
const GIVE_S = 12;
const STEP_S = 0.02;

/** `seconds`, settling at the end of each phrase and easing out of it; `total` is the tick where the music ends. */
export function settlePhrases(seconds: (tick: number) => number, phrases: Phrase[], total: number, phrasing: number): (tick: number) => number {
  const start = seconds(phrases[0].from);
  const count = Math.ceil((seconds(total) - start) / STEP_S) + 1;
  const slower = new Float64Array(count); // than written, in each step
  /** Adds `much` between two times, and returns how long that takes. */
  const add = (from: number, to: number, much: (time: number) => number, into = slower): number => {
    let sum = 0;
    for (let i = Math.max(0, Math.floor((from - start) / STEP_S)); i < count; i++) {
      const time = start + (i + 0.5) * STEP_S;
      if (time > to) break;
      if (time < from) continue;
      into[i] += much(time);
      sum += much(time) * STEP_S;
    }
    return sum;
  };
  let opens = start; // the section
  phrases.forEach(({ from, arrives, close }, k) => {
    if (!close) return;
    const most = phrasing * SETTLES[close];
    const [began, arrival, end] = [from, arrives, phrases[k + 1]?.from ?? total].map(seconds);
    const lead = Math.min(LEAD_S, ((arrival - began) * 2) / 3); // a short phrase settles later
    let took = 0;
    if (lead > 0) took += add(arrival - lead, arrival, (time) => most * gently(((time - arrival + lead) / lead) ** LATE));
    took += add(arrival, end, () => most);
    took += add(end, end + RECOVER_S[close], (time) => most * gently(1 - (time - end) / RECOVER_S[close]));
    if (close === 3) opens = end;
    if (close === 3 || !took) return;
    const closing = phrases.slice(k).find((p) => p.close === 3);
    const until = Math.min(arrival + GIVE_S, closing ? seconds(closing.arrives) : seconds(total));
    const since = Math.max(arrival - GIVE_S, opens);
    const hump = (time: number): number => gently(1 - Math.abs(time - arrival) / GIVE_S);
    const area = add(since, until, hump, new Float64Array(count));
    add(since, until, (time) => (-hump(time) * took) / area);
  });
  const later = new Float64Array(count + 1);
  for (let i = 0; i < count; i++) later[i + 1] = later[i] + slower[i] * STEP_S;
  return (tick) => {
    const time = seconds(tick);
    const x = Math.max(0, Math.min(count, (time - start) / STEP_S));
    const i = Math.min(count - 1, Math.floor(x));
    return time + later[i] + (later[i + 1] - later[i]) * (x - i);
  };
}
