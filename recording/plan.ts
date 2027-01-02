/**
 * Turns a score into what the two hands do and when. Pure and deterministic:
 * no audio and no browser, so test/recording.test.ts can check it quickly.
 *
 * The choices are deliberately plain. They are meant to be sensible playing
 * that shows the instrument as it is, not tricks that hide its weak spots.
 *
 * - Strings: the easiest first-position fingering, avoiding string crossings
 *   inside a slur (see COST). Open strings are used freely, except where the tuning
 *   wants the note well away from them (A and E in C major, with anchored-key).
 * - Bowing: a slur is one bow, any other note gets its own, and strokes
 *   alternate, but for a second stroke the same way where that puts the
 *   strong beats back on down bows (see chooseBowing). Each section or bar
 *   range starts afresh: an upbeat up, a bar down.
 * - Lengths: every note is held until the next, unless the score or an option
 *   names an articulation that lifts the bow between strokes. A rest lifts it.
 * - Left hand: the finger lands, jumps or lifts exactly as its note starts.
 * - Contact: what suits each note best, from its finger and how loud it is. How near the bow gets is
 *   up to the player (src/player/contact.ts).
 * - Phrasing: a slightly faster bow on the downbeat and the half bar (or more
 *   of a difference, and lighter up bows, see STRESSES), a softer or louder one where the score says so (see src/player/dynamics.ts), and a small slowing over the last
 *   bar of the piece. The score can also ask to hold a note (FERMATA) or slow down (RIT).
 * - A long bow can have a shape of its own: see `shape`.
 * - Beats: a score can say what each beat weighs, `beats: strong strong weak`.
 * - Trills: alternate in one bow, starting on the written note, quickening, and
 *   stopping on it (see TRILL). Turns are played on the note, before what follows (see TURN).
 * - Style: a score that says `style: baroque` also gets the conventions of that
 *   music, which would be wrong in Brahms. Steps are "on" and leaps "off": where
 *   strokes are lifted, a note with its own bow is still held if the next is a
 *   step away and either is quick, and so is a third in a quick passage mostly
 *   of steps. Trills start from the note above if the line comes down to them.
 * - Body: the left hand is a hand, with four fingers and a place on the neck,
 *   and each passage goes no faster than both hands can play it fluently.
 *   See body.ts (what it can do), fingering.ts and timing.ts (what the player makes of it).
 * - Two notes at once are a double stop, and bigger chords are rolled: see doublestops.ts,
 *   which chooses the strings and moves the hands. What concerns the bow is in bowing.ts.
 */
import { WHOLE, last, metre, midi } from "./score";
import type { Dynamic, Item, Pitch, Score, Turn } from "./score";
import { noteFrequency } from "../src/intonation";
import type { Tuning } from "../src/intonation";
import { LOUDNESS, isArticulation, isBow, isStress, isWrist, loosenWrist, readBeats } from "./bowing";
import type { Articulation, BeatPattern, Bow, BowStyle, Stress, Wrist } from "./bowing";
import { planVoices } from "./doublestops";
import { strungFor } from "./strings";
import type { InstrumentName } from "../src/instrument";
import { broadenEnds, takeBreaths, remembered } from "./timing";
import type { End, Passage } from "./timing";
import { homeOf } from "./chords";
import type { Chord } from "./chords";
import { finishSections, settlePhrases, shapePhrases } from "./phrasing";
import type { Finish } from "./phrasing";
import type { Phrase } from "./phrasing";
import { bringOut } from "./background";
import { tensionOf } from "./tension";
import type { ShiftKind } from "./shifts";
import { isRing } from "./ringing";
import type { Kept, Ring } from "./ringing";

export interface PlanOptions {
  tempo?: number; // quarter notes a minute; default from the score
  repeats?: boolean; // default no, unless the score says `repeats: yes`
  bars?: [number, number]; // inclusive
  tuning?: Tuning; // default anchored-key, or pythagorean if the score names no key
  articulation?: Articulation; // default from the score, or held
  stress?: Stress; // default from the score, or light
  bow?: Bow; // default from the score, or plain; expressive in a baroque one
  wrist?: Wrist; // the same at every turn; by default it follows the music
  together?: Together; // default pure
  /** How much is heard of the hand as it shifts under a slur; 1 by default, 0 for nothing. */
  slides?: number;
  /** How far each phrase flows on and settles, and the music broadens at the end of a piece or variation; 0, the default unless the score has a `phrasing:`, for not at all. */
  phrasing?: number;
  /** How far the music swells and fades as its tension does (see tension.ts); 0, the default unless the score has a `swell:`, for not at all. */
  swell?: number;
  /** How much the harmony has a say in that tension, next to the phrase and the line; 0 unless the score has a `harmony:`. It needs chords in the score. */
  harmony?: number;
  /** How far the bow evens out the notes that this instrument plays louder or softer than others, from 0 for not at all to 1. 0.8 by default, unless the score has an `even:`. */
  even?: number;
  /** How gently the bow lets in the notes that come out loud, at a new bow, from 0 for not at all to 1, the default unless the score has a `gentle:`. */
  gentle?: number;
  /** How long the bow stays on a string that it rolls off under a slur: 1, the default, for some 50 ms, 0 not at all. */
  rolls?: number;
  /** How much passages of quick string crossings keep to two thirds along the bow, where they are easiest: 1 by default, unless the score has a `crossings:`; 0 for not at all. */
  crossings?: number;
  /** How much shape each long bow has: it opens out like a sung note, fades going down and grows going up. 1 by default, unless the score has a `shape:`; 0 for even. */
  shape?: number;
  /** Which fingers stay down when the bow leaves their string: see ringing.ts. "chord" by default. */
  ring?: Ring;
  /** How freely the bow is drawn: quick strokes broader, recoveries light, and legato turns, emphasis that leans in. 1 by default, unless the score has a `draw:`; 0 for not at all. See DRAW in bowing.ts. */
  draw?: number;
}
/** In a double stop, does a note keep its own place or go where it is pure with the other? */
export type Together = "fixed" | "pure";

export interface PlannedNote {
  bar: number;
  beat: number; // 1-based, fractional; a dotted quarter in 12/8
  name: string;
  freq: number; // what it should sound at
  string: number; // 0 is the lowest: G .. E, or on a cello C .. A
  stop: number; // where the string is stopped, fraction from the nut; 0 = open
  start: number; // seconds
  end: number;
  slurred: boolean; // reached without a new bow
  rolled: boolean; // a lower chord note, only touched in passing
  grace?: boolean; // likewise
  plucked?: boolean; // by the left hand
  /** The finger that stops it (0 = open), and where the hand is (semitones
   * from the nut to the first finger, 2 in first position). */
  finger?: number;
  hand?: number;
  slide?: number; // for the last this many seconds the finger is already on its way to the next note
}

export interface Action {
  time: number;
  string?: number;
  stop?: number; // 0 lifts the finger
  /** Hold two strings, instead of `string` and `stop`. */
  hold?: { string: number; stop: number }[];
  /** Carry the fingers already down along their strings to here, without a new start, and
   * with this share of their pressure. */
  slide?: { string: number; stop: number; press: number }[];
  ready?: boolean; // the fingers of `hold` are down before the bow comes
  contact?: number; // where the bow would best be from now on; it drifts there (src/player/contact.ts)
  /** Start a stroke (direction ±1), or lift the bow (0). */
  bow?: -1 | 0 | 1;
  speed?: number; // the app's bow-speed setting; without `bow`, a change during the stroke
  force?: number; // the app's pressure setting
  bowX?: number; // where along the hair the stroke starts, in the app's units
  /** Pluck the string here (fraction from the nut) with the left hand. The bow is off it. */
  pluck?: number;
  give?: number; // of the wrist, as the bow turns round into this stroke, or rolls over to this string: 0 to 1, fully elastic
  rings?: number; // how much the stroke lets go once it speaks
  hair?: number; // how much of its hair is on the string, 0 to 1: the rest is tilted off it
  bites?: number; // extra weight at its start from the air, as a share, for the player's usual
  gathers?: number; // how much a long note gathers speed once it speaks, and eases at its end
  alone?: { bites: number; gathers: number }; // these two for a single note later under the bow, if playing starts there: this one starts on two strings
  speedsUp?: number; // the bow grips the string from the start, and is up to speed in so many seconds: see grip.ts
  prompt?: number; // that is the speed of the first note alone, and so much of its weight is ahead of it: see Gripping there
  leans?: number; // how far its emphasis is a swell and not an accent: see leanInto in wrist.ts
  gentle?: number; // and how gently it then gathers speed, for a loud note: 0 to 1
  /** Fingers of this action that were down already, `ahead` seconds before, and the strings where fingers were kept until then. Only the picture shows it. */
  early?: { string: number; stop: number; ahead: number; leaves: number[] }[];
  /** The string before this one keeps some of the bow for so many seconds, as it rolls over in mid-stroke; stopped there, or open at 0. */
  rollsOff?: { string: number; stop: number; seconds: number };
  keep?: number[]; // from now on, the strings whose finger stays down when the bow is elsewhere
  catches?: boolean; // the bow catches an open string firmly, in the middle of a slur
  retake?: boolean; // the bow is lifted and set down at bowX, not carried on...
  landing?: number; // ...already moving, at this share of its speed
}

export interface Plan {
  instrument: InstrumentName;
  notes: PlannedNote[];
  actions: Action[];
  duration: number; // to the end of the last note
  tuning: Tuning;
  tempo: number; // where a section has none of its own
  tempos: number[]; // all that are played, slowest first
  compromises: string[];
  shifts: number; // of the left hand
  slides: ShiftKind[]; // the shifts that are heard
  kept: Kept[]; // the fingers left down for their notes to ring on
  /** How much slower than written each passage goes, to suit the body. */
  slower: Map<string, number>;
  retakes: number; // strokes where the bow was set down elsewhere on its hair
}

/** The app's default contact point (Player.bowPos). */
export const CONTACT = 0.88;
/** The bow follows the finger: it is never further from the bridge than this share of the string left to
 * sound. At a whole fraction of it, a seventh or above all a fifth, a new bow can start an octave high. */
export const BRIDGE_SHARE = 0.135;
/** Under two notes it follows the lower finger, as a heavier bow is needed nearer the bridge, but is
 * no further away than this share of the shorter string. */
const SHORTER_SHARE = 0.18;
/** A cello's bow is this much further out than that. A string at rest speaks there with half of the weight, and the starts are less harsh: MODEL_NOTES "The knife and the tomato". */
export const STANDS_OUT: Record<InstrumentName, number> = { violin: 1, cello: 1.25 };
/** Where the bow meets the string; `reach` is how far from the bridge it is meant to be, as a share of the usual. */
export const contactFor = (held: { stop: number }[], reach = 1, instrument: InstrumentName = "violin"): number => {
  const left = held.map((n) => 1 - n.stop);
  return 1 - STANDS_OUT[instrument] * Math.min(reach * Math.min(1 - CONTACT, BRIDGE_SHARE * Math.max(...left)), SHORTER_SHARE * Math.min(...left));
};
/** The shape of a trill (recording/README.md "Trills"): it leans on the note above, if it
 * starts there, for a share of its time; the beats begin slower than they end; and it
 * stops on the written note for the last share. */
const TRILL = {
  lean: 0.35, // if the line has just played that note, with a bow of its own...
  brief: 0.18, // ...but if it is still sounding, under a slur, or the line leaps past it
  stop: 0.2,
  slow: 0.105, // about how long the first beat lasts...
  fast: 0.065, // ...and the last
  plain: 0.28, // a trill shorter than this has no shape, only
  even: 0.07, // notes of about this length
};
/** A mordent is the note, the one below and the note again, the first two this long at most. */
const MORDENT_S = 0.07;
/** A turn is the note above, the note, the one below and the note again, each this long at most
 * (seconds). What time is left holds the note first, or if it is less than `held`, last. */
const TURN = { each: 0.07, held: 0.12 };
/** How many times its length a note with a fermata is held. */
const FERMATA = 1.5;
/** The tempo that a "rit" comes down to, as a share, just before the last note. */
const RIT = 0.75;
/** Extra length of the last bar's beats. */
const FINAL_SLOWING = [1.03, 1.06, 1.12, 1.2];

/** Fingering costs; the total over the piece is minimised. */
export const COST = {
  crossing: 0.5, // per string moved at a bow change
  slurredCrossing: 3, // per string moved inside a slur
  openOctave: 10, // an open string slurred from its own octave, which would ring on
  falseOpen: 20, // an open string the tuning wants elsewhere: only if there is no other way
};
export const MAX_STOP = 26;
/** An open string this far from where the tuning puts the note is avoided. */
const FALSE_OPEN_CENTS = 15;

/** A key such as "D minor". The mode is missing if the name says neither major nor minor. */
export interface Key {
  tonic?: string;
  mode?: "major" | "minor";
}
function readKey(line = ""): Key {
  const [tonic, named] = line.split(" ");
  return { tonic, mode: named === "major" || named === "minor" ? named : undefined };
}

export interface Event {
  bar: number;
  beat: number;
  beats: number; // in its bar
  beatTicks: number;
  pattern?: BeatPattern;
  tick: number; // position in the whole performance
  item: Item;
  start?: "upbeat" | "bar"; // the first note of a section, or of the bars chosen
  loud: number; // under the last mark, as a share of the usual: see LOUDNESS
  broughtOut?: number; // how much of that (dB) is for being line or background: see background.ts
  before?: number; // the top note before it in its voice (midi)
  strings?: number[]; // the only ones allowed
  key: Key;
  grace?: boolean;
}

/** With `phrasing`, how far the music broadens at its ends, as a share of what one violinist did in concert (BROADER in timing.ts).
 * Where phrases settle, that is in full from this much phrasing up, so that a quick dance, which wants less shape, still comes to an end. */
const BROADENS = 0.5;
const BROADENS_FROM = 0.3;

/** How loud a baroque score is until it has a mark, and most of Bach's have none: the violinist's choice. */
const UNMARKED: Dynamic = "mf";
/** How much louder a passage is (dB) for each 1 of tension. */
const SWELL_DB = 5;

/** From `tick` on, this many quarters a minute. */
interface TempoMark {
  tick: number;
  tempo: number;
  bent?: boolean; // for a fermata or a "rit": not a tempo of its own
}

/** Bars in playing order, with repeats and the bar range applied: the first
 * voice, and the notes of the others. */
function unfold(score: Score, opts: PlanOptions, loudness: Record<Dynamic, number>): { events: Event[]; extra: Event[]; tempos: TempoMark[]; passages: Passage[]; ends: End[]; phrases: Phrase[]; chords: Chord[] } {
  const [from, to] = opts.bars ?? [1, Infinity];
  const events: Event[] = [];
  const extra: Event[] = [];
  const tempos: TempoMark[] = [];
  const passages: Passage[] = [];
  const ends: End[] = [];
  const phrases: Phrase[] = [];
  const chords: Chord[] = [];
  let skipping = false; // bars left out
  let sounding: Chord | undefined; // the last chord written, also in bars left out
  const main = Number(score.meta.tempo ?? 60);
  const pace = (opts.tempo ?? main) / main; // another tempo moves every section's alike
  const repeats = opts.repeats ?? score.meta.repeats === "yes";
  let tick = 0;
  let loud = score.meta.style === "baroque" ? loudness[UNMARKED] : 1;
  // the last note of the first voice, across rests, and in bars left out
  let before: number | undefined;
  const topOf = (item: Item): number | undefined => (item.pitches.length ? Math.max(...item.pitches.map(midi)) : undefined);
  for (const s of score.sections) {
    const tempo = pace * Number(s.meta?.tempo ?? main);
    const strings = s.meta?.strings?.split(/\s+/).map((name) => strungFor(score).names.indexOf(name));
    // "Var. 1" and "Var. 1, second half" go together; a piece in one tempo is one passage
    const name = s.meta?.tempo ? s.name.split(",")[0] : "";
    const { bar: full, beat, beats } = metre(score, s);
    // the score's own pattern is for its own metre
    const pattern = readBeats(s.meta?.beats ?? (s.meta?.time ? undefined : score.meta.beats), beats);
    const inBar = { beats, beatTicks: beat, pattern, key: readKey(s.meta?.key ?? score.meta.key) };
    const written = s.bars.flatMap((b) => b.items);
    const passes = repeats && s.repeat ? 2 : 1;
    for (let pass = 0; pass < passes; pass++) {
      let first = true;
      const began = tick;
      let rit: { from: number; to: number } | undefined; // in ticks of the section as written...
      let into = 0; // ...as is this, bars left out included
      const passed = (item: Item): number => {
        if (item.rit) {
          const rest = written.slice(written.indexOf(item), -1);
          rit = { from: into, to: into + rest.reduce((sum, it) => sum + it.length, 0) };
        }
        const slowed = rit && into < rit.to ? 1 - ((1 - RIT) * (into - rit.from)) / (rit.to - rit.from) : 1;
        into += item.length;
        return slowed;
      };
      for (const b of s.bars) {
        if (b.firstEnding && pass === passes - 1) {
          b.items.forEach(passed);
          continue;
        }
        const n = b.upbeat ? b.number + 1 : b.number; // an upbeat goes with what follows
        const home = homeOf(inBar.key.tonic, inBar.key.mode);
        if (n < from || n > to) {
          const name = b.chords?.filter((c) => c !== ".").pop();
          if (name) sounding = { tick, ticks: 0, name, home };
          if (!skipping && tick) {
            // the excerpt stops here: its last phrase closes as it does in the whole piece, if this is where it ends
            const next = b.items[0]?.phrase ?? (b === s.bars[0] && s.meta?.joined !== "yes" ? 3 : 0);
            if (phrases.length) last(phrases)!.close = next;
            if (b === s.bars[0] && s.meta?.joined === "yes" && last(ends)?.tick === tick) ends.pop(); // the music would have run on
          }
          skipping = true;
          for (const item of b.items) {
            passed(item);
            if (item.dynamic) loud = loudness[item.dynamic];
            before = topOf(item) ?? before;
          }
          continue;
        }
        skipping = false;
        if (last(passages)?.name !== name) passages.push({ from: tick, name });
        const length = b.items.reduce((sum, it) => sum + it.length, 0);
        let at = b.upbeat ? full - length : 0;
        const barTick = tick;
        b.chords?.forEach((name, i) => {
          if (name === "." && sounding && sounding === last(chords)) sounding.ticks += beat;
          else if (name !== "." || sounding) {
            sounding = { tick: barTick + i * beat, ticks: beat, ...(name === "." ? { name: sounding!.name, home: sounding!.home } : { name, home }) };
            chords.push(sounding);
          }
        });
        for (const voice of b.voices ?? []) {
          let into = 0;
          let last: number | undefined; // these voices come and go with the bar
          for (const item of voice) {
            if (item.pitches.length) extra.push({ ...inBar, bar: b.number, beat: 1 + (at + into) / beat, tick: tick + into, item, loud, before: last, strings });
            last = topOf(item) ?? last;
            into += item.length;
          }
        }
        for (const item of b.items) {
          if (item.dynamic) loud = loudness[item.dynamic];
          const again = pass > 0 && tick === began; // a repeat starts a phrase, also where the music first ran on into the section
          if (item.phrase || again || (tick === began && !(phrases.length && s.meta?.joined === "yes"))) phrases.push({ from: tick, arrives: tick, close: 0 });
          const phrase = last(phrases)!;
          if (item.pitches.length && at % beat === 0) phrase.arrives = tick;
          const closed = phrases[phrases.length - 2];
          if (closed && phrase.from === tick) closed.close = again ? 1 : (item.phrase ?? 3); // before a repeat, lightly: the section is not over
          const now = (tempo * passed(item)) / (item.fermata ? FERMATA : 1);
          if (last(tempos)?.tempo !== now) tempos.push({ tick, tempo: now, ...(now !== tempo && { bent: true }) });
          events.push({ ...inBar, bar: b.number, beat: 1 + at / beat, tick, item, start: first ? (b.upbeat ? "upbeat" : "bar") : undefined, loud, before, strings });
          first = false;
          before = topOf(item) ?? before;
          at += item.length;
          tick += item.length;
        }
      }
      if (tick === began) continue;
      if (s.meta?.joined === "yes" && last(ends) && !last(ends)!.passage) ends.pop(); // what came before did not end
      else if (passages.length > 1 && last(passages)!.from === began) last(ends)!.passage = true;
      if (last(s.bars)!.number <= to) ends.push({ tick, passage: false, beat }); // an excerpt may stop before that
    }
  }
  if (last(ends)?.tick === tick) last(ends)!.passage = true;
  // an excerpt may stop in the middle of a phrase
  if (phrases.length && last(events)?.bar === last(last(score.sections)!.bars)!.number) last(phrases)!.close = 3;
  if (!events.length) throw new Error("no bars in that range");
  return { events: playGraces(events, tempos), extra, tempos, passages, ends, phrases, chords };
}

/** How each section ends. Where no rest is written before the next, the last notes give up a little of
 * their time for one, or there would be nothing to breathe in. */
const REST = 1 / 8; // beats
function finishes(events: Event[], extra: Event[], phrases: Phrase[], total: number, beat: number): Finish[] {
  const all = [...events, ...extra].filter((e) => e.item.pitches.length);
  const end = (e: Event): number => e.tick + e.item.length;
  return phrases.flatMap(({ close }, k) => {
    // what comes next opens with its grace notes, if it has any
    let opens = events.findIndex((e) => e.tick >= (phrases[k + 1]?.from ?? total));
    while (events[opens - 1]?.grace) opens--;
    const next = events[opens]?.tick ?? total;
    const before = all.filter((e) => e.tick < next);
    if (close !== 3 || !before.length) return [];
    const from = Math.max(...before.map((e) => e.tick));
    let until = Math.max(...before.map(end));
    if (until >= next && next < total) {
      until = next - Math.min(REST * beat, (next - from) / 4);
      for (const e of before) if (end(e) > until) e.item = { ...e.item, length: until - e.tick };
    }
    return [{ from, until, next: next < total ? next : until }];
  });
}

/** How long a grace note lasts, and the most of the note before that they may all take. */
const GRACE_S = 0.05;
const GRACE_SHARE = 0.5;

/** Turns grace notes into notes: just before the beat, in the time of what comes before,
 * or on it if nothing does. They are slurred to the note they belong to. */
function playGraces(events: Event[], tempos: TempoMark[]): Event[] {
  if (!events.some((e) => e.item.graces)) return events;
  const out: Event[] = [];
  let slurred = false;
  for (const event of events) {
    const { graces, ...item } = event.item;
    if (event.start) slurred = false;
    if (graces) {
      const before = last(out);
      // at a change of tempo, the time they take is still in the old one
      const { tempo } = [...tempos].reverse().find((t) => (before ? t.tick < event.tick : t.tick <= event.tick))!;
      const room = (before ?? event).item.length * GRACE_SHARE;
      const each = Math.floor(Math.min(room / graces.length, (GRACE_S * tempo * WHOLE) / 240));
      const taken = each * graces.length;
      if (before) before.item = { ...before.item, length: before.item.length - taken };
      const from = before ? event.tick - taken : event.tick;
      graces.forEach((pitch, i) => {
        const first = i === 0;
        out.push({
          ...event,
          grace: true,
          tick: from + i * each,
          item: { pitches: [pitch], length: each, slurStart: first && !slurred, slurEnd: false, ...(first && item.dynamic && { dynamic: item.dynamic }), ...(first && item.bow && { bow: item.bow }) },
          start: first ? event.start : undefined,
          before: first ? event.before : midi(graces[i - 1]),
        });
      });
      delete item.dynamic;
      out.push({
        ...event,
        tick: from + taken,
        item: { ...item, length: item.length - (before ? 0 : taken), slurStart: false, slurEnd: slurred ? item.slurEnd : !item.slurStart },
        start: undefined,
        before: midi(last(graces)!),
      });
    } else out.push({ ...event });
    if (item.slurStart) slurred = true;
    if (item.slurEnd) slurred = false;
  }
  return out;
}

/** The next note up (1) or down (-1) the scale of the key: what a trill alternates with. It is a
 * semitone or a tone away even where the note itself is not in the key (B, not Bb, below C#). */
function neighbour(p: Pitch, way: 1 | -1, { tonic, mode }: Key, turn: Turn = ""): Pitch {
  const letter = "BCDEFGABC"["CDEFGAB".indexOf(p.letter) + 1 + way];
  const octave = p.octave + (way === 1 && letter === "C" ? 1 : way === -1 && letter === "B" ? -1 : 0);
  if (turn) return { letter, alter: turn === "#" ? 1 : turn === "b" ? -1 : 0, octave };
  const fifths = tonic ? "FCGDAEB".indexOf(tonic[0]) - 1 + (tonic[1] === "b" ? -7 : tonic[1] === "#" ? 7 : 0) - (mode === "minor" ? 3 : 0) : 0;
  const alter = "FCGDAEB".indexOf(letter) < fifths ? 1 : "BEADGCF".indexOf(letter) < -fifths ? -1 : 0;
  const away = way * (midi({ letter, alter, octave }) - midi(p));
  return { letter, alter: alter + way * (Math.min(2, Math.max(1, away)) - away), octave };
}

export interface TrillNote {
  above: boolean; // the note above, not the written one; the one below in a mordent
  below?: boolean; // the one below, in a turn
  at: number; // seconds into the trill
  lasts: number;
}

/** What share of a trill leans on the note above: 0 if it starts on the written one, as it
 * does unless the line comes down to it in a baroque score. `slurred`: from the note before. */
export function trillLean(baroque: boolean, before: number | undefined, written: number, above: number, slurred: boolean): number {
  if (!baroque || before === undefined || before <= written) return 0;
  return before === above && !slurred ? TRILL.lean : TRILL.brief;
}

/** The notes of a trill that has `time` seconds, shaped as TRILL says. It ends on the
 * written note, and starts there too unless it has a `share` to lean on the one above. */
export function trillNotes(time: number, share: number): TrillNote[] {
  const fromAbove = share > 0;
  let lengths: number[];
  if (time < TRILL.plain) {
    const count = 2 * Math.max(1, Math.round(time / (2 * TRILL.even))) + (fromAbove ? 0 : 1);
    lengths = Array.from({ length: count }, () => time / count);
  } else {
    const lean = share * time;
    const stop = TRILL.stop * time;
    /** `count` notes that quicken, in `span` seconds. */
    const quicken = (count: number, span: number): number[] => {
      const beats = Array.from({ length: count }, (_, i) => TRILL.slow * (TRILL.fast / TRILL.slow) ** (i / (count - 1)));
      const scale = span / beats.reduce((a, b) => a + b, 0);
      return beats.map((b) => b * scale);
    };
    const shaken = time - stop - lean;
    const count = 2 * Math.max(1, Math.round(shaken / (TRILL.slow + TRILL.fast)));
    const beats = quicken(count, shaken);
    // a lean shorter than the beats after it is only the first of them
    if (!fromAbove) lengths = [...beats, stop];
    else if (lean < beats[0]) lengths = [...quicken(count + 1, lean + shaken), stop];
    else lengths = [lean, ...beats, stop];
  }
  let at = 0;
  return lengths.map((lasts, i) => {
    at += lasts;
    return { above: (lengths.length - i) % 2 === 0, at: at - lasts, lasts };
  });
}

/** The notes of a mordent that has `time` seconds. */
export function mordentNotes(time: number): TrillNote[] {
  const each = Math.min(MORDENT_S, time / 4);
  return [0, 1, 2].map((i) => ({ above: i === 1, at: i * each, lasts: i < 2 ? each : time - 2 * each }));
}

/** The notes of a turn that has `time` seconds (see TURN). */
export function turnNotes(time: number): TrillNote[] {
  const each = Math.min(TURN.each, time / 4);
  const left = time - 4 * each;
  const first = left >= TURN.held ? left : 0;
  const turn = [{ above: true }, { above: false }, { above: false, below: true }, { above: false }].map((n, i) => ({
    ...n,
    at: first + i * each,
    lasts: i === 3 && !first ? each + left : each,
  }));
  return first ? [{ above: false, at: 0, lasts: first }, ...turn] : turn;
}

export const trillText = (name: string, notes: TrillNote[], mordent = false): string =>
  `${mordent ? "mordent" : notes.some((n) => n.below) ? "turn" : "trill"} on ${name} played as ${notes.length} notes of ${notes.map((n) => Math.round(n.lasts * 1000)).join(" ")} ms`;

export function planPerformance(score: Score, opts: PlanOptions = {}): Plan {
  const tempo = opts.tempo ?? Number(score.meta.tempo ?? 60);
  if (score.meta.style && score.meta.style !== "baroque") throw new Error(`unknown style "${score.meta.style}" (baroque, or none)`);
  const baroque = score.meta.style === "baroque";
  const strung = strungFor(score);
  const { instrument } = strung;
  const tuning = opts.tuning ?? (readKey(score.meta.key).mode ? "anchored-key" : "pythagorean");
  const soft = Number(score.meta.soft ?? LOUDNESS.p);
  if (!(soft > 0 && soft <= 1)) throw new Error(`soft: is a share of the usual loudness, not "${score.meta.soft}"`);
  const { events, extra, tempos, passages, ends, phrases, chords } = unfold(score, opts, { ...LOUDNESS, p: soft });

  // --- time: constant in each section, but for the last bar of the piece
  const quarter = WHOLE / 4;
  const { beat } = metre(score, last(score.sections));
  const total = last(events)!.tick + last(events)!.item.length;
  const lastBar = last(last(score.sections)!.bars)!.number;
  const share = (name: "phrasing" | "swell" | "harmony" | "even" | "gentle" | "shape" | "slides" | "draw" | "crossings" | "rolls", usual = 0): number => {
    const given = opts[name] ?? Number(score.meta[name] ?? usual);
    if (!(given >= 0 && given < Infinity)) throw new Error(`${name}: is 0 or more, not "${opts[name] ?? score.meta[name]}"`);
    return given;
  };
  const [phrasing, swell, harmony, evens, gentle, shape, slides, crossings, rolls] = [share("phrasing"), share("swell"), share("harmony"), share("even", 0.8), share("gentle", 1), share("shape", 1), share("slides", 1), share("crossings", 1), share("rolls", 1)];
  // a score that tells full closes from light ones is read as baroque dances are; the simpler arch knows of no closes
  const closes = score.sections.some((s) => s.bars.some((b) => b.items.some((item) => item.phrase === 2)));
  const settles = (baroque || closes) && phrasing > 0;
  const slowFrom =
    !phrasing && last(events)!.bar === lastBar
      ? [...events].reverse().find((e) => e.bar === lastBar && e.beat === 1)?.tick
      : undefined;
  const even = (tick: number): number => {
    let time = 0;
    let extra = 0; // quarters
    if (slowFrom !== undefined) {
      FINAL_SLOWING.forEach((stretch, i) => {
        const into = tick / beat - (slowFrom / beat + i);
        extra += (stretch - 1) * Math.min(1, Math.max(0, into)) * (beat / quarter);
      });
    }
    tempos.forEach((mark, i) => {
      const until = Math.min(tick, tempos[i + 1]?.tick ?? Infinity);
      if (until > mark.tick || i === 0) time += (((until - mark.tick) / quarter) * 60) / mark.tempo;
    });
    return time + (extra * 60) / last(tempos)!.tempo;
  };
  const strict = remembered(even);
  const tension = settles || swell ? tensionOf(events, chords, phrases, total, strict, harmony) : () => 0;
  const shaped = (): ((tick: number) => number) =>
    settles ? finishSections(settlePhrases(strict, phrases, total, phrasing, tension), finishes(events, extra, phrases, total, beat), phrasing) : shapePhrases(strict, [...phrases.map((p) => p.from), total], phrasing);
  const phrased = phrasing ? remembered(shaped()) : strict;
  // where phrases settle, that is how a part ends, and only the end of the piece, or of a variation, broadens
  const seconds = phrasing ? remembered(settles ? broadenEnds(phrased, ends.filter((e) => e.passage), beat, BROADENS * Math.min(1, phrasing / BROADENS_FROM)) : broadenEnds(phrased, ends, beat, BROADENS * phrasing)) : phrased;

  const target = (p: Pitch, string: number, key: Key): number => noteFrequency(p, tuning, { string, instrument, ...key });
  /** Is the open string too far from where the tuning puts this note? */
  const avoidOpen = (p: Pitch, open: number, key: Key): boolean =>
    Math.abs(1200 * Math.log2(target(p, open, key) / strung.freq[open])) > FALSE_OPEN_CENTS;

  const stress = opts.stress ?? score.meta.stress ?? "light";
  if (!isStress(stress)) throw new Error(`unknown stress "${stress}"`);
  const articulation = opts.articulation ?? score.meta.articulation ?? "held";
  if (!isArticulation(articulation)) throw new Error(`unknown articulation "${articulation}"`);
  if (opts.wrist && !isWrist(opts.wrist)) throw new Error(`unknown wrist "${String(opts.wrist)}"`);
  const ring = opts.ring ?? score.meta.ring ?? "chord";
  if (!isRing(ring)) throw new Error(`unknown ring "${ring}"`);
  if (swell) for (const e of [...events, ...extra]) e.loud *= 10 ** ((swell * SWELL_DB * tension(e.tick)) / 20);
  const all = [...events, ...extra].filter((e) => e.item.pitches.length).sort((a, b) => a.tick - b.tick);
  bringOut(all.map((e) => ({ time: strict(e.tick), until: strict(e.tick + e.item.length), pitch: midi(last(e.item.pitches)!) }))).forEach((more, i) => {
    if (more) Object.assign(all[i], { broughtOut: more, loud: all[i].loud * 10 ** (more / 20) });
  });
  const dynamics = events.flatMap(({ item, loud, tick, broughtOut }, i) => (item.dynamic || ((swell || broughtOut || events[i - 1]?.broughtOut) && loud !== events[i - 1]?.loud) ? [{ tick, loud }] : []));
  const draw = share("draw", 1);
  const bow = opts.bow ?? score.meta.bow ?? (baroque ? "expressive" : "plain");
  if (!isBow(bow)) throw new Error(`unknown bow "${bow}"`);
  const expressive = bow !== "plain";
  const style: BowStyle = { instrument, ...(draw && { draw }), stress, articulation, expressive, baroque, seconds, dynamics, ...(shape && { shape }), ...(evens && { even: evens }), ...(gentle && { gentle }), ...(crossings && { crossings }), rolls };

  const frequency = (p: Pitch, string: number, key: Key): { freq: number; avoidOpen: boolean } => ({ freq: target(p, string, key), avoidOpen: avoidOpen(p, string, key) });
  const trills = {
    above: (p: Pitch, key: Key, sign?: Turn): Pitch => neighbour(p, 1, key, sign),
    below: (p: Pitch, key: Key, turn?: Turn): Pitch => neighbour(p, -1, key, turn),
    baroque,
  };
  const playedIn = (time: (tick: number) => number, sketch = false): ReturnType<typeof planVoices> =>
    planVoices(strung, events, extra, frequency, { ...style, seconds: time, ...(sketch && { sketch }) }, trills, opts.together, passages, slides, { ring, chords });
  let voices = playedIn(seconds, expressive);
  // where the bow is taken back is known only now; with an expressive bow the player breathes there
  if (expressive && voices.breaths.length) voices = playedIn(remembered(takeBreaths(seconds, voices.breaths, beat)));
  else if (expressive) voices = playedIn(seconds);
  const { seconds: played, retakes, notes, actions, compromises, shifts, slides: heard, slower, kept } = voices.finish();
  loosenWrist(actions, played(total), opts.wrist, instrument, notes.filter((n) => n.rolled).map((n) => n.end));
  return { instrument, notes, actions, compromises, retakes, shifts, slides: heard, kept, slower, duration: played(total), tuning, tempo, tempos: [...new Set(tempos.filter((t) => !t.bent).map((t) => t.tempo))].sort((a, b) => a - b) };
}
