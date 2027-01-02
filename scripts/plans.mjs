/**
 * Plans the app's pieces for the build (vite.config.ts), several at once in worker threads, so that
 * nobody's phone has to. A plan is the same each time; the sound is made live.
 */
import { readFile, stat } from "node:fs/promises";
import { availableParallelism } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

/** For each of these scores, in the same order, what src/pieces/playable.ts makes of its plan: `{ json, duration }`. */
export async function planScores(files) {
  const sizes = await Promise.all(files.map(async (file) => (await stat(file)).size));
  // the longest first, so that none is left to wait for at the end
  const queue = files.map((_, i) => i).sort((a, b) => sizes[b] - sizes[a]);
  const plans = [];
  const run = () =>
    new Promise((resolve, reject) => {
      const worker = new Worker(new URL("./plans.mjs", import.meta.url), { workerData: { planScores: true } });
      let at;
      const next = () => {
        at = queue.shift();
        if (at === undefined) void worker.terminate().then(resolve);
        else worker.postMessage(files[at]);
      };
      worker.on("message", (plan) => {
        plans[at] = plan;
        next();
      });
      worker.on("error", (cause) => reject(new Error(`could not plan ${files[at]}`, { cause })));
      next();
    });
  await Promise.all(Array.from({ length: Math.min(files.length, 4, availableParallelism()) }, run));
  return plans;
}

if (!isMainThread && workerData?.planScores) {
  const { runnerImport } = await import("vite");
  const load = async (file) => (await runnerImport(path.join(root, file), { root, configFile: false, logLevel: "error" })).module;
  const { planPerformance } = await load("recording/plan.ts");
  const { parseScore } = await load("recording/score.ts");
  const { playable, packPlayable } = await load("src/pieces/playable.ts");
  parentPort.on("message", async (file) => {
    const plan = playable(planPerformance(parseScore(await readFile(file, "utf8"))));
    parentPort.postMessage({ json: packPlayable(plan), duration: plan.duration });
  });
}
