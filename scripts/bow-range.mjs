/**
 * Which strokes speak: every string of both instruments, over bow speed, pressure and contact
 * point, for notes of several lengths, from rest and in a passage.
 *
 *   node scripts/bow-range.mjs grid [FILE]   # the whole range; about 12 minutes
 *   node scripts/bow-range.mjs try 0.6,0.4,0.83 1.4,2.5,0.92   # some strokes: speed, pressure, contact point
 *
 * --seeds=N sets how often each stroke is tried, --from=N the first noise seed. FILE keeps the
 * outcome of every trial, as JSON. What came of it: MODEL_NOTES "Dynamics".
 */
import { writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { Worker, isMainThread, parentPort } from "node:worker_threads";
import { fileURLToPath } from "node:url";
import { load, seededRandom } from "../e2e/recording-replay.mjs";

const { LENGTHS, WAYS, playStroke } = await load("reference/strokes.ts");

const SPEEDS = [0.35, 0.5, 0.7, 1, 1.4, 2];
const PRESSURES = [0.25, 0.4, 0.6, 1, 1.6, 2.5];
const CONTACTS = [0.8, 0.84, 0.88, 0.91, 0.94];
const SEMITONES = [0, 2, 5, 9];
const INSTRUMENTS = ["violin", "cello"];

const opt = (name, usual) => Number(process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1] ?? usual);

/** Each job with every seed, over all the processor's cores: the outcomes, in order. */
export async function playAll(jobs, seeds, from = 1) {
  const results = new Array(jobs.length);
  let next = 0;
  let done = 0;
  await Promise.all(
    Array.from({ length: Math.min(jobs.length, availableParallelism()) }, () =>
      new Promise((resolve, reject) => {
        const worker = new Worker(fileURLToPath(import.meta.url));
        const feed = () => {
          if (next < jobs.length) worker.postMessage({ i: next, job: jobs[next++], seeds, from });
          else void worker.terminate().then(resolve);
        };
        worker.on("message", ({ i, outcomes }) => {
          results[i] = outcomes;
          if (++done % 2000 === 0) console.error(`${done} of ${jobs.length}`);
          feed();
        });
        worker.on("error", reject);
        feed();
      }),
    ),
  );
  return results;
}

const notes = (instrument) => [0, 1, 2, 3].flatMap((string) => SEMITONES.map((semitone) => ({ instrument, string, semitone })));
const percent = (outcomes, l) => (100 * outcomes.filter((o) => !o.right[l]).length) / outcomes.length;

async function grid(file) {
  const seeds = opt("seeds", 2);
  const jobs = INSTRUMENTS.flatMap((instrument) =>
    notes(instrument).flatMap((note) =>
      WAYS.flatMap((way) =>
        CONTACTS.flatMap((contact) => PRESSURES.flatMap((pressure) => SPEEDS.map((speed) => ({ ...note, way, bow: { speed, pressure, contact } })))),
      ),
    ),
  );
  const results = await playAll(jobs, seeds, opt("from", 1));
  if (file) writeFileSync(file, JSON.stringify(jobs.map((job, i) => ({ ...job, outcomes: results[i] }))));
  for (const instrument of INSTRUMENTS) {
    for (const way of WAYS) {
      for (const length of [0.15, 0.3, 0.9]) {
        const l = LENGTHS.indexOf(length);
        console.log(`\n${instrument}, ${way}, notes of ${length} s: % not the note asked for, by pressure (rows) and speed\n`);
        for (const contact of CONTACTS) {
          console.log(`| contact ${contact} | ${SPEEDS.join(" | ")} |\n|---|${SPEEDS.map(() => "---|").join("")}`);
          for (const pressure of PRESSURES) {
            const cells = SPEEDS.map((speed) => {
              const all = jobs.flatMap((j, i) => (j.instrument === instrument && j.way === way && j.bow.contact === contact && j.bow.pressure === pressure && j.bow.speed === speed ? results[i] : []));
              return percent(all, l).toFixed(0);
            });
            console.log(`| ${pressure} | ${cells.join(" | ")} |`);
          }
          console.log("");
        }
      }
    }
  }
}

/** A few strokes, each on every note, with enough seeds to tell a few per cent apart. */
async function tryStrokes(bows) {
  const seeds = opt("seeds", 20);
  for (const instrument of INSTRUMENTS) {
    const jobs = bows.flatMap((bow) => WAYS.flatMap((way) => notes(instrument).map((note) => ({ ...note, way, bow }))));
    const results = await playAll(jobs, seeds, opt("from", 1));
    const usual = await playAll(notes(instrument).map((note) => ({ ...note, way: "rest", bow: { speed: 1, pressure: 1 } })), 2);
    console.log(`\n${instrument}: % not the note asked for, of ${seeds * notes(instrument).length} each, by length (s); then level, and 2-4 and 4-8 kHz against 250-1000 Hz, re the usual stroke (dB)\n`);
    console.log(`| speed, pressure, contact | ${WAYS.flatMap((w) => LENGTHS.map((l, i) => (i ? l : `${w} ${l}`))).join(" | ")} | level | 2-4k | 4-8k |`);
    console.log(`|---|${"---|".repeat(WAYS.length * LENGTHS.length + 3)}`);
    for (const bow of bows) {
      const of = (way) => jobs.flatMap((j, i) => (j.bow === bow && j.way === way ? [results[i]] : []));
      const cells = WAYS.flatMap((way) => LENGTHS.map((_, l) => percent(of(way).flat(), l).toFixed(1)));
      const mean = (read) => {
        const d = of("rest").flatMap((outcomes, i) => {
          const [a, b] = [outcomes, usual[i]].map((os) => os.filter((o) => o.bands).map(read).filter(Number.isFinite));
          return a.length && b.length ? [a.reduce((x, y) => x + y) / a.length - b.reduce((x, y) => x + y) / b.length] : [];
        });
        return (d.reduce((x, y) => x + y, 0) / d.length).toFixed(1);
      };
      console.log(`| ${[bow.speed, bow.pressure, bow.contact].join(", ")} | ${cells.join(" | ")} | ${mean((o) => o.level)} | ${mean((o) => o.bands[2] - o.bands[0])} | ${mean((o) => o.bands[3] - o.bands[0])} |`);
    }
  }
}

if (isMainThread) {
  const [mode = "grid", file] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  if (mode === "grid") await grid(file);
  else if (mode === "try") {
    await tryStrokes(process.argv.slice(3).filter((a) => !a.startsWith("--")).map((a) => {
      const [speed, pressure, contact = 0.88] = a.split(",").map(Number);
      return { speed, pressure, contact };
    }));
  } else throw new Error(`grid or try, not "${mode}"`);
} else {
  parentPort.on("message", ({ i, job, seeds, from }) => {
    const outcomes = Array.from({ length: seeds }, (_, k) => {
      const seed = from + k;
      Math.random = seededRandom(seed * 7919);
      const { sound, ...rest } = playStroke({ ...job, variant: seed, measured: job.way === "rest" && k < 2 });
      return { ...rest, ...(sound && { level: sound.level, bands: bands(sound) }) };
    });
    parentPort.postMessage({ i, outcomes });
  });
}

/** Level in 250-1000 Hz, 1-2, 2-4 and 4-8 kHz: the mean of the harmonics there (dB). */
function bands({ f0, harmonics }) {
  return [[250, 1000], [1000, 2000], [2000, 4000], [4000, 8000]].map(([lo, hi]) => {
    const h = harmonics.filter((_, k) => (k + 1) * f0 >= lo && (k + 1) * f0 < hi);
    return Number((h.reduce((a, b) => a + b, 0) / h.length).toFixed(2));
  });
}
