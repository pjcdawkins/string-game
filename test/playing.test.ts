import { describe, expect, it, vi } from "vitest";
import { laneX } from "../src/scene/lanes";
import { state } from "../src/state";
import { briefLog, fullLog, Rig } from "./playing";

/**
 * Pins down what the hands do: scripted gestures and keys, against a log of
 * every call that reached the audio engine. A change to the playing shows up as
 * a diff in test/playing/; if it is meant, accept it with
 * `npx vitest run test/playing.test.ts -u`.
 *
 * To compare two versions exactly, set PLAYING_LOG to a full path to a new
 * directory. The first run writes full-precision logs there, of these scripts
 * and of long random sessions with both hands; later runs must match them.
 */
vi.mock("../src/audio/engine", () => ({ engine: {} }));

const dir = import.meta.env.PLAYING_LOG as string | undefined;

const scenarios: Record<string, (r: Rig) => Promise<void>> = {
  "pointer strokes": async (r) => {
    await r.move(1, 0.9, 0.2); // hovering
    await r.frame();
    await r.down(1, 0.9, 0.2);
    await r.frame();
    await r.drag(1, [0.9, 0.2], [0.88, 1], 0.4); // unhurried
    await r.drag(1, [0.88, 1], [0.95, -0.8], 0.4); // bow change, drifting to the bridge
    await r.drag(1, [0.95, -0.8], [1.2, 1.5], 0.2); // fast, past every limit
    await r.wait(0.2); // held still
    await r.up(1);
    await r.wait(0.1);
    await r.down(2, 0.3, 0.7, { type: "pen", pressure: 0.2 }); // in from the flank
    await r.drag(2, [0.3, 0.7], [0.6, -0.7], 0.3, { type: "pen", pressure: 0.8 });
    await r.drag(2, [0.6, -0.7], [0.6, 0], 0.2, { type: "touch", pressure: 0 });
    await r.up(2);
    await r.wait(0.1);
    r.width = 2; // a phone: the same swipe covers more bow
    await r.down(1, 0.92, -0.5, { type: "touch", pressure: 0.4 });
    await r.drag(1, [0.92, -0.5], [0.92, 0.5], 0.3, { type: "touch", pressure: 0.4 });
    await r.up(1);
    await r.wait(0.1);
  },

  "arrow strokes": async (r) => {
    await r.press("ArrowRight");
    await r.wait(0.4);
    await r.press("ArrowLeft"); // both: the bow stops
    await r.wait(0.1);
    await r.release("ArrowRight");
    await r.wait(0.4);
    await r.release("ArrowLeft");
    await r.wait(0.1);
    await r.press("ArrowUp"); // contact point: with the bow at rest, and in a stroke
    await r.wait(0.3);
    await r.press("ArrowRight");
    await r.wait(0.3);
    await r.release("ArrowUp");
    await r.press("ArrowDown", "Period", "Period", "Period", "Period");
    await r.wait(2.2); // to the bridge, and out of hair
    await r.release("ArrowRight", "ArrowDown");
    await r.press("ArrowRight"); // the same way again stays put
    await r.wait(0.2);
    await r.release("ArrowRight");
    await r.wait(0.1);
  },

  "auto-bow speeds": async (r) => {
    for (const speed of [0.6, 0.4, 0.22, 0.05]) {
      state.autoBowSpeed = speed;
      await r.press("Space");
      await r.wait(speed === 0.05 ? 1 : 0.57 / speed + 0.3);
      await r.release("Space");
      await r.wait(0.1);
    }
    await r.press("Space");
    for (let i = 0; i < 10; i++) {
      await r.type("Period"); // faster in mid-stroke
      await r.wait(0.1);
    }
    await r.release("Space");
    await r.wait(0.1);
  },

  "auto-bow overridden": async (r) => {
    await r.press("Space");
    await r.wait(0.5);
    await r.press("ArrowLeft");
    await r.wait(0.3);
    await r.release("ArrowLeft");
    await r.wait(0.3);
    await r.down(1, 0.9, 0.3);
    await r.drag(1, [0.9, 0.3], [0.9, 1], 0.2);
    await r.up(1);
    await r.wait(0.3);
    await r.down(1, 0.9, 0.3);
    await r.release("Space");
    await r.drag(1, [0.9, 0.3], [0.9, -0.3], 0.2);
    await r.press("ArrowRight");
    await r.frame();
    await r.up(1); // the arrow takes over
    await r.wait(0.2);
    await r.blur();
    await r.wait(0.1);
  },

  "crossings in mid-stroke": async (r) => {
    await r.press("ArrowRight");
    await r.wait(0.4);
    await r.type("KeyD");
    await r.wait(0.3);
    await r.type("PageUp", "PageUp");
    await r.wait(0.2);
    await r.press("ArrowLeft"); // cross and change bow at once
    await r.release("ArrowRight");
    await r.type("KeyG");
    await r.wait(0.3);
    await r.release("ArrowLeft");
    await r.frame();
    state.autoBowSpeed = 0.08; // a slow, heavy bow needs less
    state.bowForce = 0.9;
    await r.press("ArrowRight");
    await r.wait(0.3);
    await r.type("KeyA");
    await r.wait(0.2);
    await r.release("ArrowRight");
    await r.type("KeyE"); // the bow at rest: no bite
    await r.wait(0.1);
    state.autoBowSpeed = 0.3;
    state.bowForce = 0.45;
    await r.press("Space");
    await r.wait(0.5);
    await r.type("KeyA");
    await r.wait(0.3);
    await r.release("Space");
    await r.down(1, 0.9, -0.5);
    await r.drag(1, [0.9, -0.5], [0.9, 0.2], 0.2);
    await r.down(2, 0.4, laneX(1, 0.4)); // the other hand stops another string
    await r.drag(1, [0.9, 0.2], [0.9, 0.9], 0.2);
    await r.up(2);
    await r.up(1);
    await r.wait(0.1);
  },

  "slurs and chords of digits": async (r) => {
    await r.press("ArrowRight", "Digit2");
    await r.wait(0.3);
    await r.press("Digit3");
    await r.wait(0.2);
    await r.release("Digit3"); // peels off after the grace period
    await r.wait(0.2);
    await r.press("Digit5");
    await r.wait(0.1);
    await r.release("Digit2", "Digit5"); // together: latches at the chord
    await r.wait(0.2);
    await r.type("Digit0");
    await r.wait(0.2);
    await r.press("Digit7");
    await r.wait(0.1);
    await r.type("KeyE");
    await r.wait(0.2);
    await r.release("Digit7", "ArrowRight");
    await r.wait(0.1);
  },

  glides: async (r) => {
    await r.press("ArrowRight", "Digit2");
    await r.wait(0.1);
    await r.press("ShiftLeft", "Digit5");
    await r.wait(0.3);
    await r.release("Digit5"); // back again
    await r.wait(0.2);
    await r.type("KeyB"); // half press in mid-glide
    await r.wait(0.2);
    await r.press("Digit9");
    await r.wait(0.1);
    await r.type("Digit0"); // lifted in mid-glide
    await r.wait(0.2);
    await r.release("Digit2", "Digit9", "ShiftLeft", "ArrowRight");
    await r.type("KeyS");
    // a glissando by hand, far enough to push the bow along
    await r.down(1, 0.35, laneX(2, 0.35));
    await r.wait(0.1);
    await r.drag(1, [0.35, 0.05], [0.95, 0.1], 0.5);
    await r.drag(1, [0.95, 0.1], [-0.1, 0.1], 0.5);
    await r.up(1);
    await r.wait(0.1);
    state.snap = false;
    await r.down(1, 0.35, laneX(2, 0.35));
    await r.drag(1, [0.35, 0.05], [0.5, 0.1], 0.2);
    await r.up(1);
    await r.wait(0.1);
  },

  "press, half and touch": async (r) => {
    await r.press("Space");
    await r.tap(1, 0.27, laneX(2, 0.27));
    await r.wait(0.1);
    for (const code of ["KeyB", "KeyS", "KeyH", "KeyB", "KeyH", "KeyS"]) {
      await r.type(code);
      await r.wait(0.25);
    }
    await r.type("KeyH");
    await r.tap(1, 0.49, laneX(2, 0.49)); // onto the halfway node
    await r.type("Digit7");
    await r.wait(0.2);
    await r.type("KeyB", "Digit4");
    await r.wait(0.2);
    state.fingerOn = false; // the HUD's Lift button
    await r.wait(0.2);
    await r.type("KeyS"); // no finger to roll
    await r.wait(0.1);
    await r.release("Space");
    await r.wait(0.1);
  },

  "plucks by pointer": async (r) => {
    for (const tool of ["finger", "pick"] as const) {
      state.tool = tool;
      const x = laneX(2, 0.88);
      await r.down(1, 0.88, x);
      await r.drag(1, [0.88, x], [0.88, 0.4], 0.1); // level, past the furthest bend
      await r.up(1);
      await r.wait(0.1);
      await r.down(1, 0.9, 0);
      await r.drag(1, [0.9, 0], [0.87, -0.02], 0.1); // small and slanting
      await r.up(1);
      await r.down(1, 0.9, x);
      await r.drag(1, [0.9, x], [0.8, x], 0.1); // straight along the string
      await r.up(1);
      await r.down(1, 0.88, x); // released where it was caught: nothing
      await r.up(1);
      await r.wait(0.1);
      await r.down(1, 0.4, 0); // a swipe over the board plucks, and leaves no stop
      await r.drag(1, [0.4, 0], [0.4, 0.25], 0.1);
      await r.up(1);
      await r.wait(0.1);
      await r.tap(1, 0.25, laneX(1, 0.25)); // a stop, on another string
      await r.down(1, 0.4, laneX(3, 0.4));
      await r.drag(1, [0.4, laneX(3, 0.4)], [0.4, -0.3], 0.1); // keeps it
      await r.up(1);
      await r.wait(0.1);
      await r.down(1, 0.25, laneX(1, 0.25)); // held, with the other hand plucking over the board
      await r.down(2, 0.5, 0, { type: "touch", pressure: 0.5 });
      await r.drag(2, [0.5, 0], [0.5, 0.1], 0.1, { type: "touch", pressure: 0.5 });
      await r.type("KeyB");
      await r.wait(0.1);
      await r.up(2);
      await r.up(1);
      await r.type("Digit0", "KeyS", "KeyA");
      await r.wait(0.1);
    }
  },

  "plucks by key": async (r) => {
    for (const tool of ["KeyP", "Backslash"]) {
      await r.type(tool, "Space");
      await r.wait(0.2);
      await r.type("Space");
      await r.wait(0.05); // the flick still showing
      await r.type("ArrowRight", "Digit5");
      await r.wait(0.1);
      await r.press("ArrowUp", "BracketRight");
      await r.wait(0.4);
      await r.release("ArrowUp", "BracketRight");
      await r.type("ArrowLeft");
      await r.wait(0.2);
      await r.type("Digit0", tool); // back to the bow
      await r.wait(0.1);
    }
  },

  "pressure and hair keys": async (r) => {
    await r.press("ArrowRight", "BracketRight", "Quote");
    await r.wait(0.5);
    await r.press("BracketLeft"); // both: holds
    await r.wait(0.1);
    await r.release("BracketRight", "Quote");
    await r.press("Semicolon");
    await r.wait(0.4);
    await r.release("ArrowRight");
    await r.wait(1.2); // down to the lightest and narrowest
    await r.release("BracketLeft", "Semicolon");
    await r.press("Quote", "BracketRight");
    await r.wait(3.2); // up to the most
    await r.type("KeyP");
    await r.release("Quote");
    await r.press("Semicolon"); // no hair to tilt in the pluck tools
    await r.wait(0.1);
    await r.release("Semicolon", "BracketRight");
    await r.wait(0.1);
  },

  "lifts and Esc": async (r) => {
    const stop = async (): Promise<void> => {
      await r.tap(1, 0.27, laneX(2, 0.27));
      await r.wait(0.1);
    };
    await r.press("Space");
    await stop();
    await r.tap(1, 0.27, laneX(2, 0.27)); // tapped again: stays
    await r.down(1, 0.27, 0.05);
    await r.drag(1, [0.27, 0.05], [0.27, 0.3], 0.1); // flicked off
    await r.up(1);
    await r.wait(0.1);
    await stop();
    await r.tap(1, 0.1, -0.8); // the corner
    await stop();
    await r.tap(1, -0.02, 0); // above the nut
    await stop();
    await r.press("Digit4");
    await r.type("Escape");
    await r.wait(0.1);
    await r.release("Digit4", "Space");
    await r.type("KeyP");
    await r.down(1, 0.3, 0); // Esc while a touch has yet to declare itself
    await r.type("Escape");
    await r.frame();
    state.tool = "pick";
    await r.drag(1, [0.3, 0], [0.3, 0.3], 0.1);
    await r.up(1);
    await r.wait(0.1);
    await r.press("Digit3");
    await r.blur();
    await r.wait(0.1);
  },

  "nudging a held finger": async (r) => {
    await r.tap(1, 0.27, laneX(2, 0.27));
    await r.down(1, 0.27, 0.05); // caught again: waits to see which way it goes
    await r.drag(1, [0.27, 0.05], [0.28, 0.06], 0.1);
    await r.drag(1, [0.28, 0.06], [0.31, 0.06], 0.2);
    await r.up(1);
    await r.wait(0.1);
  },

  "choosing strings": async (r) => {
    await r.type("PageUp", "PageUp"); // stops at the top
    await r.frame();
    await r.type("PageDown", "PageDown", "PageDown", "PageDown");
    await r.frame();
    await r.type("KeyE", "KeyE", "KeyD");
    await r.frame();
    for (const i of [0, 1, 2, 3]) await r.tap(1, 0.5, laneX(i, 0.5), 0.05);
    await r.tap(1, 0.5, (laneX(2, 0.5) + laneX(3, 0.5)) / 2, 0.05); // between two: stays
    await r.tap(1, -0.02, laneX(0, 0), 0.05); // open, by the nut
    await r.wait(0.1);
  },

  "both hands on the board": async (r) => {
    await r.down(1, 0.3, 0.05);
    await r.wait(0.1);
    await r.down(2, 0.35, 0); // too near the stop: ignored
    await r.move(2, 0.35, 0.3);
    await r.frame();
    await r.up(2);
    await r.down(2, 0.5, 0); // sul tasto
    await r.drag(2, [0.5, 0], [0.3, 0.6], 0.2); // held off the finger
    await r.drag(1, [0.3, 0.05], [0.7, 0.05], 0.2); // which pushes it along
    await r.down(3, 0.9, 0); // a third touch: ignored
    await r.wait(0.1);
    await r.up(1);
    await r.up(2);
    await r.wait(0.1);
    // a pen's pressure while plucking also weighs on a held stroke
    await r.press("ArrowRight");
    await r.wait(0.1);
    state.tool = "finger";
    await r.down(1, 0.9, 0, { type: "pen", pressure: 0.9 });
    await r.wait(0.1);
    await r.up(1);
    await r.wait(0.1);
    await r.release("ArrowRight");
    await r.wait(0.1);
  },
};

async function play(fps: number, script: (r: Rig) => Promise<void>): Promise<Rig> {
  const r = new Rig(fps);
  try {
    await script(r);
  } finally {
    r.close();
  }
  return r;
}

describe.each([30, 60])("playing at %i fps", (fps) => {
  it("sends the engine what it always has", async () => {
    let brief = "";
    let full = "";
    for (const [name, script] of Object.entries(scenarios)) {
      const { log } = await play(fps, script);
      brief += `# ${name}\n${briefLog(log)}\n`;
      full += `# ${name}\n${fullLog(log)}\n`;
    }
    if (dir) await expect(full).toMatchFileSnapshot(`${dir}/scripted-${fps}fps.log`);
    await expect(brief).toMatchFileSnapshot(`playing/${fps}fps.txt`);
  });
});

/** Both hands at random, on pointers and keys, at uneven frame times. */
async function improvise(r: Rig, steps: number): Promise<void> {
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)];
  const between = (a: number, b: number): number => a + (b - a) * Math.random();
  const codes = [
    "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Space", "BracketLeft", "BracketRight",
    "Semicolon", "Quote", "ShiftLeft", "Digit1", "Digit2", "Digit3", "Digit5", "Digit7", "Digit9",
  ];
  const taps = [
    "Digit0", "Escape", "Backslash", "PageUp", "PageDown", "KeyG", "KeyD", "KeyA", "KeyE",
    "KeyS", "KeyH", "KeyB", "KeyP", "Comma", "Period",
  ];
  const held = new Set<string>();
  const touches = new Map<number, { s: number; x: number; t: Touch }>();
  type Touch = { type: "mouse" | "touch" | "pen"; pressure: number };
  for (let i = 0; i < steps; i++) {
    const roll = Math.random();
    if (roll < 0.1) {
      const code = pick(codes);
      await (held.has(code) ? r.release(code) : r.press(code));
      if (!held.delete(code)) held.add(code);
    } else if (roll < 0.14) await r.type(pick(taps));
    else if (roll < 0.2) {
      const id = pick([1, 2, 3]);
      const at = touches.get(id);
      if (at) {
        await r.up(id, at.s, at.x);
        touches.delete(id);
      } else {
        const t: Touch = { type: pick(["mouse", "touch", "pen"]), pressure: pick([0, 0.3, 0.5, 0.9]) };
        const p = { s: between(-0.05, 1.05), x: pick([between(-0.25, 0.25), between(-1.3, 1.3)]), t };
        await r.down(id, p.s, p.x, t);
        touches.set(id, p);
      }
    } else if (roll < 0.6) {
      for (const [id, p] of touches) {
        const quick = pick([0.01, 0.05, 0.3]);
        p.x += between(-quick, quick);
        p.s += between(-quick, quick) * pick([0, 0.1, 0.5]);
        p.t.pressure = Math.max(0, Math.min(1, p.t.pressure + between(-0.05, 0.05)));
        await r.move(id, p.s, p.x, p.t);
      }
    } else if (roll < 0.603) {
      await r.blur();
      held.clear();
    } else if (roll < 0.61) {
      // the HUD's controls write straight to the shared state
      pick([
        () => (state.fingerOn = false),
        () => (state.bowForce = between(0.05, 1.2)),
        () => (state.bowHairWidth = between(0, 0.08)),
        () => (state.tool = pick(["bow", "bow", "pick", "finger"])),
        () => (state.leftMode = pick(["press", "half", "touch"])),
        () => (state.guides = pick(["off", "major", "minor", "chromatic"])),
        () => (state.snap = !state.snap),
        () => (state.snapNodes = !state.snapNodes),
        () => (state.stringIdx = pick([0, 1, 2, 3])),
      ])();
    } else await r.frame(pick([1 / 30, 1 / 30, 1 / 60, 0.05, between(0.001, 0.05)]));
  }
}

it.runIf(dir).each(Array.from({ length: 10 }, (_, i) => i + 1))("improvised session %i is unchanged", async (n) => {
  for (let i = 0; i < n * 1000; i++) Math.random(); // each its own stretch of the seeded stream
  const { log } = await play(30, (r) => improvise(r, 10000));
  await expect(fullLog(log)).toMatchFileSnapshot(`${dir}/improvised-${n}.log`);
});
