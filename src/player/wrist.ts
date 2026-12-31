/**
 * How a player's wrist and fingers shape a bow change that is meant to be legato.
 *
 * A stiff arm draws at full speed until it turns, and then sets off again from rest: the
 * string is wrenched round, which rasps, and is then damped by a slow, heavy bow. An
 * elastic hand lets the hair swing through the turn in one movement, and its give takes the
 * weight off for a moment, so that the string rings through it. Turning onto another string,
 * which has no motion of its own yet, the arm leans in instead, but unhurriedly: caught at
 * full speed a string needs so much weight that every change of string is an accent. For
 * the same reason the bow slows as it rolls over to another string under a slur, and draws
 * the new one out. The nearer to the bridge it meets a silent string, the less speed the string can take.
 *
 * The hand gives way before the turn, so the player has to know that it is coming. In a
 * piece they do; a key press does not say. So this works on what the bow has been
 * planned to do, not live. Measured in MODEL_NOTES.md, "Smoother bow changes".
 */
import { KEY_ATTACK, keyBite, keyRamp } from "./keyAttack";
import type { InstrumentName } from "../instrument";

/** The bow slows to a stop along a quarter sine over the last SLOW_S, and is at full speed
 * after another of SPEED_UP_S. */
const SLOW_S = 0.008;
const SPEED_UP_S = 0.05;
/** Under a slur, where the bow only rolls over to another string, it slows for this long before. */
const ROLL_SLOW_S = 0.02;
/** On the same string the weight comes off in this time. */
const LIGHTEN_S = 0.02;
const LIGHTENED = 0.97; // of the weight
/** On a new string it stays on, with this share more at first, gone after CROSS_S. */
const CROSS_WEIGHT = 0.2;
const CROSS_S = 0.06;
/** Getting up to speed so soon takes more bite than the usual attack (see KEY_ATTACK). */
const BITE = 1.5;
/** On the same string, a little less will do... */
const SAME_BITE = 1.3;
/** ...and the weight is back after LEAN_S and this many periods of the note: the bow turns the string's
 * motion round over several trips of the wave. Back sooner, the string slips twice a period. */
const LEAN_S = 0.015;
const LEAN_PERIODS = 4;
/** Into a long stroke there is time to draw the note out instead: the bow gathers speed more
 * slowly, and so needs less bite, and less weight on a new string. Strokes up to BRISK_S
 * (seconds) turn as above, and from BROAD_S on wholly like this. */
const DRAWN = { speedUpS: 0.06, bite: 1.2, crossWeight: 0.1 };
/** A note that comes out loud can be let in more gently still, in any stroke that has the time: not at all in `from`
 * seconds, all the way from `to` on. In quick separate strokes the arm is hardly ever at a steady speed, so the bow slows down
 * for longer before the turn too (`slowS`), and has 90% of its speed after 0.11 s. The weight takes `leanS` longer to come back. */
const GENTLE = { speedUpS: 0.06, bite: 0.8, crossWeight: 0.1, slowS: 0.008, leanS: 0, from: 0.15, to: 0.25 };
const BRISK_S = 0.3;
const BROAD_S = 0.5;
/** On a new string, a long stroke gathers speed more slowly still where the bow is nearer the bridge than
 * this share of the string: the least force that keeps one slip a period goes with speed / share squared.
 * No more than NEAR_MOST times as slowly. */
const NEAR_SHARE = 0.2;
const NEAR_MOST = 2;
/** Onto another string under a slur: the bow slows to this share of its speed over the last
 * SLOW_S, and is back after `speedUpS`, with no more bite than any new note. */
const ROLL = { speed: 0.5, speedUpS: 0.1, lean: 0 };
/** Onto two strings each has half the weight, and one is nearer the bridge for its length than suits it. So
 * the bow slows more and for longer, with `lean` times the weight on top at first, gone when it is back at speed. */
const ROLL_ONTO_TWO = { speed: 0.35, speedUpS: 0.25, lean: 0.5 };
/** The attack this replaces is over by now: its ramp, and one more of the player's frames,
 * 30 a second, as each speed holds until the next. */
const ATTACK_S = KEY_ATTACK.rampS + 0.04;
/** A bow does not press its way into a string that is still, but draws into it, as a sharp knife goes through the skin of a tomato: it is moving a little as it
 * touches (`speed`, as a share), has its speed after `overS` (at most `most` of the stroke), and of its weight only `weight` at first, more as it goes. There is no bite. But what the speed needs
 * (`needs` times it, less for a cello's as its strings get more of it for the same setting) is there as soon as it needs it, a little ahead (`aheadS`), until the string swings: `holdsS` more, and gone after another `letsGoS` (from the air `fromAirS`). Weight that came later cost seven times the wrong notes.
 * Strokes shorter than `leastS` have no time for this, and two strings at once are pressed as before: each has only half of the weight. */
const DRAWN_IN = { speed: 0.12, overS: 0.1, most: 0.6, weight: 0.3, needs: { violin: 4, cello: 3 }, aheadS: 0.02, holdsS: 0.03, letsGoS: 0.1, fromAirS: 0.2, leastS: 0.12 };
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
  period: number; // of the note it turns into (seconds); of two, the lower
  share: number; // of the string left to sound that lies between the bow and the bridge (of two, the longer), or 1 if that does not matter
  give: number; // of the wrist: 0 is stiff, 1 fully elastic
  gentle?: number; // how gently the note is let in, for being a loud one: 0 to 1
  drawsIn?: InstrumentName; // onto one string that is still, as in DRAWN_IN...
  alone?: number; // ...until the bow comes to another besides, in the same stroke
}

/** The bow with a string that has to find its motion under it: one it rolls over to in mid-stroke, or one it lands on. */
export interface Roll {
  time: number;
  end: number; // when the hands next do something
  lands?: boolean; // with a new stroke, and no give of the wrist
  pair: boolean; // onto two strings, one or both of them new
  give: number;
  lengths: number[]; // of each string under it, what is left to sound, as a share of the open one: the second as in the `bowShare` control
}

/** Strokes with their life early: a note speaks, is at its fullest, and eases a little, but for those that are long. Where the bow is
 * then lifted, it draws on while its weight comes off over the last `offS`, no longer or the note slips to its octave (no more than `offShare` of what comes after `heldS`, in which a note speaks), so that the string rings on. A bow that stops on the string chokes it. */
const LETS_GO = { speaksS: 0.05, short: 0.6, long: 1.5, speed: 0.5, offS: 0.02, offShare: 0.5, heldS: 0.06, left: 0.15, stepS: 0.005 };
export interface Ringing {
  time: number;
  end: number;
  rings: number; // how much faster at first, and slower at last, as a share; below 0 the other way round: it gathers
  lifts?: boolean; // the bow leaves the string at the end
  bites?: number; // where it starts from the air: extra weight at first, as a share, instead of KEY_ATTACK's
  heads?: number; // on a cello, the speed it is heading for, where the weight is to be what that needs until the string swings: see DRAWN_IN
  bitesUntil?: number; // when a finger under the same bow starts a bite of its own
  gathers?: number; // how much it gathers speed once it speaks, and eases at its end
}
/** A note that gathers is slowest as it speaks and fullest `fullest` of the way: not at all up to `from` seconds, and wholly from `to` on. It eases
 * by `eases` as much as it gathered. The weight follows by the power `weight`. The bow gets as far as without it. */
const GATHERS = { from: 0.3, to: 0.6, fullest: 0.45, eases: 0.5, weight: 0.6 };
export function gathered(gathers: number, lasts: number, since: number): number {
  const depth = gathers * Math.max(0, Math.min(1, (lasts - GATHERS.from) / (GATHERS.to - GATHERS.from)));
  const u = since / lasts;
  const mean = 1 - GATHERS.fullest / 2 - (GATHERS.eases * (1 - GATHERS.fullest)) / 2;
  const rises = Math.sin((Math.PI / 2) * Math.min(1, u / GATHERS.fullest)) ** 2;
  const eases = GATHERS.eases * Math.sin((Math.PI / 2) * Math.max(0, (u - GATHERS.fullest) / (1 - GATHERS.fullest))) ** 2;
  return 1 + depth * (rises - eases - mean);
}

/** How much of its speed such a stroke of `lasts` seconds has, `since` seconds into it. */
export function ringingSpeed({ rings, gathers = 0 }: Pick<Ringing, "rings" | "gathers">, lasts: number, since: number): number {
  return lifeAt(rings, lasts, since) ** LETS_GO.speed * gathered(gathers, lasts, since);
}
function lifeAt(rings: number, lasts: number, since: number): number {
  const deep = rings * Math.max(0, Math.min(1, (LETS_GO.long - lasts) / (LETS_GO.long - LETS_GO.short)));
  const u = Math.max(0, since - LETS_GO.speaksS) / Math.max(1e-6, lasts - LETS_GO.speaksS);
  // as it was at the start, for the string to speak
  return 1 + deep * Math.min(1, since / LETS_GO.speaksS) * Math.cos(Math.PI * u);
}

/** Reshapes the speed or, by a little less, the force of each such stroke. */
export function letGo(curve: Curve, strokes: Ringing[], of: "speed" | "force"): Curve {
  if (!curve.length || !strokes.length) return curve;
  const at = reader(curve);
  const out: Curve = [];
  let from = 0;
  for (const { time, end, rings, lifts, bites, bitesUntil = Infinity, gathers = 0, heads = 0 } of strokes) {
    const lasts = end - time;
    if ((!rings || lasts >= LETS_GO.long) && !lifts && bites === undefined && !gathers) continue;
    const off = Math.max(1e-6, Math.min(LETS_GO.offS, LETS_GO.offShare * (lasts - LETS_GO.heldS)));
    for (; curve[from]?.time < time - 1e-9; from++) out.push(curve[from]);
    const steps = Math.max(1, Math.round(lasts / LETS_GO.stepS));
    // besides the curve's own times: the string and the finger keep theirs
    const times = Array.from({ length: steps }, (_, i) => time + (lasts * i) / steps);
    while (curve[from]?.time < end - 1e-9) times.push(curve[from++].time);
    times.sort((a, b) => a - b);
    for (const [i, t] of times.entries()) {
      if (i && t - times[i - 1] < 1e-9) continue;
      const since = Math.max(0, t - time);
      const g = lifeAt(rings, lasts, since);
      const swell = gathered(gathers, lasts, since);
      const held = at(t); // since the player's last frame, with the bite of that moment
      const lands = bites === undefined || t > bitesUntil - 1e-9 ? 1 : keyBite(since, { ...KEY_ATTACK, bite: bites }) / keyBite(Math.max(0, held.time - time));
      const floats = lifts ? LETS_GO.left + (1 - LETS_GO.left) * passing(1 - (lasts - since) / off) : 1;
      if (of === "speed") out.push({ time: t, value: held.value * ringingSpeed({ rings, gathers }, lasts, since) });
      else {
        const least = heads && floats * needed("cello", heads * keyRamp(lasts), since, KEY_ATTACK.rampS + DRAWN_IN.aheadS, DRAWN_IN.fromAirS);
        out.push({ time: t, value: atLeast(least, held.value * g * floats * lands * swell ** GATHERS.weight) });
      }
    }
    if (curve[from]?.time > end + 1e-9 || !curve[from]) out.push({ time: end, value: at(end).value });
  }
  for (; from < curve.length; from++) out.push(curve[from]);
  return out;
}

/** Emphasis in a joined line: a stroke that is to be firmer or faster than the one before does not start so, which is an accent, but goes on from it and leans into
 * its own weight and speed over `overS` (at most `most` of the stroke). */
const LEANS_IN = { overS: 0.18, most: 0.7 };
/** A stroke that leans in, and how much, 0 to 1. */
export interface Leaning {
  time: number;
  end: number;
  leans: number;
  crossing?: boolean; // onto a string that is still
}
/** `speed`: for the weight, the speed; it leans in only with that where the string needs all its weight at once: `always`, on a cello, and on a string that is still. */
export function leanInto(curve: Curve, strokes: Leaning[], speed = curve, always = false): Curve {
  if (!curve.length || !strokes.length) return curve;
  /** What each stroke starts from, as a share of what it comes to. */
  const stepsIn = (c: Curve): number[] => {
    const [before, own] = [reader(c), reader(c)];
    return strokes.map(({ time, end }) => {
      const was = Math.abs(before(Math.max(c[0].time, time - 0.03)).value);
      let most = 0;
      for (let t = time; t < Math.min(end, time + LEANS_IN.overS); t += STEP_S) most = Math.max(most, Math.abs(own(t).value));
      return most > 0 ? Math.min(1, was / most) : 1;
    });
  };
  const [ownSteps, withSpeed] = [stepsIn(curve), stepsIn(speed)];
  const steps = strokes.map(({ crossing }, i) => (always || crossing ? withSpeed[i] : ownSteps[i]));
  const times = curve.map((e) => e.time);
  const over = strokes.map(({ time, end }) => Math.min(LEANS_IN.overS, LEANS_IN.most * (end - time)));
  strokes.forEach(({ time }, i) => {
    for (let t = time; t < time + over[i]; t += 2 * STEP_S) times.push(t);
  });
  times.sort((a, b) => a - b);
  const read = reader(curve);
  const out: Curve = [];
  let k = -1;
  for (const time of times) {
    while (strokes[k + 1]?.time <= time + 1e-9) k++;
    const { value } = read(time);
    const step = k >= 0 ? steps[k] : 1;
    const left = k >= 0 ? passing((time - strokes[k].time) / over[k]) : 0;
    add(out, time, value * Math.max(0.3, step) ** ((strokes[k]?.leans ?? 0) * left));
  }
  return out;
}

/** The weight taken off (or put on) at a turn, `share` of the way out of it. */
const passing = (share: number): number => Math.cos((Math.PI / 2) * Math.max(0, Math.min(1, share))) ** 2;

/** From a stiff wrist's value to an elastic one's, as far as it gives. */
const loosen = (stiff: number, elastic: number, { give }: { give: number }): number => stiff + (elastic - stiff) * give;

/** How far a turn is drawn out, 0 to 1. */
const drawnOut = ({ time, end }: Turn): number => Math.min(1, Math.max(0, (end - time - BRISK_S) / (BROAD_S - BRISK_S)));

/** How gently a turn is taken, 0 to 1, if there is time. */
const gentleness = ({ time, end, gentle = 0 }: Turn): number => gentle * Math.min(1, Math.max(0, (end - time - GENTLE.from) / (GENTLE.to - GENTLE.from)));

/** How the bow gathers speed out of a turn, and its weight there. */
function wayOut(turn: Turn): { speedUpS: number; bite: number; crossWeight: number; leanS: number } {
  const drawn = drawnOut(turn);
  const gentle = gentleness(turn);
  const between = (brisk: number, broad: number, soft: number): number => {
    const usual = brisk + (broad - brisk) * drawn;
    return usual + (soft - usual) * gentle;
  };
  // near the bridge or gently, the bow takes up to twice as long, but not twice over: it has to be at speed within ATTACK_S
  const usual = (SPEED_UP_S + (DRAWN.speedUpS - SPEED_UP_S) * drawn) * (1 + (nearness(turn) - 1) * drawn);
  return {
    speedUpS: usual + (GENTLE.speedUpS - usual) * gentle,
    bite: between(turn.crossing ? BITE : SAME_BITE, DRAWN.bite, GENTLE.bite),
    crossWeight: between(CROSS_WEIGHT, DRAWN.crossWeight, GENTLE.crossWeight),
    leanS: LEAN_S + LEAN_PERIODS * turn.period + GENTLE.leanS * gentle,
  };
}

/** The least weight for a bow that gets up to `speed` in `over` seconds, on a string that is still: see DRAWN_IN. */
function needed(on: InstrumentName, speed: number, since: number, over: number, letsGoS = DRAWN_IN.letsGoS): number {
  const soon = Math.min(1, Math.max(DRAWN_IN.speed, (since + DRAWN_IN.aheadS) / over));
  return DRAWN_IN.needs[on] * Math.abs(speed) * soon * passing((since - over - DRAWN_IN.holdsS) / letsGoS);
}

/** The greater of two weights, but going over from one to the other without a corner. */
const atLeast = (least: number, weight: number): number => (least > 0 ? Math.hypot(least ** 3, weight ** 3) ** (1 / 3) : weight);

/** Of a stroke that is drawn into its string: the bow's speed and weight as shares of what they come to, and the least weight for heading for a speed of `heads`. */
function drawnIn({ time, end, drawsIn = "violin" }: Turn, since: number, heads: number): { speed: number; weight: number; least: number } {
  const over = Math.min(DRAWN_IN.overS, DRAWN_IN.most * (end - time));
  const went = Math.min(1, since / over);
  return { speed: Math.max(DRAWN_IN.speed, went), weight: DRAWN_IN.weight + (1 - DRAWN_IN.weight) * went, least: needed(drawsIn, heads, since, over) };
}

/** How many times as long a turn onto another string takes to get up to speed for being near the bridge. */
const nearness = ({ crossing, share }: Turn): number => (crossing ? Math.min(NEAR_MOST, Math.max(1, (NEAR_SHARE / share) ** 2)) : 1);

/** Reads a curve at times that only go forward. */
function reader(curve: Curve): (time: number) => { time: number; value: number } {
  let i = 0;
  return (time) => {
    while (curve[i + 1]?.time <= time + 1e-9) i++;
    return curve[i];
  };
}

/** Adds a value to a curve, if it is a new one. */
function add(curve: Curve, time: number, value: number): void {
  if (curve[curve.length - 1]?.value !== value) curve.push({ time, value });
}

/** The bow's speed and force, with an elastic wrist at each of these turns. `aim` is the
 * speed that each stroke is heading for, which can change on the way. */
export function giveAtTurns(velocity: Curve, force: Curve, aim: Curve, turns: Turn[]): { velocity: Curve; force: Curve } {
  if (!turns.length || !velocity.length || !force.length) return { velocity, force };
  const times = [...velocity, ...force].map((e) => e.time);
  for (const turn of turns) {
    const { time, end } = turn;
    for (let t = time - Math.max(SLOW_S, LIGHTEN_S, gentleness(turn) ? GENTLE.slowS : 0); t < Math.min(end, time + BITE_S); t += STEP_S) times.push(t);
    times.push(time);
    if (end < Infinity) times.push(end);
  }
  times.sort((a, b) => a - b);

  const speedAt = reader(velocity);
  const aimAt = reader(aim);
  const forceAt = reader(force);
  const bowed: { velocity: Curve; force: Curve } = { velocity: [], force: [] };
  let next = 0; // the first turn still to come
  for (const time of times) {
    while (turns[next]?.time <= time + 1e-9) next++;
    let v = speedAt(time).value;
    const pressed = forceAt(time);
    let f = pressed.value;
    const turn = turns[next - 1];
    if (turn && time < turn.end - 1e-9) {
      const since = time - turn.time;
      const heads = aimAt(time).value * keyRamp(turn.end - turn.time); // a stroke shorter than the usual attack gets no further than it would have
      const settledIn = Math.max(0, pressed.time - turn.time);
      if (turn.drawsIn && turn.end - turn.time > DRAWN_IN.leastS && time < (turn.alone ?? Infinity) - 1e-9) {
        const { speed, weight, least } = drawnIn(turn, since, heads);
        if (since < ATTACK_S) v = loosen(v, heads * speed, turn);
        f = Math.max(least, loosen(f, (f / keyBite(settledIn)) * weight, turn));
      } else {
        const { speedUpS, bite: firmest, crossWeight, leanS } = wayOut(turn);
        if (since < ATTACK_S) v = loosen(v, heads * Math.sin((Math.PI / 2) * Math.min(1, since / speedUpS)), turn);
        const bite = keyBite(since, { ...KEY_ATTACK, bite: firmest }) / keyBite(settledIn);
        f = loosen(f, f * bite * (turn.crossing ? 1 + crossWeight * passing(since / CROSS_S) : 1 - LIGHTENED * passing(since / leanS)), turn);
      }
    }
    const coming = turns[next];
    if (coming) {
      const left = coming.time - time;
      const slowS = SLOW_S + (GENTLE.slowS - SLOW_S) * gentleness(coming);
      if (left < slowS) v = loosen(v, v * Math.sin(((Math.PI / 2) * left) / slowS), coming);
      if (left < LIGHTEN_S && !coming.crossing) f = loosen(f, f * (1 - LIGHTENED * passing(left / LIGHTEN_S)), coming);
    }
    add(bowed.velocity, time, v);
    add(bowed.force, time, f);
  }
  return bowed;
}

/** The bow's speed and force, drawing out each string that it rolls over to under a slur.
 * `settled` is the force without any bite. */
export function giveAtRolls(velocity: Curve, force: Curve, settled: Curve, rolls: Roll[]): { velocity: Curve; force: Curve } {
  if (!rolls.length || !velocity.length || !force.length) return { velocity, force };
  const times = [...velocity, ...force].map((e) => e.time);
  for (const { time, end } of rolls) {
    for (let t = time - ROLL_SLOW_S; t < Math.min(end, time + BITE_S); t += STEP_S) times.push(t);
    times.push(time);
    if (end < Infinity) times.push(end);
  }
  times.sort((a, b) => a - b);

  const speedAt = reader(velocity);
  const forceAt = reader(force);
  const settledAt = reader(settled);
  const bowed: { velocity: Curve; force: Curve } = { velocity: [], force: [] };
  const slowed = (share: number, { pair }: Roll): number => 1 - (1 - (pair ? ROLL_ONTO_TWO : ROLL).speed) * passing(share);
  let next = 0; // the first still to come
  for (const time of times) {
    while (rolls[next]?.time <= time + 1e-9) next++;
    let v = speedAt(time).value;
    let f = forceAt(time).value;
    const unbitten = settledAt(time).value;
    const roll = rolls[next - 1];
    if (roll && time < roll.end - 1e-9) {
      const since = time - roll.time;
      const { speedUpS } = roll.pair ? ROLL_ONTO_TWO : ROLL;
      const lean = roll.pair ? ROLL_ONTO_TWO.lean : ROLL.lean;
      const back = Math.min(speedUpS, roll.end - roll.time); // before the hands do anything else
      v = loosen(v, v * slowed(since / back, roll), roll);
      // the player's own bite, which this replaces, may last a frame longer
      if (since < BITE_S + 0.04) f = loosen(f, unbitten * keyBite(since) * (1 + lean * passing(since / back)), roll);
    }
    const coming = rolls[next];
    if (coming && coming.time - time < ROLL_SLOW_S) v = loosen(v, v * slowed((coming.time - time) / ROLL_SLOW_S, coming), coming);
    add(bowed.velocity, time, v);
    add(bowed.force, time, f);
  }
  return bowed;
}

/** The most weight a string takes that a slur brings in, for the bow's speed over its distance from the bridge (as a share of what sounds).
 * Under more it does not swing: it creaks, and sticks and lets go at random, which crackles. A roll slows the bow just where the weight comes on. */
const CARRIES = 2;
/** The same for a violin's string that a new stroke meets from the air, or straight from the arm: the bow is only setting off, and more than this gives it an accent. A cello's is let in in its own way (see Ringing). */
const CARRIES_AT_FIRST = 1.5;

/** The bow's force, with no more of it on a string it rolls over to or lands on than it can carry there: by where the bow is, not where it was meant to be.
 * So the weight comes as the bow gathers speed. Of two strings neither gets more than it would take alone; `share` is what the second has of the weight. */
export function carried(force: Curve, velocity: Curve, place: Curve, share: Curve, rolls: Roll[]): Curve {
  if (!rolls.length || !force.length || !velocity.length || !place.length) return force;
  const [forceAt, speedAt, placeAt] = [force, velocity, place].map(reader);
  const shareAt = share.length ? reader(share) : null;
  const until = ({ time, end }: Roll): number => Math.min(end, time + BITE_S + 0.04);
  const times = [...new Set([...[...force, ...velocity, ...place, ...share].map((e) => e.time), ...rolls.flatMap((r) => [r.time, until(r)])])].sort((a, b) => a - b);
  const out: Curve = [];
  let next = 0; // the first still to come
  for (const time of times) {
    while (rolls[next]?.time <= time + 1e-9) next++;
    if (time < force[0].time) continue;
    const roll = rolls[next - 1];
    let f = forceAt(time).value;
    if (roll && time < until(roll) - 1e-9) {
      const [one, two] = roll.lengths;
      const second = two === undefined ? 0 : (shareAt?.(time).value ?? 0.5);
      const least = Math.min(one / Math.max(1e-6, 1 - second), two === undefined ? Infinity : two / Math.max(1e-6, second));
      const most = ((roll.lands ? CARRIES_AT_FIRST : CARRIES) * Math.abs(speedAt(time).value) * least) / (1 - placeAt(time).value);
      f = loosen(f, Math.min(f, most), roll);
    }
    add(out, time, f);
  }
  return out;
}

/** An open string that a slur brings in is caught firmly, with this share of the weight until `holdS`, back to the usual at `overS`, and
 * then drawn out with this share of the speed, so that it is no louder for it. With only the usual bite it takes its time to swing, each time another. */
export const CATCH = { weight: 1.2, holdS: 0.05, overS: 0.07, speed: 0.7 };

/** The bow's speed and force, where it catches an open string at `time` in mid-stroke, for a note that lasts to `end`. */
export function giveAtCatches(velocity: Curve, force: Curve, catches: { time: number; end: number }[]): { velocity: Curve; force: Curve } {
  if (!catches.length || !velocity.length || !force.length) return { velocity, force };
  const shaped = (curve: Curve, over: number, share: (since: number) => number): Curve => {
    const times = curve.map((e) => e.time);
    for (const { time, end } of catches) {
      for (let t = time; t < Math.min(end, time + over); t += STEP_S) times.push(t);
      times.push(Math.min(end, time + over), end);
    }
    times.sort((a, b) => a - b);
    const at = reader(curve);
    const out: Curve = [];
    let next = 0;
    for (const time of times) {
      while (catches[next]?.time <= time + 1e-9) next++;
      const caught = catches[next - 1];
      add(out, time, at(time).value * (caught && time < caught.end - 1e-9 ? share(time - caught.time) : 1));
    }
    return out;
  };
  return {
    velocity: shaped(velocity, 0, () => CATCH.speed),
    force: shaped(force, CATCH.overS, (since) => 1 + (CATCH.weight - 1) * passing((since - CATCH.holdS) / (CATCH.overS - CATCH.holdS))),
  };
}
