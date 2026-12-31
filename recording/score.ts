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
 * a length of 1, 2, 4, 8, 16, 32 or a plain 64, plus "." for dotted, ".." for double dotted or "t" for a note of a
 * triplet, or 4:7 and 4:9 for a quarter divided into seven or nine. "(" and ")" after a note open and close a slur, [..] is a chord and
 * r a rest. "up" is an upbeat; it belongs to the bar before. After the length,
 * "tr" is a trill on the (top) note ("tr#", "trb" or "tr=" if the note above is not as in the key), "mo" a mordent, "tu" a turn ("tu#", "tub" or "tu=" if the note below is
 * sharp, flat or natural against the key) and "~" ties it to the next one, so
 * C#5/4tr or E5/8~. A mark between notes, "p", "mp", "mf", "f" or "ff", is how loud it is from there on.
 *
 * Then, in this order: "'" is staccato (under a slur, a new start for each note in the
 * same bow), "-" is tenuto (held until the next, where strokes are lifted), ">" an accent, "+" is plucked by the left hand, "^" is held longer than written,
 * and "n" and "v" ask for a down and an up bow. {A5 C6}E6/8 has two
 * grace notes, slurred to the note and played just before its beat. "rit" between notes slows
 * down from there to the last note of the section. A "," between notes, as a singer's breath mark, is where a new
 * phrase starts, in the first voice (see phrasing.ts), and ",," where one does after a full close; each section starts one too.
 *
 * Music in several voices adds a line for each further voice below its bar:
 *
 *   4  | D5/16( C5/16) Bb4/8 G4/4 F#4/4tr
 *   +  | Eb4/8 r/8 A3/2
 *
 * and one for its harmony, where that is written out, a chord a beat and "." for the same one still (see chords.ts):
 *
 *   =  | Dm . A7 .
 *
 * There a tie holds the whole chord it is on. A bar number with an "a", as in 24a,
 * is part of a first ending.
 *
 * A section's name can be several words. Lines such as `tempo: 100` right after it are
 * for that section only: `tempo`, `time`, `key`, `beats` (see bowing.ts), and `strings: G D` for the
 * only strings to play it on, and `joined: yes` if the music runs on into it, as where only a repeat divides it: no phrase starts or closes there. `season: christmas` at the top puts stars behind the instrument in the app. `instrument: cello` at the top is for a cello, not a violin.
 */

import { midi } from "../src/intonation";
import type { Pitch } from "../src/intonation";
import { strungFor } from "./strings";
import { chordTones } from "./chords";

export { midi };
export type { Pitch };

/** Ticks in a whole note: divisible by dotted 32nds, triplet 32nds, and sevenths and
 * ninths of a quarter. */
export const WHOLE = 4032;

export interface Item {
  pitches: Pitch[]; // low to high as written; empty = rest
  length: number; // ticks
  slurStart: boolean;
  slurEnd: boolean;
  tie?: boolean; // its top note is held into the next item
  trill?: boolean; // on its top note
  trillSign?: Turn; // what is written above it for the note it alternates with
  turn?: Turn; // likewise
  mordent?: boolean; // likewise
  dynamic?: Dynamic; // from this item on
  staccato?: boolean;
  tenuto?: boolean; // the bow is not lifted after it
  accent?: boolean;
  pizz?: boolean; // left-hand pizzicato
  graces?: Pitch[]; // played before it
  fermata?: boolean;
  bow?: 1 | -1; // down or up, as marked
  rit?: boolean; // slower and slower from here to the end of the section
  phrase?: Close; // a phrase starts with it, after such a close
}
/** What the note below a turn is, against the key: as the key has it (""), or altered. */
export type Turn = "" | "#" | "b" | "=";
/** How firmly a phrase closes before the next: 1 is a comma, 2 a full close, within a section. */
export type Close = 1 | 2;
export const DYNAMICS = ["p", "mp", "mf", "f", "ff"] as const;
export type Dynamic = (typeof DYNAMICS)[number];
export interface Bar {
  number: number;
  upbeat: boolean;
  firstEnding?: boolean; // only played before going back for the repeat
  items: Item[];
  /** Voices below or inside the first, as long as the bar. */
  voices?: Item[][];
  /** What the harmony is on each beat; "." for the same as before. */
  chords?: string[];
}
export interface Section {
  name: string;
  repeat: boolean;
  bars: Bar[];
  meta?: Record<string, string>; // for this section only
}
export interface Score {
  meta: Record<string, string>;
  sections: Section[];
}

export const last = <T>(list: readonly T[]): T | undefined => list[list.length - 1];

/** Every written length, in ticks. */
const LENGTHS = new Map<string, number>();
LENGTHS.set("64", WHOLE / 64);
for (const n of [1, 2, 4, 8, 16, 32]) {
  LENGTHS.set(`${n}`, WHOLE / n);
  LENGTHS.set(`${n}.`, (WHOLE / n) * 1.5);
  if (n < 32) LENGTHS.set(`${n}..`, (WHOLE / n) * 1.75);
  LENGTHS.set(`${n}t`, (WHOLE / n / 3) * 2);
}
for (const n of [7, 9]) LENGTHS.set(`4:${n}`, WHOLE / 4 / n);
const LENGTH_NAMES = new Map([...LENGTHS].map(([name, ticks]) => [ticks, name]));

export const SECTION_META = ["tempo", "time", "key", "beats", "strings", "joined"];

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
    const sec = /^section (.+?)( repeat)?$/.exec(line);
    if (sec) {
      score.sections.push({ name: sec[1], repeat: !!sec[2], bars: [] });
      return;
    }
    const bar = /^(up|\+|=|\d+a?)\s*\|\s*(.+)$/.exec(line);
    if (!bar) {
      const meta = /^([\w-]+):\s*(.+)$/.exec(line) ?? fail("expected a bar, a section or key: value");
      const section = last(score.sections);
      if (!section) score.meta[meta[1]] = meta[2];
      else if (section.bars.length || !SECTION_META.includes(meta[1])) fail(`${meta[1]}: does not belong here`);
      else (section.meta ??= {})[meta[1]] = meta[2];
      return;
    }
    const section = last(score.sections) ?? fail("bar before any section");
    const before = last(section.bars) ?? last(score.sections[score.sections.length - 2]?.bars ?? []);
    if (bar[1] === "=") {
      const host = last(section.bars) ?? fail("harmony before any bar");
      host.chords = bar[2].trim().split(/\s+/);
      for (const name of host.chords) if (name !== ".") chordTones(name);
      return;
    }
    const upbeat = bar[1] === "up";
    const items: Item[] = [];
    let dynamic: Dynamic | undefined;
    let rit = false;
    let phrase: Close | undefined;
    for (const m of bar[2].matchAll(/((?:\{[^}]*\})?(?:\[[^\]]*\]|[^\s/]+))\/(\S+)|(\S+)/g)) {
      const mark = DYNAMICS.find((d) => d === m[3]);
      if (mark) {
        dynamic = mark;
        continue;
      }
      if (m[3] === "rit") {
        rit = true;
        continue;
      }
      if (m[3] === "," || m[3] === ",,") {
        phrase = m[3] === "," ? 1 : 2;
        continue;
      }
      if (m[3]) return fail(`cannot read "${m[3]}"`);
      const tail = /^(\d+(?:\.\.?|t|:\d+)?)(tr[#b=]?|mo|tu[#b=]?)?(~)?(')?(-)?(>)?(\+)?(\^)?([nv])?(\()?(\))?$/.exec(m[2]) ?? fail(`bad length "${m[2]}"`);
      const length = LENGTHS.get(tail[1]) ?? fail(`bad length "${tail[1]}"`);
      const [, graces, head] = /^(?:\{(.*)\})?(.*)$/.exec(m[1])!;
      const names = head === "r" ? [] : head.replace(/[[\]]/g, "").trim().split(/\s+/);
      const item: Item = { pitches: names.map(parsePitch), length, slurStart: !!tail[10], slurEnd: !!tail[11] };
      if (graces) item.graces = graces.trim().split(/\s+/).map(parsePitch);
      if (tail[4]) item.staccato = true;
      if (tail[5]) item.tenuto = true;
      if (tail[6]) item.accent = true;
      if (tail[7]) item.pizz = true;
      if (tail[8]) item.fermata = true;
      if (tail[9]) item.bow = tail[9] === "n" ? 1 : -1;
      if (rit) item.rit = true;
      rit = false;
      if (phrase) item.phrase = phrase;
      phrase = undefined;
      if (tail[2]?.startsWith("tr")) {
        item.trill = true;
        if (tail[2][2]) item.trillSign = tail[2][2] as Turn;
      } else if (tail[2] === "mo") item.mordent = true;
      else if (tail[2]) item.turn = tail[2].slice(2) as Turn;
      if (tail[3]) item.tie = true;
      if (dynamic) item.dynamic = dynamic;
      dynamic = undefined;
      items.push(item);
    }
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
    for (const [k, v] of Object.entries(s.meta ?? {})) lines.push(`${k}: ${v}`);
    for (const b of s.bars) {
      const line = (label: string, voice: Item[]): void => {
        const items = voice.map((it) => {
          const names = it.pitches.map(pitchName);
          const head = names.length === 0 ? "r" : names.length === 1 ? names[0] : `[${names.join(" ")}]`;
          const marks = [it.trill && `tr${it.trillSign ?? ""}`, it.mordent && "mo", it.turn !== undefined && `tu${it.turn}`, it.tie && "~", it.staccato && "'", it.tenuto && "-", it.accent && ">", it.pizz && "+", it.fermata && "^", it.bow && (it.bow === 1 ? "n" : "v"), it.slurStart && "(", it.slurEnd && ")"].filter(Boolean).join("");
          const graces = it.graces ? `{${it.graces.map(pitchName).join(" ")}}` : "";
          return `${it.phrase ? `${",".repeat(it.phrase)} ` : ""}${it.rit ? "rit " : ""}${it.dynamic ? `${it.dynamic} ` : ""}${graces}${head}/${LENGTH_NAMES.get(it.length)}${marks}`;
        });
        lines.push(`${label.padEnd(2)} | ${items.join(" ")}`);
      };
      line(b.upbeat ? "up" : `${b.number}${b.firstEnding ? "a" : ""}`, b.items);
      for (const voice of b.voices ?? []) line("+", voice);
      if (b.chords) lines.push(`=  | ${b.chords.join(" ")}`);
    }
  }
  return lines.join("\n") + "\n";
}

/** A bar's length and beats, from the `time:` line of the section, or else the score. In 6/8, 9/8 and
 * 12/8 the beat is three eighths. */
export function metre(score: Score, section?: Section): { bar: number; beat: number; beats: number } {
  const m = /^(\d+)\/(\d+)$/.exec(section?.meta?.time ?? score.meta.time ?? "");
  if (!m) throw new Error("the score needs a time: line such as 4/4");
  const count = Number(m[1]);
  const unit = WHOLE / Number(m[2]);
  const group = count > 3 && count % 3 === 0 ? 3 : 1;
  return { bar: count * unit, beat: group * unit, beats: count / group };
}
/** Everything structurally wrong with a score, as readable messages. */
export function validateScore(score: Score): string[] {
  const problems: string[] = [];
  const { names, midi: open } = strungFor(score);
  const low = `note below ${names[0]}${Math.floor(open[0] / 12) - 1}`;
  const length = (items: Item[]): number => items.reduce((sum, it) => sum + it.length, 0);
  const ticks = (b: Bar): number => length(b.items);
  let expected = 1;
  for (const s of score.sections) {
    const full = metre(score, s).bar;
    if (s.meta?.tempo && !(Number(s.meta.tempo) > 0)) problems.push(`section ${s.name}: bad tempo`);
    if (s.meta?.strings?.split(/\s+/).some((n) => !names.includes(n))) problems.push(`section ${s.name}: strings are ${names.slice(0, -1).join(", ")} and ${names[3]}`);
    const upbeat = s.bars[0]?.upbeat ? ticks(s.bars[0]) : 0;
    const bars = s.bars.filter((b) => !b.upbeat);
    let slurred = false;
    let staccato = false; // the note before
    let ending = 0; // bars of a first ending share their numbers with what follows
    let tied: Pitch | undefined;
    for (const b of s.bars) {
      if (b.firstEnding ? b.number !== expected + ending++ : !b.upbeat && b.number !== expected++) {
        problems.push(`bar ${b.number} is out of order`);
      }
      // the last bar gives up the time its section's upbeat takes
      const want = b.upbeat ? upbeat : b === last(bars) ? full - upbeat : full;
      if (ticks(b) !== want) problems.push(`bar ${b.number}: ${ticks(b)} ticks, expected ${want}`);
      if (b.chords && b.chords.length !== metre(score, s).beats) problems.push(`bar ${b.number}: ${b.chords.length} chords for ${metre(score, s).beats} beats`);
      for (const { pitches, trillSign } of [b.items, ...(b.voices ?? [])].flat()) {
        const top = pitches.length && trillSign ? pitches.reduce((a, c) => (midi(c) > midi(a) ? c : a)) : undefined;
        if (!top) continue;
        const letter = "DEFGABC"["CDEFGAB".indexOf(top.letter)];
        const up = midi({ letter, alter: trillSign === "#" ? 1 : trillSign === "b" ? -1 : 0, octave: top.octave + (letter === "C" ? 1 : 0) }) - midi(top);
        if (up !== 1 && up !== 2) problems.push(`bar ${b.number}: tr${trillSign} on ${pitchName(top)} is not a semitone or a tone`);
      }
      for (const voice of b.voices ?? []) {
        if (length(voice) !== want) problems.push(`bar ${b.number}: a voice has ${length(voice)} ticks, expected ${want}`);
        for (const it of voice) {
          if (it.graces || it.pizz || it.staccato || it.fermata || it.bow || it.rit || it.turn !== undefined || it.mordent) problems.push(`bar ${b.number}: grace notes, turns and marks other than trills belong in the first voice`);
          if (it.slurStart || it.slurEnd || it.dynamic) problems.push(`bar ${b.number}: slurs, p and f belong in the first voice`);
          if (it.pitches.some((p) => midi(p) < open[0])) problems.push(`bar ${b.number}: ${low}`);
        }
      }
      for (const it of b.items) {
        const top = last([...it.pitches].sort((x, y) => midi(x) - midi(y)));
        // held on two strings, it can lead into the lower note of a chord
        if (tied && !it.pitches.some((p) => midi(p) === midi(tied!))) problems.push(`bar ${b.number}: a tie does not lead to the same note`);
        // the bow is already on its way
        if (it.bow && (tied || (slurred && !it.staccato && !staccato))) problems.push(`bar ${b.number}: a bow mark on a note without a bow stroke of its own`);
        staccato = !!it.staccato;
        if (tied && it.dynamic) problems.push(`bar ${b.number}: p or f on a tied note is not supported`);
        tied = it.tie ? top : undefined;
        if ((it.tie || it.trill) && !top) problems.push(`bar ${b.number}: tie or trill on a rest`);
        if ((it.staccato || it.accent || it.pizz || it.graces || it.bow || it.turn !== undefined || it.mordent) && !top) problems.push(`bar ${b.number}: mark or grace note on a rest`);
        if (it.pizz && (it.pitches.length > 1 || it.tie || it.trill || it.graces || it.slurStart || it.slurEnd || slurred || b.voices)) {
          problems.push(`bar ${b.number}: only a single note, outside slurs and other voices, can be plucked`);
        }
        if ([...it.pitches, ...(it.graces ?? [])].some((p) => midi(p) < open[0])) problems.push(`bar ${b.number}: ${low}`);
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
    if (tied) problems.push(`section ${s.name}: a tie never ends`);
  }
  return problems;
}
