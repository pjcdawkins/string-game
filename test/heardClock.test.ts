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
afterEach(() => vi.unstubAllGlobals());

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
    clock.measure(now);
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
