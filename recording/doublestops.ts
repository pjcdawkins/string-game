/**
 * Plans music in several voices for one bow on two strings: which notes sound
 * together, on which strings, and how chords are rolled. plan.ts does the rest
 * (time, tuning).
 *
 * - Two notes at once are a double stop, on neighbouring strings.
 * - Three or four are rolled from the lower strings onto the upper two, which are
 *   held. The middle note of three belongs to both. The roll starts on the beat.
 * - A held note goes on under the notes that follow for as long as the bow and the
 *   hand can reach both. When they cannot, it is let go early, and that is listed
 *   in `compromises`.
 * - Strings: the cheapest fingering over the whole piece, counting what each note
 *   costs alone (COST in plan.ts), the reach between the two fingers, and held
 *   notes cut short.
 * - The notes also have to lie under a hand (body.ts), which is where it was
 *   until it moves. fingering.ts weighs that, and timing.ts chooses a tempo to suit.
 * - Bowing (bowing.ts) follows the first voice. A note that enters under a held one does
 *   not change the bow, and one held through a change of bow keeps it on the string.
 * - Tuning: two notes held together are pure with each other (tuneTogether),
 *   as they sound under the bow (placeByEar).
 * - Trills are plan.ts's, on one string, over whatever is held on the other. The
 *   written note is tuned as if it were held, and so is the note above where the trill
 *   leans on it. Elsewhere the note above keeps its own place.
 */
import { WHOLE, midi, pitchName } from "./score";
import type { InstrumentName } from "../src/instrument";
import type { Pitch, Turn } from "./score";
import type { Action, Event, Key, PlannedNote, Together, TrillNote } from "./plan";
import { BRIDGE_SHARE, COST, MAX_STOP, STANDS_OUT, contactFor, mordentNotes, trillLean, trillNotes, trillText, turnNotes } from "./plan";
import { SHORT, levelOf, noteLevel } from "./loudness";
import { CATCH } from "../src/player/wrist";
import { keyRamp } from "../src/player/keyAttack";
import { during } from "./during";
import { crossingsAround, drawBow, evenLine, evenOut, firmlyInto, letIn, liftAfter, lineStrokes, markLight, leanOnBass, mostGentle, planBow, SLOW_TO_SWING, reachSteps, staccatoLift } from "./bowing";
import type { BowStyle, Join, LineNote, BowDistance } from "./bowing";
import type { Strung } from "./strings";
import { sharpness } from "../src/audio/dsp/StringSim";
import { STRINGS_OF, helmholtzAmp2 } from "../src/instrument";
import { agreement } from "../src/intonation";
import { steadySpeed } from "../src/player/player";
import { ringingSpeed } from "../src/player/wrist";
import { PLUCK_S, changeBow } from "./body";
import type { Grip, Stop } from "./body";
import { awayFromHome, costOfChange, startAt, waysToHold, waysToRoll } from "./fingering";
import type { Fingered } from "./fingering";
import { slidesIn } from "./shifts";
import type { ShiftKind } from "./shifts";
import { keepDown, landEarly, rollsOver } from "./ringing";
import type { Kept, Ring } from "./ringing";
import type { Chord } from "./chords";
import { choosePace } from "./timing";
import type { Breath } from "./timing";
import type { Passage } from "./timing";

/** Left-hand pizzicato. The finger that stopped the note before pulls the string as it
 * leaves, if that was a little higher on the same string. Otherwise the next finger does,
 * about this far above the note (semitones). */
const PULL_OFF = { atMost: 5, within: 0.05, otherwise: 3 };

/** Where a finger can pluck note `n`, as a fraction from the nut. */
function pluckPoint(n: PlannedNote, planned: PlannedNote[]): number {
  const before = planned.filter((o) => o.string === n.string && o.start < n.start - 1e-6).pop();
  const above = before && n.start - before.end < PULL_OFF.within ? 12 * Math.log2((1 - n.stop) / (1 - before.stop)) : 0;
  const semitones = above > 0.5 && above < PULL_OFF.atMost + 0.5 ? above : PULL_OFF.otherwise;
  return 1 - (1 - n.stop) * 2 ** (-semitones / 12);
}

/** Time on each lower pair of a rolled chord (seconds), if the chord is long enough. Any
 * shorter and more of the upper notes miss (scripts/double-stops.mjs moves). */
const ROLL_S = 0.12;
/** A chord that lasts is spread more slowly: over this share of its time, but no more than so long. */
const ROLL = { share: 0.17, most: 0.35 };
/** ...when the chord has `lasts` seconds before anything in it changes, and the bow makes `steps` moves. */
export const rollTime = (lasts: number, steps: number): number =>
  Math.min(Math.max(ROLL_S, Math.min(ROLL.most, ROLL.share * lasts)), lasts / 2 / Math.max(1, steps));

const DOUBLE_COST = {
  cut: 3, // per quarter note that a held note loses
  gap: 8, // a chord with a string missing in the middle...
  skip: 10, // a broken chord of grace notes that leaves out a string on its way
  apart: 40, // ...or two notes that cannot be held together for it
};

/** A fingering with a hand that has cost this much more than the best so far is given up:
 * moving over to the better one costs less. */
const HOPELESS = 12;

interface Sounding {
  pitch: Pitch;
  midi: number;
  start: number; // ticks
  end: number;
  event: Event;
  /** For a trill: the note above (for a mordent, below), and when the trill ends (ticks; a tie can go on).
   * A turn has a note below as well. */
  trill?: { pitch: Pitch; midi: number; until: number; mordent?: boolean; below?: { pitch: Pitch; midi: number } };
}

interface Held {
  note: number; // index into the notes
  string: number;
}

interface Choice {
  cost: number;
  held: Held[]; // under the bow once everything here has sounded
  steps: Held[][]; // what the bow goes through to get there
  from: Choice | null;
  grip?: Grip; // if the player has a hand
  needed?: number; // seconds the hand wants, from the notes before to these
  grips?: Grip[]; // for each step, if no hand could hold a chord at once: `grip` is the last
  within?: number; // seconds the hand then moves for, in the chord
  impossible?: boolean; // nor could it be rolled
}

const adjacent = (a: number, b: number): boolean => Math.abs(a - b) === 1;

/** The bow's way up through the strings of a chord, at most two at a time. */
function steps(notes: Held[]): Held[][] {
  const out: Held[][] = [];
  let top = notes.length - 1;
  while (top >= 0) {
    const pair = top > 0 && adjacent(notes[top].string, notes[top - 1].string);
    out.unshift(pair ? [notes[top - 1], notes[top]] : [notes[top]]);
    if (top === 2 && pair && adjacent(notes[1].string, notes[0].string)) return [[notes[0], notes[1]], ...out];
    top -= pair ? 2 : 1;
  }
  return out;
}

const semis = (on: Strung, n: Sounding, string: number): number => n.midi - on.midi[string];

/** The stopped notes among these, a trill's upper one included. */
const stopsOf = (on: Strung, notes: Sounding[], held: Held[]): Stop[] =>
  held.flatMap(({ note, string }) => {
    const { midi, trill } = notes[note];
    return [midi, ...(trill ? [trill.midi] : [])].map((m) => ({ string, semis: m - on.midi[string] })).filter((s) => s.semis > 0);
  });

const fingerOn = (grip: Grip, { string, semis }: Stop): number | undefined =>
  grip.fingers.find((f) => f.string === string && f.semis === semis)?.finger;

const middle = (held: Held[]): number => held.reduce((sum, h) => sum + h.string, 0) / held.length;

/** Every way to put `fresh` (low to high) on rising strings. */
function* placements(on: Strung, notes: Sounding[], fresh: number[], from = 0): Generator<Held[]> {
  const allowed = notes[fresh[0]]?.event.strings;
  if (!fresh.length) {
    yield [];
    return;
  }
  for (let string = from; string < 4; string++) {
    const s = semis(on, notes[fresh[0]], string);
    const { trill } = notes[fresh[0]];
    if (s < 0 || s > MAX_STOP || (trill && (trill.below ?? trill).midi < on.midi[string]) || (allowed && !allowed.includes(string))) continue;
    for (const rest of placements(on, notes, fresh.slice(1), string + 1)) yield [{ note: fresh[0], string }, ...rest];
  }
}

/** `freq`, moved to where it is pure with `other` if the two are a consonance. */
function pureWith(freq: number, other: number): number {
  const off = agreement(Math.min(freq, other), Math.max(freq, other))?.cents ?? 0;
  return freq * 2 ** ((freq > other ? -off : off) / 1200);
}

/**
 * Tuning by context: each note that enters against another goes where the two are
 * pure, if they are a consonance. What is sounding already stays, and so do open
 * strings. Of two stopped notes that start together, G, D, A and E (on a cello C, G, D and A) stay, as everywhere
 * the notes that match the open strings; failing that the lower one does. A note alone
 * keeps its fixed place, so the same note can differ by up to a comma nearby.
 */
function tuneTogether(on: Strung, notes: PlannedNote[]): void {
  let settled: PlannedNote[] = []; // those that may not be over
  const anchor = (n: PlannedNote): number => (n.stop === 0 ? 2 : /^[A-G]\d/.test(n.name) && on.names.includes(n.name[0]) ? 1 : 0);
  const order = [...notes].sort((a, b) => a.start - b.start || anchor(b) - anchor(a) || a.freq - b.freq);
  for (const n of order) {
    const other = n.stop > 0 && (settled = settled.filter((o) => o.end > n.start)).find((o) => o.start <= n.start + 1e-6 && o.end > n.start + 1e-6);
    settled.push(n);
    if (!other) continue;
    n.freq = pureWith(n.freq, other.freq);
    n.stop = 1 - on.freq[n.string] / n.freq;
  }
}

/** How much of the ideal motion's strength (helmholtzAmp2) a string reaches. */
const REACHED = 0.9;
/** How far a string sounds above where it is stopped, in cents: it stretches when driven harder than an ordinary bow does
 * (src/instrument.ts), so hardly but when open or low, and under a loud bow. `amp2` is the ideal motion's strength. */
function drift(on: Strung, string: number, amp2: number): number {
  return sharpness(STRINGS_OF[on.instrument][string].spec, REACHED * amp2);
}
/** Where the bow is at a time: see BowDistance. */
type BowAt = (time: number) => { speed: number; distance: number; closer?: number };
/** What `contactFor` allows, and then as much nearer as the stroke is (see CLOSER). */
const placedFor = (held: { stop: number }[], { distance, closer = 1 }: { distance: number; closer?: number }, instrument: InstrumentName): number => 1 - (1 - contactFor(held, distance, instrument)) * closer;
/** How far apart, in cents, the bow pulls `n` and `other` out of tune: `other` above `n`, on average while both sound, but for the attack; of a pair that is too short for that, halfway through. */
const LISTENS = { afterS: 0.08, everyS: 0.05 };
function pulledApart(on: Strung, n: PlannedNote, other: PlannedNote, bowAt: BowAt): number {
  const from = Math.max(n.start, other.start);
  const to = Math.min(n.end, other.end);
  const after = Math.min(LISTENS.afterS, (to - from) / 2);
  const count = Math.max(1, Math.floor((to - from - after) / LISTENS.everyS));
  let sum = 0;
  for (let i = 0; i < count; i++) {
    const { speed, ...bow } = bowAt(from + after + i * LISTENS.everyS);
    const contact = placedFor([n, other], bow, on.instrument);
    const [own, others] = [n, other].map(({ stop }) => helmholtzAmp2(steadySpeed(speed), (1 - contact) / (1 - stop)));
    sum += drift(on, other.string, others) - drift(on, n.string, own);
  }
  return sum / count;
}

/**
 * Playing by ear: a finger that lands beside another note goes where the two sound the
 * interval planned (`freq`), though the bow pulls each string its own way. As in
 * tuneTogether, what sounds already stays, and so do open strings and, of two that start
 * together, the lower. A note played again keeps its finger where it was.
 */
function placeByEar(on: Strung, notes: PlannedNote[], bowAt: BowAt): void {
  const off = new Map<PlannedNote, number>(); // cents the finger is from its place in `freq`
  let recent: PlannedNote[] = []; // those that may not be over, or only just
  for (const n of [...notes].sort((a, b) => a.start - b.start || Number(b.stop === 0) - Number(a.stop === 0) || a.freq - b.freq)) {
    recent = recent.filter((o) => o.end > n.start - 1e-5);
    const other = recent.find((o) => o.string !== n.string && o.start <= n.start + 1e-6 && o.end > n.start + 1e-6);
    const again = recent.find((o) => o.string === n.string && o.freq === n.freq && Math.abs(o.end - n.start) < 1e-6);
    let cents = 0;
    if (n.stop > 0 && other) {
      cents = again && off.get(again) ? off.get(again)! : off.get(other)! + pulledApart(on, n, other, bowAt);
      n.stop = 1 - (on.freq[n.string] / n.freq) * 2 ** (-cents / 1200);
    }
    off.set(n, cents);
    recent.push(n);
  }
}

/** Splits a trilled note into its short ones, slurred on the same string. `above` is the
 * other note's place by the key, and `lean` its place where the trill leans on it. The
 * short ones are too quick to beat against the other string. */
function playTrill(on: Strung, n: PlannedNote, notes: TrillNote[], name: string, above: number, lean: number, under?: { name: string; freq: number; open: boolean }): PlannedNote[] {
  return notes.map(({ above: up, below, at, lasts }, i) => {
    const freq = !up ? n.freq : i === 0 ? lean : above;
    return {
      ...n,
      ...(below && under ? { name: under.name, freq: under.freq, stop: under.open ? 0 : 1 - on.freq[n.string] / under.freq } : {}),
      ...(up ? { name, freq, stop: 1 - on.freq[n.string] / freq } : {}),
      start: n.start + at,
      end: i < notes.length - 1 ? n.start + at + lasts : n.end,
      slurred: n.slurred || i > 0,
    };
  });
}

export interface VoicesPlan {
  notes: PlannedNote[];
  actions: Action[];
  compromises: string[];
  retakes: number;
  /** When each tick is played, at the tempo the body allows. */
  seconds: (tick: number) => number;
  shifts: number; // of the left hand
  slides: ShiftKind[];
  kept: Kept[]; // fingers left down
  slower: Map<string, number>; // than written, by passage
}

export function planVoices(
  on: Strung,
  events: Event[],
  extra: Event[],
  frequency: (p: Pitch, string: number, key: Key) => { freq: number; avoidOpen: boolean },
  style: BowStyle,
  trills: { above: (p: Pitch, key: Key, sign?: Turn) => Pitch; below: (p: Pitch, key: Key, turn?: Turn) => Pitch; baroque: boolean },
  together: Together = "pure",
  passages: Passage[] = [],
  slides = 0,
  { ring, chords }: { ring: Ring; chords: Chord[] } = { ring: "off", chords: [] }
): { breaths: Breath[]; finish: () => VoicesPlan } {
  const strict = style.seconds;
  const compromises: string[] = [];
  const where = (e: Event): string => `bar ${e.bar}, beat ${+e.beat.toFixed(2)}`;

  // --- what sounds from when to when, ties joined, and where the bow changes
  const notes: Sounding[] = [];
  const strokes = new Set<number>(); // ticks
  const slurredFrom = new Set<number>();
  const again = new Set<number>(); // strokes that go on the same way, for staccato under a slur
  // in time order through all the voices: a tie can lead into a chord of another voice
  const main = new Set(events);
  const tied: Sounding[] = [];
  let inSlur = false;
  let cropped = false; // the note before was staccato
  for (const event of [...events, ...extra].sort((a, b) => a.tick - b.tick)) {
    const { item } = event;
    const end = event.tick + item.length;
    if (event.start) inSlur = false;
    let carried = 0;
    for (const pitch of item.pitches) {
      const before = tied.findIndex((n) => n.end === event.tick && n.midi === midi(pitch));
      let note: Sounding;
      if (before >= 0) {
        [note] = tied.splice(before, 1); // that tie is used up
        if (item.trill && note.trill?.until === event.tick) note.trill.until = end; // and its trill goes on
        note.end = end;
        carried++;
      } else {
        note = { pitch, midi: midi(pitch), start: event.tick, end, event };
        notes.push(note);
      }
      if (item.tie) tied.push(note);
    }
    if (item.trill || item.turn !== undefined || item.mordent) {
      const top = notes.filter((n) => n.event === event).sort((a, b) => b.midi - a.midi)[0];
      if (top && top.midi === Math.max(...item.pitches.map(midi))) {
        const pitch = item.mordent ? trills.below(top.pitch, event.key) : trills.above(top.pitch, event.key, item.trillSign);
        const below = item.turn === undefined ? undefined : trills.below(top.pitch, event.key, item.turn);
        top.trill = { pitch, midi: midi(pitch), until: end, ...(item.mordent && { mordent: true }), ...(below && { below: { pitch: below, midi: midi(below) } }) };
      } else if (!notes.some((n) => n.trill?.until === end)) compromises.push(`${where(event)}: trill on a note tied to the one before, played plain`);
    }
    if (!main.has(event)) continue;
    if (item.pitches.length > carried) {
      const separate = inSlur && (item.staccato || cropped);
      if (separate) again.add(event.tick);
      (inSlur && !separate ? slurredFrom : strokes).add(event.tick);
    }
    cropped = !!item.staccato;
    if (item.slurEnd) inSlur = false;
    if (item.slurStart) inSlur = true;
  }
  const groups = new Map<number, number[]>();
  notes.forEach((n, i) => groups.set(n.start, [...(groups.get(n.start) ?? []), i]));
  const ticks = [...groups.keys()].sort((a, b) => a - b);
  for (const g of groups.values()) g.sort((a, b) => notes[a].midi - notes[b].midi);
  // a note of a lower voice under a held first voice shares its bow; under a rest it needs one
  for (const t of ticks) {
    if (!strokes.has(t) && !slurredFrom.has(t) && !notes.some((n) => n.start < t && n.end > t)) strokes.add(t);
  }

  /** Every way for the hand to hold these; none if all are open strings, or if
   * even the lowest is out of its reach. */
  type Hold = Fingered & { grips?: Grip[]; within?: number };
  const holds = (held: Held[], way: Held[][]): Hold[] => {
    const stops = stopsOf(on, notes, held);
    if (!stops.length) return [];
    let found: Hold[] = waysToHold(stops, on.hand);
    // a rolled chord wider than the hand: each step then has a grip of its own
    const wide = way.length > 1 && found[0]?.impossible ? way.map((step) => stopsOf(on, notes, step)) : [];
    if (wide.length && wide.every((s) => s.length)) {
      const rolled = waysToRoll(wide, ROLL_S, on.hand);
      if (rolled.length) found = rolled;
    }
    return found.map((h) => ({ ...h, cost: h.cost + awayFromHome(h.grip, style.baroque) }));
  };

  // --- strings, over the whole piece
  let choices: Choice[] = [{ cost: 0, held: [], steps: [], from: null }];
  ticks.forEach((t, index) => {
    const fresh = groups.get(t)!;
    // a chord written out in small notes lies across the strings, as a rolled one does
    const before = index ? groups.get(ticks[index - 1])! : [];
    const broken = before.some((n) => notes[n].event.grace && Math.abs(notes[n].midi - notes[fresh[0]].midi) >= CHORD_LEAP);
    const best = new Map<string, Choice>();
    const has = index ? strict(t) - strict(ticks[index - 1]) : 0;
    let least = Infinity; // of the choices so far: one that costs HOPELESS more goes no further
    choices.sort((a, b) => a.cost - b.cost); // the dearer ones then rarely need a second look
    // what it takes to play these on each choice of strings, wherever the hand was before
    const ways = [...placements(on, notes, fresh)].map((placed) => {
      const way = steps(placed);
      const arrival = way[way.length - 1];
      const own = placed.reduce((sum, h) => {
        const open = semis(on, notes[h.note], h.string) === 0;
        return sum + (open && frequency(notes[h.note].pitch, h.string, notes[h.note].event.key).avoidOpen ? COST.falseOpen : 0);
      }, 0);
      const strings = placed.map((h) => h.string);
      const gaps = strings.slice(1).filter((s, i) => s - strings[i] > 1).length * (placed.length === 2 ? DOUBLE_COST.apart : DOUBLE_COST.gap);
      return { placed, way, arrival, own, gaps, holds: holds(placed, way) };
    }).filter((w) => w.holds.length || !stopsOf(on, notes, w.placed).length); // no hand goes that high
    for (const from of choices) {
      const still = from.held.filter((h) => notes[h.note].end > t);
      // two notes in turn under a held one, as in a tremolo: the finger is where it was
      const twoBack = fresh.length === 1 && !main.has(notes[fresh[0]].event) && still.length ? from.from : null;
      const returns = twoBack?.held.find((h) => notes[h.note].midi === notes[fresh[0]].midi);
      for (const { placed, way, arrival, own, gaps, holds: alone } of ways) {
        const stays = returns?.string === placed[0].string;
        const companions = way.length === 1 && arrival.length === 1 ? still.filter((h) => adjacent(h.string, arrival[0].string)) : [];
        for (const keep of [undefined, ...companions]) {
          const held = keep ? [...arrival, keep] : arrival;
          const cut = still.filter((h) => h !== keep).reduce((sum, h) => sum + (notes[h.note].end - t) / (WHOLE / 4), 0);
          // a string that is only added or left out is half a crossing
          const first = way.length > 1 ? way[0] : held;
          const moved = from.held.length
            ? Math.abs(middle(first) - middle(from.held)) * (strokes.has(t) || broken ? COST.crossing : COST.slurredCrossing)
            : 0;
          const rings = strokes.has(t)
            ? 0
            : placed.filter((h) => semis(on, notes[h.note], h.string) === 0 && from.held.some((b) => b.string === h.string && semis(on, notes[b.note], b.string) === 12)).length;
          const skips = notes[fresh[0]].event.grace && !strokes.has(t) && from.held.length && Math.abs(middle(first) - middle(from.held)) > 1.5 ? DOUBLE_COST.skip : 0;
          const cost = from.cost + (stays ? 0 : own) + gaps + moved + skips + rings * COST.openOctave + cut * DOUBLE_COST.cut;
          if (cost > least + HOPELESS) continue;
          const key = held.map((h) => `${h.note}:${h.string}`).sort().join(" ");
          const offer = (key: string, choice: Choice): void => {
            if (choice.cost < (best.get(key)?.cost ?? Infinity)) best.set(key, choice);
            least = Math.min(least, choice.cost);
          };
          const hands = keep ? holds([...placed, keep], way) : alone;
          if (!hands.length) {
            // open strings: the hand stays, and is free at once
            const hand = from.grip?.hand;
            offer(`${key} ${hand}`, { cost, held, steps: way, from, ...(hand !== undefined && { grip: { hand, fingers: [], strain: 0 } }), ...(from.within && { needed: from.within }) });
            continue;
          }
          const under = keep && stopsOf(on, notes, [keep]);
          for (const { grip, name, cost: given, impossible, grips, within } of hands) {
            // to go on with a tremolo is to stay, and not once more to be away from home
            const awkward = given - (stays && from.grip?.hand === grip.hand ? awayFromHome(grip, style.baroque) : 0);
            if (cost + awkward > least + HOPELESS) continue;
            const fingered = `${key} ${name}`;
            if (cost + awkward >= (best.get(fingered)?.cost ?? Infinity)) continue; // before the move is even counted
            // a finger on a note that goes on cannot leave it
            if (under?.length && from.grip && !under.every((u) => fingerOn(from.grip!, u) === fingerOn(grip, u) && from.grip!.hand === grip.hand)) continue;
            const { cost: moving, needed } = from.grip ? costOfChange(from.grip, grips?.[0] ?? grip, has - (from.within ?? 0), on.hand) : { cost: startAt(grips?.[0] ?? grip), needed: 0 };
            offer(fingered, {
              cost: cost + awkward + moving,
              held,
              steps: way,
              from,
              grip,
              needed: needed + (from.within ?? 0),
              ...(grips && { grips, within }),
              ...(impossible && { impossible }),
            });
          }
        }
      }
    }
    choices = [...best.values()];
    const hopeless = Math.min(...choices.map((c) => c.cost)) + HOPELESS;
    choices = choices.filter((c) => c.cost <= hopeless);
    if (!choices.length) throw new Error(`${where(notes[fresh[0]].event)}: cannot be fingered`);
  });
  const path: Choice[] = [];
  for (let c: Choice | null = choices.reduce((a, b) => (b.cost < a.cost ? b : a)); c?.from; c = c.from) path.unshift(c);

  // --- the tempo, from what both hands have to do for each note
  const needs = path.slice(1).map((c, i) => {
    const fresh = groups.get(ticks[i + 1])!;
    const [first] = c.steps;
    const under = path[i].held;
    const bow = changeBow({ stroke: strokes.has(ticks[i + 1]), crossed: Math.abs(middle(first) - middle(under)), pairs: c.steps.length });
    const plucked = fresh.some((n) => notes[n].event.item.pizz);
    return Math.max(c.needed ?? 0, plucked ? PLUCK_S : bow);
  });
  const { seconds, slower } = choosePace(ticks, strict, needs, passages);
  const shifts = path.filter((c) => c.grip && c.from?.grip && c.grip.hand !== c.from.grip.hand).length;

  // --- when each note really sounds
  let planned: PlannedNote[] = [];
  const trilled = new Map<PlannedNote, Sounding>();
  const upper = new Map<PlannedNote, number | undefined>(); // the finger on a trill's upper note
  const origin = new Map<PlannedNote, Sounding>();
  const ready = new Set<number>(); // times the bow arrives on a later pair of a chord
  const sounding = new Map<number, PlannedNote>(); // under the bow now, by note
  path.forEach((choice, i) => {
    const t = ticks[i];
    const at = seconds(t);
    for (const [index, p] of sounding) {
      const written = notes[index].end;
      if (choice.held.some((h) => h.note === index)) continue;
      sounding.delete(index);
      if (written <= t) continue;
      p.end = at;
      compromises.push(`${where(notes[index].event)}: ${p.name} let go after ${((t - notes[index].start) / (WHOLE / 4)).toFixed(2)} of its ${((written - notes[index].start) / (WHOLE / 4)).toFixed(2)} beats`);
    }
    if (choice.impossible) {
      const names = [...choice.held, ...choice.steps.flat()].map((h) => pitchName(notes[h.note].pitch));
      compromises.push(`${where(notes[choice.steps[0][0].note].event)}: no hand could hold ${[...new Set(names)].join(" ")}, played as written`);
    }
    const next = Math.min(ticks[i + 1] ?? Infinity, ...choice.steps.flat().map((h) => notes[h.note].end));
    const way = choice.steps;
    const roll = rollTime(seconds(next) - at, way.length - 1);
    if (way.length > 1) {
      const names = (held: Held[]): string => held.map((h) => pitchName(notes[h.note].pitch)).join(" ");
      compromises.push(`${where(notes[way[0][0].note].event)}: chord rolled, ${way.map(names).join(" then ")}`);
    }
    for (const h of new Map(way.flat().map((x) => [x.note, x])).values()) {
      const n = notes[h.note];
      const first = way.findIndex((step) => step.includes(h));
      const final = way.reduce((found, step, k) => (step.includes(h) ? k : found), 0);
      const open = semis(on, n, h.string) === 0;
      const freq = open ? on.freq[h.string] : frequency(n.pitch, h.string, n.event.key).freq;
      const rolled = final < way.length - 1;
      const grip = choice.grips?.[first] ?? choice.grip;
      const p: PlannedNote = {
        bar: n.event.bar,
        beat: n.event.beat,
        name: pitchName(n.pitch),
        freq,
        string: h.string,
        stop: open ? 0 : 1 - on.freq[h.string] / freq,
        start: at + first * roll,
        end: rolled ? at + (final + 1) * roll : seconds(n.end),
        slurred: first > 0 || !strokes.has(t),
        rolled,
        ...(n.event.grace && { grace: true }),
        ...(n.event.item.pizz && { plucked: true }),
        hand: grip?.hand,
        finger: open ? 0 : grip && fingerOn(grip, { string: h.string, semis: semis(on, n, h.string) }),
      };
      if (first > 0) ready.add(p.start);
      planned.push(p);
      origin.set(p, n);
      if (n.trill) {
        trilled.set(p, n);
        if (choice.grip) upper.set(p, fingerOn(choice.grip, { string: h.string, semis: n.trill.midi - on.midi[h.string] }));
      }
      if (!rolled) sounding.set(h.note, p);
    }
  });
  planned.sort((a, b) => a.start - b.start || a.string - b.string);
  if (together === "pure") tuneTogether(on, planned);
  const whole = planned;
  const wholeDuring = during(whole);
  const lowerNote = ({ pitch, midi }: { pitch: Pitch; midi: number }, string: number, key: Key): { name: string; freq: number; open: boolean } => {
    const open = midi === on.midi[string];
    return { name: pitchName(pitch), freq: open ? on.freq[string] : frequency(pitch, string, key).freq, open };
  };
  planned = whole.flatMap((p) => {
    const n = trilled.get(p);
    if (!n?.trill) return [p];
    const { pitch, until, below, mordent } = n.trill;
    const time = Math.min(seconds(until), p.end) - p.start;
    const trill = mordent ? mordentNotes(time) : below ? turnNotes(time) : trillNotes(time, trillLean(trills.baroque, n.event.before, n.midi, n.trill.midi, !strokes.has(n.start)));
    compromises.push(`${where(n.event)}: ${trillText(p.name, trill, mordent)}`);
    const above = lowerNote(n.trill, p.string, n.event.key).freq;
    const other = together === "pure" && wholeDuring(p.start).find((o) => o !== p && o.start <= p.start + 1e-6 && o.end > p.start + 1e-6);
    const short = playTrill(on, p, trill, pitchName(pitch), above, other && !below ? pureWith(above, other.freq) : above, below && lowerNote(below, p.string, n.event.key));
    short.forEach((s, i) => {
      origin.set(s, { ...n, midi: trill[i].above ? n.trill!.midi : trill[i].below ? below!.midi : n.midi });
      if (trill[i].below && s.finger) s.finger = s.stop ? Math.max(1, s.finger - 1) : 0;
      if (trill[i].above && upper.has(p)) s.finger = upper.get(p);
    });
    return short;
  });
  planned.sort((a, b) => a.start - b.start || a.string - b.string);

  // a chord that is written out in small notes is one for the bow as well: down, and from the heel. Only if it goes up, as a chord is rolled: one that goes down, as in the Caprice, is a run
  const isSmall = (i: number): boolean => !!groups.get(ticks[i])?.some((n) => notes[n].event.grace);
  const writtenOut = new Set<number>();
  for (let i = 0; i < ticks.length; i++) {
    const first = ticks[i]; // the bow starts there, wherever the leap is
    for (; i + 1 < ticks.length && isSmall(i); i++) {
      const [low] = groups.get(ticks[i])!;
      const [next] = groups.get(ticks[i + 1])!;
      if (notes[next].midi - notes[low].midi >= CHORD_LEAP) writtenOut.add(first);
    }
  }
  // --- the bow follows the first voice, and another where that one rests
  const atOnce = (a: number, b: number): boolean => Math.abs(a - b) < 1e-6;
  const line: LineNote[] = [];
  const latestEvent = (tick: number): Event | undefined => {
    let [lo, hi] = [0, events.length];
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (events[mid].tick <= tick) lo = mid + 1;
      else hi = mid;
    }
    return events[lo - 1];
  };
  for (let i = 0; i < planned.length; ) {
    const { start } = planned[i];
    const fresh = planned.slice(i).filter((n) => atOnce(n.start, start));
    i += fresh.length;
    if (fresh.some((n) => n.plucked)) continue;
    const leads = fresh.filter((n) => main.has(origin.get(n)!.event));
    if (!leads.length && fresh[0].slurred) continue; // it enters under a held note
    const top = (leads.length ? leads : fresh).reduce((a, b) => (origin.get(b)!.midi > origin.get(a)!.midi ? b : a));
    const { midi, event } = origin.get(top)!;
    // a lower voice is as loud as the first is then, and can start its section
    const first = latestEvent(event.tick);
    const spread = fresh.some((n) => writtenOut.has(origin.get(n)!.start));
    const lead = main.has(event) || !first ? event : { ...event, loud: first.loud, start: first.tick === event.tick ? first.start : undefined };
    line.push({ midi, start, end: top.end, slurred: top.slurred, chord: spread || fresh.some((n) => n.rolled), again: again.has(event.tick), event: lead });
  }
  const bowStyle: BowStyle = { ...style, seconds };
  const bow = lineStrokes(line, bowStyle);
  const bowed = planned.filter((n) => !n.plucked);
  const [plannedDuring, bowedDuring] = [during(planned), during(bowed)];
  const unders = bow.map(({ notes: [{ start: from }] }, k) => bowedDuring(from, bow[k + 1]?.notes[0].start ?? Infinity).filter((n) => n.start > from - 1e-6 && n.start < (bow[k + 1]?.notes[0].start ?? Infinity) - 1e-6));
  bow.forEach((stroke, k) => {
    const from = stroke.notes[0].start;
    const under = unders[k];
    stroke.starts = under.map((n) => n.start);
    const crosses = under.some((n) => n.start > from + 1e-6 && !bowedDuring(n.start).some((b) => b.string === n.string && b.start < n.start - 1e-6 && b.end > n.start - 1e-6));
    if (crosses) stroke.slur = "string";
    else if (under.some((n) => n.start > from + 1e-6)) stroke.slur = "finger";
  });
  const finals: PlannedNote[][] = [];
  const joins: Join[] = [];
  const full = bow.map(({ apart, staccato }, k) => {
    const next = bow[k + 1]?.notes[0].start ?? Infinity;
    const before = bowedDuring(bow[k].notes[0].start, next).filter((n) => n.start < next - 1e-6);
    // a note that sounds on through the change of bow keeps the bow on the string
    if (before.some((n) => n.end > next + 1e-6)) {
      joins.push({ gap: 0, last: 0, tied: true });
      finals.push([]);
      return next;
    }
    const end = Math.max(...before.map((n) => n.end));
    const final = before.filter((n) => atOnce(n.end, end));
    finals.push(final);
    // the last thing it sounds starts where any note last came or went
    const since = Math.max(bow[k].notes[0].start, ...before.flatMap((n) => [n.start, n.end]).filter((t) => t < end - 1e-6));
    if (!apart) {
      joins.push({ gap: next - end, last: end - since, tied: false });
      return end;
    }
    const after = Number.isFinite(next) ? bowedDuring(next).filter((n) => n.start <= next + 1e-6 && n.end > next + 1e-6) : [];
    const leaves = after.length > 0 && final.length > 0 && !final.some((n) => after.some((o) => o.string === n.string));
    const lift = liftAfter(end - since, style.articulation);
    const matched = !after.length || end - since < MATCHED.from ? lift : leaves ? Math.max(lift, Math.min(MATCHED.most, MATCHED.leaves * lift)) : MATCHED.stays * lift;
    const lifted = end - (staccato ? staccatoLift(end - since) : matched);
    for (const n of final) n.end = lifted;
    joins.push({ gap: next - lifted, last: lifted - since, tied: false });
    return lifted;
  });
  bow.forEach((stroke, k) => {
    // as they sound, with the lifts; what is only touched in passing does not hurry the arm
    const lasting = unders[k].filter((n) => !n.rolled && !n.grace);
    if (lasting.length) stroke.quickest = Math.min(...lasting.map((n) => n.end - n.start));
    // what of it is on two strings at once, also under or over a note from before
    const [from, to] = [stroke.notes[0].start, bow[k + 1]?.notes[0].start ?? full[k]];
    const long = lasting.reduce((sum, n) => sum + n.end - n.start, 0);
    stroke.low = long && lasting.reduce((sum, n) => sum + (n.string < 2 ? n.end - n.start : 0), 0) / long;
    stroke.onTwo = bowedDuring(from).filter((o) => !o.rolled && !o.grace && o.start <= from + 1e-6 && o.end > from + 1e-6).length > 1;
    const together = lasting.map((n) => {
      const beside = bowedDuring(n.start).filter((o) => o.string !== n.string && !o.rolled && !o.grace && o.start <= n.start + 1e-6 && o.end > n.start + 1e-6 && (o.start < n.start - 1e-6 || o.string < n.string));
      return Math.max(0, ...beside.map((o) => Math.min(o.end, n.end, to) - n.start));
    });
    stroke.paired = Math.min(1, together.reduce((sum, t) => sum + t, 0) / Math.max(1e-6, full[k] - from));
  });
  if (style.crossings) {
    const times = [...new Set(bowed.map((n) => n.start))].sort((a, b) => a - b);
    const held = times.map((time) => ({ time, strings: bowedDuring(time).filter((n) => n.start <= time + 1e-6 && n.end > time + 1e-6).map((n) => n.string) }));
    const around = crossingsAround(held, bow.map(({ notes: [{ start: from }] }, k) => ({ from, to: bow[k + 1]?.notes[0].start ?? full[k] })));
    bow.forEach((stroke, k) => (stroke.crosses = Math.min(1, style.crossings! * around[k])));
  }
  // how loud each note comes out, for the bow to even out
  const loudAt = (notes: PlannedNote[]): number => {
    const contact = contactFor(notes, 1, on.instrument);
    return levelOf(on.instrument, notes, contact);
  };
  const evenly = unders.map((under) =>
    under.map((n, i) => {
      const others = plannedDuring(n.start, n.end).filter((o) => o !== n && o.start < n.end - 1e-6 && o.end > n.start + 1e-6);
      // two that are held together for most of the note are as loud as both; what else there is, chords spread out and passing notes, is left alone
      const beside = n.rolled || n.grace ? undefined : others.find((o) => !o.rolled && !o.grace && o.string !== n.string && Math.min(o.end, n.end) - Math.max(o.start, n.start) > 0.5 * (n.end - n.start));
      const level = !others.length ? loudAt([n]) : beside && loudAt([n, beside]);
      return { time: n.start, seconds: n.end - n.start, string: n.string, turns: !i, most: mostGentle(on.instrument, n.string, n.stop), level, high: n.freq > SHORT.from, own: undefined as number | undefined };
    })
  );
  if (style.even) {
    const line = evenly.flat();
    evenLine(line, style.even).forEach((own, i) => {
      if (own) Object.assign(line[i], { own, level: line[i].level! + own });
    });
  }
  if (style.even && style.baroque) leanOnBass(bow, unders, evenly);
  markLight(bow, full, bowStyle);
  bowStyle.shares = evenOut(bow, full, evenly, bow.map((_, k) => k > 0 && joins[k - 1].gap < 0.02), bowStyle);
  // what comes of it, in the player's inner ear
  // all that sounds in the middle of each note
  const beside = evenly.map((notes, k) =>
    notes.map(({ time, seconds }, i) => {
      const held = plannedDuring(time, time + seconds).filter((n) => !n.rolled && !n.grace && n.start < time + 0.5 * seconds && n.end > time + 0.5 * seconds);
      const under = held.length ? held : [unders[k][i]];
      // for a bow at the far end of the string: its distance and its speed come to that
      // two strings share the weight of one bow, and come out no louder than one: taken for the sum of both, chords were given too little bow, and were 3 dB softer than they were meant to be
      return { under, loud: under.reduce((sum, n) => sum + 10 ** (noteLevel(on.instrument, n.string, n.freq, 0) / 10), 0) / under.length };
    })
  );
  bowStyle.hears = (places, ends) => {
    const strokes: Action[] = [];
    // without the moment when the bow lightens to hide a slide: that is meant, and not to be made up for
    const { distances } = drawBow(strokes, bow, ends, bowStyle, [], places);
    let [s, d] = [0, 0];
    return evenly.map((notes, k) =>
      notes.flatMap(({ time, seconds, level }, i) => {
        if (level === undefined) return [];
        const until = Math.min(time + seconds, ends[k]);
        const { under, loud } = beside[k][i];
        const crosses = i > 0 && unders[k][i - 1].string !== unders[k][i].string;
        const caught = unders[k][i].stop === 0 && unders[k][i].string === SLOW_TO_SWING[on.instrument];
        // a quick bow turns before it has all of its speed, and each new one takes a moment to have it
        const reaches = keyRamp(ends[k] - bow[k].notes[0].start) ** 2 * (1 - Math.min(0.5, (!i ? TURNS_S : crosses ? ROLLS_S : 0) / seconds)) * (crosses && caught ? CATCH.speed ** 2 : 1);
        // the note before can sound on into this one
        while (s && strokes[s].time > time + 1e-6) s--;
        while (d && distances[d].time > time + 1e-6) d--;
        let power = 0;
        const times = Array.from({ length: 5 }, (_, j) => time + ((until - time) * (j + 0.5)) / 5);
        for (const t of times) {
          while (strokes[s + 1]?.time <= t + 1e-6) s++;
          while (distances[d + 1]?.time <= t + 1e-6) d++;
          const contact = placedFor(under, distances[d], on.instrument);
          power += loud * ((strokes[s].speed ?? 0) / (1 - contact)) ** 2;
        }
        return [{ time, seconds, level: 10 * Math.log10(Math.max(1e-9, (power / times.length) * reaches)), ...(unders[k][i].grace && { passing: true }) }];
      })
    );
  };
  // the bow is planned ahead, and a retake takes time from the note before it
  const { places, ends } = planBow(bow, full, joins, bowStyle);
  ends.forEach((end, k) => {
    if (end !== full[k]) for (const n of finals[k]) n.end = end;
  });

  // a rest is breath enough
  const breaths = bow.flatMap(({ dir, notes: [{ event }] }, k) =>
    k && places[k].retake && joins[k - 1].gap < places[k].takes && dir === 1 && Number.isInteger(event.beat) ? [{ tick: event.tick, seconds: places[k].takes, beat: event.beatTicks }] : []
  );

  // what the hands do comes after that, if the music need not make room for a breath first
  const finish = (): VoicesPlan => {
    if (together === "pure") {
      const strokes: Action[] = [];
      const { distances } = drawBow(strokes, bow, ends, bowStyle, [], places);
      // the last of these by `time`
      const latest = <T extends { time: number }>(list: T[], time: number): T => {
        let [lo, hi] = [0, list.length];
        while (hi - lo > 1) {
          const mid = (lo + hi) >> 1;
          if (list[mid].time <= time + 1e-6) lo = mid;
          else hi = mid;
        }
        return list[lo];
      };
      const starts = strokes.flatMap((a) => (a.bow ? [a] : [])).map(({ time, rings = 0, gathers }, k) => ({ time, rings, gathers, lasts: ends[k] - time }));
      placeByEar(on, planned, (time) => {
        const { time: start, lasts, ...stroke } = latest(starts, time);
        const { distance, closer } = latest(distances, time);
        return { speed: latest(strokes, time).speed! * ringingSpeed(stroke, lasts, Math.max(0, time - start)), distance, closer };
      });
    }

    // --- hands: at every start and end, what is held
    const actions: Action[] = [];
    const times = [...new Set(planned.flatMap((n) => [n.start, n.end]))].sort((a, b) => a - b).filter((t, i, all) => i === 0 || t - all[i - 1] > 1e-6);
    const at = (t: number): PlannedNote[] => plannedDuring(t).filter((n) => n.start <= t + 1e-6 && n.end > t + 1e-6);
    let under = new Map<number, number>(); // stops under the bow, by string
    times.forEach((t) => {
      const now = at(t);
      if (now.length > 2) throw new Error(`three strings at once at ${t} s`);
      const a: Action = { time: t };
      actions.push(a);
      if (!now.length) {
        a.bow = 0;
        return;
      }
      const same = now.length === under.size && now.every((n) => under.get(n.string) === n.stop);
      if (now.length === 2 && !same) {
        a.hold = now.map(({ string, stop }) => ({ string, stop }));
        if ([...ready].some((r) => atOnce(r, t))) a.ready = true;
      } else if (!same) {
        const [n] = now;
        if (under.size !== 1 || !under.has(n.string)) a.string = n.string;
        if (under.get(n.string) !== n.stop) a.stop = n.stop;
      }
      under = new Map(now.map((n) => [n.string, n.stop]));
      const plucked = now.find((n) => n.plucked && atOnce(n.start, t));
      if (plucked) {
        a.bow = 0;
        a.pluck = pluckPoint(plucked, planned);
      }
    });
    // --- the fingers that stay down where the bow has left
    const harmony = chords.map((c) => ({ from: seconds(c.tick), until: seconds(c.tick + c.ticks), name: c.name }));
    const kept = keepDown(planned, ring, on.hand, (t) => harmony.find((c) => c.from <= t + 1e-6 && c.until > t + 1e-6)?.name, harmony.map((c) => c.from));
    for (const { note, from, leaves } of landEarly(planned, kept, on.hand)) {
      const a = actions.find((x) => atOnce(x.time, note.start));
      if (a) (a.early ??= []).push({ string: note.string, stop: note.stop, ahead: note.start - from, leaves });
    }
    if (style.rolls !== 0) {
      for (const { note, from, seconds } of rollsOver(planned, on.hand)) {
        const a = actions.find((x) => atOnce(x.time, note.start));
        if (a?.string === note.string) a.rollsOff = { string: from.string, stop: from.stop, seconds: seconds * (style.rolls ?? 1) };
      }
    }
    const heard = slidesIn(planned, slides, style.baroque, on.hand);
    for (const a of actions) if (a.stop && heard.arrived.some((t) => atOnce(t, a.time))) delete a.stop;
    actions.push(...heard.actions);
    const { retakes, distances } = drawBow(actions, bow, ends, bowStyle, heard.light, places);
    firmlyInto(actions, bow, evenly, on.instrument);
    if (style.gentle) letIn(actions, bow, evenly, Math.min(1, style.gentle));
    // how far out that is for the notes that are held, which may keep it in
    const outAt = (bow: BowDistance, time: number): number => {
      const held = at(time);
      return held.length ? 1 - placedFor(held, bow, on.instrument) : bow.distance * (bow.closer ?? 1);
    };
    placeContact(actions, times, reachSteps(distances, !!style.shape, outAt), at, on.instrument);
    keepFingers(actions, kept);
    return { kept, notes: planned, actions, compromises, retakes, seconds, shifts, slides: heard.kinds, slower };
  };
  return { breaths, finish };
}

/** Small notes that leap by this much (semitones) are a chord written out, and roll over neighbouring strings. It is not for want of reach: a hand spans a sixth on one string, and more further up. But counted as a slur, which
 * costs for each string it crosses, La Folia's chords went two octaves up the D string. Thirds are left alone: in the Caprice's first variation this took the hand higher up the lower strings. */
const CHORD_LEAP = 6;

/** A lift before a note on the same string is heard as a gap, as the new note stops what still rings. Before one on another string the old one rings on into it, and the same lift is heard as half as
 * long. So that they match, the player lifts for this much longer there, and for less where the bow stays on its string. After notes shorter than `from` (seconds) they do match.
 * No longer than `most`, or it would be a rest, in which the bow is taken back. */
const MATCHED = { leaves: 1.2, stays: 0.85, from: 0.15, most: 0.14 };

/** What a new bow loses of its note to turning round (seconds at full loudness). */
const TURNS_S = 0.03;
/** ...and one that rolls over to another string. */
const ROLLS_S = 0.04;

/** A cello note with its own bow that is shorter than this (seconds) has no time to recover from a start an octave high, so however soft it is, the bow stays as near the bridge as BRIDGE_SHARE says. */
const RECOVERS_S = 0.25;

/** Adds the contact point to the actions, where it changes: what the notes held at a time want, and
 * how loud they are, and lightens the bow where it goes further out for being faster. `times` are the notes' starts and ends, and `reach` how far out the bow is. */
export function placeContact(actions: Action[], times: number[], reach: BowDistance[], at: (time: number) => PlannedNote[], instrument: InstrumentName): void {
  let before: number | undefined;
  let next = 0;
  let distance = 1;
  let further = 1;
  let closer = 1;
  let force: number | undefined; // as planned, for a bow no further out than usual
  let lighter = 1;
  const inOrder = [...actions].sort((a, b) => a.time - b.time);
  let first = 0; // of those that are not over
  const planned = new Map(actions.flatMap((a) => (a.force === undefined ? [] : [[a, a.force] as const]))); // two of the times can be one action
  for (const time of [...new Set([...times, ...reach.map((r) => r.time), ...[...planned.keys()].map((a) => a.time)])].sort((a, b) => a - b)) {
    while (reach[next]?.time <= time + 1e-6) ({ distance, further = 1, closer = 1 } = reach[next++]);
    while (inOrder[first]?.time <= time - 1e-6) first++;
    const now: Action[] = [];
    for (let i = first; inOrder[i]?.time < time + 1e-6; i++) now.push(inOrder[i]);
    const weighted = now.filter((a) => planned.has(a));
    if (weighted.length) force = planned.get(weighted[weighted.length - 1]);
    const held = at(time);
    if (!held.length) continue; // off the string
    const safe = instrument === "cello" && held.length === 1 && !held[0].slurred && held[0].end - held[0].start < RECOVERS_S ? 1 - STANDS_OUT.cello * BRIDGE_SHARE * (1 - held[0].stop) : 0;
    const near = (most: number): number => 1 - (1 - Math.max(safe, most)) * closer;
    const contact = near(contactFor(held, distance, instrument));
    // the least weight goes with 1 / distance squared: as far as it does get further out
    const usual = near(contactFor(held, distance / further, instrument));
    const share = ((1 - usual) / (1 - contact)) ** 2;
    for (const a of weighted) a.force = planned.get(a)! * share;
    const change: Partial<Action> = {};
    if (contact !== before) change.contact = contact;
    if (force !== undefined && !weighted.length && Math.abs(share - lighter) > 1e-6) change.force = force * share;
    before = contact;
    lighter = share;
    if (!Object.keys(change).length) continue;
    if (now.length) Object.assign(now[0], change);
    else actions.push({ time, ...change });
  }
  actions.sort((a, b) => a.time - b.time);
}

/** Adds the fingers that stay down to the actions, where they change. */
function keepFingers(actions: Action[], kept: Kept[]): void {
  let before = "";
  for (const time of [...new Set(kept.flatMap((k) => [k.from, k.until]))].filter(Number.isFinite).sort((a, b) => a - b)) {
    const keep = [...new Set(kept.filter((k) => k.from <= time + 1e-6 && k.until > time + 1e-6).map((k) => k.note.string))].sort();
    if (keep.join() === before) continue;
    before = keep.join();
    const there = actions.find((a) => Math.abs(a.time - time) < 1e-6);
    if (there) there.keep = keep;
    else actions.push({ time, keep });
  }
  actions.sort((a, b) => a.time - b.time);
}
