/**
 * Intonation: which frequency a written note should have, given the string it
 * is played on and the key. Pure, and depends only on the instrument, so the
 * recording planner uses it now and the app or its player can later.
 *
 * Everything here is a rule for a note on its own. Nothing looks at the notes
 * around it; "Intonation" in MODEL_NOTES.md says what that leaves out.
 *
 * Notes are placed on the chain of fifths, counted from A:
 *
 *   Ab Eb Bb  F  C | G  D  A  E | B  F# C# G# D#
 *   -7 -6 -5 -4 -3 |-2 -1  0  1 | 2  3  4  5  6
 *
 * The middle four are the open strings, which are tuned in pure fifths. If the
 * pure fifths go on in both directions the tuning is Pythagorean; the others
 * are given as cents away from that.
 */
import { STRINGS } from "./instrument";

export interface Pitch {
  letter: string; // A..G
  alter: number; // semitones: -1 flat, +1 sharp
  octave: number; // scientific: C4 is middle C
}

/** Every tuning, in the order to compare them. */
export const TUNINGS = {
  equal: "12 equal semitones from A440",
  pythagorean: "pure fifths from A, like the open strings: high sharps, low flats",
  "string-meantone": "quarter-comma meantone from the open string being played, like the app's guides",
  "key-meantone": "quarter-comma meantone from the tonic",
  "anchored-meantone": "G D A E match the open strings, meantone fifths beyond them",
  "anchored-pure": "G D A E match the open strings, the rest are pure thirds from them",
} as const;
export type Tuning = keyof typeof TUNINGS;
export const isTuning = (name: string): name is Tuning => Object.prototype.hasOwnProperty.call(TUNINGS, name);

export interface NoteContext {
  /** The string it is played on, 0 = G .. 3 = E. string-meantone needs it. */
  string?: number;
  /** The tonic without its octave, such as "D" or "Bb". key-meantone needs it. */
  tonic?: string;
}

const SEMITONES: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const FIFTHS: Record<string, number> = { F: -4, C: -3, G: -2, D: -1, A: 0, E: 1, B: 2 };

export const midi = (p: Pitch): number => 12 * (p.octave + 1) + SEMITONES[p.letter] + p.alter;

const PURE_FIFTH_CENTS = 1200 * Math.log2(3 / 2);
/** Quarter-comma meantone fifth: four of them stack to a pure 5/4 double
 * octave, so one fifth is 5^(1/4), i.e. (1200/4)·log2(5) cents ≈ 696.58. */
export const MEANTONE_FIFTH_CENTS = 300 * Math.log2(5);
/** The syntonic comma, 21.5 cents: how much wider than a pure 5/4 a major third
 * made of four pure fifths is. */
export const COMMA_CENTS = 4 * (PURE_FIFTH_CENTS - MEANTONE_FIFTH_CENTS);

/** Where a note is on the chain of fifths, counted from A. */
const chainOf = (letter: string, alter: number): number => FIFTHS[letter] + 7 * alter;
const OPEN_CHAIN = [-2, -1, 0, 1];

function tonicChain(tonic: string | undefined): number {
  const m = /^([A-G])(#|b)?$/.exec(tonic ?? "");
  if (!m) throw new Error(`key-meantone needs a tonic such as D or Bb, not "${tonic ?? ""}"`);
  return chainOf(m[1], m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0);
}

/**
 * Cents above (+) or below (-) the Pythagorean pitch.
 *
 * The two anchored tunings leave G, D, A and E alone in every octave, so those
 * always agree with the open strings. Sharpwards of E notes come down, and
 * flatwards of G they go up, by the same amounts:
 *
 * - anchored-pure: by a whole comma. B, F#, C# and G# are then pure major thirds
 *   above open G, D, A and E, and Eb, Bb, F and C pure major thirds below G, D,
 *   A and E. Each has exactly one such string, which is the rule for ambiguous
 *   notes: B follows G (and is a pure sixth above D), not its fourth below E.
 *   It never moves by more than one comma, so D# is still a pure 16/15 below E.
 * - anchored-meantone: by a quarter comma per fifth. Near the strings a note
 *   favours the fifth that ties it to them (B is within 5.4 cents of a pure
 *   fourth below E, C of one above G); further out it favours the third (G# is
 *   a pure third above E). F# and C# are in between.
 */
function offset(chain: number, tuning: Exclude<Tuning, "equal">, ctx: NoteContext): number {
  const quarter = COMMA_CENTS / 4;
  switch (tuning) {
    case "pythagorean":
      return 0;
    case "string-meantone": {
      const open = OPEN_CHAIN[ctx.string ?? -1];
      if (open === undefined) throw new Error("string-meantone needs the string the note is played on");
      return -quarter * (chain - open);
    }
    case "key-meantone": {
      // the tonic itself is Pythagorean, so G, D, A or E agree with their open string
      return -quarter * (chain - tonicChain(ctx.tonic));
    }
    case "anchored-meantone":
    case "anchored-pure": {
      const beyond = chain > 1 ? chain - 1 : chain < -2 ? chain + 2 : 0; // fifths past E or G
      return tuning === "anchored-pure" ? -COMMA_CENTS * Math.sign(beyond) : -quarter * beyond;
    }
  }
}

/**
 * The frequency a note is aimed at. This is for a stopped note: an open string
 * sounds as it is tuned, whatever the tuning, which only the caller knows.
 */
export function noteFrequency(p: Pitch, tuning: Tuning, ctx: NoteContext = {}): number {
  if (tuning === "equal") return 440 * 2 ** ((midi(p) - 69) / 12);
  const chain = chainOf(p.letter, p.alter);
  const octaves = Math.round((midi(p) - 69 - 7 * chain) / 12);
  return 440 * 1.5 ** chain * 2 ** octaves * 2 ** (offset(chain, tuning, ctx) / 1200);
}

/** The open strings, G to E. */
export const OPEN_FREQ = STRINGS.map((s) => s.spec.f0);
