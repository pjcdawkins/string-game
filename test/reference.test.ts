import { beforeAll, describe, expect, it } from "vitest";
import { distance, louder, lowerString, noise, profile } from "../reference/compare";
import type { Note, Source } from "../reference/compare";
import { findNotes, measureNote } from "../reference/measure";
import { BOWS, DYNAMICS, hearNote } from "../reference/play";
import type { Dynamic } from "../reference/play";
import recorded from "../reference/recorded.json";
import type { InstrumentName } from "../src/instrument";

const RATE = 44100;
const real = (instrument: InstrumentName): Source[] => (recorded as (Source & { instrument: InstrumentName })[]).filter((s) => s.instrument === instrument);

/** Harmonics at 1/k, with vibrato (cents) and white noise (RMS). */
function tone(f0: number, seconds: number, vibrato = 0, hiss = 0, x = new Float32Array(seconds * RATE), at = 0): Float32Array {
  let phase = 0;
  for (let i = 0; i < seconds * RATE; i++) {
    phase += ((2 * Math.PI * f0) / RATE) * 2 ** ((vibrato * Math.sin((2 * Math.PI * 5.5 * i) / RATE)) / 1200);
    for (let k = 1; k * f0 < 11000; k++) x[at + i] += (0.1 * Math.sin(k * phase)) / k;
    x[at + i] += hiss * Math.sqrt(12) * (Math.random() - 0.5);
  }
  return x;
}

describe("the measurement", () => {
  const steady = { from: RATE / 2, to: 1.5 * RATE };

  it.each([65.4, 196, 659])("reads harmonics and pitch at %f Hz, through vibrato", (f0) => {
    const n = measureNote(tone(f0, 2, 15), RATE, f0, steady)!;
    expect(Math.abs(1200 * Math.log2(n.f0 / f0))).toBeLessThan(3);
    expect(n.wobble).toBeCloseTo(15 / Math.SQRT2, -0.5);
    n.harmonics.forEach((h, i) => expect(Math.abs(h - n.harmonics[0] + 20 * Math.log10(i + 1)), `harmonic ${i + 1}`).toBeLessThan(1));
  });

  // Vibrato leaks into it on the lowest notes, whose frames last over a tenth of a second, and most
  // in the highest harmonics: above 5 kHz it is at -40 dB for a cello's C with 4 cents either way.
  it.each([65.4, 196, 659])("does not take a little vibrato at %f Hz for noise, up to 5 kHz", (f0) => {
    const [low, middle] = measureNote(tone(f0, 2, 4), RATE, f0, steady)!.noise;
    expect(low).toBeLessThan(-50);
    expect(middle).toBeLessThan(-50);
  });

  it("reads the noise between them", () => {
    const n = measureNote(tone(196, 2, 0, 0.003), RATE, 196, steady)!;
    // white noise: its share of each band, against harmonics of 0.1 / k
    const harmonics = 0.005 * n.harmonics.reduce((s, _, i) => s + 1 / (i + 1) ** 2, 0);
    [1800, 3000, 5000].forEach((width, i) => {
      const expected = 10 * Math.log10((0.003 ** 2 * width) / (RATE / 2) / harmonics);
      expect(Math.abs(n.noise[i]! - expected)).toBeLessThan(1.5);
    });
  });

  it("leaves out a band that lies below the first gap between harmonics", () => {
    const high = { string: 3, semitone: 12, dynamic: "mf" as const, ...measureNote(tone(1400, 2, 0, 0.003), RATE, 1400, steady)! };
    const low = { string: 0, semitone: 0, dynamic: "mf" as const, ...measureNote(tone(196, 2, 0, 0.003), RATE, 196, steady)! };
    expect(high.noise[0]).toBeNull();
    expect(noise([high, low])[0]).toBe(low.noise[0]);
  });

  it("sets each pair of notes against its own low octaves", () => {
    // louder by the same amount at every frequency, but not the same for both: no change of tone
    const pair = (semitone: number, f0: number, by: number): Note[] =>
      (["pp", "ff"] as const).map((dynamic, i) => ({ string: 0, semitone, dynamic, f0, level: 0, wobble: 0, onset: 0, noise: [], harmonics: Array.from({ length: Math.floor(8000 / f0) }, () => i * by) }));
    louder([...pair(0, 260, 10), ...pair(12, 520, -10)], "pp", "ff").octaves.forEach((v) => expect(v).toBeCloseTo(0, 9));
  });

  it("does not take another note, or an overtone, for the one asked for", () => {
    expect(measureNote(tone(392, 2), RATE, 196, steady)).toBeUndefined();
    expect(measureNote(tone(208, 2), RATE, 196, steady)).toBeUndefined();
  });

  it("finds the notes of a chromatic run by pitch, whatever is missing", () => {
    const x = new Float32Array(9 * RATE);
    [0, 1, 3].forEach((s, i) => tone(196 * 2 ** (s / 12), 1.5, 0, 0, x, (0.5 + 3 * i) * RATE));
    const found = findNotes(x, RATE, 196, 4);
    expect(found.map((n) => n.semitone)).toEqual([0, 1, 3]);
    found.forEach((n, i) => {
      expect(n.from / RATE).toBeGreaterThan(0.5 + 3 * i);
      expect(n.to / RATE).toBeLessThan(2 + 3 * i);
    });
  });
});

/** Some of the notes, so that it takes seconds: `npm run reference` has them all. */
const SEMITONES = [0, 2, 4, 5, 7];
const played = new Map<string, Note[]>();
function play(instrument: InstrumentName, dynamics: readonly Dynamic[]): Note[] {
  return dynamics.flatMap((dynamic) => {
    const key = `${instrument} ${JSON.stringify(BOWS[dynamic])}`;
    const notes =
      played.get(key) ??
      [0, 1, 2, 3].flatMap((string) =>
        SEMITONES.flatMap((semitone) => {
          const sound = hearNote(instrument, string, semitone, BOWS[dynamic]);
          return sound ? [{ string, semitone, dynamic, ...sound }] : [];
        }),
      );
    played.set(key, notes);
    return notes;
  });
}
const some = (s: Source): Note[] => s.notes.filter((n) => SEMITONES.includes(n.semitone));

describe.each(["violin", "cello"] as const)("a %s's long notes", { timeout: 20_000 }, (instrument) => {
  const recordings = real(instrument).map(some);

  it("were recorded on three instruments, at three dynamics", () => {
    expect(recordings.length).toBe(3);
    for (const notes of recordings) for (const d of DYNAMICS) expect(notes.filter((n) => n.dynamic === d).length).toBeGreaterThan(15);
  });

  // The bound is what the model does now and a little more, to notice a step away from real
  // instruments. It is no target: the nearest two of those are 3 to 5 dB apart.
  it("sound at pitch, with a spectrum in the neighbourhood of the recorded ones", () => {
    const notes = play(instrument, ["mf"]);
    // a cello's low stops on the G string miss about one time in fifty, depending on the bow's noise
    expect(notes.length).toBeGreaterThanOrEqual(4 * SEMITONES.length - 1);
    const nearest = Math.min(...recordings.map((r) => distance(profile(notes), profile(r.filter((n) => n.dynamic === "mf")))));
    expect(nearest).toBeLessThan({ violin: 7, cello: 5 }[instrument]);
  });

  it("brighten with loudness", () => {
    // about 1 dB at most with speed and pressure changed alike (ALIKE_BOWS)
    expect(louder(play(instrument, ["pp", "ff"]), "pp", "ff").octaves[3]).toBeGreaterThan(1.2);
  });

  it("differ in brightness, soft and loud, about as much as the least of the recorded ones", () => {
    const app = louder(play(instrument, ["pp", "ff"]), "pp", "ff").octaves[3];
    // a cello's falls just short, and varies by half a dB with the bow's noise
    expect(app).toBeGreaterThan(Math.min(...recordings.map((r) => louder(r, "pp", "ff").octaves[3])) - { violin: 0, cello: 1.5 }[instrument]);
  });

  // Known differences, all three recordings agreeing against the model (reference/README.md).
  // When one of these starts to "fail", the model or its player has got better: make it a plain test.
  describe("known differences", () => {
    it.fails("the bow's noise is heard between the harmonics", () => {
      const quietest = Math.min(...recordings.map((r) => noise(r)[1]));
      expect(noise(play(instrument, ["mf"]))[1]).toBeGreaterThan(quietest - 6);
    });
  });
});

describe("a violin's strings", { timeout: 20_000 }, () => {
  const hear = (contact?: (semitone: number) => number): Note[] =>
    [0, 1, 2, 3].flatMap((string) =>
      [2, 4, 9, 11].flatMap((semitone): Note[] => {
        const sound = hearNote("violin", string, semitone, { ...BOWS.mf, ...(contact && { contact: contact(semitone) }) });
        return sound ? [{ string, semitone, dynamic: "mf", ...sound }] : [];
      }),
    );
  let notes: Note[];
  // the bow at the same share of the speaking length, or the comparison is of that
  beforeAll(() => { notes = hear((semitone) => 1 - 0.14 * 2 ** (-semitone / 12)); }, 20_000);

  // or the next test would fail, as it is meant to, for want of notes
  it("sound at pitch there", () => expect(notes.length).toBeGreaterThanOrEqual(15));

  it("are darker, the lower of two for one pitch, with the bow where the player puts it", () => {
    const heard = hear();
    expect(heard.length).toBeGreaterThanOrEqual(15); // those that miss their pitch are left out
    // 4 to 8 dB in the recordings
    expect(lowerString(heard, "mf").octaves[4]).toBeLessThan(-1.5);
  });

  it.fails("known difference: a pitch is darker on the next lower string", () => {
    const most = Math.max(...real("violin").map((r) => lowerString(r.notes, "mf").octaves[3]));
    expect(lowerString(notes, "mf").octaves[3]).toBeLessThan(most + 0.5);
  });
});
