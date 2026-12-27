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
const SETTLES = [0, 0.14, 0.25, 0.45];
/** The tempo falls away over so long before that (seconds), hardly at first... */
const LEAD_S = 2.5;
const LATE = 2; // ...later, the higher this is
/** ...and picks up again over so long, once the next phrase starts: longer after a firmer close, or it lurches. */
const RECOVER_S = [0, 1.6, 2.4, 3.4];
/** From 0 to 1 with no corner at either end: any is heard as a jolt. */
const gently = (x: number): number => (1 - Math.cos(Math.PI * x)) / 2;
/** What that takes is given back in the middle of the phrase, but the line never hurries by more than this. */
const HURRY = 0.06;
const STEP_S = 0.02;

/** `seconds`, settling at the end of each phrase and easing out of it; `total` is the tick where the music ends. */
export function settlePhrases(seconds: (tick: number) => number, phrases: Phrase[], total: number, phrasing: number): (tick: number) => number {
  const start = seconds(phrases[0].from);
  const count = Math.ceil((seconds(total) - start) / STEP_S) + 1;
  const slower = new Float64Array(count); // than written, in each step
  const add = (from: number, to: number, much: (time: number) => number): void => {
    for (let i = Math.max(0, Math.floor((from - start) / STEP_S)); i < count; i++) {
      const time = start + (i + 0.5) * STEP_S;
      if (time > to) break;
      if (time >= from) slower[i] += much(time);
    }
  };
  phrases.forEach(({ from, arrives, close }, k) => {
    const most = phrasing * SETTLES[close];
    const [began, arrival, end] = [from, arrives, phrases[k + 1]?.from ?? total].map(seconds);
    const lead = Math.min(LEAD_S, ((arrival - began) * 2) / 3); // a short phrase settles later
    if (lead > 0) add(arrival - lead, arrival, (time) => most * gently(((time - arrival + lead) / lead) ** LATE));
    add(arrival, end, () => most);
    add(end, end + RECOVER_S[close], (time) => most * gently(1 - (time - end) / RECOVER_S[close]));
  });
  phrases.forEach(({ from }, k) => {
    const [began, end] = [from, phrases[k + 1]?.from ?? total].map(seconds);
    let owed = 0;
    for (let i = 0; i < count; i++) {
      const time = start + (i + 0.5) * STEP_S;
      if (time >= began && time <= end) owed += slower[i] * STEP_S;
    }
    // a hump over the phrase, half as high on average as at its top
    const hurry = Math.min(HURRY * phrasing, (2 * owed) / (end - began));
    add(began, end, (time) => -hurry * Math.sin((Math.PI * (time - began)) / (end - began)) ** 2);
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
