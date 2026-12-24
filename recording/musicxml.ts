/**
 * Reads the small part of MusicXML that a solo-violin movement needs: pitches,
 * lengths, slurs, ties, trills, p and f, rests, repeats with a first ending, and
 * extra voices. A note of another voice that starts and ends with one of the first
 * joins it as a chord; the rest stay voices of their own. A fermata is ignored.
 * Also staccato, accents, grace notes and left-hand pizzicato, and for variations a
 * name and tempo each (see ConvertOptions).
 * Anything else that carries sound is an error, so nothing is dropped silently. There is no DOM in Node, so tags are matched as text; that is safe
 * for the elements used here, which never nest inside themselves.
 */
import { WHOLE, isWritable, last, midi } from "./score";
import type { Bar, Dynamic, Item, Pitch, Section } from "./score";

const elements = (xml: string, tag: string): string[] =>
  [...xml.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?(?:/>|>[\\s\\S]*?</${tag}>)`, "g"))].map((m) => m[0]);
const text = (xml: string, tag: string): string | undefined =>
  new RegExp(`<${tag}(?:\\s[^>]*)?>([^<]*)</${tag}>`).exec(xml)?.[1];

const pitchOf = (el: string): Pitch => ({ letter: text(el, "step")!, alter: Number(text(el, "alter") ?? 0), octave: Number(text(el, "octave")) });

interface Timed {
  start: number;
  item: Item;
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
const TYPES: Record<string, number> = { whole: 1, half: 2, quarter: 4, eighth: 8, "16th": 16, "32nd": 32, "64th": 64 };

/** One bar: the first voice's notes and rests with what joins them, and what is
 * left of the other voices, each as long as the bar. A tie holds the whole chord, so
 * only notes tied alike join. */
function readMeasure(xml: string, divisions: number, where: string): Pick<Bar, "items" | "voices"> {
  const ticks = (el: string): number => (Number(text(el, "duration")) * WHOLE) / (4 * divisions);
  const main: Timed[] = [];
  const extra: Timed[] = [];
  let time = 0;
  let chordStart = 0;
  let dynamic: Dynamic | undefined;
  let graces: Pitch[] = [];
  let graceSlur = false; // the slur from the grace notes to the note itself
  for (const [el, tag] of xml.matchAll(/<(note|backup|forward|direction)[\s>][\s\S]*?<\/\1>/g)) {
    if (tag === "direction") {
      const mark = /<dynamics[^>]*>\s*<([\w-]+)/.exec(el)?.[1];
      if (mark && mark !== "p" && mark !== "f") throw new Error(`${where}: <${mark}> is not supported`);
      dynamic = (mark as Dynamic | undefined) ?? dynamic;
      continue;
    }
    if (tag !== "note") {
      time += tag === "backup" ? -ticks(el) : ticks(el);
      continue;
    }
    for (const [, name] of elements(el, "ornaments").join("").matchAll(/<([\w-]+)/g)) {
      if (!["ornaments", "trill-mark", "wavy-line"].includes(name)) throw new Error(`${where}: <${name}> is not supported`);
    }
    const chord = el.includes("<chord/>");
    if (/<grace[\s/>]/.test(el)) {
      if (chord || (text(el, "voice") ?? "1") !== "1") throw new Error(`${where}: <grace> in a chord or second voice is not supported`);
      graces.push(pitchOf(el));
      graceSlur ||= /<slur[^>]*type="start"/.test(el);
      continue;
    }
    const start = chord ? chordStart : time;
    // the file rounds the durations of sevenths and ninths
    const tuplet = TUPLET.exec(el);
    const type = TYPES[text(el, "type") ?? ""];
    const length = tuplet && type && !/<dot[\s/>]/.test(el) ? ((WHOLE / type) * Number(tuplet[2])) / Number(tuplet[1]) : ticks(el);
    if (!isWritable(length)) throw new Error(`${where}: unsupported note length ${length}`);
    const rest = /<rest[\s/>]/.test(el);
    const item: Item = {
      pitches: rest
        ? []
        : [pitchOf(el)],
      length,
      slurStart: /<slur[^>]*type="start"/.test(el),
      slurEnd: /<slur[^>]*type="stop"/.test(el),
    };
    if (/<tie[^>]*type="start"/.test(el)) item.tie = true;
    if (/<trill-mark[\s/>]/.test(el)) item.trill = true;
    if (/<staccato[\s/>]/.test(el)) item.staccato = true;
    if (/<accent[\s/>]/.test(el)) item.accent = true;
    if (/<stopped[\s/>]/.test(el)) item.pizz = true; // a "+": for a violin, the left hand plucks
    const first = (text(el, "voice") ?? "1") === "1" && !chord;
    if (first && dynamic) {
      item.dynamic = dynamic;
      dynamic = undefined;
    }
    if (first && graces.length) {
      if (rest) throw new Error(`${where}: grace notes before a rest are not supported`);
      if (graceSlur) item.slurEnd = false;
      item.graces = graces;
      graces = [];
      graceSlur = false;
    }
    if (first || !rest) (first ? main : extra).push({ start, item });
    chordStart = start;
    if (!chord) time += length;
  }
  if (graces.length) throw new Error(`${where}: grace notes at the end of a bar are not supported`);
  const lanes: Timed[][] = [];
  const end = (n: Timed): number => n.start + n.item.length;
  for (const note of extra.sort((a, b) => a.start - b.start)) {
    const { start, item } = note;
    const joins = (n: Timed): boolean =>
      n.item.pitches.length > 0 && n.start === start && n.item.length === item.length && !n.item.tie === !item.tie;
    const host = [main, ...lanes].flat().find(joins);
    if (host) {
      // a trill belongs to one pitch, and only the top one can have it
      const [top, below] = midi(item.pitches[0]) > midi(last(host.item.pitches)!) ? [item, host.item] : [host.item, item];
      if (below.trill) throw new Error(`${where}: a trill below the top note is not supported`);
      if (top.tie) host.item.tie = true;
      if (top.trill) host.item.trill = true;
      host.item.pitches.push(...item.pitches);
      host.item.pitches.sort((a, b) => midi(a) - midi(b));
      continue;
    }
    const free = lanes.find((lane) => end(last(lane)!) <= start);
    if (free) free.push(note);
    else lanes.push([note]);
  }
  const total = end(last(main)!);
  const voices = lanes.map((lane) => {
    let at = 0;
    const items = lane.flatMap((n) => {
      const gap = rests(n.start - at);
      at = end(n);
      return [...gap, n.item];
    });
    return [...items, ...rests(total - at)];
  });
  return { items: main.map((n) => n.item), ...(voices.length && { voices }) };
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
}

/** Convert `count` measures starting at index `from` (movements share a file). */
export function convertMusicXml(xml: string, from: number, count: number, { parts, partMeta = {}, struck = [], legato = [] }: ConvertOptions = {}): Section[] {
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
  const time = measures.map((m) => /<beats>(\d+)<\/beats>\s*<beat-type>(\d+)</.exec(m)).find(Boolean);
  const full = time ? (Number(time[1]) * WHOLE) / Number(time[2]) : 0;
  let part: { name: string; tempo?: string; sections: number } | undefined;
  measures.forEach((m, i) => {
    const name = parts && [...m.matchAll(/<words[^>]*>([^<]*)</g)].map((w) => w[1]).find((w) => parts.test(w));
    if (name) {
      part = { name, tempo: /<sound[^>]*\btempo="([\d.]+)"/.exec(m)?.[1] ?? part?.tempo, sections: 0 };
      open = false;
    }
    if (/<ending[^>]*number="1"[^>]*type="start"/.test(m)) ending = 1;
    if (/<repeat direction="forward"/.test(m)) open = false; // a repeat can start in mid-piece
    const music = readMeasure(m, divisions, `measure ${from + i + 1}`);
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
    if (!open && part) {
      const meta = { ...(part.tempo && { tempo: part.tempo }), ...partMeta[part.name] };
      sections.push({ name: part.sections++ ? `${part.name}, second half` : part.name, repeat: false, bars: [], meta });
    } else if (!open) sections.push({ name: String.fromCharCode(65 + sections.length), repeat: false, bars: [] });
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
