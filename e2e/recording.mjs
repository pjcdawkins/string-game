/**
 * Plays a real piece on the built app and records it: a longer, more musical
 * end-to-end test than smoke.mjs. Not part of CI. Run with:
 *
 *   npm run recording                     # the whole Allemanda, no repeats
 *   npm run recording -- --bars 1-4       # a quick look
 *   npm run recording -- --help
 *
 * How it stays honest: the built page is loaded unchanged, and its own
 * player (attacks, bites, finger landing) and audio graph (worklet, limiter,
 * reverb) do the playing. Only the browser around them is substituted:
 *
 *  1. AudioContext builds an OfflineAudioContext, so the engine's graph renders
 *     faster than real time;
 *  2. the page's frame loop is stopped and `player.update()` is called on a
 *     virtual 30 fps clock, with a frame placed on every note, while the
 *     values it writes to the worklet's parameters are logged;
 *  3. that log is laid out as parameter automation and rendered.
 *
 * Math.random is seeded in the page and in the worklet, so a run repeats
 * exactly. The same log is then replayed through ViolinSim in Node: if the two
 * signals agree, every control change landed on its intended sample.
 */
import { chromium } from "playwright";
import { preview } from "vite";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { parseArgs } from "node:util";
import { Worker } from "node:worker_threads";
import { availableParallelism } from "node:os";
import path from "node:path";
import { QUANTUM, RATE, load, outputCeiling, replay, seededRandom } from "./recording-replay.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

const LEAD_S = 0.2; // silence before the first note
const TAIL_S = 3; // the last note's ring

const { values: args } = parseArgs({
  options: {
    score: { type: "string", default: "bwv1004-1-allemanda" },
    tempo: { type: "string" },
    bars: { type: "string" },
    repeats: { type: "boolean", default: false },
    tuning: { type: "string" },
    articulation: { type: "string" },
    chords: { type: "string" },
    together: { type: "string" },
    stress: { type: "string" },
    seed: { type: "string", default: "1" },
    seeds: { type: "string", default: "1" },
    out: { type: "string" },
    log: { type: "string" },
    help: { type: "boolean", default: false },
  },
});
const { TUNINGS, isTuning } = await load("src/intonation.ts");
const { ARTICULATIONS, STRESSES, isArticulation, isStress, planPerformance } = await load("recording/plan.ts");
if (args.help) {
  console.log(`npm run recording -- [options]
  --bars 5 | 1-4      only these bars
  --tempo 60          quarter notes a minute (default: the score's)
  --repeats           play the repeats
  --tuning NAME       how stopped notes are tuned (default: anchored-key):
${Object.entries(TUNINGS).map(([name, what]) => `                        ${name.padEnd(18)}${what}`).join("\n")}
  --articulation NAME how separate the bow strokes are (default: the score's, or held):
${Object.entries(ARTICULATIONS).map(([name, { what }]) => `                        ${name.padEnd(18)}${what}`).join("\n")}
  --stress NAME       how much the strong beats stand out (default: the score's, or plain):
${Object.entries(STRESSES).map(([name, { what }]) => `                        ${name.padEnd(18)}${what}`).join("\n")}
  --chords held       double stops, two strings at a time; or broken, one string
                      at a time (default: the score's chords: line, or broken)
  --together pure     how two held notes are tuned: pure, the new one moved until
                      they agree, or fixed, each in its own place (default: pure)
  --seed 1            bow-noise seed; the same seed gives the same recording
  --seeds 20          judge this many seeds, from --seed up: the first is played in the
                      browser, the rest replay its controls in Node (no WAV)
  --score NAME        a file in recording/scores (default: bwv1004-1-allemanda)
  --out FILE          output .wav (default: recordings/<score>-<options>-<branch>.wav)
  --log FILE          also save every control sent to the worklet and a hash of the audio:
                      a change that leaves the playing alone gives an identical file`);
  process.exit(0);
}
const number = (name, text) => {
  const n = Number(text);
  if (!(n > 0)) throw new Error(`--${name} needs a positive number, not "${text}"`);
  return n;
};
if (args.tuning && !isTuning(args.tuning)) throw new Error(`unknown tuning "${args.tuning}" (${Object.keys(TUNINGS).join(", ")})`);
if (args.articulation && !isArticulation(args.articulation)) {
  throw new Error(`unknown articulation "${args.articulation}" (${Object.keys(ARTICULATIONS).join(", ")})`);
}
if (args.stress && !isStress(args.stress)) {
  throw new Error(`unknown stress "${args.stress}" (${Object.keys(STRESSES).join(", ")})`);
}
if (args.chords && !["held", "broken"].includes(args.chords)) throw new Error("--chords is held or broken");
if (args.together && !["fixed", "pure"].includes(args.together)) throw new Error("--together is fixed or pure");
let bars;
if (args.bars) {
  const m = /^(\d+)(?:-(\d+))?$/.exec(args.bars);
  if (!m) throw new Error(`--bars needs a bar or a range such as 1-4, not "${args.bars}"`);
  bars = [Number(m[1]), Number(m[2] ?? m[1])];
}
const seed = number("seed", args.seed);
const seeds = number("seeds", args.seeds);
if (!Number.isInteger(seeds)) throw new Error("--seeds needs a whole number");

// --- plan ------------------------------------------------------------------

const { parseScore, validateScore } = await load("recording/score.ts");
const { judgeRun, report, reportSeeds } = await load("recording/report.ts");
const score = parseScore(await readFile(path.join(root, "recording/scores", `${args.score}.txt`), "utf8"));
const problems = validateScore(score);
if (problems.length) throw new Error(`bad score:\n${problems.join("\n")}`);
const plan = planPerformance(score, {
  tempo: args.tempo ? number("tempo", args.tempo) : undefined,
  repeats: args.repeats,
  tuning: args.tuning,
  articulation: args.articulation,
  chords: args.chords,
  together: args.together,
  stress: args.stress,
  bars,
});
for (const n of plan.notes) {
  n.start += LEAD_S;
  n.end += LEAD_S;
}
for (const a of plan.actions) a.time += LEAD_S;
const frames = Math.ceil(((LEAD_S + plan.duration + TAIL_S) * RATE) / QUANTUM) * QUANTUM;

// --- play and render in the browser ----------------------------------------

const seedScript = `Math.random = (${seededRandom})(${seed});`;

/** Runs in the page before the app: swaps the browser's audio for an offline
 * context and logs what the app sends to its worklet. */
function substituteBrowser({ frames, rate, seedScript }) {
  (0, eval)(seedScript);
  // perform() calls player.update() itself; the app's own frame loop never runs
  window.requestAnimationFrame = () => 0;

  const rec = (window.__rec = { now: 0, params: [], messages: [], ctx: null, node: null });
  const NativeNode = window.AudioWorkletNode;
  window.AudioContext = function () {
    const ctx = new OfflineAudioContext(3, frames, rate);
    rec.ctx = ctx;
    // left and right as heard, plus the dry instrument on a third channel
    const merger = ctx.createChannelMerger(3);
    merger.connect(ctx.destination);
    const speakers = ctx.createGain();
    speakers.channelCount = 2;
    speakers.channelCountMode = "explicit";
    const splitter = ctx.createChannelSplitter(2);
    speakers.connect(splitter);
    splitter.connect(merger, 0, 0);
    splitter.connect(merger, 1, 1);
    rec.dry = (node) => node.connect(merger, 0, 2);
    Object.defineProperty(ctx, "destination", { value: speakers });
    const addModule = ctx.audioWorklet.addModule.bind(ctx.audioWorklet);
    ctx.audioWorklet.addModule = async (url) => {
      await addModule(URL.createObjectURL(new Blob([seedScript], { type: "text/javascript" })));
      return addModule(url);
    };
    return ctx;
  };
  window.AudioWorkletNode = class extends NativeNode {
    constructor(...a) {
      super(...a);
      rec.node = this;
      rec.dry(this);
      const last = new Map();
      this.logged = {
        get: (name) => ({
          set value(v) {
            if (last.get(name) === v) return;
            last.set(name, v);
            rec.params.push({ time: rec.now, name, value: v });
          },
        }),
      };
      this.loggedPort = {
        postMessage: (data) => rec.messages.push({ time: rec.now, data }),
      };
    }
    get parameters() {
      return this.logged;
    }
    get port() {
      return this.loggedPort;
    }
    get realParameters() {
      return super.parameters;
    }
    get realPort() {
      return super.port;
    }
  };
}

/** Has the app's own player play the plan, on a virtual clock. */
async function perform({ actions, end }) {
  const { state, engine, player, FINGER_RADIUS } = window.__debug;
  const rec = window.__rec;
  state.tool = "bow";
  state.leftMode = "press";
  let maxDrift = 0;
  let outOfBow = 0;

  const apply = async (a) => {
    if (a.string !== undefined) {
      player.selectString(a.string);
      await engine.ensureStarted(); // which its message waits for: log it at this time
    }
    // with a new stroke, or alone for a p or f under a slur
    if (a.speed !== undefined) state.autoBowSpeed = a.speed;
    if (a.force !== undefined) state.bowForce = a.force;
    if (a.hold) {
      const [low, high] = a.hold.map(({ string, stop }) => ({ string, position: stop ? stop - FINGER_RADIUS : null }));
      player.doubleStop(low, high, a.ready);
      await engine.ensureStarted();
    }
    if (a.bow !== undefined) {
      if (a.bow === player.bowDir) {
        // the same direction again: lift for an instant, so it is a new stroke
        player.bowDir = 0;
        player.update(0);
      }
      player.bowDir = a.bow;
      if (a.bow !== 0) {
        // check each stroke's travel on its own, then put the bow where the plan
        // has it: small differences would otherwise add up over the piece
        if (!a.retake) maxDrift = Math.max(maxDrift, Math.abs(player.bowX - a.bowX));
        player.bowX = a.bowX;
      }
    }
    if (a.stop !== undefined) {
      if (a.stop === 0) player.liftFinger();
      else player.stopFinger(a.stop - FINGER_RADIUS);
    }
    if (a.contact !== undefined) player.bowPos = a.contact;
  };

  let t = 0;
  for (const a of [...actions, { time: end }]) {
    const gap = a.time - t;
    const steps = Math.max(1, Math.ceil(gap * 30 - 1e-6));
    for (let i = 1; i <= steps; i++) {
      rec.now = t + (gap * i) / steps;
      if (i === steps) await apply(a);
      player.update(gap / steps);
      if (Math.abs(player.bowX) >= 1.199) outOfBow++;
    }
    t = a.time;
  }
  return { maxDrift, outOfBow };
}

/** Lays the log out on the real worklet node and renders it. */
async function render({ rate, quantum }) {
  const { ctx, node, params, messages } = window.__rec;
  const block = (time) => Math.round((time * rate) / quantum);
  const log = { params: [], messages: [] };
  for (const { time, name, value } of params) {
    const p = node.realParameters.get(name);
    // half a sample early, so rounding cannot push it into the next block
    p.setValueAtTime(value, Math.max(0, (block(time) * quantum - 0.5) / rate));
    log.params.push({ block: block(time), name, value: Math.fround(value) });
  }
  const byBlock = new Map();
  for (const { time, data } of messages) {
    const b = block(time);
    log.messages.push({ block: b, data });
    if (b === 0) node.realPort.postMessage(data);
    else byBlock.set(b, [...(byBlock.get(b) ?? []), data]);
  }
  for (const [b, list] of byBlock) {
    void ctx.suspend((b * quantum) / rate).then(async () => {
      for (const data of list) node.realPort.postMessage(data);
      await ctx.resume();
    });
  }
  const started = performance.now();
  const buffer = await ctx.startRendering();
  const ms = performance.now() - started;
  window.__out = [0, 1, 2].map((c) => new Uint8Array(buffer.getChannelData(c).slice().buffer));
  return { ms, log };
}

/** One piece of a rendered channel as base64 (page.evaluate carries JSON). */
function readChunk({ channel, from, size }) {
  const bytes = window.__out[channel].subarray(from, from + size);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

async function record() {
  const server = await preview({ root, logLevel: "error", preview: { port: 5199, strictPort: false } });
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH, // unset = Playwright's own browser
    args: ["--mute-audio"],
  });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    await page.addInitScript(substituteBrowser, { frames, rate: RATE, seedScript });
    await page.goto(server.resolvedUrls.local[0]);
    await page.waitForFunction(() => window.__debug !== undefined);
    await page.evaluate(() => window.__debug.engine.ensureStarted());
    const player = await page.evaluate(perform, { actions: plan.actions, end: frames / RATE });
    const { ms, log } = await page.evaluate(render, { rate: RATE, quantum: QUANTUM });
    const channels = [];
    const size = 3 * 2 ** 20;
    for (let channel = 0; channel < 3; channel++) {
      const bytes = Buffer.alloc(frames * 4);
      for (let from = 0; from < bytes.length; from += size) {
        Buffer.from(await page.evaluate(readChunk, { channel, from, size }), "base64").copy(bytes, from);
      }
      channels.push(new Float32Array(bytes.buffer, bytes.byteOffset, frames));
    }
    if (errors.length) throw new Error(`the page reported errors:\n${errors.join("\n")}`);
    const sent = await page.evaluate(() => ({ params: window.__rec.params, messages: window.__rec.messages }));
    return { player, log, sent, channels, renderMs: ms };
  } finally {
    await browser.close();
    await server.close();
  }
}

// --- more noise seeds -------------------------------------------------------

/** Judge seeds in worker threads. What the hands do does not depend on the
 * noise, so the one control log serves them all. */
async function judgeSeeds(list, log) {
  const queue = [...list];
  const runs = [];
  // a full-length replay holds a few hundred MB, so not one per core on a big machine
  const count = Math.min(list.length, 4, Math.max(1, availableParallelism() - 1));
  const work = () =>
    new Promise((resolve, reject) => {
      const worker = new Worker(new URL("./recording-replay.mjs", import.meta.url), {
        workerData: { recordingSeeds: true, log, plan, frames },
      });
      const next = () => {
        if (queue.length) worker.postMessage(queue.shift());
        else void worker.terminate().then(resolve);
      };
      worker.on("message", (run) => {
        runs.push(run);
        next();
      });
      worker.on("error", reject);
      next();
    });
  await Promise.all(Array.from({ length: count }, work));
  return runs.sort((a, b) => a.seed - b.seed);
}

// --- write and report ------------------------------------------------------

function wav(channels, rate) {
  const n = channels[0].length;
  const b = Buffer.alloc(44 + n * channels.length * 2);
  b.write("RIFF", 0);
  b.writeUInt32LE(b.length - 8, 4);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(channels.length, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * channels.length * 2, 28);
  b.writeUInt16LE(channels.length * 2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(b.length - 44, 40);
  let at = 44;
  for (let i = 0; i < n; i++) {
    for (const c of channels) {
      const v = Number.isFinite(c[i]) ? Math.max(-1, Math.min(1, c[i])) : 0;
      b.writeInt16LE(Math.round(v * 32767), at);
      at += 2;
    }
  }
  return b;
}

const git = (...a) => {
  try {
    return execFileSync("git", ["-C", root, ...a], { encoding: "utf8" }).trim();
  } catch {
    return "";
  }
};
const branch = git("rev-parse", "--abbrev-ref", "HEAD").replace(/[^\w.-]+/g, "-") || "local";

const { player, log, sent, channels, renderMs } = await record();
if (args.log) {
  const audio = channels.map((c) => createHash("sha256").update(c).digest("hex"));
  const lines = [...sent.params, ...sent.messages, player, { audio }].map((x) => JSON.stringify(x));
  await writeFile(path.resolve(args.log), lines.join("\n") + "\n");
}
const [left, right, dry] = channels;
const inNode = await replay(log, seed, frames);
let mismatch = 0;
for (let i = 0; i < frames; i++) mismatch = Math.max(mismatch, Math.abs(dry[i] - inNode.out[i]));

// options that differ from a plain run go in the name, so runs do not overwrite
const name = [
  args.score,
  args.bars && `bars${args.bars}`,
  args.repeats && "repeats",
  args.tempo && `tempo${args.tempo}`,
  args.tuning,
  args.articulation,
  args.chords,
  args.together,
  args.stress,
  seed !== 1 && `seed${seed}`,
  seeds !== 1 && `seeds${seeds}`,
  branch,
]
  .filter(Boolean)
  .join("-");
const out = path.resolve(args.out ?? path.join(root, "recordings", `${name}.wav`));
await mkdir(path.dirname(out), { recursive: true });
await writeFile(out, wav([left, right], RATE));

const recording = {
  title: score.meta.title,
  revision: `${branch} ${git("rev-parse", "--short", "HEAD")}${git("status", "--porcelain", "src") ? " + local changes to src" : ""}`,
  plan,
  log,
  player,
  mismatch,
  mix: [left, right],
  dry,
  ceiling: await outputCeiling(),
  bowed: inNode.bowed,
  ringing: inNode.ringing,
  strings: inNode.strings,
  rate: RATE,
  quantum: QUANTUM,
  renderMs,
};
const { text, faults, results } = report(recording);
console.log(text);
const runs = [{ seed, ...judgeRun(recording) }];
if (seeds > 1) {
  runs.push(...(await judgeSeeds(Array.from({ length: seeds - 1 }, (_, i) => seed + 1 + i), log)));
  console.log(`\n${reportSeeds(plan, runs)}`);
}
await writeFile(out.replace(/\.wav$/, "") + ".json", JSON.stringify({ faults, results, runs }, null, 1));
console.log(`\nRecording: ${out}`);
process.exitCode = faults.length || runs.some((run) => run.failed.length || run.stray) ? 1 : 0;
