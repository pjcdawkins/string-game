/**
 * Compares the model's bowed notes with recordings of real instruments.
 *
 *   npm run reference                 # both instruments, from reference/recorded.json
 *   npm run reference -- cello        # one of them
 *   npm run reference -- --alike      # with speed and pressure changed alike (ALIKE_BOWS)
 *
 * The first takes a few seconds an instrument. To rebuild recorded.json (needs curl and tar):
 *
 *   node scripts/reference.mjs fetch DIR    # downloads 1.8 GB, keeps about 1
 *   node scripts/reference.mjs measure DIR  # under a minute
 *
 * What is measured and what came of it: reference/README.md.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { fileURLToPath } from "node:url";
import { load, seededRandom } from "../e2e/recording-replay.mjs";

const { NOISE_BANDS, findNotes, measureNote } = await load("reference/measure.ts");
const { BOWS, DYNAMICS, ALIKE_BOWS, hearNote } = await load("reference/play.ts");
const compare = await load("reference/compare.ts");

const TOP_SEMITONE = 12;

/** Samples of a mono 16-bit AIFF or WAV file, and its rate. */
function readAudio(file) {
  const b = readFileSync(file);
  const big = b.toString("latin1", 0, 4) === "FORM";
  const u32 = (at) => (big ? b.readUInt32BE(at) : b.readUInt32LE(at));
  const u16 = (at) => (big ? b.readUInt16BE(at) : b.readUInt16LE(at));
  let rate, channels, bits, data;
  for (let at = 12; at + 8 <= b.length; ) {
    const id = b.toString("latin1", at, at + 4);
    const size = u32(at + 4);
    const from = at + 8;
    if (id === "COMM") {
      [channels, bits] = [u16(from), u16(from + 6)];
      // an 80-bit float; sample rates fit in its top 32 bits of mantissa
      rate = b.readUInt32BE(from + 10) * 2 ** (u16(from + 8) - 16383 - 31);
    } else if (id === "fmt ") [channels, rate, bits] = [u16(from + 2), u32(from + 4), u16(from + 14)];
    else if (id === "SSND") data = [from + 8, from + size];
    else if (id === "data") data = [from, from + size];
    at = from + size + (size % 2);
  }
  if (channels !== 1 || bits !== 16 || !data) throw new Error(`${file}: expected 16-bit mono`);
  const n = (Math.min(data[1], b.length) - data[0]) >> 1;
  return { rate, x: Float32Array.from({ length: n }, (_, i) => (big ? b.readInt16BE(data[0] + 2 * i) : b.readInt16LE(data[0] + 2 * i)) / 32768) };
}

const LETTERS = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const midi = (name) => {
  const [, letter, sign, octave] = /^([A-G])([b#]?)(\d)$/.exec(name);
  return LETTERS[letter] + (sign === "#" ? 1 : sign === "b" ? -1 : 0) + 12 * (Number(octave) + 1);
};
const hz = (m) => 440 * 2 ** ((m - 69) / 12);
const OPEN = { violin: [55, 62, 69, 76], cello: [36, 43, 50, 57] };
const NAMES = { violin: "GDAE", cello: "CGDA" };

/** Every note of one Iowa folder: files of chromatic runs, one string and dynamic each. */
function iowa(dir, instrument) {
  const notes = new Map();
  for (const name of readdirSync(dir).filter((f) => /\.arco\..*\.aiff?$/.test(f)).sort()) {
    const [, dynamic, onString, range] = /\.arco\.(\w+)\.sul(\w)\.(\w+)\./.exec(name);
    const string = NAMES[instrument].indexOf(onString);
    const [low, high = low] = range.match(/[A-G]b?\d/g).map(midi);
    const open = OPEN[instrument][string];
    if (low - open > TOP_SEMITONE) continue;
    const { x, rate } = readAudio(path.join(dir, name));
    const found = findNotes(x, rate, hz(low), high - low + 1);
    const missing = high - low + 1 - found.length;
    if (missing) console.log(`${name}: ${found.length} of ${high - low + 1} notes`);
    for (const { semitone, ...where } of found) {
      const s = low + semitone - open;
      const key = `${string} ${s} ${dynamic}`;
      if (s < 0 || s > TOP_SEMITONE || notes.has(key)) continue;
      const sound = measureNote(x, rate, hz(low + semitone), { ...where, known: true });
      if (sound) notes.set(key, { string, semitone: s, dynamic, ...sound });
      else console.log(`${name}: no steady pitch at semitone ${semitone}`);
    }
  }
  return [...notes.values()];
}

/** TinySOL: one file a note. The string is in its name, counted from the highest. */
function tinySol(dir, instrument) {
  const notes = [];
  for (const name of readdirSync(dir).sort()) {
    const m = /-ord-([A-G]#?\d)-(pp|mf|ff)-(\d)c-/.exec(name);
    if (!m) continue;
    const string = 4 - Number(m[3]);
    const semitone = midi(m[1]) - OPEN[instrument][string];
    if (semitone < 0 || semitone > TOP_SEMITONE) continue;
    const { x, rate } = readAudio(path.join(dir, name));
    const [found] = findNotes(x, rate, hz(midi(m[1])), 1);
    const sound = found && measureNote(x, rate, hz(midi(m[1])), { ...found, known: true });
    if (sound) notes.push({ string, semitone, dynamic: m[2], ...sound });
    else console.log(`${name}: no steady pitch`);
  }
  return notes;
}

const SOURCES = [
  { id: "iowa-violin", instrument: "violin", dir: "violin", read: iowa },
  { id: "iowa-violin-2012", instrument: "violin", dir: "violin2012", read: iowa },
  { id: "tinysol-violin", instrument: "violin", dir: "tinysol/Strings/Violin/ordinario", read: tinySol },
  { id: "iowa-cello", instrument: "cello", dir: "cello", read: iowa },
  { id: "iowa-cello-2012", instrument: "cello", dir: "cello2012", read: iowa },
  { id: "tinysol-cello", instrument: "cello", dir: "tinysol/Strings/Violoncello/ordinario", read: tinySol },
];
/** One source's notes, rounded, in a worker. */
function measureSource({ root, id }) {
  const { instrument, dir, read } = SOURCES.find((s) => s.id === id);
  const round = (v, unit = 0.1) => Number((Math.round(v / unit) * unit).toFixed(3));
  return read(path.join(root, dir), instrument).map((n) => ({
    ...n,
    f0: round(n.f0, 0.01),
    level: round(n.level),
    wobble: round(n.wobble),
    onset: round(n.onset, 0.001),
    noise: n.noise.map((v) => (v === null ? null : round(v))),
    harmonics: n.harmonics.map((v) => round(v)),
  }));
}

const inWorker = (data) =>
  new Promise((resolve, reject) => new Worker(fileURLToPath(import.meta.url), { workerData: data }).once("message", resolve).once("error", reject));

async function measure(root) {
  const sources = await Promise.all(
    SOURCES.map(async ({ id, instrument }) => {
      const notes = await inWorker({ root, id });
      console.log(`${id}: ${notes.length} notes`);
      return { id, instrument, notes };
    }),
  );
  // one note a line
  const text = sources.map(({ notes, ...s }) => `${JSON.stringify(s).slice(0, -1)},"notes":[\n${notes.map((n) => JSON.stringify(n)).join(",\n")}\n]}`).join(",\n");
  writeFileSync("reference/recorded.json", `[${text}]\n`);
}

/** Every note the model plays on one string, at each dynamic. */
function playString({ instrument, string, bows = BOWS }) {
  Math.random = seededRandom(1 + string); // the bow's noise
  const notes = [];
  for (const dynamic of DYNAMICS) {
    for (let semitone = 0; semitone <= TOP_SEMITONE; semitone++) {
      const sound = hearNote(instrument, string, semitone, bows[dynamic]);
      if (sound) notes.push({ string, semitone, dynamic, ...sound });
      else notes.push({ string, semitone, dynamic, failed: true });
    }
  }
  return notes;
}

const table = (head, rows) => {
  const cells = [head, ...rows].map((r) => r.map((c) => (typeof c === "number" ? (Number.isNaN(c) ? "-" : c.toFixed(1)) : c)));
  const width = head.map((_, i) => Math.max(...cells.map((r) => r[i].length)));
  for (const r of cells) console.log("  " + r.map((c, i) => (i ? c.padStart(width[i] + 2) : c.padEnd(width[i]))).join(""));
};
const median = (v) => [...v].sort((a, b) => a - b)[v.length >> 1];
const k = (f) => (f < 1000 ? `${Math.round(f)}` : `${(f / 1000).toFixed(1)}k`);

async function report(instrument, bows) {
  const played = (await Promise.all([0, 1, 2, 3].map((string) => inWorker({ instrument, string, bows })))).flat();
  const failed = played.filter((n) => n.failed);
  const recorded = JSON.parse(readFileSync("reference/recorded.json", "utf8")).filter((s) => s.instrument === instrument);
  const all = compare.shared([{ id: "model", notes: played.filter((n) => !n.failed) }, ...recorded]);
  const [model, ...real] = all;
  console.log(`\n=== ${instrument}: ${model.notes.length} notes that the model and all ${real.length} recordings have`);
  if (failed.length) console.log(`  not the note asked for: ${failed.map((n) => `${NAMES[instrument][n.string]}+${n.semitone} ${n.dynamic}`).join(", ")}`);

  console.log("\nAverage spectrum, dB about its own mean (mostly the body, room and microphone)");
  const profiles = all.map((s) => compare.profile(s.notes));
  table(["Hz", ...compare.THIRDS.map(k)], all.map((s, i) => [s.id, ...profiles[i]]));
  console.log("\nDistance between those, dB rms, by dynamic");
  const pairs = all.flatMap((a, i) => all.slice(i + 1).map((b) => [a, b]));
  table(["", ...DYNAMICS], pairs.map(([a, b]) => [`${a.id} / ${b.id}`, ...DYNAMICS.map((d) => compare.distance(...[a, b].map((s) => compare.profile(s.notes.filter((n) => n.dynamic === d)))))]));

  const octaves = compare.OCTAVES.slice(0, -1).map((lo) => `${k(lo)}-${k(2 * lo)}`);
  const changes = (title, of) => {
    console.log(`\n${title}`);
    table(["", "level", ...octaves], all.map((s) => { const c = of(s.notes); return [s.id, c.level, ...c.octaves]; }));
  };
  changes("Louder, pp to ff: change of level, and of each octave relative to 250-1000 Hz, dB", (n) => compare.louder(n, "pp", "ff"));
  changes("Louder, pp to mf", (n) => compare.louder(n, "pp", "mf"));
  changes("Louder, mf to ff", (n) => compare.louder(n, "mf", "ff"));
  changes("The same pitch on the next lower string, mf", (n) => compare.lowerString(n, "mf"));

  for (const d of DYNAMICS) {
    console.log(`\n${d}: noise between the harmonics (dB re the note, by band), pitch spread (cents), attack (ms)`);
    table(["", ...NOISE_BANDS.map(([lo, hi]) => `${k(lo)}-${k(hi)}`), "spread", "attack"], all.map((s) => {
      const n = s.notes.filter((x) => x.dynamic === d);
      return [s.id, ...compare.noise(n), median(n.map((x) => x.wobble)), 1000 * median(n.map((x) => x.onset))];
    }));
  }
}

const IOWA = "https://theremin.music.uiowa.edu/";
const IOWA_PAGES = { violin: "MISviolin", violin2012: "MISViolin2012", cello: "MIScello", cello2012: "MISCello2012" };
const TINYSOL = "https://zenodo.org/api/records/3685367/files/TinySOL.tar.gz/content";
const curl = (...options) => execFileSync("curl", ["-sS", "--fail", "--retry", "3", ...options], { maxBuffer: 1e8, stdio: ["ignore", "pipe", "inherit"] });

function fetchAll(root) {
  for (const [dir, page] of Object.entries(IOWA_PAGES)) {
    mkdirSync(path.join(root, dir), { recursive: true });
    const links = [...curl(`${IOWA}${page}.html`).toString().matchAll(/href="([^"]*\.arco\.[^"]*\.aiff?)"/g)].map((m) => m[1].replace(/\s+(?=\.)/g, ""));
    const wanted = [...new Set(links)].filter((l) => !l.includes(".stereo."));
    const files = wanted.map((l) => [IOWA + encodeURI(l), path.join(root, dir, path.basename(l))]).filter(([, to]) => !existsSync(to));
    console.log(`${dir}: ${files.length} files to fetch`);
    if (files.length) curl("--parallel", "--parallel-max", "6", ...files.flatMap(([from, to]) => [from, "-o", to]));
  }
  console.log("tinysol");
  mkdirSync(path.join(root, "tinysol"), { recursive: true });
  const archive = path.join(root, "tinysol.tar.gz");
  curl(TINYSOL, "-o", archive);
  execFileSync("tar", ["xzf", archive, "-C", path.join(root, "tinysol"), "./Strings/Violin", "./Strings/Violoncello"]);
  rmSync(archive);
}

const args = process.argv.slice(2);
const alike = args.includes("--alike");
const [command, root] = args.filter((a) => a !== "--alike");
const usage = (command === "fetch" || command === "measure") ? !root : command && !NAMES[command];
if (!isMainThread) parentPort.postMessage(workerData.id ? measureSource(workerData) : playString(workerData));
else if (usage) {
  console.error("npm run reference -- [violin|cello] [--alike]\nnode scripts/reference.mjs fetch DIR\nnode scripts/reference.mjs measure DIR");
  process.exitCode = 1;
} else if (command === "fetch") fetchAll(root);
else if (command === "measure") await measure(root);
else for (const instrument of command ? [command] : ["violin", "cello"]) await report(instrument, alike ? ALIKE_BOWS : BOWS);
