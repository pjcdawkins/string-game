import { describe, expect, it } from "vitest";
import { bringOut } from "../recording/background";
import { midi, parsePitch } from "../recording/score";

/** L for line, b for background, and . for neither, for notes of a fifth of a second. */
const roles = (notes: string, every = 0.2): string => bringOut(notes.split(" ").map((n, i) => ({ time: i * every, pitch: midi(parsePitch(n)) }))).map((db) => (db > 0 ? "L" : db < 0 ? "b" : ".")).join("");

describe("line and background", () => {
  it("brings out what moves against a pedal, as at the end of the cello's Prelude", () => {
    expect(roles("F#3 D3 G3 D3 G#3 D3 A3 D3 Bb3 D3")).toBe("LbLbLbLbLb");
  });

  it("also where the line goes through the pedal's own note", () => {
    expect(roles("G3 A3 A3 A3 B3 A3 D3 A3 C4 A3")).toBe("LbLbLbLbLb");
  });

  it("takes the turn round a pedal for background, as in the Allegro assai", () => {
    expect(roles("G3 F4 E4 F4 B4 F4 E4 F4 D5 F4 E4 F4")).toBe("LbbbLbbbLbbb");
  });

  it("leaves alone notes that only rock to and fro, that come back in passing, or too slowly", () => {
    expect(roles("B3 D3 B3 D3 B3 D3 B3 D3 B3 D3")).toBe("..........");
    expect(roles("F4 G4 F4 E4 F4 D4 F4 A4 Bb4")).toBe("........."); // four times: a run
    expect(roles("F#3 D3 G3 D3 G#3 D3 A3 D3 Bb3 D3", 0.7)).toBe("..........");
  });

  it("does not take what trembles under a held note for the line, as in La Folia's slow variation", () => {
    const under = ["D4", "A3", "E4", "A3", "F4", "A3", "D4", "A3", "C#4", "A3"].map((n, i) => ({ time: i * 0.1, until: (i + 1) * 0.1, pitch: midi(parsePitch(n)) }));
    expect(bringOut(under).filter(Boolean)).toHaveLength(10);
    expect(bringOut([{ time: 0, until: 1, pitch: midi(parsePitch("A4")) }, ...under]).filter(Boolean)).toHaveLength(0);
    // however many notes there are under it
    const long = Array.from({ length: 10 }, (_, i) => under.map((n) => ({ ...n, time: n.time + i, until: n.until + i }))).flat();
    expect(bringOut([{ time: 0, until: 10, pitch: midi(parsePitch("A4")) }, ...long]).filter(Boolean)).toHaveLength(0);
  });

  it("is not led on over rests", () => {
    const notes = (sounds: number): number[] => bringOut("F#3 D3 G3 D3 G#3 D3 A3 D3 Bb3 D3".split(" ").map((n, i) => ({ time: i * 0.2, until: i * 0.2 + sounds, pitch: midi(parsePitch(n)) })));
    expect(notes(0.2).filter(Boolean)).toHaveLength(10);
    expect(notes(0.1).filter(Boolean)).toHaveLength(0);
  });
});
