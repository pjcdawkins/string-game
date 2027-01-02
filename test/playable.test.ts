import { expect, it } from "vitest";
import { planPerformance } from "../recording/plan";
import { pieces } from "../src/pieces/catalog";
import { perform } from "../src/pieces/perform";
import { packPlayable, playable } from "../src/pieces/playable";
import type { Playable } from "../src/pieces/playable";

it.each(["god-rest-you-merry", "bwv1007-6-gigue"])("plays %s from the build's file exactly as if planned here", (id) => {
  const plan = playable(planPerformance(pieces.find((p) => p.id === id)!.score));
  const file = JSON.parse(packPlayable(plan)) as Playable;
  expect(file.starts.length).toBeGreaterThan(50);
  expect({ ...file, actions: [] }).toEqual({ ...plan, actions: [] });
  const play = ({ actions, duration, instrument }: Playable): string => JSON.stringify(perform(actions, duration + 3, instrument));
  expect(play(file) === play(plan)).toBe(true); // a diff of this would take for ever
});

it("does not write down a number that JSON has no word for", () => {
  const plan: Playable = { instrument: "violin", actions: [{ time: 0, speed: Infinity }], duration: 1, starts: [0] };
  expect(() => packPlayable(plan)).toThrow('"speed" is Infinity');
});
