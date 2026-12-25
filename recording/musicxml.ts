/**
 * Reads the small part of MusicXML that a solo-violin movement needs: pitches,
 * lengths, slurs, ties, trills, p and f, rests, repeats with a first ending, and
 * extra voices. A note of another voice that starts and ends with one of the first
 * joins it as a chord; the rest stay voices of their own, and follow the first one's bow
 * rather than slurs of their own. Of slurs inside a slur only the outer one is kept.
 * Tremolos are written out: a note struck again, or two in turn. Fermatas and bow marks are
 * read only if asked for. A harmonic is played as an ordinary note.
 * Also mordents, staccato, accents, grace notes and left-hand pizzicato, and for variations a
 * name and tempo each (see ConvertOptions).
 * Anything else that carries sound is an error, so nothing is dropped silently. There is no DOM in Node, so tags are matched as text; that is safe
 * for the elements used here, which never nest inside themselves.
 */
import { DYNAMICS, WHOLE, isWritable, last, midi } from "./score";
import type { Bar, Dynamic, Item, Pitch, Section, Turn } from "./score";

const elements = (xml: string, tag: string): string[] =>
  [...xml.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?(?:/>|>[\\s\\S]*?</${tag}>)`, "g"))].map((m) => m[0]);
const text = (xml: string, tag: string): string | undefined =>
  new RegExp(`<${tag}(?:\\s[^>]*)?>([^<]*)</${tag}>`).exec(xml)?.[1];

const pitchOf = (el: string): Pitch => ({ letter: text(el, "step")!, alter: Number(text(el, "alter") ?? 0), octave: Number(text(el, "octave")) });

interface Timed {
  start: number;
  item: Item;
  tremolo?: Tremolo;
  inChord?: boolean; // with a note before it, which is the one marked
}
/** A tremolo: this note again and again, or it and the next in turn, every `unit` ticks. */
interface Tremolo {
  unit: number;
  kind: string; // single, start or stop
}

/** Write out the tremolos of a voice. Two notes in turn are each written with the length of one of them. */
function writeOut(voice: Timed[]): Timed[] {
  return voice.flatMap((note, i) => {
    const { start, item, tremolo } = note;
    if (!tremolo) return [note];
    if (tremolo.kind === "stop") return []; // with the one before
    const other = tremolo.kind === "start" ? voice[i + 1] : note;
    const count = (item.length + (other === note ? 0 : (other?.item.length ?? NaN))) / tremolo.unit;
    if (!Number.isInteger(count) || (other !== note && (other.tremolo?.kind !== "stop" || count % 2))) throw new Error("a tremolo that does not come out even");
    const struck = { ...item };
    delete struck.tie;
    const fermata = item.fermata || other.item.fermata;
    return Array.from({ length: count }, (_, k) => {
      const { pitches } = k % 2 ? other.item : item;
      const [first, final] = [k === 0, k === count - 1];
      return {
        start: start + k * tremolo.unit,
        item: {
          ...(first && struck),
          pitches,
          length: tremolo.unit,
          slurStart: first && item.slurStart,
          slurEnd: final && other.item.slurEnd,
          ...(fermata && { fermata }), // all of it is held longer
          ...(final && other.item.tie && { tie: true }),
        },
      };
    });
  });
}

/** The fewest rests filling `ticks`, longest first. */
function rests(ticks: number): Item[] {
  const best: (number[] | undefined)[] = [[]];
  for (let t = 1; t <= ticks; t++) {
    for (let length = t; length > 0; length--) {
      const before = isWritable(length) ? best[t - length] : undefined;
      if (before && before.length + 1 < (best[t]?.length ?? Infinity)) best[t] = [...before, length];
    }
  }
  const lengths = best[ticks];
  if (!lengths) throw new Error(`cannot write a rest of ${ticks} ticks`);
  return lengths.sort((a, b) => b - a).map((length) => ({ pitches: [], length, slurStart: false, slurEnd: false }));
}

const TUPLET = /<actual-notes>(\d+)<\/actual-notes>\s*<normal-notes>(\d+)</;
/** What a source writes above a turn for the note below it. */
const BELOW: Record<string, Turn> = { "\u266f": "#", "\ue262": "#", "\u266d": "b", "\ue260": "b", "\u266e": "=", "\ue261": "=" };
const TYPES: Record<string, number> = { whole: 1, half: 2, quarter: 4, eighth: 8, "16th": 16, "32nd": 32, "64th": 64 };

/** One bar: the first voice's notes and rests with what joins them, and what is
 * left of the other voices, each as long as the bar. A tie holds the whole chord, so
 * only notes tied alike join. */
function readMeasure(xml: string, divisions: number, where: string, { dynamics = {}, marks, topOrnaments, spread }: ConvertOptions, slurs: { depth: number }): Pick<Bar, "items" | "voices"> {
  const ticks = (el: string): number => (Number(text(el, "duration")) * WHOLE) / (4 * divisions);
  const main: Timed[] = [];
  const counted = new Map<Item, { starts: number; ends: number }>();
  const extra: Timed[] = [];
  let time = 0;
  let chordStart = 0;
  let dynamic: Dynamic | undefined;
  let rit = false;
  let graces: Pitch[] = [];
  let below: Turn = "";
  let graceSlurs = 0; // from the grace notes to the note itself
  for (const [el, tag] of xml.matchAll(/<(note|backup|forward|direction)[\s>][\s\S]*?<\/\1>/g)) {
    if (tag === "direction") {
      const written = /<dynamics[^>]*>\s*<([\w-]+)/.exec(el)?.[1];
      const mark = written && (dynamics[written] ?? written);
      if (mark && !(DYNAMICS as readonly string[]).includes(mark)) throw new Error(`${where}: <${mark}> is not supported`);
      dynamic = (mark as Dynamic | undefined) ?? dynamic;
      const word = text(el, "words")?.trim() ?? "";
      below = BELOW[word] ?? below;
      if (marks && word === "rit.") rit = true;
      continue;
    }
    if (tag !== "note") {
      time += tag === "backup" ? -ticks(el) : ticks(el);
      continue;
    }
    for (const [, name] of elements(el, "ornaments").join("").matchAll(/<([\w-]+)/g)) {
      if (!["ornaments", "trill-mark", "wavy-line", "turn", "mordent", "tremolo"].includes(name)) throw new Error(`${where}: <${name}> is not supported`);
    }
    const chord = el.includes("<chord/>");
    if (/<grace[\s/>]/.test(el)) {
      if (!spread && (chord || (text(el, "voice") ?? "1") !== "1")) throw new Error(`${where}: <grace> in a chord or second voice is not supported`);
      if ((text(el, "voice") ?? "1") !== "1") {
        const host = main.find((n) => n.start === time)?.item;
        if (!host) throw new Error(`${where}: grace notes in a second voice, away from the first`);
        (host.graces ??= []).push(pitchOf(el));
        continue;
      }
      const before = last(main)?.item;
      const slurred = (type: string): number => Number(new RegExp(`<slur[^>]*type="${type}"`).test(el));
      if (spread && before && !graceSlurs && /<slur[^>]*type="stop"/.test(el)) {
        // slurred from the note before: it takes a quarter of that one's time
        const length = before.length / 4;
        if (!isWritable(length) || !isWritable(3 * length)) throw new Error(`${where}: no room for a grace note`);
        before.length = 3 * length;
        const item: Item = { pitches: [pitchOf(el)], length, slurStart: false, slurEnd: true };
        counted.set(item, { starts: 0, ends: 1 });
        main.push({ start: time - length, item });
        continue;
      }
      graces.push(pitchOf(el));
      graceSlurs = Math.max(0, graceSlurs - slurred("stop")) + slurred("start");
      continue;
    }
    const start = chord ? chordStart : time;
    // the file rounds the durations of sevenths and ninths
    const tuplet = TUPLET.exec(el);
    const type = TYPES[text(el, "type") ?? ""];
    const length = tuplet && type && !/<dot[\s/>]/.test(el) ? ((WHOLE / type) * Number(tuplet[2])) / Number(tuplet[1]) : ticks(el);
    if (!isWritable(length)) throw new Error(`${where}: unsupported note length ${length}`);
    const rest = /<rest[\s/>]/.test(el);
    const first = (text(el, "voice") ?? "1") === "1" && !chord;
    const item: Item = {
      pitches: rest
        ? []
        : [pitchOf(el)],
      length,
      slurStart: /<slur[^>]*type="start"/.test(el),
      slurEnd: /<slur[^>]*type="stop"/.test(el),
    };
    const count = (type: string): number => el.match(new RegExp(`<slur[^>]*type="${type}"`, "g"))?.length ?? 0;
    // a slur from its own grace notes says nothing of those around
    const ends = Math.max(0, count("stop") - (chord ? 0 : graceSlurs));
    counted.set(item, { starts: count("start"), ends });
    if (/<tie[^>]*type="start"/.test(el)) item.tie = true;
    if (/<trill-mark[\s/>]/.test(el)) item.trill = true;
    if (/<mordent[\s/>]/.test(el)) item.mordent = true;
    if (/<staccato[\s/>]/.test(el)) item.staccato = true;
    if (/<accent[\s/>]/.test(el)) item.accent = true;
    if (/<stopped[\s/>]/.test(el)) item.pizz = true; // a "+": for a violin, the left hand plucks
    if (/<turn[\s/>]/.test(el)) {
      item.turn = below;
      below = "";
    }
    if (marks && /<fermata[\s/>]/.test(el)) item.fermata = true;
    if (marks && /<(up|down)-bow[\s/>]/.test(el)) item.bow = el.includes("<down-bow") ? 1 : -1;
    const shake = /<tremolo(?:\s[^>]*?type="(\w+)"[^>]*|\s[^>]*)?>\s*(\d)\s*</.exec(el);
    const kind = shake?.[1] ?? "single";
    if (el.includes("<tremolo") && (!shake || !["single", "start", "stop"].includes(kind))) throw new Error(`${where}: this <tremolo> is not supported`);
    const beams = Math.max(0, Math.log2((type ?? 4) / 4)) + Number(shake?.[2]);
    const ratio = tuplet && kind === "single" ? Number(tuplet[2]) / Number(tuplet[1]) : 1; // two in turn are only written like a tuplet
    const tremolo = shake && { kind, unit: (WHOLE / 4 / 2 ** beams) * ratio };
    if (first && rit) {
      item.rit = true;
      rit = false;
    }
    if (first && dynamic) {
      item.dynamic = dynamic;
      dynamic = undefined;
    }
    if (first && graces.length) {
      if (rest) throw new Error(`${where}: grace notes before a rest are not supported`);
      item.slurEnd = ends > 0;
      item.graces = graces;
      graces = [];
      graceSlurs = 0;
    }
    if (first || !rest) (first ? main : extra).push({ start, item, ...(tremolo && { tremolo }), ...(chord && { inChord: true }) });
    chordStart = start;
    if (!chord) time += length;
  }
  if (graces.length) throw new Error(`${where}: grace notes at the end of a bar are not supported`);
  const lanes: Timed[][] = [];
  const end = (n: Timed): number => n.start + n.item.length;
  for (const note of extra.sort((a, b) => a.start - b.start)) {
    const { start, item, tremolo, inChord } = note;
    const joins = (n: Timed): boolean =>
      n.item.pitches.length > 0 && n.start === start && n.item.length === item.length && !n.item.tie === !item.tie && (inChord || (n.tremolo?.kind === tremolo?.kind && n.tremolo?.unit === tremolo?.unit));
    const host = [main, ...lanes].flat().find(joins);
    if (host) {
      // a trill belongs to one pitch, and only the top one can have it
      const [top, below] = midi(item.pitches[0]) > midi(last(host.item.pitches)!) ? [item, host.item] : [host.item, item];
      if (topOrnaments) {
        if (below.turn !== undefined) top.turn = below.turn;
        top.trill ||= below.trill;
        delete below.trill;
        top.mordent ||= below.mordent;
        delete below.mordent;
      }
      if (below.trill || below.mordent || (below.turn !== undefined && !topOrnaments)) throw new Error(`${where}: a trill, mordent or turn below the top note is not supported`);
      if (host.item.bow && item.bow && host.item.bow !== item.bow) throw new Error(`${where}: a chord marked both up and down bow`);
      host.item.bow ??= item.bow;
      host.item.fermata ||= item.fermata;
      if (top.tie) host.item.tie = true;
      if (top.trill) host.item.trill = true;
      if (top.mordent) host.item.mordent = true;
      if (top.turn !== undefined) host.item.turn = top.turn;
      host.item.pitches.push(...item.pitches);
      host.item.pitches.sort((a, b) => midi(a) - midi(b));
      continue;
    }
    const free = lanes.find((lane) => end(last(lane)!) <= start);
    if (free) free.push(note);
    else lanes.push([note]);
  }
  const total = end(last(main)!);
  // only the outermost slur counts
  for (const { item } of main) {
    const { starts, ends } = counted.get(item) ?? { starts: 0, ends: 0 };
    const before = slurs.depth;
    slurs.depth = Math.max(0, before - ends);
    item.slurEnd &&= before > 0 && !slurs.depth;
    item.slurStart &&= !slurs.depth;
    slurs.depth += starts;
  }
  const voices = lanes.map((written) => {
    const lane = writeOut(written);
    for (const { item } of lane) item.slurStart = item.slurEnd = false;
    let at = 0;
    const items = lane.flatMap((n) => {
      const gap = rests(n.start - at);
      at = end(n);
      return [...gap, n.item];
    });
    return [...items, ...rests(total - at)];
  });
  return { items: writeOut(main).map((n) => n.item), ...(voices.length && { voices }) };
}

/** Play a bar's voices as chords, each note struck again whenever another starts. */
function strike({ items, voices = [] }: Pick<Bar, "items" | "voices">): Item[] {
  const timed = [items, ...voices].flatMap((voice) => {
    let at = 0;
    return voice.map((item) => ({ item, start: at, end: (at += item.length) }));
  });
  const starts = [...new Set(timed.map((n) => n.start))].sort((a, b) => a - b);
  const total = Math.max(...timed.map((n) => n.end));
  return starts.map((start, i) => {
    const pitches = timed.filter((n) => n.start <= start && n.end > start).flatMap((n) => n.item.pitches);
    const dynamic = timed.find((n) => n.start === start && n.item.dynamic)?.item.dynamic;
    return {
      pitches: pitches.sort((a, b) => midi(a) - midi(b)),
      length: (starts[i + 1] ?? total) - start,
      slurStart: false,
      slurEnd: false,
      ...(dynamic && { dynamic }),
    };
  });
}

export interface ConvertOptions {
  /** Words that start a part with a name of its own: a theme, a variation. Each of its
   * sections gets the part's tempo. */
  parts?: RegExp;
  /** Further lines for the sections of a part, by its name. */
  partMeta?: Record<string, Record<string, string>>;
  /** Parts whose held notes are struck again with every chord. */
  struck?: string[];
  /** The first and last bar of a "sempre legato": each bar without slurs gets one. */
  legato?: [number, number][];
  /** Sections that start at these bars, where the source does not name them. */
  sections?: Record<number, { name: string; meta?: Record<string, string> }>;
  /** What to make of dynamics that a score cannot have, or should not: { sfz: "f" }. */
  dynamics?: Record<string, Dynamic>;
  /** Read fermatas, "rit." and up and down bows. */
  marks?: boolean;
  /** A trill, mordent or turn on any note of a chord is meant for its top note: MuseScore puts it on the lowest. */
  topOrnaments?: boolean;
  /** Play grace notes that are chords, or in a lower voice, one by one from the lowest, and
   * those slurred from the note before in its time. */
  spread?: boolean;
}

/** Convert `count` measures starting at index `from` (movements share a file). */
export function convertMusicXml(xml: string, from: number, count: number, options: ConvertOptions = {}): Section[] {
  const { parts, partMeta = {}, struck = [], legato = [], sections: starts = {} } = options;
  const slurs = { depth: 0 };
  const divisions = Number(text(xml, "divisions"));
  const measures = elements(xml, "measure").slice(from, from + count);
  measures.forEach((m, i) => {
    // bars played in another order than written; a tempo in <sound> is ignored
    const jump = /<(segno|coda)[\s/>]|<ending[^>]*number="(?![12]")|<sound[^>]*\b(segno|coda|dacapo|dalsegno|tocoda|fine)=/.exec(m);
    if (jump) throw new Error(`measure ${from + i + 1}: <${jump[1] ?? jump[2] ?? "ending"}> is not supported`);
  });
  const sections: Section[] = [];
  let number = 0;
  let open = false;
  let ending = 0; // bars so far of a first ending: played, but not counted on
  // the first bar of a section can be short without being marked as an upbeat
  const timeIn = (m: string): RegExpExecArray | null => /<beats>(\d+)<\/beats>\s*<beat-type>(\d+)</.exec(m);
  const sameTime = (a: RegExpExecArray, b?: RegExpExecArray | null): boolean => a[1] === b?.[1] && a[2] === b[2];
  const usual = measures.map(timeIn).find(Boolean);
  let time = usual;
  let part: { name: string; tempo?: string; sections: number } | undefined;
  measures.forEach((m, i) => {
    const name = parts && [...m.matchAll(/<words[^>]*>([^<]*)</g)].map((w) => w[1]).find((w) => parts.test(w));
    if (name) {
      part = { name, tempo: /<sound[^>]*\btempo="([\d.]+)"/.exec(m)?.[1] ?? part?.tempo, sections: 0 };
      open = false;
    }
    if (starts[i + 1]) open = false;
    if (/<repeat direction="forward"/.test(m)) open = false; // a repeat can start in mid-piece
    const changed = timeIn(m);
    if (changed) {
      if (open && !sameTime(changed, time)) throw new Error(`measure ${from + i + 1}: another metre needs a section of its own`);
      time = changed;
    }
    const full = time ? (Number(time[1]) * WHOLE) / Number(time[2]) : 0;
    if (/<ending[^>]*number="1"[^>]*type="start"/.test(m)) ending = 1;
    const music = readMeasure(m, divisions, `measure ${from + i + 1}`, options, slurs);
    const short = music.items.reduce((sum, it) => sum + it.length, 0) < full;
    const upbeat = !ending && (/^<measure[^>]*implicit="yes"/.test(m) || (!open && short)) && !/<repeat direction="backward"/.test(m);
    if (part && struck.includes(part.name)) {
      music.items = strike(music);
      delete music.voices;
    }
    if (legato.some(([a, b]) => i + 1 >= a && i + 1 <= b) && !music.items.some((it) => it.slurStart || it.slurEnd)) {
      music.items[0].slurStart = true;
      last(music.items)!.slurEnd = true;
    }
    if (/<wavy-line[^>]*type="(stop|continue)"/.test(m) && !/<trill-mark/.test(m)) {
      // a trill from the bar before goes on
      if (!sections.length) throw new Error(`measure ${from + i + 1}: a trill goes on from the bar before, which is left out`);
      const held = last(last(sections)!.bars)!.items;
      last(held)!.tie = true;
      music.items[0].trill = true;
    }
    const own = starts[i + 1];
    const metre = time && usual && !sameTime(time, usual) ? { time: `${time[1]}/${time[2]}` } : undefined;
    if (!open && own) sections.push({ name: own.name, repeat: false, bars: [], meta: { ...metre, ...own.meta } });
    else if (!open && part) {
      const meta = { ...metre, ...(part.tempo && { tempo: part.tempo }), ...partMeta[part.name] };
      sections.push({ name: part.sections++ ? `${part.name}, second half` : part.name, repeat: false, bars: [], meta });
    } else if (!open) sections.push({ name: String.fromCharCode(65 + sections.length), repeat: false, bars: [], ...(metre && { meta: metre }) });
    open = true;
    if (!upbeat && !ending) number++;
    last(sections)!.bars.push({ number: number + ending, upbeat, ...(ending && { firstEnding: true }), ...music });
    if (ending) ending = /<ending[^>]*type="(stop|discontinue)"/.test(m) ? 0 : ending + 1;
    if (/<repeat direction="backward"/.test(m)) {
      last(sections)!.repeat = true;
      open = false;
    }
  });
  return sections;
}
