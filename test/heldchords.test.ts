import { describe, expect, it } from "vitest";
import { convertMusicXml } from "../recording/musicxml";
import { planPerformance } from "../recording/plan";
import type { Plan } from "../recording/plan";
import { STRESSES } from "../recording/bowing";
import { formatScore, parseScore, validateScore } from "../recording/score";
import { bowFor } from "../src/player/dynamics";
import { OPEN_FREQ, agreement } from "../src/intonation";
import { sharpness } from "../src/audio/dsp/StringSim";
import { STRINGS_OF, helmholtzAmp2 } from "../src/instrument";
import text from "../recording/scores/bwv1004-3-sarabanda.txt?raw";
import plainText from "../recording/scores/double-stops.txt?raw";

/** Scores in several voices, played as double stops (recording/doublestops.ts). */
const sarabanda = parseScore(text);
const held = (bars: string, time = "4/4"): Plan =>
  planPerformance(parseScore(`time: ${time}\ntempo: 60\nkey: D minor\nsection A\n${bars}\nsection End\n9 | D4/1`), { bars: [1, 8], shape: 0 });
const sounding = (plan: Plan, t: number): string[] => plan.notes.filter((n) => n.start <= t && n.end > t).map((n) => n.name);

describe("scores in several voices", () => {
  it("round-trips the Sarabanda, with its voices, ties, trills and first ending", () => {
    expect(formatScore(sarabanda)).toBe(text.replace(/^#.*\n/, ""));
    expect(validateScore(sarabanda)).toEqual([]);
    expect(validateScore(parseScore(plainText))).toEqual([]);
    expect(sarabanda.sections.map((s) => [s.bars.length, s.repeat])).toEqual([[8, true], [1, false], [16, true], [5, false]]);
  });

  it("checks the length of every voice", () => {
    expect(validateScore(parseScore("time: 4/4\nsection A\n1 | D5/1\n+ | D4/2"))[0]).toMatch(/voice has 2016 ticks/);
  });

  it("reads independent voices, ties and trills from MusicXML", () => {
    const note = (step: string, octave: number, duration: number, voice: number, more = ""): string =>
      `<note><pitch><step>${step}</step><octave>${octave}</octave></pitch><duration>${duration}</duration>${more}<voice>${voice}</voice></note>`;
    const xml = `<score><measure number="1"><attributes><divisions>2</divisions></attributes>
      ${note("A", 4, 1, 1)}${note("B", 4, 1, 1)}${note("C", 5, 2, 1, '<tie type="start"/>')}
      <backup><duration>4</duration></backup>${note("D", 4, 2, 2)}</measure>
      <measure number="2">${note("C", 5, 4, 1, '<tie type="stop"/><notations><ornaments><trill-mark/></ornaments></notations>')}</measure></score>`;
    const sections = convertMusicXml(xml, 0, 2);
    expect(formatScore({ meta: {}, sections }).trim()).toBe("section A\n1  | A4/8 B4/8 C5/4~\n+  | D4/4 r/4\n2  | C5/2tr");
    expect(() => convertMusicXml(xml.replace("trill-mark", "inverted-mordent"), 0, 2)).toThrow(/inverted-mordent/);
  });

  it("pads a voice with any length the format can write", () => {
    const note = (step: string, duration: number, voice: number): string =>
      `<note><pitch><step>${step}</step><octave>4</octave></pitch><duration>${duration}</duration><voice>${voice}</voice></note>`;
    for (const [wait, expected] of [[4, "r/8t D4/4t"], [8, "r/4t D4/8t"], [3, "r/16 D4/8."]] as [number, string][]) {
      const xml = `<score><measure number="1"><attributes><divisions>12</divisions></attributes>${note("B", 12, 1)}
        <backup><duration>${12 - wait}</duration></backup>${note("D", 12 - wait, 2)}</measure></score>`;
      expect(formatScore({ meta: {}, sections: convertMusicXml(xml, 0, 1) })).toContain(`+  | ${expected}\n`);
    }
  });

  it("plays a first ending only before going back", () => {
    const bars = (repeats: boolean): number => new Set(planPerformance(sarabanda, { repeats }).notes.map((n) => n.start)).size;
    const once = planPerformance(sarabanda);
    // bar 24 is the second ending's; the first's has a trill on C#5 in its second bar
    expect(once.notes.filter((n) => n.bar === 24).every((n) => n.name !== "C#4")).toBe(true);
    expect(bars(true)).toBeGreaterThan(1.8 * bars(false));
  });
});

describe("holding two strings", () => {
  it("never asks for more than two neighbouring strings, or an impossible hand", () => {
    for (const score of [sarabanda, parseScore(plainText)]) {
      const { notes, actions } = planPerformance(score, { repeats: true });
      for (const { hold } of actions) {
        if (!hold) continue;
        expect(hold.length).toBe(2);
        expect(Math.abs(hold[0].string - hold[1].string)).toBe(1);
      }
      notes.forEach((n, i) => {
        expect(n.end).toBeGreaterThan(n.start);
        const together = notes.filter((o, k) => k !== i && o.start < n.end - 1e-6 && o.end > n.start + 1e-6);
        for (const o of together) {
          expect(Math.abs(o.string - n.string)).toBe(1);
          if (o.stop && n.stop) expect(Math.abs(12 * Math.log2((1 - o.stop) / (1 - n.stop)))).toBeLessThan(6.5);
        }
      });
    }
  });

  it("holds a note under a moving voice, which keeps its own bowing", () => {
    const plan = held("1 | F4/4( G4/4 A4/4 F4/4)\n+ | A3/1");
    expect(plan.compromises).toEqual([]);
    for (const t of [0.5, 1.5, 2.5, 3.5]) expect(sounding(plan, t)).toContain("A3");
    expect(plan.actions.filter((a) => a.bow)).toHaveLength(1);
    // the finger that stays is named in every double stop, unmoved
    expect(new Set(plan.actions.flatMap((a) => a.hold ?? []).filter((h) => h.string === 0).map((h) => h.stop)).size).toBe(1);
  });

  it("changes nothing in the hand when only the bow changes, and nothing in the bow under a held first voice", () => {
    const again = held("1 | [D4 A4]/2 [D4 A4]/2");
    const turn = again.actions.find((a) => a.bow === -1)!;
    expect(turn.time).toBeCloseTo(2);
    expect(again.actions.filter((a) => a.hold)).toHaveLength(1);
    const below = held("1 | E5/1\n+ | D5/2 C#5/2");
    expect(below.actions.filter((a) => a.bow)).toHaveLength(1);
  });

  it("goes back to one string that is already sounding without touching it", () => {
    const plan = held("1 | A4/1\n+ | D4/2 r/2");
    expect(plan.actions[1]).toEqual({ time: 2, string: 2 });
  });

  it("rolls chords from the lower pair onto the upper, fingers ready", () => {
    const four = held("1 | [G3 D4 Bb4 G5]/1");
    expect(four.notes.map((n) => [n.name, n.string, n.rolled])).toEqual([["G3", 0, true], ["D4", 1, true], ["Bb4", 2, false], ["G5", 3, false]]);
    expect(four.actions[1]).toMatchObject({ time: 0.35, ready: true });
    const three = held("1 | [G3 D4 Bb4]/1");
    expect(sounding(three, 0.05)).toEqual(["G3", "D4"]);
    expect(sounding(three, 0.5)).toEqual(["D4", "Bb4"]);
  });

  it("spreads a chord more slowly the longer it lasts, at any tempo", () => {
    const spread = (chord: string, tempo: number): number => {
      const { notes } = planPerformance(parseScore(`time: 4/4\ntempo: ${tempo}\nsection A\n1 | [G3 D4 Bb4 G5]/${chord} D4/${chord} r/2\n2 | D4/1`), {});
      return notes.find((n) => n.name === "Bb4")!.start;
    };
    expect(spread("4", 60)).toBeCloseTo(0.17, 2);
    expect(spread("4", 40)).toBeCloseTo(0.255, 2);
    expect(spread("4", 120)).toBeCloseTo(0.12, 2); // no quicker than the strings can speak...
    expect(spread("4", 300)).toBeCloseTo(0.1, 2); // ...unless that is half of the chord
  });

  it("lets a held note go when its string is needed, and says so", () => {
    const plan = held("1 | D4/4 C4/4 r/2\n+ | G3/2 r/2");
    expect(plan.compromises.join()).toMatch(/G3 let go after 1.00 of its 2.00 beats/);
  });

  it("joins tied notes into one, without a new bow", () => {
    const plan = held("1 | A4/2~ A4/4 B4/4");
    expect(plan.notes.map((n) => [n.name, n.end - n.start])).toEqual([["A4", 3], ["B4", 1]]);
    expect(plan.actions.filter((a) => a.bow)).toHaveLength(2);
  });

  it("uses a tie up once it has led to its note", () => {
    const plan = held("1 | A4/2~ A4/4 A4/4");
    expect(plan.notes.map((n) => n.end - n.start)).toEqual([3, 1]);
    expect(plan.actions.filter((a) => a.bow)).toHaveLength(2);
    expect(held("1 | A4/2~ A4/4~ A4/4").notes.map((n) => n.end - n.start)).toEqual([4]);
  });

  it("follows a tie from one voice into a chord of another", () => {
    const plan = held("1 | E5/4 [A4 F5]/4 G5/2\n+ | A4/4~ r/2.");
    expect(plan.notes.filter((n) => n.name === "A4").map((n) => n.end - n.start)).toEqual([2]);
  });

  it("trills on one string while the other is held, from the note above if baroque", () => {
    const trill = (style = "", below = "\n+ | r/4 A3/2 r/4"): Plan["notes"] =>
      planPerformance(parseScore(`time: 4/4\ntempo: 60\nkey: D minor\n${style}section A\n1 | A4/4 F#4/4.tr G4/8 r/4${below}\nsection End\n9 | D4/1`), { bars: [1, 8] }).notes;
    for (const [style, first] of [["", "F#4"], ["style: baroque\n", "G4"]]) {
      const notes = trill(style);
      const run = notes.filter((n) => n.string === 1 && n.start > 1 - 1e-6 && n.start < 2.5 - 1e-6);
      expect(run[0].name).toBe(first);
      expect(run[run.length - 1].name).toBe("F#4");
      expect(run.map((n) => n.slurred)).toEqual(run.map((_, i) => i > 0));
      run.slice(1).forEach((n, i) => {
        expect(n.start).toBeCloseTo(run[i].end, 9);
        expect(n.name).not.toBe(run[i].name);
      });
      expect(run[run.length - 1].end).toBeCloseTo(2.5, 9);
      expect(notes.filter((n) => n.name === "A3").map((n) => [n.start, n.end])).toEqual([[1, 3]]);
      // the written note agrees with the held one; the note above is where it is without it
      const pitch = (all: Plan["notes"], name: string): number => all.find((n) => n.name === name)!.freq;
      expect(agreement(pitch(notes, "A3"), pitch(notes, "F#4"))?.cents).toBeCloseTo(0, 6);
      expect(pitch(run, "G4")).toBeCloseTo(pitch(trill(style, ""), "G4"), 9);
    }
  });

  it("does not change the held string or the bow during the Sarabanda's trills", () => {
    const { notes, actions, compromises } = planPerformance(sarabanda, { repeats: true });
    expect(compromises.filter((c) => c.includes("trill")).every((c) => /played as \d+ notes/.test(c))).toBe(true);
    const g4 = notes.find((n) => n.bar === 9 && n.name === "G4")!;
    const during = actions.filter((a) => a.time > g4.start + 1e-6 && a.time < g4.start + 1.9 && a.hold);
    expect(during.length).toBeGreaterThan(8);
    for (const a of during) {
      expect(a.bow).toBeUndefined();
      expect(a.hold!.find((h) => h.string === g4.string)!.stop).toBe(g4.stop);
    }
  });

  it("slurs bar 3 of the Sarabanda in pairs over held notes, and leaves its last note alone", () => {
    const plan = planPerformance(sarabanda, { bars: [3, 3] });
    const beat = 60 / plan.tempo;
    const at = (beats: number): string[] => sounding(plan, beats * beat);
    expect([0.4, 0.75, 1.4, 1.75, 2.4].map(at)).toEqual([["F4", "A4"], ["F4", "Bb4"], ["E4", "Bb4"], ["E4", "A4"], ["D4", "A4"]]);
    const top = plan.notes.filter((n) => n.beat % 1 === 0.5);
    expect(top.map((n) => [n.name, n.slurred])).toEqual([["Bb4", true], ["A4", true], ["D5", false]]);
    expect(at(2.75)).toEqual(["D5"]);
  });

  it("counts both notes of a trill in the reach of the hand", () => {
    const strings = (tr: string): number[] => {
      const { notes } = held(`1 | G5/1\n+ | F4/1${tr}`);
      return ["G5", "F4"].map((name) => notes.find((n) => n.name === name)!.string);
    };
    expect(strings("tr")).toEqual(strings(""));
  });

  it("keeps a bow change that falls between two notes of a trill in another voice", () => {
    for (const tempo of [143, 147, 161, 166, 173, 175]) {
      const { actions } = planPerformance(parseScore(`time: 4/4\ntempo: ${tempo}\nsection A\n1 | r/4 D5/16t C5/16t D5/16t C5/16t D5/16t C5/16t D5/2\n+ | r/4 F4/8tr F4/8tr F4/2\nsection End\n9 | D4/1`), { bars: [1, 8] });
      expect([tempo, actions.filter((a) => a.bow).length]).toEqual([tempo, 7]);
    }
  });

  it("goes on with a trilled note that is tied over, and plays a trill on a tied note plain", () => {
    const { notes, compromises } = held("1 | C5/4tr~ C5/4 C5/4~ C5/4tr");
    expect(notes.filter((n) => n.start < 1 - 1e-6).length).toBeGreaterThan(10);
    expect(Math.max(...notes.filter((n) => n.start < 2 - 1e-6).map((n) => n.end))).toBeCloseTo(2, 9);
    expect(notes.filter((n) => n.start > 2 - 1e-6)).toHaveLength(1);
    expect(compromises.filter((c) => c.includes("played plain"))).toHaveLength(1);
  });
});

describe("the bow on two strings", () => {
  const play = (header: string, bars: string): Plan =>
    planPerformance(parseScore(`time: 4/4\ntempo: 120\nkey: D minor\n${header}section A\n${bars}\nsection End\n9 | D4/1`), { bars: [1, 8], shape: 0, draw: 0 });
  const strokes = (p: Plan): [number, number | undefined][] => p.actions.filter((a) => a.bow !== undefined).map((a) => [+a.time.toFixed(6), a.bow]);

  it("goes the same way, and lifts at the same places, as on one", () => {
    // three strokes in the first bar, so down bows on the next two need two up bows running
    const line = "1 | D4/4 E4/4( F4/4) A4/4\n2 | D4/4 E4/4 A4/4 G4/4\n3 | D4/4 E4/4 A4/4 G4/4";
    for (const header of ["", "articulation: lifted\n", "style: baroque\narticulation: lifted\n"]) {
      const alone = strokes(play(header, line));
      expect(alone.filter(([, bow]) => bow).map(([, bow]) => bow)).toEqual([1, header.includes("baroque") ? 1 : -1, -1, 1, -1, 1, -1, 1, -1, 1, -1]); // a baroque bow is taken back instead
      expect(alone.filter(([, bow]) => !bow).length > 1).toBe(header !== "");
      expect(strokes(play(header, line.replaceAll("D4", "[G3 D4]").replaceAll("A4", "[D4 A4]")))).toEqual(alone);
    }
  });

  it("joins a chord to the next step alike, whether one voice has it or two", () => {
    const style = "style: baroque\narticulation: lifted\n";
    const one = play(style, "1 | [A4 G5 C#6]/4 D6/16 r/16 r/8 r/2");
    const two = play(style, "1 | C#6/4 D6/16 r/16 r/8 r/2\n+ | [A4 G5]/4 r/2.");
    expect(strokes(one)[1]).toEqual([0.5, -1]);
    expect(strokes(two)).toEqual(strokes(one));
  });

  /** The pressure of a p, for the notes of half a second here. */
  const softly = bowFor(0.5, 0.5).pressure;

  it("plays p and f, also under a slur", () => {
    const { actions } = play("stress: plain\neven: 0\n", "1 | [D4 A4]/4( p [E4 A4]/4) F4/4 f [G4 D5]/4");
    expect(actions.flatMap((a) => (a.force ? [a.force / actions[0].force!] : []))).toEqual([1, softly, softly, 1]);
  });

  it("plays p and f as much softer and louder where it evens out the line", () => {
    // under the bow as each of the four starts: where nothing changes there is no action
    const forces = (p: string, f: string): number[] => {
      const { actions } = play("stress: plain\n", `1 | [D4 A4]/4( ${p} [E4 A4]/4) F4/4 ${f} [G4 D5]/4`);
      return [0, 0.5, 1, 1.5].map((time) => actions.filter((a) => a.force && a.time < time + 1e-6).pop()!.force!);
    };
    const [marked, unmarked] = [forces("p", "f"), forces("", "")];
    const softer = marked.map((x, i) => x / marked[0] / (unmarked[i] / unmarked[0]));
    [1, softly, softly, 1].forEach((x, i) => expect(Math.abs(softer[i] - x)).toBeLessThan(0.03));
  });

  it("softens a held note where the first voice rests", () => {
    const { actions } = play("stress: plain\neven: 0\n", "1 | D5/4 p r/4 C5/2\n+ | F4/2 r/2");
    const forces = actions.flatMap((a) => (a.force ? [[a.time, a.force / actions[0].force!]] : []));
    expect(forces).toEqual([[0, 1], [0.5, softly], [1, softly]]);
  });

  it("starts an upbeat up, whichever voice has its first note", () => {
    for (const upbeat of ["r/4\n+ | D4/4", "C#6/4~\n+ | [A4 G5]/4"]) {
      const tied = upbeat.includes("~") ? "C#6/4 D5/4 E5/4 F5/4" : "D5/4 D5/4 E5/4 F5/4";
      const plan = planPerformance(parseScore(`time: 4/4\ntempo: 120\nsection A\nup | ${upbeat}\n1 | ${tied}\n2 | D5/2.`));
      expect(plan.actions.find((a) => a.bow)!.bow).toBe(-1);
    }
  });

  it("lifts within the last thing a stroke sounds, however long its notes", () => {
    const lifts = (bars: string): [Plan, number] => {
      const p = play("articulation: lifted\n", bars);
      return [p, p.actions.find((a) => a.bow === 0)!.time];
    };
    // a long F4 ends in a second, short stroke; and a long D5 just after a late note below it
    const [short, lift] = lifts("1 | D5/4 B4/32 r/32 r/16 r/8 G5/2\n+ | F4/4~ F4/8 r/8 r/2");
    expect(short.actions.filter((a) => a.bow)[1].time).toBeCloseTo(0.5, 9);
    expect(lift).toBeGreaterThan(0.5625); // the B4 has ended
    const [, late] = lifts("1 | D5/2 G5/2\n+ | r/4. F4/16 r/16 r/2");
    expect(late).toBeGreaterThan(0.875); // so has the F4
  });

  it("is not lifted while a note sounds on through the change of bow", () => {
    const lifts = (below: string): number[] =>
      held(`1 | D5/4 C5/4 r/2\n+ | ${below} r/2`, "4/4\narticulation: lifted").actions.flatMap((a) => (a.bow === 0 && a.time < 1.5 ? [a.time] : []));
    expect(lifts("F4/2")).toEqual([]);
    expect(lifts("F4/4 E4/4")).toEqual([expect.closeTo(1 - 0.85 * 0.14, 9)]); // less than the 0.14 of a lift, as it stays on its strings
  });
});

describe("a bar with its own beats", () => {
  const plan = (bars: string, beats = "\nbeats: strong strong weak"): Plan =>
    planPerformance(parseScore(`time: 3/4\ntempo: 60\nkey: D minor${beats}\nsection A\n${bars}\nsection End\n9 | D4/2.`), { bars: [1, 8], shape: 0, draw: 0 });
  const speeds = (p: Plan): number[] => p.actions.filter((a) => a.bow).map((a) => a.speed!);

  it("is light on the third beat, in bow and pressure alike", () => {
    const { actions } = plan("1 | [D4 A4]/4 [D4 A4]/4 [D4 A4]/4");
    const [one, two, three] = actions.filter((a) => a.bow);
    expect(three.force! / one.force!).toBeCloseTo(0.5);
    expect(two.force! / one.force!).toBeCloseTo(STRESSES.light.up); // only for being an up bow
    // the sharing out of the bow moves the speeds by up to an eighth
    expect(three.speed! / one.speed!).toBeLessThan(0.65);
    expect(two.speed! / one.speed!).toBeGreaterThan(0.85);
  });

  it("eases a stroke that is held into the light beat, and only then", () => {
    const p = plan("1 | A4/4 [D4 A4]/2");
    const easing = p.actions.filter((a) => a.speed !== undefined && a.bow === undefined);
    expect(easing.length).toBeGreaterThan(3);
    expect(easing[0].time).toBeGreaterThan(1.5);
    expect(easing[easing.length - 1].time).toBeCloseTo(2);
    expect(easing[easing.length - 1].speed! / speeds(p)[1]).toBeCloseTo(0.5);
    expect(plan("1 | A4/2 [D4 A4]/4").actions.filter((a) => a.bow === undefined && a.speed !== undefined)).toEqual([]);
  });

  it("leaves long notes alone where the score names no weights", () => {
    expect(plan("1 | A4/4 [D4 A4]/2", "").actions.filter((a) => a.bow === undefined && a.speed !== undefined)).toEqual([]);
  });

  it("plays the Sarabanda so, with the bow staying on its hair", () => {
    expect(sarabanda.meta.beats).toBe("strong strong weak");
    let bowX = 0;
    const { actions } = planPerformance(sarabanda);
    for (const a of actions) if (a.bowX !== undefined) bowX = Math.max(bowX, Math.abs(a.bowX));
    expect(bowX).toBeLessThanOrEqual(1.1);
  });

  it("needs a known weight for every beat", () => {
    expect(() => plan("1 | D4/2.", "\nbeats: strong weak")).toThrow(/beats: needs 3/);
    expect(() => plan("1 | D4/2.", "\nbeats: strong strong heavy")).toThrow(/beats: needs 3/);
  });
});

describe("tuning two notes together", () => {
  it("knows how far an interval is from pure, and how fast it beats", () => {
    expect(agreement(440, 660)).toEqual({ cents: expect.closeTo(0), beats: expect.closeTo(0) });
    // a Pythagorean third over D4: a comma wide, 4 and 5 are the shared partials
    const third = agreement(293.33, 293.33 * (81 / 64))!;
    expect(third.cents).toBeCloseTo(21.5, 1);
    expect(third.beats).toBeCloseTo(293.33 * (4 * (81 / 64) - 5), 5);
    expect(agreement(220, 220 * (12 / 5))).toEqual({ cents: expect.closeTo(0), beats: expect.closeTo(0) }); // a tenth
    expect(agreement(220, 220 * 3)).toMatchObject({ cents: expect.closeTo(0) });
    expect(agreement(300, 420)).toBeNull(); // a tritone
  });

  it("stops a string where the two sound in tune, not where they would be at rest", () => {
    const upper = (together?: "fixed", mark = "ff"): number[] =>
      planPerformance(parseScore(`time: 4/4\ntempo: 60\nkey: D minor\nsection A\n1 | ${mark} [D4 D5]/2 [D4 D5]/4 D5/4`), { together })
        .notes.filter((n) => n.name === "D5")
        .map((n) => 1200 * Math.log2(OPEN_FREQ[2] / (1 - n.stop) / n.freq));
    const [first, again, alone] = upper();
    // a hard bow takes the open D up, and leaves the fingered one: hardly here, more where the bow is nearer the bridge (below)
    expect(first).toBeGreaterThan(0.01);
    expect(first).toBeLessThan(9);
    expect(again).toBeCloseTo(first, 9); // the finger stays down
    expect(alone).toBeCloseTo(0, 9);
    for (const cents of upper("fixed")) expect(cents).toBeCloseTo(0, 9);
    // an ordinary one leaves both
    for (const cents of upper(undefined, "")) expect(cents).toBeCloseTo(0, 9);
  });

  it("has a bow that is harder than the ordinary one pull an open D up by some cents, and the ordinary one not", () => {
    const [bowed, hard] = [0.55, 0.7].map((speed) => sharpness(STRINGS_OF.violin[1].spec, helmholtzAmp2(speed, 0.12)));
    expect(bowed).toBeCloseTo(0, 9);
    expect(hard).toBeGreaterThan(4);
    expect(hard).toBeLessThan(9);
  });

  it("allows for where the bow is, which a loud mark brings nearer the bridge", () => {
    // the nearer it is the harder it drives the open D
    const [first] = planPerformance(parseScore("time: 4/4\ntempo: 60\nkey: D minor\nsection A\n1 | ff [D4 D5]/2 D4/2")).notes.filter((n) => n.name === "D5");
    expect(1200 * Math.log2(OPEN_FREQ[2] / (1 - first.stop) / first.freq)).toBeGreaterThan(0.5);
  });

  it("moves only the note that joins another, and never an open string", () => {
    const score = parseScore("time: 4/4\ntempo: 60\nkey: D minor\nsection A\n1 | [D4 F4]/2 F4/2");
    const plan = (together?: "fixed" | "pure"): number[] => planPerformance(score, { together }).notes.map((n) => n.freq);
    const [d, f, alone] = plan();
    expect(f / d).toBeCloseTo(6 / 5, 6);
    expect(alone).toBe(plan("fixed")[2]);
    expect(plan("fixed")[1] / d).toBeLessThan(1.195);
    const { notes } = planPerformance(sarabanda, { together: "pure" });
    for (const n of notes) if (n.stop === 0) expect(OPEN_FREQ).toContain(n.freq);
  });

  it("rolls a chord that is written out in small notes over the strings, and leaves thirds in the hand", () => {
    const strings = (bar: string): number[] => planPerformance(parseScore(`time: 3/4\ntempo: 70\nkey: D minor\nsection A\n1 | ${bar}`)).notes.map((n) => n.string);
    expect(strings("{D4 F5}D6/4 D6/4. E6/8")).toEqual([1, 2, 3, 3, 3]); // as at the end of La Folia: it went two octaves up the D string
    expect(strings("{A4 E5}C#6/2 C#6/4").slice(0, 3)).toEqual([2, 3, 3]);
  });
});
