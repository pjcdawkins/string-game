import { describe, expect, it } from "vitest";
import { HANDS } from "../recording/body";
import { planPerformance } from "../recording/plan";
import { parseScore } from "../recording/score";
import { perform } from "../src/pieces/perform";
import { drift, leanIn } from "../src/player/contact";
import type { Curve } from "../src/player/wrist";
import type { ControlName } from "../src/audio/track";
import foliaText from "../recording/scores/la-folia.txt?raw";
import preludeText from "../recording/scores/bwv1007-1-prelude.txt?raw";

const HAIR_MM = 570; // that passes in a second at speed 1
const at = (c: Curve, time: number): number => c.filter((e) => e.time <= time + 1e-9).pop()!.value;
const steady = (value: number): Curve => [{ time: 0, value }];
/** Two places in turn, `each` seconds long. */
const alternate = (each: number, count: number): Curve => Array.from({ length: count }, (_, i) => ({ time: i * each, value: i % 2 ? 0.92 : 0.88 }));

describe("the bow along the string", () => {
  const mm = 328;
  const bow = { velocity: steady(0.3), on: steady(1), pair: steady(0), stringMm: mm };

  it("goes from one long note's place to the next's, setting off before the change", () => {
    const place = drift({ ...bow, wanted: [{ time: 0, value: 0.88 }, { time: 3, value: 0.92 }], end: 6 });
    expect(at(place, 1.5)).toBeCloseTo(0.88, 2);
    expect(at(place, 4.5)).toBeCloseTo(0.92, 2);
    expect(at(place, 2.99)).toBeGreaterThan(0.885);
    expect(at(place, 2.99)).toBeLessThan(0.915);
  });

  it("keeps still between the places of quick notes, as in a trill", () => {
    const place = drift({ ...bow, wanted: alternate(0.08, 40), end: 3.2 }).filter((e) => e.time > 1 && e.time < 2.2).map((e) => e.value);
    expect((Math.max(...place) - Math.min(...place)) * mm).toBeLessThan(0.5);
    // nearer the bridge than halfway: weight mends that, and nothing mends too far out
    expect(Math.min(...place)).toBeGreaterThan(0.905);
  });

  it("keeps closer to its place on two strings, on either side", () => {
    const wanted = [{ time: 0, value: 0.92 }, { time: 1, value: 0.88 }, { time: 1.4, value: 0.92 }];
    const [one, two] = [0, 1].map((pair) => at(drift({ ...bow, wanted, pair: steady(pair), end: 2.4 }), 1.2));
    expect(two - 0.88).toBeLessThan(0.7 * (one - 0.88));
  });

  it("does not move while it is stopped, and is free while it is lifted", () => {
    const wanted = [{ time: 0, value: 0.88 }, { time: 1, value: 0.92 }];
    const stopped = drift({ ...bow, wanted, velocity: [{ time: 0, value: 0.3 }, { time: 0.9, value: 0 }, { time: 1.1, value: -0.3 }], end: 2 });
    expect(Math.abs(at(stopped, 1.09) - at(stopped, 0.91)) * mm).toBeLessThan(0.1);
    const resting = drift({ ...bow, wanted: [{ time: 0, value: 0.88 }, { time: 10, value: 0.92 }], velocity: steady(0), end: 20 }).map((e) => e.value);
    expect((Math.max(...resting) - Math.min(...resting)) * mm).toBeLessThan(0.05);
    const lifted = drift({ ...bow, wanted, on: [{ time: 0, value: 1 }, { time: 0.9, value: 0 }, { time: 1.1, value: 1 }], end: 2 });
    expect(at(lifted, 0.89)).toBeCloseTo(0.88, 2);
    expect(at(lifted, 1.11)).toBeCloseTo(0.92, 2);
    expect(at(lifted, 1.11) - at(lifted, 0.89)).toBeGreaterThan(0.025);
  });

  it("leans in where it is nearer the bridge than is best, and never eases off", () => {
    expect(at(leanIn(steady(0.4), steady(0.84), steady(0.88)), 0)).toBeCloseTo(0.4 * (0.16 / 0.12) ** 1.5, 6);
    expect(at(leanIn(steady(0.4), steady(0.92), steady(0.88)), 0)).toBeCloseTo(0.4, 6);
  });

  it.each([["La Folia", foliaText], ["the cello's Prélude", preludeText]])("never jumps in %s: it drifts by a slant that a bow can have", (_, text) => {
    const plan = planPerformance(parseScore(text));
    const { stringMm } = HANDS[plan.instrument];
    const { track, frames } = perform(plan.actions, plan.duration, plan.instrument);
    const reader = (name: ControlName): ((time: number) => number) => {
      const c = track.controls.filter((e) => e.name === name);
      let i = 0;
      return (time) => {
        while (c[i + 1]?.time <= time + 1e-9) i++;
        return c[i].value;
      };
    };
    const [placeAt, speedAt, onAt] = (["bowPosition", "bowVelocity", "bowOn"] as const).map(reader);
    let before: number | undefined;
    let most = 0;
    let travelled = 0; // since it was last checked
    for (let time = 0, k = 0; time < plan.duration; time += 0.01, k++) {
      travelled += Math.abs(speedAt(time)) * HAIR_MM * 0.01;
      if (onAt(time) < 0.5) before = undefined;
      else if (before === undefined) before = placeAt(time);
      else if (k % 10) continue;
      else {
        const now = placeAt(time);
        most = Math.max(most, Math.abs(now - before) * stringMm - 0.2 * travelled);
        before = now;
      }
      travelled = 0;
    }
    expect(most).toBeLessThan(0.5); // mm more than at some 11 degrees
    // and that is how it is drawn
    const placed = reader("bowPosition");
    for (const f of frames) if (f.time < plan.duration) expect(f.player.bowPos).toBe(placed(f.time));
    // and with as much of its hair on the string
    const hair = reader("bowHair");
    for (const f of frames) expect(f.player.bowHair).toBe(hair(f.time));
  });
});
