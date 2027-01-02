/**
 * The bow arm: which way each stroke goes, how fast and firm it is, where on its hair it
 * starts, and where it leaves the string. Nothing here depends on how many strings are
 * under the bow; doublestops.ts describes the melody (LineNote) and moves the hands.
 */
import { KEY_ATTACK } from "../src/player/keyAttack";
import { bowFor } from "../src/player/dynamics";
import { PLAYER_DEFAULTS } from "../src/state";
import type { DynamicBow } from "../src/player/dynamics";
import type { Action, Event } from "./plan";
import type { Dynamic } from "./score";
import type { InstrumentName } from "../src/instrument";
import { HAIR_M, retakeTime } from "./body";
import { acrossStrings } from "../src/bridge";
import { last } from "./score";

/** How separate the bow strokes are, where they are not joined: the share of a stroke's last note for
 * which the bow is off the string, and the most that may be. */
export const ARTICULATIONS = {
  held: { share: 0, max: 0, what: "every note held until the next" },
  light: { share: 0.2, max: 0.06, what: "a small lift after each stroke (in a baroque score, not where a quick line moves by step)" },
  lifted: { share: 0.35, max: 0.14, what: "the same with a clear lift, longest on long notes" },
} as const;

/** How the bow is shared out. A violinist heard the second in Corelli's La Folia as Kreisler has it, and preferred it in all four passages tried. */
export const BOWS = {
  plain: "down and up in turn, and each stroke as much alike as the music lets it",
  expressive: "strong beats sung out on down bows, with a breath before them, and light notes and up bows between, all with a full tone",
} as const;
export type Bow = keyof typeof BOWS;
export const isBow = (name: string): name is Bow => Object.prototype.hasOwnProperty.call(BOWS, name);
export type Articulation = keyof typeof ARTICULATIONS;
export const isArticulation = (name: string): name is Articulation => Object.prototype.hasOwnProperty.call(ARTICULATIONS, name);

/** What the hand does as the bow turns round without leaving the string: see src/player/wrist.ts.
 * A player does not read it in the score. It follows from the music (see loosenWrist); one of these
 * instead has it the same all through, to compare. */
export const WRISTS = {
  stiff: "the arm turns the bow, and each stroke starts from rest",
  elastic: "the wrist and fingers give at every turn, so that the bow swings round and the string rings on",
} as const;
export type Wrist = keyof typeof WRISTS;
export const isWrist = (name: string): name is Wrist => Object.prototype.hasOwnProperty.call(WRISTS, name);

/** Strokes as short as `stiff` (seconds) are played from the arm, with a stiff wrist, and from `loose`
 * on it gives fully. 0.08 is about the limit of a player's separate bows. Sixteenths have 0.125 in a corrente, 0.21 to 0.25 in an allemande. Onto another
 * string a very quick stroke speaks better from a stiff one, which has no time to be drawn in, and more so from or onto two at once: MODEL_NOTES "How fast can it go?" and "The violin's scratch".
 * Under a slur the bow gives there from 0.05 s on. */
const GIVES = { same: { stiff: 0.08, loose: 0.1 }, crossing: { stiff: 0.12, loose: 0.14 }, twoStrings: { stiff: 0.16, loose: 0.2 }, slurred: { stiff: 0.05, loose: 0.06 } };

/** Reaching or leaving two strings this soon after a stroke starts (seconds) is part of its attack, as is a rolled chord, however long the roll. */
const CHORD_S = 0.15;

/** The one open string that is slow to swing when a slur brings it in, and each time another: the violin's A. It is caught
 * more firmly (see CATCH in wrist.ts). The others speak well as they are, and so do the cello's. */
export const SLOW_TO_SWING: Partial<Record<InstrumentName, number>> = { violin: 2 };

/** Does this start a stroke, end one or change what is held? */
export const handsMove = ({ bow, string, stop, hold }: Action): boolean =>
  bow !== undefined || string !== undefined || stop !== undefined || hold !== undefined;

/** Marks how far the wrist gives at each turn of the bow on the string, and where the bow rolls over
 * from one string to another under a slur. At a turn the quicker of the two strokes decides, and
 * under a slur the length of the new note. Where the bow is lifted, as between detached notes, or taken back, it does not turn. */
export function loosenWrist(actions: Action[], end: number, wrist?: Wrist, instrument: InstrumentName = "violin", rolls: number[] = []): void {
  if (wrist === "stiff") return;
  const giveFor = (seconds: number, { stiff, loose }: { stiff: number; loose: number }): number => (wrist ? 1 : Math.min(1, (seconds - stiff) / (loose - stiff)));
  const strokes = actions.filter((a) => a.bow !== undefined);
  const crossings = new Map<Action, { stiff: number; loose: number }>();
  let held: number[] = []; // the strings under the bow
  for (const a of actions) {
    const now: number[] = a.hold?.map((h) => h.string) ?? (a.string === undefined ? held : [a.string]);
    if (now.some((s) => !held.includes(s))) crossings.set(a, now.length > 1 || held.length > 1 ? GIVES.twoStrings : GIVES.crossing);
    held = now;
  }
  strokes.forEach((a, i) => {
    const before = strokes[i - 1];
    if (!before || !a.bow || a.retake || a.bow !== -before.bow!) return;
    const quicker = Math.min(a.time - before.time, (strokes[i + 1]?.time ?? end) - a.time);
    const give = giveFor(quicker, crossings.get(a) ?? GIVES.same);
    if (give > 0) a.give = give;
  });
  let under: number[] = []; // the strings, whether or not the bow moves
  let bowing = false;
  let since = 0; // when this stroke started
  const moves = actions.filter(handsMove);
  moves.forEach((a, i) => {
    const from = under;
    if (a.hold) under = a.hold.map((h) => h.string);
    else if (a.string !== undefined) under = [a.string];
    if (a.bow !== undefined) [bowing, since] = [a.bow !== 0, a.time];
    else if (bowing && from.length && under.some((s) => !from.includes(s))) {
      // the bow rolls through a chord while it is still setting off
      if (from.length + under.length > 2 && (a.time - since < CHORD_S || rolls.some((t) => Math.abs(t - a.time) < 1e-6))) return;
      const give = giveFor((moves[i + 1]?.time ?? end) - a.time, GIVES.slurred);
      if (give > 0) a.give = give;
      if (a.stop === 0 && from.length === 1 && under.length === 1 && under[0] === SLOW_TO_SWING[instrument]) a.catches = true;
    }
  });
}

/** The app's default bow speed and pressure settings. */
const SPEED = PLAYER_DEFAULTS.autoBowSpeed;
const FORCE = PLAYER_DEFAULTS.bowForce;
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

export function readBeats(line: string | undefined, beats: number): BeatPattern | undefined {
  if (!line) return undefined;
  const words = line.split(/\s+/);
  const known = (w: string): w is keyof typeof BEATS => Object.prototype.hasOwnProperty.call(BEATS, w);
  if (words.length !== beats || !words.every(known)) throw new Error(`beats: needs ${beats} of ${Object.keys(BEATS).join(", ")}, not "${line}"`);
  return words;
}

/** Bow speed for a stroke that starts at `beat` (1-based), as a share of the usual. */
function weightAt(beat: number, beats: number, stress: Stress, pattern?: BeatPattern): number {
  const weigh = STRESSES[stress];
  const whole = Number.isInteger(beat);
  if (pattern) {
    const own = weigh[BEATS[pattern[Math.floor(beat) - 1]]];
    return whole ? own : Math.min(own, weigh.off);
  }
  return weigh[beat === 1 ? "downbeat" : beat === 1 + beats / 2 ? "halfBar" : whole ? "beat" : "off"];
}

/** How loud each mark is, as a share of the usual, and how that is played: see
 * src/player/dynamics.ts. A score that marks a p often marks an f only to go back to the usual, so f is that.
 * What a p is, a score can say with a `soft:` of its own. */
export const LOUDNESS: Record<Dynamic, number> = { p: 0.5, mp: 0.7, mf: 0.85, f: 1, ff: 1.5 };
/** Bowing costs. An up bow costs the strength of the beat it falls on. */
const BOWING = {
  downbeat: 1,
  halfBar: 0.6,
  beat: 0.2,
  chord: 3, // more, for a chord on an up bow
  secondUp: 1.3, // two up bows running: a stop on the string...
  secondDown: 1.6, // ...or two down bows: the arm has to go back
  breath: 0.3, // ...but in a baroque score that is a breath, if there is time for it
  hurried: 3, // more, straight after a note too short to do that in
};
const HURRIED_S = 0.15;
/** A breath needs a note this long before it (seconds): a line of quick notes runs on. */
const BREATHES_S = 0.33;
/** The widest step, in semitones; anything more is a leap. */
const STEP = 2;
/** Notes no longer than this (seconds) are quick, and run together by step. In a
 * passage of them where most of the intervals within
 * PASSAGE of this one are steps, a leap up to a third belongs to the line. */
const QUICK_S = 0.2;
const THIRD = 4;
const PASSAGE = 3;

/** Baroque: does the line run on from note `i` to the next, or is there a leap? */
function runsOn(line: { midi: number; seconds: number }[], i: number): boolean {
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
const strokeTravel = (seconds: number, speed: number, landing = 0): number => {
  const { rampS } = KEY_ATTACK;
  const already = landing * rampS;
  if (already) return strokeTravel(seconds + already, speed) - strokeTravel(already, speed);
  // a stroke shorter than the ramp never gets up to speed
  return (speed / SPEED) * 0.32 * 2.1 * (seconds < rampS ? seconds ** 2 / (2 * rampS) : seconds - rampS / 2);
};

export interface Stroke {
  strength: number; // of the beat it starts on, 0 between beats
  chord: boolean;
  after: number; // seconds: the last note before it
  start?: "upbeat" | "bar"; // the direction is given, whatever came before
  marked?: 1 | -1; // the score asks for this way
  again?: boolean; // goes on the way of the one before: staccato under a slur
}

/** Down (1) or up (-1) for every stroke: the cheapest by BOWING. */
function chooseBowing(strokes: Stroke[], breathes = false): (1 | -1)[] {
  const DIRS = [1, -1] as const;
  const best: { cost: number; from: number }[][] = [];
  strokes.forEach((s, i) => {
    best.push(
      DIRS.map((dir, d) => {
        if (s.marked) {
          if (s.marked !== dir) return { cost: Infinity, from: -1 };
        } else if (s.start && (s.start === "bar") !== (dir === 1)) return { cost: Infinity, from: -1 };
        const own = dir === 1 ? 0 : s.strength + (s.chord ? BOWING.chord : 0);
        if (i === 0) return { cost: own, from: -1 };
        if (s.again && !s.marked) return { cost: best[i - 1][d].cost, from: d };
        const down = breathes && s.strength > 0 && s.after >= BREATHES_S ? BOWING.breath : BOWING.secondDown;
        const again = (dir === 1 ? down : BOWING.secondUp) + (s.after < HURRIED_S ? BOWING.hurried : 0);
        const costs = best[i - 1].map((p, from) => p.cost + own + (from === d && !s.start && !s.marked ? again : 0));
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

/** The bow is a little slower than the app's default: at 0.28 in the model's units, not
 * 0.32. The strings sharpen as they are driven harder, not all alike, and two of them have
 * to agree. See MODEL_NOTES "Double stops". */
const BASE_SPEED = 0.875;
/** The strongest beats' speed. Stress only lightens the others from there: any faster
 * and the strings would no longer be in tune with each other. Pressure follows speed. */
const STRONGEST = 1.08;

/** What the bowing needs to know of the piece and the way it is played. */
export interface BowStyle {
  stress: Stress;
  articulation: Articulation;
  /** The strong beats are then sung out on down bows, and the bow is taken back for them. */
  expressive: boolean;
  /** Conventions of the left hand, and the lean on quick basses. */
  baroque: boolean;
  seconds: (tick: number) => number;
  /** Every mark and how loud it is (see LOUDNESS), whether or not a note starts there. */
  dynamics: { tick: number; loud: number }[];
  /** How much of its bow each note gets from each time on, so that none sticks out: see evenOut. */
  shares?: { time: number; share: number }[];
  /** How far the bow evens out the notes that bloom and the dull ones (see evenLine). */
  even?: number;
  /** How gently the loud notes start (see letIn). */
  gentle?: number;
  /** How much shape a long bow has (see SHAPE). */
  shape?: number;
  /** How freely the bow is drawn (see DRAW). */
  draw?: number;
  /** How much passages of string crossings keep to their own place on the hair (see PLACES.crossings). */
  crossings?: number;
  /** How long the bow stays on a string that it rolls off under a slur: 1 as usual, 0 not at all. */
  rolls?: number;
  instrument?: InstrumentName;
  /** Only to find where the bow is taken back: the music makes room for that, and then it is planned again in full. */
  sketch?: boolean;
  /** How each note comes out with the bow drawn in this way, for the plan to be judged by. Without it a stroke is judged by its hair and its time alone. */
  hears?: (places: BowPlace[], ends: number[]) => Sounding[][];
}

/** A note as it comes out: how loud (dB, only good for comparing). */
export interface Sounding {
  time: number;
  seconds: number;
  level: number;
  /** A small note on the way to another: it is neither the line nor what a bow is judged by. */
  passing?: boolean;
}

/** A note of the melody: of two at once, the one that leads. */
export interface LineNote {
  midi: number;
  start: number; // seconds
  end: number; // before any lift
  slurred: boolean;
  chord: boolean; // a rolled one starts here, or one that is written out in small notes
  again?: boolean; // a new start in the same bow
  event: Event;
}

export interface BowStroke {
  /** One note next to a slur that goes the other way: it wins its hair back. */
  wins?: boolean;
  /** One note off the beat next to a longer slur: it is played lightly, wherever the bow is (see LIGHT). */
  light?: number;
  /** Seconds, before a retake cuts it short: it is drawn at the speed of a stroke this long. */
  whole?: number;
  notes: LineNote[];
  dir: 1 | -1;
  /** Is the bow lifted after it, where strokes are lifted at all? */
  apart: boolean;
  staccato: boolean; // its last note is
  /** Seconds that the shortest note under it lasts, whichever voice has it. */
  quickest?: number;
  /** The share of it with two strings sounding. */
  paired?: number;
  /** The share of it on the lower two strings. */
  low?: number;
  /** It starts on two strings at once. */
  onTwo?: boolean;
  /** How much the music around it goes quickly from string to string, 0 to 1 (see crossingsAround). */
  crosses?: number;
  /** When the notes under it start, whichever voice has them. */
  starts?: number[];
  /** How far the line goes after it, in semitones, up or down; nowhere if it rests. */
  leads?: number;
  /** What happens under it: a finger moves, or it comes to a string that it was not on. */
  slur?: "finger" | "string";
}

/** A crossing with less than this (seconds) from the middle of one stay to the middle of the next is quick. A passage is what is heard within `around` of a stroke. */
const CROSSES = { quick: 0.25, around: 1 };
/** For each stroke, the share of the notes around it that come by a quick crossing, twice over: every other note is as many as there are in a figure that goes to and fro. `held` are the strings under the bow at each `time`, in order. */
export function crossingsAround(held: { time: number; strings: number[] }[], strokes: { from: number; to: number }[]): number[] {
  const stays: { time: number; across: number }[] = [];
  for (const { time, strings } of held) {
    const across = acrossStrings(Math.min(...strings), Math.max(...strings));
    if (stays[stays.length - 1]?.across !== across) stays.push({ time, across });
  }
  const quick = stays.flatMap(({ time }, i) => (i && ((stays[i + 1]?.time ?? Infinity) - stays[i - 1].time) / 2 < CROSSES.quick ? [time] : []));
  const within = (times: number[], from: number, to: number): number => times.filter((t) => t > from && t < to).length;
  const all = held.map(({ time }) => time);
  return strokes.map(({ from, to }) => {
    const [a, b] = [from - CROSSES.around, to + CROSSES.around];
    return Math.min(1, (2 * within(quick, a, b)) / Math.max(1, within(all, a, b)));
  });
}

/** In an uneven rhythm, such as dotted notes, one note has at least so many times the length of the next. */
const UNEVEN = 2;
/** A figure is heard as going on until it has been away for more than so many bars. */
const FIGURE_BARS = 1;
/** An uneven rhythm that keeps coming back is articulated the same way each time: lifted or joined as most of it is, where note by note it would be joined
 * when it happens to move by step. "The player would compensate by making the articulation of everything else match." Notes of even length are left to the line. */
function matchFigures(strokes: BowStroke[]): void {
  const figures = new Map<string, { bar: number; of: BowStroke[] }[]>();
  strokes.slice(0, -1).forEach((stroke, k) => {
    const next = strokes[k + 1];
    if (stroke.notes.length > 1 || next.notes.length > 1 || stroke.staccato) return;
    const [a, b] = [stroke, next].map(({ notes: [{ event }] }) => event);
    const [long, short] = [Math.max(a.item.length, b.item.length), Math.min(a.item.length, b.item.length)];
    if (long < UNEVEN * short || a.tick + a.item.length !== b.tick || a.item.tenuto) return;
    const key = `${a.item.length} ${b.item.length} ${(a.beat % 1).toFixed(3)}`;
    const runs = figures.get(key) ?? [];
    figures.set(key, runs);
    const run = last(runs);
    if (run && a.bar - run.bar <= FIGURE_BARS + 1) {
      run.bar = a.bar;
      run.of.push(stroke);
    } else runs.push({ bar: a.bar, of: [stroke] });
  });
  for (const { of } of [...figures.values()].flat()) {
    const apart = 2 * of.filter((stroke) => stroke.apart).length >= of.length;
    if (of.length > 2) for (const stroke of of) stroke.apart = apart;
  }
}

/** The strokes of a line, and which way they go. */
export function lineStrokes(line: LineNote[], { expressive }: BowStyle): BowStroke[] {
  const strength = ({ beat: b, beats }: Event): number =>
    b === 1 ? BOWING.downbeat : b === 1 + beats / 2 ? BOWING.halfBar : Number.isInteger(b) ? BOWING.beat : 0;
  const first = line.flatMap((n, i) => (n.slurred ? [] : [i]));
  const timed = line.map((n) => ({ midi: n.midi, seconds: n.end - n.start }));
  const dirs = chooseBowing(
    first.map((i) => ({
      strength: strength(line[i].event),
      chord: line[i].chord,
      after: i ? timed[i - 1].seconds : 0,
      start: line[i].event.start,
      marked: line[i].event.item.bow,
      again: line[i].again,
    })),
    expressive
  );
  const strokes = first.map((i, k): BowStroke => {
    const next = first[k + 1] ?? line.length;
    // written alone under its bow (a chord, of one voice or two, or a trill is one note), and in a line
    const alone = line[i].event.tick === line[next - 1].event.tick;
    const { staccato = false, tenuto = false } = line[next - 1].event.item;
    const end = line[next - 1];
    const leads = line[next] && line[next].start - end.end < REST_S ? { leads: line[next].midi - end.midi } : {};
    return { ...leads, notes: line.slice(i, next), dir: dirs[k], staccato, apart: staccato || (!tenuto && next < line.length && !(expressive && alone && runsOn(timed, next - 1))) };
  });
  if (expressive) matchFigures(strokes);
  return strokes;
}

/** How long the bow is off the string after a stroke whose last note has `seconds`. */
export const liftAfter = (seconds: number, articulation: Articulation): number =>
  Math.min(ARTICULATIONS[articulation].max, ARTICULATIONS[articulation].share * seconds);

/** A staccato note loses half its length, but this much of it always sounds. */
const STACCATO = { share: 0.5, max: 0.2, sounds: 0.09 };
export const staccatoLift = (seconds: number): number =>
  Math.max(0, Math.min(STACCATO.share * seconds, STACCATO.max, seconds - STACCATO.sounds));

/** A stroke held into a weaker beat eases off to that beat's weight over this time. */
const EASE_S = 0.3;
const EASE_STEPS = 6;

/** Where a stroke that ends at `end` gives way to weaker beats, as the score weighs
 * them: its weight from each time on, as a share of what it starts with. */
function easing({ notes: [{ start, event }] }: BowStroke, end: number, { stress, seconds }: BowStyle): { time: number; weight: number }[] {
  const eased: { time: number; weight: number }[] = [];
  const { pattern, beats, beatTicks: beat } = event;
  if (!pattern) return eased;
  const at = (b: number): number => weightAt(b, beats, stress, pattern);
  const own = at(event.beat);
  const barAt = event.tick - (event.beat - 1) * beat;
  let weight = own;
  for (let b = Math.floor(event.beat) + 1; b <= beats; b++) {
    const onBeat = seconds(barAt + (b - 1) * beat);
    if (onBeat >= end - 0.05) break;
    const to = Math.min(weight, at(b));
    const over = Math.min(EASE_S, (onBeat - start) / 2);
    for (let k = 1; k <= EASE_STEPS && to < weight; k++) {
      eased.push({ time: onBeat - over + (over * k) / EASE_STEPS, weight: (weight + ((to - weight) * k) / EASE_STEPS) / own });
    }
    weight = to;
  }
  return eased;
}

/** Is it accented in the score, if only after its grace notes? */
const isAccented = ({ notes }: BowStroke): boolean => notes.some((n) => n.event.item.accent && n.event.beat === notes[0].event.beat);

/** The weight of the beat a stroke starts on, as a share of a downbeat's, less for a slow up bow. */
function strokeWeight(stroke: BowStroke, stress: Stress): number {
  const { notes: [first], dir } = stroke;
  const slow = first.end - first.start > QUICK_S;
  return isAccented(stroke) ? 1 : (weightAt(first.event.beat, first.event.beats, stress, first.event.pattern) / STRESSES[stress].downbeat) * (dir === -1 && slow ? STRESSES[stress].up : 1);
}

/** A note on a new string under a slur may come out this much louder (dB) than the one before... */
const STICKS_OUT_DB = 1.5;
/** ...and a new bow this much, where its beat is a stronger one. The bow change is an accent in itself. */
const ACCENT_DB = 4;
/** ...but it keeps at least this much of its stress. */
const MOST_GIVEN_UP = 0.5;
/** Notes shorter than this (seconds), as in a trill, go by too fast to be weighed one by one. */
const WEIGHED_S = 0.12;
/** Up to this long they have not the time to come out in full, so less is made up for. */
const BLOOMS_S = 0.3;
/** The least of its bow that a note gets, with both of these: with less it might not speak. */
const LEAST_SHARE = 0.5;

/** Beyond that, a player can even out the whole line: a note that comes out louder than most gets less bow, and a dull one more, up to so much (dB).
 * Players aim for an even line, though none gets all of the way. */
const EVENED = { less: -6, more: 3 };

/** The longer a note, up to WEIGHED_S, the more of this it gets. From here (seconds) on: at one limit for all, a slightly slower tempo changed a whole piece. */
const NOTICED_S = 0.08;

/** How much more bow (dB) each note gets for that, in order: `even` is 0 for none, and 1 for as much as it takes. Notes
 * that are too short to be weighed go as the one before under the same bow; one that has a bow of its own (`turns`) is left alone. A very `high` one is soft by nature, and gets no more for it: with a faster bow it hisses. */
export function evenLine(notes: { seconds: number; level?: number; turns?: boolean; high?: boolean }[], even: number): number[] {
  const weighs = (seconds: number): number => Math.max(0, Math.min(1, (seconds - NOTICED_S) / (WEIGHED_S - NOTICED_S)));
  const weighed = notes.filter((n) => n.level !== undefined);
  const time = weighed.reduce((sum, n) => sum + weighs(n.seconds) * n.seconds, 0);
  const usual = time && weighed.reduce((sum, n) => sum + weighs(n.seconds) * n.seconds * n.level!, 0) / time;
  let own = 0;
  return notes.map(({ seconds, level, turns, high }) => {
    if (level === undefined || turns) own = 0;
    if (level !== undefined) own += weighs(seconds) * (Math.max(EVENED.less, Math.min(high ? 0 : EVENED.more, even * (usual - level))) - own);
    return own;
  });
}

/**
 * A violinist hears a note bloom, and gives it less bow. `level` is how loud each note under a stroke
 * would come out with the same bow (dB), and undefined for two at once.
 * - Where a slur goes over to another string, the new note does not stick out, and nor do those that follow on it.
 * - Accents do not add up: a stronger beat has less stress if the bow turns there (`joined`)
 *   and the note is a louder one anyway.
 * An accent in the score is meant, and stays.
 * `own` is what each note gets already (dB), from evenLine; `level` is with that. Where a slur goes over to another string it
 * does not lighten the note as well: an open string that is brought in so lightly may not get going.
 */
export function evenOut(strokes: BowStroke[], ends: number[], under: { time: number; seconds: number; string: number; level?: number; own?: number }[][], joined: boolean[], style: BowStyle): { time: number; share: number }[] {
  const shares: { time: number; share: number }[] = [];
  const db = (ratio: number): number => 20 * Math.log10(ratio);
  let before: { string: number; level?: number; weight: number } | undefined; // as heard, and of its stroke
  let around: number | undefined; // how loud the last stroke was that is not light, all in all
  strokes.forEach((stroke, k) => {
    const weight = strokeWeight(stroke, style.stress);
    let open = 1;
    if (before && joined[k] && !isAccented(stroke) && weight > before.weight) {
      const stressed = db(weight / before.weight);
      const [first] = under[k];
      const own = first?.level !== undefined && before.level !== undefined ? first.level - before.level : 0;
      open = Math.max(LEAST_SHARE, 10 ** (Math.max(-stressed * MOST_GIVEN_UP, Math.min(0, ACCENT_DB - stressed - own)) / 20));
    }
    let share = 1;
    let string: number | undefined;
    let heard: number | undefined;
    under[k].forEach((given, i) => {
      const n = i && given.string !== string && given.own && given.own < 0 ? { ...given, own: 0, level: given.level! - given.own } : given;
      if (i && n.seconds >= WEIGHED_S && (share < 1 || n.string !== string)) {
        const meant = stroke.notes.some((m) => m.event.item.accent && Math.abs(m.start - n.time) < 1e-6);
        const louder = !meant && n.level !== undefined && heard !== undefined ? n.level - heard : 0;
        share = Math.max(LEAST_SHARE / open, 10 ** ((Math.min(1, n.seconds / BLOOMS_S) * Math.min(0, STICKS_OUT_DB - louder)) / 20));
      }
      string = n.string;
      heard = n.level === undefined ? undefined : n.level + db(share);
      shares.push({ time: n.time, share: n.own ? Math.max(LEAST_SHARE, open * share * 10 ** (n.own / 20)) : open * share });
    });
    const eased = last(easing(stroke, ends[k], style))?.weight ?? 1;
    before = { string: string ?? -1, level: heard, weight: weight * open * eased };
    const own = shares.slice(shares.length - under[k].length);
    const levels = under[k].flatMap((n, i) => (n.level === undefined ? [] : [n.level - (n.own ?? 0) + db(own[i].share)]));
    if (stroke.light) {
      for (const s of own) s.share = Math.min(1, s.share);
      if (joined[k] && around !== undefined && levels.length === 1 && own.length === 1) {
        const over = under[k][0].level! - (under[k][0].own ?? 0) + db(own[0].share * weight * LIGHT.bow ** stroke.light) - (around - LIGHT.under * stroke.light);
        if (over > 0) own[0].share = Math.max(LIGHT.least, own[0].share * 10 ** (-over / 20));
      }
    } else around = levels.length ? levels.reduce((a, b) => a + b, 0) / levels.length + db(weight) + db(eased) / 2 : undefined;
  });
  return shares;
}

/** The bass of a broken chord carries it. Where it goes by quickly, in under `quick` seconds, the note after it is taken for the beat, so the first note of a slur on a beat gets so much more bow (dB) if the line leaps up from it by this much
 * (semitones) or more. A slower one is heard anyway, and accents do not add up. */
const BASS = { more: 2.5, leap: 5, quick: 0.3 };
export function leanOnBass(strokes: BowStroke[], under: { freq: number; rolled?: boolean }[][], heard: { seconds: number; level?: number; own?: number }[][]): void {
  strokes.forEach(({ notes: [{ event }] }, k) => {
    const [bass, next] = under[k];
    const own = heard[k][0];
    if (!next || bass.rolled || own.level === undefined || own.seconds > BASS.quick || !Number.isInteger(event.beat) || 12 * Math.log2(next.freq / bass.freq) < BASS.leap - 0.5) return;
    own.own = (own.own ?? 0) + BASS.more;
    own.level += BASS.more;
  });
}

/** A note counts as loud from so many dB over the usual one on, and wholly so from there. */
const LOUD_DB = { from: -1, to: 2 };
/** The first note itself needs this long (seconds), not only the stroke: the first of a trill would be over before the bow has its speed. */
const LET_IN_S = { from: 0.12, to: 0.2 };
/** The cello's open C swings so slowly that, let in more gently than this, it now and then starts an octave high. */
const OPEN_C = 0.25;

/** The cello's thick C string needs at least this much weight for the speed of the bow to start on the right note (the app's settings; some 2 is usual). */
const LEAST_WEIGHT = 1.75;
/** ...until it swings (seconds). */
const SWINGS_S = 0.12;

/** A soft low note on a cello starts with some weight, and lightens at the next change of its bow. */
export function firmlyInto(actions: Action[], strokes: BowStroke[], under: { time: number; string: number }[][], instrument: InstrumentName): void {
  if (instrument !== "cello") return;
  strokes.forEach((_, k) => {
    const [first] = under[k];
    const a = first?.string === 0 ? actions.find((x) => x.bow && Math.abs(x.time - first.time) < 1e-6) : undefined;
    if (!a?.speed || !a.force || a.force >= LEAST_WEIGHT * a.speed) return;
    const force = a.force;
    a.force = LEAST_WEIGHT * a.speed;
    // a bow that does not change by itself lightens once the string swings
    const next = actions.find((x) => x.time > a.time + 1e-6 && (x.speed !== undefined || x.bow !== undefined));
    if (next && next.time - a.time > 2 * SWINGS_S) actions.push({ time: a.time + SWINGS_S, speed: a.speed, force });
  });
  actions.sort((a, b) => a.time - b.time);
}

/** The most gently that a string lets itself be brought in. */
export const mostGentle = (instrument: InstrumentName, string: number, stop: number): number => (instrument === "cello" && string === 0 && stop === 0 ? OPEN_C : 1);

/** A loud note with a brisk attack sounds abrasive, so the player lets it in more gently: marks how much so on each stroke
 * in `actions`, but no more than each note's `most`. How loud a note is comes from the instrument and the bow together. An accent in the score is meant, and keeps its bite. */
export function letIn(actions: Action[], strokes: BowStroke[], under: { time: number; seconds: number; level?: number; own?: number; most?: number }[][], gentle: number): void {
  const starts = strokes.flatMap((stroke, k) => {
    const [first] = under[k];
    const a = actions.find((x) => x.bow && first && Math.abs(x.time - first.time) < 1e-6);
    if (!a?.speed || first.level === undefined || stroke.notes[0].event.item.accent) return [];
    const time = Math.max(0, Math.min(1, (first.seconds - LET_IN_S.from) / (LET_IN_S.to - LET_IN_S.from)));
    return [{ a, time, most: first.most ?? 1, heard: first.level - (first.own ?? 0) + 20 * Math.log10(a.speed) }];
  });
  const usual = starts.reduce((sum, { heard }) => sum + heard, 0) / starts.length;
  for (const { a, time, most, heard } of starts) {
    const share = Math.min(most, gentle * time * smooth((heard - usual - LOUD_DB.from) / (LOUD_DB.to - LOUD_DB.from)));
    if (share > 0) a.gentle = Math.max(share, a.gentle ?? 0);
  }
}

/** A bow that is drawn freely, with `draw` 1:
 * - *Quick strokes are a little faster.* Speed and weight grow together,
 *   by the `power` of how much shorter than `long` (seconds) a stroke is, down to `least`.
 * - *A single note that wins back the hair of a slur is fast and light*: up to `free` (of e) faster costs little, but not more, as a faster bow is a louder one. It gets nothing for being quick by `power`, only by FULL.
 * - A violin's bow can bear `firm` times the weight in all; a cello's is as heavy as its strings take; neither more than it `bears`. And on a cello the weight always
 *   went with the speed: with less, a string slips to its octave. How much bow and weight each stroke has is in FULL, and where on its hair in PLACES. */
const DRAW = {
  power: 0.1, long: 0.8, least: 0.12,
  free: 0.45,
  firm: { violin: 1.5, cello: 1 }, bears: { violin: 2.2, cello: 1.1 },
};
/** Where on the hair (0 the heel, 1 the point) a stroke is best played, by its middle. All of it as a violinist described it. */
const PLACES = {
  balance: 1 / 3, // the bow balances there: ordinary playing, and whatever bounces
  smooth: 0.62, // quick joined strokes: easily led, and it will not bounce
  heel: 0.12, // heavy attacks
  crossings: 2 / 3, // many quick string crossings: "it feels easier there". The hand goes further than at the heel, but the hair gives, and the bow does not bounce by accident
  brisk: 0.3, broad: 0.45, // seconds: a quick stroke, and one with time to travel
  softer: 0.12, // further out for each halving of the loudness
  holds: 6, travels: 0.6, // how much it matters, to a quick stroke and to a broad one
  near: 0.7, end: 200, // of the half bow: past this, towards either end, a stroke is better not to stop, and how much that matters
};
/** The same in the app's units. */
const onHair = (share: number): number => (2 * share - 1) * BOW_LIMIT;
/** From 0 for a quick stroke to 1 for one that has time to travel. */
const roomy = (seconds: number): number => Math.max(0, Math.min(1, (seconds - PLACES.brisk) / (PLACES.broad - PLACES.brisk)));
/** Broad strokes, which travel, are at their best this far from the balance to the smooth part. */
const TRAVELS_AT = 0.4;
function bestPlace(stroke: BowStroke, seconds: number, stress: Stress): number {
  const [first] = stroke.notes;
  const loud = first.event.loud * strokeWeight(stroke, stress);
  if (loud > 1.4 && (first.chord || isAccented(stroke))) return PLACES.heel;
  const usual = stroke.staccato ? PLACES.balance : PLACES.balance + (PLACES.smooth - PLACES.balance) * Math.max(1 - roomy(seconds), TRAVELS_AT);
  const best = Math.max(0.1, Math.min(0.85, usual - PLACES.softer * Math.log2(Math.max(0.35, loud))));
  return stroke.staccato ? best : best + (PLACES.crossings - best) * (stroke.crosses ?? 0);
}
/** How much bow. A player measures it out so that slurs and separate notes go at about the same speed, which also lets the bow stay at one distance from the bridge.
 * - A stroke takes up to e ** `broad` times the bow that its loudness needs, a quick one e ** `brisk`, but no more than gives it `speed` (cm of hair a second, for a usual note, and in proportion for one that is softer, off the beat, or held back to come out even), nor than `most` of the hair.
 * - Nor more extra than a long slur next to it that has no hair to spare: a player saves bow to match. An accent or a chord may.
 * - Two strings leave the bow no room to go out, so it stays heavy, and a string that is pressed too hard for the speed swings two or three times as widely and goes sharp, each by its own amount. So a double stop has `paired` of the weight. A cello's do not: they stay within 2 cents with all of it, and were far softer than the line with less.
 * - Where there is not enough hair, it gives some of that up, at a price of `clings`, twice on a downbeat, before the bow is lifted.
 * - A faster bow goes further from the bridge, by the power `out`, up to `furthest` times as far: that keeps it from being much louder. Not in loud strokes, which belong
 *   near the bridge: `near` says how soon that ends, in doublings of the loudness.
 * - The least weight a string needs goes with speed / distance squared, so a bow that goes out plays lighter. `press` is the weight in all. Where the bow does not get out in time, `leanIn` (contact.ts) gives some back.
 * A cello needs more speed for its separate notes, or they are weaker than its slurs. */
const FULL = {
  broad: 1, brisk: { violin: 0.5, cello: 0.7 }, speed: { violin: 36, cello: 40 }, most: 0.7,
  paired: { violin: 0.65, cello: 1 }, clings: 40, out: 0.8, furthest: 1.35, near: 2, press: 1.4,
};
/** How near the bridge the bow plays. Violinists have it at 0.075 to 0.11 of the string in long notes at f, and further out, at 0.15, in quick strokes (Schoonderwaldt's thesis, fig. 2.14). So notes of `slow` seconds or more are played at this share
 * (`by`) of the distance that the quick ones have, up to `quick`, and as much more slowly: that is as loud, with the same weight.
 * Less so above the pitch `high`, and not at all from `highest` on (MIDI): on so short a string that is a few mm from the bridge, and hisses. */
const CLOSER = { by: 0.7, quick: 0.1, slow: 0.3, high: 76, highest: 81 };
/** That share for a stroke, whose quickest note lasts so many seconds. */
function closer({ notes }: BowStroke, quickest: number, draw = 0): number {
  const low = Math.max(0, Math.min(1, (CLOSER.highest - Math.max(...notes.map((n) => n.midi))) / (CLOSER.highest - CLOSER.high)));
  return CLOSER.by ** (Math.min(1, draw) * low * Math.max(0, Math.min(1, (quickest - CLOSER.quick) / (CLOSER.slow - CLOSER.quick))));
}
/** Separate strokes shorter than this (seconds) are over before the bow has its speed: they get none of the extra speed and weight at `none`, and all from `all` on. */
const UP_TO_SPEED_S = { none: 0.08, all: 0.13 };
const upToSpeed = (seconds: number): number => Math.max(0, Math.min(1, (seconds - UP_TO_SPEED_S.none) / (UP_TO_SPEED_S.all - UP_TO_SPEED_S.none)));
/** The hand holds one end of the bow. The same effort of the hand (a torque) presses the hair on the string in proportion to 1 / the distance from the hand, so by itself a down
 * bow starts firm and fades, and an up bow starts light and gathers. How much depends on where the bow is and how much of it a stroke takes. Players learn to make up
 * for most of it (`evened`), fewer in baroque playing, whose bows are also light at the point. A cellist's arm hangs on the string from above, and hides more of it:
 * as much in either style, since it was set by ear in the first Suite, which is baroque. `gripM`: from the hand to the nearest hair, `hairM` its length. The speed follows half of it (LETS_GO in wrist.ts). */
const LEVER = { gripM: 0.07, hairM: HAIR_M, evened: { violin: { modern: 0.7, baroque: 0.35 }, cello: { modern: 0.85, baroque: 0.85 } } };
/** The weight at `x` on the hair (-1.1 the heel, 1.1 the point) for the same effort, as a share of that in the middle. */
export function leverAt(x: number, baroque: boolean, instrument: InstrumentName = "violin"): number {
  const fromHand = (at: number): number => LEVER.gripM + (LEVER.hairM * (at + BOW_LIMIT)) / (2 * BOW_LIMIT);
  return (fromHand(0) / fromHand(x)) ** (1 - LEVER.evened[instrument][baroque ? "baroque" : "modern"]);
}

/** How much of the hair is on the string: the player rolls the stick between the fingers. Most of it (`usual`) for a stroke of the power `of` (its loudness and the weight of its beat, 1 for a downbeat
 * at mf), all of it for strong music, no less than `least` for light things, `gains` for each doubling. An up bow in baroque style has `up` less. With all
 * of it the bow is `nearer` the bridge by that share, and with the least not at all: so in notes of `slow` seconds or more, and always as usual in `quick` ones (with none at all for them there were 22 wrong notes a run in the 14 pieces, not 17). Those as short as `agile`
 * have the least hair, as a player tilts for quick arpeggios: with more of it the open A creaked in the Caprice's. Not on two strings, one of which then goes up an octave. Strong strokes
 * are near it anyway, and go no nearer from twice a downbeat at mf on. A string needs more weight there: the power `leans`. */
const HAIR_ON = { usual: 0.8, of: 0.7, gains: 0.25, least: 0.5, up: 0.12, nearer: 0.12, leans: 1.5, agile: 0.08, quick: 0.15, slow: 0.4 };

/** One stroke as the bow plays it, wherever on its hair. */
interface Drawn {
  speed: number; // that it opens with, before the bow is shared out
  force: number;
  distance: number; // from the bridge, as a share of the usual
  taken: number; // the bow it takes, as seconds at that speed
  loud: number; // as it is marked, less what the player holds back
  power: number; // how strong it is as music, 1 for a downbeat at mf
  changes: { time: number; power: number; speed: number; force: number; distance: number; loud: number }[]; // on the way, speed as a share of the opening one, and how loud it is marked
}

/** A bow with a shape moves on about this often, in steps too small to hear, but leaves each note this long
 * (seconds) first: each step is a frame of the player's, and one just after a finger lands changes how the finger comes down. */
const FOLLOW = { every: 0.05, lands: 0.1 };

/** A long bow is never quite even, whether it is one note or a slur: what players call its shape. In doublings of the
 * loudness, with `shape` 1:
 * - Like a sung note it opens out, by `opens`, and closes again, level at its ends and its fullest, so that bows join without a corner. All alike that would be seasick, so it depends on the music. The longer the
 *   bow, the more: none up to `from` seconds, all of it from `sung` on. A slur of several notes has a line of
 *   its own, and gets half. And it leans to where the line goes: the fullest point is later before a higher
 *   note, earlier before a lower one, by `leans` of the bow for each semitone, and earliest before a rest.
 * - The arm is heavier at the heel than at the tip, so a down bow fades and an up bow grows, by `heel` from end to
 *   end, in any bow of `drawn` seconds or more. Players learn to hide that, but not all of it. */
const SHAPE = { from: 0.5, opens: 0.75, sung: 2, leans: 0.03, most: 0.2, heel: 0.36, drawn: 1 };

/** Three slurred and one alone: the one has a third of the time to bring back the bow, so it comes out too loud, on what is mostly the lightest note of the beat.
 * Violinists play it extremely lightly, let the bow travel over several of these, and bring it back later. So: it gets this share of its `bow` and of the weight for that (`hand`), whatever ringing it lacks;
 * it lies `under` the slur before it (dB), with no less than `least` of its bow; and it is hardly `free` to be faster. Only with the expressive bow: with the plain one it made the line less even and left holes in it, and
 * a cello's notes do not speak so easily. See MODEL_NOTES "The note alone after a slur". */
const LIGHT = { bow: 0.6, hand: 0.8, under: 6, least: 0.2, free: 0.1, shorter: 0.6 };
/** Among several separate quick strokes (under `quick` seconds) the way back is shared: with more than `lone` of them in a row one is only this much of that `light`, or the ones between would have to win back all
 * of the hair, and one of them blurted out at three times the speed of the rest. And one that is this much (of e) faster than it should be costs as much as `faster` does elsewhere, since a faster bow is a louder one. Only with the expressive bow: with the plain one it brought nothing, now that the bow is planned by ear. */
const RUN = { quick: 0.33, joined: 0.1, lone: 2, light: 0.6, faster: 0.2 };
/** How many separate quick strokes in a row this one is among: 0 if it is not one. */
function runLength(strokes: BowStroke[], ends: number[], k: number): number {
  const quick = (i: number): boolean => strokes[i]?.notes.length === 1 && !strokes[i].notes[0].chord && ends[i] - strokes[i].notes[0].start < RUN.quick;
  const joined = (i: number): boolean => quick(i) && quick(i + 1) && strokes[i + 1].notes[0].start - ends[i] < RUN.joined;
  if (!quick(k)) return 0;
  let [from, to] = [k, k];
  while (joined(from - 1)) from--;
  while (joined(to)) to++;
  return to - from + 1;
}
/** How soon a bow is up to speed (seconds), in strokes of `least` or more: quicker on a `downbeat` and a `beat` than off them, a little slower in a line, and no two alike, by up to `varies`. All alike they sounded like accents. */
const SPEEDS_UP = { downbeat: 0.045, beat: 0.07, off: 0.095, line: 1.25, varies: 0.3, least: 0.14 };
/** A violinist is up to speed in this share (`over`) of that time: slower, and each note swelled into itself by 2.5 dB, where the cello's do by 1.7. So soon, the string needs its weight a little `ahead`, or it slips twice. */
const PROMPT = { over: 0.7, ahead: 1.1 };
/** From -1 to 1, the same for the same stroke. */
const chance = (k: number): number => {
  const x = Math.sin(12.9898 * (k + 1)) * 43758.5453;
  return 2 * (x - Math.floor(x)) - 1;
};
/** Finds these notes. */
export function markLight(strokes: BowStroke[], ends: number[], { draw, expressive }: BowStyle): void {
  if (!draw || !expressive) return;
  const lasts = (k: number): number => ends[k] - strokes[k].notes[0].start;
  strokes.forEach((stroke, k) => {
    const [first] = stroke.notes;
    const longer = (i: number): boolean => strokes[i]?.notes.length > 1 && strokes[i].dir !== stroke.dir && lasts(k) < LIGHT.shorter * lasts(i);
    const light = stroke.notes.length === 1 && !Number.isInteger(first.event.beat) && !first.chord && !isAccented(stroke) && !first.event.item.accent && (longer(k - 1) || longer(k + 1));
    stroke.light = !light ? 0 : runLength(strokes, ends, k) > RUN.lone ? RUN.light : 1;
  });
}

/** How loud a stroke of `lasts` seconds is, `x` of the way through it, as a share of its mean. */
export function shapeAt(x: number, { dir, notes, leads = -Infinity }: Pick<BowStroke, "dir" | "leads"> & { notes: unknown[] }, lasts: number, shape: number): number {
  const upTo = (full: number): number => Math.max(0, Math.min(1, (lasts - SHAPE.from) / (full - SHAPE.from)));
  const fullest = 0.5 + Math.max(-SHAPE.most, Math.min(SHAPE.most, SHAPE.leans * leads));
  const open = smooth(x < fullest ? x / fullest : (1 - x) / (1 - fullest)) - 0.5; // 0 on average
  const opens = SHAPE.opens * upTo(SHAPE.sung) * (notes.length > 2 ? 0.5 : 1);
  return 2 ** (shape * (opens * open + dir * SHAPE.heel * upTo(SHAPE.drawn) * (0.5 - x)));
}

/** Two strings held together are not let go below this share of the fullest that they were. Closing like a sung note, and giving way to weaker beats as well, a chord died away by 6 dB, and what came next was abruptly louder. */
const HELD_OUT = 0.75;

/** From 0 to 1 as `x` does, level at both ends. */
const smooth = (x: number): number => (1 - Math.cos(Math.PI * Math.max(0, Math.min(1, x)))) / 2;

/** How the bow is shaped under a stroke: how loud from each time on, as a share of what is written, and the weight that is left
 * as it goes on into weaker beats. That is one curve: a bow without a shape gives way just before the beat, which in the
 * middle of a long arc is a cliff, so this one does so all along, as far to each side of the beat as it reaches. */
function shapeUnder(stroke: BowStroke, end: number, style: BowStyle): { time: number; level: number; weight: number }[] | undefined {
  const { shape = 0, stress, seconds } = style;
  const { notes, starts = [] } = stroke;
  const [{ start: from, event }] = notes;
  const to = last(notes)!.end; // whatever is given up at its end
  if (!shape || to - from <= SHAPE.from + 1e-6) return undefined;
  const { pattern, beats, beatTicks: beat } = event;
  const own = weightAt(event.beat, beats, stress, pattern);
  const eases: { at: number; reach: number; share: number }[] = [];
  let weight = own;
  for (let b = Math.floor(event.beat) + 1; pattern && b <= beats; b++) {
    const at = seconds(event.tick + (b - event.beat) * beat);
    if (at >= to - 0.05) break;
    const next = Math.min(weight, weightAt(b, beats, stress, pattern));
    if (next < weight) eases.push({ at, reach: Math.min(at - from, to - at), share: next / weight });
    weight = next;
  }
  const landings = [from, ...starts.filter((t) => t > from + 1e-6 && t < to - 1e-6), to].filter((t, i, all) => !i || t > all[i - 1] + 1e-6);
  const steps = landings.slice(1).flatMap((next, i) => {
    const first = landings[i] + FOLLOW.lands;
    const count = Math.round((next - first) / FOLLOW.every);
    return [landings[i], ...Array.from({ length: Math.max(0, count) }, (_, k) => first + (k * (next - first)) / count)];
  });
  const held = (stroke.paired ?? 0) * HELD_OUT;
  let fullest = 0;
  return steps
    .map((time, i) => {
      const middle = (time + (steps[i + 1] ?? to)) / 2;
      const eased = eases.reduce((share, e) => share * e.share ** smooth((middle - e.at + e.reach) / (2 * e.reach)), 1);
      const level = shapeAt((middle - from) / (to - from), stroke, to - from, shape);
      fullest = Math.max(fullest, level * eased);
      const holds = Math.max(1, (held * fullest) / (level * eased));
      return { time, level, weight: eased * holds }; // the speed goes with the weight in proportion, and with the level only by way of bowFor
    })
    .filter((p) => p.time < end);
}

/** A cello blurts more easily than a violin, and its player is careful. A note that blooms is played lightly: what is less bow elsewhere is also less weight, further from the bridge
 * and less hair there, by the power `light`: but not on the C and the G, which need
 * their weight to speak. And a swell and a strong beat do not add up in full: of what is more than a downbeat at mf only `above` is left (in doublings), and
 * the extra bow of such strokes goes down by that to the power `bow`. */
const REIN = { light: { high: 2, low: 0.6 }, above: 0.2, bow: 1.5 };
const rein = (power: number): number => Math.max(1, power) ** (REIN.above - 1);

/** What lies between two times in a list that is in order of time. A long piece has thousands of marks and notes, and each stroke asks for its own few again and again. */
function between<T extends { time: number }>(list: T[], from: number, to: number): T[] {
  let [lo, hi] = [0, list.length];
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].time > from) hi = mid;
    else lo = mid + 1;
  }
  let end = lo;
  while (end < list.length && list[end].time < to) end++;
  return list.slice(lo, end);
}
const timed = new WeakMap<BowStyle, { time: number; loud: number }[]>();
/** The marks of a piece in seconds. */
function marksOf(style: BowStyle): { time: number; loud: number }[] {
  const known = timed.get(style);
  if (known) return known;
  const marks = style.dynamics.map(({ tick, loud }) => ({ time: style.seconds(tick), loud })).sort((a, b) => a.time - b.time);
  timed.set(style, marks);
  return marks;
}

function strokeShape(stroke: BowStroke, end: number, style: BowStyle, lighter: { time: number; light: number }[]): Drawn {
  const { stress } = style;
  const [first] = stroke.notes;
  const shares = between(style.shares ?? [], first.start - 1e-6, end - 1e-6);
  // less bow for a note that blooms is a lighter touch altogether: also further from the bridge, and with less hair
  const cello = style.instrument === "cello";
  const heard = shares[0]?.share ?? 1;
  const touch = (share: number): number => (cello ? Math.min(1, share) : 1);
  const opens = heard / touch(heard);
  const weight = strokeWeight(stroke, stress) * opens * LIGHT.bow ** (stroke.light ?? 0);

  // what changes on the way: a p or f under a slur, the shape of the bow, and weaker beats
  const marked = between(marksOf(style), first.start + 1e-6, end - 1e-6);
  const shaped = shapeUnder(stroke, end, style);
  const opening = { loud: first.event.loud, weight: shaped?.[0].weight ?? 1, light: 1, share: 1, level: shaped?.[0].level ?? 1, touch: touch(heard) };
  let now = opening;
  const lightened = lighter.filter(({ time }) => time > first.start + 1e-6 && time < end - 1e-6);
  const evened = shares.slice(1).map(({ time, share }) => ({ time, share: share / touch(share) / opens, touch: touch(share) })).filter((c, i, all) => c.share !== (all[i - 1]?.share ?? 1) || c.touch !== (all[i - 1]?.touch ?? touch(heard)));
  const changes = [...marked, ...lightened, ...evened, ...(shaped ? shaped.slice(1) : easing(stroke, end, style))]
    .sort((a, b) => a.time - b.time)
    .map(({ time, ...change }) => ({ time, ...(now = { ...now, ...change }) }));
  // the quickest note decides: the arm does not change its ways within a stroke
  const { quickest = end - first.start, slur } = stroke;
  const reined = (c: typeof now): number => {
    const light = c.touch ** (REIN.light.high + (REIN.light.low - REIN.light.high) * (stroke.low ?? 0));
    return light * (cello ? rein(weight * c.weight * c.loud * c.level * light) : 1);
  };
  const bowAt = (c: typeof now): DynamicBow => bowFor(c.loud * c.level * reined(c), quickest, slur);
  const speedAt = (c: typeof now): number => c.light * c.share * c.weight * bowAt(c).speed;
  const forceAt = (c: typeof now): number => FORCE * c.light * c.share * (stress === "plain" ? opens : weight * c.weight) * bowAt(c).pressure;
  // the bow this takes, as seconds at the opening speed
  let taken = end - first.start;
  changes.forEach((c, i) => (taken += (speedAt(c) / speedAt(opening) - 1) * ((changes[i + 1]?.time ?? end) - c.time)));
  const { whole = end - first.start } = stroke;
  const lasts = Math.max(DRAW.least, Math.min(DRAW.long, whole));
  const { draw = 0 } = style;
  const quick = stroke.wins ? 1 : (DRAW.long / lasts) ** (DRAW.power * draw * upToSpeed(whole));
  return {
    speed: SPEED * BASE_SPEED * STRONGEST * weight * quick * speedAt(opening) * closer(stroke, quickest, draw),
    force: quick * forceAt(opening),
    distance: bowAt(opening).distance,
    taken,
    loud: opening.loud * reined(opening),
    power: weight * opening.weight * opening.loud * opening.level * reined(opening),
    changes: changes.map((c) => ({ time: c.time, power: weight * c.weight * c.loud * c.level * reined(c), speed: speedAt(c) / speedAt(opening), force: quick * forceAt(c), distance: bowAt(c).distance, loud: c.loud * reined(c) })),
  };
}

/** Between one stroke and the next. */
export interface Join {
  gap: number; // seconds for which the bow is off the string anyway
  last: number; // seconds: the last thing the stroke sounds, some of which can be given up...
  tied: boolean; // ...unless something sounds on through the change of bow
}

/** Where on its hair the bow is to be, for one stroke. */
export interface BowPlace {
  from: number;
  to: number;
  retake: boolean;
  takes: number; // seconds that the arm needs for that
}

/** The prices in planning the bow. */
const PLANNING = {
  faster: 0.3, // a stroke this much (of e) faster than it should be costs 2, and more than that soon far more...
  slower: 0.2, // ...or this much slower: a light stroke soon fails to speak
  retake: 150, // the bow lifted and set down elsewhere on its hair...
  pointless: 600, // ...in a baroque score, when it is no breath: it sounds like a mistake
  lifted: 3000, // ...and more where the bow is planned by ear: no note is so uneven that it is worth that
  welcome: 1, // ...but in a rest, or where it goes down twice running
  strong: 5, // ...or for a chord on a down bow
  breath: 1.5, // the same in a baroque score, or on the half bar...
  smallBreath: 4, // ...and on another beat, unless the line runs on by step
  stopped: 6, // there, a second down bow that is not taken back
  air: 100, // a second of silence in a breath
  shorter: 8, // times the share of the last note that a retake takes away
  again: 5000, // within a staccato slur, which goes one way: only if there is no bow left
  heel: 1, // a chord on a down bow that starts at the tip, not at the heel
};
/** A retake never takes more of a note than this, and leaves this much of it (seconds). */
const GIVEN_UP = 1 / 3;
const LEFT_S = 0.15;
/** A shorter gap (seconds) is no rest, only the end of a stroke. */
const REST_S = 0.15;
/** Speeds tried for a stroke, as powers of e. */
const SPEEDS = [0, 0.02, 0.04, 0.07, 0.1, 0.14, 0.18, 0.23].flatMap((x) => (x ? [x, -x] : [x])).concat([-0.3, -0.4, -0.55, -0.7]);
/** ...and in a baroque score, a free up bow between strong beats, to get back up the hair. */
const FREE_UP = [0.3, 0.4, 0.5];
/** ...and for a bow that is drawn freely. */
const POWERS = [...SPEEDS, ...FREE_UP, 0.7, 0.9, -0.9, -1.2, -1.5];
const unevenness = (power: number, faster = PLANNING.faster): number => {
  const u = (power / (power > 0 ? faster : PLANNING.slower)) ** 2;
  return u + u ** 2;
};
/** After a retake the bow lands already moving, at this share of its speed, so that the new
 * stroke speaks sooner (faster, and it can jump an octave). A stroke slower than
 * `least`, in the app's units, is placed from rest: landing makes it weaker, not quicker. */
const LANDING = { share: { violin: 0.3, cello: 0.15 }, least: 0.13 };
/** A cello's strings are heavier and slower to answer, and its player lets the arm sink in: from the air a note has no bite (`bites`, extra weight at first), and a long one gathers
 * speed once it speaks (`gathers`, see GATHERS in wrist.ts). By ear; more of it (0.6, with less weight at first) is a sudden swell. Accents, chords and double stops have neither. A legato note gathers too, after the turn. */
const SINKS_IN = { bites: 0, gathers: 0.25 };
/** How finely the hair is divided, to compare plans and to set the bow down. */
const HAIR = { compare: 0.02, set: 0.1 };

/** How much more bow each stroke is to take than its loudness needs, in powers of e: see FULL. */
function moreBow(strokes: BowStroke[], ends: number[], joins: Join[], style: BowStyle): number[] {
  const { draw = 0, instrument = "violin", stress, shares } = style;
  if (!draw) return strokes.map(() => 0);
  const alone = strokes.map((stroke, k) => {
    const [first] = stroke.notes;
    const lasts = ends[k] - first.start;
    const { speed, taken } = strokeShape(stroke, ends[k], style, []);
    const planned = strokeTravel(taken, speed);
    const room = roomy(lasts);
    const share = between(shares ?? [], first.start - 1e-6, ends[k] - 1e-6)[0]?.share ?? 1;
    const weight = strokeWeight(stroke, stress) * share;
    const reins = instrument === "cello" ? rein(first.event.loud * weight) ** REIN.bow : 1;
    const asked = bowFor(first.event.loud, stroke.quickest ?? lasts, stroke.slur).speed * weight * reins;
    const cmPerSecond = (100 * HAIR_M * planned) / (2 * BOW_LIMIT) / lasts;
    const extra = draw * (FULL.broad * room + FULL.brisk[instrument] * (1 - room));
    const wanted = Math.min(extra, Math.log((FULL.speed[instrument] * asked * closer(stroke, stroke.quickest ?? lasts, draw)) / cmPerSecond));
    const hair = Math.log((FULL.most * 2 * BOW_LIMIT) / Math.min(planned, 2 * BOW_LIMIT));
    return { wide: Math.max(0, Math.min(wanted, hair)), short: hair < wanted };
  });
  // in a line, no stroke stands out for having hair that a long slur next to it has not
  const beside = (k: number, join: number): number => (alone[k]?.short && joins[join].gap < REST_S ? alone[k].wide : Infinity);
  const stands = (k: number): boolean => isAccented(strokes[k]) || strokes[k].notes[0].chord; // for a reason
  return alone.map(({ wide }, k) => (stands(k) ? wide : Math.min(wide, beside(k - 1, k - 1), beside(k + 1, k))));
}

/** A player hears each stroke against the line around it, and not against what it would be by itself. So the bow is planned, listened to in the mind (how fast it goes, and how loud each note comes out for that), and planned again (see EAR):
 * a stroke that is this much (`even`, of e) louder than the line within some `near` seconds costs 2, and more than that soon far more, and one that is up to `softer` costs nothing (with 0.4 a long note that shares its bow with a short one was starved for it, as in La Folia's Finale). A light note is meant to be `light` softer. What a stroke would be by itself counts only for its `own` share, but in full from `long` seconds on: a long slur needs its hair, and what comes before has to leave it some.
 * Without that the up bows that bring back the hair stood out by 6 to 8 dB, and were what a violinist marked as blurting. A slur that is drawn more slowly leaves less to bring back. That is how a line works in any style. */
const LINE = { near: 0.9, even: 0.05, softer: 0.1, light: 0.35, own: 0.3, long: 2 };

/**
 * Plans the bow ahead, over the whole piece: how much of it each stroke gets, and where it
 * is taken back. Many strokes a little faster or slower than they should be do instead
 * of a retake, and what retakes are left go where there is time for them. That comes off the end of
 * the note before, so that the beat stays where it is. In a baroque score
 * one is welcome where a chord or a strong beat goes down again after a long enough note: it is
 * a breath (see takeBreaths in timing.ts), and anywhere else a mistake. `joins` says what is between
 * each stroke and the next. Returns the new ends too.
 */
export function planBow(strokes: BowStroke[], ends: number[], joins: Join[], style: BowStyle): { places: BowPlace[]; ends: number[] } {
  strokes.forEach((stroke, k) => {
    if (style.draw && stroke.notes.length === 1 && [k - 1, k + 1].some((i) => strokes[i] && strokes[i].dir !== stroke.dir && strokes[i].notes.length > 1)) stroke.wins = true;
    stroke.whole = ends[k] - stroke.notes[0].start;
  });
  const planned = strokes.map((stroke, k) => {
    const { speed, taken } = strokeShape(stroke, ends[k], style, []);
    return strokeTravel(taken, speed);
  });
  const sizes = { planned, wides: moreBow(strokes, ends, joins, style) };
  const plan = planOnce(strokes, ends, joins, style, sizes);
  return byEar(style) ? planByEar(strokes, ends, joins, style, style.hears, plan) : plan;
}

/** Is the bow planned by ear? Not where it is not drawn freely, or the line not evened out. */
const byEar = (style: BowStyle): style is BowStyle & Required<Pick<BowStyle, "hears">> => !!style.draw && !!style.even && !!style.hears;

/** What each note will sound like once the bow is drawn (`hears`) decides, in `passes` rounds. A short stroke is faster than its hair and its time say, as it loses some of that in turning round, and the bow is not always as far from the bridge.
 * Each note is compared with those under other bows, or a long chord would be most of the line that it is held against. What is meant to be stronger may be: all of the dynamics, the stress of the beat, and with the expressive bow a share `meant` of it, since a bow change is an accent
 * in itself and light notes (LIGHT) set off the beats there (with the plain bow and so little of it, a light or a strong stress could not be told from a plain one), and `chord` (of e) for a chord. A note that is over both the line and its own stroke by more than `within` dB gets less of the bow, down to the share `least`. */
const EAR = { passes: 6, sketched: 2, meant: 0.3, chord: 0.1, within: 1, least: 0.4 };
/** Compared with its neighbours alone, a whole passage can sink in company. So the line is drawn this much (a share) towards the level that the piece had in the first plan. */
const ANCHORED = 0.3;
/** A note that is too loud costs far more than one that is too soft, so evening alone makes the whole piece timid: La Folia came out 2.5 dB softer, with half the bow in places. So each round asks all strokes for this share of what was lost since the first plan. */
const KEPT = 0.3;
/** The arm goes no faster than this to bring a soft note up to the line (the app's bow speed: some 110 cm of hair a second, three times the usual). La Folia's high D6, a sixteenth, was to have half as much again. */
const FASTEST = 1.2;
/** Notes shorter than this (seconds) are gone before one could hear that they are softer than the rest: a bow with any of them gets no more to even them out. */
const GONE_S = 0.1;
/** "Why not use the full bow? Bows are expensive", as violin teachers say: a long note sings with nearly all of it. One that rings out by itself is kept in the line by a bow further from the bridge (FULL.out), and not by one that creeps: that sounds pinched.
 * So a note of `full` seconds or more is to have this much of the `hair` at f, and less by the power `soft` of how soft it is, and one under `from` has none of that. Two strings leave the bow no room to go out, and it would only be louder. */
const SINGS = { from: 0.8, full: 1, hair: 0.95, soft: 0.5 };
function sungHair(stroke: BowStroke, lasts: number, style: BowStyle): number {
  const note = Math.min(lasts, Math.max(...stroke.notes.map((n) => n.end - n.start)));
  const long = Math.max(0, Math.min(1, (note - SINGS.from) / (SINGS.full - SINGS.from)));
  return !style.hears ? 0 : 2 * BOW_LIMIT * SINGS.hair * long * (1 - (stroke.paired ?? 0)) * Math.min(1, stroke.notes[0].event.loud) ** SINGS.soft;
}
/** That is a wish, and the ear has the last word ("rules should not 'force' anything above the player's ear"): no note is to be over the line for it by more than this (dB). As a rule for every long stroke, slurs as well, it drew three
 * sixteenths of the cello's Sarabande at four times the speed that the ear asked for, and brought in downbeats after a long slur at three times its speed. */
const OVER = 3;
const sungHairs = (strokes: BowStroke[], ends: number[], style: BowStyle): number[] => strokes.map((stroke, k) => sungHair(stroke, Math.max(0.05, ends[k] - stroke.notes[0].start), style));
/** With one bow to a note the bow goes as far back as it went, and a line between the notes of a pedal cannot go faster for long. Of what it is to have more than they, this share is asked of the speed, and the rest comes with the weight. */
const ALTERNATE = 0.6;
/** A new bow may be this much louder (dB) than the end of the one before. Of what is over that, a slur before it makes up `grows` by growing into the beat, over its last `overS` seconds, and is `firmer` as a whole, and the new bow gives up `meets`.
 * A soft slur on a weak beat may still sink: it was the sudden return that a violinist heard as blurting, more than how loud the note was. */
const INTO_BEAT = { free: 2, grows: 0.5, overS: 1.1, firmer: 0.15, meets: 0.6, most: 2, joined: 0.03 };
function planByEar(strokes: BowStroke[], ends: number[], joins: Join[], style: BowStyle, hears: NonNullable<BowStyle["hears"]>, first: { places: BowPlace[]; ends: number[] }): { places: BowPlace[]; ends: number[] } {
  let plan = first;
  const e = Math.LN10 / 20;
  const lasts = strokes.map((stroke, k) => Math.max(0.05, ends[k] - stroke.notes[0].start));
  const meant = strokes.map((stroke) => (style.expressive ? EAR.meant : 1) * Math.log(strokeWeight(stroke, style.stress)) + Math.log(stroke.notes[0].event.loud) - LINE.light * (stroke.light ?? 0));
  const broughtOut = (k: number): number => (strokes[k]?.notes.length === 1 && strokes[k].notes[0].event.broughtOut) || 0;
  strokes.forEach((_, k) => {
    const near = [k - 1, k + 1].map(broughtOut).filter((more) => more);
    if (!broughtOut(k) || !near.length) return;
    const both = (broughtOut(k) + near.reduce((sum, more) => sum + more, 0) / near.length) / 2;
    meant[k] += e * (1 - ALTERNATE) * (both - broughtOut(k));
  });
  let before: number[] | undefined;
  let usual: number | undefined;
  let usualRest: number | undefined;
  // notes that are over before they could be heard to be uneven get no more bow than they had: it threw them into the octave
  const most = strokes.map(({ quickest = Infinity }, k) =>
    Math.log(quickest < GONE_S ? Math.max(1e-3, Math.abs(first.places[k].to - first.places[k].from)) : strokeTravel(lasts[k], FASTEST)) - Math.log(lasts[k])
  );
  const sung = sungHairs(strokes, ends, style).map((hair, k) => Math.log(hair / lasts[k]));
  let kept = 0; // how much all strokes are asked for more, to stay as loud as a whole
  for (let pass = 0; pass < (style.sketch ? EAR.sketched : EAR.passes); pass++) {
    const under = hears(plan.places, plan.ends).map((notes, k) => (notes.some((n) => !n.passing) ? notes.filter((n) => !n.passing) : notes).map((n) => ({ ...n, k, middle: n.time + n.seconds / 2, level: n.level * e - meant[k] })));
    const inOrder = under.flat().sort((a, b) => a.middle - b.middle);
    const lines = new Map<(typeof inOrder)[number], number>();
    let from = 0;
    for (const n of inOrder) {
      while (inOrder[from].middle < n.middle - 3 * LINE.near) from++;
      let [sum, weights] = [0, 0];
      for (let i = from; i < inOrder.length && inOrder[i].middle < n.middle + 3 * LINE.near; i++) {
        if (inOrder[i].k === n.k) continue; // or a long one would be compared with itself
        const weight = Math.min(inOrder[i].seconds, LINE.long / 2) * Math.exp(-0.5 * ((inOrder[i].middle - n.middle) / LINE.near) ** 2);
        sum += weight * inOrder[i].level;
        weights += weight;
      }
      lines.set(n, weights > 0.01 ? sum / weights : n.level);
    }
    const overall = inOrder.reduce((sum, n) => sum + n.seconds * n.level, 0) / inOrder.reduce((sum, n) => sum + n.seconds, 0);
    usual ??= overall;
    // by those that do not sing, or what the long notes have more would be taken from the others
    const rest = inOrder.filter((n) => sung[n.k] === -Infinity);
    const level = rest.reduce((sum, n) => sum + n.seconds * n.level, 0) / Math.max(1e-6, rest.reduce((sum, n) => sum + n.seconds, 0));
    usualRest ??= level;
    kept += KEPT * (usualRest - level);
    for (const [n, line] of lines) lines.set(n, line + ANCHORED * (usual - line));
    // the speed, by its hair and its time, at which each stroke would be in line
    const inLine = under.map((own, k) => {
      const now = Math.log(Math.max(1e-3, Math.abs(plan.places[k].to - plan.places[k].from)) / lasts[k]);
      const time = own.reduce((sum, n) => sum + n.seconds, 0);
      const mean = own.reduce((sum, n) => sum + n.seconds * n.level, 0) / time;
      if (own.length > 1) {
        for (const [i, n] of own.entries()) {
          const over = Math.min(n.level - mean, n.level - lines.get(n)!) - EAR.within * e;
          if (over <= 0 || n.seconds < WEIGHED_S || own.findIndex((o) => Math.abs(o.time - n.time) < 1e-6) < i) continue;
          // two notes that start together are under one bow
          for (const s of between(style.shares ?? [], n.time - 1e-6, n.time + 1e-6)) s.share = Math.max(Math.min(s.share, EAR.least), s.share * Math.exp(-over));
        }
      }
      const wanted = own.length ? now - own.reduce((sum, n) => sum + n.seconds * (n.level - lines.get(n)!), 0) / time + (strokes[k].notes[0].chord ? EAR.chord : 0) : now;
      return before ? (wanted + before[k]) / 2 : wanted; // half way, or it goes to and fro
    });
    under.forEach((own, k) => {
      const next = under[k + 1]?.[0];
      const end = last(own);
      if (!next || !end || joins[k].gap > INTO_BEAT.joined || isAccented(strokes[k + 1])) return;
      const jump = next.level + meant[k + 1] - end.level - meant[k] - INTO_BEAT.free * e;
      if (jump <= 0) return;
      if (own.length > 1) {
        for (const n of own) {
          const near = Math.max(0, 1 - (end.time + end.seconds - n.middle) / INTO_BEAT.overS);
          for (const s of between(style.shares ?? [], n.time - 1e-6, n.time + 1e-6)) s.share = Math.min(INTO_BEAT.most, s.share * Math.exp(INTO_BEAT.grows * jump * near));
        }
        inLine[k] += INTO_BEAT.firmer * jump;
      }
      inLine[k + 1] -= INTO_BEAT.meets * jump;
    });
    before = [...inLine];
    inLine.forEach((_, k) => {
      const line = Math.min(inLine[k] + kept, most[k]);
      inLine[k] = Math.max(line, Math.min(sung[k], line + OVER * e));
    });
    const planned = strokes.map((stroke, k) => {
      const { speed, taken } = strokeShape(stroke, ends[k], style, []);
      return strokeTravel(taken, speed);
    });
    plan = planOnce(strokes, ends, joins, style, { planned, wides: moreBow(strokes, ends, joins, style) }, inLine);
  }
  return plan;
}

/** How much hair each stroke needs for its loudness, and how much more it is to have (in powers of e). */
interface Sizes {
  planned: number[];
  wides: number[];
}

/** What a stroke costs that is so far over the line, or under it, in units of LINE.even: more and more, but from `steady` on in proportion. Some notes cannot be had in line, and
 * each round by ear asks more of them. Without that limit they cost tens of thousands, where its place on the hair costs a stroke one or two and a lift 3000, and accidents decided where the bow was.
 * With 2 it is too cheap to win back the hair with a whoosh: four quick notes with 60% of it, rather than a lift. */
const STANDS_OUT = { steady: 3 };
function sticksOut(by: number, over = true): number {
  const x = Math.min(by, STANDS_OUT.steady);
  const fourth = over ? 1 : 0;
  return x ** 2 + fourth * x ** 4 + (2 * x + fourth * 4 * x ** 3) * (by - x);
}

/** `inLine`: for each stroke the speed (its logarithm) at which it would be as loud as the line around it. */
function planOnce(strokes: BowStroke[], ends: number[], joins: Join[], style: BowStyle, { planned: planneds, wides }: Sizes, inLine?: number[]): { places: BowPlace[]; ends: number[] } {
  interface Way {
    cost: number;
    from: number;
    to: number;
    retake: boolean;
    before: Way | null;
  }
  /** Of all ways to a place on the hair, the cheapest is kept. There are millions in a long piece, so none is made before it is known to be that. */
  const sungs = inLine && sungHairs(strokes, ends, style);
  const cells = 2 * Math.ceil(BOW_LIMIT / HAIR.compare) + 3;
  const none = (): (Way | undefined)[] => Array.from({ length: cells }, () => undefined);
  const cellOf = (x: number): number => Math.round(x / HAIR.compare) + (cells >> 1);
  const cheaper = (ways: (Way | undefined)[], cell: number, cost: number): boolean => cost < (ways[cell]?.cost ?? Infinity);
  const found = (ways: (Way | undefined)[]): Way[] => ways.filter((way) => way !== undefined);
  const spots = Array.from({ length: Math.round((2 * BOW_LIMIT) / HAIR.set) + 1 }, (_, i) => i * HAIR.set - BOW_LIMIT);
  const spotCells = spots.map(cellOf);
  let ways: Way[] = [];
  strokes.forEach((stroke, k) => {
    const { dir, notes: [first] } = stroke;
    const chord = dir === 1 && first.chord;
    const travel = Math.min(planneds[k], 2 * BOW_LIMIT); // a slur longer than the whole bow has to be slower

    // where it can start: where the bow is, or where it is set down
    const starts = none();
    const twice = k > 0 && dir === 1 && strokes[k - 1].dir === 1 && !first.again;
    const carriedOn = twice && style.expressive ? PLANNING.stopped : 0;
    for (const w of ways) {
      const cell = cellOf(w.to);
      if (cheaper(starts, cell, w.cost + carriedOn)) starts[cell] = { to: w.to, cost: w.cost + carriedOn, from: w.to, retake: false, before: w };
    }
    if (!k) for (const x of spots) starts[cellOf(x)] = { cost: 0, from: x, to: x, retake: true, before: null };
    else if (!joins[k - 1].tied) {
      const { gap, last: sounds } = joins[k - 1];
      const beat = first.event.beat;
      const strong = dir === 1 && first.chord && !style.expressive ? PLANNING.strong : byEar(style) ? PLANNING.lifted : style.expressive ? PLANNING.pointless : PLANNING.retake;
      const breathes = style.expressive && !first.again && dir === 1 && Number.isInteger(beat) && sounds >= BREATHES_S && (twice || first.chord);
      const leads = first.chord || beat === 1 || beat === 1 + first.event.beats / 2;
      const breath = !strokes[k - 1].apart ? PLANNING.retake : leads ? PLANNING.breath : PLANNING.smallBreath;
      const most = Math.max(0, Math.min(GIVEN_UP * sounds, sounds - LEFT_S));
      // there is often no time for any
      const inTime = breathes || Math.max(0, retakeTime(0) - gap) <= (first.again ? 0 : most);
      const place = first.again ? PLANNING.again : gap > REST_S || (twice && !(style.expressive && !breathes)) ? PLANNING.welcome : breathes ? breath : strong;
      for (const w of inTime ? ways : []) {
        for (let i = 0; i < spots.length; i++) {
          if (!cheaper(starts, spotCells[i], w.cost + place)) continue; // whatever time it takes only adds to that
          const x = spots[i];
          const takes = retakeTime(Math.abs(x - w.to) / (2 * BOW_LIMIT));
          const missing = breathes ? 0 : Math.max(0, takes - gap); // the music makes room for a breath
          if (missing > (first.again ? 0 : most)) continue;
          const cost = w.cost + place + (missing ? (PLANNING.shorter * missing) / sounds : 0) + (breathes ? PLANNING.air * Math.max(0, takes - gap) : 0);
          if (cheaper(starts, spotCells[i], cost)) starts[spotCells[i]] = { cost, from: x, to: x, retake: true, before: w };
        }
      }
    }

    const free = style.expressive && dir === -1 && first.end - first.start < BREATHES_S;
    // one note, next to a stroke that takes more hair the other way, wins it back
    const { draw = 0 } = style;
    const { wins = false } = stroke;
    const faster = wins ? PLANNING.faster + ((stroke.light ? LIGHT.free : DRAW.free) - PLANNING.faster) * draw : PLANNING.faster;
    const lasts = ends[k] - first.start;
    const room = roomy(lasts);
    const wide = wides[k];
    const spot = onHair(bestPlace(stroke, lasts, style.stress));
    const holds = PLACES.holds + (PLACES.travels - PLACES.holds) * room * (1 - (stroke.crosses ?? 0));
    const sung = inLine && sungs ? Math.min(sungs[k], Math.exp(inLine[k]) * lasts) : 0;
    const sings = sung / (2 * BOW_LIMIT * SINGS.hair); // and then the point is no place to avoid
    const misplaced = (from: number, to: number): number =>
      draw * ((stroke.light ? 0 : holds) * (((from + to) / 2 - spot) / BOW_LIMIT) ** 2 + PLACES.end * (1 - sings) * Math.max(0, Math.abs(to) / BOW_LIMIT - PLACES.near) ** 2);
    const quickest = draw && !free && !wins ? Math.max(faster, PLANNING.faster + 0.4 * room) : faster;
    const clings = FULL.clings * (first.event.beat === 1 ? 2 : 1);
    const shares = draw > 0 && style.expressive && runLength(strokes, ends, k) >= 2;
    const strain = (power: number): number => {
      if (shares && power > 0) return unevenness(power, RUN.faster);
      if (power >= 0 || !wide) return unevenness(power, quickest);
      return power > -wide ? clings * (power / wide) ** 2 : clings + unevenness(power + wide, quickest);
    };
    /** What it costs to use so much of the hair, if that makes the stroke louder than the line, or far softer. */
    const standsOut = (hair: number): number => {
      if (!inLine || (chord && !style.hears) || isAccented(stroke)) return 0;
      const over = (Math.log(hair / lasts) - inLine[k]) / LINE.even;
      return over > 0 ? sticksOut(over) : sticksOut(Math.max(0, -over - LINE.softer / LINE.even), false);
    };
    const powers = draw ? POWERS : free || wins ? [...SPEEDS, ...FREE_UP, ...(wins ? [0.7, 0.9] : [])] : SPEEDS;
    // the same wherever it starts
    const own = inLine ? LINE.own + (1 - LINE.own) * Math.max(0, Math.min(1, lasts / (LINE.long / 2) - 1)) : 1;
    const uses = powers.map((power) => {
      const hair = travel * Math.exp(power + wide);
      return { hair, cost: (power > 0 && hair < sung ? 0 : own * strain(power)) + standsOut(hair) };
    });
    // but never less than it needs: two strings under the bow are hardly to sing, and long chords were left with a tenth of the hair
    if (sung > travel) uses.push({ hair: sung, cost: standsOut(sung) });
    const slowest = travel * Math.exp(Math.max(Math.min(...SPEEDS), Math.min(...powers) + wide));
    const next = none();
    for (const s of found(starts)) {
      const heel = chord ? (PLANNING.heel * (s.from + BOW_LIMIT)) / (2 * BOW_LIMIT) : 0;
      const so = s.cost + heel;
      for (let u = 0; u < uses.length; u++) {
        const { hair, cost } = uses[u];
        const to = s.from + dir * hair;
        if (Math.abs(to) > BOW_LIMIT + 1e-9) continue;
        const cell = cellOf(to);
        if (!cheaper(next, cell, so + cost)) continue;
        const total = so + cost + misplaced(s.from, to);
        if (cheaper(next, cell, total)) next[cell] = { from: s.from, to, retake: s.retake, before: s.before, cost: total };
      }
      // or all that is left of the hair, if that is too little even so
      const left = dir * (dir * BOW_LIMIT - s.from);
      if (left > 0.02 && left < slowest) {
        const total = s.cost + heel + unevenness(Math.log(left / travel));
        const cell = cellOf(dir * BOW_LIMIT);
        if (cheaper(next, cell, total)) next[cell] = { from: s.from, to: dir * BOW_LIMIT, retake: s.retake, before: s.before, cost: total };
      }
    }
    ways = found(next);
    if (!ways.length) throw new Error(`bar ${first.event.bar}, beat ${+first.event.beat.toFixed(2)}: no bow left`);
  });
  const places: BowPlace[] = [];
  for (let w: Way | null = ways.length ? ways.reduce((a, b) => (b.cost < a.cost ? b : a)) : null; w; w = w.before) places.unshift({ from: w.from, to: w.to, retake: w.retake, takes: w.before && w.retake ? retakeTime(Math.abs(w.from - w.before.to) / (2 * BOW_LIMIT)) : 0 });

  const lifted = ends.map((end, k) => (places[k + 1]?.retake ? Math.min(end, end + joins[k].gap - places[k + 1].takes) : end));
  const sings = byEar(style) ? sungHairs(strokes, ends, style) : [];
  // a stroke cut short is not played faster for it, but for a long one that is to have the whole bow
  lifted.forEach((end, k) => {
    if (end === ends[k] || sings[k] > BOW_LIMIT) return;
    const uses = (until: number): number => {
      const { speed, taken } = strokeShape(strokes[k], until, style, []);
      return strokeTravel(taken, speed);
    };
    places[k].to = places[k].from + ((places[k].to - places[k].from) * uses(end)) / uses(ends[k]);
  });
  return { places, ends: lifted };
}

/** Without a freely drawn bow (`draw` 0), a stroke that is quicker than it should be keeps at least this share of its weight for its speed: with much less it breaks into the octave. */
const LIGHTEST = 0.85;

/**
 * Draws the strokes, each to its time in `ends`, and adds that to the hands' `actions`.
 * `lighter` says when the bow eases off and comes back, as a share of its speed and
 * pressure. `places` is the plan for the bow: a stroke that it makes quicker, to get back up the hair, has little more
 * pressure for it (LIGHTEST), or a light up bow would sound heavier than the beat before it.
 * Returns the number of retakes, and how far from the bridge the bow is meant to be from each time on.
 */
export function drawBow(
  actions: Action[],
  strokes: BowStroke[],
  ends: number[],
  style: BowStyle,
  lighter: { time: number; light: number }[],
  places: BowPlace[]
): { retakes: number; distances: BowDistance[] } {
  let retakes = 0;
  const distances: BowDistance[] = [];
  // by the microsecond, as there are thousands
  const at = new Map<number, { action: Action; i: number }>();
  const microsecond = (time: number): number => Math.floor(time * 1e6);
  const note = (action: Action, i: number): void => {
    if (!at.has(microsecond(action.time))) at.set(microsecond(action.time), { action, i });
  };
  actions.forEach(note);
  const move = (time: number, bow: Omit<Action, "time">): void => {
    const near = [-1, 0, 1].flatMap((d) => at.get(microsecond(time) + d) ?? []).filter(({ action }) => Math.abs(action.time - time) < 1e-6);
    if (near.length) Object.assign(near.reduce((a, b) => (b.i < a.i ? b : a)).action, bow);
    else {
      actions.push({ time, ...bow });
      note(last(actions)!, actions.length - 1);
    }
  };
  strokes.forEach((stroke, k) => {
    const { dir, notes: [first] } = stroke;
    const { speed: opens, force, distance, taken, loud, power, changes } = strokeShape(stroke, ends[k], style, lighter);
    const { from, to, retake } = places[k];
    const { draw = 0, instrument = "violin" } = style;
    const speedFor = (landing: number): number => (opens * Math.abs(to - from)) / strokeTravel(taken, opens, landing);
    const sets = changes.find((c) => c.time < first.start + 1e-6)?.speed ?? 1; // what its shape adds at once
    const landing = retake && k && speedFor(0) * sets >= LANDING.least ? LANDING.share[instrument] : 0;
    const speed = speedFor(landing);
    const gained = speed / opens;
    const plain = Math.max(1, LIGHTEST * gained);
    const arm = Math.min(DRAW.bears[instrument], leverAt((from + to) / 2, style.expressive, instrument) * DRAW.firm[instrument]) ** upToSpeed(ends[k] - first.start);
    // how much further out the bow goes for being faster; it is lighter there, but only once it is known how far it gets: see placeContact
    const furtherAt = (loud: number): number => {
      const doublings = Math.log2(Math.max(1, loud * strokeWeight(stroke, style.stress)));
      return Math.min(FULL.furthest, Math.max(1, gained) ** (FULL.out * Math.max(0, 1 - FULL.near * doublings))) ** Math.min(1, draw);
    };
    const followed = FULL.press * Math.max(1, gained) * (1 - (1 - FULL.paired[instrument]) * (stroke.paired ?? 0)) * LIGHT.hand ** (stroke.light ?? 0);
    const firmer = draw ? plain ** (1 - draw) * (arm * followed) ** draw : plain;
    // firm to light in a down bow, and the other way in an up bow
    const [starts, stops] = [from, to].map((x) => leverAt(x, style.expressive, instrument));
    const rings = (Math.min(1, draw) * (starts - stops)) / (starts + stops);
    const flatness = (power: number): number => HAIR_ON.usual + HAIR_ON.gains * Math.log2(power / HAIR_ON.of);
    const { quickest = ends[k] - first.start } = stroke;
    const byNow = closer(stroke, quickest, draw);
    const agile = stroke.paired ? 1 : HAIR_ON.least + (1 - HAIR_ON.least) * Math.max(0, (quickest - HAIR_ON.agile) / (HAIR_ON.quick - HAIR_ON.agile));
    const hairAt = (power: number): number => Math.max(HAIR_ON.least, Math.min(1, agile, flatness(power) - (style.expressive && dir === -1 ? HAIR_ON.up : 0)));
    // with more hair on the string the bow goes nearer the bridge, which gives back the edge and the loudness that the width takes. Quick strokes have no time to move for it, and stay where the usual amount has it
    const flat = Math.max(HAIR_ON.least, Math.min(1, flatness(power)));
    const moved = HAIR_ON.usual + (flat - HAIR_ON.usual) * Math.max(0, Math.min(1, (quickest - HAIR_ON.quick) / (HAIR_ON.slow - HAIR_ON.quick)));
    const near = Math.max(0, Math.min(1, 1 - Math.log2(power)));
    const nearer = 1 - (Math.min(1, draw) * near * HAIR_ON.nearer * (moved - HAIR_ON.least)) / (1 - HAIR_ON.least);
    const leaned = nearer ** -HAIR_ON.leans;
    const { beat } = first.event;
    const joined = k > 0 && first.start - ends[k - 1] < 0.012;
    const prompt = style.hears && instrument === "violin";
    const speedsUp = (beat === 1 ? SPEEDS_UP.downbeat : Number.isInteger(beat) ? SPEEDS_UP.beat : SPEEDS_UP.off) * (prompt ? PROMPT.over : 1) * (joined ? SPEEDS_UP.line : 1) * (1 + SPEEDS_UP.varies * chance(k));
    // a light note does not swell, and the beat after it does not start from it
    const leans = stroke.light || strokes[k - 1]?.light ? 0 : Math.min(1, draw);
    if (retake && k) retakes++; // it is set down somewhere to begin with
    move(first.start, { bow: dir, retake, speed, force: force * firmer * leaned, bowX: from, hair: hairAt(power), ...(landing && { landing }), ...(rings && { rings }), ...(draw && ends[k] - first.start > SPEEDS_UP.least && { speedsUp, ...(prompt && { prompt: PROMPT.ahead }) }), ...(instrument === "cello" && !isAccented(stroke) && !first.chord && (stroke.onTwo ? { alone: SINKS_IN } : SINKS_IN)), ...(leans && !isAccented(stroke) && !first.chord && { leans }) });
    for (const c of changes) move(c.time, { speed: speed * c.speed, force: c.force * firmer * leaned, hair: hairAt(c.power) });
    for (const r of [{ time: first.start, distance, loud }, ...changes]) {
      const further = furtherAt(r.loud);
      const before = last(distances);
      if (before?.distance !== r.distance * further * nearer || before.further !== further || before.closer !== byNow) distances.push({ time: r.time, distance: r.distance * further * nearer, further, closer: byNow });
    }
  });
  actions.sort((a, b) => a.time - b.time);
  return { retakes, distances };
}

/** From `time` on the bow is meant to be this far from the bridge, as a share of the usual. */
export interface BowDistance {
  time: number;
  distance: number;
  /** The part of that which is for a faster bow, and makes it lighter. */
  further?: number;
  /** ...and as much nearer again, whatever keeps the bow from going further out: see CLOSER. */
  closer?: number;
}
/** The hand takes this long (seconds) to move the bow along the string, or half the time there is. */
const REACH_S = 0.2;
const REACH_STEPS = 5;
/** ...in steps no bigger than one from f to p has (log of the distance). Less than that is a drift. */
const DRIFT = Math.log(4 / 3) / REACH_STEPS;

/**
 * Where the bow is as it moves from one distance to the next. Away from the bridge it goes before
 * the change, while the bow is still heavy, and towards it after, once it is heavy: a light
 * bow near the bridge is what catches the wrong note. `drifts`: in a plan whose long bows have a shape,
 * any change smaller than DRIFT is made in one go, under whichever bow it comes. `placed`: how far out the bow really gets with what is held at a time.
 */
export function reachSteps(reach: BowDistance[], drifts = false, placed: (to: BowDistance, time: number) => number = ({ distance, closer = 1 }) => distance * closer): BowDistance[] {
  return reach.flatMap((to, i) => {
    const from = reach[i - 1];
    if (!from) return [to];
    const [now, before] = [to, from].map((r) => placed(r, to.time));
    if (drifts && Math.abs(Math.log(now / before)) < DRIFT) return [to];
    const away = now > before;
    const room = away ? to.time - from.time : (reach[i + 1]?.time ?? Infinity) - to.time;
    const takes = Math.min(REACH_S, room / 2);
    return Array.from({ length: REACH_STEPS }, (_, k) => ({
      time: to.time + takes * (k / (REACH_STEPS - 1) - (away ? 1 : 0)),
      distance: from.distance * (to.distance / from.distance) ** ((k + 1) / REACH_STEPS),
      further: (from.further ?? 1) * ((to.further ?? 1) / (from.further ?? 1)) ** ((k + 1) / REACH_STEPS),
      closer: (from.closer ?? 1) * ((to.closer ?? 1) / (from.closer ?? 1)) ** ((k + 1) / REACH_STEPS),
    }));
  });
}
