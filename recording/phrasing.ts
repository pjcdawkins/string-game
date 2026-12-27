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
const SETTLES = [0, 0.045, 0.09, 0.2];
/**
 * The tempo falls away before that, over this share of the phrase, and picks up again over this share of the
 * next, so that no two closes go alike; within limits (seconds), of which the lower rises with how firm the close is, or it lurches.
 */
const FALLS = { share: 0.4, least: [0, 2.5, 3.5, 5.5], most: 7 };
const RISES = { share: 0.3, least: [0, 2, 3, 4.5], most: 5.5 };
const LATE = 1.5; // it falls later, the higher this is
/** Between closes the player moves on as the music grows tense and eases as it relaxes (see tension.ts):
 * a note comes this much sooner (seconds) for each 1 of tension. So the pulse cannot drift. */
const URGES_S = 0.09;
/** At the end of a section the last note is held so much longer than written, and then the player breathes for
 * so long, any written rest included, before the next starts (beats). */
const HOLDS = 0.9;
const BREATHES = 0.7;
/** From 0 to 1 with no corner at either end: any is heard as a jolt. */
const gently = (x: number): number => (1 - Math.cos(Math.PI * x)) / 2;
/**
 * The pulse is regular on the whole. What a close takes is given back over so long on either side of it, so that the chord it arrives on, a pillar, falls in time and only what is between them bends.
 * The end of a section is not given back: the pulse starts afresh there.
 */
const GIVE_S = 14;
const STEP_S = 0.02;

/** `seconds`, settling at the end of each phrase and easing out of it; `total` is the tick where the music ends. */
export function settlePhrases(seconds: (tick: number) => number, phrases: Phrase[], total: number, phrasing: number, tension: (tick: number) => number = () => 0): (tick: number) => number {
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
    const within = (seconds: number, { share, least, most }: typeof FALLS): number => Math.max(least[close], Math.min(most, share * seconds));
    // the end of a section is felt coming from before its last phrase
    const lead = Math.min(within(arrival - began, FALLS), close === 3 ? arrival - opens : arrival - began);
    const next = phrases[k + 1] ? seconds(phrases[k + 2]?.from ?? total) - end : 0;
    const rise = within(next, RISES);
    let took = 0;
    if (lead > 0) took += add(arrival - lead, arrival, (time) => most * gently(Math.max(0, (time - arrival + lead) / lead) ** LATE));
    took += add(arrival, end, () => most);
    took += add(end, end + rise, (time) => most * gently(1 - (time - end) / rise));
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
    return time + later[i] + (later[i + 1] - later[i]) * (x - i) - phrasing * URGES_S * (tension(tick) - tension(phrases[0].from));
  };
}

/** The last note or chord of a section, and what comes after it. */
export interface Finish {
  from: number; // tick
  until: number; // where it stops sounding...
  next: number; // ...and where the next section starts: the same tick at the end of the piece
}

/** `seconds`, with each section's last note held and a breath after it. The pulse starts afresh there, so nothing is given back. */
export function finishSections(seconds: (tick: number) => number, finishes: Finish[], beat: number, tempo: (tick: number) => number, phrasing: number): (tick: number) => number {
  const stretches = finishes.flatMap(({ from, until, next }) => {
    const second = phrasing * (tempo(from) - tempo(from - beat)); // a beat, as written
    const hold = { from, to: until, more: HOLDS * second };
    return next > until ? [hold, { from: until, to: next, more: Math.max(0, BREATHES * second - (seconds(next) - seconds(until))) }] : [hold];
  });
  return (tick) => stretches.reduce((time, { from, to, more }) => time + more * Math.max(0, Math.min(1, (tick - from) / (to - from))), seconds(tick));
}
