/**
 * Compares tunings (src/intonation.ts) by measurement. Slow; not part of `npm
 * test`. Results and their reading are in MODEL_NOTES.md, "Intonation".
 *
 *   node scripts/intonation.mjs ring              # how much each stopped note rings the
 *                                                 # other three strings, by its exact tuning
 *   node scripts/intonation.mjs compare a.json .. # recordings of one piece in several
 *                                                 # tunings; the first is the reference
 *   node scripts/intonation.mjs ambiguous         # how many notes of the Allemanda could
 *                                                 # go in two places, and what is around them
 *
 * Make the recordings with, for each tuning and the same seeds,
 *   npm run recording -- --tuning NAME --seeds 20 --out NAME.wav
 */
import { readFile } from "node:fs/promises";
import { availableParallelism } from "node:os";
import path from "node:path";
import { isMainThread, parentPort, Worker } from "node:worker_threads";
import { load, seededRandom } from "../e2e/recording-replay.mjs";

const { TUNINGS, OPEN_FREQ, noteFrequency, candidates, COMMA_CENTS } = await load("src/intonation.ts");
const NAMES = Object.keys(TUNINGS);
const db = (x) => 20 * Math.log10(Math.max(x, 1e-9));
const mean = (v) => v.reduce((a, b) => a + b, 0) / v.length;
const error = (v) => Math.sqrt(v.reduce((a, b) => a + (b - mean(v)) ** 2, 0) / Math.max(1, v.length - 1) / v.length);
const row = (cells) => console.log(`| ${cells.join(" | ")} |`);
const signed = (x, digits = 1) => (x >= 0 ? "+" : "") + x.toFixed(digits);

const RATE = 48000;
const LOUD_FROM = 0.6; // seconds; the rest of a 1.4 s stroke is measured
const LENGTH = 1.4;

/** The other strings' vibration against the bowed one, in dB, for one long note. */
async function ringOf(string, freq, seed) {
  const { ViolinSim } = await load("src/audio/dsp/ViolinSim.ts");
  const { STRINGS, FINGER_RADIUS } = await load("src/instrument.ts");
  const original = Math.random;
  Math.random = seededRandom(seed);
  try {
    const sim = new ViolinSim(RATE, STRINGS.map((s) => s.spec), 2);
    sim.selectString(string);
    Object.assign(sim, { fingerOn: true, fingerPressure: 1, fingerPosition: 1 - OPEN_FREQ[string] / freq - FINGER_RADIUS });
    Object.assign(sim, { bowOn: true, bowPosition: 0.88 });
    const out = new Float32Array(128);
    const sums = STRINGS.map(() => ({ n: 0, x: 0, xx: 0 }));
    const process = sim.output.process.bind(sim.output);
    let at = 0;
    sim.output.process = (force) => {
      if (at++ >= LOUD_FROM * RATE) {
        sums.forEach((s, k) => {
          const v = sim.strings[k].bridgeForce;
          s.n++;
          s.x += v;
          s.xx += v * v;
        });
      }
      return process(force);
    };
    for (let b = 0; b < (LENGTH * RATE) / 128; b++) {
      const t = (b * 128) / RATE;
      sim.bowVelocity = 0.32 * Math.min(1, t / 0.15); // the app's stroke, simplified
      sim.bowForce = 0.45 * (1 + 0.8 * Math.max(0, 1 - t / 0.25));
      sim.process(out);
    }
    const level = sums.map((s) => Math.sqrt(Math.max(0, s.xx / s.n - (s.x / s.n) ** 2)));
    return level.map((l) => l / level[string]);
  } finally {
    Math.random = original;
  }
}

const STEPS = Array.from({ length: 13 }, (_, i) => (i - 6) * 5.38);

/** One written note: how it rings at each step, and at each tuning's own pitch. */
async function ringNote([string, name]) {
  const seeds = [1, 2, 3];
  const { parsePitch } = await load("recording/score.ts");
  const measure = async (string, freq) => {
    const levels = await Promise.all(seeds.map((s) => ringOf(string, freq, s)));
    return levels[0].map((_, k) => (k === string ? -Infinity : db(Math.sqrt(mean(levels.map((l) => l[k] ** 2))))));
  };
  const p = parsePitch(name);
  const base = noteFrequency(p, "pythagorean");
  const steps = [];
  for (const c of STEPS) steps.push(await measure(string, base * 2 ** (c / 1200)));
  const tunings = [];
  for (const t of NAMES) tunings.push(await measure(string, noteFrequency(p, t, { string, tonic: "D", mode: "minor" })));
  return { name: `${name} on ${"GDAE"[string]}`, steps, tunings };
}

async function ring() {
  const notes = [
    [0, "Bb3"], [0, "B3"], [0, "C4"], [0, "C#4"],
    [1, "Eb4"], [1, "E4"], [1, "F4"], [1, "F#4"], [1, "G4"], [1, "G#4"], [1, "A4"],
    [2, "Bb4"], [2, "B4"], [2, "C5"], [2, "C#5"], [2, "D5"],
    [3, "F5"], [3, "F#5"], [3, "G5"], [3, "G#5"], [3, "A5"],
  ];
  const results = [];
  let next = 0;
  const work = () =>
    new Promise((resolve, reject) => {
      const worker = new Worker(new URL(import.meta.url));
      let mine;
      const give = () => {
        mine = next++;
        if (mine < notes.length) worker.postMessage(notes[mine]);
        else void worker.terminate().then(resolve);
      };
      worker.on("message", (result) => {
        results[mine] = result;
        give();
      });
      worker.on("error", reject);
      give();
    });
  await Promise.all(Array.from({ length: Math.min(8, availableParallelism()) }, work));

  const total = (levels) => 10 * Math.log10(levels.reduce((a, l) => a + 10 ** (l / 10), 0));
  console.log("Other strings against the bowed one, dB, by cents from the Pythagorean pitch:\n");
  row(["note", ...STEPS.map((c) => signed(c, 0))]);
  row(["---", ...STEPS.map(() => "---")]);
  for (const r of results) row([r.name, ...r.steps.map((l) => total(l).toFixed(0))]);
  console.log("\nThe same at each tuning's own pitch, with the string that rings most:\n");
  row(["note", ...NAMES]);
  row(["---", ...NAMES.map(() => "---")]);
  for (const r of results) {
    row([r.name, ...r.tunings.map((l) => `${total(l).toFixed(0)} ${"GDAE"[l.indexOf(Math.max(...l))]}`)]);
  }
}

async function compare(files) {
  const sets = await Promise.all(
    files.map(async (f) => ({ name: path.basename(f, ".json"), ...JSON.parse(await readFile(f, "utf8")) }))
  );
  const [ref] = sets;
  const judged = ref.results.map((r, i) => ({ ...r, i })).filter((r) => !r.rolled);
  const of = (set, key) => judged.map(({ i }) => set.runs.map((r) => r[key][i]).filter((x) => x !== null));
  console.log(`${judged.length} judged notes, ${ref.runs.length} seeds each\n`);
  row(["tuning", "failed notes a run", "typical error, cents", "95% within", "ringing, median dB", `ringing against ${ref.name}, mean dB`]);
  row(["---", "---", "---", "---", "---", "---"]);
  const refRing = of(ref, "ringing");
  for (const set of sets) {
    const errors = of(set, "cents").flat().map(Math.abs).sort((a, b) => a - b);
    const rings = of(set, "ringing");
    const flat = rings.flat().sort((a, b) => a - b);
    const diff = rings.map((r, k) => mean(r) - mean(refRing[k]));
    const failed = set.runs.map((r) => r.failed.length);
    row([
      set.name,
      `${mean(failed).toFixed(1)} +- ${failed.length > 1 ? error(failed).toFixed(1) : "-"}`,
      errors[errors.length >> 1].toFixed(1),
      errors[Math.floor(0.95 * errors.length)].toFixed(1),
      flat[flat.length >> 1].toFixed(1),
      `${signed(mean(diff))} +- ${error(diff).toFixed(1)}`,
    ]);
  }

  // the same written note on the same string, in every tuning
  const groups = new Map();
  judged.forEach((r, k) => {
    const id = `${r.name} on ${r.string}${r.open ? " (open)" : ""}`;
    groups.set(id, [...(groups.get(id) ?? []), k]);
  });
  const common = [...groups].filter(([, ks]) => ks.length >= 5).sort((a, b) => ref.results[judged[a[1][0]].i].freq - ref.results[judged[b[1][0]].i].freq);
  console.log(`\nCents aimed at, against ${ref.name}, then ringing in dB (median over notes and seeds):\n`);
  row(["note", "times", ...sets.map((s) => s.name)]);
  row(["---", "---", ...sets.map(() => "---")]);
  for (const [id, ks] of common) {
    row([id, ks.length, ...sets.map((set) => {
      const { i } = judged[ks[0]];
      const aim = 1200 * Math.log2(set.results[i].freq / ref.results[i].freq);
      const all = of(set, "ringing");
      const v = ks.flatMap((k) => all[k]).sort((a, b) => a - b);
      return `${signed(aim, 0)}c ${v[v.length >> 1].toFixed(0)}`;
    })]);
  }

  // achieved, not aimed: how far apart two tunings really come out on a note
  console.log(`\nDifference achieved against ${ref.name}, minus the difference aimed at, cents:\n`);
  for (const set of sets.slice(1)) {
    const a = of(set, "cents").map((v) => (v.length ? mean(v) : NaN));
    const b = of(ref, "cents").map((v) => (v.length ? mean(v) : NaN));
    const d = a.map((x, k) => x - b[k]).filter(Number.isFinite);
    const sd = error(d) * Math.sqrt(d.length);
    console.log(`  ${set.name}: mean ${signed(mean(d))}, spread between notes ${sd.toFixed(1)}`);
  }
  const spreads = of(ref, "cents").filter((v) => v.length > 2).map((v) => error(v) * Math.sqrt(v.length)).sort((a, b) => a - b);
  const typical = spreads.length ? spreads[spreads.length >> 1].toFixed(1) : "- (needs three seeds or more)";
  console.log(`  one note from seed to seed: typical spread ${typical}`);
}

/** B and C are the notes with two pure places that no open string's octave
 * settles. Which would their neighbours want? */
async function ambiguous() {
  const { parseScore, parsePitch } = await load("recording/score.ts");
  const { planPerformance } = await load("recording/plan.ts");
  const score = parseScore(await readFile(new URL("../recording/scores/bwv1004-1-allemanda.txt", import.meta.url), "utf8"));
  const { notes } = planPerformance(score);
  const letters = notes.map((n) => n.name.replace(/\d/, ""));
  const mine = notes.flatMap((n, i) => {
    const options = candidates(parsePitch(n.name));
    return /^[BC]$/.test(letters[i]) ? [{ n, i, options }] : [];
  });
  console.log(`${mine.length} of ${notes.length} notes have two places, ${COMMA_CENTS.toFixed(1)} cents apart`);
  const windows = {
    "same beat": (a, b) => a.bar === b.bar && Math.floor(a.beat) === Math.floor(b.beat),
    "same half bar": (a, b) => a.bar === b.bar && Math.floor((a.beat - 1) / 2) === Math.floor((b.beat - 1) / 2),
    "the last 0.5 s": (a, b) => b.start < a.start && b.end > a.start - 0.5,
  };
  for (const [name, near] of Object.entries(windows)) {
    const count = { first: 0, second: 0, both: 0, neither: 0 };
    const picks = mine.map(({ n, i, options }) => {
      const wants = options.map((o) => notes.some((m, k) => k !== i && near(n, m) && o.strings.includes("GDAE".indexOf(letters[k]))));
      const pick = wants[0] && wants[1] ? "both" : wants[0] ? "first" : wants[1] ? "second" : "neither";
      count[pick]++;
      return pick;
    });
    // the same note again within two seconds, wanting the other place
    const moves = mine.filter(({ n, i }, k) => {
      const j = mine.findIndex((m, q) => q > k && letters[m.i] === letters[i] && m.n.start - n.start < 2);
      return j > 0 && [picks[k], picks[j]].sort().join() === "first,second";
    });
    console.log(`  ${name}: ${count.first} want the default, ${count.second} the other, ${count.both} are pulled both ways, ${count.neither} neither; ${moves.length} would move when the note comes back`);
  }
}

const [mode, ...rest] = process.argv.slice(2);
if (!isMainThread) parentPort.on("message", async (note) => parentPort.postMessage(await ringNote(note)));
else if (mode === "ring") await ring();
else if (mode === "compare" && rest.length > 1) await compare(rest);
else if (mode === "ambiguous") await ambiguous();
else throw new Error("use: ring, ambiguous, or compare first.json second.json ...");
