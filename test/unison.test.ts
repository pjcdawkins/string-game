import { afterEach, expect, it, vi } from "vitest";
import { planPerformance } from "../recording/plan";
import { parseScore } from "../recording/score";
import { ViolinSim } from "../src/audio/dsp/ViolinSim";
import { STRINGS_OF } from "../src/instrument";
import { perform } from "../src/pieces/perform";
import allemanda from "../recording/scores/bwv1004-1-allemanda.txt?raw";

const RATE = 48000;
const BLOCK = 128;

afterEach(() => vi.restoreAllMocks());

/** The bow's noise, the same each time. */
const seeded = (seed: number) => (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;

/** How far `x` is from `freq` between two times, in cents: the shift by which it best repeats after four periods. */
function centsOff(x: Float64Array, from: number, to: number, freq: number): number {
  let best = { error: Infinity, cents: 0 };
  for (let cents = -30; cents <= 30; cents += 0.5) {
    const shift = (4 * RATE) / (freq * 2 ** (cents / 1200));
    let error = 0;
    for (let i = Math.round(from * RATE); i < to * RATE; i++) {
      const at = i - shift;
      const k = Math.floor(at);
      error += (x[i] - x[k] - (at - k) * (x[k + 1] - x[k])) ** 2;
    }
    if (error < best.error) best = { error, cents };
  }
  return best.cents;
}

it("plays the double D that opens the Allemanda in tune with itself, though the bow pulls both strings sharp", () => {
  vi.spyOn(Math, "random").mockImplementation(seeded(1));
  const plan = planPerformance(parseScore(allemanda), { bars: [1, 1] });
  const [a, b] = plan.notes.filter((n) => n.bar === 1 && n.beat === 1);
  expect([a.name, b.name, a.string === b.string]).toEqual(["D4", "D4", false]);
  const { track } = perform(plan.actions, plan.duration, plan.instrument);
  const sim = new ViolinSim(RATE, STRINGS_OF.violin.map((s) => s.spec));
  const block = (time: number): number => Math.round((time * RATE) / BLOCK);
  const events = [
    ...track.strings.map((m) => ({ at: block(m.time), run: () => sim.selectString(m.index, m.second) })),
    ...track.controls.map(({ time, name, value }) => ({ at: block(time), run: () => Object.assign(sim, { [name]: typeof sim[name] === "boolean" ? value > 0.5 : value }) })),
  ].sort((x, y) => x.at - y.at);
  const blocks = block(a.end);
  const heard = [a, b].map(() => new Float64Array(blocks * BLOCK));
  let i = 0;
  const { output } = sim as unknown as { output: { process(force: number): number } };
  const process = output.process.bind(output);
  output.process = (force) => {
    [a, b].forEach((n, k) => (heard[k][i] = sim.strings[n.string].bridgeForce));
    i++;
    return process(force);
  };
  const out = new Float32Array(BLOCK);
  let next = 0;
  for (let k = 0; k < blocks; k++) {
    while (events[next]?.at <= k) events[next++].run();
    sim.process(out);
  }
  for (const since of [0.2, 0.35, 0.5]) {
    for (const x of heard) expect(Math.max(...x.slice((a.start + since) * RATE, (a.start + since + 0.08) * RATE))).toBeGreaterThan(0.01); // they do sound
    const [first, second] = [a, b].map((n, k) => centsOff(heard[k], a.start + since, a.start + since + 0.08, n.freq));
    expect(Math.abs(first - second)).toBeLessThan(2.5);
    expect(Math.abs(first + second) / 2).toBeLessThan(2.5); // and at the pitch that is written
  }
});
