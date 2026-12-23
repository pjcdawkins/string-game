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
 *   alternate. Each section or bar range starts afresh: an upbeat up, a bar down.
 * - Lengths: every note is held until the next; a rest lifts the bow.
 * - Left hand: the finger lands, jumps or lifts exactly as its note starts.
 * - Contact: the bow stays at the app's default contact point.
 * - Phrasing: a slightly faster bow on beats 1 and 3, and a small slowing over
 *   the last bar of the piece.
 * - Chords: broken upward from the beat, one string at a time, with the top note
 *   held. A unison is played once. Both are listed in `compromises`. With
 *   `chords: held` they are played as double stops instead: see doublestops.ts.
 */
import { WHOLE, barLength, last, midi, pitchName } from "./score";
import type { Item, Pitch, Score } from "./score";
import { KEY_ATTACK } from "../src/player/keyAttack";
import { OPEN_FREQ, noteFrequency } from "../src/intonation";
import type { Tuning } from "../src/intonation";
import { state } from "../src/state";
import { planHeld } from "./doublestops";

export interface PlanOptions {
  tempo?: number; // quarter notes a minute; default from the score
  repeats?: boolean;
  bars?: [number, number]; // inclusive
  tuning?: Tuning; // default anchored-key, or pythagorean if the score names no key
  /** broken: one string at a time. held: as double stops. Default from the score's
   * `chords:` line, or broken. */
  chords?: Chords;
  together?: Together; // default fixed
}
export type Chords = "broken" | "held";
/** In a double stop, does a note keep its own place or go where it is pure with the other? */
export type Together = "fixed" | "pure";

export interface PlannedNote {
  bar: number;
  beat: number; // 1-based, fractional
  name: string;
  freq: number; // what it should sound at
  string: number; // 0 = G .. 3 = E
  stop: number; // where the string is stopped, fraction from the nut; 0 = open
  start: number; // seconds
  end: number;
  slurred: boolean; // reached without a new bow
  rolled: boolean; // a lower chord note, only touched in passing
}

export interface Action {
  time: number;
  string?: number;
  stop?: number; // 0 lifts the finger
  /** Hold two strings, instead of `string` and `stop`. */
  hold?: { string: number; stop: number }[];
  ready?: boolean; // the fingers of `hold` are down before the bow comes
  contact?: number;
  /** Start a stroke (direction ±1), or lift the bow (0). */
  bow?: -1 | 0 | 1;
  speed?: number; // the app's bow-speed setting
  force?: number; // the app's pressure setting
  bowX?: number; // where along the hair the stroke starts, in the app's units
  retake?: boolean; // the bow is lifted and set down at bowX, not carried on
}

export interface Plan {
  notes: PlannedNote[];
  actions: Action[];
  duration: number; // to the end of the last note
  tuning: Tuning;
  tempo: number;
  compromises: string[];
  retakes: number; // strokes where the bow was set down elsewhere on its hair
  chords: Chords;
}

export const STRING_NAMES = ["G", "D", "A", "E"];
/** The notes nearest the open strings. */
export const OPEN_MIDI = OPEN_FREQ.map((f) => Math.round(69 + 12 * Math.log2(f / 440)));

/** The app's default bow speed and pressure settings. */
export const SPEED = state.autoBowSpeed;
export const FORCE = state.bowForce;
/** The app's default contact point (Player.bowPos). */
const CONTACT = 0.88;
/** A slightly faster bow on these beats. */
export const ACCENT: Record<number, number> = { 1: 1.08, 3: 1.04 };
/** Time given to each lower note of a broken chord, if the chord is long enough. */
const ROLL_S = 0.09;
/** Extra length of the last bar's four quarters. */
const FINAL_SLOWING = [1.03, 1.06, 1.12, 1.2];

/** Fingering costs; the total over the piece is minimised. */
export const COST = {
  fourthFinger: 1, // a fifth above the open string
  shift: 4, // anything higher leaves first position...
  shiftStep: 1, // ...more so per semitone
  crossing: 0.5, // per string moved at a bow change
  slurredCrossing: 3, // per string moved inside a slur
  falseOpen: 20, // an open string the tuning wants elsewhere: only if there is no other way
};
export const MAX_STOP = 15;
/** An open string this far from where the tuning puts the note is avoided. */
const FALSE_OPEN_CENTS = 15;

/** Where the bow may go, in the app's units (its hair runs out at 1.2). */
const BOW_LIMIT = 1.1;

/** How far the app's arrow-key stroke moves the bow: 0.32 and 2.1 are
 * KEY_BOW_SPEED and KEY_BOW_XRATE in src/player/player.ts, which are not
 * exported. The player checks this against the real thing at every stroke. */
const strokeTravel = (seconds: number, speed: number): number =>
  (speed / SPEED) * 0.32 * 2.1 * Math.max(0, seconds - KEY_ATTACK.rampS / 2);

/**
 * Share out the bow. A stroke heading for the end of the hair is slowed a
 * little and one heading back is sped up a little. If it would still run out,
 * the bow is set down again further back, as a player's retake, and slowed
 * for a slur too long for the whole bow.
 */
export function shareBow(
  bowX: number,
  dir: number,
  seconds: number,
  planned: number
): { speed: number; from: number; to: number } {
  const outward = Math.max(-1, Math.min(1, bowX * dir));
  const speed = planned * (1 - 0.12 * outward);
  const to = bowX + dir * strokeTravel(seconds, speed);
  if (Math.abs(to) <= BOW_LIMIT) return { speed, from: bowX, to };
  // a slur longer than the whole bow has to be played with a slower one
  const slower = Math.min(1, (2 * BOW_LIMIT) / strokeTravel(seconds, planned));
  const travel = strokeTravel(seconds, planned * slower);
  const from = (-dir * travel) / 2;
  return { speed: planned * slower, from, to: from + dir * travel };
}

export interface Event {
  bar: number;
  beat: number;
  tick: number; // position in the whole performance
  item: Item;
  start?: "upbeat" | "bar"; // the first note of a section, or of the bars chosen
}

/** Bars in playing order, with repeats and the bar range applied: the first
 * voice, and the notes of the others. */
function unfold(score: Score, opts: PlanOptions): { events: Event[]; extra: Event[] } {
  const full = barLength(score);
  const [from, to] = opts.bars ?? [1, Infinity];
  const events: Event[] = [];
  const extra: Event[] = [];
  let tick = 0;
  for (const s of score.sections) {
    const passes = opts.repeats && s.repeat ? 2 : 1;
    for (let pass = 0; pass < passes; pass++) {
      let first = true;
      for (const b of s.bars) {
        const n = b.upbeat ? b.number + 1 : b.number; // an upbeat goes with what follows
        if (n < from || n > to || (b.firstEnding && pass === passes - 1)) continue;
        const length = b.items.reduce((sum, it) => sum + it.length, 0);
        let at = b.upbeat ? full - length : 0;
        for (const voice of b.voices ?? []) {
          let into = 0;
          for (const item of voice) {
            if (item.pitches.length) extra.push({ bar: b.number, beat: 1 + ((at + into) * 4) / WHOLE, tick: tick + into, item });
            into += item.length;
          }
        }
        for (const item of b.items) {
          events.push({ bar: b.number, beat: 1 + (at * 4) / WHOLE, tick, item, start: first ? (b.upbeat ? "upbeat" : "bar") : undefined });
          first = false;
          at += item.length;
          tick += item.length;
        }
      }
    }
  }
  if (!events.length) throw new Error("no bars in that range");
  return { events, extra };
}

interface Voice {
  event: Event;
  pitch: Pitch;
  slurred: boolean;
  rolled: boolean;
  offset: number; // seconds into the event (broken chords)
  roll: number; // seconds each lower chord note gets
}

/** The cheapest string for every note (dynamic programming over strings). */
export function chooseStrings(notes: { midi: number; slurred: boolean; chordUp: boolean; avoidOpen?: boolean }[]): number[] {
  const best: { cost: number; from: number }[][] = [];
  notes.forEach((n, i) => {
    best.push(
      OPEN_MIDI.map((open, s) => {
        const semis = n.midi - open;
        if (semis < 0 || semis > MAX_STOP) return { cost: Infinity, from: -1 };
        const own = semis === 0 && n.avoidOpen ? COST.falseOpen : semis < 7 ? 0 : semis === 7 ? COST.fourthFinger : COST.shift + (semis - 8) * COST.shiftStep;
        if (i === 0) return { cost: own, from: -1 };
        let pick = { cost: Infinity, from: -1 };
        best[i - 1].forEach((p, from) => {
          if (n.chordUp && from >= s) return; // chord notes need rising strings
          const cost = p.cost + own + Math.abs(s - from) * (n.slurred ? COST.slurredCrossing : COST.crossing);
          if (cost < pick.cost) pick = { cost, from };
        });
        return pick;
      })
    );
  });
  const out: number[] = [];
  let s = last(best)!.reduce((a, b, i, all) => (b.cost < all[a].cost ? i : a), 0);
  for (let i = notes.length - 1; i >= 0; i--) {
    if (best[i][s].cost === Infinity) throw new Error("a note or chord cannot be fingered");
    out.unshift(s);
    s = best[i][s].from;
  }
  return out;
}

export function planPerformance(score: Score, opts: PlanOptions = {}): Plan {
  const tempo = opts.tempo ?? Number(score.meta.tempo ?? 60);
  const [tonic, named] = (score.meta.key ?? "").split(" "); // "D minor"
  const mode = named === "major" || named === "minor" ? named : undefined;
  const tuning = opts.tuning ?? (mode ? "anchored-key" : "pythagorean");
  const chords = opts.chords ?? (score.meta.chords === "held" ? "held" : "broken");
  const { events, extra } = unfold(score, opts);
  if (chords === "broken" && (extra.length || events.some((e) => e.item.tied))) {
    throw new Error("this score has voices or ties that need its chords held");
  }
  const compromises: string[] = [];

  // --- time: constant, but for the last bar of the piece
  const quarter = WHOLE / 4;
  const total = last(events)!.tick + last(events)!.item.length;
  const lastBar = last(last(score.sections)!.bars)!.number;
  const slowFrom =
    last(events)!.bar === lastBar
      ? [...events].reverse().find((e) => e.bar === lastBar && e.beat === 1)?.tick
      : undefined;
  const seconds = (tick: number): number => {
    let quarters = tick / quarter;
    if (slowFrom !== undefined) {
      FINAL_SLOWING.forEach((stretch, i) => {
        const into = tick / quarter - (slowFrom / quarter + i);
        quarters += (stretch - 1) * Math.min(1, Math.max(0, into));
      });
    }
    return (quarters * 60) / tempo;
  };

  const target = (p: Pitch, string: number): number => noteFrequency(p, tuning, { string, tonic, mode });
  /** Is the open string too far from where the tuning puts this note? */
  const avoidOpen = (p: Pitch, open: number): boolean =>
    Math.abs(1200 * Math.log2(target(p, open) / OPEN_FREQ[open])) > FALSE_OPEN_CENTS;

  if (chords === "held") {
    const held = planHeld(events, extra, seconds, (p, string) => ({ freq: target(p, string), avoidOpen: avoidOpen(p, string) }), opts.together);
    return { ...held, duration: seconds(total), tuning, tempo, chords };
  }

  // --- which notes sound, with chords broken and slurs resolved
  const voices: Voice[] = [];
  let inSlur = false;
  for (const event of events) {
    const { item } = event;
    const where = `bar ${event.bar}, beat ${+event.beat.toFixed(2)}`;
    const names = item.pitches.map(pitchName);
    const pitches = item.pitches.filter((_, i) => names.indexOf(names[i]) === i);
    if (pitches.length < item.pitches.length) {
      compromises.push(`${where}: unison ${names[0]} (two strings in the score) played on one string`);
    }
    if (pitches.length > 1) {
      compromises.push(`${where}: chord ${names.join(" ")} broken upward, ${last(names)} held`);
    }
    // a bar range can cut a slur open: what is left of it ends there
    if (event.start) inSlur = false;
    const joined = inSlur;
    pitches.sort((a, b) => midi(a) - midi(b));
    // the held note gets at least half of a short chord
    const written = seconds(event.tick + item.length) - seconds(event.tick);
    const roll = Math.min(ROLL_S, written / 2 / Math.max(1, pitches.length - 1));
    pitches.forEach((pitch, i) => {
      voices.push({
        event,
        pitch,
        slurred: joined || i > 0,
        rolled: i < pitches.length - 1,
        offset: i * roll,
        roll,
      });
    });
    if (item.slurEnd) inSlur = false;
    if (item.slurStart) inSlur = true;
  }

  const strings = chooseStrings(
    voices.map((v, i) => {
      const open = OPEN_MIDI.indexOf(midi(v.pitch));
      return {
        midi: midi(v.pitch),
        slurred: v.slurred,
        chordUp: i > 0 && voices[i - 1].event === v.event,
        avoidOpen: open >= 0 && avoidOpen(v.pitch, open),
      };
    })
  );

  const notes = voices.map((v, i): PlannedNote => {
    const start = seconds(v.event.tick) + v.offset;
    // an open string sounds as it is tuned, whatever the temperament
    const open = midi(v.pitch) === OPEN_MIDI[strings[i]];
    const freq = open ? OPEN_FREQ[strings[i]] : target(v.pitch, strings[i]);
    return {
      bar: v.event.bar,
      beat: v.event.beat,
      name: pitchName(v.pitch),
      freq,
      string: strings[i],
      stop: open ? 0 : 1 - OPEN_FREQ[strings[i]] / freq,
      start,
      end: v.rolled ? start + v.roll : seconds(v.event.tick + v.event.item.length),
      slurred: v.slurred,
      rolled: v.rolled,
    };
  });

  // --- hands
  const actions: Action[] = [];
  let dir: -1 | 1 = 1;
  let bowX = 0;
  let retakes = 0;
  notes.forEach((n, i) => {
    const prev = notes[i - 1];
    const e = voices[i].event;
    const a: Action = { time: n.start };
    if (!prev) a.contact = CONTACT;
    if (!prev || prev.string !== n.string) a.string = n.string;
    if (!prev || prev.string !== n.string || prev.stop !== n.stop) a.stop = n.stop;
    if (!n.slurred) {
      dir = e.start ? (e.start === "upbeat" ? -1 : 1) : dir === 1 ? -1 : 1;
      let final = i;
      while (notes[final + 1]?.slurred) final++;
      const accent = ACCENT[e.beat] ?? 1;
      a.bow = dir;
      const share = shareBow(bowX, dir, notes[final].end - n.start, SPEED * accent);
      a.retake = share.from !== bowX;
      if (a.retake) retakes++;
      a.speed = share.speed;
      a.force = FORCE;
      a.bowX = share.from;
      bowX = share.to;
    }
    actions.push(a);
    const next = notes[i + 1];
    if (!next || next.start - n.end > 1e-6) actions.push({ time: n.end, bow: 0 });
  });

  return { notes, actions, duration: seconds(total), tuning, tempo, compromises, retakes, chords };
}
