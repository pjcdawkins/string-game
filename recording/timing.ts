/**
 * How the player shapes time: two skills, neither of them a limit. `broadenEnds` is
 * interpretation, and knows nothing of the body. `choosePace` is how fast to go, knowing
 * what the body finds hard. As in practice, a tempo is settled for a whole passage, at which its harder
 * stretches can be played fluently. What is harder or easier than that bends the tempo
 * slowly, over a second or more. No single note is ever waited for: that would put a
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

  const slower = new Map<string, number>();
  for (const name of new Set(named)) {
    const own = load.flatMap((l, i) => (l !== undefined && named[i] === name ? [{ l, time: has(i) }] : [])).sort((a, b) => a.l - b.l);
    let left = SUITS * own.reduce((sum, o) => sum + o.time, 0);
    const suits = own.find((o) => (left -= o.time) <= 0)?.l ?? 1;
    slower.set(name, Math.max(1, suits));
  }

  // bends: what is left, blurred, so that it comes and goes like a phrase
  const base = named.map((name) => slower.get(name)!);
  const left = load.map((l, i) => (l === undefined ? 1 : Math.min(SLOWEST, Math.max(FASTEST, l / base[i]))));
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
    return Math.max(1, base[i] * (sum / weight)); // never faster than written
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

/** Where a section stops: the end of a passage, or only of a part of it. */
export interface End {
  tick: number;
  passage: boolean;
}

/** How much longer the last beats before an end are. Measured from one violinist's
 * Caprice; the last of a passage includes the breath before the next. */
const BROADER = { passage: [1.05, 1.17, 1.4, 1.66], part: [1, 1.13] };
const STEPS = 8; // the tempo falls away in this many steps a beat

/** `seconds`, broadening towards each end; `rubato` scales by how much. */
export function broadenEnds(seconds: (tick: number) => number, ends: End[], beat: number, rubato: number): (tick: number) => number {
  const steps = ends.flatMap(({ tick, passage }) => {
    const beats = passage ? BROADER.passage : BROADER.part;
    return Array.from({ length: beats.length * STEPS }, (_, i) => {
      const from = tick - beats.length * beat + (i * beat) / STEPS;
      // each beat's figure holds at its middle
      const x = (i + 0.5) / STEPS - 0.5;
      const k = Math.floor(x);
      const [a, b] = [beats[k] ?? 1, beats[k + 1] ?? beats[k] + (beats[k] - (beats[k - 1] ?? 1))];
      return { from, to: from + beat / STEPS, more: rubato * (a + (b - a) * (x - k) - 1) };
    });
  });
  return (tick) => {
    let time = seconds(tick);
    for (const { from, to, more } of steps) {
      if (tick <= from) break;
      time += more * (seconds(Math.min(tick, to)) - seconds(from));
    }
    return time;
  };
}
