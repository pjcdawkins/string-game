/**
 * Draws how fast a passage is played, note by note: a PNG, for looking at the tempo. Each note's speed is what
 * it is written as over the time it gets, so sixteenths, triplets and long notes compare. How to use and read it:
 * .claude/skills/speed-chart/SKILL.md.
 *
 *   npm run speed-chart -- --score bwv1004-1-allemanda
 *   npm run speed-chart -- --score bwv1004-1-allemanda --bars 5-8 --line phrasing=0 --line phrasing=1
 *
 * It draws the plan, so it needs no sound and takes a second or two.
 */
import { chromium } from "playwright";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import path from "node:path";
import { load } from "../e2e/recording-replay.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const { values: args } = parseArgs({
  options: {
    score: { type: "string", default: "bwv1004-1-allemanda" },
    bars: { type: "string" },
    line: { type: "string", multiple: true }, // options of the plan, as phrasing=0,swell=0; one for each line
    name: { type: "string", multiple: true }, // for each of those
    save: { type: "string" },
    with: { type: "string" }, // drawn first
    row: { type: "string", default: "8" }, // bars
    out: { type: "string" },
    help: { type: "boolean", default: false },
  },
});
if (args.help) {
  console.log(`npm run speed-chart -- [options]
  --score NAME       a file in recording/scores (default: bwv1004-1-allemanda)
  --bars 5-8 | 5     (default: all)
  --line phrasing=0  options of the plan (PlanOptions in recording/plan.ts), with commas between; up to three lines
  --name "Strict"    what to call each line, in the same order
  --save FILE.json   also keep the lines, to compare with after a change to the code
  --with FILE.json   draw the first line kept there too; two at most of --line then
  --row 8            bars in a row
  --out FILE.png     (default: recordings/speed-<score>[-bars<bars>].png)`);
  process.exit(0);
}

const { planPerformance } = await load("recording/plan.ts");
const { metre, parseScore } = await load("recording/score.ts");

/** As in loudness-chart.mjs. A line from a file is always orange. */
const [BLUE, ORANGE, AQUA] = ["#257de0", "#f47230", "#00b894"];
const [INK, FAINT, GRID] = ["#191919", "#666666", "#e9e9e9"];

const range = args.bars === undefined ? undefined : (/^(\d+)(?:-(\d+))?$/.exec(args.bars) ?? []);
if (range && !range.length) throw new Error(`--bars needs a bar or a range such as 5-8, not "${args.bars}"`);
const bars = range && [Number(range[1]), Number(range[2] ?? range[1])];
const perRow = Number(args.row);
if (!(Number.isInteger(perRow) && perRow > 0)) throw new Error("--row needs a whole number of bars");
const settings = args.line ?? [""];
if (settings.length > (args.with ? 2 : 3)) throw new Error("no more than three lines can be told apart");
const score = parseScore(await readFile(path.join(root, "recording/scores", `${args.score}.txt`), "utf8"));
const metres = score.sections.map((s) => metre(score, s));
const { beats, beat: beatTicks } = metres[0];
if (metres.some((m) => m.beats !== beats || m.beat !== beatTicks)) throw new Error("only for a score in one metre");
const last = (list) => list[list.length - 1];

function optionsOf(text) {
  return Object.fromEntries(
    text.split(",").filter(Boolean).map((pair) => {
      const [key, value] = pair.split("=");
      if (value === undefined) throw new Error(`--line needs option=value, not "${pair}"`);
      return [key, value === "true" ? true : value === "false" ? false : Number.isNaN(Number(value)) ? value : Number(value)];
    })
  );
}

/** Where notes with grace notes are: those are played before the beat, and the plan has them at the same place in the score. */
const graces = new Map();
for (const s of score.sections) {
  for (const b of s.bars.filter((b) => !b.upbeat)) {
    let ticks = 0;
    for (const it of b.items) {
      if (it.graces) graces.set((b.number + ticks / beatTicks / beats).toFixed(4), it.graces.length);
      ticks += it.length;
    }
  }
}

/** How fast each note goes: from where to where in the score, in bars, and beats a minute. */
function lineFor(setting, name) {
  const plan = planPerformance(score, { ...(bars && { bars }), repeats: false, ...optionsOf(setting) });
  const at = ({ bar, beat }) => bar + (beat - 1) / beats;
  const skipped = new Map();
  const onsets = plan.notes.map((n) => ({ at: at(n), start: n.start })).sort((a, b) => a.start - b.start).filter((n) => {
    const place = n.at.toFixed(4);
    const before = skipped.get(place) ?? 0;
    if (before >= (graces.get(place) ?? 0)) return true;
    skipped.set(place, before + 1);
    return false;
  }).filter((n, i, all) => !i || n.at > all[i - 1].at + 1e-6);
  if (onsets.length < 2) throw new Error("a speed needs two notes, one after the other: choose more --bars");
  // the last note has no speed: it is held for as long as it pleases, which would set the scale for all the others
  const speeds = onsets.slice(0, -1).map((n, i) => {
    const next = onsets[i + 1];
    return [n.at, next.at, Number(((60 * beats * (next.at - n.at)) / (next.start - n.start)).toFixed(2))];
  });
  return { name, speeds };
}

const lines = [];
if (args.with) {
  const kept = JSON.parse(await readFile(args.with, "utf8"));
  if (kept.score !== args.score) throw new Error(`${args.with} is of ${kept.score}`);
  lines.push(kept.lines[0]);
}
settings.forEach((setting, i) => lines.push(lineFor(setting, args.name?.[i] ?? (setting ? setting.replaceAll("=", " ").replaceAll(",", ", ") : "As in the score"))));
if (args.save) await writeFile(args.save, JSON.stringify({ score: args.score, lines }));

/** Where phrases start, and how firmly the one before closes. */
const phrases = score.sections.flatMap((s, k) => {
  const found = s.bars.filter((b) => !b.upbeat && !b.firstEnding).flatMap((b) => {
    let ticks = 0;
    return b.items.flatMap((it) => {
      const here = b.number + ticks / beatTicks / beats;
      ticks += it.length;
      return it.phrase ? [{ at: here, close: it.phrase }] : [];
    });
  });
  return k && s.meta?.joined !== "yes" ? [{ at: s.bars.find((b) => !b.upbeat).number, close: 3 }, ...found] : found;
});

// --- draw ------------------------------------------------------------------

const WIDTH = 1200;
const [LEFT, RIGHT, TOP, HEIGHT, GAP] = [64, 24, 130, 190, 66];
const colours = args.with ? [ORANGE, BLUE, AQUA] : [BLUE, ORANGE, AQUA];
const main = lines.length - 1;
const first = bars?.[0] ?? 1;
const end = Math.max(...lines[main].speeds.map(([, to]) => Math.ceil(to - 1e-6)));
const shown = lines.flatMap((l) => l.speeds).filter(([from]) => from >= first - 1e-6);
const step = 5;
const low = Math.floor((Math.min(...shown.map((s) => s[2])) - 0.5) / step) * step;
const high = Math.ceil((Math.max(...shown.map((s) => s[2])) + 0.5) / step) * step;
const rows = Math.ceil((end - first) / perRow);
const across = Math.min(perRow, end - first);
const written = Number(score.meta.tempo ?? 60) * (1008 / beatTicks);
const escape = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
const text = (x, y, words, more = "") => `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" ${more}>${escape(words)}</text>`;

let svg = text(LEFT, 36, `${score.meta.title}${args.bars ? `, bar${args.bars.includes("-") ? "s" : ""} ${args.bars.replace("-", " to ")}` : ""}`, `font-size="22" font-weight="600" fill="${INK}"`);
svg += text(LEFT, 60, `Speed of each note, in beats a minute: higher is faster. Dark line: ${+Number(written).toFixed(1)}, as written. Above: where phrases start, after a light close (,) or a full one (,,), or a double bar (‖).`, `font-size="15" fill="${FAINT}"`);
let along = LEFT;
lines.forEach(({ name }, i) => {
  svg += `<line x1="${along}" x2="${along + 26}" y1="85" y2="85" stroke="${colours[i]}" stroke-width="4"/>${text(along + 34, 90, name, `font-size="15" fill="${INK}"`)}`;
  along += 60 + name.length * 8.5;
});
for (let r = 0; r < rows; r++) {
  const from = first + r * perRow;
  const to = Math.min(end, from + perRow);
  const top = TOP + r * (HEIGHT + GAP);
  const x = (at) => LEFT + ((at - from) / across) * (WIDTH - LEFT - RIGHT);
  const y = (speed) => top + HEIGHT - ((speed - low) / (high - low)) * HEIGHT;
  for (let v = low; v <= high; v += step) {
    svg += `<line x1="${LEFT}" x2="${x(to)}" y1="${y(v)}" y2="${y(v)}" stroke="${GRID}"/>${text(LEFT - 10, y(v) + 5, String(v), `font-size="13" text-anchor="end" fill="${FAINT}"`)}`;
  }
  svg += `<line x1="${LEFT}" x2="${x(to)}" y1="${y(written)}" y2="${y(written)}" stroke="${INK}" stroke-width="1"/>`;
  for (let bar = from; bar < to; bar++) {
    for (let b = 1; b < beats; b++) svg += `<line x1="${x(bar + b / beats)}" x2="${x(bar + b / beats)}" y1="${top + HEIGHT - 6}" y2="${top + HEIGHT}" stroke="${FAINT}"/>`;
    svg += `<line x1="${x(bar)}" x2="${x(bar)}" y1="${top}" y2="${top + HEIGHT + 24}" stroke="#c4c4c4"/>${text(x(bar) + 5, top + HEIGHT + 20, `bar ${bar}`, `font-size="13" font-weight="600" fill="${INK}"`)}`;
  }
  for (const { at, close } of phrases.filter((p) => p.at >= from && p.at < to && p.at > first)) {
    svg += text(x(at), top - 6, ["", ",", ",,", "‖"][close], `font-size="${close === 3 ? 14 : 22}" font-weight="700" text-anchor="middle" fill="${INK}"`);
  }
  lines.forEach(({ speeds }, i) => {
    const here = speeds.map(([a, b, v]) => [Math.max(a, from), Math.min(b, to), v]).filter(([a, b]) => b > a + 1e-6);
    if (!here.length) return;
    let d = `M${x(here[0][0]).toFixed(1)} ${y(here[0][2]).toFixed(1)}`;
    here.forEach(([a, b, v], k) => {
      if (k && a > here[k - 1][1] + 1e-6) d += `M${x(a).toFixed(1)} ${y(v).toFixed(1)}`;
      d += `V${y(v).toFixed(1)}H${x(b).toFixed(1)}`;
    });
    svg += `<path d="${d}" fill="none" stroke="${colours[i]}" stroke-width="${i === main ? 2.5 : 2}" stroke-linejoin="round"/>`;
  });
}
const height = TOP + rows * (HEIGHT + GAP) - 24;
const out = path.resolve(args.out ?? path.join(root, "recordings", `speed-${args.score}${args.bars ? `-bars${args.bars}` : ""}.png`));
await mkdir(path.dirname(out), { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH }); // unset = Playwright's own browser
try {
  const page = await browser.newPage({ viewport: { width: WIDTH, height }, deviceScaleFactor: 2 });
  await page.setContent(`<body style="margin:0;background:#fff"><svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${height}" font-family="Helvetica, Arial, 'DejaVu Sans', sans-serif">${svg}</svg></body>`);
  await page.screenshot({ path: out });
} finally {
  await browser.close();
}
for (const { name, speeds } of lines) {
  const v = speeds.map((s) => s[2]).sort((a, b) => a - b);
  console.log(`${name}: ${v[0]} to ${last(v)} beats a minute, the middle 80% ${v[Math.floor(v.length * 0.1)]} to ${v[Math.floor(v.length * 0.9)]}`);
}
console.log(out);
process.exit(0); // the module loader would keep it waiting
