/**
 * Records a score with two settings of the player and cuts a clip to compare them by ear: the first, a second of
 * silence, the second. How to use it: .claude/skills/score-interpretation/SKILL.md.
 *
 *   npm run before-after -- --score bwv1004-3-sarabanda --bars 5-11 --before phrasing=0,swell=0
 *
 * Both are the real app (e2e/recording.mjs), at the first seed at which neither has a wrong note, so that a chance
 * slip is not taken for the difference. --fit only looks for the tempo at which both have the same top speed.
 */
import { execFile, execFileSync } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";
import path from "node:path";
import { load } from "../e2e/recording-replay.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const { values: args } = parseArgs({
  options: {
    score: { type: "string" },
    bars: { type: "string" },
    before: { type: "string", default: "phrasing=0,swell=0" },
    after: { type: "string", default: "" },
    fit: { type: "boolean", default: false },
    seed: { type: "string", default: "1" },
    seeds: { type: "string", default: "4" },
    out: { type: "string", default: path.join(root, "recordings") },
    help: { type: "boolean", default: false },
  },
});
if (args.help || !args.score) {
  console.log(`npm run before-after -- --score NAME [options]
  --before phrasing=0,swell=0  options of the plan, with commas between, for the first version (this is the default)
  --after swell=0.5            the same for the second (default: as in the score)
  --bars 5-11                  what the clip has; both whole pieces are kept as well
  --seeds 4                    try so many seeds for a pair without a wrong note, some 40 s each...
  --seed 1                     ...from this one
  --out DIR                    (default: recordings/)
  --fit                        make no sound: say at which tempo the second goes as fast at its fastest as the first`);
  process.exit(args.help ? 0 : 1);
}

const { planPerformance } = await load("recording/plan.ts");
const { parseScore } = await load("recording/score.ts");
const { LEAD_S } = await load("src/pieces/perform.ts");
const score = parseScore(await readFile(path.join(root, "recording/scores", `${args.score}.txt`), "utf8"));
const pairsOf = (text) =>
  text.split(",").filter(Boolean).map((pair) => {
    const [key, value] = pair.split("=");
    if (!value) throw new Error(`expected option=value, not "${pair}"`);
    return [key, value];
  });
const read = (value) => (value === "true" ? true : value === "false" ? false : Number.isNaN(Number(value)) ? value : Number(value));
const planOf = (pairs) => planPerformance(score, Object.fromEntries(pairs.map(([key, value]) => [key, read(value)])));
/** Options that are on or off are flags of the recorder, and mean what they do to the plan: 0 and false are off. */
const FLAGS = ["repeats"];
const versions = [pairsOf(args.before), pairsOf(args.after)];

if (args.fit) {
  /** The tempo of the fastest beat, over a beat at least, so that no single note decides. */
  const top = ({ notes }) => {
    const at = new Map();
    for (const n of notes) if (!n.grace) at.set(`${n.bar} ${n.beat}`, { place: n.beat, bar: n.bar, start: Math.min(n.start, at.get(`${n.bar} ${n.beat}`)?.start ?? Infinity) });
    const list = [...at.values()].filter((n) => Number.isInteger(n.place));
    return Math.max(...list.slice(1).flatMap((n, i) => (n.bar === list[i].bar ? [(60 * (n.place - list[i].place)) / (n.start - list[i].start)] : [])));
  };
  const goal = top(planOf(versions[0]));
  const written = Number(versions[1].find(([key]) => key === "tempo")?.[1] ?? score.meta.tempo);
  const others = versions[1].filter(([key]) => key !== "tempo");
  // it is not in proportion where the bow is planned ahead: it may breathe elsewhere
  const tried = Array.from({ length: 17 }, (_, i) => written * (1 + (i - 12) / 100)).map((tempo) => Math.round(tempo * 4) / 4);
  const found = [...new Set(tried)].map((tempo) => ({ tempo, plan: planOf([...others, ["tempo", tempo]]) })).map(({ tempo, plan }) => ({ tempo, top: top(plan), retakes: plan.retakes }));
  const best = found.reduce((a, b) => (Math.abs(b.top - goal) < Math.abs(a.top - goal) ? b : a));
  console.log(`Fastest beat before: ${goal.toFixed(1)}, with ${planOf(versions[0]).retakes} retakes`);
  for (const f of found) console.log(`  tempo ${f.tempo}: ${f.top.toFixed(1)}, ${f.retakes} retakes${f === best ? "  <- nearest" : ""}`);
  process.exit(0);
}

const run = promisify(execFile);
await mkdir(args.out, { recursive: true });
execFileSync("npx", ["vite", "build"], { cwd: root, stdio: "ignore" });
const files = ["before", "after"].map((name) => path.join(args.out, `${args.score}-${name}.wav`));
/** Records one version, and returns what the report says is wrong with it. */
const record = async (pairs, seed, out) => {
  const options = pairs.flatMap(([key, value]) => (FLAGS.includes(key) ? [!read(value) ? `--no-${key}` : `--${key}`] : [`--${key}`, value]));
  // a faulty recording is still one, but ends with an error
  const { stdout } = await run("node", ["e2e/recording.mjs", "--score", args.score, "--seed", String(seed), "--out", out, ...options], { cwd: root, maxBuffer: 2 ** 26 }).catch((error) => {
    if (!error.stdout?.includes("Settled notes")) throw error;
    return error;
  });
  return stdout.split("\n").filter((line) => /FAIL bar/.test(line));
};
const from = Number(args.seed);
for (let seed = from; ; seed++) {
  const wrong = await Promise.all(versions.map((pairs, i) => record(pairs, seed, files[i])));
  if (!wrong.flat().length) {
    console.log(`Seed ${seed}: no wrong notes`);
    break;
  }
  console.log(`Seed ${seed}:\n${wrong.map((lines, i) => lines.map((line) => `  ${["before", "after"][i]}: ${line.trim()}`).join("\n")).filter(Boolean).join("\n")}`);
  if (seed >= from + Number(args.seeds) - 1) {
    console.log("No clean pair: these are of the last seed");
    break;
  }
}
const mp3 = (out, ...input) => execFileSync("ffmpeg", ["-v", "error", "-y", ...input, "-b:a", "192k", out]);
files.forEach((file) => mp3(file.replace(/wav$/, "mp3"), "-i", file));
const plans = versions.map(planOf);
console.log(`Lasts ${plans.map((p) => p.duration.toFixed(1)).join(" s, then ")} s`);

if (args.bars) {
  const range = /^(\d+)(?:-(\d+))?$/.exec(args.bars);
  if (!range) throw new Error(`--bars needs a bar or a range such as 5-8, not "${args.bars}"`);
  const [first, final] = [Number(range[1]), Number(range[2] ?? range[1])];
  const cuts = plans.map(({ notes, duration }) => {
    const starts = (from) => notes.filter((n) => n.bar >= from && n.beat >= 1).map((n) => n.start);
    if (!starts(first).length) throw new Error(`there is no bar ${first}`);
    const [start, end] = [Math.max(0, LEAD_S + Math.min(...starts(first)) - 0.07), LEAD_S + Math.min(duration + 1, ...starts(final + 1)) - 0.02];
    return `atrim=${start}:${end},asetpts=PTS-STARTPTS,afade=t=in:d=0.05,afade=t=out:st=${end - start - 0.2}:d=0.2`;
  });
  const clip = path.join(args.out, `${args.score}-bars${args.bars}-before-then-after.mp3`);
  mp3(clip, "-i", files[0], "-i", files[1], "-filter_complex", `[0]${cuts[0]},apad=pad_dur=1[a];[1]${cuts[1]}[b];[a][b]concat=n=2:v=0:a=1`);
  console.log(clip);
}
console.log(files[1].replace(/wav$/, "mp3"));
