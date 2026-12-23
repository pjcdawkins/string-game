/**
 * Plans music in several voices for one bow on two strings: which notes sound
 * together, on which strings, and how chords are rolled. plan.ts does the rest
 * (time, tuning) and calls this for a score played with its chords held.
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
 * - Bowing follows the first voice. A note that enters under a held one does not
 *   change the bow. A chord of three or more is played down-bow, with a retake.
 * - The bow is slower than for separate notes (HELD_SPEED).
 * - Tuning: two notes held together are pure with each other (tuneTogether).
 * - Stress works as in plan.ts, but only by lightening the weaker beats. Where the
 *   score names the beats' weights, a note held into a weak one eases off. Up bows are
 *   not lightened, nor are articulation, p and f played.
 * - Trills are plan.ts's, on one string, over whatever is held on the other. The
 *   written note is tuned as if it were held, and so is the note above where the trill
 *   leans on it. Elsewhere the note above keeps its own place.
 */
import { WHOLE, midi, pitchName } from "./score";
import type { Pitch } from "./score";
import type { Action, Event, PlannedNote, Together, TrillNote } from "./plan";
import { CONTACT, COST, FORCE, MAX_STOP, OPEN_MIDI, SPEED, shareBow, trillLean, trillNotes, trillText } from "./plan";
import { OPEN_FREQ, agreement } from "../src/intonation";

/** Time on each lower pair of a rolled chord, if the chord is long enough. Any
 * shorter and more of the upper notes miss (scripts/double-stops.mjs moves). */
const ROLL_S = 0.12;

/** Held music is played a little slower than separate notes: at 0.28 in the model's
 * units, not 0.32. The strings sharpen as they are driven harder, not all alike, and
 * two of them have to agree. See MODEL_NOTES "Double stops". */
const HELD_SPEED = 0.875;

/** The strongest beats' speed. Stress only lightens the others from there: any faster
 * and the strings would no longer be in tune with each other. Pressure follows speed. */
const STRONGEST = 1.08;
/** A stroke held into a weaker beat eases off to that beat's weight over this time. */
const EASE_S = 0.3;
const EASE_STEPS = 6;

const DOUBLE_COST = {
  reach: 4, // two fingers six semitones apart along the strings...
  tooFar: 100, // ...and more
  fifth: 1, // one finger across two strings
  cut: 3, // per quarter note that a held note loses
  gap: 8, // a chord with a string missing in the middle
};

interface Sounding {
  pitch: Pitch;
  midi: number;
  start: number; // ticks
  end: number;
  event: Event;
  /** For a trill: the note above, and when the trill ends (ticks; a tie can go on). */
  trill?: { pitch: Pitch; midi: number; until: number };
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

const semis = (n: Sounding, string: number): number => n.midi - OPEN_MIDI[string];

/** What it takes to hold these at once, a trill's upper note included. */
function reach(notes: Sounding[], held: Held[]): number {
  const stops = held
    .flatMap(({ note, string }) => [notes[note].midi, notes[note].trill?.midi ?? notes[note].midi].map((m) => m - OPEN_MIDI[string]))
    .filter((s) => s > 0);
  if (stops.length < 2) return 0;
  const span = Math.max(...stops) - Math.min(...stops);
  const barred = held.some((a) =>
    held.some((b) => adjacent(a.string, b.string) && stops.length && semis(notes[a.note], a.string) > 0 && semis(notes[a.note], a.string) === semis(notes[b.note], b.string))
  );
  return (span > 6 ? DOUBLE_COST.tooFar : span === 6 ? DOUBLE_COST.reach : 0) + (barred ? DOUBLE_COST.fifth : 0);
}

const middle = (held: Held[]): number => held.reduce((sum, h) => sum + h.string, 0) / held.length;

/** Every way to put `fresh` (low to high) on rising strings. */
function* placements(notes: Sounding[], fresh: number[], from = 0): Generator<Held[]> {
  if (!fresh.length) {
    yield [];
    return;
  }
  for (let string = from; string < 4; string++) {
    const s = semis(notes[fresh[0]], string);
    if (s < 0 || s > MAX_STOP) continue;
    for (const rest of placements(notes, fresh.slice(1), string + 1)) yield [{ note: fresh[0], string }, ...rest];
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
 * strings. Of two stopped notes that start together, G, D, A and E stay, as everywhere
 * the notes that match the open strings; failing that the lower one does. A note alone
 * keeps its fixed place, so the same note can differ by up to a comma nearby.
 */
function tuneTogether(notes: PlannedNote[]): void {
  const settled = new Set<PlannedNote>();
  const anchor = (n: PlannedNote): number => (n.stop === 0 ? 2 : /^[GDAE]\d/.test(n.name) ? 1 : 0);
  const order = [...notes].sort((a, b) => a.start - b.start || anchor(b) - anchor(a) || a.freq - b.freq);
  for (const n of order) {
    const other = n.stop > 0 && [...settled].find((o) => o.start <= n.start + 1e-6 && o.end > n.start + 1e-6);
    settled.add(n);
    if (!other) continue;
    n.freq = pureWith(n.freq, other.freq);
    n.stop = 1 - OPEN_FREQ[n.string] / n.freq;
  }
}

/** Splits a trilled note into its short ones, slurred on the same string. `above` is the
 * other note's place by the key, and `lean` its place where the trill leans on it. The
 * short ones are too quick to beat against the other string. */
function playTrill(n: PlannedNote, notes: TrillNote[], name: string, above: number, lean: number): PlannedNote[] {
  return notes.map(({ above: up, at, lasts }, i) => {
    const freq = !up ? n.freq : i === 0 ? lean : above;
    return {
      ...n,
      ...(up ? { name, freq, stop: 1 - OPEN_FREQ[n.string] / freq } : {}),
      start: n.start + at,
      end: i < notes.length - 1 ? n.start + at + lasts : n.end,
      slurred: n.slurred || i > 0,
    };
  });
}

export interface HeldPlan {
  notes: PlannedNote[];
  actions: Action[];
  compromises: string[];
  retakes: number;
}

export function planHeld(
  events: Event[],
  extra: Event[],
  seconds: (tick: number) => number,
  frequency: (p: Pitch, string: number) => { freq: number; avoidOpen: boolean },
  /** `at`: how strong a beat of the bar is, 1 the strongest; `beat` in ticks.
   * `ease`: held notes give way on weaker beats too, as the score names their weights. */
  weights: { at: (beat: number) => number; beat: number; beats: number; ease: boolean },
  trills: { above: (p: Pitch) => Pitch; baroque: boolean },
  together: Together = "pure"
): HeldPlan {
  const compromises: string[] = [];
  const where = (e: Event): string => `bar ${e.bar}, beat ${+e.beat.toFixed(2)}`;

  // --- what sounds from when to when, ties joined, and where the bow changes
  const notes: Sounding[] = [];
  const strokes = new Set<number>(); // ticks
  const starts = new Map<number, "upbeat" | "bar">();
  const slurredFrom = new Set<number>();
  // in time order through all the voices: a tie can lead into a chord of another voice
  const main = new Set(events);
  const tied: Sounding[] = [];
  let inSlur = false;
  for (const event of [...events, ...extra].sort((a, b) => a.tick - b.tick)) {
    const { item } = event;
    const end = event.tick + item.length;
    if (event.start) {
      inSlur = false;
      starts.set(event.tick, event.start);
    }
    let carried = 0;
    for (const pitch of item.pitches) {
      const before = tied.findIndex((n) => n.end === event.tick && n.midi === midi(pitch));
      let note: Sounding;
      if (before >= 0) {
        [note] = tied.splice(before, 1); // that tie is used up
        note.end = end;
        carried++;
      } else {
        note = { pitch, midi: midi(pitch), start: event.tick, end, event };
        notes.push(note);
      }
      if (item.tie) tied.push(note);
    }
    if (item.trill) {
      const top = notes.filter((n) => n.event === event).sort((a, b) => b.midi - a.midi)[0];
      if (top && top.midi === Math.max(...item.pitches.map(midi))) {
        const pitch = trills.above(top.pitch);
        top.trill = { pitch, midi: midi(pitch), until: end };
      } else compromises.push(`${where(event)}: trill on a note tied to the one before, played plain`);
    }
    if (!main.has(event)) continue;
    if (item.pitches.length > carried) (inSlur ? slurredFrom : strokes).add(event.tick);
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

  // --- strings, over the whole piece
  let choices: Choice[] = [{ cost: 0, held: [], steps: [], from: null }];
  for (const t of ticks) {
    const fresh = groups.get(t)!;
    const best = new Map<string, Choice>();
    for (const from of choices) {
      const still = from.held.filter((h) => notes[h.note].end > t);
      for (const placed of placements(notes, fresh)) {
        const way = steps(placed);
        const arrival = way[way.length - 1];
        const own = placed.reduce((sum, h) => {
          const s = semis(notes[h.note], h.string);
          if (s === 0) return sum + (frequency(notes[h.note].pitch, h.string).avoidOpen ? COST.falseOpen : 0);
          return sum + (s < 7 ? 0 : s === 7 ? COST.fourthFinger : COST.shift + (s - 8) * COST.shiftStep);
        }, 0);
        const strings = placed.map((h) => h.string);
        const gaps = strings.slice(1).filter((s, i) => s - strings[i] > 1).length * DOUBLE_COST.gap;
        const companions = way.length === 1 && arrival.length === 1 ? still.filter((h) => adjacent(h.string, arrival[0].string)) : [];
        for (const keep of [undefined, ...companions]) {
          const held = keep ? [...arrival, keep] : arrival;
          const cut = still.filter((h) => h !== keep).reduce((sum, h) => sum + (notes[h.note].end - t) / (WHOLE / 4), 0);
          // a string that is only added or left out is half a crossing
          const first = way.length > 1 ? way[0] : held;
          const moved = from.held.length
            ? Math.abs(middle(first) - middle(from.held)) * (strokes.has(t) ? COST.crossing : COST.slurredCrossing)
            : 0;
          const cost = from.cost + own + gaps + moved + reach(notes, keep ? held : placed) + cut * DOUBLE_COST.cut;
          const key = held.map((h) => `${h.note}:${h.string}`).sort().join(" ");
          if (cost < (best.get(key)?.cost ?? Infinity)) best.set(key, { cost, held, steps: way, from });
        }
      }
    }
    choices = [...best.values()];
    if (!choices.length) throw new Error(`${where(notes[fresh[0]].event)}: cannot be fingered`);
  }
  const path: Choice[] = [];
  for (let c: Choice | null = choices.reduce((a, b) => (b.cost < a.cost ? b : a)); c?.from; c = c.from) path.unshift(c);

  // --- when each note really sounds
  let planned: PlannedNote[] = [];
  const trilled = new Map<PlannedNote, Sounding>();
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
    const next = Math.min(ticks[i + 1] ?? Infinity, ...choice.steps.flat().map((h) => notes[h.note].end));
    const way = choice.steps;
    const roll = Math.min(ROLL_S, (seconds(next) - at) / 2 / Math.max(1, way.length - 1));
    if (way.length > 1) {
      const names = (held: Held[]): string => held.map((h) => pitchName(notes[h.note].pitch)).join(" ");
      compromises.push(`${where(notes[way[0][0].note].event)}: chord rolled, ${way.map(names).join(" then ")}`);
    }
    for (const h of new Map(way.flat().map((x) => [x.note, x])).values()) {
      const n = notes[h.note];
      const first = way.findIndex((step) => step.includes(h));
      const final = way.reduce((found, step, k) => (step.includes(h) ? k : found), 0);
      const open = semis(n, h.string) === 0;
      const freq = open ? OPEN_FREQ[h.string] : frequency(n.pitch, h.string).freq;
      const rolled = final < way.length - 1;
      const p: PlannedNote = {
        bar: n.event.bar,
        beat: n.event.beat,
        name: pitchName(n.pitch),
        freq,
        string: h.string,
        stop: open ? 0 : 1 - OPEN_FREQ[h.string] / freq,
        start: at + first * roll,
        end: rolled ? at + (final + 1) * roll : seconds(n.end),
        slurred: first > 0 || !strokes.has(t),
        rolled,
      };
      if (first > 0) ready.add(p.start);
      planned.push(p);
      if (n.trill) trilled.set(p, n);
      if (!rolled) sounding.set(h.note, p);
    }
  });
  planned.sort((a, b) => a.start - b.start || a.string - b.string);
  if (together === "pure") tuneTogether(planned);
  const whole = planned;
  planned = whole.flatMap((p) => {
    const n = trilled.get(p);
    if (!n?.trill) return [p];
    const { pitch, until } = n.trill;
    const trill = trillNotes(Math.min(seconds(until), p.end) - p.start, trillLean(trills.baroque, n.event.before, n.midi, n.trill.midi, !strokes.has(n.start)));
    compromises.push(`${where(n.event)}: ${trillText(p.name, trill)}`);
    const above = frequency(pitch, p.string).freq;
    const other = together === "pure" && whole.find((o) => o !== p && o.start <= p.start + 1e-6 && o.end > p.start + 1e-6);
    return playTrill(p, trill, pitchName(pitch), above, other ? pureWith(above, other.freq) : above);
  });
  planned.sort((a, b) => a.start - b.start || a.string - b.string);

  // --- hands: at every start and end, what is held and what the bow does
  const actions: Action[] = [];
  const times = [...new Set(planned.flatMap((n) => [n.start, n.end]))].sort((a, b) => a - b).filter((t, i, all) => i === 0 || t - all[i - 1] > 1e-6);
  const at = (t: number): PlannedNote[] => planned.filter((n) => n.start <= t + 1e-6 && n.end > t + 1e-6);
  const bowChange = new Map([...strokes].map((t) => [seconds(t), t]));
  const changes = [...bowChange.keys()].sort((a, b) => a - b);
  // `times` keeps one of two that differ only by rounding, which may not be the one asked for
  const near = (all: Iterable<number>, t: number): number | undefined => [...all].find((s) => Math.abs(s - t) < 1e-6);
  let dir: -1 | 1 = 1;
  let bowX = 0;
  let retakes = 0;
  let hand = new Map<number, number>(); // stops under the bow, by string
  times.forEach((t, i) => {
    const now = at(t);
    if (now.length > 2) throw new Error(`three strings at once at ${t} s`);
    const a: Action = { time: t };
    if (!now.length) {
      actions.push({ ...a, bow: 0 });
      return;
    }
    if (i === 0) a.contact = CONTACT;
    const same = now.length === hand.size && now.every((n) => hand.get(n.string) === n.stop);
    if (now.length === 2 && !same) {
      a.hold = now.map(({ string, stop }) => ({ string, stop }));
      if (near(ready, t) !== undefined) a.ready = true;
    } else if (!same) {
      const [n] = now;
      if (hand.size !== 1 || !hand.has(n.string)) a.string = n.string;
      if (hand.get(n.string) !== n.stop) a.stop = n.stop;
    }
    hand = new Map(now.map((n) => [n.string, n.stop]));

    const tick = bowChange.get(near(changes, t) ?? NaN);
    if (tick !== undefined) {
      const event = notes[groups.get(tick)![0]].event;
      const start = starts.get(tick);
      const chord = groups.get(tick)!.length > 2;
      dir = start ? (start === "upbeat" ? -1 : 1) : chord ? 1 : dir === 1 ? -1 : 1;
      const lift = times.find((s) => s > t && !at(s).length) ?? t;
      const end = Math.min(changes.find((s) => s > t + 1e-6) ?? Infinity, lift);
      // the weight it starts with, and what weaker beats it is held into take off
      const own = weights.at(event.beat);
      const eased: { time: number; weight: number }[] = [];
      const barAt = tick - (event.beat - 1) * weights.beat;
      let weight = own;
      for (let b = Math.floor(event.beat) + 1; weights.ease && b <= weights.beats; b++) {
        const onBeat = seconds(barAt + (b - 1) * weights.beat);
        if (onBeat >= end - 0.05) break;
        const to = Math.min(weight, weights.at(b));
        const over = Math.min(EASE_S, (onBeat - t) / 2);
        for (let k = 1; k <= EASE_STEPS && to < weight; k++) {
          eased.push({ time: onBeat - over + (over * k) / EASE_STEPS, weight: weight + ((to - weight) * k) / EASE_STEPS });
        }
        weight = to;
      }
      // the bow this takes, as seconds at the opening speed
      let taken = end - t;
      eased.forEach((e, k) => (taken += (e.weight / own - 1) * ((eased[k + 1]?.time ?? end) - e.time)));
      const share = shareBow(bowX, dir, taken, SPEED * HELD_SPEED * STRONGEST * own);
      a.bow = dir;
      a.retake = share.from !== bowX;
      if (a.retake) retakes++;
      a.speed = share.speed;
      a.force = FORCE * own;
      a.bowX = share.from;
      bowX = share.to;
      for (const e of eased) actions.push({ time: e.time, speed: (share.speed * e.weight) / own, force: FORCE * e.weight });
    }
    actions.push(a);
  });
  actions.sort((a, b) => a.time - b.time);
  return { notes: planned, actions, compromises, retakes };
}
