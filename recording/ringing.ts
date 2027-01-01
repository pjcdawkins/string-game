/**
 * Fingers left down: the player's skill at letting a chord ring. When the bow leaves a
 * stopped string, the finger stays where it is, firmly, for as long as the hand can spare it and
 * the note belongs with what follows, until the string has died away. Lifted or slack, it would damp the string at once.
 * What the hand can hold is body.ts's; how long the string then rings is the violin's.
 */
import { during } from "./during";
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

/** A stopped string loses so many dB a second once the bow has left it, and more by its frequency, for a fingertip takes a
 * share of each period: as this violin and cello do (MODEL_NOTES "Fingers left down"). */
const DECAY = { always: 11, perHz: 0.1 };
/** Then it has died away under the notes that follow (dB). */
const FAINT_DB = 25;
/** How long the string of a note is worth ringing (seconds): 0.7 s low on the G, 0.3 on the E. */
const ringsFor = (n: PlannedNote): number => FAINT_DB / (DECAY.always + DECAY.perHz * n.freq);
/** A finger that plays the same note again within this time (seconds) stays anyway: it is less work. */
const AGAIN_S = 1.5;

const semisOf = (n: PlannedNote): number => Math.round(-12 * Math.log2(1 - n.stop));
const pitchOf = (n: PlannedNote): number => Math.round(69 + 12 * Math.log2(n.freq / 440));

/** Do two notes rub, a second or a seventh apart in any octave? */
function rubs(a: number, b: number): boolean {
  const apart = Math.abs(a - b) % 12;
  return apart === 1 || apart === 2 || apart === 10 || apart === 11;
}

/** How far the hand stretches to have fingers on all of these, each with its own finger; Infinity if it cannot. */
function strainOf(notes: PlannedNote[], hand: Hand): number {
  const held = notes.filter((n) => n.stop > 0);
  const at = held[0]?.hand;
  if (at === undefined) return 0;
  if (notes.some((n) => n.hand !== undefined && n.hand !== at)) return Infinity;
  const fits = (f: Grip["fingers"], n: PlannedNote): boolean => f.some((x) => x.string === n.string && x.semis === semisOf(n) && x.finger === n.finger);
  const ways = grips(held.map((n) => ({ string: n.string, semis: semisOf(n) })), hand).filter((g) => g.hand === at && held.every((n) => fits(g.fingers, n)));
  return Math.min(...ways.map((g) => g.strain));
}

/** The fingers left down in these notes, sorted by start. `chordAt` names the harmony, if the score does, and it `changes` at these times. */
export function keepDown(notes: PlannedNote[], ring: Ring, hand: Hand = HANDS.violin, chordAt: (time: number) => string | undefined = () => undefined, changes: number[] = []): Kept[] {
  if (ring === "off") return [];
  // whenever something changes: a note starts, one ends under another, or the harmony moves on
  const coming = [...notes].sort((a, b) => a.start - b.start);
  const sounds = during(coming);
  const ends = notes.map((n) => n.end).filter((t) => sounds(t).some((n) => n.start < t - 1e-6 && n.end > t + 1e-6));
  const times = [...notes.map((n) => n.start), ...ends, ...changes].sort((a, b) => a - b).filter((t, i, all) => !i || t - all[i - 1] > 1e-6);
  let next = 0;
  let sounding: PlannedNote[] = [];
  const out: Kept[] = [];
  const down: (Kept & { worth: number })[] = [];
  let stretched = 0; // the hand, as it was for the notes before

  /** Can the hand play `now` with these fingers still down? */
  const canHold = (kept: Kept[], now: PlannedNote[]): boolean => {
    const alone = strainOf(now, hand);
    return strainOf([...kept.map((k) => k.note), ...now], hand) <= Math.max(Number.isFinite(alone) ? alone + EASY : EASY, stretched);
  };
  const belongs = (n: PlannedNote, now: PlannedNote[], time: number): boolean => {
    if (ring === "all") return true;
    const chord = chordAt(time);
    if (chord) return chordTones(chord).has(pitchOf(n) % 12);
    return !now.some((o) => rubs(pitchOf(n), pitchOf(o)));
  };

  /** When a finger that stays from now on has had its use: once the string has died away, unless its next note is the same, and soon. */
  const worthUntil = (n: PlannedNote): number => {
    const faint = n.end + ringsFor(n);
    for (let i = next; coming[i]?.start < faint + AGAIN_S; i++) {
      if (coming[i].finger === n.finger) return coming[i].string === n.string && semisOf(coming[i]) === semisOf(n) ? Infinity : faint;
    }
    return faint;
  };

  for (const t of times) {
    // the notes whose string the bow is just leaving
    const left = sounding.filter((n) => n.end <= t + 1e-6);
    while (coming[next]?.start <= t + 1e-6) sounding.push(coming[next++]);
    const now = (sounding = sounding.filter((n) => n.end > t + 1e-6));
    for (const n of left) {
      if (n.stop > 0 && n.finger && !n.plucked && n.hand !== undefined && !now.some((o) => o.string === n.string)) down.push({ note: n, from: n.end, until: Infinity, worth: worthUntil(n) });
    }
    // the bow is on that string again, or the note does not belong
    const lift = (k: (typeof down)[number]): void => {
      down.splice(down.indexOf(k), 1);
      const { note, from, worth } = k;
      if (Math.min(t, worth) > from + 1e-6) out.push({ note, from, until: Math.min(t, worth) });
    };
    // one finger across two strings lifts off both together
    for (const k of down) k.worth = Math.max(...down.filter((o) => o.note.finger === k.note.finger).map((o) => o.worth));
    for (const k of [...down]) if (k.worth < t) lift(k);
    for (const k of [...down]) if (now.some((o) => o.string === k.note.string) || !belongs(k.note, now, t)) lift(k);
    // the latest is the last to be given up
    while (down.length && !canHold(down, now)) {
      const alone = down.find((k) => !canHold([k], now));
      lift(alone ?? down[0]);
    }
    const strain = strainOf([...down.map((k) => k.note), ...now], hand);
    stretched = Number.isFinite(strain) ? strain : 0;
  }
  out.push(...down.map(({ note, from, worth }) => ({ note, from, until: worth })));
  return out.sort((a, b) => a.from - b.from);
}

/** A finger that is down before the bow needs it. */
export interface Early {
  note: PlannedNote;
  from: number; // seconds
  leaves: number[]; // the strings where fingers were kept until then, that the hand now gives up
}

/** How long the bow stays on the string that it rolls off (seconds), but for no more than this share of either note. Onto a note shorter than `least` it goes
 * at once: that has no time to recover if the old string disturbs its start. */
const ROLLS_OFF = { most: 0.05, share: 0.3, least: 0.11 };

/**
 * Where the bow rolls over to the next string in mid-stroke, it is on both for a moment. That takes both fingers, or an open string:
 * in the same place of the hand, and not the same finger. Further than to the next string the bow is lifted over what is between.
 */
export function rollsOver(notes: PlannedNote[], hand: Hand = HANDS.violin): { note: PlannedNote; from: PlannedNote; seconds: number }[] {
  const sorted = [...notes].sort((a, b) => a.start - b.start || a.string - b.string);
  return sorted.flatMap((note, i) => {
    const from = sorted[i - 1];
    if (!from || !note.slurred || note.rolled || from.rolled || note.plucked || from.plucked || Math.abs(note.string - from.string) !== 1) return [];
    if (Math.abs(from.end - note.start) > 1e-3 || note.end - note.start < ROLLS_OFF.least) return [];
    const near = sorted.slice(Math.max(0, i - 4), i + 4);
    // on its own before and after: two strings at once have a start of their own
    if (near.some((o) => o !== from && o !== note && o.start < note.end - 1e-6 && o.end > from.start + 1e-6)) return [];
    if (strainOf([from, note], hand) === Infinity) return [];
    // what sounds an octave or a twelfth higher next to it would pull the new string up there
    const above = pitchOf(from) - pitchOf(note);
    if (above === 12 || above === 19 || above === 24) return [];
    return [{ note, from, seconds: Math.min(ROLLS_OFF.most, ROLLS_OFF.share * Math.min(from.end - from.start, note.end - note.start)) }];
  });
}

/** How long before its note a free finger lands (seconds), but in no more than this share of the note before. */
const EARLY = { most: 0.1, share: 0.5 };

/**
 * Fingers that land before the bow needs them: on the next string, or behind the finger that stops this one, for a
 * lower note. Only to be seen: the violin's finger is firm the moment the bow comes, and one that is really there
 * earlier sounds no better (MODEL_NOTES "Fingers down early").
 */
export function landEarly(notes: PlannedNote[], kept: Kept[], hand: Hand = HANDS.violin): Early[] {
  const sorted = [...notes].sort((a, b) => a.start - b.start);
  let previous = -Infinity; // the start before this one
  let latest = -Infinity;
  let around: PlannedNote[] = []; // the notes before this one that may not be over
  return sorted.flatMap((n) => {
    if (n.start > latest + 1e-6) [previous, latest] = [latest, n.start];
    const before = (around = around.filter((o) => o.end > n.start - EARLY.most));
    around = [...before, n];
    if (!n.stop || !n.finger || n.plucked || n.hand === undefined || previous === -Infinity) return [];
    const from = n.start - Math.min(EARLY.most, EARLY.share * (n.start - previous));
    const recent = before.filter((o) => o.start < n.start - 1e-6 && o.end > from + 1e-6);
    const elsewhere = (o: PlannedNote): boolean => o.finger === n.finger && o.stop > 0 && semisOf(o) !== semisOf(n);
    if (recent.some((o) => elsewhere(o) || (o.string === n.string && o.stop <= n.stop)) || strainOf([n, ...recent], hand) === Infinity) return [];
    const down = kept.filter((k) => k.from <= from + 1e-6 && k.until >= n.start - 1e-6);
    if (down.some((k) => k.note.string === n.string && semisOf(k.note) === semisOf(n))) return []; // it never left
    const leaves = kept.filter((k) => k.from < n.start - 1e-6 && Math.abs(k.until - n.start) < 1e-6).map((k) => k.note.string);
    return [{ note: n, from, leaves }];
  });
}
