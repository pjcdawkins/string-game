/**
 * The player's body: what a left hand can reach, and how long it takes to move. Only
 * geometry and mechanics. It knows nothing of scores, tempo, tuning or the violin's
 * sound. What to do about its limits is the player's skill: fingering.ts chooses among
 * the grips, and timing.ts makes room for the moves.
 *
 * Stops are in semitones above the open string, and distances in mm along it.
 */

/** From nut to bridge. */
const STRING_MM = 328;
export const placeOf = (semis: number): number => STRING_MM * (1 - 2 ** (-semis / 12));

/** Where each finger can fall, from where the first one rests. Between `from` and `easy`
 * it takes no effort; beyond, it stretches, as far as `least` and `most`. Neighbouring
 * fingers are a semitone (some 18 mm) or a tone (36) apart in first position, and squeeze
 * together higher up. */
const FINGERS = [
  { least: -20, from: 0, easy: 0, most: 0 },
  { least: 10, from: 12, easy: 38, most: 50 },
  { least: 20, from: 24, easy: 58, most: 74 },
  { least: 30, from: 36, easy: 76, most: 96 },
];
/** The narrowest two fingers on the same or neighbouring strings can be. */
const FINGER_MM = 7;
/** The widest they can be: a tenth in first position. */
const SPAN_MM = 112;
/** The highest the first finger goes (semitones). */
const HIGHEST = 26;

/** How hard the player can throw the hand along the neck, and one finger (m/s²), and what it
 * takes to let go of the string and press again (seconds). Guesses, for somebody better
 * than any violinist. Measured shifts take 0.3 to 0.45 s from the first stirring of the
 * arm (Visentin et al. 2015, PeerJ 3:e1299), but most of that is under the note before. */
const HAND_ACCEL = 45;
const FINGER_ACCEL = 90;
const LET_GO_S = 0.015;
/** Between two strings. */
const STRING_GAP_MM = 12;

export interface Stop {
  string: number;
  semis: number; // above 0: an open string needs no finger
}

export interface Grip {
  /** Where the first finger rests, in semitones: 2 is first position. */
  hand: number;
  fingers: (Stop & { finger: number })[]; // 1 to 4
  strain: number; // 0 at ease, 1 for one finger at its limit
}

const sameSpot = (a: number, b: number): boolean => Math.abs(a - b) < 0.01;

/** Every way to put down these stops together; none if no hand can. */
export function grips(stops: Stop[]): Grip[] {
  const sorted = [...stops].sort((a, b) => a.semis - b.semis || a.string - b.string);
  const out: Grip[] = [];
  if (!sorted.length) return out;
  if (placeOf(sorted[sorted.length - 1].semis) - placeOf(sorted[0].semis) > SPAN_MM) return out;
  for (let hand = 1; hand <= HIGHEST; hand++) {
    const add = (i: number, fingers: Grip["fingers"], strain: number): void => {
      if (i === sorted.length) {
        out.push({ hand, fingers, strain });
        return;
      }
      const offset = placeOf(sorted[i].semis) - placeOf(hand);
      const before = fingers[i - 1];
      FINGERS.forEach(({ least, from, easy, most }, k) => {
        if (offset < least - 0.01 || offset > most + 0.01) return;
        const finger = k + 1;
        if (before) {
          // one finger can lie across strings, but not stop two places
          const flat = sameSpot(before.semis, sorted[i].semis) && before.string !== sorted[i].string;
          if (flat ? finger < before.finger : finger <= before.finger) return;
          if (!flat && placeOf(sorted[i].semis) - placeOf(before.semis) < FINGER_MM * (finger - before.finger)) return;
        }
        const over = offset < from ? (from - offset) / (from - least) : offset > easy ? (offset - easy) / (most - easy) : 0;
        add(i + 1, [...fingers, { ...sorted[i], finger }], strain + over);
      });
    };
    add(0, [], 0);
  }
  return out;
}

export interface Move {
  seconds: number; // from letting go to being down again
  mm: number;
  shift: boolean; // the whole hand, not a finger
}

const throwTime = (mm: number, accel: number): number => LET_GO_S + 2 * Math.sqrt(mm / 1000 / accel);

/** What it takes to get from one grip to the next: speeding up half the way and slowing
 * down the other half. Fingers that were free can be ready over their notes, so only the
 * hand, or a finger used twice running in different places, takes time. */
export function moveBetween(a: Grip, b: Grip): Move {
  if (a.hand !== b.hand) {
    const mm = Math.abs(placeOf(a.hand) - placeOf(b.hand));
    return { seconds: throwTime(mm, HAND_ACCEL), mm, shift: true };
  }
  let mm = 0;
  for (const to of b.fingers) {
    const was = a.fingers.filter((f) => f.finger === to.finger);
    if (!was.length || was.some((f) => f.string === to.string && sameSpot(f.semis, to.semis))) continue;
    mm = Math.max(mm, Math.min(...was.map((f) => Math.hypot(placeOf(f.semis) - placeOf(to.semis), STRING_GAP_MM * (f.string - to.string)))));
  }
  return { seconds: mm ? throwTime(mm, FINGER_ACCEL) : 0, mm, shift: false };
}
