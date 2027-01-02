import { describe, expect, it } from "vitest";
import { retakeTime } from "../recording/body";
import { analyseNotes, leftStrings } from "../recording/analyse";
import { convertMusicXml } from "../recording/musicxml";
import { STANDS_OUT, contactFor, planPerformance, trillNotes, turnNotes } from "../recording/plan";
import { evenLine, LOUDNESS, shapeAt } from "../recording/bowing";
import type { PlannedNote } from "../recording/plan";
import { checkPlayer, judgeNotes, judgeRun, reportSeeds } from "../recording/report";
import { formatScore, midi, parseScore, pitchName, validateScore } from "../recording/score";
import { OPEN_FREQ, TUNINGS } from "../src/intonation";
import { bowFor } from "../src/player/dynamics";
import type { Tuning } from "../src/intonation";
import text from "../recording/scores/bwv1004-1-allemanda.txt?raw";
import correnteText from "../recording/scores/bwv1004-2-corrente.txt?raw";
import gigaText from "../recording/scores/bwv1004-4-giga.txt?raw";
import capriceText from "../recording/scores/paganini-op1-24.txt?raw";
import foliaText from "../recording/scores/la-folia.txt?raw";
import allegroText from "../recording/scores/bwv1005-4-allegro-assai.txt?raw";

const allemanda = parseScore(text);
const tiny = (bars: string): ReturnType<typeof parseScore> => parseScore(`time: 4/4\ntempo: 60\nstress: plain\nsection A\n${bars}`);

describe("score format", () => {
  it("round-trips the Allemanda", () => {
    expect(formatScore(allemanda)).toBe(text.replace(/^#.*\n/, ""));
  });

  it("holds a complete, valid Allemanda", () => {
    expect(validateScore(allemanda)).toEqual([]);
    expect(allemanda.sections.map((s) => s.bars.filter((b) => !b.upbeat).length)).toEqual([16, 16]);
    expect(allemanda.sections.every((s) => s.repeat)).toBe(true);
    const pitches = allemanda.sections.flatMap((s) => s.bars.flatMap((b) => b.items.flatMap((i) => i.pitches)));
    pitches.sort((a, b) => midi(a) - midi(b));
    expect(pitchName(pitches[0])).toBe("G#3");
    expect(pitchName(pitches[pitches.length - 1])).toBe("D6");
    // D minor: starts and ends on D
    expect(pitchName(allemanda.sections[0].bars[0].items[0].pitches[0])).toBe("D4");
  });

  it("holds a complete, playable Allegro assai", () => {
    const allegro = parseScore(allegroText);
    expect(validateScore(allegro)).toEqual([]);
    expect(allegro.sections.map((s) => [s.bars.length, s.repeat])).toEqual([[42, true], [60, true]]);
    const { notes, tuning } = planPerformance(allegro);
    expect(tuning).toBe("anchored-key");
    expect(notes.filter((n) => n.stop === 0 && /[AE]/.test(n.name))).toEqual([]);
  });

  it("reports bad bars, low notes and loose slurs", () => {
    expect(validateScore(tiny("1 | D4/4 D4/4 D4/4"))[0]).toMatch(/bar 1: 3024 ticks/);
    expect(validateScore(tiny("1 | F3/1"))[0]).toMatch(/below G3/);
    expect(["E4/1trb", "B4/1trb", "F4/1tr#", "E4/1tr#", "E4/1tr=", "B4/1tr#", "Bb4/1trb"].map((n) => validateScore(tiny(`1 | ${n}`)).length)).toEqual([1, 1, 1, 0, 0, 0, 0]);
    expect(validateScore(tiny("1 | D4/2( E4/2"))[0]).toMatch(/never ends/);
    expect(() => tiny("1 | H4/1")).toThrow(/bad pitch/);
  });
});

describe("MusicXML", () => {
  const note = (step: string, duration: number, more = ""): string =>
    `<note>${more.includes("<chord/>") ? "<chord/>" : ""}<pitch><step>${step}</step><octave>4</octave></pitch><duration>${duration}</duration>${more}</note>`;

  it("reads upbeats, slurs, chords, second voices and repeats", () => {
    const xml = `<score><measure number="0" implicit="yes"><attributes><divisions>2</divisions></attributes>${note("D", 2)}</measure>
      <measure number="1">${note("D", 4, '<voice>1</voice><notations><slur type="start"/></notations>')}${note("E", 2, '<voice>1</voice><notations><slur type="stop"/></notations>')}
      <backup><duration>6</duration></backup>${note("A", 4, "<voice>2</voice>").replace(">4</octave>", ">3</octave>")}
      <barline><repeat direction="backward"/></barline></measure></score>`;
    const [s] = convertMusicXml(xml, 0, 2);
    expect(formatScore({ meta: {}, sections: [s] }).trim()).toBe("section A repeat\nup | D4/4\n1  | [A3 D4]/2( E4/4)");
  });

  it("reads ties, trills, p and f, and an upbeat that is only short", () => {
    const xml = `<score><measure><attributes><divisions>2</divisions><time><beats>3</beats><beat-type>4</beat-type></time></attributes>${note("A", 1)}</measure>
      <measure>${note("D", 2, '<notations><ornaments><trill-mark/></ornaments></notations>')}<direction><direction-type><dynamics><p/></dynamics></direction-type></direction>${note("E", 4, '<tie type="start"/>')}</measure>
      <measure>${note("E", 1, '<tie type="stop"/>')}${note("F", 4)}<barline><repeat direction="backward"/></barline></measure></score>`;
    const written = formatScore({ meta: { time: "3/4" }, sections: convertMusicXml(xml, 0, 3) });
    expect(written).toBe("time: 3/4\n\nsection A repeat\nup | A4/8\n1  | D4/4tr p E4/2~\n2  | E4/8 F4/2\n");
    expect(formatScore(parseScore(written))).toBe(written);
    expect(validateScore(parseScore(written))).toEqual([]);
    expect(validateScore(parseScore(written.replace("E4/8", "D4/8")))[0]).toMatch(/tie does not lead/);
  });

  it("keeps a chord's trill with its top note, and refuses one lower down", () => {
    const TRILL = "<notations><ornaments><trill-mark/></ornaments></notations>";
    const chord = (low: string, high: string): string =>
      formatScore({ meta: {}, sections: convertMusicXml(`<score><measure><attributes><divisions>2</divisions></attributes>${note("C", 2, low)}${note("E", 2, `<chord/>${high}`)}</measure></score>`, 0, 1) });
    expect(chord("", TRILL)).toContain("[C4 E4]/4tr");
    expect(() => chord(TRILL, "")).toThrow(/below the top note/);
    const sharp = TRILL.replace("<trill-mark/>", "<trill-mark/><accidental-mark>sharp</accidental-mark>");
    expect(() => chord("", sharp)).toThrow(/<accidental-mark>/);
  });

  it("reads grace notes, staccato, accents, left-hand pizzicato and sevenths", () => {
    const seventh = "<type>16th</type><time-modification><actual-notes>7</actual-notes><normal-notes>4</normal-notes></time-modification>";
    const xml = `<score><measure><attributes><divisions>480</divisions></attributes>${note("C", 0, '<grace/><notations><slur type="start"/></notations>')}
      ${note("D", 480, '<notations><slur type="stop"/><articulations><staccato/><accent/></articulations></notations>')}${note("E", 480, "<notations><technical><stopped/></technical></notations>")}
      ${Array.from({ length: 7 }, () => note("F", 69, seventh)).join("")}</measure></score>`;
    const written = formatScore({ meta: {}, sections: convertMusicXml(xml, 0, 1) });
    expect(written).toContain(`1  | {C4}D4/4'> E4/4+ ${Array(7).fill("F4/4:7").join(" ")}\n`);
    expect(formatScore(parseScore(written))).toBe(written);
  });

  it("writes out tremolos, and keeps the outer of two slurs", () => {
    const tremolo = (type: string, beams: number): string => `<type>quarter</type><notations><ornaments><tremolo type="${type}">${beams}</tremolo></ornaments></notations>`;
    const slur = (...types: string[]): string => `<notations>${types.map((t, i) => `<slur type="${t}" number="${i + 1}"/>`).join("")}</notations>`;
    const bar = (notes: string): string => formatScore({ meta: {}, sections: convertMusicXml(`<score><measure><attributes><divisions>2</divisions></attributes>${notes}</measure></score>`, 0, 1) });
    expect(bar(note("C", 2, tremolo("single", 1)) + note("E", 2, "<chord/>"))).toContain("| [C4 E4]/8 [C4 E4]/8\n");
    expect(bar(note("C", 1, tremolo("start", 2)) + note("E", 1, tremolo("stop", 2)))).toContain("| C4/16 E4/16 C4/16 E4/16\n");
    expect(() => bar(note("C", 1, tremolo("start", 2)) + note("E", 1))).toThrow(/tremolo/);
    expect(bar(note("C", 2, slur("start", "start")) + note("D", 2, slur("stop")) + note("E", 2, slur("start")) + note("F", 2, slur("stop", "stop")))).toContain("| C4/4( D4/4 E4/4 F4/4)\n");
  });

  it("reads tremolos however they are written, and at the speed of each voice", () => {
    const marked = (tremolo: string, voice = 1): string => note("C", 2, `<voice>${voice}</voice><type>quarter</type><notations><ornaments>${tremolo}</ornaments></notations>`);
    const read = (notes: string): string => formatScore({ meta: {}, sections: convertMusicXml(`<score><measure><attributes><divisions>2</divisions></attributes>${notes}</measure></score>`, 0, 1) });
    for (const tremolo of ["<tremolo>1</tremolo>", '<tremolo type="single"> 1 </tremolo>', '<tremolo placement="above">1</tremolo>']) expect(read(marked(tremolo))).toContain("| C4/8 C4/8\n");
    expect(() => read(marked('<tremolo type="unmeasured">0</tremolo>'))).toThrow(/tremolo/);
    const two = read(`${marked("<tremolo>1</tremolo>")}<backup><duration>2</duration></backup>${marked("<tremolo>2</tremolo>", 2)}`);
    expect(two).toContain("| C4/8 C4/8\n+  | C4/16 C4/16 C4/16 C4/16\n");
  });

  it("reads the marks on any note of a chord", () => {
    const chord = (low: string, high: string): string => {
      const marks = (s: string): string => `<notations>${s}</notations>`;
      return formatScore({ meta: {}, sections: convertMusicXml(`<score><measure><attributes><divisions>2</divisions></attributes>${note("C", 2, marks(low))}${note("E", 2, `<chord/>${marks(high)}`)}</measure></score>`, 0, 1, { marks: true }) });
    };
    const up = "<technical><up-bow/></technical>";
    expect(chord("", `${up}<fermata/>`)).toContain("| [C4 E4]/4^v\n");
    expect(() => chord(up, up.replace("up", "down"))).toThrow(/both up and down/);
  });

  it("holds and ties the whole of a tremolo", () => {
    const eighths = '<type>quarter</type><tie type="start"/><notations><ornaments><tremolo type="single">1</tremolo></ornaments><fermata/></notations>';
    const xml = `<score><measure><attributes><divisions>2</divisions></attributes>${note("C", 2, eighths)}${note("C", 2, '<tie type="stop"/>')}</measure></score>`;
    expect(formatScore({ meta: {}, sections: convertMusicXml(xml, 0, 1, { marks: true }) })).toContain("| C4/8^ C4/8~^ C4/4\n");
  });

  it("keeps the slur around a note that has a slur from its grace note", () => {
    const slur = (type: string, more = ""): string => `<notations><slur type="${type}"/>${more}</notations>`;
    const bar = (end: string): string => `<score><measure><attributes><divisions>2</divisions></attributes>${note("C", 2, slur("start"))}${note("E", 0, `<grace/>${slur("start")}`)}${end}</measure></score>`;
    const read = (end: string): string => formatScore({ meta: {}, sections: convertMusicXml(bar(end), 0, 1) });
    expect(read(note("D", 2, slur("stop")) + note("F", 2, slur("stop")))).toContain("| C4/4( {E4}D4/4 F4/4)\n");
    expect(read(note("D", 2, slur("stop", '<slur type="stop"/>')) + note("F", 2))).toContain("| C4/4( {E4}D4/4) F4/4\n");
  });

  it("takes a new metre at a repeat, and the same one written otherwise for no change", () => {
    const time = (beats: number, gap = ""): string => `<attributes><divisions>2</divisions><time><beats>${beats}</beats>${gap}<beat-type>4</beat-type></time></attributes>`;
    const xml = (second: string): string => `<score><measure>${time(1)}${note("C", 2)}</measure><measure>${second}</measure></score>`;
    const sections = (second: string): string[] => formatScore({ meta: {}, sections: convertMusicXml(xml(second), 0, 2) }).split("\n").filter((l) => /^(section|time)/.test(l));
    expect(sections(`${time(1, "\n  ")}${note("C", 2)}`)).toEqual(["section A"]);
    expect(sections(`${time(2)}<barline><repeat direction="forward"/></barline>${note("C", 4)}`)).toEqual(["section A", "section B", "time: 2/4"]);
  });

  it("reads fermatas, bow marks and other dynamics only if asked, and sections of its own", () => {
    const xml = `<score><measure><attributes><divisions>2</divisions><time><beats>2</beats><beat-type>4</beat-type></time></attributes>
      ${note("C", 4, "<notations><technical><up-bow/></technical><fermata/></notations>")}</measure>
      <measure><attributes><time><beats>1</beats><beat-type>4</beat-type></time></attributes><direction><direction-type><dynamics><sfz/></dynamics></direction-type></direction>${note("D", 2)}</measure></score>`;
    expect(() => convertMusicXml(xml, 0, 2)).toThrow(/section of its own/);
    const sections = { 2: { name: "Var. 1", meta: { tempo: "90" } } };
    expect(() => convertMusicXml(xml, 0, 2, { sections })).toThrow(/<sfz>/);
    const read = (marks: boolean): string => formatScore({ meta: {}, sections: convertMusicXml(xml, 0, 2, { sections, marks, dynamics: { sfz: "p" } }) }).trim();
    expect(read(true)).toBe("section A\n1  | C4/2^v\n\nsection Var. 1\ntime: 1/4\ntempo: 90\n2  | p D4/4");
    expect(read(false)).toContain("1  | C4/2\n");
  });

  it("refuses what it cannot represent", () => {
    const xml = `<score><measure><attributes><divisions>2</divisions></attributes>${note("D", 2, "<grace/>")}</measure></score>`;
    expect(() => convertMusicXml(xml, 0, 1)).toThrow(/grace notes at the end/);
    expect(() => convertMusicXml(xml.replace("<grace/>", '<notations><ornaments><wavy-line type="stop"/></ornaments></notations>'), 0, 1)).toThrow(/measure 1: a trill goes on/);
    expect(() => convertMusicXml(xml.replace("<grace/>", "<notations><ornaments><inverted-mordent/></ornaments></notations>"), 0, 1)).toThrow(/<inverted-mordent>/);
    for (const jump of ['<barline><ending number="3" type="start"/></barline>', '<direction><sound dacapo="yes"/></direction>']) {
      const bars = `<score><measure><attributes><divisions>2</divisions></attributes>${note("D", 2)}${jump}</measure></score>`;
      expect(() => convertMusicXml(bars, 0, 1)).toThrow(/ending|dacapo/);
    }
  });
});

describe("the Caprice", () => {
  const caprice = parseScore(capriceText);
  const { notes, actions, compromises } = planPerformance(caprice);
  const inBars = (from: number, to: number): PlannedNote[] => notes.filter((n) => n.bar >= from && n.bar <= to);

  it("is complete, valid and in named parts", () => {
    expect(validateScore(caprice)).toEqual([]);
    expect(formatScore(caprice)).toBe(capriceText.replace(/^#.*\n/, ""));
    expect(caprice.sections.flatMap((s) => s.bars)).toHaveLength(158);
    const parts = caprice.sections.map((s) => s.name).filter((n) => !n.endsWith("half"));
    expect(parts).toEqual(["Tema", ...Array.from({ length: 11 }, (_, i) => `Var. ${i + 1}`), "Finale"]);
  });

  it("plays its repeats unless told otherwise", () => {
    const bars = (repeats?: boolean): number => planPerformance(caprice, { repeats }).notes.filter((n) => n.bar === 1 && n.beat === 1).length;
    expect([bars(), bars(false), bars(true)]).toEqual([2, 1, 2]);
  });

  it("plays Var. 3 on G and D only, and holds the tenths of Var. 6", () => {
    expect(new Set(inBars(37, 48).map((n) => n.string))).toEqual(new Set([0, 1]));
    expect(inBars(73, 84).filter((n) => n.rolled)).toEqual([]);
    expect(compromises.filter((c) => /^bar (7[3-9]|8[0-4]),/.test(c))).toEqual([]);
  });

  it("keeps the bow near enough the bridge, high up", () => {
    expect(actions[0].contact).toBeLessThanOrEqual(contactFor(notes.filter((n) => n.start < 1e-6))); // or further out, for a faster bow
    let contact = 0;
    for (const a of actions) {
      contact = a.contact ?? contact;
      const stop = Math.max(...notes.filter((n) => n.start <= a.time + 1e-6 && n.end > a.time + 1e-6).map((n) => n.stop), 0);
      expect(1 - contact).toBeLessThan(0.181 * (1 - stop));
    }
    expect(Math.min(...actions.flatMap((a) => a.contact ?? []))).toBeLessThan(0.88); // a p, where there is time
  });

  it("plays slurred octaves across two strings, not far up a low one", () => {
    expect(inBars(61, 64).filter((n) => n.string < 3 && n.stop > 0.5 + 1e-3)).toEqual([]);
    const [high, low] = inBars(62, 62).filter((n) => n.name.startsWith("D#"));
    expect(high.string).toBe(low.string + 1);
  });

  it("does not slur from a note to the open string an octave below it", () => {
    const e6 = inBars(62, 62).findIndex((n) => n.name === "E6");
    const e5 = inBars(62, 62)[e6 + 1];
    expect(e5.name).toBe("E5");
    expect(e5.stop).toBeGreaterThan(0);
  });
});

describe("La Folia", () => {
  const folia = parseScore(foliaText);
  const { notes, compromises, tempos } = planPerformance(folia);
  const inBar = (bar: number): PlannedNote[] => notes.filter((n) => n.bar === bar);

  it("is complete and valid, with a metre for each section", () => {
    expect(validateScore(folia)).toEqual([]);
    expect(formatScore(folia)).toBe(foliaText.replace(/^#.*\n/, ""));
    expect(folia.sections.flatMap((s) => s.bars)).toHaveLength(212);
    expect(new Set(folia.sections.map((s) => s.meta?.time ?? folia.meta.time))).toEqual(new Set(["3/4", "6/8", "9/8", "4/4", "12/8", "2/4"]));
    expect(folia.meta.licence).toBe("CC BY-NC-SA 4.0");
    expect(tempos).toEqual([60, 70, 80, 90, 100, 110]); // not those of fermatas and the rit.
  });

  it("holds the melody over the tremolos of Var. 4", () => {
    const [f4] = planPerformance(folia, { phrasing: 0 }).notes.filter((n) => n.bar === 65 && n.name === "F4");
    expect(f4.end - f4.start).toBeCloseTo((1.5 * 60) / 70, 2);
    expect(inBar(65).filter((n) => n.name === "A3")).toHaveLength(18);
    // but for the ends of voices cut by a grace note, only one is let go
    const early = compromises.filter((c) => c.includes("let go") && !c.includes("beat 3.92"));
    expect(early.map((c) => c.split(":")[0])).toEqual(["bar 79, beat 1.33"]);
  });

  it("plays broken chords of grace notes over neighbouring strings", () => {
    expect(inBar(201).slice(0, 4).map((n) => [n.name, n.string])).toEqual([["F4", 0], ["C5", 1], ["A5", 2], ["F6", 3]]);
  });
});

describe("turns, fermatas and marked bows", () => {
  const plan = (bars: string, key = "D minor"): ReturnType<typeof planPerformance> => planPerformance(parseScore(`time: 4/4\ntempo: 60\nkey: ${key}\nsection A\n${bars}`));

  it("turns through the neighbours in the key, or as marked, but no augmented second", () => {
    const names = (bar: string): string => plan(`1 | ${bar} r/2.`).notes.map((n) => n.name).join(" ");
    expect(names("F5/4tu")).toBe("F5 G5 F5 E5 F5");
    expect(names("F5/16tu r/8.")).toBe("G5 F5 E5 F5");
    expect(names("E5/16tu# r/8.")).toBe("F5 E5 D#5 E5");
    expect(names("C#5/16tu r/8.")).toBe("D5 C#5 B4 C#5");
    expect(names("C5/16tu r/8.")).toBe("D5 C5 Bb4 C5");
    expect(names("E5/16tu r/8.")).toBe("F5 E5 D5 E5");
    const above = (tr: string): string[] => [...new Set(plan(`1 | E4/4${tr} r/2.`, "G major").notes.map((n) => n.name))].sort();
    expect(above("tr")).toEqual(["E4", "F#4"]);
    expect(above("tr=")).toEqual(["E4", "F4"]);
    expect(formatScore(parseScore("time: 4/4\nsection A\n1 | E4/4tr=( D4/2.)"))).toContain("E4/4tr=(");
    expect(plan("1 | E5/16tu r/8. r/2.").notes.every((n) => n.string === 2)).toBe(true); // D5 is not on the E string
  });

  it("fills the time of a turn", () => {
    for (const time of [0.2, 0.3, 0.375, 1]) {
      const turn = turnNotes(time);
      expect(turn.reduce((sum, n) => sum + n.lasts, 0)).toBeCloseTo(time);
      turn.slice(1).forEach((n, i) => expect(n.at).toBeCloseTo(turn[i].at + turn[i].lasts));
    }
  });

  it("holds a fermata, slows for a rit, and takes the tempo up again", () => {
    const starts = (bars: string): number[] => plan(bars).notes.map((n) => n.start);
    const last = "\n2 | A4/1\n3 | A4/1"; // the last bar slows of itself
    expect(starts(`1 | D5/4 E5/4^ F5/2${last}`).slice(0, 4)).toEqual([0, 1, 2.5, 4.5].map((t) => expect.closeTo(t, 6)));
    const [, a, b, c, d] = starts(`1 | rit D5/4 E5/4 F5/4 G5/4\n2 | A5/1`).map((t, i, all) => t - (all[i - 1] ?? 0));
    expect(a).toBeCloseTo(1);
    expect(b).toBeGreaterThan(a);
    expect(c).toBeGreaterThan(b);
    expect(d).toBeLessThan(1 / 0.75);
  });

  it("bows as marked, also at the start of a section and on a triplet", () => {
    const ways = plan("1 | D5/4v E5/4n F5/4n G5/8tn A5/8t G5/8t").actions.flatMap((a) => (a.bow ? [a.bow] : []));
    expect(ways.slice(0, 4)).toEqual([-1, 1, 1, 1]);
  });

  it("bows as marked from a grace note, and against a staccato slur", () => {
    const ways = (bars: string): number[] => plan(bars).actions.flatMap((a) => (a.bow ? [a.bow] : []));
    expect(ways("1 | {C5}D5/1v")).toEqual([-1]);
    expect(ways("1 | D5/4'n( E5/4'v F5/4') G5/4")).toEqual([1, -1, -1, 1]);
  });

  it("reports a bow mark that no stroke could follow", () => {
    const problems = (bar: string): string[] => validateScore(parseScore(`time: 4/4\nsection A\n1 | ${bar}`));
    expect(problems("D5/2n( E5/2v)")).toEqual([expect.stringMatching(/bar 1: a bow mark/)]);
    expect(problems("D5/2~n D5/2v")).toEqual([expect.stringMatching(/bar 1: a bow mark/)]);
    expect(problems("D5/2n( E5/4) F5/4v")).toEqual([]);
    expect(problems("D5/2'n( E5/2'v)")).toEqual([]);
  });

  it("slows as much when it starts after the rit", () => {
    const score = parseScore("time: 4/4\ntempo: 60\nsection A\n1 | rit D5/2 E5/2\n2 | F5/2 G5/2\n3 | A5/1\nsection B\n4 | D5/1");
    const lengths = (from: number): number[] => planPerformance(score, { bars: [from, 4] }).notes.filter((n) => n.bar === 2).map((n) => n.end - n.start);
    expect(lengths(2)).toEqual(lengths(1).map((s) => expect.closeTo(s, 9)));
    expect(lengths(2)[0]).toBeGreaterThan(2.1);
  });

  it("does not lift the bow after a tenuto note", () => {
    const text = "time: 4/4\narticulation: lifted\nsection A\n1 | D4/4( E4/4 F4/4 G4/4-)\n2 | A4/4 D4/4 r/2\n";
    expect(formatScore(parseScore(text))).toContain("G4/4-)");
    const { notes } = planPerformance(parseScore(text));
    expect(notes[4].start - notes[3].end).toBeCloseTo(0, 6);
    expect(notes[5].start - notes[4].end).toBeGreaterThan(0.1);
  });

  it("shapes each phrase, and gives back the time it takes", () => {
    const text = "time: 4/4\ntempo: 60\nsection A\n1 | D5/4 E5/4 F5/4 G5/4\n2 | A5/4 G5/4 , F5/4 E5/4\n3 | D5/4 E5/4 F5/4 E5/4\n4 | D5/1\n";
    const score = parseScore(text);
    expect(formatScore(score)).toContain("2  | A5/4 G5/4 , F5/4 E5/4");
    const starts = (phrasing: number): number[] => planPerformance(score, { phrasing }).notes.map((n) => n.start);
    const [strict, played] = [starts(0), starts(1)];
    expect([played[0], played[6]]).toEqual([strict[0], strict[6]].map((s) => expect.closeTo(s, 9)));
    const lasts = played.slice(1, 7).map((s, i) => s - played[i]);
    expect(lasts[0]).toBeGreaterThan(1.03);
    expect(Math.min(...lasts)).toBe(lasts[2]);
    expect(lasts[5]).toBeGreaterThan(1.08);
    expect(() => starts(-1)).toThrow(/phrasing/);
  });

  it("settles a baroque phrase onto its last note, as firmly as it closes, and keeps time elsewhere", () => {
    const bar = (n: number): string => `${n} | D5/4 E5/4 F5/4 G5/4\n`;
    const text = (mark: string): string => `time: 4/4\ntempo: 60\nstyle: baroque\nsection A\n${bar(1)}${bar(2)}3 | A5/4 ${mark} G5/4 F5/4 E5/4\n${bar(4)}${bar(5)}section B\n${bar(6)}${bar(7)}${bar(8)}`;
    expect(formatScore(parseScore(text(",,")))).toContain("3  | A5/4 ,, G5/4");
    const lasts = (mark: string, phrasing: number, bars?: [number, number]): number[] => {
      const { notes, duration } = planPerformance(parseScore(text(mark)), { phrasing, bars });
      return notes.map((n, i) => (notes[i + 1]?.start ?? duration) - n.start);
    };
    const [comma, close, strict] = [lasts(",", 1), lasts(",,", 1), lasts(",,", 0)];
    expect(comma[8]).toBeGreaterThan(1.03);
    expect(close[8]).toBeGreaterThan(comma[8] + 0.02);
    expect(close[19]).toBeGreaterThan(close[8] + 0.07); // the end of a section
    expect(close[31]).toBeGreaterThan(close[8] + 0.07); // and of the piece
    expect(Math.min(...close)).toBeGreaterThan(0.93);
    const sum = (list: number[]): number => list.reduce((a, b) => a + b, 0);
    const inside = (list: number[]): number[] => list.filter((_, i) => i !== 19 && i !== 31); // the last notes are held
    expect(sum(inside(close)) / sum(inside(strict))).toBeLessThan(1.07);
    // an excerpt that stops within a phrase does not settle there
    expect(lasts(",,", 1, [1, 2])[7]).toBeLessThan(1.02);
  });

  it("holds the last note of a baroque section, and breathes before the next", () => {
    const text = (end: string): string => `time: 4/4\ntempo: 60\nstyle: baroque\nsection A\n1 | D5/4 E5/4 F5/4 G5/4\n2 | D5/4 E5/4 ${end}\nsection B\n3 | D5/4 E5/4 F5/4 G5/4`;
    const last = (end: string, phrasing: number): { held: number; silent: number } => {
      const { notes } = planPerformance(parseScore(text(end)), { phrasing });
      const k = notes.findIndex((n) => n.bar === 3);
      return { held: notes[k - 1].end - notes[k - 1].start, silent: notes[k].start - notes[k - 1].end };
    };
    expect(last("F5/2", 0).silent).toBeLessThanOrEqual(retakeTime(1) + 1e-6); // no more than it takes to bring the bow back, all of it after so long a note
    for (const end of ["F5/2", "F5/4. r/8"]) { // a written rest counts
      expect(last(end, 1).silent).toBeCloseTo(0.7, 1);
      expect(last(end, 1).held).toBeGreaterThan(last(end, 0).held + 0.7);
    }
  });

  it("evens out a line: less bow for notes that bloom, more for dull ones, within limits", () => {
    const line = [{ seconds: 0.25, level: 0 }, { seconds: 0.25, level: 10 }, { seconds: 0.05, level: 0 }, { seconds: 0.25, level: -10 }, { seconds: 0.25 }, { seconds: 0.25, level: 0 }];
    expect(evenLine(line, 0).map(Math.abs)).toEqual([0, 0, 0, 0, 0, 0]);
    expect(evenLine(line, 0.4)).toEqual([0, -4, -4, 3, 0, 0]);
    expect(evenLine(line, 1)[1]).toBe(-6);
    const score = "time: 4/4\ntempo: 110\nstress: plain\nsection A\n1 | B4/4 A4/4 B4/4 A4/4\n2 | D5/1"; // not so slow that each has the whole bow anyway
    const speeds = (even?: number): number[] => planPerformance(parseScore(score), { even, shape: 0 }).actions.filter((a) => a.bow).map((a) => a.speed!);
    const [plain, evened] = [speeds(0), speeds(0.5)];
    expect(speeds()).toEqual(speeds(0.8)); // the default
    // B4 is dull, and has more of the bow there is: all four have less than without, as they lead to a long note that the hair cannot make as loud
    const shareOfDull = (from: number[]): number => (from[0] + from[2]) / (from[0] + from[1] + from[2] + from[3]);
    expect(shareOfDull(evened) / shareOfDull(plain)).toBeGreaterThan(1.05);
    // A4 is one of the violin's loudest
    const loud = (from: number[]): number => (from[1] + from[3]) / (from[0] + from[2]);
    expect(loud(evened)).toBeLessThan(0.9 * loud(plain));
    for (const b of [0, 2]) expect(evened[b + 1] / evened[b]).toBeLessThan(plain[b + 1] / plain[b]); // each of them, if not as much: the hair is shared out over all four
  });

  it("keeps the bow of a soft quick note on the cello near enough to the bridge", () => {
    const shares = (length: string): number[] => {
      const { notes, actions } = planPerformance(parseScore(`instrument: cello\ntime: 4/4\ntempo: 80\nsection A\n1 | p F#3/${length} G3/${length} F#3/${length} G3/${length}\n2 | F#3/1`), { shape: 0 });
      return notes.slice(0, 4).map((n) => (1 - actions.filter((x) => x.contact && x.time <= n.start + 1e-6).pop()!.contact!) / (1 - n.stop));
    };
    expect(Math.max(...shares("4"))).toBeGreaterThan(0.14);
    expect(Math.max(...shares("16"))).toBeLessThan(0.1351 * STANDS_OUT.cello);
  });

  it("closes only lightly before a repeat", () => {
    const text = "time: 4/4\ntempo: 120\nrepeats: yes\nsection A repeat\n1 | D5/2 A4/2\n2 | D5/1\nsection B\n3 | ,, D5/1\n4 | D5/1";
    const [first, again] = planPerformance(parseScore(text), { phrasing: 1, shape: 0 }).notes.filter((n) => n.bar === 2);
    expect(first.end - first.start).toBeLessThan(2.3); // 2 as written
    expect(again.end - again.start).toBeLessThan(2.4);
  });

  it("closes a phrase inside a section as firmly the second time", () => {
    const bar = (n: number): string => `${n} | D5/4 E5/4 F5/4 G5/4`;
    const text = `time: 4/4\ntempo: 60\nstyle: baroque\nrepeats: yes\nsection A repeat\n${bar(1)}\n${bar(2)}\n${bar(3).replace("|", "| ,,")}\n${bar(4)}`;
    const { notes } = planPerformance(parseScore(text), { phrasing: 1, shape: 0 });
    const closing = notes.flatMap((n, i) => (n.bar === 2 && n.beat === 4 ? [notes[i + 1].start - n.start] : []));
    expect(closing).toHaveLength(2);
    expect(closing[0]).toBeGreaterThan(1.03);
    expect(closing[1] - 1).toBeGreaterThan(0.8 * (closing[0] - 1));
  });

  it("closes before the repeat of a joined section too", () => {
    const bar = (n: number): string => `${n} | D5/4 E5/4 F5/4 G5/4`;
    const text = `time: 4/4\ntempo: 60\nstyle: baroque\nrepeats: yes\nsection A\n${bar(1)}\n${bar(2)}\nsection B repeat\njoined: yes\n${bar(3)}\n${bar(4)}`;
    const { notes } = planPerformance(parseScore(text), { phrasing: 1, shape: 0 });
    const lasts = (i: number): number => notes[i + 1].start - notes[i].start;
    expect(lasts(15)).toBeGreaterThan(lasts(7) + 0.01); // into the repeat, but not into B
  });

  it("closes an excerpt as the whole piece does there, if a phrase ends with it", () => {
    const bar = (n: number): string => `${n} | D5/4 E5/4 F5/4 G5/4`;
    const last = (joined: string, bars: [number, number]): number => {
      const text = `time: 4/4\ntempo: 60\nstyle: baroque\nsection A\n${bar(1)}\n${bar(2)}\n${bar(3)}\nsection B\n${joined}${bar(4)}\n${bar(5)}`;
      const { notes } = planPerformance(parseScore(text), { phrasing: 1, shape: 0, bars });
      const n = notes[notes.length - 1];
      return n.end - n.start;
    };
    expect(last("", [1, 3])).toBeGreaterThan(1.6);
    expect(last("joined: yes\n", [1, 3])).toBeLessThan(1.05);
    expect(last("", [1, 2])).toBeLessThan(1.05);
  });

  it("holds the last note of a section, and not the grace notes that open the next", () => {
    const text = "time: 4/4\ntempo: 60\nsection A\n1 | D5/2 A4/2\n2 | ,, D5/1\nsection B\n3 | {D4 F5}D5/1";
    const [strict, phrased] = [0, 1].map((phrasing) => planPerformance(parseScore(text), { phrasing, shape: 0 }).notes);
    const lasts = (notes: typeof strict): number[] => notes.map((n) => n.end - n.start);
    const [was, now] = [lasts(strict), lasts(phrased)];
    expect(now[2]).toBeGreaterThan(was[2] + 0.5); // the last of A
    expect(now[3]).toBeLessThan(1.3 * was[3]);
    expect(now[4]).toBeLessThan(1.3 * was[4]);
  });

  it("starts a soft low note on the cello with some weight, and then lightens", () => {
    const bows = (note: string): { speed?: number; force?: number }[] =>
      planPerformance(parseScore(`instrument: cello\ntime: 4/4\ntempo: 60\nsection A\n1 | p ${note}/1\n2 | D3/1`), { shape: 0, draw: 0 }).actions.filter((a) => a.speed !== undefined);
    const [start, later] = bows("D2").map((a) => a.force! / a.speed!);
    expect(start).toBeCloseTo(1.75, 6);
    expect(later).toBeLessThan(1.6);
    const [higher] = bows("D4").map((a) => a.force! / a.speed!);
    expect(higher).toBeLessThan(1.6);
  });

  it("lets the cello's open C in only a little gently, as it would start an octave high", () => {
    const most = (note: string): number =>
      Math.max(...planPerformance(parseScore(`instrument: cello\ntime: 4/4\ntempo: 60\nstress: plain\nsection A\n1 | D3/4 ${note} D3/4 D3/4\n2 | D3/1`), { even: 0, shape: 0 }).actions.filter((a) => a.bow && a.string === 0).map((a) => a.gentle ?? 0));
    expect(most("f C2/4")).toBeLessThanOrEqual(0.25);
    expect(most("f D2/4")).toBeGreaterThan(0.25);
  });

  it("lets loud notes in gently, but not an accent, nor one that is over at once", () => {
    const starts = (note: string, gentle?: number): number[] =>
      planPerformance(parseScore(`time: 4/4\ntempo: 60\nstress: plain\nsection A\n1 | B4/4 ${note} B4/4 B4/4\n2 | B4/1`), { gentle, even: 0, shape: 0, draw: 0 }).actions.filter((a) => a.bow).map((a) => a.gentle ?? 0);
    expect(starts("A4/4", 0)).toEqual([0, 0, 0, 0, 0]);
    starts("A4/4").forEach((gentle, i) => (i === 1 ? expect(gentle).toBeGreaterThan(0.8) : expect(gentle).toBeLessThan(0.15))); // A4 is one of the violin's loudest, by 3 dB to the ear
    expect(starts("A4/4", 0.5)[1]).toBeCloseTo(0.5 * starts("A4/4")[1], 9);
    expect(starts("A4/4>")[1]).toBe(0);
    expect(starts("A4/32( B4/32 B4/8.)")[1]).toBeLessThan(0.1);
  });

  it("runs on into a joined section: no close, no breath", () => {
    const text = (joined: string): string => `time: 4/4\ntempo: 60\nstyle: baroque\nsection A\n1 | D5/4 E5/4 F5/4 G5/4\n2 | D5/4 E5/4 F5/4 G5/4\nsection B\n${joined}3 | D5/4 E5/4 F5/4 G5/4\n4 | D5/4 E5/4 F5/4 G5/4`;
    expect(formatScore(parseScore(text("joined: yes\n")))).toContain("joined: yes");
    const last = (joined: string): number => {
      const { notes } = planPerformance(parseScore(text(joined)), { phrasing: 1 });
      return notes[8].start - notes[7].start;
    };
    expect(last("")).toBeGreaterThan(2);
    expect(last("joined: yes\n")).toBeLessThan(1.03);
  });

  it("eases into the close of a baroque phrase and out of it, on its last beat, without a jolt", () => {
    const run = "D5/16 E5/16 F5/16 G5/16 ";
    const bar = (n: number, middle = run): string => `${n} | ${run}${middle}${run}${run}\n`;
    const text = `time: 4/4\ntempo: 60\nstyle: baroque\nsection A\n${bar(1)}${bar(2, "D5/16 E5/16 F5/16 ,, G5/16 ")}${bar(3)}`;
    const { notes } = planPerformance(parseScore(text), { phrasing: 1, bars: [1, 3] });
    const slower = notes.slice(1).map((n, i) => (n.start - notes[i].start) / 0.25);
    expect(slower[20]).toBeGreaterThan(1.05); // on the beat it closes on, not only on its last note
    const steps = slower.slice(1, 32).map((s, i) => Math.abs(s - slower[i]));
    expect(Math.max(...steps)).toBeLessThan(0.03);
  });

  it("plans every excerpt of a phrased piece", () => {
    for (let bar = 1; bar <= 32; bar++) {
      const { notes, duration } = planPerformance(allemanda, { bars: [bar, bar] });
      expect(notes.every((n) => n.end > n.start)).toBe(true);
      expect(duration).toBeGreaterThan(3.5);
    }
  });

  it("keeps a broad pulse in a baroque section, whose closes fall in time", () => {
    const run = "D5/16 E5/16 F5/16 G5/16 ";
    const bar = (n: number, mark = ""): string => `${n} | D5/16 ${mark} E5/16 F5/16 G5/16 ${run.repeat(3)}\n`;
    const bars = Array.from({ length: 16 }, (_, i) => bar(i + 1, i === 5 || i === 10 ? ",," : "")).join("");
    const { notes } = planPerformance(parseScore(`time: 4/4\ntempo: 60\nstyle: baroque\nsection A\n${bars}`), { phrasing: 1 });
    const late = notes.filter((n) => n.beat === 1).map((n) => n.start - notes[0].start - 4 * (n.bar - 1));
    expect(late).toHaveLength(16);
    expect(Math.max(...late.map(Math.abs))).toBeLessThan(0.2);
    expect(Math.abs(late[5])).toBeLessThan(0.1);
    expect(Math.abs(late[10])).toBeLessThan(0.1);
  });

  it("opens a long bow out, fades it going down and grows it going up, and leaves short ones even", () => {
    const { actions, notes } = planPerformance(parseScore("time: 4/4\ntempo: 60\nsection A\n1 | D4/2 E4/4( F4/4)\n2 | G4/8 A4/8 G4/8 A4/8 D4/2\n3 | D4/1\n"), { shape: 1, stress: "plain", even: 0 });
    const under = (from: number, to: number): number[] => actions.filter((a) => a.force && a.time > from - 1e-6 && a.time < to - 1e-6).map((a) => a.force!);
    const [down, up] = [under(0, 2), under(2, 4)];
    for (const bow of [down, up]) expect(Math.max(...bow)).toBeGreaterThan(1.1 * Math.max(bow[0], bow[bow.length - 1]));
    expect(down[down.length - 1]).toBeLessThan(down[0]);
    expect(up[up.length - 1]).toBeGreaterThan(up[0]);
    // but for where the bow is, which goes with how much of its hair is on the string
    expect(actions.filter((a) => a.speed !== undefined && a.time > 4 - 1e-6 && a.time < 6 - 1e-6)).toHaveLength(4);
    // no step just after a finger lands
    expect(actions.filter((a) => a.speed !== undefined && notes.some((n) => a.time > n.start + 1e-6 && a.time < n.start + 0.04))).toEqual([]);
  });

  it("shapes long bows unless told not to", () => {
    const score = tiny("1 | D4/2 E4/2\n2 | D4/1");
    expect(planPerformance(score).actions).toEqual(planPerformance(score, { shape: 1 }).actions);
    expect(planPerformance({ ...score, meta: { ...score.meta, shape: "0" } }).actions).toEqual(planPerformance(score, { shape: 0 }).actions);
    expect(planPerformance(score, { shape: 0 }).actions.length).toBeLessThan(planPerformance(score).actions.length);
  });

  it("shapes a long bow in one curve, on into a lighter beat", () => {
    const { actions } = planPerformance(parseScore("time: 3/4\ntempo: 60\nbeats: strong strong weak\nstress: light\nsection A\n1 | D4/2.\n2 | E4/2.\n3 | D4/2.\n"), { shape: 1 });
    const forces = actions.filter((a) => a.force && a.time < 3 - 1e-6).map((a) => a.force!);
    const fullest = forces.indexOf(Math.max(...forces));
    expect(fullest).toBeGreaterThan(5);
    for (let i = 1; i < forces.length; i++) {
      expect(Math.sign(forces[i] - forces[i - 1]) * (i <= fullest ? 1 : -1)).toBeGreaterThan(i > 5 ? 0 : -1.1); // up, then down
      expect(Math.abs(Math.log2(forces[i] / forces[i - 1]))).toBeLessThan(0.12);
    }
  });

  it("shapes no two long bows alike: by their length, and where the line goes", () => {
    const levels = (seconds: number, leads?: number, notes = 1): number[] => Array.from({ length: 101 }, (_, i) => shapeAt(i / 100, { dir: 1, leads, notes: Array(notes).fill(0) }, seconds, 1));
    const fullest = (l: number[]): number => l.indexOf(Math.max(...l));
    const depth = (l: number[]): number => Math.max(...l) / l[0];
    expect(depth(levels(2, 0))).toBeGreaterThan(depth(levels(1.2, 0)));
    expect(depth(levels(2, 0))).toBeGreaterThan(depth(levels(2, 0, 5)));
    expect(fullest(levels(2, 5))).toBeGreaterThan(fullest(levels(2, 1)));
    expect(fullest(levels(2, -5))).toBeLessThan(fullest(levels(2, -1)));
    expect(fullest(levels(2))).toBeLessThanOrEqual(fullest(levels(2, -5)));
    expect(new Set(levels(0.5, 0))).toEqual(new Set([1]));
  });

  it("broadens at the end of a piece as far in a quick dance as in a slow one, but only if it is phrased", () => {
    const text = "time: 4/4\ntempo: 60\nstyle: baroque\nsection A\n1 | D5/1\n2 | D5/1\n3 | D5/4 E5/4 F5/4 G5/4";
    const broadens = [0, 0.3, 0.5].map((phrasing) => {
      const starts = planPerformance(parseScore(text), { phrasing }).notes.map((n) => n.start);
      return starts[5] - starts[4] - (starts[4] - starts[3]);
    });
    expect(broadens[0]).toBeLessThan(broadens[1]);
    expect(broadens[1]).toBeGreaterThan(0.05);
    expect(Math.abs(broadens[2] - broadens[1])).toBeLessThan(0.05);
  });

  it("broadens each cadence by its own beat", () => {
    const score = parseScore("time: 6/8\ntempo: 60\nsection A\ntempo: 60\n1 | D5/8 D5/8 D5/8 D5/8 D5/8 D5/8\n2 | D5/8 D5/8 D5/8 D5/8 D5/8 D5/8\nsection B\ntime: 1/4\ntempo: 61\n3 | D5/4\n4 | D5/4\n5 | D5/4\n6 | D5/4\n7 | D5/4");
    const starts = planPerformance(score, { phrasing: 1 }).notes.map((n) => n.start);
    // all four dotted quarters before section B, not only its last four quarters
    expect(starts[3]).toBeGreaterThan(1.5 + 0.02);
  });

  it("weighs the beats of each section by its own metre", () => {
    const score = parseScore("time: 4/4\nstress: strong\nsection A\n1 | D5/4 D5/4 D5/4 D5/4\nsection B\ntime: 6/8\n2 | D5/8 D5/8 D5/8 D5/8 D5/8 D5/8");
    expect(validateScore(score)).toEqual([]);
    expect(planPerformance(score).notes.filter((n) => n.bar === 2).map((n) => +n.beat.toFixed(2))).toEqual([1, 1.33, 1.67, 2, 2.33, 2.67]);
    expect(validateScore(parseScore("time: 4/4\nsection A\ntime: 3/4\n1 | D5/1"))[0]).toMatch(/bar 1/);
  });
});

describe("planning", () => {
  it("times a grace note by the tempo of the note it borrows from", () => {
    for (const [first, second] of [[60, 120], [120, 60]]) {
      const score = parseScore(`title: T\ntime: 2/4\ntempo: 60\nsection A\ntempo: ${first}\n1 | A4/2\nsection B\ntempo: ${second}\n2 | {B4}C5/2`);
      const grace = planPerformance(score).notes.find((n) => n.grace)!;
      expect(grace.end - grace.start).toBeCloseTo(0.05, 2);
    }
  });

  it("plays grace notes before the beat, slurred to their note, and on it at the start", () => {
    const { notes } = planPerformance(tiny("1 | {C5}D5/4 A4/4 {G4 A4}B4/4 r/4\n2 | r/1"));
    expect(notes.map((n) => [n.name, n.slurred, !!n.grace])).toEqual([
      ["C5", false, true], ["D5", true, false], ["A4", false, false], ["G4", false, true], ["A4", true, true], ["B4", true, false],
    ]);
    expect(notes[0].start).toBe(0);
    // they are quick to finger, which slows the whole by a hair
    expect(notes[2].start).toBeCloseTo(1, 1);
    expect(notes[3].start).toBeCloseTo(1.9, 1);
    expect(notes[5].start).toBeCloseTo(2, 1);
  });

  it("gives each section its own tempo, moved alike by the option", () => {
    const score = parseScore("time: 4/4\ntempo: 60\nsection A\n1 | D4/1\nsection Var. 1, second half\ntempo: 120\n2 | D4/1\n3 | D4/1");
    expect(formatScore(score)).toContain("section Var. 1, second half\ntempo: 120\n");
    const starts = (tempo?: number): number[] => planPerformance(score, { tempo }).notes.map((n) => n.start);
    expect(starts()).toEqual([0, 4, 6]);
    expect(planPerformance(score).tempos).toEqual([60, 120]);
    expect(starts(120)).toEqual([0, 2, 3]);
    expect(() => parseScore("section A\nstyle: baroque\n1 | D4/1")).toThrow(/does not belong/);
  });

  it("starts each staccato note under a slur afresh, in the same bow", () => {
    const { actions, notes } = planPerformance(tiny("1 | D4/8'( E4/8' F4/8') G4/8 r/2\n2 | r/1"));
    expect(actions.flatMap((a) => (a.bow ? [a.bow] : []))).toEqual([1, 1, 1, -1]);
    expect(notes.slice(0, 3).map((n) => n.end - n.start)).toEqual([0.3, 0.3, 0.3].map((t) => expect.closeTo(t, 9)));
  });

  it("reads sevenths and ninths of a quarter", () => {
    const run = (n: number): string => Array.from({ length: n }, () => `D4/4:${n}`).join(" ");
    expect(validateScore(tiny(`1 | ${run(7)} ${run(9)} D4/2`))).toEqual([]);
  });

  it("tells the tuning which string and key a note has, and leaves open strings alone", () => {
    const bar = "1 | B3/4 B4/4 D5/4 r/4\nsection B\nstrings: E\n2 | E5/1"; // on G, A and A, then the open E
    const notes = (tuning: Tuning, key: string): number[] =>
      planPerformance(parseScore(`time: 4/4\nkey: ${key}\nsection A\n${bar}`), { tuning }).notes.map((n) => n.freq);
    const octave = (f: number[]): number => 1200 * Math.log2(f[1] / f[0]);
    // the per-string scales disagree about B; every other tuning keeps octaves pure
    expect(octave(notes("string-meantone", "D minor"))).toBeCloseTo(1200 + 10.75, 1);
    for (const tuning of Object.keys(TUNINGS) as Tuning[]) {
      if (tuning !== "string-meantone") expect(octave(notes(tuning, "D minor"))).toBeCloseTo(1200, 9);
      expect(notes(tuning, "D minor")[3]).toBe(OPEN_FREQ[3]);
    }
    expect(notes("key-meantone", "D minor")[2]).toBeCloseTo(2 * OPEN_FREQ[1], 9);
    expect(notes("key-meantone", "G major")[2]).not.toBeCloseTo(2 * OPEN_FREQ[1], 1);
    // the default leans by key, so a score that names none falls back
    expect(planPerformance(allemanda).tuning).toBe("anchored-key");
    expect(planPerformance(tiny("1 | D4/1")).tuning).toBe("pythagorean");
  });

  it("keeps a slur on one string where the hand allows", () => {
    const strings = (bar: string): number[] => planPerformance(parseScore(`time: 4/4\nkey: D minor\nsection A\n${bar}`)).notes.map((n) => n.string);
    expect(strings("1 | G4/2( A4/2)")).toEqual([1, 1]); // fourth finger
    expect(strings("1 | G4/2 A4/2")).toEqual([1, 1]); // and two bows, rather than cross for an open A
  });

  it("avoids the open A and E in C major, and only there", () => {
    const strings = (key: string, tuning?: Tuning): number[] => {
      const score = parseScore(`time: 4/4\nkey: ${key}\nsection A\n1 | [G3 D4]/2 [D4 A4]/4 [A4 E5]/4`);
      return planPerformance(score, { tuning }).notes.map((n) => (n.stop === 0 ? n.string : -1));
    };
    expect(strings("C major")).toEqual([0, 1, -1, -1, -1, -1]);
    for (const key of ["D minor", "G major", "F major"]) expect(strings(key).slice(0, 4)).toEqual([0, 1, 1, 2]);
    expect(strings("C major", "pythagorean").slice(0, 4)).toEqual([0, 1, 1, 2]);
  });

  it("alternates bows, plays slurs in one, and starts sections up", () => {
    const strokes = (s: ReturnType<typeof tiny>): (number | undefined)[] =>
      planPerformance(s).actions.filter((a) => a.bow).map((a) => a.bow);
    expect(strokes(parseScore("time: 4/4\nsection A\nup | D4/4\n1 | D4/4( E4/4 F4/4) G4/4"))).toEqual([-1, 1, -1]);
    expect(planPerformance(allemanda).actions.filter((a) => a.bow)[0].bow).toBe(-1);
  });

  it("puts strong beats and chords on down bows where the hand has time", () => {
    const ups = (tempo: number): number[] => {
      const bar = "[D4 F4 A4]/8t( G4/8t F4/8t) C5/8t( D5/8t E5/8t) C5/8t( D5/8t E5/8t)";
      const score = parseScore(`time: 3/4\ntempo: ${tempo}\nsection A\n1 | ${bar}\n2 | ${bar}\n3 | [D4 F4 A4]/2.`);
      const { notes, actions } = planPerformance(score);
      return notes.filter((n) => n.rolled && actions.some((a) => a.time === n.start && a.bow === -1)).map((n) => n.bar);
    };
    expect(ups(100)).toEqual([]);
    expect(ups(240)).toEqual([2]); // too fast to stop and go again
    // three strokes a bar: a weak downbeat now and then is better than a stop in every bar
    const three = Array.from({ length: 6 }, (_, i) => `${i + 1} | D4/4 E4/4 F4/4`).join("\n");
    const strokes = planPerformance(parseScore(`time: 3/4\nsection A\n${three}`)).actions.flatMap((a) => (a.bow ? [a.bow] : []));
    strokes.slice(1).forEach((d, i) => expect(d).toBe(-strokes[i]));
  });

  it("leans lightly on the beats unless told otherwise", () => {
    const force = (header: string): number[] =>
      planPerformance(parseScore(`time: 4/4\ntempo: 60\n${header}section A\n1 | D4/4 E4/4 F4/4 G4/4`), { shape: 0, even: 0, draw: 0 }).actions.filter((a) => a.bow).map((a) => a.force!);
    expect(force("")).toEqual(force("stress: light\n"));
    expect(force("")[0]).toBeGreaterThan(force("")[1]);
    expect(new Set(force("stress: plain\n")).size).toBe(1);
  });

  it("starts a baroque trill from above only when the line comes down to it", () => {
    const first = (bars: string, opts = {}): string => {
      const { notes } = planPerformance(parseScore(`time: 4/4\nstyle: baroque\nkey: D minor\nsection A\n${bars}\nsection End\n9 | D4/1`), { bars: [1, 8], ...opts });
      const { bar, beat } = notes[notes.length - 1];
      const run = notes.filter((n) => n.bar === bar && n.beat === beat); // and what is held with it
      const on = (string: number): PlannedNote[] => run.filter((n) => n.string === string);
      return on([0, 1, 2, 3].reduce((a, b) => (on(b).length > on(a).length ? b : a)))[0].name;
    };
    expect(first("1 | E5/2 C5/2tr")).toBe("D5");
    expect(first("1 | E5/4 r/4 C5/2tr")).toBe("D5"); // across a rest
    expect(first("1 | A4/2 C5/2tr")).toBe("C5");
    expect(first("1 | C5/2 C5/2tr")).toBe("C5");
    expect(first("1 | C5/1tr")).toBe("C5"); // nothing before it
    expect(first("1 | E5/1\n2 | C5/1tr", { bars: [2, 2] })).toBe("D5"); // as in the whole piece
    expect(first("1 | A4/2 C5/2\n+ | F4/2 E4/2tr")).toBe("F4"); // its own voice counts
  });

  it("shapes a trill: a lean on the note above, beats that quicken, a stop on the written note", () => {
    for (const lean of [0.35, 0.18, 0]) {
      const fromAbove = lean > 0;
      for (const time of [0.05, 0.2, 0.3, 0.5, 1, 2, 4]) {
        const notes = trillNotes(time, lean);
        expect(notes[0].above).toBe(fromAbove);
        expect(notes[notes.length - 1].above).toBe(false);
        notes.slice(1).forEach((n, i) => {
          expect(n.above).toBe(!notes[i].above);
          expect(n.at).toBeCloseTo(notes[i].at + notes[i].lasts, 9);
        });
        expect(notes[notes.length - 1].at + notes[notes.length - 1].lasts).toBeCloseTo(time, 9);
      }
      const lengths = trillNotes(2, lean).map((n) => n.lasts);
      const beats = lengths.slice(fromAbove ? 1 : 0, -1);
      beats.slice(1).forEach((b, i) => expect(b).toBeLessThan(beats[i]));
      expect(lengths[lengths.length - 1]).toBeGreaterThan(2 * beats[0]);
      if (fromAbove) expect(lengths[0]).toBeCloseTo(2 * lean, 9);
    }
    // in a short trill a brief lean is only the first beat
    const short = trillNotes(0.45, 0.18).map((n) => n.lasts).slice(0, -1);
    short.slice(1).forEach((b, i) => expect(b).toBeLessThan(short[i]));
    expect(new Set(trillNotes(0.2, 0.35).map((n) => n.lasts)).size).toBe(1); // too short for that
  });

  it("leans long on a note just played with its own bow, and only briefly otherwise", () => {
    const lean = (bars: string): number => {
      const { notes } = planPerformance(parseScore(`time: 4/4\ntempo: 60\nstyle: baroque\nkey: D minor\nsection A\n${bars}\nsection End\n9 | D4/1`), { bars: [1, 8] });
      const first = notes.find((n) => n.start > 2 - 1e-6)!;
      return (first.end - first.start) / 2;
    };
    const long = lean("1 | D5/2 C5/2tr");
    const tied = lean("1 | D5/2( C5/2tr)");
    expect(long).toBeCloseTo(0.35, 1);
    expect(tied).toBeLessThan(0.6 * long);
    expect(lean("1 | F5/2 C5/2tr")).toBeCloseTo(tied, 1); // a leap
  });

  it("holds ties, plays trills from above, and p with less bow", () => {
    const plan = planPerformance(parseScore("time: 3/4\nstyle: baroque\nstress: plain\nkey: D minor\ntempo: 60\nsection A\n1 | f D4/4 p A4/2~\n2 | A4/8( D5/8) f C5/2tr\n3 | D4/2."), { shape: 0, even: 0, draw: 0 });
    expect(plan.notes.slice(0, 3).map((n) => [n.name, n.end - n.start, n.slurred])).toEqual([["D4", expect.closeTo(1, 0), false], ["A4", expect.closeTo(2.5, 0), false], ["D5", expect.closeTo(0.5, 1), true]]);
    const trill = plan.notes.slice(3, -1);
    expect(trill.length % 2).toBe(0);
    expect(trill.map((n) => n.name).slice(0, 4)).toEqual(["D5", "C5", "D5", "C5"]);
    expect(trill.filter((n) => !n.slurred)).toHaveLength(1);
    expect(trill[trill.length - 1].end).toBeCloseTo(6, 9);
    const bow = plan.actions.filter((a) => a.bow);
    expect(bow[1].force).toBeLessThan(bow[0].force!);
    expect(bow[1].speed).toBeLessThan(0.8 * bow[0].speed!);
    expect(bow[2].force).toBe(bow[0].force);
  });

  it("refuses a tie to another note, and a p or f on a tied one", () => {
    expect(validateScore(tiny("1 | A4/2~ p A4/2"))[0]).toMatch(/not supported/);
    expect(validateScore(tiny("1 | A4/2~ B4/2"))[0]).toMatch(/tie does not lead/);
    expect(validateScore(tiny("1 | A4/2~ [D4 A4]/2"))).toEqual([]);
    expect(validateScore(tiny("1 | A4/2~ A4/2"))).toEqual([]);
    const respelt = tiny("1 | C#5/2~ Db5/2\n2 | D5/1");
    expect(validateScore(respelt)).toEqual([]);
    expect(planPerformance(respelt).notes.map((n) => [n.name, n.end])).toEqual([["C#5", 4], ["D5", expect.any(Number)]]);
  });

  it("follows the finger with the bow, off the places where a new bow starts an octave high", () => {
    const stop = (semitones: number): number => 1 - 2 ** (-semitones / 12);
    const share = (semitones: number): number => (1 - contactFor([{ stop: stop(semitones) }])) / (1 - stop(semitones));
    expect(contactFor([{ stop: 0 }])).toBe(0.88);
    // G5 on the E, at a seventh with the bow in its usual place, and C#6, at a fifth
    for (const semitones of [3, 9]) for (const n of [5, 6, 7]) expect(Math.abs(share(semitones) * n - 1)).toBeGreaterThan(0.05);
    // under an octave, near enough the bridge for the upper note, but not too near for the lower
    const octave = [{ stop: stop(5) }, { stop: stop(10) }];
    expect(contactFor(octave)).toBeLessThan(contactFor([octave[1]]));
    expect(contactFor(octave)).toBeGreaterThan(contactFor([octave[0]]) - 1e-9);
    // softer is further out, but never too far for the finger
    expect(contactFor([{ stop: 0 }], 4 / 3)).toBeCloseTo(0.84, 9);
    expect(1 - contactFor([{ stop: 0.5 }], 2)).toBeCloseTo(0.09, 9);
  });

  it("changes loudness under a slur without a new bow, and allows for the bow it takes", () => {
    const plan = (marks: string[]): ReturnType<typeof planPerformance> => planPerformance(tiny(`1 | D4/2( ${marks[0]} E4/2)\n2 | ${marks[1]} F4/2 G4/2\n3 | A4/1`), { shape: 0, even: 0, draw: 0 });
    const [soft, loud] = [plan(["p", "f"]), plan(["", ""])];
    const [first, second, third] = soft.actions.filter((a) => a.speed);
    const p = bowFor(0.5, 2);
    expect(second.bow).toBeUndefined();
    expect(second.speed).toBeCloseTo(first.speed! * p.speed, 9);
    expect(second.force).toBeCloseTo(first.force! * p.pressure, 9);
    expect(loud.actions[1].speed).toBeUndefined();
    // the slur travels less, so the next stroke starts further back
    expect(third.bowX! - first.bowX!).toBeLessThan(loud.actions[2].bowX! - loud.actions[0].bowX!);
    expect(third.force).toBeCloseTo(first.force!, 9);
    // out over the last of the loud note, and back in the first of the next
    const at = (time: number): number => soft.actions.filter((a) => a.contact && a.time <= time + 1e-6).pop()!.contact!;
    expect([0, 1.7, 2, 4, 4.3].map((t) => Number(at(t).toFixed(9)))).toEqual([0.88, 0.88, 0.84, expect.closeTo(0.84, 1), expect.closeTo(contactFor([soft.notes.find((n) => n.name === "F4")!]), 6)]);
  });

  it("plays soft and loud with speed and pressure alike where there is no time, or a soft slur crosses strings", () => {
    const bows = (music: string): number[][] => {
      const { actions } = planPerformance(tiny(music), { stress: "plain", shape: 0, draw: 0 });
      const [usual, marked] = [actions.find((a) => a.bow)!, actions.filter((a) => a.bow)[4]];
      return [[marked.speed! / usual.speed!, marked.force! / usual.force!], actions.flatMap((a) => a.contact ?? [])];
    };
    for (const [mark, share] of [["p", LOUDNESS.p], ["ff", LOUDNESS.ff]] as const) {
      const [[, pressed], contacts] = bows(`1 | D4/32 E4/32 F4/32 G4/32 ${mark} D4/32 E4/32 F4/32 G4/32`);
      expect(pressed).toBeCloseTo(share, 6);
      expect(contacts).toEqual(bows("1 | D4/32 E4/32 F4/32 G4/32 D4/32 E4/32 F4/32 G4/32")[1]);
    }
    const slur = (to: string, mark: string): number => bows(`1 | D4/4 E4/4 F4/4 G4/4\n2 | ${mark} D4/2( ${to}/2)`)[0][1];
    expect(slur("E5", "p")).toBeCloseTo(0.5, 6);
    expect(slur("E4", "p")).toBeCloseTo(bowFor(0.5, 2).pressure, 6);
    expect(slur("E5", "ff")).toBeCloseTo(bowFor(LOUDNESS.ff, 2).pressure, 6);
  });

  it("goes by how long a staccato note sounds, not how long it is written", () => {
    for (const dot of ["", "'"]) {
      const { actions, notes } = planPerformance(tiny(`1 | D4/4 E4/4 F4/4 G4/4\n2 | ff D4/8${dot} E4/8${dot} F4/4 G4/2\n3 | A4/1`), { stress: "plain", tempo: 120, draw: 0 });
      const bows = actions.filter((a) => a.bow);
      const sounds = notes[4].end - notes[4].start;
      expect(sounds).toBeCloseTo(dot ? 0.125 : 0.25, 6);
      expect(bows[4].force! / bows[0].force!).toBeCloseTo(bowFor(LOUDNESS.ff, sounds).pressure, 6);
    }
  });

  it("lifts the bow between strokes only when asked, never inside a slur", () => {
    const score = tiny("1 | E4/4 B4/4( C5/4) F5/16 D5/16 r/8");
    const gaps = (articulation: "held" | "light" | "lifted"): number[] => {
      const { notes } = planPerformance(score, { articulation });
      return notes.slice(1).map((n, i) => n.start - notes[i].end);
    };
    expect(gaps("held").every((g) => Math.abs(g) < 1e-9)).toBe(true);
    const lifted = gaps("lifted");
    expect(lifted[1]).toBeCloseTo(0, 9);
    expect(lifted[0]).toBeGreaterThan(lifted[3]);
    expect(lifted[3]).toBeGreaterThan(gaps("light")[3]);
    expect(planPerformance(score, { articulation: "lifted" }).actions.filter((a) => a.bow === 0)).toHaveLength(4);
  });

  it("joins separate bows that move by step, and lifts for leaps, repeats and slur ends", () => {
    const { notes } = planPerformance(parseScore("time: 4/4\nstyle: baroque\narticulation: lifted\ntempo: 200\nsection A\n1 | D4/8 E4/8 G4/8 G4/8 A4/8( B4/8) C5/8 D5/8"));
    expect(notes.slice(1).map((n, i) => n.start - notes[i].end > 0.01)).toEqual([false, true, true, false, false, true, false]);
    const lifts = (text: string, articulation?: "held"): number =>
      planPerformance(parseScore(text), { articulation }).actions.filter((a) => a.bow === 0).length;
    expect(lifts(gigaText)).toBeGreaterThan(100);
    expect(lifts(gigaText, "held")).toBe(2); // the end of each half
  });

  it("lets a third belong to a quick line of steps, but not to an arpeggio or a slow line", () => {
    const lifted = (bar: string, tempo: number): string[] => {
      const { notes } = planPerformance(parseScore(`time: 4/4\nstyle: baroque\ntempo: ${tempo}\narticulation: lifted\nsection A\n1 | ${bar} r/2`));
      return notes.flatMap((n, i) => (notes[i + 1]?.start - n.end > 0.001 ? [`${n.name} ${notes[i + 1].name}`] : []));
    };
    const line = "F5/16 E5/16 D5/16 F5/16 Bb5/16 A5/16 G5/16 F5/16"; // the Giga, bar 3
    expect(lifted(line, 126)).toEqual(["F5 Bb5"]);
    expect(lifted(line, 60)).toHaveLength(7); // slow notes are all lifted
    expect(lifted("D4/8. E4/16 F4/8. E4/16", 100)).toEqual([]); // but a dotted pair belongs together
    expect(lifted("C4/16 E4/16 G4/16 E4/16 C4/16 E4/16 G4/16 C5/16", 126)).toHaveLength(7);
  });

  it("keeps Baroque conventions to scores that ask for them", () => {
    const plan = (style: string): ReturnType<typeof planPerformance> =>
      planPerformance(parseScore(`time: 4/4\n${style}key: D minor\ntempo: 120\narticulation: lifted\nsection A\n1 | F4/16 E4/16 D4/8 C4/4tr r/2`));
    const joined = (p: ReturnType<typeof plan>): boolean => p.notes[1].start - p.notes[0].end < 1e-6;
    expect([plan("style: baroque\n"), plan("")].map((p) => [joined(p), p.notes[3].name])).toEqual([[true, "D4"], [false, "C4"]]);
    for (const p of [plan("style: baroque\n"), plan("")]) expect(p.notes[p.notes.length - 1].name).toBe("C4");
    expect(() => plan("style: brahms\n")).toThrow(/unknown style/);
  });

  it("leans on the beats, and lightens up bows on slower notes", () => {
    const speeds = (stress: "plain" | "light" | "strong", tempo: number): number[] => {
      const score = parseScore(`time: 4/4\ntempo: ${tempo}\nsection A\n1 | D4/8 E4/8 F4/8 G4/8 D4/8 E4/8 F4/8 G4/8\n2 | D4/1`);
      // the rule by itself: in a single bar of a freely drawn bow it is lost among the places on the hair
      return planPerformance(score, { stress, draw: 0, even: 0 }).actions.flatMap((a) => (a.bow ? [a.speed! * 100] : []));
    };
    const contrast = (s: number[]): number => s[0] / s[1];
    expect(contrast(speeds("light", 60))).toBeGreaterThan(contrast(speeds("plain", 60)) + 0.1);
    expect(contrast(speeds("strong", 60))).toBeGreaterThan(contrast(speeds("light", 60)) + 0.1);
    expect(contrast(speeds("strong", 60))).toBeGreaterThan(contrast(speeds("strong", 200)) + 0.05);
  });

  it("counts beats by the metre", () => {
    const giga = planPerformance(parseScore(gigaText));
    expect(Math.max(...giga.notes.map((n) => n.beat))).toBeLessThan(5);
    for (const name of [correnteText, gigaText]) {
      const score = parseScore(name);
      expect(validateScore(score)).toEqual([]);
      expect(formatScore(score)).toBe(name.replace(/^#.*\n/, ""));
    }
  });

  it("starts a chosen bar with a down bow and does not carry a cut slur over", () => {
    const first = (bars: [number, number]): number | undefined => planPerformance(allemanda, { bars }).actions[0].bow;
    expect(first([5, 5])).toBe(1);
    expect(first([17, 17])).toBe(-1); // with its upbeat
    const cut = parseScore("time: 4/4\nsection A repeat\n1 | D4/2 E4/2(\n2 | F4/1)");
    const notes = planPerformance(cut, { bars: [1, 1], repeats: true }).notes;
    expect(notes.map((n) => n.slurred)).toEqual([false, false, false, false]);
  });

  it("places every note in time, in tune and on the string", () => {
    const plan = planPerformance(allemanda, { tempo: 60, phrasing: 0 });
    expect(plan.notes[1].start).toBeCloseTo(0.25, 9); // bar 1 after the upbeat
    for (const n of plan.notes) {
      expect(n.end).toBeGreaterThan(n.start);
      const beside = plan.notes.some((o) => o !== n && o.start <= n.start + 1e-6 && o.end > n.start + 1e-6);
      const off = 1200 * Math.log2(OPEN_FREQ[n.string] / (1 - n.stop) / n.freq);
      expect(Math.abs(off)).toBeLessThan(beside ? 12 : 1e-6); // placed by ear beside another
      expect(n.stop).toBeLessThan(0.45);
    }
    expect(plan.duration).toBeCloseTo(128 + 0.03 + 0.06 + 0.12 + 0.75 * 0.2, 6); // the last bar slows
    expect(planPerformance(allemanda, { repeats: true }).notes.length).toBe(2 * plan.notes.length);
  });

  it("rolls chords upward and lists them, and plays a unison on two strings", () => {
    const plan = planPerformance(tiny("1 | [A3 E4 C#5 A5]/2 [D4 D4]/2"));
    expect(plan.notes.map((n) => n.string)).toEqual([0, 1, 2, 3, 0, 1]);
    expect(plan.notes.map((n) => n.rolled)).toEqual([true, true, false, false, false, false]);
    expect(plan.compromises).toHaveLength(1);
    // however short the chord, time only runs forward
    const fast = planPerformance(tiny("1 | [A3 E4 C#5 A5]/16 D4/16 r/8 r/4 r/2"), { tempo: 120 });
    for (const n of fast.notes) expect(n.end).toBeGreaterThan(n.start);
    fast.actions.slice(1).forEach((a, i) => expect(a.time).toBeGreaterThan(fast.actions[i].time));
  });

  it("opens the Allemanda with D4 on two strings", () => {
    const { notes, actions } = planPerformance(allemanda, { bars: [1, 1] });
    const opening = notes.filter((n) => n.bar === 1 && n.beat === 1);
    expect(opening.map((n) => [n.name, n.string, n.stop > 0])).toEqual([["D4", 0, true], ["D4", 1, false]]);
    expect(opening[0].freq).toBeCloseTo(OPEN_FREQ[1], 9);
    expect(actions.find((a) => a.bow === 1)).toMatchObject({ hold: opening.map(({ string, stop }) => ({ string, stop })) });
  });

  it("selects bars, with the upbeat that leads into them", () => {
    const notes = planPerformance(allemanda, { bars: [17, 18] }).notes;
    expect([notes[0].name, notes[0].start]).toEqual(["E5", 0]);
    expect(new Set(notes.map((n) => n.bar))).toEqual(new Set([16, 17, 18]));
    expect(() => planPerformance(allemanda, { bars: [40, 41] })).toThrow(/no bars/);
  });

  it("never plans past the end of the bow", () => {
    for (const a of planPerformance(allemanda, { tempo: 40 }).actions) {
      if (a.bow) expect(Math.abs(a.bowX!)).toBeLessThanOrEqual(1.1 + 1e-9);
    }
  });
});

describe("listening", () => {
  const rate = 48000;
  const notes = planPerformance(tiny("1 | A4/4 B4/4 C5/4 r/4")).notes;
  /** Three notes, each a buzzy tone at `ratio` times its written pitch. */
  const play = (ratios: number[]): Float32Array => {
    const x = new Float32Array(4 * rate);
    notes.forEach((n, k) => {
      for (let i = Math.round(n.start * rate); i < n.end * rate; i++) {
        for (let h = 1; h < 6; h++) x[i] += (0.2 / h) * Math.sin((2 * Math.PI * h * n.freq * ratios[k] * i) / rate);
      }
    });
    return x;
  };
  const listen = (ratios: number[]): ReturnType<typeof analyseNotes> => {
    const x = play(ratios);
    return analyseNotes({ dry: x, bowed: x, ringing: new Float32Array(x.length), strings: [] }, rate, notes);
  };

  it("measures tuning in cents", () => {
    const got = listen([1, 2 ** (10 / 1200), 2 ** (-20 / 1200)]);
    expect(got.map((r) => r.verdict)).toEqual(["ok", "ok", "ok"]);
    [0, 10, -20].forEach((c, i) => expect(Math.abs(got[i].cents - c)).toBeLessThan(1));
    expect(judgeNotes(got)).toEqual([]);
  });

  it("names octaves, whistles, stuck notes and silence", () => {
    expect(listen([2, 3, 1]).map((r) => r.verdict)).toEqual(["octave", "whistle", "ok"]);
    expect(listen([1, notes[0].freq / notes[1].freq, 0]).map((r) => r.verdict)).toEqual(["ok", "previous", "silent"]);
    expect(judgeNotes(listen([2, 1, 1]))[0].text).toMatch(/A4 .*octave/);
  });

  it("tells an open string breaking out from a stopped one ringing down", () => {
    const pair = planPerformance(tiny("1 | [E4 C5]/8 A4/8 r/4 r/2")).notes.filter((n) => n.name !== "C5"); // D string, then the open A
    const tone = (freq: number, level: number): Float32Array =>
      Float32Array.from({ length: rate }, (_, i) => level * Math.SQRT2 * Math.sin((2 * Math.PI * freq * i) / rate));
    const listenTo = (freq: number): ReturnType<typeof leftStrings> => {
      const strings = OPEN_FREQ.map((_, k) => (k === 1 ? tone(freq, 0.1) : new Float32Array(rate)));
      return leftStrings(strings, tone(440, 1), rate, pair, OPEN_FREQ);
    };
    const [open] = listenTo(OPEN_FREQ[1]);
    expect(open.open).toBeCloseTo(-20, 0);
    expect(open.stopped).toBeLessThan(-50);
    const [stopped] = listenTo(pair[0].freq);
    expect(stopped.stopped).toBeCloseTo(-20, 0);
    expect(stopped.open).toBeLessThan(-50);
  });

  it("judges a run and sums up several", () => {
    const plan = planPerformance(tiny("1 | A4/4 B4/4 C5/4 r/4"));
    const run = (ratios: number[]): ReturnType<typeof judgeRun> => {
      const x = play(ratios);
      const quiet = new Float32Array(x.length);
      return judgeRun({ plan, dry: x, bowed: x, ringing: quiet, strings: [quiet, quiet, x, quiet], rate });
    };
    const runs = [run([1, 2, 1]), run([1, 2, 3]), run([1, 1, 1])].map((r, i) => ({ seed: i + 1, ...r }));
    expect(runs.map((r) => r.failed)).toEqual([
      [{ note: 1, verdict: "octave" }],
      [{ note: 1, verdict: "octave" }, { note: 2, verdict: "whistle" }],
      [],
    ]);
    const text = reportSeeds(plan, runs);
    expect(text).toContain("failed notes, of 3: 1.0 +- 0.6 (0.0 to 2.0)");
    expect(text).toMatch(/failed more than once \(1; another 1 failed once\)/);
    expect(text).toMatch(/B4 .*new bow: 2 of 3 \(2 octave\)/);
  });

  it("blames the player when the wrong thing was asked for", () => {
    const n: PlannedNote = notes[0]; // the open A
    const log = (finger: number): Parameters<typeof checkPlayer>[0]["log"] => ({
      messages: [],
      params: Object.entries({ bowOn: 1, bowVelocity: 0.3, fingerOn: finger ? 1 : 0, fingerPosition: finger }).map(
        ([name, value]) => ({ block: 0, name, value })
      ),
    });
    const plan = { ...planPerformance(tiny("1 | A4/1")), notes: [n] };
    const base = { plan, player: { maxDrift: 0, outOfBow: 0 }, rate, quantum: 128 };
    expect(checkPlayer({ ...base, log: log(0) })).toEqual([]);
    expect(checkPlayer({ ...base, log: log(0.2) })[0].text).toMatch(/finger/);
    // the open E is 2 cents sharp of equal temperament, and cannot be retuned
    const [e] = planPerformance(tiny("1 | E5/1"), { tuning: "equal" }).notes;
    expect(e.freq).toBe(OPEN_FREQ[3]);
    const onE = { ...log(0), messages: [{ block: 0, data: { type: "selectString", index: 3 } }] };
    expect(checkPlayer({ ...base, plan: { ...plan, notes: [e] }, log: onE })).toEqual([]);
  });
});
