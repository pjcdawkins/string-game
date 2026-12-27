import { describe, expect, it } from "vitest";
import { convertMusicXml } from "../recording/musicxml";
import { grips } from "../recording/body";
import type { Grip } from "../recording/body";
import { mordentNotes, planPerformance } from "../recording/plan";
import type { Plan } from "../recording/plan";
import { formatScore, parseScore, validateScore } from "../recording/score";
import { STRUNG } from "../recording/strings";
import { perform } from "../src/pieces/perform";
import { COMMA_CENTS, OPEN_FREQ, noteFrequency } from "../src/intonation";
import { parsePitch } from "../recording/score";

const files = import.meta.glob<string>("../recording/scores/bwv1007-*.txt", { query: "?raw", import: "default", eager: true });
const suite = Object.entries(files).map(([path, text]) => ({ name: /bwv1007-(.*)\.txt/.exec(path)![1], text }));
const tiny = (bars: string, key = "G major") => parseScore(`instrument: cello\nkey: ${key}\ntime: 4/4\ntempo: 60\nsection A\n${bars}`);
const cents = (a: number, b: number): number => 1200 * Math.log2(a / b);
const stops = (plan: Plan): string[] => plan.notes.map((n) => `${n.name} ${STRUNG.cello.names[n.string]}`);

describe("the first Cello Suite", () => {
  it("is all there", () => {
    const bars = suite.map(({ text }) => parseScore(text).sections.reduce((n, s) => n + s.bars.filter((b) => !b.upbeat).length, 0));
    expect(Object.fromEntries(suite.map(({ name }, i) => [name, bars[i]]))).toEqual({ "1-prelude": 42, "2-allemande": 32, "3-courante": 42, "4-sarabande": 16, "5-menuets": 72, "6-gigue": 34 });
  });

  it.each(suite)("$name is valid, and playable without running out of bow", ({ text }) => {
    const score = parseScore(text);
    expect(validateScore(score)).toEqual([]);
    expect(formatScore(score)).toBe(text.replace(/^#.*\n/, ""));
    const plan = planPerformance(score);
    expect(plan.instrument).toBe("cello");
    // where the finger is put agrees with the note, but for what the bow does to a double stop
    for (const n of plan.notes) {
      expect(Math.abs(cents(STRUNG.cello.freq[n.string] / (1 - n.stop), n.freq))).toBeLessThan(10);
    }
    const { track, maxDrift, outOfBow } = perform(plan.actions, plan.duration, plan.instrument);
    expect(track.instrument).toBe("cello");
    expect([maxDrift < 0.04, outOfBow]).toEqual([true, 0]); // as in pieces.test.ts, for bows whose speed keeps changing
  });

  it("plays the first Menuet again after the second", () => {
    const { sections } = parseScore(suite.find((s) => s.name === "5-menuets")!.text);
    const items = (from: number) => sections.slice(from, from + 2).flatMap((s) => s.bars.map((b) => b.items));
    expect(sections).toHaveLength(6);
    expect(items(4)).toEqual(items(0));
  });
});

describe("a score for cello", () => {
  it("goes down to C2, and names its strings", () => {
    expect(validateScore(tiny("1 | C2/1"))).toEqual([]);
    expect(validateScore(tiny("1 | B1/1"))[0]).toMatch(/below C2/);
    const on = (strings: string) => validateScore(parseScore(`instrument: cello\ntime: 4/4\nsection A\nstrings: ${strings}\n1 | D3/1`));
    expect(on("C G")).toEqual([]);
    expect(on("E")[0]).toMatch(/C, G, D and A/);
    expect(() => planPerformance(parseScore("instrument: tuba\ntime: 4/4\nsection A\n1 | D4/1"))).toThrow(/tuba/);
  });

  it("uses all four strings, and changes string sooner than a violin", () => {
    expect(stops(planPerformance(tiny("1 | C2/4 G2/4 D3/4 A3/4")))).toEqual(["C2 C", "G2 G", "D3 D", "A3 A"]);
    // a fifth up is out of reach in first position, where a violin has its fourth finger
    expect(STRUNG.cello.home).toBeLessThan(STRUNG.violin.home);
    expect(stops(planPerformance(tiny("1 | F#3/4( G3/4 A3/4 B3/4)")))).toEqual(["F#3 D", "G3 D", "A3 A", "B3 A"]);
  });

});

describe("a cellist's left hand", () => {
  const { hand } = STRUNG.cello;
  const holds = (...semis: number[]): Grip[] => grips(semis.map((s, string) => ({ string, semis: s })), hand);
  const least = (found: Grip[]): number => Math.min(...found.map((g) => g.strain));

  it("holds a minor third, and stretches to a major one, but no further", () => {
    expect(least(holds(2, 5))).toBe(0);
    expect(least(holds(2, 6))).toBeGreaterThan(0);
    expect(holds(2, 6)).not.toEqual([]);
    expect(holds(2, 7)).toEqual([]);
  });

  it("fingers a scale as cellists do", () => {
    const { notes } = planPerformance(tiny("1 | E3/4 F#3/4 G3/4 A3/4\n2 | B3/4 C4/4 D4/4 r/4"), { ease: 1 });
    expect(notes.map((n) => [n.name, n.finger])).toEqual([["E3", 1], ["F#3", 3], ["G3", 4], ["A3", 0], ["B3", 1], ["C4", 2], ["D4", 4]]);
  });

  it("shifts for what is out of reach, and never plays where no hand can go", () => {
    const plan = planPerformance(tiny("1 | E2/4 G4/4 D4/4 B3/4\n2 | D4/4 B3/4 C2/2"), { ease: 1 });
    expect(plan.shifts).toBeGreaterThan(0);
    for (const n of plan.notes) expect([n.name, n.stop > 0]).toEqual([n.name, !!n.finger]);
    for (const n of plan.notes) expect(n.stop).toBeLessThan(0.65);
  });

  it("finds the strings for a chord that is out of reach on others", () => {
    const { notes } = planPerformance(tiny("1 | [D4 A4 B4]/1"), { ease: 1 });
    expect(new Set(notes.map((n) => n.name))).toEqual(new Set(["D4", "A4", "B4"]));
    expect(notes.every((n) => n.finger)).toBe(true);
  });

  it("plays the Sarabande, which is as long as without it but for the endings", () => {
    const score = parseScore(suite.find((s) => s.name === "4-sarabande")!.text);
    const plan = planPerformance(score);
    expect(plan.notes.every((n) => (n.stop > 0 ? n.finger : n.finger === 0))).toBeTruthy();
    expect(plan.duration).toBeCloseTo(planPerformance(score, { ease: 0 }).duration, 1);
  });
});

describe("its tuning", () => {
  const at = (name: string, tonic: string, mode: "major" | "minor", instrument?: "cello") => noteFrequency(parsePitch(name), "anchored-key", { tonic, mode, instrument });
  it("leaves the cello's open strings alone, C too, in every key", () => {
    for (const [tonic, mode] of [["G", "major"], ["C", "major"], ["G", "minor"], ["D", "minor"], ["D", "major"]] as const) {
      ["C2", "G2", "D3", "A3"].forEach((n, i) => expect(cents(at(n, tonic, mode, "cello"), STRUNG.cello.freq[i])).toBeCloseTo(0, 9));
    }
  });

  it("puts E a pure sixth above G, where a violin has its open string", () => {
    expect(cents(at("E3", "G", "major", "cello"), at("G2", "G", "major", "cello"))).toBeCloseTo(1200 * Math.log2(5 / 3), 9);
    expect(cents(at("E5", "G", "major"), OPEN_FREQ[3])).toBeCloseTo(0, 9);
    expect(cents(at("E5", "G", "major", "cello"), OPEN_FREQ[3])).toBeCloseTo(-COMMA_CENTS, 9);
  });
});

it("a section can have a key of its own", () => {
  const plan = (key: string) => planPerformance(parseScore(`instrument: cello\nkey: G major\ntime: 4/4\nsection A\n1 | A3/1tr\nsection B\n${key}2 | A3/1tr`));
  expect(plan("").notes.map((n) => n.name)).not.toContain("Bb3");
  const { notes } = plan("key: G minor\n");
  expect(notes.filter((n) => n.bar === 1).map((n) => n.name)).toContain("B3");
  expect(notes.filter((n) => n.bar === 2).map((n) => n.name)).toContain("Bb3");
});

describe("a mordent", () => {
  it("belongs to the top note of a chord", () => {
    const note = (step: string, mordent: boolean, more = ""): string =>
      `<note>${more}<pitch><step>${step}</step><octave>3</octave></pitch><duration>4</duration>${mordent ? "<notations><ornaments><mordent/></ornaments></notations>" : ""}</note>`;
    const chord = (low: boolean, high: boolean, options = {}) =>
      convertMusicXml(`<score><measure number="1"><attributes><divisions>1</divisions></attributes>${note("D", low)}${note("A", high, "<chord/>")}</measure></score>`, 0, 1, options)[0].bars[0].items;
    expect(chord(false, true)).toMatchObject([{ mordent: true }]);
    expect(() => chord(true, false)).toThrow(/below the top note/);
    expect(chord(true, false, { topOrnaments: true })).toMatchObject([{ mordent: true }]);
  });

  it("is the note, the one below, and the note again", () => {
    const { notes, compromises } = planPerformance(tiny("1 | F#3/4mo r/2."));
    expect(notes.map((n) => [n.name, n.slurred])).toEqual([["F#3", false], ["E3", true], ["F#3", true]]);
    expect(notes[2].end).toBeCloseTo(1.03, 9); // the last bar slows a little
    expect(compromises[0]).toMatch(/^bar 1, beat 1: mordent on F#3/);
    expect(mordentNotes(0.12).map((n) => n.lasts)).toEqual([0.03, 0.03, 0.06].map((x) => expect.closeTo(x, 9)));
  });

  it("is read from MusicXML and kept in the text", () => {
    const xml = `<score><measure number="1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes><note><pitch><step>F</step><octave>3</octave></pitch><duration>4</duration><notations><ornaments><mordent/></ornaments></notations></note></measure></score>`;
    const text = formatScore({ meta: { time: "4/4" }, sections: convertMusicXml(xml, 0, 1) });
    expect(text).toContain("F3/1mo");
    expect(parseScore(text).sections[0].bars[0].items[0].mordent).toBe(true);
  });
});
