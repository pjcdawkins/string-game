/**
 * Decides what in a recording is a fault, and whose. The player's part is
 * checked from the control log alone (was the right thing asked for, at the
 * right time?), so what is left is the violin's answer to correct playing.
 */
import { analyseNotes, checkSignal, leftStrings, median, ringAfter } from "./analyse";
import type { Agreement } from "../src/intonation";
import type { LeftString, NoteResult, Verdict } from "./analyse";
import { STRUNG } from "./strings";
import type { InstrumentName } from "../src/instrument";
import type { Plan, PlannedNote } from "./plan";
import { FINGER_RADIUS } from "../src/instrument";
import { agreement } from "../src/intonation";

export interface ControlLog {
  params: { block: number; name: string; value: number }[];
  messages: { block: number; data: { type: string; index?: number; second?: number } }[];
  plucks?: { block: number }[];
}

export interface Recording {
  title: string;
  revision: string;
  plan: Plan;
  log: ControlLog;
  player: { maxDrift: number; outOfBow: number };
  mismatch: number; // largest browser-to-Node sample difference
  mix: Float32Array[]; // what is heard
  dry: Float32Array; // the instrument before limiter and reverb
  ceiling: number; // the highest level its output saturator lets through
  bowed: Float32Array; // the string under the bow alone, from the Node replay
  ringing: Float32Array; // all the other strings
  strings: Float32Array[]; // each string alone
  rate: number;
  quantum: number;
  renderMs: number;
}

export interface Fault {
  whose: "player" | "violin";
  text: string;
}

/**
 * Limits. The signal ones are definitions. The others only catch what is
 * plainly wrong; recording/README.md gives the levels measured around them.
 */
const LIMITS = {
  /** Heavy saturation: within a tenth of the output saturator's ceiling. */
  saturation: 0.9,
  saturatedShare: 0.001,
  /** The usual -1 dB of headroom left below full scale in what is heard. */
  heardPeak: 10 ** (-1 / 20),
  /** Below the piece's median note level, a note is as good as missing. */
  quietDb: 25,
  /** A lifted bow must leave the sound at least this far down after RING_S. A cello's open
   * low strings ring for longer. */
  ringDb: { violin: -20, cello: -15 },
  /** A stopped string the bow has left must not break out at its open pitch
   * this loud against the bowed string. Clearly audible as a stray note. */
  strayOpenDb: -20,
  /** Browser and Node may differ by rounding, not by timing. */
  mismatch: 1e-3,
};
const RING_S = 1.5;

const noteAt = (n: PlannedNote, names: string[]): string =>
  `bar ${String(n.bar).padStart(2)} beat ${n.beat.toFixed(2)} ${n.name.padEnd(3)} on ${names[n.string]}`;

/** Does the control log ask for each planned note? */
export function checkPlayer(rec: Pick<Recording, "plan" | "log" | "player" | "rate" | "quantum">): Fault[] {
  const faults: Fault[] = [];
  const { names } = STRUNG[rec.plan.instrument];
  const add = (text: string): void => void faults.push({ whose: "player", text });
  const now: Record<string, number> = { string: 2, second: -1 };
  const events = [
    ...rec.log.params.map((p) => ({ block: p.block, name: p.name, value: p.value })),
    ...rec.log.messages.flatMap((m) =>
      m.data.type === "selectString"
        ? [{ block: m.block, name: "string", value: m.data.index! }, { block: m.block, name: "second", value: m.data.second ?? -1 }]
        : []
    ),
  ].sort((a, b) => a.block - b.block);
  let next = 0;
  // before any slide away from it
  const late = (n: PlannedNote): number => {
    const usual = n.start + 0.9 * (n.end - n.start);
    return n.slide ? Math.min(usual, n.end - n.slide - 0.005) : usual;
  };
  for (const n of [...rec.plan.notes].sort((a, b) => late(a) - late(b))) {
    // late in the note, when the finger is down and the bow up to speed
    const block = (late(n) * rec.rate) / rec.quantum;
    while (events[next]?.block <= block) now[events[next].name] = events[next++].value;
    if (now.string !== n.string && now.second !== n.string) {
      add(`${noteAt(n, names)}: string ${names[now.string]} was selected`);
      continue;
    }
    const [on, position] = now.string === n.string ? [now.fingerOn, now.fingerPosition] : [now.secondFingerOn, now.secondFingerPosition];
    const stop = on > 0.5 ? position + FINGER_RADIUS : 0;
    if (Math.abs(1200 * Math.log2((1 - stop) / (1 - n.stop))) > 1) add(`${noteAt(n, names)}: the finger was in the wrong place`);
    if (n.plucked) {
      const at = Math.round((n.start * rec.rate) / rec.quantum);
      if (!rec.log.plucks?.some((p) => p.block === at)) add(`${noteAt(n, names)}: it was not plucked`);
      if (now.bowOn > 0.5) add(`${noteAt(n, names)}: the bow was on the string`);
    } else if (!(now.bowOn > 0.5) || Math.abs(now.bowVelocity) < 0.05) add(`${noteAt(n, names)}: the bow was not moving`);
  }
  if (rec.player.outOfBow) add(`the bow ran out of hair (${rec.player.outOfBow} frames)`);
  if (rec.player.maxDrift > 0.1) {
    add(`a stroke's bow travel is ${rec.player.maxDrift.toFixed(2)} off the plan: strokeTravel no longer matches the app`);
  }
  return faults;
}

const FAULT_TEXT: Partial<Record<Verdict, string>> = {
  octave: "sounds an octave high (double slip)",
  whistle: "whistles on a higher partial",
  previous: "stuck on the previous note",
  wrong: "sounds at the wrong pitch",
  noise: "has no clear pitch",
  silent: "is silent",
};

export function judgeNotes(results: NoteResult[], instrument: InstrumentName = "violin"): (Fault & { result: NoteResult })[] {
  const { names } = STRUNG[instrument];
  const typical = median(results.map((r) => r.level));
  return results.flatMap((r) => {
    if (r.note.rolled || r.note.grace) return []; // touched in passing: listed, not judged
    const what =
      r.level < typical - LIMITS.quietDb ? FAULT_TEXT.silent : r.verdict === "ok" ? undefined : FAULT_TEXT[r.verdict];
    return what ? [{ result: r, whose: "violin" as const, text: `${noteAt(r.note, names)}: ${what}, ${r.note.slurred ? "slurred" : "new bow"}` }] : [];
  });
}

/** Every two notes held together, how far their interval is from the plan, and
 * how they agree as played. */
function doubleStops(results: NoteResult[]): { ok: boolean; error: number; played: Agreement | null }[] {
  const freq = (r: NoteResult): number => r.note.freq * 2 ** (r.cents / 1200);
  return results.flatMap((a, i) =>
    results.slice(i + 1).flatMap((b) =>
      Math.min(a.note.end, b.note.end) - Math.max(a.note.start, b.note.start) > 1e-3 && !a.note.rolled && !b.note.rolled
        ? [{ ok: a.verdict === "ok" && b.verdict === "ok", error: a.cents - b.cents, played: agreement(Math.min(freq(a), freq(b)), Math.max(freq(a), freq(b))) }]
        : []
    )
  );
}

const fixed = (x: number, digits = 0): string => (Number.isFinite(x) ? x.toFixed(digits) : "-");

function percentile(values: number[], q: number): number {
  const s = values.filter(Number.isFinite).sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : NaN;
}

/** One noise seed's result, small enough to keep for many seeds. */
export interface Run {
  failed: { note: number; verdict: Verdict }[]; // indexes into plan.notes
  stray: number; // stopped strings that sound their open pitch when left
  saturated: number; // share of samples
  cents: number[]; // tuning error of every plan.notes, NaN where it never settled in tune
  ringing: number[]; // dB, the other strings against the bowed one, likewise
}

/** The part of the report that varies with the bow noise and needs no browser. */
export function judgeRun(
  rec: Pick<Recording, "plan" | "dry" | "bowed" | "ringing" | "strings" | "ceiling" | "rate">
): Run {
  const { notes } = rec.plan;
  const at = new Map(notes.map((n, i) => [n, i]));
  const results = analyseNotes(rec, rec.rate, notes);
  return {
    failed: judgeNotes(results, rec.plan.instrument).map(({ result: r }) => ({
      note: at.get(r.note)!,
      verdict: r.verdict === "ok" ? "silent" : r.verdict, // in tune but failed: too quiet
    })),
    stray: countStray(leftStrings(rec.strings, rec.bowed, rec.rate, notes, STRUNG[rec.plan.instrument].freq)),
    saturated: checkSignal([rec.dry], LIMITS.saturation * rec.ceiling).saturated,
    cents: results.map((r) => Number(r.cents.toFixed(2))),
    ringing: results.map((r) => Number(r.ringing.toFixed(2))),
  };
}

const countStray = (left: LeftString[]): number => left.filter((l) => l.open > LIMITS.strayOpenDb).length;

/** Mean, its standard error, and the range. */
function spreadOf(values: number[], digits = 1): string {
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, values.length - 1);
  const error = Math.sqrt(variance / values.length);
  return `${mean.toFixed(digits)} +- ${error.toFixed(digits)} (${Math.min(...values).toFixed(digits)} to ${Math.max(...values).toFixed(digits)})`;
}

/** Several seeds side by side: how often things fail, and which notes. */
export function reportSeeds(plan: Plan, runs: (Run & { seed: number })[]): string {
  const { names } = STRUNG[plan.instrument];
  const judged = plan.notes.filter((n) => !n.rolled && !n.grace);
  const slurred = (run: Run, want: boolean): number => run.failed.filter((f) => plan.notes[f.note].slurred === want).length;
  const lines = [
    `${runs.length} noise seeds, ${runs[0].seed} to ${runs[runs.length - 1].seed}: mean +- standard error (range) per run`,
    `  failed notes, of ${judged.length}: ${spreadOf(runs.map((r) => r.failed.length))}`,
    `    on a new bow, of ${judged.filter((n) => !n.slurred).length}: ${spreadOf(runs.map((r) => slurred(r, false)))}`,
    `    slurred, of ${judged.filter((n) => n.slurred).length}: ${spreadOf(runs.map((r) => slurred(r, true)))}`,
    `  strings left sounding their open pitch: ${spreadOf(runs.map((r) => r.stray))}`,
    `  heavily saturated samples: ${spreadOf(runs.map((r) => r.saturated * 100), 2)} %`,
  ];
  const byNote = new Map<number, Verdict[]>();
  for (const run of runs) for (const f of run.failed) byNote.set(f.note, [...(byNote.get(f.note) ?? []), f.verdict]);
  const often = [...byNote].filter(([, v]) => v.length > 1).sort((a, b) => b[1].length - a[1].length || a[0] - b[0]);
  lines.push(`  notes that failed more than once (${often.length}; another ${byNote.size - often.length} failed once):`);
  for (const [i, verdicts] of often) {
    const kinds = [...new Set(verdicts)].map((k) => `${verdicts.filter((v) => v === k).length} ${k}`).join(", ");
    lines.push(`    ${noteAt(plan.notes[i], names)}, ${plan.notes[i].slurred ? "slurred" : "new bow"}: ${verdicts.length} of ${runs.length} (${kinds})`);
  }
  return lines.join("\n");
}

export function report(rec: Recording): { text: string; faults: Fault[]; results: object[] } {
  const { plan } = rec;
  const { names } = STRUNG[plan.instrument];
  const started = performance.now();
  const results = analyseNotes(rec, rec.rate, plan.notes);
  const faults = checkPlayer(rec);
  const violin = (text: string): void => void faults.push({ whose: "violin", text });

  if (!(rec.mismatch <= LIMITS.mismatch)) {
    faults.push({ whose: "player", text: `the browser and Node renders differ by ${rec.mismatch}: control timing is not trustworthy` });
  }
  const dry = checkSignal([rec.dry], LIMITS.saturation * rec.ceiling);
  const mix = checkSignal(rec.mix);
  if (dry.nonFinite + mix.nonFinite) violin(`${dry.nonFinite + mix.nonFinite} samples are not finite`);
  if (mix.clipped) violin(`${mix.clipped} samples clip`);
  else if (mix.peak > LIMITS.heardPeak) violin(`the heard peak is ${mix.peak.toFixed(2)}, less than 1 dB below clipping`);
  if (dry.saturated > LIMITS.saturatedShare) violin(`${fixed(dry.saturated * 100, 2)}% of samples are heavily saturated`);

  const rests = plan.notes.filter(
    (n, i) => !plan.notes.some((o, k) => k !== i && o.start < n.end + RING_S && (o.end > n.end || (o.end === n.end && k > i)))
  );
  for (const n of rests) {
    const drop = ringAfter(rec.dry, rec.rate, n, RING_S);
    if (drop > LIMITS.ringDb[plan.instrument]) violin(`${noteAt(n, names)}: still ringing at ${fixed(drop)} dB ${RING_S} s after the bow left`);
  }
  const left = leftStrings(rec.strings, rec.bowed, rec.rate, plan.notes, STRUNG[rec.plan.instrument].freq);
  const stray = countStray(left);
  if (stray) violin(`${stray} of ${left.length} stopped strings sound their open pitch when the bow leaves them (above ${LIMITS.strayOpenDb} dB)`);
  const noteFaults = judgeNotes(results, plan.instrument);
  faults.push(...noteFaults.map(({ whose, text }) => ({ whose, text })));

  // --- text
  const judged = results.filter((r) => !r.note.rolled && !r.note.grace);
  const tuned = judged.filter((r) => Number.isFinite(r.cents));
  const slurred = judged.filter((r) => r.note.slurred);
  const bowed = judged.filter((r) => !r.note.slurred);
  const abs = tuned.map((r) => Math.abs(r.cents));
  const onsets = (list: NoteResult[]): string => {
    const ms = list.map((r) => r.onset * 1000);
    return `median ${fixed(percentile(ms, 0.5))} ms, 90% within ${fixed(percentile(ms, 0.9))} ms, never ${ms.filter((x) => !Number.isFinite(x)).length} of ${ms.length}`;
  };
  const lines: string[] = [];
  const say = (s = ""): void => void lines.push(s);
  say(`${rec.title}`);
  say(`${rec.revision}; quarter = ${plan.tempos.length > 1 ? `${fixed(plan.tempos[0])} to ${fixed(Math.max(...plan.tempos))}, by section` : plan.tempos[0]}, ${plan.tuning} tuning from A440`);
  say(`${plan.notes.length} notes, ${fixed(rec.dry.length / rec.rate, 1)} s of sound, rendered in ${fixed(rec.renderMs / 1000, 1)} s (${fixed(rec.dry.length / rec.rate / (rec.renderMs / 1000), 1)}x real time), analysed in ${fixed((performance.now() - started) / 1000, 1)} s`);
  say(`Browser against Node replay: largest difference ${rec.mismatch.toExponential(1)}`);
  say(`Level: heard ${fixed(mix.rmsDb, 1)} dB RMS, peak ${mix.peak.toFixed(2)}; dry ${fixed(dry.rmsDb, 1)} dB RMS, peak ${dry.peak.toFixed(2)} of ${rec.ceiling.toFixed(2)}`);
  say();
  say(`Tuning (settled part, in-tune frames): median ${fixed(median(tuned.map((r) => r.cents)), 1)} cents, typical error ${fixed(median(abs), 1)}, 95% within ${fixed(percentile(abs, 0.95), 1)}`);
  names.forEach((name, s) => {
    const mine = tuned.filter((r) => r.note.string === s);
    if (mine.length) say(`  ${name}: ${String(mine.length).padStart(3)} notes, median ${fixed(median(mine.map((r) => r.cents)), 1)} cents, level ${fixed(median(mine.map((r) => r.level)), 1)} dB`);
  });
  say(`Time to speak, new bow: ${onsets(bowed)}`);
  say(`Time to speak, slurred: ${onsets(slurred)}`);
  const over = judged.filter((r) => r.ringing > 0);
  say(`Strings left ringing: median ${fixed(median(judged.map((r) => r.ringing)))} dB against the bowed string; louder than it for ${over.length} notes`);
  if (left.length) {
    const open = left.map((l) => l.open).filter(Number.isFinite);
    const stopped = left.map((l) => l.stopped).filter(Number.isFinite);
    say(`  a stopped string after the bow leaves it (${left.length} times), against the bowed string:`);
    say(`    at its open pitch: median ${fixed(median(open))} dB, above ${LIMITS.strayOpenDb} dB ${stray} times`);
    say(`    at the pitch it was stopped at: median ${fixed(median(stopped))} dB`);
  }
  const pairs = doubleStops(results);
  if (pairs.length) {
    const errors = pairs.map((p) => Math.abs(p.error)).filter(Number.isFinite);
    say(`Double stops: ${pairs.length} pairs; both notes right in ${pairs.filter((p) => p.ok).length}; the interval is typically ${fixed(median(errors), 1)} cents from the one planned, 95% within ${fixed(percentile(errors, 0.95), 1)}`);
    const played = pairs.flatMap((p) => p.played ?? []);
    const off = played.map((p) => Math.abs(p.cents));
    const beats = played.map((p) => p.beats);
    say(`  as played, the ${played.length} consonant ones are typically ${fixed(median(off), 1)} cents from pure (95% within ${fixed(percentile(off, 0.95), 1)}) and beat ${fixed(median(beats), 1)} times a second (95% within ${fixed(percentile(beats, 0.95), 1)})`);
  }
  const kinds = new Map<Verdict, number>();
  for (const r of judged) kinds.set(r.verdict, (kinds.get(r.verdict) ?? 0) + 1);
  say(`Settled notes: ${[...kinds].map(([k, n]) => `${n} ${k}`).join(", ")}`);
  say();
  // every failed note, however many, so that branches can be compared
  const failed = noteFaults.map((f) => f.result);
  say(`Worst notes (the ${failed.length} that failed, then least in tune and slowest to speak):`);
  const worst = [...judged]
    .sort((a, b) => Number(failed.includes(b)) - Number(failed.includes(a)) || a.inTune - b.inTune || (b.onset || 9) - (a.onset || 9))
    .slice(0, Math.max(15, failed.length));
  for (const r of worst) {
    say(`  ${noteAt(r.note, names)}  ${r.note.slurred ? "slur" : "bow "} ${fixed((r.note.end - r.note.start) * 1000)} ms: ${r.verdict}, ${fixed(r.inTune * 100)}% in tune, ${fixed(r.cents, 1)} cents, speaks after ${fixed(r.onset * 1000)} ms, ${fixed(r.level, 1)} dB`);
  }
  say();
  say(`Compromises: ${plan.retakes} bow retakes; ${plan.compromises.length ? "" : "no chords"}`);
  for (const c of plan.compromises) say(`  ${c}`);
  for (const whose of ["player", "violin"] as const) {
    const mine = faults.filter((f) => f.whose === whose);
    say();
    say(`${whose === "player" ? "Player" : plan.instrument === "cello" ? "Cello" : "Violin"} faults: ${mine.length || "none"}`);
    for (const f of mine) say(`  FAIL ${f.text}`);
  }
  return {
    text: lines.join("\n"),
    faults,
    results: results.map(({ note, ...r }) => ({ bar: note.bar, beat: note.beat, name: note.name, string: names[note.string], open: note.stop === 0, freq: note.freq, slurred: note.slurred, rolled: note.rolled, ms: Math.round((note.end - note.start) * 1000), ...r })),
  };
}
