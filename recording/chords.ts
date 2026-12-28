/** The chords that a score writes out ("=" lines, see score.ts), and the keys they are in. */
export interface Chord {
  tick: number;
  ticks: number; // how long it holds
  name: string;
  home?: Set<number>; // the pitch classes of the key it is in, if that is known (homeOf)
}

const LETTERS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const QUALITIES: Record<string, number[]> = {
  "": [0, 4, 7],
  "7": [0, 4, 7, 10],
  maj7: [0, 4, 7, 11],
  m: [0, 3, 7],
  m7: [0, 3, 7, 10],
  o: [0, 3, 6],
  o7: [0, 3, 6, 9],
  m7b5: [0, 3, 6, 10],
};

/** The pitch classes of a chord such as Bb, F#o7 or Em7b5. */
export function chordTones(name: string): Set<number> {
  const m = /^([A-G])([#b]?)(.*)$/.exec(name);
  const quality = m && Object.prototype.hasOwnProperty.call(QUALITIES, m[3]) ? QUALITIES[m[3]] : undefined;
  if (!m || !quality) throw new Error(`cannot read the chord "${name}"`);
  const root = LETTERS[m[1]] + (m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0);
  return new Set(quality.map((x) => (root + x + 12) % 12));
}

/** The pitch classes at home in a key: its scale, and in minor the raised seventh, which its dominant has. */
export function homeOf(tonic?: string, mode?: "major" | "minor"): Set<number> | undefined {
  if (!tonic || !mode) return undefined;
  const root = LETTERS[tonic[0]] + (tonic[1] === "#" ? 1 : tonic[1] === "b" ? -1 : 0);
  return new Set((mode === "minor" ? [0, 2, 3, 5, 7, 8, 10, 11] : [0, 2, 4, 5, 7, 9, 11]).map((x) => (root + x + 12) % 12));
}
