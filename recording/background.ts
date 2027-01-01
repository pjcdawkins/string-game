/**
 * What is line and what is background. One bow can play two voices by going to and fro: a note that keeps coming back, a pedal,
 * and others that move against it. The ear follows what moves, and a player brings that out and only touches the rest.
 * It is interpretation, read from the notes alone.
 */

/** How much louder the line is for it, and how much softer what it moves against (dB). By ear. */
const BROUGHT_OUT = { line: 5, background: -2 };
/** A pedal comes back every other note, this often at least, no longer than `within` seconds apart, while the others are of `moves` pitches or more: two notes that only rock to and fro are one figure. */
const PEDAL = { times: 5, within: 1.2, moves: 3 };
/** A note next to the pedal (semitones) that comes round every other time, as the E in F E F, is its ornament and not the line. */
const ORNAMENT = { near: 2, times: 3 };

/** How much louder each of these is to be (dB, and 0 for most), in the order they are played. `time` in seconds, `pitch` in semitones. */
export function bringOut(notes: { time: number; pitch: number }[]): number[] {
  const out = notes.map(() => 0);
  for (let from = 0; from < notes.length; ) {
    const { pitch } = notes[from];
    let to = from;
    while (notes[to + 2]?.pitch === pitch && notes[to + 2].time - notes[to].time < PEDAL.within) to += 2;
    const between = notes.slice(from, to).filter((_, k) => k % 2);
    if ((to - from) / 2 + 1 < PEDAL.times || new Set(between.map((n) => n.pitch)).size < PEDAL.moves) {
      from++;
      continue;
    }
    for (let k = Math.max(0, from - 1); k <= Math.min(notes.length - 1, to + 1); k++) out[k] = (k - from) % 2 ? BROUGHT_OUT.line : BROUGHT_OUT.background;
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
