/**
 * Has the app's own player play a plan (recording/plan.ts) and writes down all it
 * does. The app and `npm run recording` both use this, so they play alike.
 *
 * The player runs here on a clock of its own, much faster than the music, with its
 * own settings. The result is a track for the audio worklet and, for the same
 * times, what the scene should draw.
 */
import { HANDS } from "../../recording/body";
import { handsMove } from "../../recording/bowing";
import type { Action } from "../../recording/plan";
import { controlSetters } from "../audio/track";
import type { ControlName, Track } from "../audio/track";
import { FINGER_RADIUS, STRINGS_OF } from "../instrument";
import type { InstrumentName } from "../instrument";
import { BOW_END, Player, steadySpeed } from "../player/player";
import type { Direction, PlayerState, Violin } from "../player/player";
import { drift, leanIn } from "../player/contact";
import { drifts, flatAtFirst, grip, restless, unsteady } from "../player/grip";
import type { Gripping } from "../player/grip";
import { carried, giveAtCatches, giveAtRolls, giveAtTurns, leanInto, letGo } from "../player/wrist";
import type { Curve, Leaning, Ringing, Roll, Turn } from "../player/wrist";
import { PLAYER_DEFAULTS } from "../state";

/** Silence before the first note. */
export const LEAD_S = 0.2;
/** The last note's ring. */
export const TAIL_S = 3;

/** The player's frames a second, besides one on every action. */
const FPS = 30;

/** What the scene draws of a player: the app's own state and player are one of these too. */
export interface Hands {
  state: Pick<PlayerState, "tool" | "stringIdx" | "leftMode" | "fingerOn" | "fingerPos">;
  player: Pick<
    Player,
    "bowing" | "bowPos" | "bowVel" | "bowX" | "bowPressure01" | "bowHair" | "fingerPressure" | "secondString" | "keptFingers" | "grabbed" | "pluckAnim" | "contactDir"
  >;
}

export interface Performance {
  track: Track;
  /** The hands after each of the player's frames. */
  frames: (Hands & { time: number })[];
  /** When each bow stroke starts. */
  strokes: number[];
  /** The furthest the bow was from where the plan had it, at the start of a stroke. */
  maxDrift: number;
  /** Frames for which the bow had run out of hair. */
  outOfBow: number;
  /** What the scene draws of each pluck: see PlayerEvents.plucked. */
  plucks: { time: number; p: number; dx: number; stoppedAt: number }[];
}

/** A piece ready to be played, from any of its notes. */
export interface PreparedPiece {
  whole: Performance;
  /** When each note starts, in order, but for the later notes of a chord or trill. */
  starts: number[];
  /** The performance with a new bow stroke at this start, if it was under a slur. */
  startingAt(start: number): Performance;
}

const same = (a: number, b: number): boolean => Math.abs(a - b) < 1e-6;

export function prepare(actions: Action[], starts: number[], end: number, instrument?: InstrumentName): PreparedPiece {
  const whole = perform(actions, end, instrument);
  // played from a legato bow change, there is no stroke before it for the string to ring on from
  const asPlayed = (start: number): boolean =>
    whole.strokes.some((t) => same(t, start)) && !actions.some((a) => a.give && same(a.time, start));
  return {
    whole,
    starts,
    // a string will not speak cleanly from the middle of a stroke
    startingAt: (start) => (asPlayed(start) ? whole : perform(actions, end, instrument, start)),
  };
}

/** With `newStroke`, the bow also starts afresh at the note then. */
export function perform(actions: Action[], end: number, instrument: InstrumentName = "violin", newStroke?: number): Performance {
  const track: Track = { instrument, controls: [], strings: [], plucks: [], end };
  const frames: Performance["frames"] = [];
  const strokes: number[] = [];
  const plucks: Performance["plucks"] = [];
  let now = 0;

  const last = new Map<ControlName, number>();
  const violin: Violin = {
    ...controlSetters((name, value) => {
      if (last.get(name) === value) return;
      last.set(name, value);
      track.controls.push({ time: now, name, value });
    }),
    selectString: (index, second) => track.strings.push({ time: now, index, ...(second !== undefined && { second }) }),
    pluck: (position, force, contactWidth, angle, at) => track.plucks.push({ time: now, position, force, contactWidth, angle, ...(at !== undefined && { at }) }),
  };
  const state: PlayerState = { ...PLAYER_DEFAULTS, tool: "bow", leftMode: "press" };
  const player = new Player(state, violin, { plucked: (p, dx, stoppedAt) => plucks.push({ time: now, p, dx, stoppedAt }) });
  let maxDrift = 0;
  let outOfBow = 0;
  const turns: Turn[] = [];
  const rolls: Roll[] = []; // onto another string in mid-stroke, or landings
  const catches: { time: number; end: number }[] = []; // onto an open one
  const settled: Curve = []; // the bow's force without any bite, on all the strings under it
  const aim: Curve = []; // the speed the bow is heading for
  const ringing: Ringing[] = [];
  const leaning: Leaning[] = [];
  const gripping: Gripping[] = [];
  const lengths: Curve = []; // how much of the string sounds: of two, the shorter
  const pitches: Curve = []; // and what (Hz): of two, the lower
  const tops: Curve = []; // and the higher
  const strings: Curve = []; // and how many are under the bow
  let sinceTurn = false; // the stroke now being drawn started with one
  let drawn: Action | undefined; // and the action that started it

  /** The same direction again: lift for an instant, so it is a new stroke. */
  const again = (dir: Direction): void => {
    player.bowDir = 0;
    player.update(0);
    player.bowDir = dir;
  };

  /** A new stroke without the give of the wrist. A cello's has a landing of its own. */
  const lands = (time: number): void => {
    if (instrument === "violin") rolls.push({ time, end: Infinity, lands: true, pair: !!player.secondString, give: 1, lengths: [1] });
  };

  /** The string, or two, under the bow. */
  const bowed = (): number[] => [state.stringIdx, ...(player.secondString ? [player.secondString.string] : [])];

  /** Each string under the bow, and how much of it is left to sound. */
  const sounding = (): { string: number; length: number }[] => {
    const { secondString: second } = player;
    const held = [{ string: state.stringIdx, ...state }, ...(second ? [second] : [])];
    return held.map(({ string, fingerOn, fingerPos }) => ({ string, length: fingerOn ? 1 - fingerPos - FINGER_RADIUS : 1 }));
  };

  /** Of the notes under the bow (seconds). */
  const periods = (): number[] => sounding().map(({ string, length }) => length / STRINGS_OF[instrument][string].spec.f0);
  /** Of the lowest. */
  const period = (): number => Math.max(...periods());

  /** The stroke that grips, if there is one, ends here. */
  const letsGo = (time: number): void => {
    const grips = gripping[gripping.length - 1];
    if (grips?.end === Infinity) grips.end = time;
  };

  const apply = (a: Action): void => {
    const from = bowed();
    if (a.string !== undefined) player.selectString(a.string);
    // with a new stroke, or alone for a p or f under a slur
    if (a.speed !== undefined) state.autoBowSpeed = a.speed;
    if (a.force !== undefined) state.bowForce = a.force;
    if (a.hold) {
      const [low, high] = a.hold.map(({ string, stop }) => ({ string, position: stop ? stop - FINGER_RADIUS : null }));
      player.doubleStop(low, high, a.ready);
    }
    const turning = turns[turns.length - 1];
    if (sinceTurn && player.secondString && a.bow === undefined) turning.alone ??= a.time;
    settled.push({ time: a.time, value: state.bowForce * bowed().length });
    // a finger that presses less is less flat, and stops the string nearer its middle
    for (const { string, stop, press } of a.slide ?? []) player.slideFinger(stop - FINGER_RADIUS * press, string, press);
    const starts = newStroke !== undefined && same(a.time, newStroke);
    const holds = gripping[gripping.length - 1];
    if (drawn?.prompt && holds?.end === Infinity && handsMove(a) && !a.hold && bowed().length === 1) holds.noteEnd ??= a.time;
    const rolling = rolls[rolls.length - 1];
    if (rolling?.end === Infinity && (starts || handsMove(a))) rolling.end = a.time;
    const caught = catches[catches.length - 1];
    if (caught?.end === Infinity && (starts || handsMove(a))) caught.end = a.time;
    if (a.catches && !starts) catches.push({ time: a.time, end: Infinity });
    if (a.give && a.bow === undefined && !starts) rolls.push({ time: a.time, end: Infinity, pair: !!player.secondString, give: a.give, lengths: [1] });
    if (a.bow === undefined && starts && player.bowDir !== 0) {
      if (sinceTurn) turns[turns.length - 1].end = a.time;
      sinceTurn = false;
      const leant = leaning[leaning.length - 1];
      if (leant?.end === Infinity) leant.end = a.time;
      const soft = drawn?.alone ?? drawn;
      if (drawn && soft?.gathers) {
        // from the air too, and as gently, but for two strings at once
        const rung = ringing[ringing.length - 1];
        if (rung?.end === Infinity) rung.end = a.time;
        ringing.push({ time: a.time, end: Infinity, rings: drawn.rings ?? 0, ...(!player.secondString && { bites: soft.bites, heads: steadySpeed(state.autoBowSpeed), gathers: soft.gathers }) });
      }
      again(player.bowDir);
      strokes.push(a.time);
      letsGo(a.time);
      if (drawn?.speedsUp) gripping.push({ time: a.time, end: Infinity, upS: drawn.speedsUp, ahead: drawn.prompt });
      lands(a.time);
    }
    if (a.bow !== undefined) {
      drawn = a.bow ? a : undefined;
      letsGo(a.time);
      if (a.speedsUp) gripping.push({ time: a.time, end: Infinity, upS: a.speedsUp, ahead: a.prompt });
      const rung = ringing[ringing.length - 1];
      if (rung?.end === Infinity) Object.assign(rung, { end: a.time, lifts: a.bow === 0 });
      const leant = leaning[leaning.length - 1];
      if (leant?.end === Infinity) leant.end = a.time;
      if (a.leans && a.give && a.bow && !starts) leaning.push({ time: a.time, end: Infinity, leans: a.leans, crossing: bowed().some((s) => !from.includes(s)) });
      const fromAir = a.bites !== undefined && !(a.give && !starts);
      if (a.rings || fromAir || a.gathers) ringing.push({ time: a.time, end: Infinity, rings: a.rings ?? 0, ...(fromAir && { bites: a.bites, heads: steadySpeed(state.autoBowSpeed) }), ...(a.gathers && { gathers: a.gathers }) });
      if (sinceTurn) turns[turns.length - 1].end = a.time;
      sinceTurn = !!a.give && !starts;
      if (sinceTurn) {
        const crossing = bowed().some((s) => !from.includes(s));
        turns.push({ time: a.time, end: Infinity, crossing, period: 0, share: 1, give: a.give!, ...(a.gentle && { gentle: a.gentle }), ...(crossing && !player.secondString && { drawsIn: instrument }) });
      }
      if (a.bow && !sinceTurn) lands(a.time);
      if (a.bow === player.bowDir) again(a.bow);
      player.bowDir = a.bow;
      if (a.bow !== 0) {
        strokes.push(a.time);
        // check each stroke's travel on its own, then put the bow where the plan
        // has it: small differences would otherwise add up over the piece
        if (!a.retake) maxDrift = Math.max(maxDrift, Math.abs(player.bowX - a.bowX!));
        player.bowX = a.bowX!;
        player.landing = a.landing ?? 0;
      }
    }
    if (player.bowDir !== 0) aim.push({ time: a.time, value: player.bowDir * steadySpeed(state.autoBowSpeed) });
    const rung = ringing[ringing.length - 1];
    if (a.bow === undefined && !starts && rung?.end === Infinity && rung.bites !== undefined && (a.stop !== undefined || a.hold || a.string !== undefined)) rung.bitesUntil ??= a.time;
    if (a.stop !== undefined) {
      if (a.stop === 0) player.liftFinger();
      else player.stopFinger(a.stop - FINGER_RADIUS);
    }
    lengths.push({ time: a.time, value: Math.min(...sounding().map(({ length }) => length)) });
    pitches.push({ time: a.time, value: 1 / period() });
    tops.push({ time: a.time, value: 1 / Math.min(...periods()) });
    strings.push({ time: a.time, value: bowed().length });
    if (a.contact !== undefined) player.bowPos = a.contact;
    if (a.bow && sinceTurn) {
      const turn = turns[turns.length - 1]; // with the finger and the bow in their new places
      turn.period = period();
      // a cello's bow is heavy enough for its speed there: a slower one only chokes the string
      if (instrument === "violin") turn.share = (1 - player.bowPos) / Math.max(...sounding().map(({ length }) => length));
    }
    const roll = rolls[rolls.length - 1];
    if (roll && same(roll.time, a.time)) roll.lengths = sounding().map(({ length }) => length);
    if (a.pluck !== undefined) player.pluckLeftHand(a.pluck);
    if (a.keep) player.keepFingers(a.keep);
  };

  let t = 0;
  // a finger can be left down for longer than that
  for (const a of [...actions.filter((x) => x.time <= end + 1e-6), { time: end }]) {
    const gap = a.time - t;
    const steps = Math.max(1, Math.ceil(gap * FPS - 1e-6));
    for (let i = 1; i <= steps; i++) {
      now = t + (gap * i) / steps;
      if (i === steps) apply(a);
      player.update(gap / steps);
      if (Math.abs(player.bowX) >= BOW_END - 0.001) outOfBow++;
      frames.push({ time: now, ...look(state, player) });
    }
    t = a.time;
  }
  showEarly(frames, actions);
  for (const c of catches) c.end = Math.min(c.end, end);
  if (turns.length || rolls.length || catches.length) track.controls = withGive(track.controls, { aim, turns, settled, rolls, catches });
  if (ringing.length) {
    const ended = ringing.map((r) => ({ ...r, end: Math.min(r.end, end) }));
    const reshaped = (["bowVelocity", "bowForce"] as const).flatMap((name) => letGo(track.controls.filter((c) => c.name === name), ended, name === "bowVelocity" ? "speed" : "force").map((e) => ({ ...e, name })));
    track.controls = [...track.controls.filter(({ name }) => name !== "bowVelocity" && name !== "bowForce"), ...reshaped].sort((x, y) => x.time - y.time);
  }
  if (leaning.length) {
    const ended = leaning.map((l) => ({ ...l, end: Math.min(l.end, end) }));
    const speed = track.controls.filter((c) => c.name === "bowVelocity");
    const leant = (["bowVelocity", "bowForce"] as const).flatMap((name) => leanInto(track.controls.filter((c) => c.name === name), ended, speed, instrument === "cello").map((e) => ({ ...e, name })));
    track.controls = [...track.controls.filter(({ name }) => name !== "bowVelocity" && name !== "bowForce"), ...leant].sort((x, y) => x.time - y.time);
  }
  // the fingers roll the stick from one amount of hair to the next, never in a jump
  const hair = rolled(actions.flatMap((a) => (a.hair !== undefined ? [{ time: a.time, value: a.hair }] : [])), end);
  if (hair.length) {
    track.controls = [...track.controls.filter(({ name }) => name !== "bowHair"), ...hair.map((e) => ({ ...e, name: "bowHair" as const }))].sort((x, y) => x.time - y.time);
  }
  const place = drifting(track, rolls, gripping.length > 0);
  if (gripping.length) track.controls = held(track.controls, gripping.map((g) => ({ ...g, end: Math.min(g.end, end) })), strokes, { length: lengths, freq: pitches, top: tops, strings }, end, instrument);
  for (const frame of frames) frame.player.bowPos = place(frame.time) ?? frame.player.bowPos;
  rollOff(track, actions, strokes, newStroke);
  showHair(frames, track.controls);
  return { track, frames, strokes, maxDrift, outOfBow, plucks };
}

/** The bow on its way over to the next string: it lets go of the one before little by little. The new one starts just as it
 * would by itself, and what is left on the old one comes on top: with its weight only passed on to it, it would jump an octave. */
function rollOff(track: Track, actions: Action[], strokes: number[], newStroke?: number): void {
  const passing = actions.filter((a) => a.rollsOff && a.rollsOff.seconds > ROLL_OFF.stepS && !strokes.some((t) => same(t, a.time)) && !(newStroke !== undefined && same(a.time, newStroke)));
  if (!passing.length) return;
  const { controls } = track;
  const names = ["bowForce", "bowShare", "secondFingerOn", "secondFingerPosition", "secondFingerPressure"] as const;
  const curves = Object.fromEntries(names.map((name) => [name, controls.filter((c) => c.name === name)]));
  /** What a control is at `time`, or just before it. */
  const at = (name: (typeof names)[number], time: number, before = false): number | undefined => {
    const curve = curves[name];
    let [low, high] = [-1, curve.length - 1];
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (curve[mid].time < time + (before ? -1e-6 : 1e-6)) low = mid;
      else high = mid - 1;
    }
    return curve[low]?.value;
  };
  const added: Track["controls"] = [];
  const spans: { from: number; to: number }[] = [];
  for (const { time, rollsOff } of passing) {
    const { string, stop, seconds } = rollsOff!;
    const i = track.strings.findIndex((s) => same(s.time, time));
    const now = track.strings[i];
    const to = time + seconds;
    if (!now || now.second !== undefined || Math.abs(now.index - string) !== 1 || track.strings[i + 1]?.time < to + 1e-6) continue;
    const had = at("bowForce", time, true);
    if (had === undefined) continue;
    const set = (when: number, name: ControlName, value: number | undefined): void => void (value !== undefined && added.push({ time: when, name, value }));
    now.second = string;
    track.strings.splice(i + 1, 0, { time: to, index: now.index });
    set(time, "secondFingerOn", stop ? 1 : 0);
    set(time, "secondFingerPosition", stop ? stop - FINGER_RADIUS : 0);
    set(time, "secondFingerPressure", stop ? 1 : 0);
    const steps = Math.ceil(seconds / ROLL_OFF.stepS);
    for (let k = 0; k < steps; k++) {
      const when = time + (k * seconds) / steps;
      const own = at("bowForce", when) ?? had;
      const left = ROLL_OFF.left * Math.min(own, had) * (1 - (k + 0.5) / steps);
      set(when, "bowForce", own + left);
      set(when, "bowShare", left / (own + left));
    }
    for (const name of names) set(to, name, at(name, to));
    spans.push({ from: time, to });
  }
  const within = (time: number): boolean => spans.some(({ from, to }) => time > from - 1e-6 && time < to + 1e-6);
  track.controls = [...controls.filter((c) => !(names as readonly string[]).includes(c.name) || !within(c.time)), ...added].sort((a, b) => a.time - b.time);
}
/** The old string keeps this share of what it had, or of what the new one has if that is less, and then less and less. With all of it, more new strings jump an octave. */
const ROLL_OFF = { left: 0.5, stepS: 0.004 };

/** The bow's controls as an arm that is never quite steady draws it, and grips the string all the same. `strokes`: the start of each, whether or not it grips. */
function held(controls: Track["controls"], gripping: Gripping[], strokes: number[], sounds: Record<"length" | "freq" | "top" | "strings", Curve>, end: number, instrument: InstrumentName): Track["controls"] {
  const curve = (name: ControlName): Curve => controls.filter((c) => c.name === name);
  const [speed, weight] = (["speed", "weight"] as const).map(unsteady);
  const { velocity, force } = grip({ velocity: curve("bowVelocity"), force: curve("bowForce"), place: curve("bowPosition"), ...sounds, share: curve("bowShare") }, gripping, { speed, weight }, instrument);
  const all = strokes.map((time, i) => ({ time, end: strokes[i + 1] ?? Infinity, upS: 0 }));
  const reshaped: Partial<Record<ControlName, Curve>> = {
    bowVelocity: velocity,
    bowForce: force,
    bowHair: flatAtFirst(curve("bowHair"), all, sounds.freq),
    fingerPosition: restless(curve("fingerPosition"), FINGER_RADIUS, end),
    secondFingerPosition: restless(curve("secondFingerPosition"), FINGER_RADIUS, end),
  };
  const names = Object.keys(reshaped) as ControlName[];
  return [...controls.filter(({ name }) => !names.includes(name)), ...names.flatMap((name) => reshaped[name]!.map((e) => ({ ...e, name })))].sort((a, b) => a.time - b.time);
}

/** The bow's controls reshaped where the wrist gives; the rest as they were. */
function withGive(controls: Track["controls"], { aim, turns, settled, rolls, catches }: { aim: Curve; turns: Turn[]; settled: Curve; rolls: Roll[]; catches: { time: number; end: number }[] }): Track["controls"] {
  const curve = (name: ControlName): Track["controls"] => controls.filter((c) => c.name === name);
  const turned = giveAtTurns(curve("bowVelocity"), curve("bowForce"), aim, turns);
  const rolled = giveAtRolls(turned.velocity, turned.force, settled, rolls.filter((r) => !r.lands));
  const { velocity, force } = giveAtCatches(rolled.velocity, rolled.force, catches);
  return [
    ...controls.filter(({ name }) => name !== "bowVelocity" && name !== "bowForce"),
    ...velocity.map((e) => ({ ...e, name: "bowVelocity" as const })),
    ...force.map((e) => ({ ...e, name: "bowForce" as const })),
  ].sort((a, b) => a.time - b.time);
}

/** The fingers start a little ahead (seconds), and take about so long. */
const ROLLS = { ahead: 0.05, takes: 0.06, step: 0.02 };
function rolled(wanted: Curve, end: number): Curve {
  if (!wanted.length) return [];
  let [now, k] = [wanted[0].value, 0];
  return Array.from({ length: Math.ceil(end / ROLLS.step) }, (_, i) => {
    const time = i * ROLLS.step;
    while (wanted[k + 1]?.time <= time + ROLLS.ahead) k++;
    now += (wanted[k].value - now) * (1 - Math.exp(-ROLLS.step / ROLLS.takes));
    return { time, value: now };
  });
}

/** Has the bow drift along the string in the track instead of jumping, and says where it then is
 * at times that only go forward. `wanders`: the hand does not hold it quite where it was meant to be. */
function drifting(track: Track, rolls: Roll[], wanders: boolean): (time: number) => number | undefined {
  const curve = (name: ControlName): Curve => track.controls.filter((c) => c.name === name);
  const wanted = wanders ? drifts(curve("bowPosition"), track.end) : curve("bowPosition");
  const { stringMm } = HANDS[track.instrument ?? "violin"];
  const pair = [{ time: 0, value: 0 }, ...track.strings.map(({ time, second }) => ({ time, value: second === undefined ? 0 : 1 }))];
  const place = drift({ wanted, velocity: curve("bowVelocity"), on: curve("bowOn"), pair, end: track.end, stringMm });
  track.controls = [
    ...track.controls.filter(({ name }) => name !== "bowPosition" && name !== "bowForce"),
    ...place.map((e) => ({ ...e, name: "bowPosition" as const })),
    ...carried(leanIn(curve("bowForce"), wanted, place), curve("bowVelocity"), place, curve("bowShare"), rolls).map((e) => ({ ...e, name: "bowForce" as const })),
  ].sort((a, b) => a.time - b.time);
  let i = 0;
  return (time) => {
    while (place[i + 1]?.time <= time + 1e-9) i++;
    return place[i]?.value;
  };
}

/** Draws the bow with as much of its hair on the string as the track has. */
function showHair(frames: Performance["frames"], controls: Track["controls"]): void {
  const hair = controls.filter(({ name }) => name === "bowHair");
  let i = 0;
  for (const frame of frames) {
    while (hair[i + 1]?.time <= frame.time + 1e-9) i++;
    if (hair[i]) frame.player = { ...frame.player, bowHair: hair[i].value };
  }
}

/** Draws the fingers that are down before the bow needs them. */
function showEarly(frames: Performance["frames"], actions: Action[]): void {
  let i = 0;
  for (const { time, early } of actions) {
    if (!early) continue;
    while (frames[i] && frames[i].time < time - 0.2) i++;
    for (const { string, stop, ahead, leaves } of early) {
      for (let k = i; frames[k]?.time < time - 1e-6; k++) {
        const { player } = frames[k];
        if (frames[k].time < time - ahead - 1e-6) continue;
        frames[k].player = { ...player, keptFingers: [...player.keptFingers.filter((f) => !leaves.includes(f.string) && f.string !== string), { string, fingerPos: stop - FINGER_RADIUS }] };
      }
    }
  }
}

/** The hands as they are now. */
function look(state: PlayerState, player: Player): Hands {
  const { tool, stringIdx, leftMode, fingerOn, fingerPos } = state;
  const { bowing, bowPos, bowVel, bowX, bowPressure01, bowHair, fingerPressure, secondString: second } = player;
  return {
    state: { tool, stringIdx, leftMode, fingerOn, fingerPos },
    player: {
      bowing,
      bowPos,
      bowVel,
      bowX,
      bowPressure01,
      bowHair,
      fingerPressure,
      secondString: second && {
        string: second.string,
        fingerOn: second.fingerOn,
        fingerPos: second.fingerPos,
        fingerPressure: second.fingerPressure,
      },
      keptFingers: player.keptFingers,
      grabbed: null,
      pluckAnim: null,
      contactDir: 0,
    },
  };
}
