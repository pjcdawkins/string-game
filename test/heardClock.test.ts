import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HeardClock } from "../src/audio/heardClock";

const HARDWARE_S = 0.04;
let now: number;
let queue: number; // seconds of sound that the browser's timestamp leaves out
let underrun: number;
let batch: number[]; // latencies since the last reset
let total: number;
beforeEach(() => {
  now = 10;
  queue = underrun = total = 0;
  batch = [];
  vi.stubGlobal("performance", { now: () => now * 1000 });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const context = (withStats = true): AudioContext => {
  const stats = {
    get totalDuration() { return total; },
    get underrunDuration() { return underrun; },
    get averageLatency() { return batch.reduce((a, b) => a + b, 0) / batch.length; },
    resetLatency: () => void (batch = []),
  };
  return {
    get currentTime() { return now; },
    getOutputTimestamp: () => ({ contextTime: now - HARDWARE_S, performanceTime: now * 1000 }),
    ...(withStats && { playbackStats: stats }),
  } as unknown as AudioContext;
};
/** The browser's figures come once a second. */
const second = (clock: HeardClock): void => {
  void clock.time;
  for (let i = 0; i < 100; i++) {
    now += 0.01;
    batch.push(HARDWARE_S + queue);
    if (i === 99) total = now;
    clock.measure(now, Date.now());
  }
};

it("believes the browser while nothing has gone wrong", () => {
  const clock = new HeardClock(context());
  queue = 0.01; // no more than the measurement's own error
  second(clock);
  expect(now - clock.time).toBeCloseTo(HARDWARE_S);
});

it("follows the sound when a dropout has left it later, and later still", () => {
  const clock = new HeardClock(context());
  second(clock);
  for (const longer of [0.09, 0.15]) {
    const before = now - clock.time;
    queue = longer;
    underrun += 0.09;
    second(clock);
    expect(now - clock.time).toBeCloseTo(before); // a mixed second says nothing
    second(clock);
    void clock.time;
    now += 3; // it eases into the new place
    expect(now - clock.time).toBeCloseTo(HARDWARE_S + longer);
  }
});

it("is not misled when a busy page hears of the blocks late", () => {
  vi.spyOn(Date, "now").mockImplementation(() => now * 1000);
  const clock = new HeardClock(context());
  second(clock);
  const rendered = Array.from({ length: 100 }, (_, i) => now + i / 100);
  now += 1.3; // held up, then all at once
  batch.push(HARDWARE_S);
  total = now;
  rendered.forEach((time) => clock.measure(time, time * 1000));
  second(clock);
  void clock.time;
  now += 3;
  expect(now - clock.time).toBeCloseTo(HARDWARE_S);
});

it("makes do with the timestamp where there are no figures", () => {
  const clock = new HeardClock(context(false));
  queue = 0.1;
  second(clock);
  expect(now - clock.time).toBeCloseTo(HARDWARE_S);
});

it("runs smoothly though currentTime moves a big buffer at a time and the reports jump", () => {
  const begin = now;
  const ctx = {
    baseLatency: 0.1,
    get currentTime() { return Math.floor(now * 10) / 10; },
    // now and then a report is far out, and it is always ahead of currentTime at the end of a buffer
    getOutputTimestamp: () => ({ contextTime: now - (Math.round(now * 60) % 7 ? 0.02 : 0.15), performanceTime: now * 1000 }),
    outputLatency: 0.12,
  } as unknown as AudioContext;
  const clock = new HeardClock(ctx);
  let last = clock.time;
  while (now < begin + 5) {
    now += 1 / 60;
    const { time } = clock;
    expect(Math.abs(time - last - 1 / 60)).toBeLessThan(0.006);
    last = time;
  }
});

/** As Chrome reports while its audio thread works on a big buffer: the time it has got to, with a moment
 * that lies the further ahead the longer the thread has been at it. */
const busyContext = (load: number, outputLatency: number | undefined): AudioContext => {
  const BUFFER_S = 0.1;
  const rendered = (): number => now - (now % BUFFER_S) + BUFFER_S * Math.min(1, (now % BUFFER_S) / BUFFER_S / load);
  return {
    baseLatency: BUFFER_S,
    outputLatency,
    get currentTime() { return rendered(); },
    getOutputTimestamp() {
      const into = (now % BUFFER_S) / BUFFER_S;
      const contextTime = into < load ? rendered() : now - HARDWARE_S;
      return { contextTime, performanceTime: (into < load ? now + HARDWARE_S + into * 1.2 : now) * 1000 };
    },
  } as unknown as AudioContext;
};

it.each([
  [0.3, 0.12],
  [0.8, 0.12],
  [0.9, HARDWARE_S],
  [0.95, HARDWARE_S],
  [0.3, undefined], // where the browser does not say how long the sound takes to come out
  [0.8, undefined],
  [0.9, undefined],
])("does not shake while the audio thread is busy for %f of the time", (load, outputLatency) => {
  const clock = new HeardClock(busyContext(load, outputLatency));
  for (let i = 0; i < 60; i++) {
    now += 1 / 30.3;
    void clock.time;
  }
  let last = clock.time;
  for (let i = 0; i < 300; i++) {
    now += 1 / 30.3;
    const { time } = clock;
    expect(Math.abs(time - last - 1 / 30.3)).toBeLessThan(0.003);
    last = time;
  }
  expect(Math.abs(now - clock.time - HARDWARE_S)).toBeLessThan(0.05);
});

it.each([0.1, 0.5, 0.9])("does not take a slower output, such as wireless headphones, for a queue (%f s into a second)", (into) => {
  let output = HARDWARE_S;
  const ctx = {
    get outputLatency() { return output; },
    get currentTime() { return now; },
    getOutputTimestamp: () => ({ contextTime: now - output, performanceTime: now * 1000 }),
    playbackStats: {
      get totalDuration() { return total; },
      underrunDuration: 0,
      get averageLatency() { return batch.reduce((a, b) => a + b, 0) / batch.length; },
      resetLatency: () => void (batch = []),
    },
  } as unknown as AudioContext;
  const clock = new HeardClock(ctx);
  let latest = 0;
  for (let i = 0; i < 800; i++) {
    if (i === 200 + into * 100) output = 0.24;
    now += 0.01;
    batch.push(output);
    if (i % 100 === 99) total = now;
    clock.measure(now, Date.now());
    latest = Math.max(latest, now - clock.time);
  }
  expect(latest).toBeLessThan(0.24 + 0.03);
  expect(now - clock.time).toBeCloseTo(0.24);
});

it("does not run on when the sound stands still", () => {
  let rendered: number | null = null; // where the audio thread was cut off, if it was
  const ctx = {
    baseLatency: 0.1,
    outputLatency: HARDWARE_S,
    get currentTime() { return rendered ?? now; },
    getOutputTimestamp: () => (rendered === null ? { contextTime: now - HARDWARE_S, performanceTime: now * 1000 } : { contextTime: rendered - HARDWARE_S, performanceTime: rendered * 1000 }),
  } as unknown as AudioContext;
  const clock = new HeardClock(ctx);
  const frames = (n: number): void => {
    for (let i = 0; i < n; i++) {
      now += 1 / 30;
      void clock.time;
    }
  };
  frames(60);
  rendered = now;
  frames(60);
  expect(clock.time - rendered).toBeLessThanOrEqual(0.1 + 1e-9);
  clock.restart(); // the browser says that it has stopped
  frames(60);
  expect(clock.time - rendered).toBeLessThanOrEqual(0.1 + 1e-9);
});
