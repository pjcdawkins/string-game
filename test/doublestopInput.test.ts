import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { engine } from "../src/audio/engine";
import { FINGER_RADIUS } from "../src/instrument";
import { laneX } from "../src/scene/lanes";
import { state } from "../src/state";
import { Rig } from "./playing";

/** Double stops by touch, mouse and keys, down to what reaches the engine. */
vi.mock("../src/audio/engine", () => ({ engine: {} }));

const place = (semis: number): number => 1 - 2 ** (-semis / 12) - FINGER_RADIUS;
const [G, D, A, E] = [0, 1, 2, 3];
const TOUCH = { type: "touch" } as const;

let r: Rig;
beforeEach(() => {
  r = new Rig(60);
  state.snap = false;
});
afterEach(() => r.close());

/** What is held, low string first: [string, semitones above it] (0 is open). */
const held = (): [number, number][] => {
  const semis = (on: boolean, pos: number): number => (on ? -12 * Math.log2(1 - pos - FINGER_RADIUS) : 0);
  const all: [number, number][] = [[state.stringIdx, semis(state.fingerOn, state.fingerPos)]];
  const s = r.player.secondString;
  if (s) all.push([s.string, semis(s.fingerOn, s.fingerPos)]);
  return all.sort((a, b) => a[0] - b[0]).map(([i, n]) => [i, Number(n.toFixed(2)) + 0]);
};
const last = (what: string): unknown[] | undefined => r.log.filter((e) => e.what === what).pop()?.values;
/** A first finger on a lane, held. */
const hold = (string: number, semis: number): Promise<void> => r.down(1, place(semis), laneX(string, place(semis)), TOUCH);

describe("double stops by touch", () => {
  it("adds a second finger on the side it lands, though it misses the lane", async () => {
    await hold(D, 5);
    await r.down(2, place(2), laneX(D, 0.1) + 0.3, TOUCH); // beyond the E string
    expect(held()).toEqual([[D, 5], [A, 2]]);
    await r.wait(0.3);
    expect(last("selectString")).toEqual([D, A]);
    expect(last("setSecondFinger")).toEqual([true, expect.closeTo(place(2)), expect.closeTo(1, 2)]);
    await r.up(2);
    await r.up(1);
    await r.wait(0.1);
    expect(held()).toEqual([[D, 5], [A, 2]]); // both stay down, for the bow
    await r.down(3, 0.9, 0.2, TOUCH);
    await r.drag(3, [0.9, 0.2], [0.9, 0.8], 0.2, TOUCH);
    expect(r.player.bowEngaged).toBe(true);
    expect(last("setBow")).toHaveLength(5); // with a share for each string
  });

  it("adds the lower string to the left, and at the edge the only one there is", async () => {
    await hold(A, 2);
    await r.down(2, place(4), -0.3, TOUCH);
    expect(held()).toEqual([[D, 4], [A, 2]]);
    await r.up(1);
    await r.up(2);
    await hold(G, 2);
    expect(held()).toEqual([[G, 2]]); // one touch: one string
    await r.down(2, place(3), -0.4, TOUCH);
    expect(held()).toEqual([[G, 2], [D, 3]]);
  });

  it("reaches an octave; further down is the bow", async () => {
    await hold(D, 2);
    await r.down(2, place(7), 0.1, TOUCH);
    expect(held()).toEqual([[D, 2], [A, 7]]);
    await r.up(2);
    await r.up(1);
    await hold(D, 5);
    await r.down(2, 0.55, 0.1, TOUCH);
    expect(held()).toEqual([[D, 5]]);
    expect(r.player.bowEngaged).toBe(true);
  });

  it("slides each finger on its own, and lets either move while the other holds", async () => {
    await hold(D, 5);
    await r.down(2, place(2), 0.1, TOUCH);
    await r.drag(2, [place(2), 0.1], [place(4), 0.1], 0.1, TOUCH);
    await r.drag(1, [place(5), 0], [place(7), 0], 0.1, TOUCH);
    expect(held()).toEqual([[D, 7], [A, 4]]);
    await r.up(1);
    await r.down(1, place(3), -0.1, TOUCH);
    expect(held()).toEqual([[D, 3], [A, 4]]);
    await r.drag(2, [place(4), 0.1], [place(5), 0.1], 0.1, TOUCH);
    expect(held()).toEqual([[D, 3], [A, 5]]);
  });

  it("adds an open string from its button, or above the nut", async () => {
    await hold(D, 5);
    r.input.openString(A);
    expect(held()).toEqual([[D, 5], [A, 0]]);
    await r.drag(1, [place(5), 0], [place(7), 0], 0.1, TOUCH);
    expect(held()).toEqual([[D, 7], [A, 0]]);
    r.input.openString(G); // the other neighbour instead
    expect(held()).toEqual([[G, 0], [D, 7]]);
    await r.up(1);
    r.input.openString(D);
    expect(held()).toEqual([[D, 0]]);
    r.input.openString(A, true); // two buttons together
    expect(held()).toEqual([[D, 0], [A, 0]]);
    await hold(D, 5);
    await r.down(2, -0.02, 0.2, TOUCH);
    expect(held()).toEqual([[D, 5], [A, 0]]);
  });

  it("leaves the pluck tools as they were", async () => {
    state.tool = "finger";
    await hold(D, 5);
    await r.down(2, place(2), 0.1, TOUCH);
    expect(held()).toEqual([[D, 5]]);
  });
});

describe("double stops by mouse", () => {
  const click = async (string: number, semis: number): Promise<void> => r.tap(1, place(semis), laneX(string, place(semis)));

  it("adds and moves a finger with Shift, and goes back to one without", async () => {
    await click(D, 5);
    await r.press("ShiftLeft");
    await click(A, 2);
    expect(held()).toEqual([[D, 5], [A, 2]]);
    await r.down(1, place(5), laneX(D, place(5)));
    await r.drag(1, [place(5), 0], [place(3), 0], 0.1);
    await r.up(1);
    expect(held()).toEqual([[D, 3], [A, 2]]);
    await r.tap(1, -0.02, laneX(E, 0)); // open; D is no neighbour of it
    expect(held()).toEqual([[A, 2], [E, 0]]);
    await r.release("ShiftLeft");
    await click(A, 4);
    expect(held()).toEqual([[A, 4]]);
  });

  it("goes back to one string at its button, open", async () => {
    await click(D, 5);
    r.input.openString(A, true);
    r.input.openString(D);
    expect(held()).toEqual([[D, 0]]);
  });
});

describe("double stops by key", () => {
  const add = async (letter: string): Promise<void> => {
    await r.press("ShiftLeft");
    await r.type(letter);
    await r.release("ShiftLeft");
  };

  it("adds a string with Shift, and fingers the one named last", async () => {
    await r.type("KeyD", "Digit5");
    await add("KeyA");
    expect(held()).toEqual([[D, 5], [A, 0]]);
    await r.type("Digit2");
    expect(held()).toEqual([[D, 5], [A, 2]]);
    await add("KeyD");
    await r.type("Digit4");
    expect(held()).toEqual([[D, 4], [A, 2]]);
    await r.type("Digit0");
    expect(held()).toEqual([[D, 0], [A, 2]]);
    await add("KeyE"); // up a pair: the A string stays
    expect(held()).toEqual([[A, 2], [E, 0]]);
    await r.type("KeyA");
    expect(held()).toEqual([[A, 2]]);
  });

  it("keeps digits held for one string out of the other's sum", async () => {
    await r.type("KeyD");
    await r.press("Digit5");
    await add("KeyA");
    await r.press("Digit2");
    expect(held()).toEqual([[D, 5], [A, 2]]);
    await r.release("Digit5");
    await r.wait(0.2);
    expect(held()).toEqual([[D, 5], [A, 2]]);
  });

  it("glides the second finger", async () => {
    await r.type("KeyD");
    await r.press("ShiftLeft");
    await r.type("KeyA", "Digit2", "Digit7");
    await r.wait(0.1);
    expect(held()[1][1]).toBeGreaterThan(2.5);
    expect(held()[1][1]).toBeLessThan(6.5);
    await r.wait(1);
    expect(held()).toEqual([[D, 0], [A, 7]]);
  });

  it("just switches to a string with no neighbour held", async () => {
    await r.type("KeyG");
    await add("KeyE");
    expect(held()).toEqual([[E, 0]]);
  });

  it("plucks the string named last, even at once after changing tool", async () => {
    (engine as { started: boolean }).started = true;
    await r.type("KeyD", "Digit5");
    await add("KeyA");
    await r.type("KeyP", "Space"); // no frame between them
    expect(held()).toEqual([[A, 0]]);
    expect(r.log.filter((e) => ["selectString", "pluck"].includes(e.what)).slice(-2)).toMatchObject([
      { what: "selectString", values: [A] },
      { what: "pluck" },
    ]);
    await r.type("KeyP");
    await add("KeyD");
    state.tool = "pick";
    await r.down(1, 0.9, 0.3);
    expect(held()).toEqual([[D, 0]]);
  });

  it("lifts both with Esc, and drops to one string to pluck", async () => {
    await r.type("KeyD", "Digit5");
    await add("KeyA");
    await r.type("Digit2", "Escape");
    expect(held()).toEqual([[D, 0]]);
    await add("KeyA");
    await r.type("Digit2", "KeyP");
    await r.frame();
    expect(held()).toEqual([[A, 2]]);
    expect(last("selectString")).toEqual([A]);
  });
});
