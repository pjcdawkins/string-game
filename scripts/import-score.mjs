/**
 * Convert a solo-violin movement from MusicXML into the performance format
 * read by `npm run recording` (see recording/score.ts), checking it on the way.
 * Needs `unzip` for compressed .mxl files.
 *
 *   node scripts/import-score.mjs
 *
 * To add a piece, put its .mxl beside the others and add an entry to PIECES.
 * `options` are musicxml.ts's ConvertOptions.
 * `changes` are lines to play otherwise than the source has them: [as imported, as played].
 */
import { writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { runnerImport } from "vite";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const scores = path.join(root, "recording/scores");
const { convertMusicXml } = (await runnerImport(path.join(root, "recording/musicxml.ts"))).module;
const { formatScore, parseScore, validateScore } = (await runnerImport(path.join(root, "recording/score.ts"))).module;

const PIECES = [
  {
    file: "bwv1004-1-allemanda",
    source: "bwv1004.mxl",
    from: 0, // first measure of the movement in the file
    count: 34, // 32 bars and two upbeats
    meta: {
      title: "Partita No. 2 in D minor, BWV 1004: Allemanda",
      composer: "J. S. Bach",
      source: "https://musescore.com/musemeister/bach_1004, transcribed by Quasi Cantando",
      licence: "CC0 1.0 Universal",
      key: "D minor",
      style: "baroque",
      stress: "light",
      time: "4/4",
      tempo: "60",
    },
  },
  {
    file: "bwv1004-2-corrente",
    source: "bwv1004.mxl",
    from: 34,
    count: 56, // 54 bars and two upbeats
    meta: {
      title: "Partita No. 2 in D minor, BWV 1004: Corrente",
      composer: "J. S. Bach",
      source: "https://musescore.com/musemeister/bach_1004, transcribed by Quasi Cantando",
      licence: "CC0 1.0 Universal",
      key: "D minor",
      style: "baroque",
      stress: "light",
      time: "3/4",
      tempo: "120",
      articulation: "lifted",
    },
  },
  {
    file: "bwv1004-3-sarabanda",
    source: "bwv1004.mxl",
    from: 90,
    count: 30, // 28 bars and the two of a first ending
    meta: {
      title: "Partita No. 2 in D minor, BWV 1004: Sarabanda",
      composer: "J. S. Bach",
      source: "https://musescore.com/musemeister/bach_1004, transcribed by Quasi Cantando",
      licence: "CC0 1.0 Universal",
      key: "D minor",
      time: "3/4",
      tempo: "46",
      stress: "light",
      beats: "strong strong weak",
      style: "baroque",
      ease: "1",
      rubato: "1",
    },
    changes: [
      // bar 3, the user's reading: two slurs over held notes, then the D5 alone
      ["3  | A4/8 Bb4/8 Bb4/8 A4/8 A4/8 D5/8", "3  | A4/8( Bb4/8) Bb4/8( A4/8) A4/8 D5/8"],
      ["+  | [D4 F4]/4 [C4 E4]/4 [Bb3 D4]/4", "+  | [D4 F4]/4 [C4 E4]/4 [Bb3 D4]/8 r/8"],
    ],
  },
  {
    file: "bwv1004-4-giga",
    source: "bwv1004.mxl",
    from: 120,
    count: 42, // 40 bars and two upbeats
    meta: {
      title: "Partita No. 2 in D minor, BWV 1004: Giga",
      composer: "J. S. Bach",
      source: "https://musescore.com/musemeister/bach_1004, transcribed by Quasi Cantando",
      licence: "CC0 1.0 Universal",
      key: "D minor",
      style: "baroque",
      stress: "strong",
      time: "12/8",
      tempo: "126", // dotted quarter = 84
      articulation: "lifted",
    },
  },
  {
    file: "bwv1005-4-allegro-assai",
    source: "bwv1005.mxl",
    from: 423,
    count: 102,
    meta: {
      title: "Sonata No. 3 in C major, BWV 1005: Allegro assai",
      composer: "J. S. Bach",
      source: "https://musescore.com/musemeister/bach_1005, transcribed by Quasi Cantando",
      licence: "CC0 1.0 Universal",
      key: "C major",
      style: "baroque",
      time: "3/4",
      tempo: "130",
    },
  },
  {
    file: "paganini-op1-24",
    source: "paganini-op1-24.mxl",
    from: 0,
    count: 158,
    meta: {
      title: "Caprice No. 24 in A minor, Op. 1 No. 24",
      composer: "N. Paganini",
      source: "https://musescore.com/user/13502736/scores/5582243, transcribed by Quasi Cantando",
      licence: "CC0 1.0 Universal",
      key: "A minor",
      stress: "light",
      soft: "0.7",
      repeats: "yes",
      ease: "1",
      rubato: "1",
      time: "2/4",
      tempo: "130", // the theme's; each variation has its own
    },
    options: {
      parts: /^(Tema|Var\. \d+|Finale)$/,
      partMeta: { "Var. 3": { strings: "G D" } }, // sempre sul G e D
      struck: ["Var. 8"],
      legato: [[125, 131]],
    },
    changes: [
      // the last chord gets a bow of its own, after the trill
      ["157 | A3/2tr", "157 | A3/2tr)"],
      ["158 | [A3 E4 C#5 A5]/8) r/8 r/4", "158 | [A3 E4 C#5 A5]/8 r/8 r/4"],
    ],
  },
  {
    file: "la-folia",
    source: "la-folia.mxl",
    from: 0,
    count: 212,
    meta: {
      title: "La Folia",
      composer: "A. Corelli, arr. F. Kreisler",
      source: "https://musescore.com/user/33798709/scores/6033109, transcribed by David Bookstaber",
      licence: "CC BY-NC-SA 4.0",
      key: "D minor",
      stress: "light",
      soft: "0.7", // its softest mark is mp
      time: "3/4",
      tempo: "60",
    },
    options: {
      dynamics: { mp: "p", mf: "f", ff: "f" },
      marks: true,
      topOrnaments: true,
      spread: true,
      // the source has double bars, metres and tempos, but no names. The theme leans on its
      // second beat, as a sarabande does.
      sections: {
        1: { name: "Theme", meta: { tempo: "60", beats: "strong strong weak" } },
        17: { name: "Var. 1", meta: { tempo: "110", beats: "strong strong weak" } },
        33: { name: "Var. 2", meta: { tempo: "110" } },
        49: { name: "Var. 3", meta: { tempo: "110" } },
        65: { name: "Var. 4", meta: { tempo: "70" } },
        81: { name: "Var. 5", meta: { tempo: "110" } },
        97: { name: "Var. 6", meta: { tempo: "90" } },
        113: { name: "Var. 7", meta: { tempo: "90" } },
        129: { name: "Var. 8", meta: { tempo: "80" } },
        145: { name: "Theme again", meta: { tempo: "80", beats: "strong strong weak" } },
        161: { name: "Var. 9", meta: { tempo: "80" } },
        169: { name: "Var. 10", meta: { tempo: "110" } },
        177: { name: "Var. 11", meta: { tempo: "70" } },
        185: { name: "Var. 12", meta: { tempo: "100" } },
        197: { name: "Finale", meta: { tempo: "70" } },
        205: { name: "Coda", meta: { tempo: "70", beats: "strong strong weak" } },
      },
    },
    changes: [
      // as bar 47, or three grace notes would have 23 ms each
      ["31 | F5/8.( E5/16) {D5 E5 F5}E5/4..tr( D5/16)", "31 | F5/8( E5/8) {D5 E5 F5}E5/4..tr( D5/16)"],
      // the upbeat has its own bow, so that the variation can start on a down bow
      ["160 | D5/2^ r/8. A4/16(", "160 | D5/2^ r/8. A4/16"],
      ["161 | p D5/8) A4/8'( D4/8') D5/8tu( C#5/8) E4/8'( A3/8') C#5/8tu(", "161 | p D5/8 A4/8'( D4/8') D5/8tu( C#5/8) E4/8'( A3/8') C#5/8tu("],
    ],
  },
];

for (const { file, source, from, count, meta, options, changes = [] } of PIECES) {
  const xml = execFileSync("unzip", ["-p", path.join(scores, source), "score.xml"], {
    encoding: "utf8",
    maxBuffer: 2 ** 26,
  });
  const score = { meta, sections: convertMusicXml(xml, from, count, options) };
  let text = formatScore(score);
  for (const [imported, played] of changes) {
    if (text.split(`${imported}\n`).length !== 2) throw new Error(`${file}: not there exactly once: ${imported}`);
    text = text.replace(`${imported}\n`, `${played}\n`);
  }
  const problems = validateScore(parseScore(text));
  if (problems.length) throw new Error(`${file}:\n${problems.join("\n")}`);
  const header = "# Generated by scripts/import-score.mjs; see README.md here.\n";
  await writeFile(path.join(scores, `${file}.txt`), header + text);
  console.log(`${file}.txt written`);
}
