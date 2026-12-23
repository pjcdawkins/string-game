import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { state } from "../src/state";
import { Rig } from "./playing";

/** Gestures cut short: the bow swapped for a pluck tool, a touch cancelled. */
vi.mock("../src/audio/engine", () => ({ engine: {} }));

let r: Rig;
beforeEach(() => (r = new Rig(30)));
afterEach(() => r.close());

/** What the engine was last told about the bow. */
function bowOn(): unknown {
  return r.log.filter((e) => e.what === "setBow" || e.what === "setBowOn").pop()?.values[0];
}
const plucks = (): number => r.log.filter((e) => e.what === "pluck").length;

describe("changing to a pluck tool mid-stroke", () => {
  const strokes: Record<string, () => Promise<void>> = {
    "a held arrow": () => r.press("ArrowRight"),
    "auto-bow": () => r.press("Space"),
    "a pointer stroke": () => r.down(1, 0.9, 0.2),
  };
  for (const [name, start] of Object.entries(strokes)) {
    for (const [tool, key] of [["pizz", "KeyP"], ["pick", "Backslash"]]) {
      it(`${tool} takes the bow off the string during ${name}`, async () => {
        await start();
        await r.wait(0.3);
        expect(bowOn()).toBe(true);
        await r.type(key);
        await r.frame();
        expect(bowOn()).toBe(false);
        await r.move(1, 0.9, 0.6); // the pointer goes on moving
        await r.wait(0.3);
        expect(bowOn()).toBe(false);
        expect(plucks()).toBe(0);
      });
    }
  }

  it("starts a new stroke from rest when the bow comes back", async () => {
    await r.press("ArrowRight");
    await r.wait(0.4);
    await r.type("KeyP");
    await r.wait(0.2);
    await r.type("KeyP");
    await r.frame();
    const [on, velocity, force] = r.log.filter((e) => e.what === "setBow").pop()!.values as [boolean, number, number];
    expect(on).toBe(true);
    expect(velocity).toBeLessThan(0.1);
    expect(force).toBeGreaterThan(1.4 * state.bowForce); // with its bite
  });
});

describe("a cancelled touch", () => {
  const pull = async (): Promise<void> => {
    await r.type("KeyP");
    await r.down(1, 0.9, 0.3, { type: "touch" });
    await r.move(1, 0.9, 0.42, { type: "touch" });
    await r.frame();
  };

  it("lets the string go without plucking it", async () => {
    await pull();
    await r.cancel(1);
    await r.wait(0.1);
    expect(plucks()).toBe(0);
    await pull(); // P went back to the bow: this is a stroke, by a free hand
    expect(bowOn()).toBe(true);
    await r.cancel(1);
    await r.frame();
    expect(bowOn()).toBe(false);
  });

  it("still plucks when the finger lifts", async () => {
    await pull();
    await r.up(1);
    expect(plucks()).toBe(1);
  });
});
