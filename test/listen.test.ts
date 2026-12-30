import { describe, expect, it } from "vitest";
import type { PlannedNote } from "../recording/plan";
import { blemishesOf, crackle, flawsOf, gathers, harshness, hiss, listen, placesOf, upper } from "../recording/listen";

const RATE = 48000;
const note = (start: number, end: number, freq: number, more: Partial<PlannedNote> = {}): PlannedNote => ({ bar: 1, beat: 1, name: "A4", freq, string: 0, stop: 0, start, end, slurred: false, rolled: false, ...more });
/** Pseudorandom, from -1 to 1. */
const random = (seed: number) => (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;

/** A sawtooth with harmonics up to 14 kHz, each as strong as `share` has it. */
const saw = (seconds: number, freq: number, share: (h: number) => number = () => 1): Float32Array => {
  const out = new Float32Array(Math.round(seconds * RATE));
  for (let h = 1; h * freq < 14000; h++) for (let i = 0; i < out.length; i++) out[i] += ((0.2 * share(h)) / h) * Math.sin((2 * Math.PI * h * freq * i) / RATE);
  return out;
};

describe("Listening to how a note sounds", () => {
  it("hears nothing wrong with a steady tone, wherever its pitch lies between samples", () => {
    for (const freq of [196, 440, 987.7, 1567.9]) {
      const x = saw(0.6, freq);
      const n = note(0.05, 0.5, freq * 1.002); // a little out of tune
      expect(crackle(x, RATE, n)).toBeLessThan(3); // of 5 for a flaw
      expect(hiss(x, upper(x, RATE), RATE, n)).toBeLessThan(-40);
      expect(Math.abs(harshness(x, RATE, n))).toBeLessThan(2);
    }
  });

  it("hears a string that slips at random for a while, and about how long", () => {
    const x = saw(0.6, 440);
    const rand = random(5);
    for (let i = Math.round(0.1 * RATE); i < 0.18 * RATE; i++) x[i] = 0.25 * rand();
    const heard = crackle(x, RATE, note(0.05, 0.5, 440));
    expect(heard).toBeGreaterThan(13); // of 35, not quite as loud as the tone
    expect(heard).toBeLessThan(35);
    // before the note it is not its own
    expect(crackle(x, RATE, note(0.25, 0.5, 440))).toBeLessThan(1);
  });

  it("does not take a soft start for a crackle", () => {
    const x = saw(0.6, 440);
    const rand = random(7);
    for (let i = 0; i < 0.1 * RATE; i++) x[i] = 0.02 * rand();
    expect(crackle(x, RATE, note(0, 0.5, 440))).toBeLessThan(2);
  });

  it("measures the noise between the harmonics", () => {
    const rand = random(3);
    const [quiet, loud] = [0.01, 0.04].map((much) => {
      const x = saw(0.6, 880).map((v) => v + much * rand());
      return hiss(x, upper(x, RATE), RATE, note(0.05, 0.5, 880));
    });
    expect(loud - quiet).toBeGreaterThan(10);
    expect(loud - quiet).toBeLessThan(14);
    expect(flawsOf({ hiss: loud })).toEqual(["hiss"]);
    expect(flawsOf({ hiss: quiet })).toEqual([]);
  });

  it("hears a start with too much of the upper harmonics", () => {
    const x = saw(0.4, 440, (h) => (h > 4 ? 3 : 1));
    expect(harshness(x, RATE, note(0.05, 0.3, 440))).toBeCloseTo(20 * Math.log10(3), 0);
  });

  it("hears an accent, and a slurred line that is louder than what led up to it, but not a loud note of its own or one after a rest", () => {
    const piece = (gains: [number, number, number][]): Float32Array => {
      const x = saw(6, 440);
      return x.map((v, i) => v * (gains.find(([from, to]) => i >= from * RATE && i < to * RATE)?.[2] ?? 0));
    };
    const hear = (gains: [number, number, number][], notes: PlannedNote[], strokes: number[]): ReturnType<typeof listen> => {
      const x = piece(gains);
      return listen({ dry: x, bowed: x, strings: [x] }, RATE, notes, strokes);
    };
    const before = Array.from({ length: 8 }, (_, i) => note(i * 0.25, (i + 1) * 0.25, 440));
    const line = Array.from({ length: 4 }, (_, i) => note(2 + i * 0.25, 2.25 + i * 0.25, 440, { slurred: i > 0 }));
    const bows = before.map((n) => n.start);
    const louder = hear([[0, 2, 0.4], [2, 3, 1]], [...before, ...line], [...bows, 2]);
    expect(louder[8].loud).toBeCloseTo(20 * Math.log10(2.5), 0);
    expect(flawsOf(louder[8])).toContain("loud");
    expect(louder.filter((h) => h.loud !== undefined)).toHaveLength(1);
    // it is over when the next bow starts, though its last note is held on under a loud one
    const held = [...line.slice(0, 3), note(2.75, 4, 440, { slurred: true })];
    const next = hear([[0, 2, 0.4], [2, 3, 1], [3, 4, 4]], [...before, ...held, note(3, 4, 660)], [...bows, 2, 3]);
    expect(next[8].loud).toBeCloseTo(louder[8].loud!, 1);
    const single = note(2, 3, 440);
    const alone = hear([[0, 2, 0.4], [2, 2.1, 2], [2.1, 3, 1]], [...before, single], [...bows, 2]);
    expect(alone[8].loud).toBeUndefined();
    expect(alone[8].accent).toBeGreaterThan(5);
    const shifted = line.map((n) => ({ ...n, start: n.start + 2, end: n.end + 2 }));
    expect(hear([[0, 2, 0.4], [4, 5, 1]], [...before, ...shifted], [...bows, 4])[8].loud).toBeUndefined();
    // nor after a double stop and a rest, though its two notes last as long together as what leads up to a line
    const pair = [note(2.5, 3.25, 440), note(2.5, 3.25, 660)];
    expect(hear([[2.5, 3.25, 0.4], [4, 5, 1]], [...before, ...pair, ...shifted], [...bows, 2.5, 4])[10].loud).toBeUndefined();
  });

  it("hears a note that swells late and beyond those around it, but not a stress, nor a late one no louder than the rest", () => {
    const tone = saw(3, 440);
    const notes = Array.from({ length: 8 }, (_, i) => note(i * 0.3, (i + 1) * 0.3, 440));
    const hear = (early: number, rest: number): ReturnType<typeof listen>[number] => {
      const x = tone.map((v, i) => v * (i < 1.2 * RATE || i >= 1.5 * RATE ? 0.3 : i < 1.3 * RATE ? early : rest));
      return listen({ dry: x, bowed: x, strings: [x] }, RATE, notes, notes.map((n) => n.start))[4];
    };
    expect(hear(0.3, 0.3).blurt).toBeCloseTo(0, 0);
    expect(blemishesOf(hear(0.2, 0.75))).toContain("blurt");
    expect(blemishesOf(hear(0.75, 0.6))).not.toContain("blurt");
    expect(blemishesOf(hear(0.1, 0.3))).not.toContain("blurt");
    // with too little around it there is no telling
    const x = tone.map((v) => v * 0.5);
    expect(listen({ dry: x, bowed: x, strings: [x] }, RATE, notes.slice(0, 3), [0, 0.3, 0.6])[1].blurt).toBeUndefined();
  });

  it("asks whether a note speaks at each new bow and where a slur crosses to another string, not on the same one", () => {
    const x = saw(1.5, 440, (h) => (h > 4 ? 3 : 1));
    const strings = [x, x];
    const notes = [note(0, 0.3, 440), note(0.3, 0.6, 440, { slurred: true }), note(0.6, 0.9, 440, { slurred: true, string: 1 })];
    const heard = listen({ dry: x, bowed: x, strings }, RATE, notes, [0]);
    expect(heard.map((h) => h.misspeak !== undefined)).toEqual([true, false, true]);
    expect(blemishesOf(heard[2])).toContain("misspeak");
  });

  it("leaves out what is only touched in passing, and what is too short to judge", () => {
    const x = saw(1, 440);
    const [rolled, short] = listen({ dry: x, bowed: x, strings: [x] }, RATE, [note(0, 0.2, 440, { rolled: true }), note(0.3, 0.38, 440)], [0, 0.3]);
    expect(rolled).toEqual({});
    expect(short).toEqual({});
  });

  it("tells where each note stands, and where a fault gathers", () => {
    // three to a bow and one to the next, sixteen beats
    const notes = Array.from({ length: 64 }, (_, i) => note(i * 0.25, (i + 1) * 0.25, 440, { beat: 1 + i / 4, slurred: i % 4 === 1 || i % 4 === 2, string: i % 4 === 2 ? 2 : 1 }));
    const places = placesOf(notes, notes.filter((n) => !n.slurred).map((n) => n.start));
    expect(places.slice(0, 4)).toEqual([["beat"], [], ["crossing"], ["back", "light"]]);
    const share = notes.map((n, i) => (n.slurred ? undefined : i % 8 === 3 ? 1 : 0));
    const found = gathers(places, share);
    // no beat follows the last note, so it is not a light one
    expect(found).toMatchObject([{ place: "light", of: 15 }, { place: "back", of: 16, faults: 8, elsewhere: 0 }]);
    // as often everywhere is no pattern, nor is a single note
    expect(gathers(places, notes.map(() => 0.5))).toEqual([]);
    expect(gathers(places, notes.map((_, i) => (i === 3 ? 1 : 0)))).toEqual([]);
  });
});
