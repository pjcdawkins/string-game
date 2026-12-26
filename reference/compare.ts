/**
 * Compares sets of measured notes: recordings with each other, and the model with them.
 *
 * Two good violins differ by many decibels in any one harmonic, so nothing here asks the model
 * to match one recording. How far the real instruments are from each other is the yardstick. The
 * spectrum of a note is also mostly its body's, room's and microphone's, all of which cancel when
 * one instrument's notes are compared with each other: loud with soft (`louder`), or
 * one pitch on two strings (`lowerString`). What is left is the bow's and the string's.
 */
import type { NoteSound } from "./measure";
import { db, undb } from "./measure";
import type { Dynamic } from "./play";

export interface Note extends NoteSound {
  string: number; // 0 the lowest
  semitone: number; // above the open string
  dynamic: Dynamic;
}
export interface Source {
  id: string;
  notes: Note[];
}

/** Third-octave bands, by centre (Hz). */
export const THIRDS = Array.from({ length: 17 }, (_, i) => 200 * 2 ** (i / 3));
/** Wider bands for differences between two notes, by lower edge; the last ends the last band. */
export const OCTAVES = [250, 500, 1000, 2000, 4000, 8000];

const mean = (v: number[]): number => v.reduce((a, b) => a + b, 0) / v.length;
export const keyOf = (n: Pick<Note, "string" | "semitone" | "dynamic">): string => `${n.string} ${n.semitone} ${n.dynamic}`;

/** The notes that every source has, so that averages are over the same ones. */
export function shared(sources: Source[]): Source[] {
  const keys = sources.map((s) => new Set(s.notes.map(keyOf)));
  return sources.map((s) => ({ ...s, notes: s.notes.filter((n) => keys.every((k) => k.has(keyOf(n)))) }));
}

/** Average level per third octave over some notes, in dB about its own mean. Each harmonic counts
 * as the power per octave around it, which does not depend on how many share its band. */
export function profile(notes: Note[]): number[] {
  const bands = THIRDS.map((centre) => {
    const levels = notes.flatMap((n) =>
      n.harmonics.flatMap((h, i) => (Math.abs(Math.log2(((i + 1) * n.f0) / centre)) < 1 / 6 ? [h + db(i + 1)] : [])),
    );
    return levels.length ? mean(levels) : NaN;
  });
  const middle = mean(bands.filter((b) => !Number.isNaN(b)));
  return bands.map((b) => b - middle);
}

/** How far apart two profiles are: RMS over the bands both have, in dB, each about its mean there. */
export function distance(a: number[], b: number[]): number {
  const diff = a.map((v, i) => v - b[i]).filter((d) => !Number.isNaN(d));
  const middle = mean(diff);
  return Math.sqrt(mean(diff.map((d) => (d - middle) ** 2)));
}

/** One note against another of the same pitch: the change of level, and of each octave
 * band's harmonics as shares of the whole, which is brightness whatever the body. */
export interface Change {
  level: number;
  octaves: number[];
}
function change(from: Note, to: Note): Change {
  const n = Math.min(from.harmonics.length, to.harmonics.length);
  const step = Array.from({ length: n }, (_, i) => ({ f: (i + 1) * from.f0, d: to.harmonics[i] - from.harmonics[i] }));
  return {
    level: to.level - from.level,
    octaves: OCTAVES.slice(0, -1).map((lo, i) => {
      const d = step.filter(({ f }) => f >= lo && f < OCTAVES[i + 1]).map(({ d }) => d);
      return d.length ? mean(d) : NaN;
    }),
  };
}
const known = (v: number[]): number[] => v.filter((x) => !Number.isNaN(x));
/** The average of many changes, with each octave relative to 250-1000 Hz. That is taken off each pair
 * of notes before they are averaged: high notes have nothing in the lowest octave, and would
 * otherwise be set against the low notes' there. */
function average(changes: Change[]): Change {
  const relative = changes.map(({ octaves }) => {
    const base = mean(known(octaves.slice(0, 2))); // NaN, and so left out, for a note above both
    return octaves.map((v) => v - base);
  });
  return { level: mean(changes.map((c) => c.level)), octaves: OCTAVES.slice(0, -1).map((_, i) => mean(known(relative.map((o) => o[i])))) };
}

const byKey = (notes: Note[]): Map<string, Note> => new Map(notes.map((n) => [keyOf(n), n]));

/** What playing louder does to a note, on average. */
export function louder(notes: Note[], from: Dynamic, to: Dynamic): Change {
  const at = byKey(notes);
  return average(
    notes.flatMap((n) => {
      const other = n.dynamic === from && at.get(keyOf({ ...n, dynamic: to }));
      return other ? [change(n, other)] : [];
    }),
  );
}

/** What playing a stopped note high on the next lower string does to it, on average. */
export function lowerString(notes: Note[], dynamic: Dynamic): Change {
  const at = byKey(notes);
  return average(
    notes.flatMap((n) => {
      const other = n.dynamic === dynamic && n.semitone > 0 && at.get(keyOf({ ...n, string: n.string - 1, semitone: n.semitone + 7 }));
      return other ? [change(n, other)] : [];
    }),
  );
}

/** Noise between the harmonics, averaged in dB over the notes that have a gap between harmonics in the band. */
export const noise = (notes: Note[]): number[] => notes[0].noise.map((_, i) => mean(notes.flatMap((n) => n.noise[i] ?? [])));

/** The power-weighted mean frequency, a single number for brightness; mostly the body's. */
export function centroid(n: NoteSound): number {
  const p = n.harmonics.map(undb);
  return p.reduce((s, v, i) => s + v * (i + 1) * n.f0, 0) / p.reduce((a, b) => a + b, 0);
}
