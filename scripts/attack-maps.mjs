/**
 * Bow-attack maps and keyboard-attack comparisons (slow; not part of `npm
 * test`). Prints Markdown tables. The measurement itself lives in
 * test/attackHarness.ts; results and their reading are in MODEL_NOTES.md.
 *
 *   npm run attack-maps                 # Guettler maps: force x acceleration
 *   npm run attack-maps -- beta         # same period vs same contact point
 *   npm run attack-maps -- envelope     # keyboard ramp x bite, per pitch
 *   npm run attack-maps -- compare      # shipped attack vs fixed and by-period
 *
 * Options: --trials=N, --seed=N; and for envelope and compare, which play the
 * keyboard stroke, --force=F, --speed=V, --pos=P, --coupled (drive all four
 * strings through the bridge; ~4x slower) and, for compare, --harmonic=N (light
 * touch at 1/N instead of stops). Trials are seeded, so a run
 * is reproducible; change --seed to check that a difference holds up.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";

const STRING_NAMES = ["G", "D", "A", "E"];
const SCENARIOS = ["cold", "ring", "land", "repeat", "change", "moved", "cross", "slur"];

async function main() {
  const args = process.argv.slice(2);
  const mode = args.find((a) => !a.startsWith("--")) ?? "maps";
  const opt = (name, fallback) => {
    const hit = args.find((a) => a.startsWith(`--${name}=`));
    return hit ? Number(hit.split("=")[1]) : fallback;
  };
  const modes = { maps, beta, envelope, compare };
  const fixed = args.filter((a) => /^--(force|speed|pos|coupled|harmonic)/.test(a));
  const ignored = { maps: fixed, beta: fixed, envelope: fixed.filter((a) => a.startsWith("--harmonic")) }[mode];
  if (ignored?.length)
    throw new Error(`${ignored.join(", ")} has no effect on "${mode}", which sets its own strokes`);
  if (!modes[mode]) throw new Error(`unknown mode "${mode}" (${Object.keys(modes).join(", ")})`);

  // bundle the TypeScript harness once, for this process and the workers
  const dir = mkdtempSync(join(tmpdir(), "attack-maps-"));
  try {
    const { build } = await import("vite");
    await build({
      root: fileURLToPath(new URL("..", import.meta.url)),
      configFile: false,
      logLevel: "error",
      build: {
        ssr: "test/attackHarness.ts",
        outDir: dir,
        rollupOptions: { output: { entryFileNames: "harness.mjs" } },
      },
    });
    const url = pathToFileURL(join(dir, "harness.mjs")).href;
    const H = await import(url);
    const common = {
      speed: opt("speed", 0.32),
      force: opt("force", 0.45),
      bowPos: opt("pos", 0.88),
      ...(args.includes("--coupled") ? { coupled: true } : {}),
    };
    const seed = opt("seed", 1);
    const run = (tasks, trials) => {
      const t = opt("trials", trials);
      console.log(`(${t} trials per cell, seed ${seed})\n`);
      return pool(url, tasks.map((task) => ({ ...task, trials: t, seed })));
    };
    await modes[mode]({ H, run, common, harmonic: opt("harmonic", 0) });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Run the tasks over a pool of workers; results in task order. */
async function pool(url, tasks) {
  const results = new Array(tasks.length);
  let next = 0;
  const size = Math.min(tasks.length, availableParallelism());
  await Promise.all(
    Array.from(
      { length: size },
      () =>
        new Promise((resolve, reject) => {
          const w = new Worker(new URL(import.meta.url), { workerData: url });
          const feed = () => {
            if (next < tasks.length) {
              w.postMessage({ i: next, ...tasks[next] });
              next++;
            } else {
              void w.terminate();
              resolve();
            }
          };
          w.on("message", ({ i, r }) => {
            results[i] = r;
            feed();
          });
          w.on("error", reject);
          feed();
        })
    )
  );
  return results;
}

const pct = (x) => (100 * x).toFixed(0);
const num = (x) => (Number.isFinite(x) ? x.toFixed(0) : "–");
const mean = (xs) => xs.reduce((a, x) => a + x, 0) / xs.length;
const name = (s, n) => (n ? `${STRING_NAMES[s]}+${n}` : `open ${STRING_NAMES[s]}`);
const row = (cells) => console.log(`| ${cells.join(" | ")} |`);
const head = (cells) => {
  row(cells);
  row(cells.map(() => "---"));
};

/** Constant force, constant acceleration, from silence. */
async function maps({ run }) {
  const forces = [1.2, 0.8, 0.55, 0.45, 0.3, 0.2, 0.12];
  const ratios = [0.5, 1, 2, 4, 8, 16, 32, 64];
  const notes = [0, 1, 2, 3].flatMap((s) => [0, 5, 12].map((n) => [s, n]));
  const tasks = notes.flatMap(([string, semis]) =>
    forces.flatMap((force) =>
      ratios.map((q) => ({
        setup: { string, semis, scenario: "cold" },
        drive: { kind: "guettler", accel: q * force, force },
      }))
    )
  );
  console.log("Clean % / median periods to clean, by force (rows) and acceleration ÷ force (columns)");
  const r = await run(tasks, 32);
  let i = 0;
  for (const [s, n] of notes) {
    console.log(`\n${name(s, n)}`);
    head(["force", ...ratios]);
    for (const f of forces) row([f, ...ratios.map(() => r[i++]).map((x) => `${pct(x.rate)} / ${num(x.medPeriods)}`)]);
  }
}

/** Separate the period from the bow's relative contact point (beta = bow-to-
 * bridge distance over the speaking length), which stopping changes together. */
async function beta({ run }) {
  const ratios = [1, 2, 4, 8, 16, 32];
  const cases = [
    [0, 0.88, "0.12"],
    [12, 0.94, "0.12"],
    [0, 0.76, "0.24"],
    [12, 0.88, "0.24"],
  ];
  const rows = [0, 1, 2, 3].flatMap((s) => cases.map(([n, pos, b]) => ({ s, n, pos, b })));
  const force = 0.45;
  const tasks = rows.flatMap(({ s, n, pos }) =>
    ratios.map((q) => ({
      setup: { string: s, semis: n, scenario: "cold", bowPos: pos },
      drive: { kind: "guettler", accel: q * force, force },
    }))
  );
  console.log(`Clean % / median ms at force ${force}, by acceleration ÷ force`);
  const r = await run(tasks, 60);
  let i = 0;
  head(["note", "beta", ...ratios]);
  for (const { s, n, b } of rows)
    row([name(s, n), b, ...ratios.map(() => r[i++]).map((x) => `${pct(x.rate)} / ${num(x.medMs)}`)]);
}

const cellsFor = (semis) =>
  [0, 1, 2, 3].flatMap((string) =>
    semis.flatMap((n) =>
      SCENARIOS.filter((sc) => n > 0 || sc !== "land").map((scenario) => ({ string, semis: n, scenario }))
    )
  );

/** The keyboard envelope's two numbers, worst / mean over the scenarios. */
async function envelope({ run, common }) {
  const ramps = [1, 2, 3, 4.5, 6, 8].map((k) => k / 30);
  const bites = [0.4, 0.8, 1.2, 1.6];
  const cells = cellsFor([0, 5, 12]);
  const tasks = cells.flatMap((c) =>
    bites.flatMap((bite) =>
      ramps.map((rampS) => ({ setup: { ...c, ...common }, drive: { kind: "key", attack: { rampS, bite } } }))
    )
  );
  console.log("Clean % in the worst scenario / median ms averaged over scenarios");
  const r = await run(tasks, 40);
  head(["note", "bite", ...ramps.map((x) => `${(1000 * x).toFixed(0)} ms`)]);
  for (const s of [0, 1, 2, 3])
    for (const n of [0, 5, 12])
      for (const bite of bites) {
        const at = (rampS) =>
          r.filter((_, i) => {
            const { setup, drive } = tasks[i];
            return setup.string === s && setup.semis === n && drive.attack.bite === bite && drive.attack.rampS === rampS;
          });
        row([
          name(s, n),
          bite,
          ...ramps.map(at).map((xs) => `${pct(Math.min(...xs.map((x) => x.rate)))} / ${num(mean(xs.map((x) => x.medMs)))}`),
        ]);
      }
}

/** Candidate envelopes over every string, pitch and scenario. */
async function compare({ H, run, common, harmonic }) {
  const candidates = {
    shipped: (c) => H.shippedAttack({ ...c, ...common }),
    "fixed 150 ms": () => H.FIXED_ATTACK,
    "40 periods": (c) => ({ rampS: 40 / H.pitchOf(c.string, c.semis), bite: 0.8 }),
    "66 periods": (c) => ({ rampS: 66 / H.pitchOf(c.string, c.semis), bite: 0.8 }),
  };
  const cells = harmonic
    ? cellsFor([12]).filter((c) => c.scenario !== "slur").map((c) => ({ ...c, harmonic }))
    : cellsFor([0, 2, 4, 5, 7, 12]);
  const names = Object.keys(candidates);
  const tasks = names.flatMap((k) =>
    cells.map((c) => ({ setup: { ...c, ...common }, drive: { kind: "key", attack: candidates[k](c) } }))
  );
  console.log(
    "right pitch % · clean % (worst cell) · median / p90 ms to clean (failures count as 800) · ms to within 6 dB"
  );
  const r = await run(tasks, 60);
  const summary = (k, keep) => {
    const base = names.indexOf(k) * cells.length;
    const xs = cells.map((c, i) => [c, r[base + i]]).filter(([c]) => keep(c)).map(([, x]) => x);
    const ms = (f) => mean(xs.map((x) => Math.min(800, f(x)))).toFixed(0);
    return (
      `${pct(mean(xs.map((x) => x.pitchRate)))} · ${pct(mean(xs.map((x) => x.rate)))} ` +
      `(${pct(Math.min(...xs.map((x) => x.rate)))}) · ${ms((x) => x.medMs)} / ${ms((x) => x.p90Ms)} · ${ms((x) => x.medLoudMs)}`
    );
  };
  const groups = [
    ["all", () => true],
    ...SCENARIOS.map((sc) => [sc, (c) => c.scenario === sc]),
    ...STRING_NAMES.map((n, s) => [`${n} string`, (c) => c.string === s]),
    ["open", (c) => c.semis === 0],
    ["stopped", (c) => c.semis > 0],
  ];
  head(["", ...names]);
  for (const [label, keep] of groups) row([label, ...names.map((k) => summary(k, keep))]);
}

if (isMainThread) await main();
else {
  const H = await import(workerData);
  parentPort.on("message", ({ i, setup, drive, trials, seed }) => {
    const d =
      drive.kind === "guettler"
        ? H.guettlerDrive(drive.accel, drive.force)
        : (setup.scenario === "slur" ? H.slurDrive : H.keyDrive)(drive.attack, setup.speed, setup.force);
    parentPort.postMessage({ i, r: H.measure(setup, d, trials, seed) });
  });
}
