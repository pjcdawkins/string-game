import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Engine } from "../src/audio/engine";
import type { Track } from "../src/audio/track";

const track: Track = { controls: [], strings: [], plucks: [], end: 10 };
const page = { hidden: false, listeners: [] as (() => void)[], addEventListener: (_: string, f: () => void) => page.listeners.push(f) };
const hide = (hidden: boolean): void => {
  page.hidden = hidden;
  page.listeners.forEach((f) => f());
};
let ctx: { state: string; currentTime: number };
let calls: string[];
let now: number;
let port: { postMessage(m: { id: number }): void; onmessage?(e: unknown): void };
let pieceId: number;
const settle = () => new Promise((r) => setTimeout(r));

beforeEach(() => {
  calls = [];
  now = 0;
  page.hidden = false;
  page.listeners = [];
  port = { postMessage: ({ id }) => void (pieceId = id ?? pieceId) };
  const node = function (): unknown {
    return new Proxy({ port, parameters: new Map() } as Record<string, unknown>, {
    get: (t, k: string) => (t[k] ??= k === "connect" ? () => {} : { value: 0, setTargetAtTime: () => {} }),
    });
  };
  // as in Safari, `state` follows only later
  const change = (state: string) => async () => {
    calls.push(state);
    await Promise.resolve();
    ctx.state = state;
  };
  vi.stubGlobal("document", page);
  vi.stubGlobal("navigator", {});
  vi.stubGlobal("performance", { now: () => now * 1000 });
  vi.stubGlobal("AudioWorkletNode", node);
  vi.stubGlobal("window", {
    addEventListener: () => {},
    AudioContext: function () {
      return (ctx = Object.assign({
        state: "suspended", currentTime: 0, sampleRate: 48000, destination: {},
        suspend: change("suspended"), resume: change("running"),
        audioWorklet: { addModule: () => Promise.resolve() },
        createBuffer: () => ({ copyToChannel: () => {} }),
      }, Object.fromEntries(["Analyser", "BiquadFilter", "DynamicsCompressor", "Convolver", "Gain", "WaveShaper"].map((k) => [`create${k}`, node]))));
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

const started = async (): Promise<Engine> => {
  const engine = new Engine();
  await engine.ensureStarted();
  await settle();
  calls = [];
  return engine;
};

it("rests in the background, unless a piece plays", async () => {
  const engine = await started();
  hide(true);
  hide(false); // before the state has changed
  expect(calls).toEqual(["suspended", "running"]);
  await settle();
  engine.playTrack(track, 0);
  hide(true);
  await settle();
  expect(ctx.state).toBe("running");
  engine.pauseTrack(); // from the notification
  await settle();
  expect(ctx.state).toBe("suspended");
  void engine.ensureStarted();
  engine.playTrack(track, 1, true);
  await settle();
  expect(ctx.state).toBe("running");
  engine.releaseTrack(0); // it ended
  await settle();
  expect(ctx.state).toBe("suspended");
});

it("rests after a stalled piece is stopped in the background", async () => {
  const engine = await started();
  engine.playTrack(track, 0);
  hide(true);
  port.onmessage!({ data: { type: "stalled", id: pieceId, time: 1 } });
  engine.releaseTrack(0);
  await settle();
  expect(calls).toEqual(["suspended"]); // without waking first
});

it("starts afresh, within the gesture, if the audio has fallen behind", async () => {
  const engine = await started();
  now = ctx.currentTime = 5;
  void engine.ensureStarted();
  expect(calls).toEqual([]);
  now = 15;
  void engine.ensureStarted();
  expect(calls).toEqual(["suspended", "running"]); // at once
  await settle();
  void engine.ensureStarted();
  expect(calls).toHaveLength(2);
});

it("does not take a clock that runs a little fast for falling behind", async () => {
  const engine = await started();
  for (now = 0; now < 10000; now += 10) {
    ctx.currentTime = now * (1 - 2e-4);
    void engine.ensureStarted();
  }
  expect(calls).toEqual([]);
});

it("can be told that a piece is over though the audio failed to start", async () => {
  const whole = window.AudioContext;
  vi.stubGlobal("window", {
    ...window,
    AudioContext: function (this: unknown, ...args: unknown[]) {
      const made = new (whole as unknown as new (...a: unknown[]) => object)(...args);
      return Object.assign(made, { close: () => Promise.resolve(), createWaveShaper: () => { throw new Error("no shaper"); } });
    },
  });
  const engine = new Engine();
  await expect(engine.ensureStarted()).rejects.toThrow("no shaper");
  expect(() => engine.releaseTrack(0)).not.toThrow();
});

it("sleeps while put aside, whatever is touched, and wakes when taken up", async () => {
  const engine = await started();
  vi.useFakeTimers();
  engine.putAside();
  vi.advanceTimersByTime(1000);
  void engine.ensureStarted();
  hide(true);
  hide(false);
  expect(calls).not.toContain("running");
  expect(calls[0]).toBe("suspended");
  calls = [];
  engine.takeUp();
  vi.advanceTimersByTime(60000);
  vi.useRealTimers();
  expect(calls).toEqual(["running"]);
});

it("is awake for pieces only while there is one, and shows the level as it is heard", async () => {
  const engine = new Engine(true);
  engine.prewarm();
  await settle();
  expect(calls).toEqual(["suspended"]);
  vi.useFakeTimers();
  void engine.ensureStarted(); // the tap
  expect(calls.pop()).toBe("running");
  calls = [];
  engine.playTrack(track, 0);
  vi.advanceTimersByTime(60000);
  port.onmessage!({ data: { type: "state", time: 3, rms: 1, slipRatio: 0, freq: 440, bowing: true } });
  ctx.currentTime = 2.9;
  expect(engine.heardMeter.bowing).toBe(false);
  ctx.currentTime += 0.2;
  vi.advanceTimersByTime(200);
  expect(engine.heardMeter.bowing).toBe(true);
  engine.releaseTrack(0);
  expect(calls).not.toContain("suspended"); // it rings on
  vi.advanceTimersByTime(3000);
  expect(calls.pop()).toBe("suspended");
  await engine.ensureStarted(); // a tap, but the piece was given up
  expect(calls.pop()).toBe("running");
  vi.advanceTimersByTime(20000);
  vi.useRealTimers();
  expect(calls.pop()).toBe("suspended");
});

it("does not fall asleep while a piece waits for it to load", async () => {
  let loaded = (): void => {};
  const whole = window.AudioContext;
  vi.stubGlobal("window", {
    ...window,
    AudioContext: function (this: unknown, ...args: unknown[]) {
      const made = new (whole as unknown as new (...a: unknown[]) => object)(...args);
      return Object.assign(made, { audioWorklet: { addModule: () => new Promise<void>((r) => (loaded = r)) } });
    },
  });
  const engine = new Engine(true);
  vi.useFakeTimers();
  const ready = engine.ensureStarted();
  vi.advanceTimersByTime(30000);
  expect(engine.isAside).toBe(false);
  loaded();
  await ready;
  engine.playTrack(track, 0);
  vi.advanceTimersByTime(30000);
  vi.useRealTimers();
  expect(engine.isAside).toBe(false);
  expect(calls).not.toContain("suspended");
});
