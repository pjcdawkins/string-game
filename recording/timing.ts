/**
 * How the player shapes time: two skills, neither of them a limit. `broadenEnds` is
 * interpretation, and knows nothing of the body. `choosePace` is how fast to go, knowing
 * what the body finds hard. As in practice, a tempo is settled for a whole passage, at which its harder
 * stretches can be played fluently. What is harder or easier than that bends the tempo
 * slowly, over a second or more, and a short run has a shape of its own. No single note is ever waited for: that would put a
 * rhythm where none is written. Nothing is random, and music that asks little of the
 * body stays in strict time.
 */

/** How long a stretch is taken together (seconds). Within it the player borrows from an
 * easy note for a hard one, unheard. */
const STRETCH_S = 0.4;
/** The passage's tempo suits this share of it. */
const SUITS = 0.8;
/** Notes longer than this (seconds) say nothing of how fast to go: they are easy to hold at
 * any tempo, and nobody hurries through them. */
const HELD_S = 0.3;
/** How slowly the tempo bends (seconds, the deviation of a bell curve), and how far. */
const BEND_S = 0.9;
const FASTEST = 0.8;
const SLOWEST = 1.15;

/** A hard run between held notes or rests is not a reason to slow everything. For as long as
 * BURST_S the hands can go faster than they could keep up, by SPRINT; and the player starts
 * the run broadly, hurries through the middle and settles at the end, so that the time it
 * takes sounds meant. After one violinist's Var. 6: see README. */
const SPRINT = 1.5;
const BURST_S = 3;
/** How much longer the first and last notes of a run are than those in the middle, at most. */
const EDGES = 0.45;
/** How much of what such runs lack the rest of the passage gives as well. */
const SHARED = 0.18;

export interface Passage {
  from: number; // tick
  name: string; // passages of the same name go at the same tempo: a repeat, or the two halves of a variation
}

export interface Pace {
  seconds: (tick: number) => number;
  /** How much slower than written each passage goes, by name. */
  slower: Map<string, number>;
}

/** `needs[i]` is how long the body wants from `ticks[i]` to the next. */
export function choosePace(ticks: number[], strict: (tick: number) => number, needs: number[], passages: Passage[]): Pace {
  const at = ticks.map(strict);
  const count = ticks.length - 1;
  const has = (i: number): number => at[i + 1] - at[i];
  const middle = (i: number): number => (at[i] + at[i + 1]) / 2;
  const named = ticks.map((t) => passages.reduce((name, p) => (p.from <= t ? p.name : name), passages[0]?.name ?? ""));

  // how the needs compare with the time there is, around each note, within its passage
  const load = Array.from({ length: count }, (_, i) => {
    let [need, time] = [0, 0];
    const add = (k: number): boolean => {
      if (k < 0 || k >= count || named[k] !== named[i] || has(k) > HELD_S || Math.abs(middle(k) - middle(i)) > STRETCH_S / 2) return false;
      need += needs[k];
      time += has(k);
      return true;
    };
    for (let k = i; add(k); k--);
    for (let k = i + 1; add(k); k++);
    return time ? need / time : undefined;
  });

  const runs = shortRuns(load, needs, (i) => (has(i) > HELD_S ? undefined : has(i)), named);

  /** What suits most of these, by time. */
  const suiting = (own: { l: number; time: number }[]): number => {
    let left = SUITS * own.reduce((sum, o) => sum + o.time, 0);
    return Math.max(1, own.sort((a, b) => a.l - b.l).find((o) => (left -= o.time) <= 0)?.l ?? 1);
  };
  const slower = new Map<string, number>();
  for (const name of new Set(named)) {
    // held notes are easy, and count: or a few grace notes between them would set the tempo
    const own = load.flatMap((l, i) => (named[i] === name ? [{ l: l ?? 1, time: has(i), i }] : []));
    // each counts against the whole passage: a few hard notes do not set its tempo
    const long = suiting(own.map((o) => (runs.has(o.i) ? { ...o, l: 1 } : o)));
    const short = suiting(own.map((o) => (runs.has(o.i) ? o : { ...o, l: 1 })));
    slower.set(name, Math.max(long, 1 + SHARED * (short - 1)));
  }

  // bends: what is left, blurred, so that it comes and goes like a phrase
  const base = named.map((name) => slower.get(name)!);
  const left = load.map((l, i) => (l === undefined || runs.has(i) ? 1 : Math.min(SLOWEST, Math.max(FASTEST, l / base[i]))));
  const bent = left.map((_, i) => {
    let [sum, weight] = [0, 0];
    const add = (k: number): boolean => {
      const away = Math.abs(middle(k) - middle(i)) / BEND_S;
      if (named[k] !== named[i] || (away > 3 && k !== i)) return false;
      const w = has(k) * Math.exp((-away * away) / 2);
      sum += w * left[k];
      weight += w;
      return true;
    };
    for (let k = i; k >= 0 && add(k); k--);
    for (let k = i + 1; k < count && add(k); k++);
    return Math.max(1, base[i] * (sum / weight), runs.get(i) ?? 0); // never faster than written
  });
  if (bent.every((b) => b === 1)) return { seconds: strict, slower };

  const played = [at[0]];
  for (let i = 0; i < count; i++) played.push(played[i] + has(i) * bent[i]);
  return {
    slower,
    seconds: (tick) => {
      let [low, high] = [0, count];
      while (low < high) {
        const mid = (low + high + 1) >> 1;
        if (ticks[mid] <= tick) low = mid;
        else high = mid - 1;
      }
      return played[low] + (strict(tick) - at[low]) * (bent[low] ?? bent[count - 1] ?? 1);
    },
  };
}

/** The hard runs short enough to sprint, and how much slower than written each of their
 * notes goes. `time` is undefined for a held note. */
function shortRuns(load: (number | undefined)[], needs: number[], time: (i: number) => number | undefined, named: string[]): Map<number, number> {
  const out = new Map<number, number>();
  for (let i = 0; i < load.length; ) {
    const run: number[] = [];
    while (i < load.length && time(i) !== undefined && (!run.length || named[i] === named[run[0]])) run.push(i++);
    if (!run.length) {
      i++;
      continue;
    }
    const written = run.reduce((sum, k) => sum + time(k)!, 0);
    const needed = run.reduce((sum, k) => sum + Math.max(needs[k], time(k)!), 0);
    const hard = needed / written;
    if (hard <= 1.05 || needed > BURST_S) continue;
    const edges = Math.min(EDGES, hard - 1);
    let at = 0;
    for (const k of run) {
      const x = (2 * (at + time(k)! / 2)) / written - 1; // -1 to 1 through the run
      at += time(k)!;
      out.set(k, (hard / SPRINT) * (1 + edges * Math.abs(x) ** 3));
    }
  }
  return out;
}

/** Where a section stops: the end of a passage, or only of a part of it. */
export interface End {
  tick: number;
  passage: boolean;
  beat?: number; // its own beat, in ticks, where the metre changes
}

/** How much longer the last beats before an end are. Measured from one violinist's
 * Caprice; the last of a passage includes the breath before the next. */
const BROADER = { passage: [1.05, 1.17, 1.4, 1.66], part: [1, 1.13] };
const STEPS = 8; // the tempo falls away in this many steps a beat

/** The same function, that works out each tick once: a search asks for them over and over. */
export function remembered(seconds: (tick: number) => number): (tick: number) => number {
  const known = new Map<number, number>();
  return (tick) => {
    let time = known.get(tick);
    if (time === undefined) known.set(tick, (time = seconds(tick)));
    return time;
  };
}

/** `seconds`, broadening towards each end; `much` scales by how much. */
export function broadenEnds(seconds: (tick: number) => number, ends: End[], beat: number, much: number): (tick: number) => number {
  const steps = ends.flatMap(({ tick, passage, beat: own = beat }) => {
    const beats = passage ? BROADER.passage : BROADER.part;
    return Array.from({ length: beats.length * STEPS }, (_, i) => {
      const from = tick - beats.length * own + (i * own) / STEPS;
      const to = from + own / STEPS;
      // each beat's figure holds at its middle
      const x = (i + 0.5) / STEPS - 0.5;
      const k = Math.floor(x);
      const [a, b] = [beats[k] ?? 1, beats[k + 1] ?? beats[k] + (beats[k] - (beats[k - 1] ?? 1))];
      // before the music starts there is nothing to broaden
      return { from: Math.max(0, from), to: Math.max(0, to), more: much * (a + (b - a) * (x - k) - 1) };
    });
  });
  steps.sort((a, b) => a.from - b.from); // a short section can end within the broadening of the next
  return (tick) => {
    let time = seconds(tick);
    for (const { from, to, more } of steps) {
      if (tick <= from) break;
      time += more * (seconds(Math.min(tick, to)) - seconds(from));
    }
    return time;
  };
}

/** Where the bow is taken back for a strong beat, and the seconds the arm needs for it. */
export interface Breath {
  tick: number;
  seconds: number;
  beat?: number; // as for End
}
/** What is heard of a breath is the tempo, not the gap: the music makes room for all of the
 * retake, and for this much of a beat more. */
const LINGER = 0.1;
/** That time is given over so many beats before a breath, and taken back after it. */
const GIVE = 2;
const TAKE = 3;

/** At most this share of the time is taken back at once, however many breaths there are to make
 * up for: it then takes longer than TAKE. The notes stay in order whatever the tempo does. */
const HURRY = 0.5;
const GRID = 24; // it is worked out at this many points a beat

/** `seconds`, with room for each breath: how long it is comes from the arm, not from here.
 * Nothing waits. The two beats before broaden little by little, and the next three flow on until
 * the pulse is where it would have been. */
export function takeBreaths(seconds: (tick: number) => number, breaths: Breath[], beat: number): (tick: number) => number {
  if (!breaths.length) return seconds;
  /** How late a note then would be, if any speed would do. */
  const wanted = (tick: number): number => {
    let sum = 0;
    for (const { tick: at, seconds: takes, beat: own = beat } of breaths) {
      const away = (tick - at) / own;
      if (away <= -GIVE || away >= TAKE) continue;
      const late = takes + LINGER * (seconds(at) - seconds(at - own));
      sum += late * (away < 0 ? (1 + away / GIVE) ** 2 : (1 + Math.cos((Math.PI * away) / TAKE)) / 2);
    }
    return sum;
  };
  // where that would hurry too much, how late it is instead
  const step = beat / GRID;
  const first = Math.floor(Math.min(...breaths.map((b) => b.tick - GIVE * (b.beat ?? beat))) / step);
  const last = Math.max(...breaths.map((b) => b.tick + TAKE * (b.beat ?? beat)));
  const points = [{ time: seconds(first * step), late: wanted(first * step), held: false }];
  for (let i = first + 1; ; i++) {
    const before = points[points.length - 1];
    const time = seconds(i * step);
    const want = wanted(i * step);
    const least = before.late - HURRY * (time - before.time);
    points.push({ time, late: Math.max(want, least), held: least > want + 1e-9 });
    if (i * step >= last && (least <= 1e-9 || time <= before.time)) break;
  }
  return (tick) => {
    const time = seconds(tick);
    const k = Math.floor(tick / step) - first;
    const [a, b] = [points[k], points[k + 1]];
    if (!a || !b || !(a.held || b.held)) return time + wanted(tick);
    const along = b.time > a.time ? (time - a.time) / (b.time - a.time) : 0;
    return time + a.late + (b.late - a.late) * along;
  };
}
