/**
 * Convert a movement for violin or cello alone from MusicXML into the performance format
 * read by `npm run recording` (see recording/score.ts), checking it on the way.
 * Needs `unzip` for compressed .mxl files.
 *
 *   node scripts/import-score.mjs
 *
 * To add a piece, put its .mxl beside the others and add an entry to PIECES.
 * `options` are musicxml.ts's ConvertOptions.
 * `daCapo` is how many of the first measures are played again at the end, without repeats.
 * `inside` is the score's name in the .mxl, if not score.xml. `verses` plays it all twice, as sung.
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

/** The first Cello Suite. The `changes` are slips in the source: each breaks the pattern around it, and
 * the Mutopia Project's edition has it as here (recording/README.md, "Scores"). `from` and `count` are measures of the file, upbeats included. */
const suite = (n, name, from, count, meta, rest) => ({
  file: `bwv1007-${n}-${name.toLowerCase().replace("é", "e").replace(/ .*/, "")}`,
  source: "bwv1007.mxl",
  from,
  count,
  meta: {
    title: `Cello Suite No. 1 in G major, BWV 1007: ${name}`,
    composer: "J. S. Bach",
    source: "https://musescore.com/score/1640691, transcribed by mooing",
    licence: "CC0 1.0 Universal",
    instrument: "cello",
    key: "G major",
    style: "baroque",
    ...meta,
  },
  ...rest,
});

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
      phrasing: "0.5",
      swell: "1", harmony: "2",
      time: "4/4",
      tempo: "58.5",
    },
    // a reading of what a single line only implies, a chord a beat: see README, "Pillars and ornament"
    chords: {
      1: "Dm . A7 .",
      2: "Dm Bb A7 .",
      3: "Dm . Em7b5 C7",
      4: "F . Gm .",
      5: "C7 F Gm C7",
      6: "F Dm A7 .",
      7: "Dm . E7 .",
      8: "Am Dm G C",
      9: "F Dm E7 .",
      10: ". . . .",
      11: "F Em Dm C",
      12: "Bo Am Dm Bb",
      13: ". . . .",
      14: "E7 . . .",
      15: "Am E7 Am A7",
      16: "Dm G#o7 A .",
      17: "A7 . . .",
      18: "Gm Bb Cm F7",
      19: "Bb Eb Cm D",
      20: "D7 . Eb Dm",
      21: "Cm Bb Eb D7",
      22: ". . Gm .",
      23: "Gm . C7 .",
      24: "F . C7 .",
      25: "Dm . Am F7",
      26: "Bb . C7 .",
      27: "F C7 . Dm",
      28: "Bm7b5 A7 . Dm",
      29: "Gm7 F7 . Bb",
      30: "Em7b5 D7 Gm Eb",
      31: ". . A7 .",
      32: "Dm A Dm .",
    },
    changes: [
      // where phrases start, and ",," after a full close: see README, "The Allemanda's phrases"
      ["1  | [D4 D4]/8. E4/16 F4/16 G4/16 A4/16 Bb4/16 C#4/16 Bb4/16( A4/16 G4/16) E5/8. G4/16", "1  | [D4 D4]/8. E4/16 F4/16 G4/16 A4/16 Bb4/16 C#4/16 Bb4/16( A4/16 G4/16) E5/8. , G4/16"],
      ["9  | A4/16( G4/16 F4/16 G4/32 A4/32 D4/16) C5/16 B4/16 A4/16 G#4/16( F#4/16 E4/16 F#4/16 G#4/16 A4/16 B4/16 C5/16", "9  | A4/16( G4/16 F4/16 G4/32 A4/32 D4/16) C5/16 B4/16 A4/16 , G#4/16( F#4/16 E4/16 F#4/16 G#4/16 A4/16 B4/16 C5/16"],
      ["12 | F4/16( G4/32 A4/32 B4/16) D5/16 E4/16( F#4/32 G#4/32 A4/16) C5/16 D4/16( C#4/16 D4/16) F4/16 Bb4/16 C5/16 D5/16 Bb4/16", "12 | F4/16( G4/32 A4/32 B4/16) D5/16 E4/16( F#4/32 G#4/32 A4/16) C5/16 D4/16( C#4/16 D4/16) F4/16 , Bb4/16 C5/16 D5/16 Bb4/16"],
      ["18 | G4/16( F4/16) E4/16( D4/16) F5/16 A4/16 Bb4/16 D4/16 C4/16( G4/16 Bb4/16) Eb5/16 A4/16 C5/16 F5/16 Eb5/16", "18 | G4/16( F4/16) E4/16( D4/16) F5/16 A4/16 Bb4/16 D4/16 , C4/16( G4/16 Bb4/16) Eb5/16 A4/16 C5/16 F5/16 Eb5/16"],
      ["31 | Bb4/16( A4/16 Bb4/16) Eb5/16 G5/16( F#5/16 G5/16) Bb5/16 C#5/16( A4/32 B4/32 C#5/16) E5/16 G4/16 Bb4/32( A4/32 G4/16) F4/32( E4/32", "31 | Bb4/16( A4/16 Bb4/16) Eb5/16 G5/16( F#5/16 G5/16) Bb5/16 , C#5/16( A4/32 B4/32 C#5/16) E5/16 G4/16 Bb4/32( A4/32 G4/16) F4/32( E4/32"],
      ["6  | A4/16( G4/16 F4/16) A4/16 D5/16 F4/16 E4/16 D4/16 C#4/16 E5/16 F5/16 G5/16 A4/16 G5/16 F5/16 E5/16", "6  | A4/16( G4/16 F4/16) ,, A4/16 D5/16 F4/16 E4/16 D4/16 C#4/16 E5/16 F5/16 G5/16 A4/16 G5/16 F5/16 E5/16"],
      ["15 | C6/16( B5/32 A5/32 G#5/16) A5/16 C5/16t( D5/16t E5/16t) D5/16t( C5/16t B4/16t) A4/8. B4/16 C#5/16 D5/16 E5/16 G4/16", "15 | C6/16( B5/32 A5/32 G#5/16) A5/16 C5/16t( D5/16t E5/16t) D5/16t( C5/16t B4/16t) A4/8. ,, B4/16 C#5/16 D5/16 E5/16 G4/16"],
      ["23 | G4/8. A4/16 Bb4/16 C5/16 D5/16 F4/16 E4/16 C4/16 E4/16 G4/16 Bb4/16( E5/32 F5/32 G5/16) Bb4/16", "23 | G4/8. ,, A4/16 Bb4/16 C5/16 D5/16 F4/16 E4/16 C4/16 E4/16 G4/16 Bb4/16( E5/32 F5/32 G5/16) Bb4/16"],
      ["28 | B4/16( D5/16 F5/16) A5/16 G5/16 E5/16 C#5/16 G5/16 D4/16( A4/16 C#5/16) G5/16 F5/16 C#5/16 D5/16 Bb4/16", "28 | , B4/16( D5/16 F5/16) A5/16 G5/16 E5/16 C#5/16 G5/16 D4/16( A4/16 C#5/16) G5/16 F5/16 C#5/16 D5/16 Bb4/16"],
    ],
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
      tempo: "117",
      articulation: "lifted",
      phrasing: "0.3",
      swell: "1",
      harmony: "2",
    },
    chords: {
      1: "Dm A7 .",
      2: "Dm A7 .",
      3: "Dm Gm Em7b5",
      4: "A . A7",
      5: "Dm . .",
      6: "F . F7",
      7: "Bb . .",
      8: "F . F7",
      9: "Bb . .",
      10: "C7 . .",
      11: "F C .",
      12: "F . .",
      13: "D7 . .",
      14: "Gm . .",
      15: "A7 . .",
      16: "Dm . .",
      17: "E7 . .",
      18: "Am . .",
      19: "E7 . .",
      20: "Am . .",
      21: "Dm Bb Dm",
      22: "E7 . .",
      23: "Am . E7",
      24: "Am . .",
      25: "A E7 .",
      26: "A A7 .",
      27: "Dm A7 .",
      28: "Dm . .",
      29: "F7 . .",
      30: "Bb . .",
      31: "D7 . .",
      32: "Gm . .",
      33: "F . .",
      34: "Eb . Cm",
      35: "D7 . .",
      36: "Gm . D7",
      37: "Gm . .",
      38: "C7 . .",
      39: "F . .",
      40: "A7 . .",
      41: "Dm . .",
      42: "C7 . F7",
      43: "Bb . G#o7",
      44: "A . A7",
      45: "A7 . .",
      46: "Dm . .",
      47: "D7 . .",
      48: "Gm . .",
      49: "C#o7 . .",
      50: "Dm . A7",
      51: "Bb G#o7 .",
      52: "C#o7 . .",
      53: "Dm . A7",
      54: "Dm . .",
    },
    changes: [
      // where phrases start, and ",," after a full close: see README, "The Corrente's phrases"
      ["5  | F4/8t D4/8t( E4/8t F4/8t G4/8t A4/8t Bb4/8t C5/8t D5/8t)", "5  | F4/8t , D4/8t( E4/8t F4/8t G4/8t A4/8t Bb4/8t C5/8t D5/8t)"],
      ["13 | D4/8. F#4/16 A4/8. C5/16 Bb4/8. A4/16", "13 | ,, D4/8. F#4/16 A4/8. C5/16 Bb4/8. A4/16"],
      ["17 | G#3/8t) D5/8t E5/8t F5/8t( E5/8t D5/8t) C5/8t( D5/8t B4/8t)", "17 | G#3/8t) , D5/8t E5/8t F5/8t( E5/8t D5/8t) C5/8t( D5/8t B4/8t)"],
      ["29 | A3/8t Eb5/8t D5/8t C5/8t( Bb4/8t A4/8t) G5/8t( F5/8t Eb5/8t)", "29 | , A3/8t Eb5/8t D5/8t C5/8t( Bb4/8t A4/8t) G5/8t( F5/8t Eb5/8t)"],
      ["37 | G5/8t D5/8t( C5/8t Bb4/8t A4/8t G4/8t F4/8t E4/8t D4/8t)", "37 | G5/8t ,, D5/8t( C5/8t Bb4/8t A4/8t G4/8t F4/8t E4/8t D4/8t)"],
      ["45 | G4/8t( F#4/8t G4/8t) C#4/8t G4/8t( A4/8t Bb4/8t A4/8t G4/8t)", "45 | , G4/8t( F#4/8t G4/8t) C#4/8t G4/8t( A4/8t Bb4/8t A4/8t G4/8t)"],
      ["50 | A5/8t( G5/8t F5/8t) E5/8t( F5/8t D5/8t) A4/8t( D5/8t C#5/8t)", "50 | , A5/8t( G5/8t F5/8t) E5/8t( F5/8t D5/8t) A4/8t( D5/8t C#5/8t)"],
    ],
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
      tempo: "45.5",
      stress: "light",
      beats: "strong strong weak",
      style: "baroque",
      ease: "1",
      rubato: "0.5",
      phrasing: "0.5",
      swell: "1", harmony: "2",
    },
    // a reading: see README, "The Sarabanda's phrases"
    chords: {
      "1": "Dm Gm .",
      "2": "C#o7 A7 .",
      "3": "Dm Am Bb",
      "4": "Cm D7 .",
      "5": "Gm . A7",
      "6": "C#o7 A7 .",
      "7": "Dm C#o7 Dm",
      "8": "A . .",
      "9": "A7 . .",
      "10": "D7 G7 .",
      "11": "C Dm7 G7",
      "12": "C C7 .",
      "13": "D7 Gm Eb",
      "14": "Cm D7 .",
      "15": "Cm Gm D7",
      "16": "Gm . .",
      "17": "C7 . .",
      "18": "F D7 .",
      "19": "G E7 Am",
      "20": "A Gm A7",
      "21": "C#o7 Dm .",
      "22": "Eb . C#o7",
      "23": "Dm . A7",
      "24a": "Dm . A7",
      "25a": "A7 . .",
      "24": "Dm . .",
      "25": "Bb Gm A7",
      "26": "Dm G#o7 .",
      "27": "A7 . .",
      "28": "Dm . .",
    },
    changes: [
      // bar 3, the user's reading: two slurs over held notes, then the D5 alone
      ["3  | A4/8 Bb4/8 Bb4/8 A4/8 A4/8 D5/8", "3  | A4/8( Bb4/8) Bb4/8( A4/8) A4/8 D5/8"],
      ["+  | [D4 F4]/4 [C4 E4]/4 [Bb3 D4]/4", "+  | [D4 F4]/4 [C4 E4]/4 [Bb3 D4]/8 r/8"],
      // where only the repeat divides the music, and where phrases start
      ["section C repeat", "section C repeat\njoined: yes"],
      ["section D", "section D\njoined: yes"],
      ["5  | [G3 D4 Bb4]/8 D5/16( C5/16 Bb4/16 A4/16 G4/16 F4/16 E4/16 D4/16 C#4/16 D4/16)", "5  | [G3 D4 Bb4]/8 , D5/16( C5/16 Bb4/16 A4/16 G4/16 F4/16 E4/16 D4/16 C#4/16 D4/16)"],
      ["13 | [C5 F#5]/4tr [Bb4 G5]/8( D5/8) [G4 Eb5]/8( Bb4/8)", "13 | [C5 F#5]/4tr [Bb4 G5]/8( D5/8) , [G4 Eb5]/8( Bb4/8)"],
      ["16 | G5/4 G3/4~ G3/16 G4/32( A4/32 Bb4/32 C5/32 D5/32 F4/32)", "16 | G5/4 G3/4~ G3/16 ,, G4/32( A4/32 Bb4/32 C5/32 D5/32 F4/32)"],
      ["22 | G3/16 Bb4/16( Eb5/16 G5/16 Eb5/16 Bb4/16 G4/16 Eb4/16) Bb5/16 C#5/32( D5/32 E5/16) G4/16", "22 | , G3/16 Bb4/16( Eb5/16 G5/16 Eb5/16 Bb4/16 G4/16 Eb4/16) Bb5/16 C#5/32( D5/32 E5/16) G4/16"],
      ["24a | D5/8. C5/16( Bb4/16 A4/16 G4/16 F4/16 E4/16 D4/16 C#4/16 D4/32 E4/32)", "24a | D5/8. ,, C5/16( Bb4/16 A4/16 G4/16 F4/16 E4/16 D4/16 C#4/16 D4/32 E4/32)"],
      ["24 | D5/16 D4/16 F4/16 A4/16 G4/16( F4/16 E4/16 D4/16 C4/16 Bb3/16) C4/16( A3/16)", "24 | D5/16 ,, D4/16 F4/16 A4/16 G4/16( F4/16 E4/16 D4/16 C4/16 Bb3/16) C4/16( A3/16)"],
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
      tempo: "123", // dotted quarter = 82
      articulation: "lifted",
      phrasing: "0.3",
      swell: "1",
      harmony: "2",
    },
    // a reading: see README, "The Giga's phrases"
    chords: {
      1: "Dm . A7 .",
      2: "A A7 Dm .",
      3: "Dm Gm C F",
      4: "Bb Em7b5 A A7",
      5: "Dm A7 Dm .",
      6: "C . F .",
      7: "Gm Dm C7 F",
      8: "C C7 F .",
      9: "Bb . Gm .",
      10: "C7 . F .",
      11: "C7 . F .",
      12: "Bb Em7b5 Am D7",
      13: "Gm C7 F .",
      14: "Gm . C7 .",
      15: "A7 . Dm .",
      16: "E7 . Am .",
      17: "F Dm E7 .",
      18: "Am E7 Am E7",
      19: "Am E7 A7 .",
      20: "Dm . A .",
      21: "A A7 . .",
      22: "A7 . Dm .",
      23: "D7 . . .",
      24: "Gm D7 . Cm",
      25: "D7 . Gm .",
      26: "D7 . Gm .",
      27: "Cm F7 Bb Eb",
      28: "Am7b5 D7 Gm .",
      29: "Cm . D7 .",
      30: "Gm D7 Gm .",
      31: "C7 . F Bb",
      32: "A7 . Dm .",
      33: "Gm C7 F Bb",
      34: "Em7b5 A7 Dm .",
      35: "Bb A7 Gm .",
      36: "A7 . Dm C",
      37: "Bb Am Gm Eb",
      38: "A7 . Dm G#o7",
      39: "G#o7 . A7 .",
      40: "Dm . . .",
    },
    changes: [
      // where phrases start
      ["3  | D4/8 F5/16 E5/16 D5/16 F5/16 Bb5/16 A5/16 G5/16 F5/16 E5/16 D5/16 C5/16 D5/16 E5/16 D5/16 C5/16 E5/16 A5/16 G5/16 F5/16 E5/16 D5/16 C5/16", "3  | D4/8 , F5/16 E5/16 D5/16 F5/16 Bb5/16 A5/16 G5/16 F5/16 E5/16 D5/16 C5/16 D5/16 E5/16 D5/16 C5/16 E5/16 A5/16 G5/16 F5/16 E5/16 D5/16 C5/16"],
      ["5  | F4/16 A4/16( G4/16 F4/16 E4/16 D4/16) A3/8 D5/8 C#5/8 D4/8. E4/16 F4/16 G4/16 A4/16 Bb4/16 C5/16 D5/16 E5/16 F5/16", "5  | F4/16 A4/16( G4/16 F4/16 E4/16 D4/16) A3/8 D5/8 C#5/8 D4/8. , E4/16 F4/16 G4/16 A4/16 Bb4/16 C5/16 D5/16 E5/16 F5/16"],
      ["9  | D4/16( Eb4/16 F4/16) Bb4/16 F4/16 D4/16 Bb3/16( C4/16 D4/16) F4/16 D4/16 Bb3/16 G3/16 Bb3/16 D4/16 G4/16 Bb4/16 D5/16 G5/16 Bb5/16 G5/16 D5/16 Bb4/16 G4/16", "9  | ,, D4/16( Eb4/16 F4/16) Bb4/16 F4/16 D4/16 Bb3/16( C4/16 D4/16) F4/16 D4/16 Bb3/16 G3/16 Bb3/16 D4/16 G4/16 Bb4/16 D5/16 G5/16 Bb5/16 G5/16 D5/16 Bb4/16 G4/16"],
      ["12 | f Bb4/16( D5/16 F5/16) A5/16 Bb5/16 D6/16 E5/16( D5/16 E5/16) D6/16 E5/16 D6/16 A4/16( C5/16 E5/16) G5/16 A5/16 C6/16 D5/16( C5/16 D5/16) C6/16 D5/16 C6/16", "12 | , f Bb4/16( D5/16 F5/16) A5/16 Bb5/16 D6/16 E5/16( D5/16 E5/16) D6/16 E5/16 D6/16 A4/16( C5/16 E5/16) G5/16 A5/16 C6/16 D5/16( C5/16 D5/16) C6/16 D5/16 C6/16"],
      ["17 | F5/16( G5/16 A5/16) E5/16 F5/16 A5/16 D5/16( E5/16 F5/16) C#5/16 D5/16 F5/16 G#4/8. A4/16 B4/16 C5/16 D5/16( E5/16 F5/16) D5/16 B5/16 D5/16", "17 | , F5/16( G5/16 A5/16) E5/16 F5/16 A5/16 D5/16( E5/16 F5/16) C#5/16 D5/16 F5/16 G#4/8. A4/16 B4/16 C5/16 D5/16( E5/16 F5/16) D5/16 B5/16 D5/16"],
      ["22 | G4/16 A4/16 Bb4/16 A4/16 G4/16 Bb4/16 E5/16 D5/16 C#5/16 B4/16 A4/16 G4/16 F4/16 E4/16 F4/16 G4/16 A4/16 F4/16 D4/8. D5/16 C5/16 Bb4/16", "22 | G4/16 A4/16 Bb4/16 A4/16 G4/16 Bb4/16 E5/16 D5/16 C#5/16 B4/16 A4/16 G4/16 F4/16 E4/16 F4/16 G4/16 A4/16 F4/16 D4/8. , D5/16 C5/16 Bb4/16"],
      ["25 | F#4/16( A4/16 D5/16) F#5/16 A5/16 C6/16 D5/16( C5/16 D5/16) C6/16 D5/16 C6/16 G4/16( Bb4/16 D5/16) F#5/16 G5/16 Bb5/16 D5/16( C5/16 D5/16) Bb5/16 D5/16 Bb5/16", "25 | , F#4/16( A4/16 D5/16) F#5/16 A5/16 C6/16 D5/16( C5/16 D5/16) C6/16 D5/16 C6/16 G4/16( Bb4/16 D5/16) F#5/16 G5/16 Bb5/16 D5/16( C5/16 D5/16) Bb5/16 D5/16 Bb5/16"],
      ["27 | f C4/16( Eb4/16 G4/16) Bb4/16 C5/16 Eb5/16 F4/16( Eb4/16 F4/16) Eb5/16 F4/16 Eb5/16 Bb3/16( D4/16 F4/16) A4/16 Bb4/16 D5/16 Eb4/16( D4/16 Eb4/16) D5/16 Eb4/16 D5/16", "27 | , f C4/16( Eb4/16 G4/16) Bb4/16 C5/16 Eb5/16 F4/16( Eb4/16 F4/16) Eb5/16 F4/16 Eb5/16 Bb3/16( D4/16 F4/16) A4/16 Bb4/16 D5/16 Eb4/16( D4/16 Eb4/16) D5/16 Eb4/16 D5/16"],
      ["30 | Bb5/16( A5/16) C6/16( Bb5/16 A5/16 G5/16) D5/16 G5/16 F#5/16 G5/16 A5/16 F#5/16 G5/16 Eb5/16( D5/16 C5/16 Bb4/16 A4/16) Bb4/16 G4/16 A4/16 Bb4/16 C5/16 D5/16", "30 | Bb5/16( A5/16) C6/16( Bb5/16 A5/16 G5/16) D5/16 G5/16 F#5/16 G5/16 A5/16 F#5/16 G5/16 ,, Eb5/16( D5/16 C5/16 Bb4/16 A4/16) Bb4/16 G4/16 A4/16 Bb4/16 C5/16 D5/16"],
      ["35 | Bb3/16( F4/16 D5/16) F5/16 E5/16 C#5/16 A3/16( F4/16 D5/16) F5/16 E5/16 C#5/16 G3/16( F4/16 D5/16) F5/16 E5/16 D5/16 Bb5/16 A5/16( G5/16 F5/16 E5/16 D5/16)", "35 | , Bb3/16( F4/16 D5/16) F5/16 E5/16 C#5/16 A3/16( F4/16 D5/16) F5/16 E5/16 C#5/16 G3/16( F4/16 D5/16) F5/16 E5/16 D5/16 Bb5/16 A5/16( G5/16 F5/16 E5/16 D5/16)"],
    ],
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
  suite(1, "Prélude", 0, 42, { stress: "light", time: "4/4", tempo: "72" }, {
    options: { marks: true },
    changes: [
      ["5  | G2/16( G3/16 B3/16) A3/16 B3/16 G3/16 F#3/16 G3/16 E3/16 G3/16 F#3/16 G3/16 B2/16 D3/16 C#3/16 B2/16", "5  | G2/16( E3/16 B3/16) A3/16 B3/16 G3/16 F#3/16 G3/16 E3/16 G3/16 F#3/16 G3/16 B2/16 D3/16 C#3/16 B2/16"],
      ["B3/16 D3/16( F3/16 E3/16) F3/16 D3/16 G#3/16 F3/16", "B3/16 D3/16( F3/16 E3/16) F3/16 D3/16 G#3/16 D3/16"], // bar 11
    ],
  }),
  suite(2, "Allemande", 42, 34, { stress: "light", phrasing: "0.5", swell: "1", harmony: "2", time: "4/4", tempo: "64.25" }, {
    // a reading, as in the violin's Allemanda: see README, "The cello's Allemande"
    chords: {
      1: "G . . .",
      2: ". . . D",
      3: "Am . D7 .",
      4: "G . . .",
      5: "Am . B7 .",
      6: "Em . . .",
      7: ". A7 . .",
      8: "D . . D7",
      9: "G . A7 .",
      10: ". . . .",
      11: "D . . D7",
      12: "G . . .",
      13: "A7 . . .",
      14: "D . D7 .",
      15: "G A7 . D",
      16: ". . . .",
      17: "D . . D7",
      18: "G . . G7",
      19: "C Am D7 .",
      20: "E7 . Am .",
      21: "Bo . E7 .",
      22: "Am . Bb .",
      23: "E7 Bo Am E7",
      24: "Am . D7 .",
      25: "G . . G7",
      26: "C . Am .",
      27: "D G Em .",
      28: "C Am D7 .",
      29: "G D7 G A7",
      30: "D G7 C Am",
      31: "F#m7b5 D7 G D7",
      32: "G . . .",
    },
    changes: [
      ["[A2 D3 B3]/8. r/16 E3/16 G3/16 A3/16 C#4/16", "[G2 D3 B3]/8. r/16 E3/16 G3/16 A3/16 C#4/16"], // bar 29
      // where phrases start
      ["4  | B3/16( G3/16) G3/16( D3/16) D3/16( B2/16) B2/16( G2/16) G2/8. B3/16 C4/16 B3/16 A3/16 G3/16", "4  | B3/16( G3/16) G3/16( D3/16) D3/16( B2/16) B2/16( G2/16) G2/8. ,, B3/16 C4/16 B3/16 A3/16 G3/16"],
      ["6  | G3/16( E3/16) E3/16( B2/16) B2/16( G2/16) G2/16( E2/16) E2/8. B2/16 E3/16 G3/16 F#3/16 A3/16", "6  | G3/16( E3/16) E3/16( B2/16) B2/16( G2/16) G2/16( E2/16) E2/8. , B2/16 E3/16 G3/16 F#3/16 A3/16"],
      ["8  | F#3/8mo D3/16 E3/16 F#3/16 D3/16 G3/16 E3/16 F#3/16 D3/16 F#3/16 G3/16 A3/16 B3/16 C4/16 A3/16", "8  | F#3/8mo , D3/16 E3/16 F#3/16 D3/16 G3/16 E3/16 F#3/16 D3/16 F#3/16 G3/16 A3/16 B3/16 C4/16 A3/16"],
      ["13 | E2/16 G2/16( A2/16 B2/16 C#3/16 D3/16 E3/16 F#3/16 G3/16 A3/16 C#4/16 D4/16 E4/16 A3/16) G4/8", "13 | , E2/16 G2/16( A2/16 B2/16 C#3/16 D3/16 E3/16 F#3/16 G3/16 A3/16 C#4/16 D4/16 E4/16 A3/16) G4/8"],
      ["22 | [A2 E3 C4]/8. B3/16 A3/16 G3/16 F3/16 E3/16 F3/16 D3/16 Bb3/16 A3/16 Bb3/16( C4/16 D4/16) A3/16", "22 | [A2 E3 C4]/8. , B3/16 A3/16 G3/16 F3/16 E3/16 F3/16 D3/16 Bb3/16 A3/16 Bb3/16( C4/16 D4/16) A3/16"],
      ["24 | [A2 E3 A3]/8. B3/16 C4/16 B3/16 C4/16 G3/16 F#3/16( G3/16 A3/16) E3/16 D3/16 C3/16 B2/16 A2/16", "24 | [A2 E3 A3]/8. ,, B3/16 C4/16 B3/16 C4/16 G3/16 F#3/16( G3/16 A3/16) E3/16 D3/16 C3/16 B2/16 A2/16"],
      ["29 | G2/16( D3/16 F#3/16) A3/16 C4/16 A3/16 G3/16 F#3/16 [G2 D3 B3]/8. r/16 E3/16 G3/16 A3/16 C#4/16", "29 | G2/16( D3/16 F#3/16) A3/16 C4/16 A3/16 G3/16 F#3/16 [G2 D3 B3]/8. r/16 ,, E3/16 G3/16 A3/16 C#4/16"],
    ],
  }),
  suite(3, "Courante", 76, 44, { stress: "light", time: "3/4", tempo: "117", phrasing: "0.3", swell: "1", harmony: "2" }, {
    // a reading: see README, "The cello's Courante"
    chords: {
      1: "G . .",
      2: "G . .",
      3: "C . .",
      4: "D . D7",
      5: "Am . D7",
      6: "G . C",
      7: "D G D7",
      8: "G . .",
      9: "A . D",
      10: "D A D",
      11: "Em . A7",
      12: "D . G",
      13: "D . A",
      14: "D . .",
      15: "D . .",
      16: "A7 . D",
      17: "A D A7",
      18: "D . .",
      19: "D . .",
      20: "D7 . .",
      21: "G . D",
      22: "G . .",
      23: "B7 . .",
      24: "Em . .",
      25: "F . .",
      26: "B7 . .",
      27: "Em . B7",
      28: "Em . .",
      29: "G7 . .",
      30: "C . .",
      31: "A7 . .",
      32: "F#o . .",
      33: "G7 . C",
      34: "F#o D7 G",
      35: "Am . D7",
      36: "G . .",
      37: "G . .",
      38: "D7 . G",
      39: "Bm . Em7",
      40: "Am . D7",
      41: "G C D7",
      42: "G . .",
    },
    changes: [
      ["27 | G2/8 B3/8 G3/16( F#3/16) E3/16( D3/16) B2/8 D#3/8", "27 | G2/8 B3/8 A3/16( G3/16) F#3/16( E3/16) B2/8 D#3/8"],
      // where phrases start
      ["8  | [G2 G3]/4. B3/16( A3/16 G3/16 F#3/16 E3/16 D3/16)", "8  | [G2 G3]/4. ,, B3/16( A3/16 G3/16 F#3/16 E3/16 D3/16)"],
      ["14 | D3/16( E3/16 D3/16) F#3/16 D3/16( E3/16 D3/16) G3/16 D3/16( E3/16 D3/16) A3/16", "14 | , D3/16( E3/16 D3/16) F#3/16 D3/16( E3/16 D3/16) G3/16 D3/16( E3/16 D3/16) A3/16"],
      ["23 | A3/8 F#3/8 D#3/16 A3/16( B3/16 C4/16 B3/16 A3/16 G3/16 F#3/16)", "23 | , A3/8 F#3/8 D#3/16 A3/16( B3/16 C4/16 B3/16 A3/16 G3/16 F#3/16)"],
      ["28 | E2/4. E3/16( F#3/16 G3/16 A3/16 B3/16 C4/16)", "28 | E2/4. ,, E3/16( F#3/16 G3/16 A3/16 B3/16 C4/16)"],
      ["36 | G2/16( A2/16 G2/16) B2/16 G2/16( A2/16 G2/16) C3/16 G2/16( A2/16 G2/16) D3/16", "36 | , G2/16( A2/16 G2/16) B2/16 G2/16( A2/16 G2/16) C3/16 G2/16( A2/16 G2/16) D3/16"],
    ],
  }),
  // the source's 30 is very slow
  suite(4, "Sarabande", 120, 16, { stress: "light", time: "3/4", tempo: "42", beats: "strong strong weak", ease: "1", rubato: "0.5", phrasing: "0.5", swell: "1", harmony: "2" }, {
    // a reading: see README, "The cello's Sarabande"
    chords: {
      1: "G C .",
      2: "F#o G .",
      3: "G7 C .",
      4: "F#o D .",
      5: "D7 G .",
      6: "Em A7 .",
      7: "A7 D C#o",
      8: "A D .",
      9: "D D7 .",
      10: "G B7 .",
      11: "B7 . Em",
      12: "Em . .",
      13: "Bo C .",
      14: "G#o7 Am .",
      15: "D7 G F#o",
      16: "D G .",
    },
    changes: [
      // where phrases start
      ["5  | A3/16 F#3/16( D3/16 C3/16) B2/8. G2/16 B2/16( D3/16 G3/16 A3/16)", "5  | , A3/16 F#3/16( D3/16 C3/16) B2/8. G2/16 B2/16( D3/16 G3/16 A3/16)"],
      ["13 | [B2 D3]/8. E3/32( F3/32) [C2 G2 E3]/8. F#3/16 G3/16( A3/16 B3/16 C4/16)", "13 | ,, [B2 D3]/8. E3/32( F3/32) [C2 G2 E3]/8. F#3/16 G3/16( A3/16 B3/16 C4/16)"],
    ],
  }),
  suite(5, "Menuets I and II", 136, 48, { stress: "light", time: "3/4", tempo: "120", articulation: "light" }, {
    daCapo: 24,
    changes: [19, 67].map((bar) => [`${bar} | C#3/8( D3/8 A3/4) E3/8( F#3/16 G3/16)`, `${bar} | C#3/8( E3/8 A3/4) E3/8( F#3/16 G3/16)`]),
    options: {
      sections: {
        1: { name: "Menuet I" },
        9: { name: "Menuet I, second half" },
        25: { name: "Menuet II", meta: { key: "G minor" } },
        33: { name: "Menuet II, second half", meta: { key: "G minor" } },
      },
    },
  }),
  suite(6, "Gigue", 184, 36, { stress: "strong", time: "6/8", tempo: "132", articulation: "lifted" }), // dotted quarter = 88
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
      time: "3/4",
      tempo: "60",
    },
    options: {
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
      ["161 | mp D5/8) A4/8'( D4/8') D5/8tu( C#5/8) E4/8'( A3/8') C#5/8tu(", "161 | mp D5/8 A4/8'( D4/8') D5/8tu( C#5/8) E4/8'( A3/8') C#5/8tu("],
    ],
  },
  {
    file: "god-rest-you-merry",
    source: "god-rest-you-merry.mxl", // the voice, then the piano, which is left out
    inside: "godrest.musicxml",
    from: 0,
    count: 20,
    meta: {
      title: "God Rest You Merry, Gentlemen",
      composer: "Traditional English carol",
      source: "https://www.gutenberg.org/ebooks/72492, transcribed by Linda Cantoni",
      licence: "Public domain",
      key: "D minor",
      time: "2/2",
      tempo: "200",
      articulation: "lifted",
      phrasing: "1.1",
      rubato: "0.55",
      season: "christmas",
      repeats: "yes",
    },
    verses: true,
    changes: [
      // where a singer breathes
      ["4  | A4/2 r/4 D4/4", "4  | A4/2 r/4 , D4/4"],
      ["8  | A4/2 r/4 A4/4", "8  | A4/2 r/4 , A4/4"],
      ["12 | G4/2 F4/4( G4/4)", "12 | G4/2 , F4/4 G4/4"],
      ["15 | D4/4 r/4 F4/8 E4/8 D4/4", "15 | D4/4 r/4 , F4/8( E4/8-) D4/4"],
      // the user's slurs, joined to what follows; the source has only those of the words
      ["2  | F4/4 E4/4 D4/4 C4/4", "2  | F4/4( E4/4 D4/4 C4/4-)"],
      ["3  | D4/4 E4/4 F4/4 G4/4", "3  | D4/4( E4/4 F4/4 G4/4-)"],
      ["6  | F4/4( E4/4) D4/4 C4/4", "6  | F4/4( E4/4 D4/4 C4/4-)"],
      ["7  | D4/4 E4/4 F4/4 G4/4", "7  | D4/4( E4/4 F4/4 G4/4-)"],
      ["9  | Bb4/4 G4/4 A4/4 Bb4/4", "9  | Bb4/4( G4/4 A4/4 Bb4/4-)"],
      ["10 | C5/4 D5/4 A4/4 G4/4", "10 | C5/4( D5/4 A4/4 G4/4-)"],
      ["11 | F4/4 D4/4 E4/4 F4/4", "11 | F4/4( D4/4 E4/4 F4/4-)"],
      ["13 | A4/2 Bb4/4 A4/4", "13 | A4/2( Bb4/4-) A4/4"],
      ["14 | A4/4( G4/4) F4/4 E4/4", "14 | A4/4( G4/4 F4/4-) E4/4"],
      ["16 | G4/4 r/4 F4/4( G4/4)", "16 | G4/4 r/4 F4/4 G4/4"],
      ["17 | A4/4( Bb4/4) C5/4 D5/4", "17 | A4/4( Bb4/4 C5/4 D5/4-)"],
      ["18 | A4/4( G4/4) F4/4 E4/4", "18 | A4/4( G4/4 F4/4 E4/4-)"],
    ],
  },
];

for (const { file, source, inside = "score.xml", from, count, meta, options, daCapo, verses, chords, changes = [] } of PIECES) {
  const xml = execFileSync("unzip", ["-p", path.join(scores, source), inside], {
    encoding: "utf8",
    maxBuffer: 2 ** 26,
  });
  const score = { meta, sections: convertMusicXml(xml, from, count, options) };
  if (verses) score.sections[0].repeat = true;
  if (daCapo) {
    const bars = Math.max(...score.sections.flatMap((s) => s.bars.map((b) => b.number)));
    for (const s of convertMusicXml(xml, from, daCapo, options)) {
      score.sections.push({ ...s, name: `${s.name}, da capo`, repeat: false, bars: s.bars.map((b) => ({ ...b, number: b.number + bars })) });
    }
  }
  for (const b of score.sections.flatMap((s) => s.bars)) {
    const named = chords?.[`${b.number}${b.firstEnding ? "a" : ""}`];
    if (named && !b.upbeat) b.chords = named.split(" ");
  }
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
