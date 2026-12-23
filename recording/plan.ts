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
 * - Contact: the bow stays at the app's default contact point.
 * - Phrasing: a slightly faster bow on the downbeat and the half bar (or more
 *   of a difference, and lighter up bows, see STRESSES), a slower and lighter one where the score says p, and a small slowing over the last
 *   bar of the piece.
 * - Beats: a score can say what each beat weighs, `beats: strong strong weak`.
 * - Trills: alternate in one bow, starting on the written note, quickening, and
 *   stopping on it (see TRILL).
 * - Style: a score that says `style: baroque` also gets the conventions of that
 *   music, which would be wrong in Brahms. Steps are "on" and leaps "off": where
 *   strokes are lifted, a note with its own bow is still held if the next is a
 *   step away and either is quick, and so is a third in a quick passage mostly
 *   of steps. Trills start from the note above if the line comes down to them.
 * - Chords: broken upward from the beat, one string at a time, with the top note
 *   held. A unison is played once. Both are listed in `compromises`. With
 *   `chords: held` they are played as double stops instead: see doublestops.ts,
 *   which also bows them its own way.
 */
import { WHOLE, last, metre, midi, pitchName } from "./score";
import type { Item, Pitch, Score } from "./score";
import { KEY_ATTACK } from "../src/player/keyAttack";
import { OPEN_FREQ, noteFrequency } from "../src/intonation";
import type { Tuning } from "../src/intonation";
import { PLAYER_DEFAULTS } from "../src/state";
import { planHeld } from "./doublestops";

export interface PlanOptions {
  tempo?: number; // quarter notes a minute; default from the score
  repeats?: boolean;
  bars?: [number, number]; // inclusive
  tuning?: Tuning; // default anchored-key, or pythagorean if the score names no key
  articulation?: Articulation; // default from the score, or held
  stress?: Stress; // default from the score, or light
  /** broken: one string at a time. held: as double stops. Default from the score's
   * `chords:` line, or broken. */
  chords?: Chords;
  together?: Together; // default pure
}
export type Chords = "broken" | "held";
/** In a double stop, does a note keep its own place or go where it is pure with the other? */
export type Together = "fixed" | "pure";

/** How separate the bow strokes are, where they are not joined: the share of a stroke's last note for
 * which the bow is off the string, and the most that may be. */
export const ARTICULATIONS = {
  held: { share: 0, max: 0, what: "every note held until the next" },
  light: { share: 0.2, max: 0.06, what: "a small lift after each stroke (in a baroque score, not where a quick line moves by step)" },
  lifted: { share: 0.35, max: 0.14, what: "the same with a clear lift, longest on long notes" },
} as const;
export type Articulation = keyof typeof ARTICULATIONS;
export const isArticulation = (name: string): name is Articulation => Object.prototype.hasOwnProperty.call(ARTICULATIONS, name);

export interface PlannedNote {
  bar: number;
  beat: number; // 1-based, fractional; a dotted quarter in 12/8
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
  speed?: number; // the app's bow-speed setting; without `bow`, a change during the stroke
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
export const SPEED = PLAYER_DEFAULTS.autoBowSpeed;
export const FORCE = PLAYER_DEFAULTS.bowForce;
/** The app's default contact point (Player.bowPos). */
export const CONTACT = 0.88;
/** How much stronger the good notes are than the bad: bow speed by where in the bar
 * the stroke starts, and for an up bow on a note that is not quick. Any but plain
 * also changes the pressure by the same share. `weak` is for a beat that a score
 * marks as such (see BEATS). */
export const STRESSES = {
  plain: { downbeat: 1.08, halfBar: 1.04, beat: 1, off: 1, up: 1, weak: 0.9, what: "a slightly faster bow on the downbeat and the half bar" },
  light: { downbeat: 1.2, halfBar: 1.12, beat: 1.04, off: 0.9, up: 0.92, weak: 0.6, what: "beats stronger than what lies between, slow up bows lighter" },
  strong: { downbeat: 1.35, halfBar: 1.2, beat: 1.06, off: 0.78, up: 0.85, weak: 0.5, what: "the same, more so" },
} as const;
export type Stress = keyof typeof STRESSES;
export const isStress = (name: string): name is Stress => Object.prototype.hasOwnProperty.call(STRESSES, name);
/** A score can say what each beat of its bar weighs, as `beats: strong strong weak`
 * for a sarabande. Without that the downbeat and the half bar lead. */
const BEATS = { strong: "downbeat", medium: "halfBar", weak: "weak" } as const;
export type BeatPattern = (keyof typeof BEATS)[];

function readBeats(line: string | undefined, beats: number): BeatPattern | undefined {
  if (!line) return undefined;
  const words = line.split(/\s+/);
  const known = (w: string): w is keyof typeof BEATS => Object.prototype.hasOwnProperty.call(BEATS, w);
  if (words.length !== beats || !words.every(known)) throw new Error(`beats: needs ${beats} of ${Object.keys(BEATS).join(", ")}, not "${line}"`);
  return words;
}

/** Bow speed for a stroke that starts at `beat` (1-based), as a share of the usual. */
export function weightAt(beat: number, beats: number, stress: Stress, pattern?: BeatPattern): number {
  const weigh = STRESSES[stress];
  const whole = Number.isInteger(beat);
  if (pattern) {
    const own = weigh[BEATS[pattern[Math.floor(beat) - 1]]];
    return whole ? own : Math.min(own, weigh.off);
  }
  return weigh[beat === 1 ? "downbeat" : beat === 1 + beats / 2 ? "halfBar" : whole ? "beat" : "off"];
}

/** Where the score says p: bow speed and pressure, as a share of the usual. */
const SOFT = { speed: 0.5, force: 0.5 };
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
/** Time given to each lower note of a broken chord, if the chord is long enough. */
const ROLL_S = 0.09;
/** Extra length of the last bar's beats. */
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

/** Bowing costs. An up bow costs the strength of the beat it falls on. */
const BOWING = {
  downbeat: 1,
  halfBar: 0.6,
  beat: 0.2,
  chord: 3, // more, for a chord on an up bow
  secondUp: 1.3, // two up bows running: a stop on the string...
  secondDown: 1.6, // ...or two down bows: the arm has to go back
  hurried: 3, // more, straight after a note too short to do that in
};
const HURRIED_S = 0.15;
/** The widest step, in semitones; anything more is a leap. */
const STEP = 2;
/** Notes no longer than this (seconds) are quick, and run together by step. In a
 * passage of them where most of the intervals within
 * PASSAGE of this one are steps, a leap up to a third belongs to the line. */
const QUICK_S = 0.2;
const THIRD = 4;
const PASSAGE = 3;

/** Baroque: does the line run on from note `i` to the next, or is there a leap? */
export function runsOn(line: { midi: number; seconds: number }[], i: number): boolean {
  const interval = (k: number): number => Math.abs(line[k + 1].midi - line[k].midi);
  const isStep = (k: number): boolean => interval(k) > 0 && interval(k) <= STEP;
  if (isStep(i)) return Math.min(line[i].seconds, line[i + 1].seconds) <= QUICK_S;
  if (interval(i) === 0 || interval(i) > THIRD) return false;
  const quick = (k: number): boolean => line[k]?.seconds <= QUICK_S && line[k + 1]?.seconds <= QUICK_S;
  if (!quick(i)) return false;
  const around = Array.from({ length: 2 * PASSAGE + 1 }, (_, k) => i - PASSAGE + k).filter((k) => k !== i);
  return around.filter((k) => quick(k) && isStep(k)).length > PASSAGE;
}

/** Where the bow may go, in the app's units (its hair runs out at 1.2). */
const BOW_LIMIT = 1.1;

/** How far the app's arrow-key stroke moves the bow: 0.32 and 2.1 are
 * KEY_BOW_SPEED and KEY_BOW_XRATE in src/player/player.ts, which are not
 * exported. The player checks this against the real thing at every stroke. */
const strokeTravel = (seconds: number, speed: number): number => {
  const { rampS } = KEY_ATTACK;
  // a stroke shorter than the ramp never gets up to speed
  return (speed / SPEED) * 0.32 * 2.1 * (seconds < rampS ? seconds ** 2 / (2 * rampS) : seconds - rampS / 2);
};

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

export interface Stroke {
  strength: number; // of the beat it starts on, 0 between beats
  chord: boolean;
  after: number; // seconds: the last note before it
  start?: "upbeat" | "bar"; // the direction is given, whatever came before
}

/** Down (1) or up (-1) for every stroke: the cheapest by BOWING. */
export function chooseBowing(strokes: Stroke[]): (1 | -1)[] {
  const DIRS = [1, -1] as const;
  const best: { cost: number; from: number }[][] = [];
  strokes.forEach((s, i) => {
    best.push(
      DIRS.map((dir, d) => {
        if (s.start && (s.start === "bar") !== (dir === 1)) return { cost: Infinity, from: -1 };
        const own = dir === 1 ? 0 : s.strength + (s.chord ? BOWING.chord : 0);
        if (i === 0) return { cost: own, from: -1 };
        const again = (dir === 1 ? BOWING.secondDown : BOWING.secondUp) + (s.after < HURRIED_S ? BOWING.hurried : 0);
        const costs = best[i - 1].map((p, from) => p.cost + own + (from === d && !s.start ? again : 0));
        const from = costs[1 - d] <= costs[d] ? 1 - d : d;
        return { cost: costs[from], from };
      })
    );
  });
  const out: (1 | -1)[] = [];
  let d = strokes.length && last(best)![1].cost < last(best)![0].cost ? 1 : 0;
  for (let i = strokes.length - 1; i >= 0; i--) {
    out.unshift(DIRS[d]);
    d = best[i][d].from;
  }
  return out;
}

export interface Event {
  bar: number;
  beat: number;
  tick: number; // position in the whole performance
  item: Item;
  start?: "upbeat" | "bar"; // the first note of a section, or of the bars chosen
  soft: boolean; // under a p
  before?: number; // the top note before it in its voice (midi)
}

/** Bars in playing order, with repeats and the bar range applied: the first
 * voice, and the notes of the others. */
function unfold(score: Score, opts: PlanOptions): { events: Event[]; extra: Event[] } {
  const { bar: full, beat } = metre(score);
  const [from, to] = opts.bars ?? [1, Infinity];
  const events: Event[] = [];
  const extra: Event[] = [];
  let tick = 0;
  let soft = false;
  // the last note of the first voice, across rests, and in bars left out
  let before: number | undefined;
  const topOf = (item: Item): number | undefined => (item.pitches.length ? Math.max(...item.pitches.map(midi)) : undefined);
  for (const s of score.sections) {
    const passes = opts.repeats && s.repeat ? 2 : 1;
    for (let pass = 0; pass < passes; pass++) {
      let first = true;
      for (const b of s.bars) {
        if (b.firstEnding && pass === passes - 1) continue;
        const n = b.upbeat ? b.number + 1 : b.number; // an upbeat goes with what follows
        if (n < from || n > to) {
          for (const item of b.items) {
            if (item.dynamic) soft = item.dynamic === "p";
            before = topOf(item) ?? before;
          }
          continue;
        }
        const length = b.items.reduce((sum, it) => sum + it.length, 0);
        let at = b.upbeat ? full - length : 0;
        for (const voice of b.voices ?? []) {
          let into = 0;
          let last: number | undefined; // these voices come and go with the bar
          for (const item of voice) {
            if (item.pitches.length) extra.push({ bar: b.number, beat: 1 + (at + into) / beat, tick: tick + into, item, soft, before: last });
            last = topOf(item) ?? last;
            into += item.length;
          }
        }
        for (const item of b.items) {
          if (item.dynamic) soft = item.dynamic === "p";
          events.push({ bar: b.number, beat: 1 + at / beat, tick, item, start: first ? (b.upbeat ? "upbeat" : "bar") : undefined, soft, before });
          first = false;
          before = topOf(item) ?? before;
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
  offset: number; // seconds into the event (broken chords, trills)
  lasts?: number; // seconds, if not to the end of the written note
  until: number; // tick at which the written note ends, ties included
}

/** The next note up the scale of the key: what a trill alternates with. */
function noteAbove(p: Pitch, tonic: string | undefined, mode: string | undefined): Pitch {
  const letter = "CDEFGABC"["CDEFGAB".indexOf(p.letter) + 1];
  const fifths = tonic ? "FCGDAEB".indexOf(tonic[0]) - 1 + (tonic[1] === "b" ? -7 : tonic[1] === "#" ? 7 : 0) - (mode === "minor" ? 3 : 0) : 0;
  const alter = "FCGDAEB".indexOf(letter) < fifths ? 1 : "BEADGCF".indexOf(letter) < -fifths ? -1 : 0;
  return { letter, alter, octave: p.octave + (letter === "C" ? 1 : 0) };
}

export interface TrillNote {
  above: boolean; // the note above, not the written one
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

export const trillText = (name: string, notes: TrillNote[]): string =>
  `trill on ${name} played as ${notes.length} notes of ${notes.map((n) => Math.round(n.lasts * 1000)).join(" ")} ms`;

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
  const { style } = score.meta;
  if (style && style !== "baroque") throw new Error(`unknown style "${style}" (baroque, or none)`);
  const baroque = style === "baroque";
  const [tonic, named] = (score.meta.key ?? "").split(" "); // "D minor"
  const mode = named === "major" || named === "minor" ? named : undefined;
  const tuning = opts.tuning ?? (mode ? "anchored-key" : "pythagorean");
  const chords = opts.chords ?? (score.meta.chords === "held" ? "held" : "broken");
  const { events, extra } = unfold(score, opts);
  if (chords === "broken" && extra.length) throw new Error("this score has voices that need its chords held");
  const compromises: string[] = [];

  // --- time: constant, but for the last bar of the piece
  const quarter = WHOLE / 4;
  const { beat, beats } = metre(score);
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
        const into = tick / beat - (slowFrom / beat + i);
        quarters += (stretch - 1) * Math.min(1, Math.max(0, into)) * (beat / quarter);
      });
    }
    return (quarters * 60) / tempo;
  };

  const target = (p: Pitch, string: number): number => noteFrequency(p, tuning, { string, tonic, mode });
  /** Is the open string too far from where the tuning puts this note? */
  const avoidOpen = (p: Pitch, open: number): boolean =>
    Math.abs(1200 * Math.log2(target(p, open) / OPEN_FREQ[open])) > FALSE_OPEN_CENTS;

  const stress = opts.stress ?? score.meta.stress ?? "light";
  if (!isStress(stress)) throw new Error(`unknown stress "${stress}"`);
  const pattern = readBeats(score.meta.beats, beats);

  if (chords === "held") {
    const frequency = (p: Pitch, string: number): { freq: number; avoidOpen: boolean } => ({ freq: target(p, string), avoidOpen: avoidOpen(p, string) });
    const weights = { at: (b: number): number => weightAt(b, beats, stress, pattern) / STRESSES[stress].downbeat, beat, beats, ease: !!pattern };
    const trills = { above: (p: Pitch): Pitch => noteAbove(p, tonic, mode), baroque };
    const held = planHeld(events, extra, seconds, frequency, weights, trills, opts.together);
    const ignored = [
      events.some((e) => e.soft) && "p and f",
      (opts.articulation ?? score.meta.articulation ?? "held") !== "held" && "articulation",
    ].filter(Boolean);
    if (ignored.length) held.compromises.unshift(`not played yet with chords held: ${ignored.join(", ")}`);
    return { ...held, duration: seconds(total), tuning, tempo, chords };
  }

  // --- which notes sound, with chords broken and slurs resolved
  const voices: Voice[] = [];
  let inSlur = false;
  let tied: Voice | undefined; // still sounding
  for (const event of events) {
    const { item } = event;
    const where = `bar ${event.bar}, beat ${+event.beat.toFixed(2)}`;
    const names = item.pitches.map(pitchName);
    const unison = new Set(names).size < names.length;
    if (event.start) tied = undefined;
    const kept = tied && midi(tied.pitch); // a tie may change the spelling, C# to Db
    const pitches = item.pitches.filter((_, i) => names.indexOf(names[i]) === i && midi(item.pitches[i]) !== kept);
    if (unison) {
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
    const until = event.tick + item.length;
    if (tied) tied.until = until;
    pitches.forEach((pitch, i) => {
      voices.push({
        event,
        pitch,
        slurred: joined || i > 0,
        rolled: i < pitches.length - 1,
        offset: i * roll,
        lasts: i < pitches.length - 1 ? roll : undefined,
        until,
      });
    });
    const top = last(voices)!;
    if (item.trill) {
      voices.pop();
      const time = written - top.offset;
      const over = noteAbove(top.pitch, tonic, mode);
      const trill = trillNotes(time, trillLean(baroque, event.before, midi(top.pitch), midi(over), joined));
      trill.forEach(({ above, at, lasts }, i) => {
        const pitch = above ? over : top.pitch;
        voices.push({ ...top, pitch, slurred: top.slurred || i > 0, offset: top.offset + at, lasts: i < trill.length - 1 ? lasts : undefined });
      });
      compromises.push(`${where}: ${trillText(pitchName(top.pitch), trill)}`);
    }
    tied = item.tie ? last(voices) : undefined;
    if (item.slurEnd) inSlur = false;
    if (item.slurStart) inSlur = true;
  }

  const strings = chooseStrings(
    voices.map((v, i) => {
      const open = OPEN_MIDI.indexOf(midi(v.pitch));
      return {
        midi: midi(v.pitch),
        slurred: v.slurred,
        chordUp: i > 0 && voices[i - 1].rolled,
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
      end: v.lasts !== undefined ? start + v.lasts : seconds(v.until),
      slurred: v.slurred,
      rolled: v.rolled,
    };
  });

  // --- strokes: which way they go, and the bow's lift at their ends
  const strength = (b: number): number =>
    b === 1 ? BOWING.downbeat : b === 1 + beats / 2 ? BOWING.halfBar : Number.isInteger(b) ? BOWING.beat : 0;
  const first = notes.flatMap((n, i) => (n.slurred ? [] : [i]));
  const bowing = chooseBowing(
    first.map((i) => ({
      strength: strength(notes[i].beat),
      chord: notes[i].rolled,
      after: i ? notes[i - 1].end - notes[i - 1].start : 0,
      start: voices[i].event.start,
    }))
  );
  const articulation = opts.articulation ?? score.meta.articulation ?? "held";
  if (!isArticulation(articulation)) throw new Error(`unknown articulation "${articulation}"`);
  const { share: liftShare, max: liftMax } = ARTICULATIONS[articulation];
  const line = notes.map((n, i) => ({ midi: midi(voices[i].pitch), seconds: n.end - n.start }));
  for (const [k, i] of first.entries()) {
    if (k === 0) continue;
    const n = notes[i - 1];
    // written alone under its bow (a chord or a trill is one note), and in a line
    const alone = voices[first[k - 1]].event === voices[i - 1].event;
    if (baroque && alone && runsOn(line, i - 1)) continue;
    n.end -= Math.min(liftMax, liftShare * (n.end - n.start));
  }

  // --- hands
  const actions: Action[] = [];
  let bowX = 0;
  let stroke = 0;
  let loud = { speed: 0, force: 0 }; // the current stroke's settings, before any p
  let retakes = 0;
  notes.forEach((n, i) => {
    const prev = notes[i - 1];
    const e = voices[i].event;
    const a: Action = { time: n.start };
    if (!prev) a.contact = CONTACT;
    if (!prev || prev.string !== n.string) a.string = n.string;
    if (!prev || prev.string !== n.string || prev.stop !== n.stop) a.stop = n.stop;
    if (!n.slurred) {
      const dir = bowing[stroke++];
      let final = i;
      while (notes[final + 1]?.slurred) final++;
      const accent = weightAt(e.beat, beats, stress, pattern) * (dir === -1 && line[i].seconds > QUICK_S ? STRESSES[stress].up : 1);
      a.bow = dir;
      // a p or f during the stroke changes how much bow the rest of it takes
      const relative = (k: number): number => (voices[k].event.soft === e.soft ? 1 : e.soft ? 1 / SOFT.speed : SOFT.speed);
      let taken = notes[final].end - n.start;
      for (let k = i + 1; k <= final; k++) taken += (relative(k) - 1) * (notes[k].end - notes[k].start);
      const share = shareBow(bowX, dir, taken, SPEED * accent * (e.soft ? SOFT.speed : 1));
      a.retake = share.from !== bowX;
      if (a.retake) retakes++;
      a.speed = share.speed;
      a.force = FORCE * (e.soft ? SOFT.force : 1) * (stress === "plain" ? 1 : accent);
      loud = { speed: a.speed / (e.soft ? SOFT.speed : 1), force: a.force / (e.soft ? SOFT.force : 1) };
      a.bowX = share.from;
      bowX = share.to;
    } else if (e.soft !== voices[i - 1].event.soft) {
      a.speed = loud.speed * (e.soft ? SOFT.speed : 1);
      a.force = loud.force * (e.soft ? SOFT.force : 1);
    }
    actions.push(a);
    const next = notes[i + 1];
    if (!next || next.start - n.end > 1e-6) actions.push({ time: n.end, bow: 0 });
  });

  return { notes, actions, duration: seconds(total), tuning, tempo, compromises, retakes, chords };
}
