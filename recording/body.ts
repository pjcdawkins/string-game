/**
 * The player's body: what a left hand can reach, and how long it takes to move. Only
 * geometry and mechanics. It knows nothing of scores, tempo, tuning or the violin's
 * sound. What to do about its limits is the player's skill: fingering.ts chooses among
 * the grips, and timing.ts makes room for the moves.
 *
 * Stops are in semitones above the open string, and distances in mm along it.
 */
import type { InstrumentName } from "../src/instrument";

/** A left hand on its instrument. */
export interface Hand {
  stringMm: number; // from nut to bridge
  /** Where each finger can fall, from where the first one rests. Between `from` and `easy`
   * it takes no effort; beyond, it stretches, as far as `least` and `most`. */
  fingers: { least: number; from: number; easy: number; most: number }[];
  fingerMm: number; // the narrowest two fingers on the same or neighbouring strings can be...
  spanMm: number; // ...and the widest
  highest: number; // the highest the first finger goes (semitones)
  stringGapMm: number; // between two strings
}

export const HANDS: Record<InstrumentName, Hand> = {
  // neighbouring fingers are a semitone (some 18 mm) or a tone (36) apart in first position,
  // and squeeze together higher up
  violin: {
    stringMm: 328,
    fingers: [
      { least: -20, from: 0, easy: 0, most: 0 },
      { least: 10, from: 12, easy: 38, most: 50 },
      { least: 20, from: 24, easy: 58, most: 74 },
      { least: 30, from: 36, easy: 76, most: 96 },
    ],
    fingerMm: 7,
    spanMm: 112, // a tenth in first position
    highest: 26,
    stringGapMm: 12,
  },
  // Neighbours are a semitone apart (some 35 mm in first position), so that the first and
  // fourth hold a minor third. Extended, the first reaches back a semitone, or the others
  // forward: a tone from first to second (67 mm), a major third in all. The thumb stays
  // behind the neck, which is as high as the first Suite goes.
  cello: {
    stringMm: 690,
    fingers: [
      { least: -37, from: 0, easy: 0, most: 0 },
      { least: 18, from: 22, easy: 38, most: 70 },
      { least: 40, from: 46, easy: 71, most: 101 },
      { least: 55, from: 66, easy: 103, most: 131 },
    ],
    fingerMm: 15,
    spanMm: 138,
    highest: 12,
    stringGapMm: 16,
  },
};

export const placeOf = (semis: number, hand = HANDS.violin): number => hand.stringMm * (1 - 2 ** (-semis / 12));

export const semisAt = (mm: number, hand = HANDS.violin): number => -12 * Math.log2(1 - mm / hand.stringMm);

/** How hard the player can throw the hand along the neck, and one finger (m/s²), and what it
 * takes to let go of the string and press again (seconds). */
const HAND_ACCEL = 20;
const FINGER_ACCEL = 60;
const LET_GO_S = 0.015;
/** How long the body takes over one note, going as fast as it can go fluently (seconds).
 * Guesses, set so that the Caprice comes near a virtuoso's tempo; see README "A player
 * with a body". */
const EACH = {
  finger: 0.08, // the next finger falls: some 13 notes a second, about as fast as a trill
  another: 0.1, // for each more that has to land with it, in tune
  strain: 0.04, // in a stretched hand
  sounds: 0.04, // the least of a note that is heard before the hand leaves it
  pluck: 0.11, // the left hand plucks, with the finger that has to be free for it
};
const BOW = {
  stroke: 0.085, // back and forth
  crossing: 0.015, // for each string it moves over
  roll: 0.13, // for each further pair of strings in a chord
};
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
export function grips(stops: Stop[], body = HANDS.violin): Grip[] {
  const place = (semis: number): number => placeOf(semis, body);
  const sorted = [...stops].sort((a, b) => a.semis - b.semis || a.string - b.string);
  const out: Grip[] = [];
  if (!sorted.length) return out;
  if (place(sorted[sorted.length - 1].semis) - place(sorted[0].semis) > body.spanMm) return out;
  for (let hand = 1; hand <= body.highest; hand++) {
    const add = (i: number, fingers: Grip["fingers"], strain: number): void => {
      if (i === sorted.length) {
        out.push({ hand, fingers, strain });
        return;
      }
      const offset = place(sorted[i].semis) - place(hand);
      const before = fingers[i - 1];
      body.fingers.forEach(({ least, from, easy, most }, k) => {
        if (offset < least - 0.01 || offset > most + 0.01) return;
        const finger = k + 1;
        if (before) {
          // one finger can lie across strings, but not stop two places
          const flat = sameSpot(before.semis, sorted[i].semis) && before.string !== sorted[i].string;
          if (flat ? finger < before.finger : finger <= before.finger) return;
          if (!flat && place(sorted[i].semis) - place(before.semis) < body.fingerMm * (finger - before.finger)) return;
        }
        const over = offset < from ? (from - offset) / (from - least) : offset > easy ? (offset - easy) / (most - easy) : 0;
        add(i + 1, [...fingers, { ...sorted[i], finger }], strain + over);
      });
    };
    add(0, [], 0);
  }
  return out;
}

const throwTime = (mm: number, accel: number): number => LET_GO_S + 2 * Math.sqrt(mm / 1000 / accel);

/** The least time the hand takes to go this far. */
export const travelTime = (mm: number): number => 2 * Math.sqrt(mm / 1000 / HAND_ACCEL);

export interface Change {
  seconds: number; // the least it takes, from one note to the next
  shiftMm: number; // how far the hand goes
  hopMm: number; // how far one finger goes that is used twice running
}

/** What it takes the left hand to get from one grip to the next. It travels by speeding up
 * half the way and slowing down the other half, and the fingers take their shape on the way. */
export function changeGrip(a: Grip, b: Grip, body = HANDS.violin): Change {
  const place = (semis: number): number => placeOf(semis, body);
  const shiftMm = a.hand === b.hand ? 0 : Math.abs(place(a.hand) - place(b.hand));
  let hopMm = 0;
  const landing = new Set<number>();
  for (const to of b.fingers) {
    const was = a.fingers.filter((f) => f.finger === to.finger);
    if (!shiftMm && was.some((f) => f.string === to.string && sameSpot(f.semis, to.semis))) continue; // it is there
    landing.add(to.finger);
    if (shiftMm || !was.length) continue;
    hopMm = Math.max(hopMm, Math.min(...was.map((f) => Math.hypot(place(f.semis) - place(to.semis), body.stringGapMm * (f.string - to.string)))));
  }
  const fall = landing.size ? EACH.finger : 0; // lifting one, for an open string, takes no time
  const travel = shiftMm ? throwTime(shiftMm, HAND_ACCEL) : hopMm ? throwTime(hopMm, FINGER_ACCEL) : 0;
  const stays = travel && a.fingers.length ? EACH.sounds : 0;
  const together = EACH.another * Math.max(0, landing.size - 1) + (landing.size ? EACH.strain * b.strain : 0);
  return { seconds: Math.max(fall, stays + travel) + together, shiftMm, hopMm };
}

export interface BowChange {
  stroke: boolean; // it turns round, or starts again
  crossed: number; // strings moved over
  pairs: number; // of strings that it goes through in a chord: 1 if there is no chord
}

/** What it takes the bow arm to get from one note to the next. */
export const changeBow = ({ stroke, crossed, pairs }: BowChange): number =>
  (stroke ? BOW.stroke : 0) + BOW.crossing * crossed + BOW.roll * (pairs - 1);

/** How far the hand is from the nearest hair, in metres. */
export const GRIP_M = 0.07;
/** Crossing to other strings turns the bow about the one it is on, so the hand goes further the further out the bow
 * is: one string is some 2 cm at the heel of a violin bow and 20 at the point. This is how hard it has to be thrown there and stopped again (m/s²) for
 * each metre of bow between it and the string, if the bow turns by `angle` in `seconds`. */
export const swing = (angle: number, seconds: number): number => (4 * angle) / seconds ** 2;
/** A hand in quick détaché, back and forth some 3.75 times a second at 1 to 1.5 m/s: motion capture, see MODEL_NOTES "The curve of the bridge". More is an effort. */
export const SWINGS_EASILY = 30;

/** A retake: the bow is off the string for as long as it takes to lift and set it down
 * (seconds), and to carry it back. Its hair is some 65 cm long. A quicker arm than any real
 * one: the next stroke takes 0.05 to 0.1 s more to speak, and the ear counts that in. */
const RETAKE_S = 0.02;
const ARM_ACCEL = 700; // m/s2
export const HAIR_M = 0.65;
/** ...to a place this share of the hair away. */
export const retakeTime = (share: number): number => RETAKE_S + 2 * Math.sqrt((share * HAIR_M) / ARM_ACCEL);

/** What a pluck by the left hand takes. */
export const PLUCK_S = EACH.pluck;
