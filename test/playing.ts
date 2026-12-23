/**
 * Plays the app's input layer from scripted pointer, touch and key events and
 * writes down every call that reaches the audio engine, in order, with what
 * the scene would draw. Used by playing.test.ts, which has mocked the engine.
 */
import { vi } from "vitest";
import { engine } from "../src/audio/engine";
import { engineViolin } from "../src/audio/engineViolin";
import { Interactions } from "../src/input/interactions";
import { Keyboard } from "../src/input/keyboard";
import { Player } from "../src/player/player";
import { laneX } from "../src/scene/lanes";
import type { SceneView } from "../src/scene/scene";
import { notify, state, subscribe } from "../src/state";

type Handler = (e: unknown) => void;
type Value = number | boolean | string | null | undefined;
interface Entry {
  /** An engine call, "pluckVisual", "frame" (what is drawn after it), an event, or "notify". */
  what: string;
  values: Value[];
}
interface Touch {
  type?: "mouse" | "touch" | "pen";
  pressure?: number;
}

const initial = { ...state };
const CALLS = ["ensureStarted", "setBow", "setBowOn", "setBowHairWidth", "setFinger", "setSecondFinger", "pluck", "selectString", "mute"];

/** Codes of keys whose `key` is not worked out from the code. */
const KEYS: Record<string, string> = {
  Backslash: "\\", Comma: ",", Period: ".", BracketLeft: "[", BracketRight: "]",
  Semicolon: ";", Quote: "'", Space: " ", ShiftLeft: "Shift",
};

export class Rig {
  readonly log: Entry[] = [];
  /** Screen width in world units; a phone's is about 2. */
  width = 6;
  readonly player: Player;
  readonly input: Interactions;
  private active = state.stringIdx;
  private listeners = new Map<string, Handler[]>();
  private held = new Set<string>();
  private see: () => Value[];
  private unsubscribe: () => void;

  constructor(readonly fps: number) {
    Object.assign(state, initial, { fingerPressure: 0 });
    vi.useFakeTimers();
    const target = {
      addEventListener: (type: string, fn: Handler) =>
        this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]),
    };
    vi.stubGlobal("window", target);
    vi.stubGlobal("HTMLElement", class {});
    const calls = engine as unknown as Record<string, (...a: Value[]) => unknown>;
    for (const name of CALLS) {
      calls[name] = (...values) => {
        this.log.push({ what: name, values });
        return name === "ensureStarted" ? Promise.resolve() : undefined;
      };
    }
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const rig = this;
    const view = {
      bowMeshScale: 2.0686,
      get visibleWidth() {
        return rig.width;
      },
      // one client pixel is one world unit across, one string length down
      screenToString: (x: number, y: number) => ({ s: y, x }),
      activeLaneX: (s: number) => laneX(rig.active, s),
      visual: {
        pluckVisual: (...values: number[]) => void this.log.push({ what: "pluckVisual", values }),
      },
    } as unknown as SceneView;
    const player = new Player(state, engineViolin, {
      changed: notify,
      plucked: (p, dx, stoppedAt) => view.visual.pluckVisual(p, dx, stoppedAt),
    });
    const input = new Interactions(view, target as unknown as HTMLCanvasElement, player);
    new Keyboard(player, input);
    this.player = player;
    this.input = input;
    this.update = (dt) => player.update(dt);
    this.see = () => [
      player.bowX, player.bowVel, player.bowPos, player.bowEngaged, player.steadyBowing, player.bowPressure01,
      player.fingerPressure, player.implementMin(), player.contactDir,
      player.grabbed?.p, player.grabbed?.dx, player.grabbed?.along,
      player.pluckAnim?.p, player.pluckAnim?.dx, player.pluckAnim?.life,
      input.hover?.s, input.hover?.x,
    ];
    this.unsubscribe = subscribe(() => this.log.push({ what: "notify", values: [] }));
  }

  private update: (dt: number) => void;

  close(): void {
    this.unsubscribe();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    Object.assign(state, initial);
  }

  private async fire(type: string, e: Record<string, unknown>, label: Value[]): Promise<void> {
    this.log.push({ what: type, values: label });
    for (const fn of this.listeners.get(type) ?? []) fn({ target: {}, preventDefault: () => {}, ...e });
    await vi.advanceTimersByTimeAsync(0); // promises settle before the next event
  }

  // --- the frame loop, as in main.ts

  async frame(dt = 1 / this.fps): Promise<void> {
    await vi.advanceTimersByTimeAsync(dt * 1000);
    this.active = state.stringIdx;
    this.update(dt);
    const s = state;
    this.log.push({
      what: "frame",
      values: [
        ...this.see(),
        s.tool, s.leftMode, s.stringIdx, s.autoBow, s.bowForce, s.bowHairWidth, s.autoBowSpeed,
        s.fingerOn, s.fingerPos, s.fingerPressure,
      ],
    });
  }

  async wait(seconds: number): Promise<void> {
    for (let i = 0; i < Math.round(seconds * this.fps); i++) await this.frame();
  }

  // --- pointers: `s` along the string (0 nut, 1 bridge), `x` across it (world units)

  private pointer(type: string, id: number, s: number, x: number, t: Touch): Promise<void> {
    const pointerType = t.type ?? "mouse";
    const pressure = t.pressure ?? (type === "pointerup" ? 0 : 0.5);
    return this.fire(type, { pointerId: id, clientX: x, clientY: s, pointerType, pressure, shiftKey: this.held.has("ShiftLeft") }, [id, s, x]);
  }
  down = (id: number, s: number, x: number, t: Touch = {}): Promise<void> => this.pointer("pointerdown", id, s, x, t);
  move = (id: number, s: number, x: number, t: Touch = {}): Promise<void> => this.pointer("pointermove", id, s, x, t);
  up = (id: number, s = 0, x = 0): Promise<void> => this.pointer("pointerup", id, s, x, {});

  /** The system takes the pointer away. */
  cancel = (id: number): Promise<void> => this.pointer("pointercancel", id, 0, 0, {});

  /** Move a held pointer steadily, with two events a frame. */
  async drag(id: number, from: [number, number], to: [number, number], seconds: number, t: Touch = {}): Promise<void> {
    const steps = Math.max(1, Math.round(seconds * this.fps));
    for (let i = 1; i <= 2 * steps; i++) {
      const k = i / (2 * steps);
      await this.move(id, from[0] + (to[0] - from[0]) * k, from[1] + (to[1] - from[1]) * k, t);
      if (i % 2 === 0) await this.frame();
    }
  }
  async tap(id: number, s: number, x: number, seconds = 0.1): Promise<void> {
    await this.down(id, s, x);
    await this.wait(seconds);
    await this.up(id, s, x);
  }

  // --- keys, by code

  async press(...codes: string[]): Promise<void> {
    for (const code of codes) await this.key("keydown", code);
  }
  async release(...codes: string[]): Promise<void> {
    for (const code of codes) await this.key("keyup", code);
  }
  private key(type: "keydown" | "keyup", code: string): Promise<void> {
    const repeat = type === "keydown" && this.held.has(code);
    if (type === "keydown") this.held.add(code);
    else this.held.delete(code);
    const key = KEYS[code] ?? code.replace(/^(Key|Digit)/, "").toLowerCase();
    const shiftKey = this.held.has("ShiftLeft");
    return this.fire(type, { code, key: code === "Escape" ? "Escape" : key, repeat, shiftKey }, [code]);
  }
  async type(...codes: string[]): Promise<void> {
    for (const code of codes) {
      await this.press(code);
      await this.release(code);
    }
  }
  /** The window loses focus. */
  blur(): Promise<void> {
    this.held.clear();
    return this.fire("blur", {}, []);
  }
}

// --- writing the log down ---------------------------------------------------

/** Everything, at full precision. */
export function fullLog(log: Entry[]): string {
  const exact = (v: Value): string => (Object.is(v, -0) ? "-0" : String(v));
  return log.map((e) => [e.what, ...e.values.map(exact)].join(" ")).join("\n") + "\n";
}

const SHORT: Record<string, string> = { setFinger: "finger", setBowHairWidth: "hair", setBow: "bow", setBowOn: "bowOn" };
const DRAWN = { x: 0, pull: 10, along: 11, flick: 14 };

/** The engine calls and what is drawn, a frame to a line, rounded to a
 * millionth. A call with the same values as the last one is only named, and
 * lines that repeat are counted. */
export function briefLog(log: Entry[]): string {
  const round = (v: Value): string => (typeof v === "number" ? String(Number(v.toFixed(6)) + 0) : String(v));
  const last = new Map<string, string>();
  const lines: string[] = [];
  let line: string[] = [];
  for (const { what, values } of log) {
    if (["notify", "ensureStarted", "pointermove"].includes(what)) continue;
    const at = what === "frame" ? Object.entries(DRAWN).filter(([, i]) => values[i] !== undefined) : [];
    const args = what === "frame" ? at.map(([k, i]) => `${k} ${round(values[i])}`) : values.map(round);
    const text = args.join(" ");
    const name = what === "frame" ? "|" : (SHORT[what] ?? what);
    line.push(last.get(what) === text ? name : `${name} ${text}`);
    if (CALLS.includes(what) || what === "frame") last.set(what, text);
    if (what === "frame") {
      lines.push(line.join(" "));
      line = [];
    }
  }
  if (line.length) lines.push(line.join(" "));
  const out: string[] = [];
  for (let i = 0; i < lines.length; ) {
    let n = 1;
    while (lines[i + n] === lines[i]) n++;
    out.push(n > 1 ? `${lines[i]} x${n}` : lines[i]);
    i += n;
  }
  return out.join("\n") + "\n";
}
