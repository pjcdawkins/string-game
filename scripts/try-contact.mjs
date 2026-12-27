// Experiment, not for merging: how often a passage plays wrong notes, and how much of the time each kind of
// note is in one slip a period, over several seeds (4 at a time). node scripts/try-contact.mjs la-folia 8 113-216
// FAILS=1 lists the notes that fail; TAG labels the line. THERM (thermal softening, x), GIVE (torsional, +) and
// HAIR (bow hair width) change the violin.
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { readFile } from "node:fs/promises";
import { load, seededRandom, outputCeiling, QUANTUM, RATE } from "../e2e/recording-replay.mjs";
async function setup(name, bars) {
  const { parseScore } = await load("recording/score.ts");
  const { planPerformance } = await load("recording/plan.ts");
  const { perform } = await load("src/pieces/perform.ts");
  const plan = planPerformance(parseScore(await readFile(new URL(`../recording/scores/${name}.txt`, import.meta.url), "utf8")), { bars });
  const end = plan.duration + 0.5;
  const { track } = perform(plan.actions, end, plan.instrument);
  const block = (t) => Math.round((t * RATE) / QUANTUM);
  const log = { params: track.controls.map((c) => ({ block: block(c.time), name: c.name, value: Math.fround(c.value) })), messages: track.strings.map(({ time, ...s }) => ({ block: block(time), data: { type: "selectString", ...s } })), plucks: track.plucks.map(({ time, ...p }) => ({ block: block(time), ...p })) };
  return { plan, log, frames: Math.ceil((end * RATE) / QUANTUM) * QUANTUM };
}
/** recording-replay's replay, with the classes given (it loads its own copy of them). */
function play(ViolinSim, STRINGS_OF, BODY_OF, log, seed, frames, instrument) {
  const sim = new ViolinSim(RATE, STRINGS_OF[instrument].map((s) => ({ ...s.spec, thermal: s.spec.thermal * Number(globalThis.process.env.THERM ?? 1), torsional: s.spec.torsional + Number(globalThis.process.env.GIVE ?? 0) })), 2, BODY_OF[instrument]);
  const events = [
    ...log.messages.map((m) => ({ block: m.block, run: () => sim.selectString(m.data.index, m.data.second) })),
    ...log.params.map((p) => ({ block: p.block, run: () => (sim[p.name] = typeof sim[p.name] === "boolean" ? p.value > 0.5 : p.value) })),
    ...log.plucks.map(({ block, position, force, contactWidth, angle, at }) => ({ block, run: () => { sim.bowPosition = position; sim.pluck(force, contactWidth, angle, at); } })),
  ].sort((a, b) => a.block - b.block);
  const make = () => new Float32Array(frames);
  const out = make(), bowed = make(), ringing = make(), strings = sim.strings.map(make);
  const body = sim.output, process = body.process.bind(body);
  let at = 0;
  body.process = (force) => {
    strings.forEach((s, k) => (s[at] = sim.strings[k].bridgeForce));
    bowed[at] = strings[sim.playedIndex][at];
    if (sim.secondIndex >= 0) bowed[at] += strings[sim.secondIndex][at];
    ringing[at] = force - bowed[at];
    at++;
    return process(force);
  };
  const original = Math.random;
  Math.random = seededRandom(seed);
  let next = 0;
  for (let b = 0; b < frames / QUANTUM; b++) {
    while (events[next]?.block <= b) events[next++].run();
    if (globalThis.process.env.HAIR) sim.bowHairWidth = Number(globalThis.process.env.HAIR);
    sim.process(out.subarray(b * QUANTUM, (b + 1) * QUANTUM));
  }
  Math.random = original;
  return { out, bowed, ringing, strings };
}
if (isMainThread) {
  const [name, seeds = "4", bars] = process.argv.slice(2);
  const list = Array.from({ length: Number(seeds) }, (_, i) => i + 1);
  const runs = [];
  await Promise.all(Array.from({ length: Math.min(4, list.length) }, () => new Promise((ok, no) => {
    const w = new Worker(new URL(import.meta.url), { workerData: { name, bars } });
    const next = () => (list.length ? w.postMessage(list.shift()) : w.terminate().then(ok));
    w.on("message", (r) => { runs.push(r); next(); }); w.on("error", no); next();
  })));
  const m = (k) => { const v = runs.map((r) => r[k]); const a = v.reduce((x, y) => x + y, 0) / v.length; return `${a.toFixed(2)}±${Math.sqrt(v.reduce((s, x) => s + (x - a) ** 2, 0) / Math.max(1, v.length - 1) / v.length).toFixed(2)}`; };
  if (process.env.BINS) { const all = {}; for (const r of runs) for (const [k, [g, t]] of Object.entries(r.bins)) { const q = (all[k] ??= [0, 0]); q[0] += g; q[1] += t; } for (const k of Object.keys(all).sort()) console.log(k, (100 * all[k][0] / all[k][1]).toFixed(0) + '%', (all[k][1] / RATE / runs.length).toFixed(1) + ' s'); }
  if (process.env.FAILS) { const c = {}; for (const r of runs) for (const f of r.fails) c[f] = (c[f] ?? 0) + 1; for (const [k, v] of Object.entries(c).sort((a, b) => b[1] - a[1]).slice(0, 14)) console.log('  ', v, k); }
  console.log(`${process.env.TAG ?? "-"} ${name} ${bars ?? "all"}: wrong ${m("wrong")} slur ${m("wrongSlur")} | one-slip% bow-same ${m("same")} bow-cross ${m("cross")} slur-finger ${m("finger")} slur-cross ${m("roll")} | level step dB ${m("step")} accent ${m("accent")} 90% ${m("accent90")} onset ms ${m("onset")}`);
} else {
  const { name, bars } = workerData;
  const { plan, log, frames } = await setup(name, bars ? bars.split("-").map(Number) : undefined);
  const { judgeRun } = await load("recording/report.ts");
  const { analyseNotes } = await load("recording/analyse.ts");
  const { ViolinSim } = await load("src/audio/dsp/ViolinSim.ts");
  const { STRINGS_OF } = await load("src/instrument.ts");
  const { BODY_OF } = await load("src/audio/dsp/bodyModes.ts");
  const StringSim = new ViolinSim(RATE, STRINGS_OF.violin.map((x) => x.spec), 2, BODY_OF.violin).strings[0].constructor;
  const ceiling = await outputCeiling();
  parentPort.on("message", async (seed) => {
    // slip onsets by string
    const onsets = [[], [], [], []], state = [0, 1, 2, 3].map(() => ({ in: false, since: 0 }));
    let base = 0;
    const orig = StringSim.prototype.tickComplete, proc = ViolinSim.prototype.process;
    ViolinSim.prototype.process = function (out) {
      this.strings.forEach((x, k) => { x._k = k; x._i = 0; });
      proc.call(this, out);
      base += out.length;
    };
    StringSim.prototype.tickComplete = function (b) {
      orig.call(this, b);
      const st = state[this._k], i = base + this._i++;
      if (this.sampled === undefined) this.sampled = 0;
      const s = this.slipVelLast !== 0;
      if (s && !st.in) st.since = i;
      if (!s && st.in) onsets[this._k].push(st.since, i);
      st.in = s;
    };
    const { out, ...taps } = play(ViolinSim, STRINGS_OF, BODY_OF, log, seed, frames, plan.instrument);
    StringSim.prototype.tickComplete = orig; ViolinSim.prototype.process = proc;
    const run = judgeRun({ plan, dry: out, ceiling, rate: RATE, ...taps });
    const cls = { same: [0, 0], cross: [0, 0], finger: [0, 0], roll: [0, 0] };
    const notes = plan.notes.filter((n) => !n.rolled && !n.grace && !n.plucked);
    let prev; const bins = {}; const pos = log.params.filter((x) => x.name === 'bowPosition'); const at = (t) => { let v; for (const x of pos) { if ((x.block * QUANTUM) / RATE > t) break; v = x.value; } return v; };
    for (const n of notes) {
      const list = onsets[n.string];
      const P = RATE / n.freq, a = n.start * RATE, b = n.end * RATE;
      let good = 0, last = -1;
      let lo = 0, hi = list.length / 2;
      while (lo < hi) { const m = (lo + hi) >> 1; if (list[2 * m] < a) lo = m + 1; else hi = m; }
      for (let i = lo; 2 * i < list.length && list[2 * i] < b; i++) {
        if (list[2 * i + 1] - list[2 * i] < Math.max(1.5, 0.02 * P)) continue;
        if (last >= 0 && Math.abs(list[2 * i] - last - P) < Math.max(1.01, 0.1 * P)) good += P;
        last = list[2 * i];
      }
      const c = cls[n.slurred ? (prev?.string === n.string ? "finger" : "roll") : prev?.string === n.string ? "same" : "cross"];
      if (c === cls.same) { const g = 1 - at(n.start + 0.03), sh = g / (1 - n.stop); const w = Math.min(0.12 / (1 - n.stop), 0.135); const was = prev ? 1 - prev.stop : 1, up = (1 - n.stop) / was; const key = `${up < 0.97 ? 'higher' : up > 1.03 ? 'lower ' : 'same  '} share ${(Math.round(50 * sh) / 50).toFixed(2)}`; const q = (bins[key] ??= [0, 0]); q[0] += good; q[1] += b - a; }
      c[0] += good; c[1] += b - a; prev = n;
    }
    const pc = ([g, t]) => (100 * g) / Math.max(1, t);
    const res = analyseNotes({ dry: out, ...taps }, RATE, plan.notes);
    const steps = []; let p;
    for (const r of res) { if (r.note.rolled || r.note.grace) continue; if (p && r.note.slurred && r.verdict === "ok") steps.push((r.level - p.level) ** 2); p = r; }
    // accent: the most above 2 kHz in the first 125 ms against the end of the note, new strings under a slur and new bows onto another
    const hp = new Float32Array(out.length); { const a = Math.exp((-2 * Math.PI * 2000) / RATE); let l1 = 0, l2 = 0; for (let i = 0; i < out.length; i++) { l1 += (1 - a) * (out[i] - l1); const h = out[i] - l1; l2 += (1 - a) * (h - l2); hp[i] = h - l2; } }
    const rmsOf = (a, b) => { let e = 0; for (let i = Math.round(a); i < b; i++) e += hp[i] ** 2; return Math.sqrt(e / (b - a)) + 1e-9; };
    const acc = []; let q0;
    for (const n of notes) { const len = n.end - n.start; if (len >= 0.2 && q0 && q0.string !== n.string) { let most = 0; for (let t = 0; t < 0.125; t += 0.01) most = Math.max(most, rmsOf((n.start + t) * RATE, (n.start + t + 0.02) * RATE)); const e = Math.min(n.end - 0.02, n.start + 0.32); acc.push(20 * Math.log10(most / rmsOf((e - 0.06) * RATE, e * RATE))); } q0 = n; }
    acc.sort((x, y) => x - y);
    const on = res.map((r) => r.onset).filter(Number.isFinite).sort((x, y) => x - y);
    parentPort.postMessage({ fails: run.failed.map((f) => { const n = plan.notes[f.note]; return `bar ${n.bar} beat ${n.beat.toFixed(2)} ${n.name} str${n.string} ${n.slurred ? 'slur' : 'bow'} ${Math.round(1000 * (n.end - n.start))}ms ${f.verdict}`; }), bins, wrong: run.failed.length, wrongSlur: run.failed.filter((f) => plan.notes[f.note].slurred).length, same: pc(cls.same), cross: pc(cls.cross), finger: pc(cls.finger), roll: pc(cls.roll), step: Math.sqrt(steps.reduce((x, y) => x + y, 0) / Math.max(1, steps.length)), accent: acc[acc.length >> 1] ?? 0, accent90: acc[Math.floor(acc.length * 0.9)] ?? 0, onset: 1000 * on[Math.floor(on.length * 0.9)] });
  });
}

