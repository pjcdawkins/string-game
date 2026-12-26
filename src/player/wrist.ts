/**
 * How a player's wrist and fingers shape a bow change that is meant to be legato.
 *
 * A stiff arm draws at full speed until it turns, and then sets off again from rest: the
 * string is wrenched round, which rasps, and is then damped by a slow, heavy bow. An
 * elastic hand lets the hair swing through the turn in one movement, and its give takes the
 * weight off for a moment, so that the string rings through it. Turning onto another string,
 * which has no motion of its own yet, the arm leans in instead.
 *
 * The hand gives way before the turn, so the player has to know that it is coming. In a
 * piece they do; a key press does not say. So this works on what the bow has been
 * planned to do, not live. Measured in MODEL_NOTES.md, "Smoother bow changes".
 */
import type { InstrumentName } from "../instrument";
import { KEY_ATTACK, keyBite, keyRamp } from "./keyAttack";

/** The bow slows to a stop along a quarter sine over the last SLOW_S, and is at full speed
 * after another of SPEED_UP_S. */
const SLOW_S = 0.02;
const SPEED_UP_S = 0.04;
/** On the same string the weight comes off in this time. */
const LIGHTEN_S = 0.02;
const LIGHTENED = 0.97; // of the weight
/** On a new string it stays on, with this share more at first, gone after CROSS_S. */
const CROSS_WEIGHT = 0.5;
const CROSS_S = 0.06;
/** Getting up to speed so soon takes more bite than the usual attack (see KEY_ATTACK). */
const BITE = 2;
/** On the same string the weight is back after `leanS`, with this `bite`. A cello's string, whose periods
 * are longer, takes longer to turn round: with a violin's lean most of its sixteenths slip twice a period. */
const SAME_STRING: Record<InstrumentName, { leanS: number; bite: number }> = {
  violin: { leanS: 0.015, bite: BITE },
  cello: { leanS: 0.03, bite: 1.5 },
};
/** The attack this replaces is over by now: its ramp, and one more of the player's frames,
 * 30 a second, as each speed holds until the next. */
const ATTACK_S = KEY_ATTACK.rampS + 0.04;
const BITE_S = 0.25;
/** How finely the turn is drawn: about an audio block. */
const STEP_S = 0.0025;

/** A bow control over time: each value holds until the next. */
export type Curve = { time: number; value: number }[];

/** A bow change without a lift, and the stroke that follows. */
export interface Turn {
  time: number;
  end: number; // of the stroke
  crossing: boolean; // onto another string
  give: number; // of the wrist: 0 is stiff, 1 fully elastic
}

/** The weight taken off (or put on) at a turn, `share` of the way out of it. */
const passing = (share: number): number => Math.cos((Math.PI / 2) * Math.min(1, share)) ** 2;

/** From a stiff wrist's value to an elastic one's, as far as it gives. */
const loosen = (stiff: number, elastic: number, { give }: Turn): number => stiff + (elastic - stiff) * give;

/** Reads a curve at times that only go forward. */
function reader(curve: Curve): (time: number) => { time: number; value: number } {
  let i = 0;
  return (time) => {
    while (curve[i + 1]?.time <= time + 1e-9) i++;
    return curve[i];
  };
}

/** The bow's speed and force, with an elastic wrist at each of these turns. `aim` is the
 * speed that each stroke is heading for, which can change on the way. */
export function giveAtTurns(velocity: Curve, force: Curve, aim: Curve, turns: Turn[], instrument: InstrumentName = "violin"): { velocity: Curve; force: Curve } {
  if (!turns.length || !velocity.length || !force.length) return { velocity, force };
  const { leanS, bite: sameBite } = SAME_STRING[instrument];
  const times = [...velocity, ...force].map((e) => e.time);
  for (const { time, end } of turns) {
    for (let t = time - Math.max(SLOW_S, LIGHTEN_S); t < Math.min(end, time + BITE_S); t += STEP_S) times.push(t);
    times.push(time);
    if (end < Infinity) times.push(end);
  }
  times.sort((a, b) => a - b);

  const speedAt = reader(velocity);
  const aimAt = reader(aim);
  const forceAt = reader(force);
  const bowed: { velocity: Curve; force: Curve } = { velocity: [], force: [] };
  const add = (curve: Curve, time: number, value: number): void => {
    if (curve[curve.length - 1]?.value !== value) curve.push({ time, value });
  };
  let next = 0; // the first turn still to come
  for (const time of times) {
    while (turns[next]?.time <= time + 1e-9) next++;
    let v = speedAt(time).value;
    const pressed = forceAt(time);
    let f = pressed.value;
    const turn = turns[next - 1];
    if (turn && time < turn.end - 1e-9) {
      const since = time - turn.time;
      // a stroke shorter than the usual attack gets no further than it would have
      const swung = aimAt(time).value * keyRamp(turn.end - turn.time) * Math.sin((Math.PI / 2) * Math.min(1, since / SPEED_UP_S));
      if (since < ATTACK_S) v = loosen(v, swung, turn);
      const bite = keyBite(since, { ...KEY_ATTACK, bite: turn.crossing ? BITE : sameBite }) / keyBite(Math.max(0, pressed.time - turn.time));
      f = loosen(f, f * bite * (turn.crossing ? 1 + CROSS_WEIGHT * passing(since / CROSS_S) : 1 - LIGHTENED * passing(since / leanS)), turn);
    }
    const coming = turns[next];
    if (coming) {
      const left = coming.time - time;
      if (left < SLOW_S) v = loosen(v, v * Math.sin(((Math.PI / 2) * left) / SLOW_S), coming);
      if (left < LIGHTEN_S && !coming.crossing) f = loosen(f, f * (1 - LIGHTENED * passing(left / LIGHTEN_S)), coming);
    }
    add(bowed.velocity, time, v);
    add(bowed.force, time, f);
  }
  return bowed;
}
