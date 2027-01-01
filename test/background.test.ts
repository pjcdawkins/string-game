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
});
