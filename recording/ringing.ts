/**
 * Fingers left down: the player's skill at letting a chord ring. When the bow leaves a
 * stopped string, the finger stays where it is, firmly, for as long as the hand can spare it and
 * the note belongs with what follows. Lifted or slack, it would damp the string at once.
 * What the hand can hold is body.ts's; how long the string then rings is the violin's.
 */
import { HANDS, grips } from "./body";
import type { Grip, Hand } from "./body";
import { chordTones } from "./chords";
import type { PlannedNote } from "./plan";

/** Which fingers stay: none, all that the hand can leave, or those whose note goes with the next ones. */
export const RINGS = { off: "none", chord: "those whose note belongs to the harmony", all: "all that the hand can leave" };
export type Ring = keyof typeof RINGS;
export const isRing = (s: string): s is Ring => Object.prototype.hasOwnProperty.call(RINGS, s);

/** A finger that stays on a string without the bow. */
export interface Kept {
  note: PlannedNote;
  from: number; // seconds
  until: number;
}

/** The most that a hand stretches further just to let a note ring (see Grip.strain). To stay as it is costs nothing. */
const EASY = 0.25;

const same = (a: number, b: number): boolean => Math.abs(a - b) < 1e-6;
const semisOf = (n: PlannedNote): number => Math.round(-12 * Math.log2(1 - n.stop));
const pitchOf = (n: PlannedNote): number => Math.round(69 + 12 * Math.log2(n.freq / 440));

/** Do two notes rub, a second or a seventh apart in any octave? */
function rubs(a: number, b: number): boolean {
  const apart = Math.abs(a - b) % 12;
  return apart === 1 || apart === 2 || apart === 10 || apart === 11;
}

/** The fingers left down in these notes, sorted by start. `chordAt` names the harmony, if the score does. */
export function keepDown(notes: PlannedNote[], ring: Ring, hand: Hand = HANDS.violin, chordAt: (time: number) => string | undefined = () => undefined): Kept[] {
  if (ring === "off") return [];
  const starts = [...new Set(notes.map((n) => n.start))].sort((a, b) => a - b);
  const at = new Map(starts.map((t) => [t, notes.filter((n) => n.start <= t + 1e-6 && n.end > t + 1e-6)]));
  const out: Kept[] = [];
  const down: Kept[] = [];
  let stretched = 0; // the hand, as it was for the notes before

  /** Can the hand play `now` with these fingers still down? */
  const strainOf = (kept: Kept[], now: PlannedNote[]): number => {
    const held = [...kept.map((k) => k.note), ...now].filter((n) => n.stop > 0);
    const at = held[0]?.hand;
    if (at === undefined) return 0;
    if (now.some((n) => n.hand !== undefined && n.hand !== at)) return Infinity;
    const fits = (f: Grip["fingers"], n: PlannedNote): boolean => f.some((x) => x.string === n.string && x.semis === semisOf(n) && x.finger === n.finger);
    const ways = grips(held.map((n) => ({ string: n.string, semis: semisOf(n) })), hand).filter((g) => g.hand === at && held.every((n) => fits(g.fingers, n)));
    return Math.min(...ways.map((g) => g.strain));
  };
  const canHold = (kept: Kept[], now: PlannedNote[]): boolean => {
    const alone = strainOf([], now);
    return strainOf(kept, now) <= Math.max(Number.isFinite(alone) ? alone + EASY : EASY, stretched);
  };
  const belongs = (n: PlannedNote, now: PlannedNote[], time: number): boolean => {
    if (ring === "all") return true;
    const chord = chordAt(time);
    if (chord) return chordTones(chord).has(pitchOf(n) % 12);
    return !now.some((o) => rubs(pitchOf(n), pitchOf(o)));
  };

  for (const t of starts) {
    const now = at.get(t)!;
    // the notes whose string the bow is just leaving
    for (const n of notes) {
      if (n.start < t - 1e-6 && n.stop > 0 && n.finger && !n.plucked && n.hand !== undefined && (same(n.end, t) || (n.end < t && !starts.some((s) => s >= n.end - 1e-6 && s < t - 1e-6))) && !now.some((o) => o.string === n.string)) {
        down.push({ note: n, from: n.end, until: Infinity });
      }
    }
    // the bow is on that string again, or the note does not belong
    const lift = (k: Kept): void => {
      down.splice(down.indexOf(k), 1);
      k.until = t;
      if (k.until > k.from + 1e-6) out.push(k);
    };
    for (const k of [...down]) if (now.some((o) => o.string === k.note.string) || !belongs(k.note, now, t)) lift(k);
    // the latest is the last to be given up
    while (down.length && !canHold(down, now)) {
      const alone = down.find((k) => !canHold([k], now));
      lift(alone ?? down[0]);
    }
    const strain = strainOf(down, now);
    stretched = Number.isFinite(strain) ? strain : 0;
  }
  out.push(...down);
  return out.sort((a, b) => a.from - b.from);
}
