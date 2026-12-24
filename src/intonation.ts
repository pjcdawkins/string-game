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
 * The middle four are the violin's open strings (a cello has C for E), which are tuned in pure fifths. If the
 * pure fifths go on in both directions the tuning is Pythagorean; the others
 * are given as cents away from that.
 */
import { STRINGS } from "./instrument";
import type { InstrumentName } from "./instrument";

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
  "anchored-key": "G D A E match the open strings (but for A and E in C major), the rest lean by key: pure major thirds, tighter minor ones",
} as const;
export type Tuning = keyof typeof TUNINGS;
export const isTuning = (name: string): name is Tuning => Object.prototype.hasOwnProperty.call(TUNINGS, name);

export interface NoteContext {
  /** The string it is played on, 0 = G .. 3 = E. string-meantone needs it. */
  string?: number;
  /** Whose open strings the anchored tunings leave alone; a violin's by default. */
  instrument?: InstrumentName;
  /** The tonic without its octave, such as "D" or "Bb". key-meantone and
   * anchored-key need it. */
  tonic?: string;
  /** anchored-key needs it. */
  mode?: "major" | "minor";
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
/** The open strings there. */
const OPEN_CHAINS: Record<InstrumentName, number[]> = { violin: [-2, -1, 0, 1], cello: [-3, -2, -1, 0] };
const OPEN_CHAIN = OPEN_CHAINS.violin;

function tonicChain(tonic: string | undefined): number {
  const m = /^([A-G])(#|b)?$/.exec(tonic ?? "");
  if (!m) throw new Error(`this tuning needs a tonic such as D or Bb, not "${tonic ?? ""}"`);
  return chainOf(m[1], m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0);
}

/** One place a note can go so that it is pure with open strings. */
export interface Candidate {
  cents: number; // from the Pythagorean pitch
  strings: number[]; // the open strings it is then pure with, 0 = G .. 3 = E
}

/** The pure intervals from an open string, by steps along the chain of fifths:
 * how far they are from Pythagorean, and which to prefer. Octaves, then thirds and
 * sixths, then fifths and fourths. */
const PURE: Record<number, { cents: number; rank: number }> = {
  0: { cents: 0, rank: 0 },
  4: { cents: -COMMA_CENTS, rank: 1 }, // major third
  [-4]: { cents: COMMA_CENTS, rank: 1 }, // minor sixth
  3: { cents: -COMMA_CENTS, rank: 2 }, // major sixth
  [-3]: { cents: COMMA_CENTS, rank: 2 }, // minor third
  1: { cents: 0, rank: 3 }, // fifth
  [-1]: { cents: 0, rank: 3 }, // fourth
};

/**
 * Every place a note can go to be pure with an open string, preferred first. On
 * its own the first is the choice, and that is anchored-pure. A step that knows
 * the notes around it can pick another (see MODEL_NOTES.md). B and C have two, a
 * comma apart: B is pure with G and D or with E, C with E and A or with G. So have E
 * and G, but there the first is the open string's own octave.
 */
export function candidates(p: Pick<Pitch, "letter" | "alter">): Candidate[] {
  const chain = chainOf(p.letter, p.alter);
  const found = new Map<number, { strings: number[]; rank: number }>();
  OPEN_CHAIN.forEach((open, string) => {
    const pure = PURE[chain - open];
    if (!pure) return;
    const c = found.get(pure.cents) ?? { strings: [], rank: Infinity };
    found.set(pure.cents, { strings: [...c.strings, string], rank: Math.min(c.rank, pure.rank) });
  });
  // D# or Ab and beyond: no open string is a pure third or fifth away
  if (!found.size) return [{ cents: -COMMA_CENTS * Math.sign(chain), strings: [] }];
  return [...found].sort((a, b) => a[1].rank - b[1].rank).map(([cents, { strings }]) => ({ cents, strings }));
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
 *
 * anchored-key does the same by key; see keyOffset.
 */
/**
 * anchored-key. The open strings stay put, and the notes beyond them move as two
 * groups, flats up and sharps down, each in pure fifths within itself: every F is in
 * tune with every C. How far depends on the thirds the key makes with the strings:
 *
 * - major: a comma, so major thirds are pure (F# and C# in D major; F and Bb, under
 *   the open A and D, in F major).
 * - minor: half a comma, so minor thirds are 305 cents, tighter than a pure 316 and
 *   wider than a Pythagorean 294 (F, C and Bb in D minor; B and F# in B minor). The
 *   raised notes of a minor key, its leading note above all, are pure major thirds
 *   above their own root instead (C# over A in D minor), so they are low.
 * - G major: C is the fourth degree, so it stays a pure fourth above G, and F with it.
 * - C major is the odd one out, as no C suits both open G and open E. C goes with G,
 *   and F with C. Then A and E have to come down a comma to be pure thirds above F
 *   and C, which means stopping them: the player avoids those two open strings.
 *
 * On a cello C is an open string and E is not, so E goes down with the sharps: in G major it is a
 * pure sixth above G and third above C. In C major too, C stays, and so does the open A.
 */
function keyOffset(chain: number, tonic: number, mode: "major" | "minor", instrument: InstrumentName): number {
  const [C, G] = [FIFTHS.C, FIFTHS.G];
  const violin = instrument === "violin";
  if (violin && mode === "major" && tonic === C) return chain >= FIFTHS.A ? -COMMA_CENTS : 0;
  if (OPEN_CHAINS[instrument].includes(chain)) return 0;
  if (mode === "minor" && chain - tonic >= 3) return keyOffset(chain - 4, tonic, mode, instrument) - COMMA_CENTS;
  if (mode === "major" && (tonic === G || tonic === C) && chain < 0) return 0;
  return (mode === "major" ? -COMMA_CENTS : -COMMA_CENTS / 2) * Math.sign(chain);
}

function offset(p: Pitch, tuning: Exclude<Tuning, "equal">, ctx: NoteContext): number {
  const instrument = ctx.instrument ?? "violin";
  const strings = OPEN_CHAINS[instrument];
  const chain = chainOf(p.letter, p.alter);
  const quarter = COMMA_CENTS / 4;
  switch (tuning) {
    case "pythagorean":
      return 0;
    case "string-meantone": {
      const open = strings[ctx.string ?? -1];
      if (open === undefined) throw new Error("string-meantone needs the string the note is played on");
      return -quarter * (chain - open);
    }
    case "key-meantone": {
      // the tonic itself is Pythagorean, so G, D, A or E agree with their open string
      return -quarter * (chain - tonicChain(ctx.tonic));
    }
    case "anchored-meantone":
      return -quarter * (chain > strings[3] ? chain - strings[3] : chain < strings[0] ? chain - strings[0] : 0); // fifths past E or G
    case "anchored-pure":
      if (instrument !== "violin") throw new Error("anchored-pure is only worked out for a violin");
      return candidates(p)[0].cents;
    case "anchored-key":
      if (!ctx.mode) throw new Error("anchored-key needs to know whether the key is major or minor");
      return keyOffset(chain, tonicChain(ctx.tonic), ctx.mode, instrument);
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
  return 440 * 1.5 ** chain * 2 ** octaves * 2 ** (offset(p, tuning, ctx) / 1200);
}

/** The intervals that beat when they are not pure, as ratios within an octave. */
const CONSONANCES = [[1, 1], [6, 5], [5, 4], [4, 3], [3, 2], [8, 5], [5, 3], [2, 1]];

/** How two notes sounding together agree. */
export interface Agreement {
  /** How much wider (+) than the nearest pure interval they are, in cents. */
  cents: number;
  /** How fast the lowest partials they share beat, per second. */
  beats: number;
}

/** null if they are not meant to agree: seconds, sevenths and tritones. */
export function agreement(low: number, high: number): Agreement | null {
  const octaves = Math.max(0, Math.floor(Math.log2(high / low) + 0.02));
  for (const [n, d] of CONSONANCES) {
    const [up, down] = d % 2 ** octaves === 0 ? [n, d / 2 ** octaves] : [n * 2 ** octaves, d];
    const cents = 1200 * Math.log2((high * down) / (low * up));
    if (Math.abs(cents) < 30) return { cents, beats: Math.abs(high * down - low * up) };
  }
  return null;
}

/** The violin's open strings, G to E. */
export const OPEN_FREQ = STRINGS.map((s) => s.spec.f0);
