#!/usr/bin/env node
/**
 * Offline measurements of the body filter, driving ViolinSim in Node.
 *
 *   node scripts/body/measure.mjs                 before/after tables + CPU
 *   node scripts/body/measure.mjs --wav DIR       also write before/after WAVs
 *   node scripts/body/measure.mjs --dry FILE.f32  the model's raw bridge force
 *                                                 over a scale (fit_body.py input)
 *
 * "before" is CLASSIC_BODY (eight hand-picked modes), "after" is MEASURED_BODY.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "vite";

const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, logLevel: "error" });
const { ViolinSim } = await server.ssrLoadModule("/src/audio/dsp/ViolinSim.ts");
const { BodyOutput } = await server.ssrLoadModule("/src/audio/dsp/StringSim.ts");
const { CLASSIC_BODY, MEASURED_BODY } = await server.ssrLoadModule("/src/audio/dsp/bodyModes.ts");
const { STRINGS, FINGER_RADIUS } = await server.ssrLoadModule("/src/instrument.ts");
await server.close();

const FS = 48000;
const SPECS = STRINGS.map((s) => s.spec);
const args = process.argv.slice(2);
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);

// The bow's force noise uses Math.random: seed it, so before and after see the
// same strokes.
function seed(s) {
  Math.random = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** One note, `semis` above open string `k`; the first `skip` seconds dropped. */
function note(k, semis, { body, bow = true, seconds = 1, skip = 0.3, setup }) {
  seed(1 + 100 * k + semis);
  const v = new ViolinSim(FS, SPECS, k, body);
  setup?.(v);
  if (semis > 0) {
    v.fingerOn = true;
    v.fingerPosition = 1 - 2 ** (-semis / 12) - FINGER_RADIUS;
    v.fingerPressure = 1;
  }
  v.bowPosition = 0.88;
  const out = new Float32Array(Math.round((seconds * FS) / 128) * 128);
  if (bow) {
    v.bowOn = true;
    v.bowForce = 0.4;
  } else {
    v.process(new Float32Array(4800)); // let the finger land first
    v.pluck(0.6, 0.02);
  }
  for (let i = 0; i < out.length; i += 128) {
    if (bow) v.bowVelocity = 0.2 * Math.min(1, i / FS / 0.15);
    v.process(out.subarray(i, i + 128));
  }
  return out.subarray(Math.round(skip * FS));
}

const SCALE = STRINGS.flatMap((_, k) => Array.from({ length: k === 3 ? 20 : 8 }, (_, s) => [k, s]));

if (option("--dry")) {
  // low master gain keeps the output saturator linear
  const parts = SCALE.map(([k, s]) => note(k, s, { setup: (v) => ((v.bodyMix = 0), (v.masterGain = 0.05)) }));
  const all = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  parts.reduce((at, p) => (all.set(p, at), at + p.length), 0);
  writeFileSync(option("--dry"), all);
  process.exit(0);
}

/** Power spectrum (Welch, Hann, 4096 points) as [power per bin]. */
function spectrum(x) {
  const N = 4096;
  const P = new Float64Array(N / 2);
  for (let at = 0; at + N <= x.length; at += N / 2) {
    const re = new Float64Array(N);
    const im = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      let j = 0;
      for (let b = 0; b < 12; b++) j |= ((i >> b) & 1) << (11 - b);
      re[j] = x[at + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
    }
    for (let len = 2; len <= N; len *= 2) {
      const w = (-2 * Math.PI) / len;
      for (let i = 0; i < N; i += len) {
        for (let k = 0; k < len / 2; k++) {
          const c = Math.cos(w * k);
          const s = Math.sin(w * k);
          const a = i + k;
          const b = a + len / 2;
          const r = re[b] * c - im[b] * s;
          const q = re[b] * s + im[b] * c;
          re[b] = re[a] - r;
          im[b] = im[a] - q;
          re[a] += r;
          im[a] += q;
        }
      }
    }
    for (let i = 0; i < N / 2; i++) P[i] += re[i] ** 2 + im[i] ** 2;
  }
  return P;
}
const hz = (i) => (i * FS) / 4096;
const db = (p) => 10 * Math.log10(p + 1e-30);
const aWeight = (f) => {
  const q = f * f;
  return ((1.2589 * 12194 ** 2 * q * q) / ((q + 20.6 ** 2) * Math.sqrt((q + 107.7 ** 2) * (q + 737.9 ** 2)) * (q + 12194 ** 2))) ** 2;
};
const band = (P, lo, hi, w = () => 1) => P.reduce((s, p, i) => (hz(i) >= lo && hz(i) < hi ? s + p * w(hz(i)) : s), 0);
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const sd = (a) => Math.sqrt(mean(a.map((x) => (x - mean(a)) ** 2)));
const peak = (x) => x.reduce((m, y) => Math.max(m, Math.abs(y)), 0);
const fmt = (x, w = 7) => x.toFixed(1).padStart(w);

for (const bow of [true, false]) {
  const runs = [CLASSIC_BODY, MEASURED_BODY].map((body) =>
    SCALE.map(([k, s]) => {
      const x = note(k, s, { body, bow, skip: bow ? 0.3 : 0 });
      return { k, x, P: spectrum(x), peak: peak(x) };
    }),
  );
  console.log(`\n== ${bow ? "bowed" : "plucked"} scale, ${SCALE.length} notes, dB(A)      before  after   diff | note spread (sd) before after | max peak before after`);
  for (const k of [0, 1, 2, 3, undefined]) {
    const [a, b] = runs.map((r) => r.filter((n) => k === undefined || n.k === k).map((n) => db(band(n.P, 20, 20000, aWeight))));
    const [pa, pb] = runs.map((r) => Math.max(...r.filter((n) => k === undefined || n.k === k).map((n) => n.peak)));
    console.log(`   ${k === undefined ? "all" : STRINGS[k].name}`.padEnd(46), fmt(mean(a)), fmt(mean(b)), fmt(mean(b) - mean(a)), " |", fmt(sd(a), 14), fmt(sd(b)), " |", pa.toFixed(2).padStart(10), pb.toFixed(2));
  }
  const sum = runs.map((r) => r.reduce((acc, n) => acc.map((p, i) => p + n.P[i]), new Float64Array(2048)));
  console.log("   1/3 octave, dB re total:   Hz  before  after   diff");
  for (let c = 200; c < 13000; c *= 2 ** (1 / 3)) {
    const [a, b] = sum.map((P) => db(band(P, c * 2 ** (-1 / 6), c * 2 ** (1 / 6)) / band(P, 20, 20000)));
    console.log(fmt(c, 32), fmt(a), fmt(b), fmt(b - a));
  }
}

// --- CPU: body chain alone and the whole instrument, as a share of real time
console.log("\n== CPU, % of real time (median of 9)");
const median = (a) => a.sort((x, y) => x - y)[a.length >> 1];
function cost(run, seconds) {
  run();
  return median(Array.from({ length: 9 }, () => {
    const t = performance.now();
    run();
    return (performance.now() - t) / 10 / seconds;
  }));
}
for (const [name, body] of [["before", CLASSIC_BODY], ["after", MEASURED_BODY]]) {
  const chain = new BodyOutput(FS, body);
  const x = Float64Array.from({ length: 2 * FS }, (_, i) => Math.sin(i * 0.05) * 0.1);
  let sink = 0;
  const alone = cost(() => { for (const s of x) sink += chain.process(s); }, 2);
  for (let i = 0; i < 120 * FS; i++) sink += chain.process(0); // decay through the denormal range
  const silent = cost(() => { for (let i = 0; i < 2 * FS; i++) sink += chain.process(0); }, 2);
  const v = new ViolinSim(FS, SPECS, 0, body);
  v.bowOn = true;
  v.bowForce = 0.4;
  v.bowVelocity = 0.2;
  const buf = new Float32Array(128);
  const whole = cost(() => { for (let i = 0; i < 2 * FS; i += 128) v.process(buf); }, 2);
  console.log(`   ${name.padEnd(7)} ${String(body.modes.length).padStart(3)} modes: body ${alone.toFixed(2)}, body after long silence ${silent.toFixed(2)}, whole violin ${whole.toFixed(2)}${sink === 0.5 ? "!" : ""}`);
}

if (option("--wav")) {
  const wav = (file, x) => {
    const b = Buffer.alloc(44 + 2 * x.length);
    b.write("RIFF", 0); b.writeUInt32LE(36 + 2 * x.length, 4); b.write("WAVEfmt ", 8);
    b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(FS, 24);
    b.writeUInt32LE(2 * FS, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
    b.write("data", 36); b.writeUInt32LE(2 * x.length, 40);
    x.forEach((y, i) => b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, y)) * 32767), 44 + 2 * i));
    writeFileSync(file, b);
  };
  for (const [name, body] of [["before", CLASSIC_BODY], ["after", MEASURED_BODY]]) {
    const x = [];
    for (const bow of [true, false]) for (const [k, s] of SCALE.filter(([, s]) => [0, 2, 4, 5].includes(s))) x.push(...note(k, s, { body, bow, seconds: 0.8, skip: 0 }));
    wav(join(option("--wav"), `body-${name}.wav`), x);
  }
}
process.exit(0);
