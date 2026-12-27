import { describe, expect, it } from "vitest";
import { planPerformance } from "../recording/plan";
import { formatScore, parseScore, validateScore } from "../recording/score";
import { chordTones, weigh } from "../recording/weight";

const HEAD = "time: 4/4\ntempo: 60\nstress: plain\nsection A\n";
/** What `weigh` says of one bar, played after nothing. */
function weights(bar: string, chords: { tick: number; ticks: number; name: string }[] = []): number[] {
  const beatTicks = 1008;
  let tick = 0;
  return weigh(
    parseScore(`${HEAD}1 | ${bar}`).sections[0].bars[0].items.map((item) => {
      const event = { tick, beat: 1 + tick / beatTicks, beatTicks, item };
      tick += item.length;
      return event;
    }),
    chords,
  );
}

describe("pillars and ornament", () => {
  it("reads chords", () => {
    expect([...chordTones("Bb")]).toEqual([10, 2, 5]);
    expect([...chordTones("F#o7")]).toEqual([6, 9, 0, 3]);
    expect([...chordTones("Em7b5")]).toEqual([4, 7, 10, 2]);
    expect(() => chordTones("H7")).toThrow(/H7/);
    expect(() => chordTones("Dfoo")).toThrow(/Dfoo/);
  });

  it("keeps the harmony of a score, a chord a beat", () => {
    const text = `${HEAD}1  | D4/2 A4/2\n=  | Dm . A7 .`;
    expect(formatScore(parseScore(text)).replace(/\n\n/, "\n").trim()).toBe(text);
    expect(validateScore(parseScore(text))).toEqual([]);
    expect(validateScore(parseScore(text.replace("A7 .", "A7")))[0]).toMatch(/3 chords for 4 beats/);
  });

  it("leans on a new chord, more on one that holds, and plays lightly what is not in it", () => {
    const chords = [
      { tick: 0, ticks: 2016, name: "Dm" },
      { tick: 2016, ticks: 1008, name: "A7" },
      { tick: 3024, ticks: 1008, name: "Dm" },
    ];
    const w = weights("D4/8 E4/8 F4/8 A4/8 C#4/8 E4/8 D4/4", chords);
    expect(w[0]).toBeGreaterThan(w[4]);
    expect(w[4]).toBeGreaterThan(0);
    expect(w[1]).toBeLessThan(0); // E over D minor
    expect([w[2], w[3], w[5]]).toEqual([0, 0, 0]);
  });

  it("needs no key: without harmony it goes by the line, and says less", () => {
    const w = weights("B4/8 C5/8 C#5/8 Bb5/8 F#4/8 A4/8 G5/4");
    expect(w[1]).toBeLessThan(0); // by step from and to
    expect(w[1]).toBeGreaterThan(-1.5);
    expect(w[4]).toBeGreaterThan(0); // deep, after a leap
    expect(w[4]).toBeLessThan(2);
    expect([w[0], w[2], w[3], w[5], w[6]]).toEqual([0, 0, 0, 0, 0]);
  });

  it("gives the bow more for a pillar and less for an ornament, and changes no time", () => {
    const score = parseScore(`${HEAD}1 | D4/4 F4/8 E4/8 A4/2\n= | Dm . . .`);
    const [plain, shaped] = [0, 1].map((weight) => planPerformance(score, { weight }));
    expect(shaped.notes).toEqual(plain.notes);
    const speeds = ({ actions }: typeof plain): number[] => actions.filter((a) => a.bow).map((a) => a.speed ?? 0);
    const ratio = speeds(shaped).map((s, i) => s / speeds(plain)[i]);
    expect(ratio[0]).toBeGreaterThan(1.02);
    expect(ratio[2]).toBeLessThan(0.98);
    expect(planPerformance(score).actions).toEqual(plain.actions);
  });
});
