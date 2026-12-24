/**
 * The bow arm: which way each stroke goes, how fast and firm it is, where on its hair it
 * starts, and where it leaves the string. Nothing here depends on how many strings are
 * under the bow; doublestops.ts describes the melody (LineNote) and moves the hands.
 */
import { KEY_ATTACK } from "../src/player/keyAttack";
import { PLAYER_DEFAULTS } from "../src/state";
import type { Action, Event } from "./plan";
import { last } from "./score";

/** How separate the bow strokes are, where they are not joined: the share of a stroke's last note for
 * which the bow is off the string, and the most that may be. */
export const ARTICULATIONS = {
  held: { share: 0, max: 0, what: "every note held until the next" },
  light: { share: 0.2, max: 0.06, what: "a small lift after each stroke (in a baroque score, not where a quick line moves by step)" },
  lifted: { share: 0.35, max: 0.14, what: "the same with a clear lift, longest on long notes" },
} as const;
export type Articulation = keyof typeof ARTICULATIONS;
export const isArticulation = (name: string): name is Articulation => Object.prototype.hasOwnProperty.call(ARTICULATIONS, name);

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

/** Where the score says p: bow speed and pressure, as a share of the usual, unless
 * the score has a `soft:` of its own. */
export const SOFT = 0.5;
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
  again?: boolean; // goes on the way of the one before: staccato under a slur
}

/** Down (1) or up (-1) for every stroke: the cheapest by BOWING. */
function chooseBowing(strokes: Stroke[]): (1 | -1)[] {
  const DIRS = [1, -1] as const;
  const best: { cost: number; from: number }[][] = [];
  strokes.forEach((s, i) => {
    best.push(
      DIRS.map((dir, d) => {
        if (s.start && (s.start === "bar") !== (dir === 1)) return { cost: Infinity, from: -1 };
        const own = dir === 1 ? 0 : s.strength + (s.chord ? BOWING.chord : 0);
        if (i === 0) return { cost: own, from: -1 };
        if (s.again) return { cost: best[i - 1][d].cost, from: d };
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
  soft: number; // bow speed and pressure under a p, as a share of the usual
  pattern?: BeatPattern;
  articulation: Articulation;
  baroque: boolean;
  beat: number; // ticks
  beats: number; // in a bar
  seconds: (tick: number) => number;
  /** Every p and f, whether or not a note starts there. */
  dynamics: { tick: number; soft: boolean }[];
}

/** A note of the melody: of two at once, the one that leads. */
export interface LineNote {
  midi: number;
  start: number; // seconds
  end: number; // before any lift
  slurred: boolean;
  chord: boolean; // a rolled one starts here
  again?: boolean; // a new start in the same bow
  event: Event;
}

export interface BowStroke {
  notes: LineNote[];
  dir: 1 | -1;
  /** Is the bow lifted after it, where strokes are lifted at all? */
  apart: boolean;
  staccato: boolean; // its last note is
}

/** The strokes of a line, and which way they go. */
export function lineStrokes(line: LineNote[], { beats, baroque }: BowStyle): BowStroke[] {
  const strength = (b: number): number =>
    b === 1 ? BOWING.downbeat : b === 1 + beats / 2 ? BOWING.halfBar : Number.isInteger(b) ? BOWING.beat : 0;
  const first = line.flatMap((n, i) => (n.slurred ? [] : [i]));
  const timed = line.map((n) => ({ midi: n.midi, seconds: n.end - n.start }));
  const dirs = chooseBowing(
    first.map((i) => ({
      strength: strength(line[i].event.beat),
      chord: line[i].chord,
      after: i ? timed[i - 1].seconds : 0,
      start: line[i].event.start,
      again: line[i].again,
    }))
  );
  return first.map((i, k) => {
    const next = first[k + 1] ?? line.length;
    // written alone under its bow (a chord, of one voice or two, or a trill is one note), and in a line
    const alone = line[i].event.tick === line[next - 1].event.tick;
    const staccato = !!line[next - 1].event.item.staccato;
    return { notes: line.slice(i, next), dir: dirs[k], staccato, apart: staccato || (next < line.length && !(baroque && alone && runsOn(timed, next - 1))) };
  });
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
function easing({ notes: [{ start, event }] }: BowStroke, end: number, { stress, pattern, beat, beats, seconds }: BowStyle): { time: number; weight: number }[] {
  const eased: { time: number; weight: number }[] = [];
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

/**
 * Draws the strokes, each to its time in `ends`, and adds that to the hands' `actions`.
 * `lighter` says when the bow eases off and comes back, as a share of its speed and
 * pressure. Returns the number of retakes.
 */
export function drawBow(actions: Action[], strokes: BowStroke[], ends: number[], style: BowStyle, lighter: { time: number; light: number }[] = []): number {
  const { stress, pattern, beats } = style;
  let bowX = 0;
  let retakes = 0;
  const move = (time: number, bow: Omit<Action, "time">): void => {
    const there = actions.find((a) => Math.abs(a.time - time) < 1e-6);
    if (there) Object.assign(there, bow);
    else actions.push({ time, ...bow });
  };
  strokes.forEach((stroke, k) => {
    const { notes, dir } = stroke;
    const [first] = notes;
    const slow = first.end - first.start > QUICK_S;
    const accent = notes.some((n) => n.event.item.accent && n.event.beat === first.event.beat); // also after its grace notes
    const weight = accent ? 1 : (weightAt(first.event.beat, beats, stress, pattern) / STRESSES[stress].downbeat) * (dir === -1 && slow ? STRESSES[stress].up : 1);

    // what changes on the way: a p or f under a slur, and weaker beats
    const softer = style.dynamics.map(({ tick, soft }) => ({ time: style.seconds(tick), soft })).filter(({ time }) => time > first.start + 1e-6 && time < ends[k] - 1e-6);
    let now = { soft: first.event.soft, weight: 1, light: 1 };
    const lightened = lighter.filter(({ time }) => time > first.start + 1e-6 && time < ends[k] - 1e-6);
    const changes = [...softer, ...lightened, ...easing(stroke, ends[k], style)]
      .sort((a, b) => a.time - b.time)
      .map(({ time, ...change }) => ({ time, ...(now = { ...now, ...change }) }));
    const speedAt = (c: typeof now): number => c.light * c.weight * (c.soft ? style.soft : 1);
    const forceAt = (c: typeof now): number => FORCE * c.light * (stress === "plain" ? 1 : weight * c.weight) * (c.soft ? style.soft : 1);

    // the bow this takes, as seconds at the opening speed
    const opening = { soft: first.event.soft, weight: 1, light: 1 };
    let taken = ends[k] - first.start;
    changes.forEach((c, i) => (taken += (speedAt(c) / speedAt(opening) - 1) * ((changes[i + 1]?.time ?? ends[k]) - c.time)));
    const share = shareBow(bowX, dir, taken, SPEED * BASE_SPEED * STRONGEST * weight * speedAt(opening));
    const retake = share.from !== bowX;
    if (retake) retakes++;
    move(first.start, { bow: dir, retake, speed: share.speed, force: forceAt(opening), bowX: share.from });
    for (const c of changes) move(c.time, { speed: (share.speed * speedAt(c)) / speedAt(opening), force: forceAt(c) });
    bowX = share.to;
  });
  actions.sort((a, b) => a.time - b.time);
  return retakes;
}
