/**
 * Plays a real piece on the built app and records it: a longer, more musical
 * end-to-end test than smoke.mjs. Not part of CI. Run with:
 *
 *   npm run recording                     # the whole Allemanda, no repeats
 *   npm run recording -- --bars 1-4       # a quick look
 *   npm run recording -- --help
 *
 * How it stays honest: the built page is loaded unchanged, and plays the piece the
 * way it does for a listener. Its performer (src/pieces/perform.ts) runs the app's
 * player over the plan, and its worklet plays the resulting track. Only the browser
 * around them is substituted: AudioContext builds an OfflineAudioContext, so the
 * engine's graph renders faster than real time, and the frame loop is stopped.
 *
 * Math.random is seeded in the page and in the worklet, so a run repeats
 * exactly. The same track is then replayed through ViolinSim in Node: if the two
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
import { QUANTUM, RATE, load, replay, seededRandom } from "./recording-replay.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

const { values: args } = parseArgs({
  allowNegative: true,
  options: {
    score: { type: "string", default: "bwv1004-1-allemanda" },
    tempo: { type: "string" },
    bars: { type: "string" },
    repeats: { type: "boolean" },
    tuning: { type: "string" },
    articulation: { type: "string" },
    bow: { type: "string" },
    wrist: { type: "string" },
    together: { type: "string" },
    stress: { type: "string" },
    phrasing: { type: "string" },
    swell: { type: "string" },
    harmony: { type: "string" },
    even: { type: "string" },
    gentle: { type: "string" },
    shape: { type: "string" },
    draw: { type: "string" },
    crossings: { type: "string" },
    rolls: { type: "string" },
    slides: { type: "string" },
    ring: { type: "string" },
    seed: { type: "string", default: "1" },
    seeds: { type: "string", default: "1" },
    out: { type: "string" },
    log: { type: "string" },
    help: { type: "boolean", default: false },
  },
});
const { OUTPUTS } = await load("src/audio/dsp/body.ts");
const { TUNINGS, isTuning } = await load("src/intonation.ts");
const { LEAD_S, TAIL_S } = await load("src/pieces/perform.ts");
const { planPerformance } = await load("recording/plan.ts");
const { ARTICULATIONS, BOWS, STRESSES, WRISTS, isArticulation, isStress, isWrist } = await load("recording/bowing.ts");
if (args.help) {
  console.log(`npm run recording -- [options]
  --bars 5 | 1-4      only these bars
  --tempo 60          quarter notes a minute (default: the score's)
  --repeats           play the repeats, or --no-repeats (default: no, unless the score says so)
  --tuning NAME       how stopped notes are tuned (default: anchored-key):
${Object.entries(TUNINGS).map(([name, what]) => `                        ${name.padEnd(18)}${what}`).join("\n")}
  --articulation NAME how separate the bow strokes are (default: the score's, or held):
${Object.entries(ARTICULATIONS).map(([name, { what }]) => `                        ${name.padEnd(18)}${what}`).join("\n")}
  --stress NAME       how much the strong beats stand out (default: the score's, or plain):
${Object.entries(STRESSES).map(([name, { what }]) => `                        ${name.padEnd(18)}${what}`).join("\n")}
  --bow NAME          how the bow is shared out (default: the score's, or plain; expressive in baroque style):
${Object.entries(BOWS).map(([name, what]) => `                        ${name.padEnd(18)}${what}`).join("\n")}
  --wrist NAME        the same at every turn of the bow (default: loose in long joined strokes, stiff in quick ones):
${Object.entries(WRISTS).map(([name, what]) => `                        ${name.padEnd(18)}${what}`).join("\n")}
  --together pure     how two held notes are tuned: pure, the new one moved until
                      they agree, or fixed, each in its own place (default: pure)
  --draw 1            how freely the bow is drawn: more bow, each stroke in its place on the hair, light recoveries, emphasis that leans in (default: the score's, or 1; 0 for not at all)
  --crossings 1       how much passages of quick string crossings keep to two thirds along the bow (default: the score's, or 1; 0 for not at all)
  --rolls 1           how long the bow stays on a string that it rolls off under a slur: 1 for some 50 ms (default: the score's, or 1; 0 for not at all)
  --slides 0          how much is heard of the hand as it shifts (default: 1)
  --ring chord        which fingers stay down when the bow leaves their string: chord, all, or off (default: chord)
  --phrasing 1        how far each phrase flows on and settles (default: the score's, or 0)
  --swell 1           how far the music swells and fades with its tension (default: the score's, or 0)
  --even 0.8          how far the bow evens out notes that the instrument plays louder or softer (default: the score's, or 0.8; 0 for not at all)
  --gentle 1          how gently the bow lets in the notes that come out loud (default: the score's, or 1; 0 for not at all)
  --harmony 1         how much of that tension is from the harmony, if the score has it (default: the score's, or 0)
  --shape 1           how much each long bow opens out, fades going down and grows going up (default: the score's, or 1; 0 for even)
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
if (args.wrist && !isWrist(args.wrist)) throw new Error(`unknown wrist "${args.wrist}" (${Object.keys(WRISTS).join(", ")})`);
if (args.articulation && !isArticulation(args.articulation)) {
  throw new Error(`unknown articulation "${args.articulation}" (${Object.keys(ARTICULATIONS).join(", ")})`);
}
if (args.stress && !isStress(args.stress)) {
  throw new Error(`unknown stress "${args.stress}" (${Object.keys(STRESSES).join(", ")})`);
}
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
  bow: args.bow,
  wrist: args.wrist,
  together: args.together,
  stress: args.stress,
  phrasing: args.phrasing === undefined ? undefined : Number(args.phrasing),
  swell: args.swell === undefined ? undefined : Number(args.swell),
  even: args.even === undefined ? undefined : Number(args.even),
  gentle: args.gentle === undefined ? undefined : Number(args.gentle),
  harmony: args.harmony === undefined ? undefined : Number(args.harmony),
  shape: args.shape === undefined ? undefined : Number(args.shape),
  draw: args.draw === undefined ? undefined : Number(args.draw),
  crossings: args.crossings === undefined ? undefined : Number(args.crossings),
  rolls: args.rolls === undefined ? undefined : Number(args.rolls),
  slides: args.slides === undefined ? undefined : Number(args.slides),
  ring: args.ring,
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

/** Runs in the page before the app: swaps the browser's audio for an offline context. */
function substituteBrowser({ frames, rate, seedScript, instrument, output }) {
  (0, eval)(seedScript);
  window.requestAnimationFrame = () => 0; // the app's own frame loop never runs

  const rec = (window.__rec = { ctx: null });
  const NativeNode = window.AudioWorkletNode;
  window.AudioContext = function () {
    const ctx = new OfflineAudioContext(4, frames, rate);
    rec.ctx = ctx;
    // left and right as heard, plus the force on the bridge on a third channel and the body, both ears together, on a fourth
    const merger = ctx.createChannelMerger(4);
    merger.connect(ctx.destination);
    const speakers = ctx.createGain();
    speakers.channelCount = 2;
    speakers.channelCountMode = "explicit";
    const splitter = ctx.createChannelSplitter(2);
    speakers.connect(splitter);
    splitter.connect(merger, 0, 0);
    splitter.connect(merger, 1, 1);
    const convolver = ctx.createConvolver.bind(ctx);
    let made = 0; // the bodies come first, in the order of the outputs
    ctx.createConvolver = () => {
      const node = convolver();
      if (made++ === output) node.connect(merger, 0, 3);
      return node;
    };
    rec.dry = (node) => node.connect(merger, output, 2);
    Object.defineProperty(ctx, "destination", { value: speakers });
    const addModule = ctx.audioWorklet.addModule.bind(ctx.audioWorklet);
    ctx.audioWorklet.addModule = async (url) => {
      await addModule(URL.createObjectURL(new Blob([seedScript], { type: "text/javascript" })));
      return addModule(url);
    };
    return ctx;
  };
  window.AudioWorkletNode = class extends NativeNode {
    constructor(ctx, name, options) {
      // in hand from the start, so that no other instrument has used up any of the noise
      super(ctx, name, { ...options, processorOptions: { instrument } });
      rec.dry(this);
    }
  };
}

/** Has the app perform the plan, and renders it. */
async function perform({ actions, end, instrument, rate, quantum }) {
  const { engine, loadPieces } = window.__debug;
  const { ctx } = window.__rec;
  const { track, maxDrift, outOfBow } = (await loadPieces()).perform(actions, end, instrument);
  // while suspended, the message is sure to arrive before the next block
  void ctx.suspend(quantum / rate).then(async () => {
    engine.playTrack(track, quantum / rate);
    await ctx.resume();
  });
  const started = performance.now();
  const buffer = await ctx.startRendering();
  const ms = performance.now() - started;
  window.__out = [0, 1, 2, 3].map((c) => new Uint8Array(buffer.getChannelData(c).slice().buffer));
  return { ms, track, player: { maxDrift, outOfBow } };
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
    await page.addInitScript(substituteBrowser, { frames, rate: RATE, seedScript, instrument: plan.instrument, output: OUTPUTS.indexOf(plan.instrument) });
    await page.goto(server.resolvedUrls.local[0]);
    await page.waitForFunction(() => window.__debug !== undefined);
    await page.evaluate(() => window.__debug.engine.ensureStarted());
    const { ms, track, player } = await page.evaluate(perform, { actions: plan.actions, end: frames / RATE, instrument: plan.instrument, rate: RATE, quantum: QUANTUM });
    const block = (time) => Math.round((time * RATE) / QUANTUM);
    const messages = track.strings.map(({ time, ...string }) => ({ time, data: { type: "selectString", ...string } }));
    const log = {
      params: track.controls.map(({ time, name, value }) => ({ block: block(time), name, value: Math.fround(value) })),
      messages: messages.map(({ time, data }) => ({ block: block(time), data })),
      plucks: track.plucks.map(({ time, ...pluck }) => ({ block: block(time), ...pluck })),
    };
    const channels = [];
    const size = 3 * 2 ** 20;
    for (let channel = 0; channel < 4; channel++) {
      const bytes = Buffer.alloc(frames * 4);
      for (let from = 0; from < bytes.length; from += size) {
        Buffer.from(await page.evaluate(readChunk, { channel, from, size }), "base64").copy(bytes, from);
      }
      channels.push(new Float32Array(bytes.buffer, bytes.byteOffset, frames));
    }
    if (errors.length) throw new Error(`the page reported errors:\n${errors.join("\n")}`);
    return { player, log, sent: { params: track.controls, messages, plucks: track.plucks }, channels, renderMs: ms };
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
  const lines = [...sent.params, ...sent.messages, ...sent.plucks, player, { audio }].map((x) => JSON.stringify(x));
  await writeFile(path.resolve(args.log), lines.join("\n") + "\n");
}
const [left, right, force, body] = channels;
const inNode = await replay(log, seed, frames, plan.instrument);
let mismatch = 0;
for (let i = 0; i < frames; i++) mismatch = Math.max(mismatch, Math.abs(force[i] - inNode.force[i]));

let [error, all] = [0, 0];
for (let i = 0; i < frames; i++) {
  error += (body[i] - inNode.out[i]) ** 2;
  all += inNode.out[i] ** 2;
}
const bodyMismatchDb = 10 * Math.log10(error / all);

// options that differ from a plain run go in the name, so runs do not overwrite
const name = [
  args.score,
  args.bars && `bars${args.bars}`,
  args.repeats !== undefined && (args.repeats ? "repeats" : "no-repeats"),
  args.tempo && `tempo${args.tempo}`,
  args.tuning,
  args.articulation,
  args.bow,
  args.wrist,
  args.together,
  args.stress,
  args.phrasing && `phrasing${args.phrasing}`,
  args.swell && `swell${args.swell}`,
  args.harmony && `harmony${args.harmony}`,
  args.even && `even${args.even}`,
  args.gentle && `gentle${args.gentle}`,
  args.shape && `shape${args.shape}`,
  args.draw && `draw${args.draw}`,
  args.crossings && `crossings${args.crossings}`,
  args.rolls && `rolls${args.rolls}`,
  args.slides && `slides${args.slides}`,
  args.ring && `ring${args.ring}`,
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
  dry: inNode.out,
  bodyMismatchDb,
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
