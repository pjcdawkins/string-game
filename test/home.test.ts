import { describe, expect, it } from "vitest";
import { planPerformance } from "../recording/plan";
import type { Plan } from "../recording/plan";
import { parseScore } from "../recording/score";
import type { Score } from "../recording/score";
import { pieces } from "../src/pieces/catalog";
import allegroText from "../recording/scores/bwv1005-4-allegro-assai.txt?raw";
import gigaText from "../recording/scores/bwv1004-4-giga.txt?raw";

const modern = (text: string): Score => parseScore(text.replace("style: baroque\n", ""));
const away = (p: Plan): number => p.notes.filter((n) => n.stop && n.hand! > 2).length;

describe("the hand in a baroque score", () => {
  // a test each, as planning a whole piece twice takes seconds
  it.each([["Allegro assai", allegroText], ["Giga", gigaText]])("is mostly in first position, and lets more open strings sound: %s", (_, text) => {
    const [home, not] = [parseScore(text), modern(text)].map((score) => planPerformance(score, { ease: 1 }));
    expect(away(home)).toBeLessThan(0.08 * home.notes.length);
    expect(away(home)).toBeLessThan(away(not) / 4);
    const open = (p: Plan): number => p.notes.filter((n) => !n.stop).length;
    expect(open(home)).toBeGreaterThan(open(not));
  });

  it("still goes up for what is out of reach, and comes home", () => {
    const { notes } = planPerformance(parseScore("style: baroque\ntime: 4/4\ntempo: 60\nsection A\n1 | A5/8 B5/8 C6/8 E6/8 D6/8 B5/8 A5/8 F#5/8\n2 | D5/8 C5/8 B4/8 G4/8 F4/8 E4/8 C4/8 B3/8"), { ease: 1 });
    expect(notes.find((n) => n.name === "E6")!.hand).toBeGreaterThan(2);
    expect(notes.filter((n) => n.bar === 2 && n.stop).every((n) => n.hand! <= 2)).toBe(true);
  });

  it("avoids the open A and E in the C major piece as before", () => {
    const opens = (opts: object): string[] => planPerformance(parseScore(allegroText), opts).notes.filter((n) => !n.stop && n.string > 1).map((n) => n.name);
    expect(opens({ ease: 1 })).toEqual([]);
    expect(opens({ ease: 0 })).toEqual([]);
  });
});

it("is played by a body in the Caprice and both sarabandes only", () => {
  const on = pieces.filter((p) => Number(p.score.meta.ease) > 0 && Number(p.score.meta.rubato) > 0).map((p) => p.title);
  expect(on.sort()).toEqual(["Caprice No. 24 in A minor, Op. 1 No. 24", "Sarabanda", "Sarabande"]);
});
