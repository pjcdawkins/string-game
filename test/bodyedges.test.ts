import { describe, expect, it } from "vitest";
import { planPerformance } from "../recording/plan";
import type { Plan, PlannedNote } from "../recording/plan";
import { checkPlayer } from "../recording/report";
import { parseScore } from "../recording/score";
import { broadenEnds, takeBreaths } from "../recording/timing";
import sarabandaText from "../recording/scores/bwv1004-3-sarabanda.txt?raw";
import { FINGER_RADIUS } from "../src/instrument";
import { PLAYER_DEFAULTS } from "../src/state";
import { Player } from "../src/player/player";
import { controlSetters } from "../src/audio/track";

const plan = (bars: string, opts = {}, head = "time: 4/4\ntempo: 60\n"): Plan => planPerformance(parseScore(`${head}section A\n${bars}`), { ease: 1, ...opts });
const rises = (at: (tick: number) => number, from: number, to: number): boolean => {
  for (let t = from; t < to; t++) if (at(t + 1) <= at(t)) return false;
  return true;
};

describe("a player with a body, in scores unlike the pieces", () => {
  it("refuses endless ease, rubato and slides", () => {
    for (const name of ["ease", "rubato", "slides"]) expect(() => plan("1 | A4/1", { [name]: Infinity })).toThrow(name);
  });

  it("keeps notes in order after a breath, where the tempo leaps or breaths crowd", () => {
    const beat = 480;
    const leap = (tick: number): number => (tick < 4 * beat ? tick / beat : 4 + (tick - 4 * beat) / beat / 20);
    expect(rises(takeBreaths(leap, [{ tick: 4 * beat, seconds: 0.1 }], beat), 0, 40 * beat)).toBe(true);
    const crowd = [4, 5, 6, 7, 8].map((b) => ({ tick: b * beat, seconds: 0.5 }));
    const late = takeBreaths((tick) => tick / beat / 4, crowd, beat);
    expect(rises(late, 0, 60 * beat)).toBe(true);
    expect(late(60 * beat)).toBeCloseTo(15, 6); // and the pulse comes back
  });

  it("broadens a short repeated section without a jump, and never before the start", () => {
    const beat = 480;
    const at = broadenEnds((t) => t / beat, [{ tick: 2 * beat, passage: false }, { tick: 4 * beat, passage: true }], beat, 1);
    for (let t = 0; t < 5 * beat; t++) expect(at(t + 1) - at(t)).toBeLessThan(3 / beat);
    expect(broadenEnds((t) => t / beat, [{ tick: 3 * beat, passage: true }], beat, 1)(0)).toBe(0);
  });

  it("takes the bow back within a long staccato slur rather than give up", () => {
    const long = Array.from({ length: 6 }, (_, b) => `${b + 1} | ${["C5", "D5", "E5", "F5"].map((n, i) => `${n}/4'${!b && !i ? "(" : b === 5 && i === 3 ? ")" : ""}`).join(" ")}`).join("\n");
    const played = plan(long);
    expect(played.notes).toHaveLength(24);
    expect(played.retakes).toBeGreaterThan(0);
  });

  it("takes the bow back in a rest after a very short note", () => {
    // the bow gains on each long down bow, and the short up bow cannot bring it back
    const bars = Array.from({ length: 8 }, (_, b) => `${b + 1} | C5/2 D5/32 r/32 r/16 r/8 r/4`).join("\n");
    const { actions, notes, retakes } = plan(bars, {}, "time: 4/4\ntempo: 60\n");
    expect(retakes).toBeGreaterThan(0);
    for (const a of actions.filter((a) => a.retake).slice(1)) expect(notes.find((n) => Math.abs(n.start - a.time) < 1e-6)!.name).toBe("C5");
  });

  it("holds a wide rolled chord one step at a time, and says so when no hand could play one", () => {
    const wide = plan("1 | [G#3 D#4 D6 A6]/1");
    expect(wide.notes.map((n) => n.finger)).not.toContain(undefined);
    expect(new Set(wide.notes.map((n) => n.hand)).size).toBe(2);
    expect(wide.compromises.join()).not.toContain("no hand");
    expect(plan("strings: G D\n1 | [G#3 C#5]/1").compromises.join()).toContain("no hand could hold");
  });

  it("starts a slide within the note it leaves, however much is asked for", () => {
    const much = plan("1 | F#5/2( F#6/2)", { slides: 50 });
    const [from] = much.notes;
    expect(from.slide).toBeLessThanOrEqual(0.12);
  });

  it("lands on the beat only if the finger is not there already", () => {
    const { actions, notes } = planPerformance(parseScore(sarabandaText.replace("style: baroque\n", "")), { ease: 1, rubato: 1, phrasing: 0, swell: 0, tempo: 46 }); // a time in which it has both
    const seen = { there: 0, lands: 0 };
    notes.forEach((from) => {
      const to = notes.filter((n) => Math.abs(n.start - from.end) < 1e-6);
      if (!from.slide || to.length !== 1) return;
      const last = actions.filter((a) => a.slide && a.time < to[0].start).pop()!.slide![0];
      const there = last.stop === to[0].stop;
      seen[there ? "there" : "lands"]++;
      expect(actions.some((a) => a.stop !== undefined && Math.abs(a.time - to[0].start) < 1e-6)).toBe(!there);
    });
    expect(seen.there).toBeGreaterThan(0);
    expect(seen.lands).toBeGreaterThan(0);
  });

  it("is checked within a very short note, not before it", () => {
    const note = (start: number, end: number, stop: number): PlannedNote => ({ bar: 1, beat: 1, name: "A4", freq: 440, string: 1, stop, start, end, slurred: false, rolled: false });
    const notes = [note(0, 1, 0.1), note(1, 1.004, 0.2)];
    const at = (block: number, name: string, value: number) => ({ block, name, value });
    const params = [at(0, "string", 1), at(0, "fingerOn", 1), at(0, "bowOn", 1), at(0, "bowVelocity", 0.2), at(0, "fingerPosition", 0.1 - FINGER_RADIUS), at(1000, "fingerPosition", 0.2 - FINGER_RADIUS)];
    const rec = { plan: { notes, instrument: "violin" }, log: { params, messages: [] }, player: { outOfBow: 0, maxDrift: 0 }, rate: 1000, quantum: 1 };
    expect(checkPlayer(rec as unknown as Parameters<typeof checkPlayer>[0])).toEqual([]);
  });

  it("is firm at once when a slide ends with full pressure", () => {
    const set: Record<string, number> = {};
    const player = new Player({ ...PLAYER_DEFAULTS, tool: "bow", leftMode: "press" }, { ...controlSetters((n, v) => (set[n] = v)), selectString: () => {}, pluck: () => {} }, {});
    player.stopFinger(0.2);
    for (let i = 0; i < 60; i++) player.update(1 / 60);
    const full = set.fingerPressure;
    player.slideFinger(0.25, undefined, 0.45);
    player.update(0.006);
    expect(set.fingerPressure).toBeLessThan(0.6 * full);
    player.slideFinger(0.3, undefined, 1);
    player.update(0.006);
    expect(set.fingerPressure).toBeCloseTo(full, 2);
  });
});
