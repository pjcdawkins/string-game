/**
 * Reads the small part of MusicXML that a solo-violin movement needs: pitches,
 * lengths, slurs, ties, trills, p and f, rests, repeats, and extra voices that only
 * add notes to the first. A fermata is ignored. Anything else that carries sound is an error, so nothing is dropped
 * silently. There is no DOM in Node, so tags are matched as text; that is safe
 * for the elements used here, which never nest inside themselves.
 */
import { WHOLE, isWritable, last, midi } from "./score";
import type { Bar, Dynamic, Item, Section } from "./score";

const elements = (xml: string, tag: string): string[] =>
  [...xml.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?(?:/>|>[\\s\\S]*?</${tag}>)`, "g"))].map((m) => m[0]);
const text = (xml: string, tag: string): string | undefined =>
  new RegExp(`<${tag}(?:\\s[^>]*)?>([^<]*)</${tag}>`).exec(xml)?.[1];

interface Timed {
  start: number;
  item: Item;
}

/** One bar: the first voice's notes and rests, with other voices merged in. */
function readMeasure(xml: string, divisions: number, where: string): Item[] {
  const ticks = (el: string): number => (Number(text(el, "duration")) * WHOLE) / (4 * divisions);
  const main: Timed[] = [];
  const extra: Timed[] = [];
  let time = 0;
  let chordStart = 0;
  let dynamic: Dynamic | undefined;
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
    if (/<grace[\s/>]/.test(el)) throw new Error(`${where}: <grace> is not supported`);
    for (const [, name] of elements(el, "ornaments").join("").matchAll(/<([\w-]+)/g)) {
      if (name !== "ornaments" && name !== "trill-mark") throw new Error(`${where}: <${name}> is not supported`);
    }
    const chord = el.includes("<chord/>");
    const start = chord ? chordStart : time;
    const length = ticks(el);
    if (!isWritable(length)) throw new Error(`${where}: unsupported note length ${length}`);
    const rest = /<rest[\s/>]/.test(el);
    const item: Item = {
      pitches: rest
        ? []
        : [{ letter: text(el, "step")!, alter: Number(text(el, "alter") ?? 0), octave: Number(text(el, "octave")) }],
      length,
      slurStart: /<slur[^>]*type="start"/.test(el),
      slurEnd: /<slur[^>]*type="stop"/.test(el),
    };
    if (/<tie[^>]*type="start"/.test(el)) item.tie = true;
    if (/<trill-mark[\s/>]/.test(el)) item.trill = true;
    const first = (text(el, "voice") ?? "1") === "1" && !chord;
    if (first && dynamic) {
      item.dynamic = dynamic;
      dynamic = undefined;
    }
    if (first || !rest) (first ? main : extra).push({ start, item });
    chordStart = start;
    if (!chord) time += length;
  }
  for (const { start, item } of extra) {
    const host = main.find((n) => n.start === start && n.item.length === item.length);
    if (!host) throw new Error(`${where}: a second voice does not line up with the first`);
    // a tie or trill belongs to one pitch, and only the top one can have it
    const [top, below] = midi(item.pitches[0]) > midi(last(host.item.pitches)!) ? [item, host.item] : [host.item, item];
    if (below.tie || below.trill) throw new Error(`${where}: a tie or trill below the top note is not supported`);
    if (top.tie) host.item.tie = true;
    if (top.trill) host.item.trill = true;
    host.item.pitches.push(...item.pitches);
    host.item.pitches.sort((a, b) => midi(a) - midi(b));
  }
  return main.map((n) => n.item);
}

/** Convert `count` measures starting at index `from` (movements share a file). */
export function convertMusicXml(xml: string, from: number, count: number): Section[] {
  const divisions = Number(text(xml, "divisions"));
  const measures = elements(xml, "measure").slice(from, from + count);
  measures.forEach((m, i) => {
    // bars played in another order than written; a tempo in <sound> is ignored
    const jump = /<(ending|segno|coda)[\s/>]|<sound[^>]*\b(segno|coda|dacapo|dalsegno|tocoda|fine)=/.exec(m);
    if (jump) throw new Error(`measure ${from + i + 1}: <${jump[1] ?? jump[2]}> is not supported`);
  });
  const sections: Section[] = [];
  let number = 0;
  let open = false;
  // the first bar of a section can be short without being marked as an upbeat
  const time = measures.map((m) => /<beats>(\d+)<\/beats>\s*<beat-type>(\d+)</.exec(m)).find(Boolean);
  const full = time ? (Number(time[1]) * WHOLE) / Number(time[2]) : 0;
  measures.forEach((m, i) => {
    const items = readMeasure(m, divisions, `measure ${from + i + 1}`);
    const short = items.reduce((sum, it) => sum + it.length, 0) < full;
    const upbeat = (/^<measure[^>]*implicit="yes"/.test(m) || (!open && short)) && !/<repeat direction="backward"/.test(m);
    if (!open) sections.push({ name: String.fromCharCode(65 + sections.length), repeat: false, bars: [] });
    open = true;
    if (!upbeat) number++;
    const bar: Bar = { number, upbeat, items };
    last(sections)!.bars.push(bar);
    if (/<repeat direction="backward"/.test(m)) {
      last(sections)!.repeat = true;
      open = false;
    }
  });
  return sections;
}
