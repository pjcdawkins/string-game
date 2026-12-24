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

beforeEach(() => {
  calls = [];
  now = 0;
  page.hidden = false;
  page.listeners = [];
  const node = function (): unknown {
    return new Proxy({ port: { postMessage: () => {} }, parameters: new Map() } as Record<string, unknown>, {
    get: (t, k: string) => (t[k] ??= k === "connect" ? () => {} : { value: 0 }),
    });
  };
  const change = (state: string) => () => {
    calls.push(state);
    ctx.state = state;
    return Promise.resolve();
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
      }, Object.fromEntries(["Analyser", "DynamicsCompressor", "Convolver", "Gain", "WaveShaper"].map((k) => [`create${k}`, node]))));
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

const started = async (): Promise<Engine> => {
  const engine = new Engine();
  await engine.ensureStarted();
  await engine.ensureStarted();
  calls = [];
  return engine;
};

it("rests in the background, unless a piece plays", async () => {
  const engine = await started();
  hide(true);
  hide(false);
  expect(calls).toEqual(["suspended", "running"]);
  engine.playTrack(track, 0);
  hide(true);
  expect(ctx.state).toBe("running");
  engine.pauseTrack(); // from the notification
  expect(ctx.state).toBe("suspended");
  await engine.ensureStarted();
  engine.playTrack(track, 1, true);
  expect(ctx.state).toBe("running");
  engine.releaseTrack(0); // it ended
  expect(ctx.state).toBe("suspended");
});

it("starts afresh if the audio has fallen behind, though no piece was moving", async () => {
  const engine = await started();
  now = ctx.currentTime = 5;
  await engine.ensureStarted();
  expect(calls).toEqual([]);
  now = 15;
  await engine.ensureStarted();
  expect(calls).toEqual(["suspended", "running"]);
  await engine.ensureStarted();
  expect(calls).toHaveLength(2);
});
