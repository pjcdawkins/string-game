import { describe, expect, it } from "vitest";
import { scaleCents } from "../src/guides";
import { COMMA_CENTS, candidates, MEANTONE_FIFTH_CENTS, OPEN_FREQ, TUNINGS, midi, noteFrequency } from "../src/intonation";
import type { NoteContext, Pitch, Tuning } from "../src/intonation";

const pitch = (s: string): Pitch => ({
  letter: s[0],
  alter: s.includes("#") ? 1 : s.includes("b") ? -1 : 0,
  octave: Number(s[s.length - 1]),
});
const freq = (s: string, tuning: Tuning, ctx: NoteContext = { string: 0, tonic: "D", mode: "minor" }): number =>
  noteFrequency(pitch(s), tuning, ctx);
const cents = (a: number, b: number): number => 1200 * Math.log2(b / a);
const all = Object.keys(TUNINGS) as Tuning[];
const OPEN = ["G3", "D4", "A4", "E5"];

describe("intonation", () => {
  it("has the sizes it says", () => {
    expect(MEANTONE_FIFTH_CENTS).toBeCloseTo(696.578, 3);
    expect(COMMA_CENTS).toBeCloseTo(cents(80, 81), 9);
  });

  it("puts every spelled note on the right key of the piano, whatever the tuning", () => {
    for (const tuning of all) {
      for (const letter of "ABCDEFG") {
        for (const alter of [-1, 0, 1]) {
          const p = { letter, alter, octave: 5 };
          for (let string = 0; string < 4; string++) {
            const f = noteFrequency(p, tuning, { string, tonic: "D", mode: "minor" });
            const off = cents(440 * 2 ** ((midi(p) - 69) / 12), f);
            expect(Math.abs(off)).toBeLessThan(50);
          }
        }
      }
    }
    expect(freq("Cb5", "pythagorean")).toBeLessThan(freq("C5", "pythagorean")); // the octave of the letter
  });

  it("keeps equal and Pythagorean as they were", () => {
    expect(freq("A5", "equal")).toBeCloseTo(880, 9);
    expect(freq("C#5", "pythagorean")).toBeCloseTo((440 * 81) / 64, 9);
    expect(freq("Bb3", "pythagorean")).toBeCloseTo((440 * 256) / 243 / 2, 9);
    OPEN.forEach((n, i) => expect(freq(n, "pythagorean")).toBeCloseTo(OPEN_FREQ[i], 9));
  });

  it("takes string-meantone from the app's guides, on every string", () => {
    const degrees = {
      major: ["G4", "A4", "B4", "C5", "D5", "E5", "F#5"],
      minor: ["G4", "A4", "Bb4", "C5", "D5", "Eb5", "F5"],
    };
    for (const mode of ["major", "minor"] as const) {
      const got = degrees[mode].map((n) => cents(2 * OPEN_FREQ[0], freq(n, "string-meantone", { string: 0 })));
      got.forEach((c, i) => expect(c).toBeCloseTo(scaleCents(mode)[i], 9));
    }
    // the same on the others: a major third above each open string
    ["B3", "F#4", "C#5", "G#5"].forEach((n, string) => {
      expect(cents(OPEN_FREQ[string], freq(n, "string-meantone", { string }))).toBeCloseTo(scaleCents("major")[2], 9);
    });
  });

  it("shows how the per-string scales disagree with the open strings and each other", () => {
    expect(cents(OPEN_FREQ[2], freq("A4", "string-meantone", { string: 1 }))).toBeCloseTo(-5.38, 2);
    expect(cents(2 * OPEN_FREQ[0], freq("G4", "string-meantone", { string: 1 }))).toBeCloseTo(5.38, 2);
    expect(cents(freq("B4", "string-meantone", { string: 0 }), freq("B4", "string-meantone", { string: 2 }))).toBeCloseTo(10.75, 2);
    // no B suits both neighbours: a sixth above D and a fourth below E are a comma apart
    expect(cents((OPEN_FREQ[1] * 5) / 3, (OPEN_FREQ[3] * 3) / 4)).toBeCloseTo(COMMA_CENTS, 9);
  });

  it("anchors G, D, A and E to the open strings in every octave", () => {
    for (const tuning of ["anchored-meantone", "anchored-pure"] as const) {
      OPEN.forEach((n, i) => {
        for (const up of [0, 1, 2]) {
          expect(freq(n[0] + (Number(n[1]) + up), tuning)).toBeCloseTo(OPEN_FREQ[i] * 2 ** up, 9);
        }
      });
    }
  });

  it("places the other notes a pure third from one string, or part of the way there", () => {
    const [G, D, A, E] = OPEN_FREQ;
    const pure: [string, number][] = [
      ["B3", (G * 5) / 4], ["F#4", (D * 5) / 4], ["C#5", (A * 5) / 4], ["G#5", (E * 5) / 4],
      ["Eb4", (2 * G * 4) / 5], ["Bb4", (2 * D * 4) / 5], ["F5", (2 * A * 4) / 5], ["C5", (E * 4) / 5],
      ["D#5", (E * 15) / 16], // capped at one comma
    ];
    for (const [n, f] of pure) expect(freq(n, "anchored-pure")).toBeCloseTo(f, 9);
    // meantone fifths beyond the strings: a quarter comma more for each
    ["B4", "F#4", "C#5", "G#5"].forEach((n, i) => {
      expect(cents(freq(n, "pythagorean"), freq(n, "anchored-meantone"))).toBeCloseTo((-(i + 1) * COMMA_CENTS) / 4, 9);
    });
    ["C5", "F5", "Bb4", "Eb5"].forEach((n, i) => {
      expect(cents(freq(n, "pythagorean"), freq(n, "anchored-meantone"))).toBeCloseTo(((i + 1) * COMMA_CENTS) / 4, 9);
    });
    expect(cents(freq("C#5", "anchored-meantone"), freq("D5", "anchored-meantone"))).toBeCloseTo(106.35, 1);
  });

  it("leans by key in anchored-key: pure major thirds, 305-cent minor ones", () => {
    const third = (low: string, high: string, tonic: string, mode: "major" | "minor"): number =>
      cents(freq(low, "anchored-key", { tonic, mode }), freq(high, "anchored-key", { tonic, mode }));
    const PURE_MAJOR = cents(4, 5);
    const TIGHT = (cents(5, 6) + cents(27, 32)) / 2;
    expect(TIGHT).toBeCloseTo(304.9, 1);
    const minor = [["D", "D4", "F4"], ["D", "A4", "C5"], ["D", "G4", "Bb4"], ["G", "D4", "F4"], ["A", "A4", "C5"], ["B", "B3", "D4"]];
    for (const [tonic, a, b] of minor) expect(third(a, b, tonic, "minor")).toBeCloseTo(TIGHT, 9);
    expect(third("E4", "G4", "E", "minor")).toBeCloseTo(cents(27, 32), 9); // two open strings: nothing to move
    // leading notes are low, a pure third above the dominant
    for (const [tonic, a, b] of [["D", "A4", "C#5"], ["G", "D4", "F#4"], ["A", "E4", "G#4"], ["E", "B4", "D#5"], ["B", "F#4", "A#4"]]) {
      expect(third(a, b, tonic, "minor")).toBeCloseTo(PURE_MAJOR, 9);
    }
    for (const [tonic, a, b] of [["D", "D4", "F#4"], ["D", "A4", "C#5"], ["G", "G4", "B4"], ["F", "F4", "A4"], ["C", "C4", "E4"], ["C", "F4", "A4"], ["C", "G4", "B4"]]) {
      expect(third(a, b, tonic, "major")).toBeCloseTo(PURE_MAJOR, 9);
    }
    // every F and C agree, whatever the key, and the strings never move
    for (const mode of ["major", "minor"] as const) {
      for (const tonic of ["G", "D", "A", "E", "C", "F", "Bb", "B"]) {
        const at = (n: string): number => freq(n, "anchored-key", { tonic, mode });
        expect(at("C5") / at("F4")).toBeCloseTo(3 / 2, 9);
        OPEN.forEach((n, i) => {
          const lowered = mode === "major" && tonic === "C" && i >= 2; // stopped A and E
          expect(cents(OPEN_FREQ[i], at(n))).toBeCloseTo(lowered ? -COMMA_CENTS : 0, 9);
        });
      }
    }
    // C major: C is a pure fourth above G, not a third below E, and so in G major
    for (const tonic of ["C", "G"]) {
      expect(freq("C4", "anchored-key", { tonic, mode: "major" })).toBeCloseTo((OPEN_FREQ[0] * 4) / 3, 9);
    }
    expect(() => freq("F4", "anchored-key", { tonic: "D" })).toThrow(/major or minor/);
  });

  it("offers each place that is pure with an open string, the anchored-pure one first", () => {
    const of = (n: string): [number, number[]][] =>
      candidates(pitch(n)).map((c) => [Math.round(c.cents), c.strings]);
    expect(of("B4")).toEqual([[-22, [0, 1]], [0, [3]]]);
    expect(of("C5")).toEqual([[22, [2, 3]], [0, [0]]]);
    expect(of("C#5")).toEqual([[-22, [2, 3]]]); // a low leading note, whichever string
    expect(of("F#4")).toEqual([[-22, [1, 2]]]);
    expect(of("Bb4")).toEqual([[22, [0, 1]]]);
    expect(of("E4")).toEqual([[0, [2, 3]], [-22, [0]]]);
    expect(of("D#5")).toEqual([[-22, []]]);
    // each one really is pure with each of its strings
    for (const letter of "ABCDEFG") {
      for (const alter of [-1, 0, 1]) {
        const p = { letter, alter, octave: 5 };
        for (const c of candidates(p)) {
          for (const s of c.strings) {
            const f = noteFrequency(p, "pythagorean") * 2 ** (c.cents / 1200);
            const up = ((cents(OPEN_FREQ[s], f) % 1200) + 1200) % 1200;
            const pure = [[1, 1], [2, 1], [3, 2], [4, 3], [5, 4], [8, 5], [6, 5], [5, 3]];
            expect(Math.min(...pure.map(([a, b]) => Math.abs(up - cents(b, a))))).toBeLessThan(1e-6);
          }
        }
      }
    }
  });

  it("splits on leading notes: sharps above flats in pure fifths, below them in meantone", () => {
    const step = (tuning: Tuning): number => cents(freq("Db5", tuning), freq("C#5", tuning));
    expect(step("pythagorean")).toBeCloseTo(23.46, 1);
    expect(step("equal")).toBeCloseTo(0, 9);
    // Leopold Mozart's "a comma" is a 55th of an octave, 21.8 cents
    expect(step("anchored-meantone")).toBeCloseTo(-24.9, 0);
    expect(step("anchored-pure")).toBeCloseTo(-19.6, 0);
    for (const t of ["string-meantone", "key-meantone"] as const) expect(step(t)).toBeCloseTo(-41.1, 0);
  });

  it("roots key-meantone on the tonic, and says so when it has none", () => {
    expect(freq("D5", "key-meantone")).toBeCloseTo(2 * OPEN_FREQ[1], 9);
    expect(cents(freq("D5", "key-meantone"), freq("F#5", "key-meantone"))).toBeCloseTo(cents(4, 5), 9);
    expect(freq("Bb4", "key-meantone", { tonic: "Bb" })).toBeCloseTo(freq("Bb4", "pythagorean"), 9);
    expect(() => freq("D5", "key-meantone", {})).toThrow(/tonic/);
    expect(() => freq("D5", "string-meantone", {})).toThrow(/string/);
  });
});
