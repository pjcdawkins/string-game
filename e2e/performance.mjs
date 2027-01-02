/**
 * What a long piece costs, and whether playing leaks memory. Not part of CI.
 *
 *   npm run performance                    # the Caprice: about a minute
 *   npm run performance -- --whole         # also play it all, in real time
 *   npm run performance -- --score bwv1004-4-giga --cycles 40
 *
 * It uses the built app in Chromium as it is, with the garbage collector run before each
 * reading of the heap. The violin model is timed in Node, one audio block at a time: the
 * browser's audio thread cannot be timed from outside. Times are this machine's.
 */
import { chromium } from "playwright";
import { preview } from "vite";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import path from "node:path";
import { QUANTUM, RATE, load } from "./recording-replay.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const { values: args } = parseArgs({
  options: {
    score: { type: "string", default: "paganini-op1-24" },
    cycles: { type: "string", default: "20" },
    whole: { type: "boolean", default: false },
  },
});
const cycles = Number(args.cycles);
if (!(cycles >= 4)) throw new Error("--cycles needs at least 4");
const text = await readFile(path.join(root, "recording/scores", `${args.score}.txt`), "utf8");
const MB = 2 ** 20;
const mb = (bytes) => `${(bytes / MB).toFixed(1)} MB`;
const at = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];

// --- the violin model, block by block ---------------------------------------

async function timeModel() {
  const { ViolinSim } = await load("src/audio/dsp/ViolinSim.ts");
  const { STRINGS } = await load("src/instrument.ts");
  const { TrackReader, packTrack } = await load("src/audio/track.ts");
  const { planPerformance } = await load("recording/plan.ts");
  const { parseScore } = await load("recording/score.ts");
  const { perform } = await load("src/pieces/perform.ts");
  const plan = planPerformance(parseScore(text));
  const { track } = perform(plan.actions, plan.duration + 3);
  const sim = new ViolinSim(RATE, STRINGS.map((s) => s.spec), 2);
  const reader = new TrackReader(packTrack(track), 0, RATE / QUANTUM);
  const out = new Float32Array(QUANTUM);
  const select = (...strings) => sim.selectString(...strings);
  const apply = () => {
    for (const [name, [value]] of Object.entries(reader.controls)) sim[name] = typeof sim[name] === "boolean" ? value > 0.5 : value;
  };
  const pluck = ({ position, force, contactWidth, angle, at }) => {
    apply();
    sim.bowPosition = position;
    sim.pluck(force, contactWidth, angle, at);
  };
  const times = [];
  for (let going = true; going; ) {
    const started = performance.now();
    going = reader.advance(select, pluck);
    apply();
    sim.process(out);
    times.push(performance.now() - started);
  }
  const budget = (QUANTUM / RATE) * 1000;
  const quarter = Math.floor(times.length / 4);
  const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
  const share = (ms) => `${((100 * ms) / budget).toFixed(1)}%`;
  const parts = [0, 1, 2, 3].map((i) => share(mean(times.slice(i * quarter, (i + 1) * quarter))));
  const sorted = [...times].sort((a, b) => a - b);
  console.log(`Violin model, share of the ${budget.toFixed(2)} ms each audio block has: mean ${share(mean(times))}, 99% within ${share(at(sorted, 0.99))}, worst ${share(at(sorted, 1))}`);
  console.log(`  by quarter of the piece: ${parts.join(", ")}`);
  console.log(`  blocks over budget: ${times.filter((t) => t > budget).length} of ${times.length}`);
  const bytes = track.controls.length * (8 + 1 + 4);
  console.log(`Track: ${track.controls.length} control changes, ${track.plucks.length} plucks, ${mb(bytes)} packed`);
}

// --- the app -----------------------------------------------------------------

/** Press Listen, and see how long the page goes without answering until every length shows. */
const openList = (page) =>
  page.evaluate(async () => {
    const started = performance.now();
    let last = started;
    let longest = 0;
    const { port1, port2 } = new MessageChannel();
    const tick = () => new Promise((resolve) => {
      port1.onmessage = resolve;
      port2.postMessage(0);
    });
    document.querySelector("#listenBtn").click();
    for (let done = false; !done; ) {
      await tick();
      const now = performance.now();
      longest = Math.max(longest, now - last);
      last = now;
      const lengths = [...document.querySelectorAll(".piece-length")];
      done = lengths.length > 0 && lengths.every((el) => el.textContent);
      if (now - started > 30000) throw new Error("the lengths never came");
    }
    document.querySelector("#pieces").close();
    port1.close();
    return { took: last - started, longest };
  });

async function timeApp() {
  const server = await preview({ root, logLevel: "error", preview: { port: 5199, strictPort: false } });
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
    args: ["--mute-audio", "--autoplay-policy=no-user-gesture-required"],
  });
  let leaks;
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(server.resolvedUrls.local[0]);
    await page.waitForFunction(() => window.__debug !== undefined);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Performance.enable");
    const read = async () => {
      await cdp.send("HeapProfiler.collectGarbage");
      const metrics = Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]));
      return { heap: metrics.JSHeapUsedSize, nodes: metrics.Nodes, listeners: metrics.JSEventListeners };
    };
    const show = (what, r) => console.log(`  ${what}: heap ${mb(r.heap)}, ${r.nodes} DOM nodes, ${r.listeners} listeners`);

    console.log("App, main thread:");
    show("at rest", await read());
    for (const slowdown of [1, 6]) {
      await page.reload();
      await page.waitForFunction(() => window.__debug !== undefined);
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: slowdown });
      const list = await openList(page);
      console.log(`  opening the list${slowdown > 1 ? `, page slowed ${slowdown} times` : ""}: lengths all there in ${list.took.toFixed(0)} ms, page held up for at most ${list.longest.toFixed(0)} ms`);
    }
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    const cost = await page.evaluate(async (title) => {
      const time = (f) => {
        const started = performance.now();
        const value = f();
        return [value, performance.now() - started];
      };
      const catalog = await window.__debug.loadPieces();
      const piece = catalog.pieces.find((p) => p.score.meta.title === title);
      const asked = performance.now();
      await catalog.planAhead(piece, true);
      const fetched = performance.now() - asked;
      const [prepared, prepare] = time(() => catalog.preparePiece(piece));
      window.__perf = { catalog, piece };
      const slurred = prepared.starts.filter((t) => !prepared.whole.strokes.includes(t));
      const seeks = [0.1, 0.3, 0.5, 0.7, 0.9].map((q) => time(() => prepared.startingAt(slurred[Math.floor(q * slurred.length)]))[1]);
      return { fetched, prepare, frames: prepared.whole.frames.length, seek: Math.max(...seeks) };
    }, /^title: (.*)$/m.exec(text)[1]);
    console.log(`  fetching the plan of this one, when it is chosen: ${cost.fetched.toFixed(0)} ms from this machine`);
    console.log(`  preparing it then: ${cost.prepare.toFixed(0)} ms (${cost.frames} frames)`);
    console.log(`  a jump into the middle of a slur: up to ${cost.seek.toFixed(0)} ms`);

    /** Choose the piece, let it play, jump about, pause, resume and stop. */
    const cycle = () =>
      page.evaluate(async () => {
        const { catalog, piece } = window.__perf;
        const { pieces } = window.__debug;
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        await pieces.play(catalog.preparePiece(piece));
        await wait(250);
        for (const q of [0.2, 0.7, 0.45]) {
          pieces.seek(q * pieces.total);
          await wait(150);
        }
        pieces.pause();
        await pieces.resume();
        await wait(150);
        pieces.stop();
        await wait(100);
      });
    await cycle();
    await cycle(); // what is loaded and compiled on first use is no leak
    const readings = [await read()];
    show("after two plays", readings[0]);
    const half = Math.ceil(cycles / 2);
    for (const n of [half, cycles - half]) {
      for (let i = 0; i < n; i++) await cycle();
      readings.push(await read());
    }
    show(`after ${cycles} more`, readings[2]);
    const grown = readings.slice(1).map((r, i) => (r.heap - readings[i].heap) / (i ? cycles - half : half));
    console.log(`  growth a play: ${grown.map((g) => `${(g / 1024).toFixed(1)} KB`).join(", then ")}`);
    // a leaked performance is megabytes; compiled code and such settles
    leaks = grown[1] > 100 * 1024 || readings[2].nodes > readings[1].nodes + 5 || readings[2].listeners > readings[1].listeners;

    if (args.whole) {
      const started = await page.evaluate(async () => {
        const { catalog, piece } = window.__perf;
        const { pieces, view } = window.__debug;
        await pieces.play(catalog.preparePiece(piece));
        window.__perf.frames = [];
        const render = view.render.bind(view);
        view.render = () => {
          window.__perf.frames.push(performance.now());
          render();
        };
        return pieces.total;
      });
      console.log(`  playing all ${started.toFixed(0)} s:`);
      const heaps = [];
      const began = Date.now();
      let elapsed = 0;
      while (elapsed < started - 1) {
        await page.waitForTimeout(Math.min(20000, (started - elapsed) * 1000));
        elapsed = await page.evaluate(() => (window.__debug.pieces.active ? window.__debug.pieces.elapsed : Infinity));
        if (!Number.isFinite(elapsed)) break;
        heaps.push((await read()).heap);
        console.log(`    ${elapsed.toFixed(0)} s of music in ${((Date.now() - began) / 1000).toFixed(0)} s: heap ${mb(heaps[heaps.length - 1])}`);
      }
      const gaps = await page.evaluate(() => window.__perf.frames.slice(1).map((t, i) => t - window.__perf.frames[i]).sort((a, b) => a - b));
      console.log(`    time between drawn frames: median ${at(gaps, 0.5).toFixed(0)} ms, 99% within ${at(gaps, 0.99).toFixed(0)}, worst ${at(gaps, 1).toFixed(0)}`);
      if (heaps[heaps.length - 1] - heaps[0] > 2 * MB) leaks = true;
    }
    if (errors.length) throw new Error(`the page reported errors:\n${errors.join("\n")}`);
  } finally {
    await browser.close();
    await server.close();
  }
  return leaks;
}

await timeModel();
const leaks = await timeApp();
console.log(leaks ? "FAIL memory keeps growing" : "ok: memory does not keep growing");
process.exitCode = leaks ? 1 : 0;
