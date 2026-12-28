/**
 * The Node half of recording.mjs: plays a control log through ViolinSim. Also
 * runs as a worker thread, judging one noise seed per message, so that many
 * seeds can be compared in the time of a few.
 */
import { isMainThread, parentPort, workerData } from "node:worker_threads";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { runnerImport } from "vite";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const load = async (file) => (await runnerImport(path.join(root, file))).module;

export const RATE = 48000;
export const QUANTUM = 128;

/** Seeded generator (mulberry32), shared by the page, the worklet and Node. */
export const seededRandom = (s) => () => {
  s = (s + 0x6d2b79f5) | 0;
  let t = Math.imul(s ^ (s >>> 15), 1 | s);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
/**
 * The same control log through ViolinSim directly, block for block. Besides
 * the output it taps each string at the bridge, which the browser cannot give:
 * `bowed` is what is under the bow alone, one string or two, `ringing` all the others.
 */
export async function replay(log, seed, frames, instrument) {
  const { ViolinSim } = await load("src/audio/dsp/ViolinSim.ts");
  const { STRINGS_OF } = await load("src/instrument.ts");
  const { BODY_OF } = await load("src/audio/dsp/bodyModes.ts");
  const sim = new ViolinSim(RATE, STRINGS_OF[instrument].map((s) => s.spec), 2, BODY_OF[instrument]);
  const events = [
    ...log.messages.map((m) => ({ block: m.block, run: () => m.data.type === "selectString" && sim.selectString(m.data.index, m.data.second) })),
    ...log.params.map((p) => ({
      block: p.block,
      run: () => (sim[p.name] = typeof sim[p.name] === "boolean" ? p.value > 0.5 : p.value),
    })),
    // last in their block: a pluck needs the controls of its moment
    ...(log.plucks ?? []).map(({ block, position, force, contactWidth, angle, at }) => ({
      block,
      run: () => {
        sim.bowPosition = position;
        sim.pluck(force, contactWidth, angle, at);
      },
    })),
  ].sort((a, b) => a.block - b.block);
  // what the worklet sends the browser, which then adds the body
  const { BodyOutput } = await load("src/audio/dsp/StringSim.ts");
  const { STRINGS_ONLY } = await load("src/audio/dsp/body.ts");
  const plain = new BodyOutput(RATE, STRINGS_ONLY);
  const force = new Float32Array(frames);
  const out = new Float32Array(frames);
  const bowed = new Float32Array(frames);
  const ringing = new Float32Array(frames);
  const strings = sim.strings.map(() => new Float32Array(frames));
  const body = sim.output;
  const process = body.process.bind(body);
  let at = 0;
  body.process = (f) => {
    strings.forEach((s, k) => (s[at] = sim.strings[k].bridgeForce));
    bowed[at] = strings[sim.playedIndex][at];
    if (sim.secondIndex >= 0) bowed[at] += strings[sim.secondIndex][at];
    ringing[at] = f - bowed[at];
    force[at] = plain.process(f);
    at++;
    return process(f);
  };
  const original = Math.random;
  Math.random = seededRandom(seed);
  let next = 0;
  for (let b = 0; b < frames / QUANTUM; b++) {
    while (events[next]?.block <= b) events[next++].run();
    sim.process(out.subarray(b * QUANTUM, (b + 1) * QUANTUM));
  }
  Math.random = original;
  if (at !== frames) throw new Error("ViolinSim no longer sends every sample through its body");
  return { out, force, bowed, ringing, strings };
}

/** The output saturator's ceiling, found by overdriving it: the value differs
 * between branches and is not exported. */
export async function outputCeiling() {
  const { BodyOutput } = await load("src/audio/dsp/StringSim.ts");
  const output = new BodyOutput(RATE);
  let top = 0;
  for (let i = 0; i < 64; i++) top = Math.max(top, Math.abs(output.process(i % 2 ? 1e9 : -1e9)));
  return top;
}

if (!isMainThread && workerData?.recordingSeeds) {
  const { log, plan, frames } = workerData;
  const { judgeRun } = await load("recording/report.ts");
  const ceiling = await outputCeiling();
  parentPort.on("message", async (seed) => {
    const { out, ...taps } = await replay(log, seed, frames, plan.instrument);
    parentPort.postMessage({ seed, ...judgeRun({ plan, dry: out, ceiling, rate: RATE, ...taps }) });
  });
}
