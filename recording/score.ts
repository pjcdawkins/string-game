/**
 * The performance score: a small text format, one bar per line, that the
 * player reads. `#` starts a comment line. Example:
 *
 *   title: Allemanda
 *   time: 4/4
 *   section A repeat
 *   up | D4/16
 *   1  | D4/8. E4/16 F4/16( G4/16) A4/16t r/16 [A3 E4]/4.
 *
 * A note is pitch/length: scientific pitch (C4 is middle C, with # and b), and
 * a length of 1, 2, 4, 8, 16 or 32, plus "." for dotted or "t" for a note of a
 * triplet. "(" and ")" after a note open and close a slur, [..] is a chord and
 * r a rest. "up" is an upbeat; it belongs to the bar before.
 *
 * Music in several voices adds a line for each further voice below its bar:
 *
 *   4  | D5/16( C5/16) Bb4/8 G4/4 F#4/4tr
 *   +  | Eb4/8 r/8 A3/2
 *
 * "tr" after a length is a trill, and "~" ties a note to the next in its voice.
 * A bar number with an "a", as in 24a, is part of a first ending.
 */

import { midi } from "../src/intonation";
import type { Pitch } from "../src/intonation";

export { midi };
export type { Pitch };

/** Ticks in a whole note: divisible by dotted 32nds and by triplet 32nds. */
export const WHOLE = 192;

export interface Item {
  pitches: Pitch[]; // low to high as written; empty = rest
  length: number; // ticks
  slurStart: boolean;
  slurEnd: boolean;
  tied?: boolean; // sounds on into the next note of its voice
  trill?: boolean;
}
export interface Bar {
  number: number;
  upbeat: boolean;
  firstEnding?: boolean; // only played before going back for the repeat
  items: Item[];
  /** Voices below or inside the first, as long as the bar. */
  voices?: Item[][];
}
export interface Section {
  name: string;
  repeat: boolean;
  bars: Bar[];
}
export interface Score {
  meta: Record<string, string>;
  sections: Section[];
}

export const last = <T>(list: readonly T[]): T | undefined => list[list.length - 1];

/** Every written length, in ticks. */
const LENGTHS = new Map<string, number>();
for (const n of [1, 2, 4, 8, 16, 32]) {
  LENGTHS.set(`${n}`, WHOLE / n);
  LENGTHS.set(`${n}.`, (WHOLE / n) * 1.5);
  LENGTHS.set(`${n}t`, (WHOLE / n) * (2 / 3));
}
const LENGTH_NAMES = new Map([...LENGTHS].map(([name, ticks]) => [ticks, name]));

/** Can this length be written in the format? */
export const isWritable = (ticks: number): boolean => LENGTH_NAMES.has(ticks);

export function parsePitch(s: string): Pitch {
  const m = /^([A-G])(#|b)?(\d)$/.exec(s);
  if (!m) throw new Error(`bad pitch "${s}"`);
  return { letter: m[1], alter: m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0, octave: Number(m[3]) };
}

export function pitchName(p: Pitch): string {
  if (Math.abs(p.alter) > 1) throw new Error("double sharps and flats are not supported");
  return p.letter + (p.alter > 0 ? "#" : p.alter < 0 ? "b" : "") + p.octave;
}

export function parseScore(text: string): Score {
  const score: Score = { meta: {}, sections: [] };
  text.split("\n").forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith("#")) return;
    const fail = (why: string): never => {
      throw new Error(`score line ${i + 1}: ${why}`);
    };
    const sec = /^section (\S+)( repeat)?$/.exec(line);
    if (sec) {
      score.sections.push({ name: sec[1], repeat: !!sec[2], bars: [] });
      return;
    }
    const bar = /^(up|\+|\d+a?)\s*\|\s*(.+)$/.exec(line);
    if (!bar) {
      const meta = /^([\w-]+):\s*(.+)$/.exec(line) ?? fail("expected a bar, a section or key: value");
      score.meta[meta[1]] = meta[2];
      return;
    }
    const section = last(score.sections) ?? fail("bar before any section");
    const before = last(section.bars) ?? last(score.sections[score.sections.length - 2]?.bars ?? []);
    const upbeat = bar[1] === "up";
    const items = [...bar[2].matchAll(/(\[[^\]]*\]|[^\s/]+)\/(\S+)|(\S+)/g)].map((m): Item => {
      if (m[3]) return fail(`cannot read "${m[3]}"`);
      const tail = /^(\d+[.t]?)(tr)?(\()?(\))?(~)?$/.exec(m[2]) ?? fail(`bad length "${m[2]}"`);
      const length = LENGTHS.get(tail[1]) ?? fail(`bad length "${tail[1]}"`);
      const names = m[1] === "r" ? [] : m[1].replace(/[[\]]/g, "").trim().split(/\s+/);
      return {
        pitches: names.map(parsePitch),
        length,
        slurStart: !!tail[3],
        slurEnd: !!tail[4],
        ...(tail[2] && { trill: true }),
        ...(tail[5] && { tied: true }),
      };
    });
    if (bar[1] === "+") {
      const host = last(section.bars) ?? fail("a second voice before any bar");
      (host.voices ??= []).push(items);
      return;
    }
    section.bars.push({
      number: upbeat ? (before?.number ?? 0) : parseInt(bar[1]),
      upbeat,
      ...(bar[1].endsWith("a") && { firstEnding: true }),
      items,
    });
  });
  return score;
}

export function formatScore(score: Score): string {
  const lines = Object.entries(score.meta).map(([k, v]) => `${k}: ${v}`);
  for (const s of score.sections) {
    lines.push("", `section ${s.name}${s.repeat ? " repeat" : ""}`);
    for (const b of s.bars) {
      const line = (label: string, voice: Item[]): void => {
        const items = voice.map((it) => {
          const names = it.pitches.map(pitchName);
          const head = names.length === 0 ? "r" : names.length === 1 ? names[0] : `[${names.join(" ")}]`;
          return `${head}/${LENGTH_NAMES.get(it.length)}${it.trill ? "tr" : ""}${it.slurStart ? "(" : ""}${it.slurEnd ? ")" : ""}${it.tied ? "~" : ""}`;
        });
        lines.push(`${label.padEnd(2)} | ${items.join(" ")}`);
      };
      line(b.upbeat ? "up" : `${b.number}${b.firstEnding ? "a" : ""}`, b.items);
      for (const voice of b.voices ?? []) line("+", voice);
    }
  }
  return lines.join("\n") + "\n";
}

/** Ticks in a full bar, from the score's `time:` line. */
export function barLength(score: Score): number {
  const m = /^(\d+)\/(\d+)$/.exec(score.meta.time ?? "");
  if (!m) throw new Error("the score needs a time: line such as 4/4");
  return (Number(m[1]) * WHOLE) / Number(m[2]);
}

/** Everything structurally wrong with a score, as readable messages. */
export function validateScore(score: Score): string[] {
  const problems: string[] = [];
  const full = barLength(score);
  const length = (items: Item[]): number => items.reduce((sum, it) => sum + it.length, 0);
  const ticks = (b: Bar): number => length(b.items);
  let expected = 1;
  for (const s of score.sections) {
    const upbeat = s.bars[0]?.upbeat ? ticks(s.bars[0]) : 0;
    const bars = s.bars.filter((b) => !b.upbeat);
    let slurred = false;
    let ending = 0; // bars of a first ending share their numbers with what follows
    for (const b of s.bars) {
      if (b.firstEnding ? b.number !== expected + ending++ : !b.upbeat && b.number !== expected++) {
        problems.push(`bar ${b.number} is out of order`);
      }
      // the last bar gives up the time its section's upbeat takes
      const want = b.upbeat ? upbeat : b === last(bars) ? full - upbeat : full;
      if (ticks(b) !== want) problems.push(`bar ${b.number}: ${ticks(b)} ticks, expected ${want}`);
      for (const voice of b.voices ?? []) {
        if (length(voice) !== want) problems.push(`bar ${b.number}: a voice has ${length(voice)} ticks, expected ${want}`);
        for (const it of voice) {
          if (it.slurStart || it.slurEnd) problems.push(`bar ${b.number}: slurs belong in the first voice`);
          if (it.pitches.some((p) => midi(p) < 55)) problems.push(`bar ${b.number}: note below G3`);
        }
      }
      for (const it of b.items) {
        if (it.pitches.some((p) => midi(p) < 55)) problems.push(`bar ${b.number}: note below G3`);
        if (it.slurEnd) {
          if (!slurred) problems.push(`bar ${b.number}: slur ends without starting`);
          slurred = false;
        }
        if (it.slurStart) {
          if (slurred) problems.push(`bar ${b.number}: slur inside a slur`);
          slurred = true;
        }
        if (slurred && !it.pitches.length) problems.push(`bar ${b.number}: rest under a slur`);
      }
    }
    if (slurred) problems.push(`section ${s.name}: a slur never ends`);
  }
  return problems;
}
