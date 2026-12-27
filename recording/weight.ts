/**
 * Which notes carry the music and which adorn it, and how loud each is for that. In the user's words, "the big
 * chord changes are pillars and many of the notes between are ornamentation".
 *
 * It is interpretation, and knows nothing of the violin. Several sources each have a say, and any of them may be silent:
 * - the harmony, where the score writes it out ("=" lines, see score.ts): a new chord is a pillar, the more so the longer
 *   it holds, and a note that is not in the chord adorns it;
 * - where it does not, as in music without a key, the line alone: a deep note on the beat after a leap down is
 *   a lesser pillar, and a note between beats that comes and goes by step adorns.
 */
import { midi } from "../src/intonation";
import type { Item } from "./score";

/** dB, for a chord that holds for HOLDS beats or more, and for one that lasts only one. */
const PILLAR = { long: 2, short: 1 };
const HOLDS = 2;
/** dB, for a note between the beats that is no part of the harmony. */
const ORNAMENT = -1.5;
/** Without harmony the reading is less sure, so it says less. */
const UNSURE = 0.6;
/** Semitones: what comes and goes by step, and what is a leap down to a bass note. */
const STEP = 2;
const LEAP = 5;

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

interface Weighed {
  tick: number;
  beat: number;
  beatTicks: number;
  item: Item;
}

/** How much louder (dB) each of these notes is, the first voice in order. */
export function weigh(events: Weighed[], chords: Chord[]): number[] {
  const notes = events.filter((e) => e.item.pitches.length);
  const low = (e?: Weighed): number | undefined => e && Math.min(...e.item.pitches.map(midi));
  const db = new Map<Weighed, number>();
  let c = -1;
  notes.forEach((e, i) => {
    while (chords[c + 1]?.tick <= e.tick) c++;
    const chord = chords[c] && e.tick < chords[c].tick + chords[c].ticks ? chords[c] : undefined;
    const onBeat = Number.isInteger(e.beat);
    const passing = !onBeat && e.item.length < e.beatTicks;
    if (chord) {
      if (e.tick === chord.tick) db.set(e, chord.ticks >= HOLDS * e.beatTicks ? PILLAR.long : PILLAR.short);
      else if (passing && !e.item.pitches.some((p) => chordTones(chord.name).has(midi(p) % 12))) db.set(e, ORNAMENT);
      return;
    }
    const [here, from, to] = [low(e)!, low(notes[i - 1]), low(notes[i + 1])];
    if (onBeat && from !== undefined && from - here >= LEAP) db.set(e, UNSURE * PILLAR.long);
    else if (passing && from !== undefined && to !== undefined && Math.abs(here - from) <= STEP && Math.abs(to - here) <= STEP) db.set(e, UNSURE * ORNAMENT);
  });
  return events.map((e) => db.get(e) ?? 0);
}
