/**
 * What is line and what is background. One bow can play two voices by going to and fro: a note that keeps coming back, a pedal,
 * and others that move against it. The ear follows what moves, and a player brings that out and only touches the rest.
 * It is interpretation, read from the notes alone.
 */

import { during } from "./during";

/** How much louder the line is for it, and how much softer what it moves against (dB). By ear. */
const BROUGHT_OUT = { line: 5, background: -2 };
/** A pedal comes back every other note, this often at least, no longer than `within` seconds apart, while the others are of `moves` pitches or more: two notes that only rock to and fro are one figure. */
const PEDAL = { times: 5, within: 1.2, moves: 3 };
/** A note next to the pedal (semitones) that comes round every other time, as the E in F E F, is its ornament and not the line. */
const ORNAMENT = { near: 2, times: 3 };

/** A silence longer than this (seconds) ends what goes to and fro. */
const REST_S = 0.01;

interface Heard {
  /** Seconds. */
  time: number;
  /** When it ends (seconds), if that is known. */
  until?: number;
  /** Semitones. */
  pitch: number;
}

/** Is a higher note held over this one from before it until after? Then the score has said what the line is, and this one accompanies it, as a tremolo does under a song. */
const isUnder = (note: Heard, others: Heard[]): boolean =>
  note.until !== undefined && others.some((o) => o.until !== undefined && o.pitch > note.pitch && o.time < note.time + 1e-6 && o.until > note.until! - 1e-6 && o.until - o.time > 1.5 * (note.until! - note.time));

/** How much louder each of these is to be (dB, and 0 for most), in the order they are played. */
export function bringOut(all: Heard[]): number[] {
  const roles = new Map(all.map((n) => [n, 0]));
  const held = during(all.flatMap((n) => (n.until === undefined ? [] : [{ start: n.time, end: n.until, note: n }])));
  const notes = all.filter((n) => !isUnder(n, held(n.time).map((h) => h.note)));
  const more = alternating(notes);
  notes.forEach((n, i) => roles.set(n, more[i]));
  return [...roles.values()];
}

function alternating(notes: Heard[]): number[] {
  const out = notes.map(() => 0);
  const joined = (k: number): boolean => (notes[k].until ?? Infinity) > notes[k + 1].time - REST_S;
  for (let from = 0; from < notes.length; ) {
    const { pitch } = notes[from];
    let to = from;
    while (notes[to + 2]?.pitch === pitch && notes[to + 2].time - notes[to].time < PEDAL.within && joined(to) && joined(to + 1)) to += 2;
    const between = notes.slice(from, to).filter((_, k) => k % 2);
    if ((to - from) / 2 + 1 < PEDAL.times || new Set(between.map((n) => n.pitch)).size < PEDAL.moves) {
      from++;
      continue;
    }
    for (let k = from && joined(from - 1) ? from - 1 : from; k <= (to + 1 < notes.length && joined(to) ? to + 1 : to); k++) out[k] = (k - from) % 2 ? BROUGHT_OUT.line : BROUGHT_OUT.background;
    between.forEach((n, k) => {
      if (n.pitch === pitch || Math.abs(n.pitch - pitch) > ORNAMENT.near) return;
      let [first, end] = [k, k];
      while (between[first - 2]?.pitch === n.pitch) first -= 2;
      while (between[end + 2]?.pitch === n.pitch) end += 2;
      if ((end - first) / 2 + 1 >= ORNAMENT.times) out[from + 1 + 2 * k] = BROUGHT_OUT.background;
    });
    from = to;
  }
  return out;
}
