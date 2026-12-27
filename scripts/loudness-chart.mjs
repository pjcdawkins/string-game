/**
 * Draws how loud a passage comes out over time, with the bow strokes and the notes: a PNG, for
 * looking at the shape of a line. How to use and read it: .claude/skills/loudness-chart/SKILL.md.
 *
 *   npm run loudness-chart -- --score la-folia --bars 1-4
 *   npm run loudness-chart -- --score la-folia --bars 1-4 --line shape=0 --line shape=1
 *   npm run loudness-chart -- --score la-folia --bars 1-4 --save before.json   # then change the code
 *   npm run loudness-chart -- --score la-folia --bars 1-4 --with before.json
 *
 * The plan is played by the app's own player into ViolinSim in Node. The level is that of the instrument, before
 * the limiter and the reverb, over 0.1 s, as a mean over a few seeds of the bow's noise.
 */
import { chromium } from "playwright";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import path from "node:path";
import { QUANTUM, RATE, load, replay } from "../e2e/recording-replay.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const { values: args } = parseArgs({
  options: {
    score: { type: "string", default: "la-folia" },
    bars: { type: "string", default: "1-4" },
    line: { type: "string", multiple: true }, // options of the plan, as shape=0,stress=plain; one for each line
    name: { type: "string", multiple: true }, // for each of those
    save: { type: "string" },
    with: { type: "string" }, // drawn first, as "before"
    seeds: { type: "string", default: "4" },
    row: { type: "string", default: "12" }, // seconds
    out: { type: "string" },
    help: { type: "boolean", default: false },
  },
});
if (args.help) {
  console.log(`npm run loudness-chart -- [options]
  --score NAME       a file in recording/scores (default: la-folia)
  --bars 1-4 | 5     (default: 1-4)
  --line shape=0     options of the plan (PlanOptions in recording/plan.ts), with commas between; up to three lines
  --name "Even bows"  what to call each line, in the same order
  --save FILE.json   also keep the lines, to compare with after a change to the code
  --with FILE.json   draw the first line kept there too, as "Before"; two at most of --line then
  --seeds 4          how many seeds of bow noise to average
  --row 12           the most seconds in a row, in whole bars
  --out FILE.png     (default: recordings/loudness-<score>-bars<bars>.png)`);
  process.exit(0);
}

const { planPerformance } = await load("recording/plan.ts");
const { parseScore } = await load("recording/score.ts");
const { perform } = await load("src/pieces/perform.ts");

const HOP_S = 0.02;
const WINDOW_S = 0.1;
/** Blue, orange, aqua: any two can be told apart by the colour-blind. A "before" is always orange. */
const [BLUE, ORANGE, AQUA] = ["#257de0", "#f47230", "#00b894"];
const [INK, FAINT, GRID, BOW] = ["#191919", "#666666", "#e9e9e9", "#c4c4c4"];

const range = /^(\d+)(?:-(\d+))?$/.exec(args.bars);
if (!range) throw new Error(`--bars needs a bar or a range such as 1-4, not "${args.bars}"`);
const bars = [Number(range[1]), Number(range[2] ?? range[1])];
const [seeds, rowS] = [Number(args.seeds), Number(args.row)];
if (!(Number.isInteger(seeds) && seeds > 0)) throw new Error("--seeds needs a whole number");
if (!(rowS > 0)) throw new Error("--row needs a number of seconds");
const settings = args.line ?? [""];
if (settings.length > (args.with ? 2 : 3)) throw new Error("no more than three lines can be told apart");
const score = parseScore(await readFile(path.join(root, "recording/scores", `${args.score}.txt`), "utf8"));

/** `shape=0,stress=plain` as options. */
function optionsOf(text) {
  return Object.fromEntries(
    text.split(",").filter(Boolean).map((pair) => {
      const [key, value] = pair.split("=");
      if (value === undefined) throw new Error(`--line needs option=value, not "${pair}"`);
      return [key, value === "true" ? true : value === "false" ? false : Number.isNaN(Number(value)) ? value : Number(value)];
    })
  );
}

/** One line of the chart: the level (dB) every HOP_S, and what the hands do. */
async function lineFor(setting, name) {
  const plan = planPerformance(score, { bars, ...optionsOf(setting) });
  const frames = Math.ceil((plan.duration * RATE) / QUANTUM) * QUANTUM;
  const { track } = perform(plan.actions, frames / RATE, plan.instrument);
  const block = (time) => Math.round((time * RATE) / QUANTUM);
  const log = {
    params: track.controls.map(({ time, name, value }) => ({ block: block(time), name, value: Math.fround(value) })),
    messages: track.strings.map(({ time, ...string }) => ({ block: block(time), data: { type: "selectString", ...string } })),
    plucks: track.plucks.map(({ time, ...pluck }) => ({ block: block(time), ...pluck })),
  };
  const power = new Float64Array(Math.floor(plan.duration / HOP_S) + 1);
  const half = Math.round((WINDOW_S / 2) * RATE);
  for (let seed = 1; seed <= seeds; seed++) {
    const { out } = await replay(log, seed, frames, plan.instrument);
    for (let k = 0; k < power.length; k++) {
      const centre = Math.round(k * HOP_S * RATE);
      let sum = 0;
      let weight = 0;
      for (let i = Math.max(0, centre - half); i < Math.min(frames, centre + half); i++) {
        const w = Math.cos((Math.PI * (i - centre)) / (2 * half)) ** 2;
        sum += w * out[i] ** 2;
        weight += w;
      }
      power[k] += sum / Math.max(weight, 1e-9) / seeds;
    }
  }
  return {
    name,
    level: [...power].map((p) => Number((10 * Math.log10(p + 1e-12)).toFixed(2))),
    bows: plan.actions.flatMap(({ time, bow }) => (bow === undefined ? [] : [{ time, bow }])),
    notes: plan.notes.map(({ name, bar, beat, start, end }) => ({ name, bar, beat, start, end })),
    duration: plan.duration,
  };
}

const last = (list) => list[list.length - 1];
const lines = [];
if (args.with) {
  const kept = JSON.parse(await readFile(args.with, "utf8"));
  if (kept.score !== args.score || kept.bars !== args.bars) throw new Error(`${args.with} is of ${kept.score}, bars ${kept.bars}`);
  lines.push({ ...kept.lines[0], name: "Before" });
}
for (const [i, setting] of settings.entries()) {
  lines.push(await lineFor(setting, args.name?.[i] ?? (setting ? setting.replaceAll("=", " ").replaceAll(",", ", ") : args.with ? "Now" : "As in the score")));
}
if (args.save) await writeFile(args.save, JSON.stringify({ score: args.score, bars: args.bars, lines }));

// --- draw ------------------------------------------------------------------

const WIDTH = 1200;
const [LEFT, RIGHT, TOP, HEIGHT, GAP] = [64, 24, 116, 250, 92];
const colours = args.with ? [ORANGE, BLUE, AQUA] : [BLUE, ORANGE, AQUA];
const main = lines.length - 1; // the strokes and notes are those of the last, which is drawn on top
const { bows, notes } = lines[main];
const lasts = Math.max(...lines.map((l) => l.duration));
/** Where each bar starts, in playing order. */
const barlines = notes.filter((n, i) => n.bar !== notes[i - 1]?.bar && n.beat < 2).map(({ bar, start }) => ({ bar, start }));
// as many whole bars in a row as fit
const breaks = [0];
barlines.forEach(({ start }, i) => {
  if (start > last(breaks) && (barlines[i + 1]?.start ?? lasts) - last(breaks) > rowS + 0.05) breaks.push(start);
});
const rows = breaks.length;
const rowEnd = (r) => breaks[r + 1] ?? lasts;
const perRow = Math.max(...breaks.map((from, r) => rowEnd(r) - from));
const sounding = lines.flatMap((l) => l.level.slice(5)).sort((a, b) => a - b);
const high = Math.ceil((sounding[sounding.length - 1] + 1) / 5) * 5;
const low = Math.min(high - 20, Math.max(high - 40, Math.floor((sounding[0] - 0.5) / 5) * 5));
const escape = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
const text = (x, y, words, more = "") => `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" ${more}>${escape(words)}</text>`;

let svg = text(LEFT, 36, `${score.meta.title}, bar${bars[0] === bars[1] ? "" : "s"} ${args.bars.replace("-", " to ")}`, `font-size="22" font-weight="600" fill="${INK}"`);
svg += text(LEFT, 60, "Level of the instrument, dB. Grey lines are bow strokes: ⊓ down, V up. Dark ticks are bars.", `font-size="15" fill="${FAINT}"`);
let along = LEFT;
lines.forEach(({ name }, i) => {
  svg += `<line x1="${along}" x2="${along + 26}" y1="81" y2="81" stroke="${colours[i]}" stroke-width="4"/>${text(along + 34, 86, name, `font-size="15" fill="${INK}"`)}`;
  along += 60 + name.length * 8.5;
});
for (let r = 0; r < rows; r++) {
  const from = breaks[r];
  const to = rowEnd(r);
  const top = TOP + r * (HEIGHT + GAP);
  const x = (time) => LEFT + ((time - from) / perRow) * (WIDTH - LEFT - RIGHT);
  const y = (db) => top + HEIGHT - ((Math.max(low, Math.min(high, db)) - low) / (high - low)) * HEIGHT;
  const here = (time) => time >= from - 1e-6 && time < to - 1e-6;
  const right = x(to);
  for (let db = low; db <= high; db += 5) {
    svg += `<line x1="${LEFT}" x2="${right}" y1="${y(db)}" y2="${y(db)}" stroke="${GRID}"/>${text(LEFT - 10, y(db) + 5, String(db).replace("-", "−"), `font-size="13" text-anchor="end" fill="${FAINT}"`)}`;
  }
  for (const { time, bow } of bows.filter((b) => here(b.time))) {
    svg += `<line x1="${x(time)}" x2="${x(time)}" y1="${top}" y2="${top + HEIGHT}" stroke="${BOW}" ${bow ? "" : 'stroke-dasharray="2 5"'}/>`;
    if (bow) svg += text(x(time) + 4, top + HEIGHT - 6, bow > 0 ? "⊓" : "V", `font-size="13" fill="${FAINT}"`);
  }
  // what is written at each moment, where there is room for its name: the top of a chord, the note under a trill
  let free = -Infinity;
  const written = [];
  for (const n of notes.filter((n) => here(n.start))) {
    const before = last(written);
    if (before?.bar === n.bar && before.beat === n.beat) before.name = n.name;
    else written.push({ ...n });
  }
  for (const n of written) {
    if (x(n.start) < free) continue;
    svg += text(x(n.start) + 2, top + HEIGHT + 18, n.name.replace("#", "♯").replace(/(?<=[A-G])b/, "♭"), `font-size="13" fill="${INK}"`);
    free = x(n.start) + 9 * n.name.length + 6;
  }
  for (const { bar, start } of barlines.filter((b) => here(b.start))) {
    svg += `<line x1="${x(start)}" x2="${x(start)}" y1="${top + HEIGHT}" y2="${top + HEIGHT + 42}" stroke="${INK}" stroke-width="1.5"/>${text(x(start) + 5, top + HEIGHT + 40, `bar ${bar}`, `font-size="13" font-weight="600" fill="${INK}"`)}`;
  }
  lines.forEach(({ level }, i) => {
    let d = "";
    level.forEach((db, k) => {
      const time = k * HOP_S;
      if (time < from || time > to || (r === 0 && time < WINDOW_S)) return;
      d += `${d ? "L" : "M"}${x(time).toFixed(1)} ${y(db).toFixed(1)}`;
    });
    svg += `<path d="${d}" fill="none" stroke="${colours[i]}" stroke-width="${i === main ? 3 : 2.25}" stroke-linejoin="round"/>`;
  });
}
const height = TOP + rows * (HEIGHT + GAP) - 30;
const out = path.resolve(args.out ?? path.join(root, "recordings", `loudness-${args.score}-bars${args.bars}.png`));
await mkdir(path.dirname(out), { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH }); // unset = Playwright's own browser
try {
  const page = await browser.newPage({ viewport: { width: WIDTH, height }, deviceScaleFactor: 2 });
  await page.setContent(`<body style="margin:0;background:#fff"><svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${height}" font-family="Helvetica, Arial, 'DejaVu Sans', sans-serif">${svg}</svg></body>`);
  await page.screenshot({ path: out });
} finally {
  await browser.close();
}
console.log(out);
process.exit(0); // the module loader would keep it waiting
