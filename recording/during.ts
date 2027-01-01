/** A little more than any two times that are meant to be the same differ by (seconds). */
const SAME_S = 1e-3;

/**
 * For a list in order of `start`: the notes that could sound at some time between two others, or just touch them, in the same order, for a closer look.
 * A long piece has thousands of notes, and asking all of them for each took seconds. Notes may end sooner later on, but not later.
 */
export function during<T extends { start: number; end: number }>(notes: T[]): (from: number, to?: number) => T[] {
  const longest = notes.reduce((most, n) => Math.max(most, n.end - n.start), 0);
  const firstFrom = (time: number): number => {
    let [lo, hi] = [0, notes.length];
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (notes[mid].start < time) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  return (from, to = from) => notes.slice(firstFrom(from - longest - SAME_S), firstFrom(to + SAME_S));
}
