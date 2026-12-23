import { describe, expect, it } from "vitest";
import { FRAME_S, headlessInput, playAutoBow, regimeAt } from "./autoBowDriver";
import { BOW_END } from "../src/input/interactions";
import { EDGE_S } from "../src/player/strokeProfile";
import { STRINGS } from "../src/instrument";
import { state } from "../src/state";

describe("automatic détaché", () => {
  it("uses the same bow per stroke as a level stroke at the speed setting", () => {
    for (const speed of [0.1, 0.22, 0.4, 0.6]) {
      const full = 0.57 / speed;
      const { frames, strokes } = playAutoBow({ string: 2, speed, seconds: full * 3.6 }, false);
      expect(strokes.length).toBeGreaterThanOrEqual(3);
      // from mid-hair the first stroke has half the hair; later ones all of it
      for (const [i, length] of [full / 2, full, full].entries()) {
        const stroke = frames.slice(strokes[i], strokes[i + 1]);
        const distance = stroke.reduce((a, f) => a + Math.abs(f.vel) * FRAME_S, 0);
        const level = speed * (length - EDGE_S);
        expect(distance / level, `speed ${speed}, stroke ${i}`).toBeGreaterThan(0.95);
        expect(distance / level, `speed ${speed}, stroke ${i}`).toBeLessThan(1.05);
      }
    }
  });

  it("sweeps the whole hair without jumping, in step with the sounding speed", () => {
    for (const bowX of [0, 0.7, -BOW_END, BOW_END]) {
      const { frames } = playAutoBow({ string: 2, speed: 0.22, seconds: 9, bowX }, false);
      let prev = bowX;
      for (const f of frames) {
        const step = f.bowX - prev;
        expect(Math.abs(step)).toBeLessThan(0.07); // peak speed x one frame
        if (Math.abs(step) > 1e-6) expect(Math.sign(step)).toBe(Math.sign(f.vel));
        prev = f.bowX;
      }
      expect(Math.max(...frames.map((f) => f.bowX))).toBeGreaterThan(0.97 * BOW_END);
      expect(Math.min(...frames.map((f) => f.bowX))).toBeLessThan(-0.97 * BOW_END);
    }
  });

  it("starts from rest even mid-hair, with the bite on from the first frame", () => {
    const { frames } = playAutoBow({ string: 2, speed: 0.22, seconds: 0.5 }, false);
    expect(frames[0].vel).toBeLessThan(0.22 * 0.5);
    expect(frames[0].force).toBeCloseTo(0.45 * 1.8, 5);
  });

  it("leans in with the surge and never eases off below the pressure setting", () => {
    const { frames, strokes } = playAutoBow({ string: 2, speed: 0.22, seconds: 6 }, false);
    const stroke = frames.slice(strokes[1], strokes[2]);
    const fastest = stroke.reduce((a, b) => (Math.abs(b.vel) > Math.abs(a.vel) ? b : a));
    // well after the bite has worn off, so this is all lean
    expect(fastest.force / 0.45).toBeCloseTo(Math.abs(fastest.vel) / (0.22 * (1 - EDGE_S / (0.57 / 0.22))), 2);
    expect(fastest.force).toBeGreaterThan(0.45 * 1.4);
    expect(Math.min(...frames.map((f) => f.force))).toBeGreaterThanOrEqual(0.45 - 1e-9);
  });

  it("a speed change mid-stroke doesn't throw the bow along its hair", () => {
    state.tool = "bow";
    state.autoBowSpeed = 0.1;
    const input = headlessInput(() => {});
    state.autoBow = true;
    let prev = input.bowX;
    for (let i = 0; i < 240; i++) {
      if (i === 40) state.autoBowSpeed = 0.6;
      if (i === 100) state.autoBowSpeed = 0.1;
      input.update(FRAME_S);
      expect(Math.abs(input.bowX - prev)).toBeLessThan(0.2);
      prev = input.bowX;
    }
    state.autoBow = false;
    state.autoBowSpeed = 0.22;
  });

  it("locks every stroke onto the note, on all four strings, through the surge", () => {
    for (let string = 0; string < STRINGS.length; string++) {
      for (const stop of [0, 0.3326]) {
        const take = playAutoBow({ string, stop, speed: 0.22, seconds: 6.6 });
        expect(take.strokes.length).toBeGreaterThanOrEqual(3);
        for (let i = 0; i < 2; i++) {
          const t0 = take.frames[take.strokes[i]].t;
          const t1 = take.frames[take.strokes[i + 1]].t;
          for (const u of [0.25, 0.5, 0.75, 0.9]) {
            const heard = regimeAt(take.audio, t0 + u * (t1 - t0), take.f0);
            const where = `${STRINGS[string].name} stop ${stop} stroke ${i} at ${u}`;
            expect(heard.regime, where).toBe("ok");
            expect(Math.abs(heard.cents), where).toBeLessThan(20);
          }
        }
      }
    }
  });
});

describe("pointer bowing", () => {
  it("stays gestural: a steady drag gives a steady speed and pressure, no profile", () => {
    const sent: { vel: number; force: number }[] = [];
    const input = headlessInput((vel, force) => sent.push({ vel, force }));
    (input as unknown as { view: object }).view = { bowMeshScale: 1, visibleWidth: 4 };
    state.autoBow = false;
    state.bowForce = 0.45;
    input.bowEngaged = true;
    const drag = input as unknown as { gestureDx: number };
    for (let i = 0; i < 60; i++) {
      drag.gestureDx = 0.02;
      input.update(FRAME_S);
    }
    const settled = sent.slice(30);
    for (const f of settled) {
      expect(f.vel).toBeCloseTo(settled[0].vel, 3);
      expect(f.force).toBeCloseTo(0.45, 5);
    }
    // and stopping the hand stops the bow
    for (let i = 0; i < 30; i++) input.update(FRAME_S);
    expect(sent[sent.length - 1].vel).toBeLessThan(0.001);
  });
});
