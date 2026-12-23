/**
 * How reliably one bow sounds two strings: every pair of strings with every
 * first-position stop (0 to 7 semitones) on each, bowed from rest as the player's
 * steady stroke does, and judged string by string at the bridge.
 *
 *   node scripts/double-stops.mjs weight   # total bow weight against a single string's
 *   node scripts/double-stops.mjs share    # how the weight is split
 *   node scripts/double-stops.mjs speed    # bow speed against pressure
 *   node scripts/double-stops.mjs level    # how loud each string is
 *
 * Findings are in MODEL_NOTES.md ("Double stops"). Each takes under a minute.
 */
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { fileURLToPath } from "node:url";
import { availableParallelism } from "node:os";
import { load, seededRandom } from "../e2e/recording-replay.mjs";

const FS = 48000;
const BLOCK = 128;
const FRAME_BLOCKS = 12; // about 30 player updates a second
const NOTE_S = 0.6;
const SETTLED_S = 0.2;

/** One stroke; what each bowed string settled into. */
async function trials(jobs) {
  const { ViolinSim } = await load("src/audio/dsp/ViolinSim.ts");
  const { STRINGS, FINGER_RADIUS } = await load("src/instrument.ts");
  const { keyBite, keyRamp } = await load("src/player/keyAttack.ts");
  const { framePitch } = await load("recording/analyse.ts");
  const specs = STRINGS.map((s) => s.spec);
  return jobs.map(({ lower, stops, seed, weight = 2, share = 0.5, speed = 0.32, force = 0.45, bite = 0.8, single }) => {
    Math.random = seededRandom(seed);
    const sim = new ViolinSim(FS, specs, lower);
    if (!single) sim.selectString(lower, lower + 1);
    const strings = single ? [lower] : [lower, lower + 1];
    const freqs = strings.map((s, i) => specs[s].f0 * 2 ** (stops[i] / 12));
    const place = (semis) => 1 - 2 ** (-semis / 12) - FINGER_RADIUS;
    sim.fingerOn = stops[0] > 0;
    sim.fingerPosition = place(stops[0]);
    sim.fingerPressure = 1;
    sim.secondFingerOn = stops[1] > 0;
    sim.secondFingerPosition = place(stops[1]);
    sim.secondFingerPressure = 1;
    sim.bowShare = share;
    sim.bowOn = true;
    const n = Math.ceil((NOTE_S * FS) / BLOCK) * BLOCK;
    const taps = strings.map(() => new Float32Array(n));
    const block = new Float32Array(BLOCK);
    const body = sim.output;
    const process = body.process.bind(body);
    let at = 0;
    body.process = (bridgeForce) => {
      strings.forEach((s, k) => (taps[k][at] = sim.strings[s].bridgeForce));
      at++;
      return process(bridgeForce);
    };
    for (let i = 0; i < n; i += BLOCK) {
      if (i % (BLOCK * FRAME_BLOCKS) === 0) {
        const t = i / FS;
        sim.bowVelocity = speed * keyRamp(t + (BLOCK * FRAME_BLOCKS) / FS);
        sim.bowForce = force * (single ? 1 : weight) * keyBite(t, { rampS: 0.15, bite });
      }
      sim.process(block);
    }
    return strings.map((_, k) => {
      let good = 0;
      let all = 0;
      const cents = [];
      const heard = {};
      for (let t = SETTLED_S; t < NOTE_S - 0.03; t += 0.02) {
        const f = framePitch(taps[k], t * FS, FS, freqs[k]);
        const off = f > 0 ? 1200 * Math.log2(f / freqs[k]) : NaN;
        all++;
        if (Math.abs(off) <= 50) {
          good++;
          cents.push(off);
        } else {
          const kind = !f ? "noise" : Math.abs(off - 1200) < 50 ? "octave" : off > 1200 ? "whistle" : "wrong";
          heard[kind] = (heard[kind] ?? 0) + 1;
        }
      }
      const tail = taps[k].subarray(SETTLED_S * FS);
      const mean = tail.reduce((a, b) => a + b, 0) / tail.length;
      const level = 10 * Math.log10(tail.reduce((a, b) => a + (b - mean) ** 2, 0) / tail.length);
      const verdict = good > all / 2 ? "ok" : Object.entries(heard).sort((a, b) => b[1] - a[1])[0][0];
      return { verdict, level, cents: cents.sort((a, b) => a - b)[cents.length >> 1] ?? NaN };
    });
  });
}

/** Every pair and stop, `seeds` times over. */
const everything = (options, seeds = 2, step = 1) => {
  const jobs = [];
  for (let seed = 1; seed <= seeds; seed++)
    for (let lower = 0; lower < 3; lower++)
      for (let a = 0; a <= 7; a += step)
        for (let b = 0; b <= 7; b += step) jobs.push({ lower, stops: [a, b], seed: seed * 1000 + lower * 100 + a * 10 + b, ...options });
  return jobs;
};

function run(jobs) {
  const count = Math.min(4, availableParallelism());
  const parts = Array.from({ length: count }, (_, w) => jobs.filter((_, i) => i % count === w));
  return Promise.all(
    parts.map(
      (part) =>
        new Promise((resolve, reject) => {
          const worker = new Worker(fileURLToPath(import.meta.url), { workerData: { doubleStops: part } });
          worker.on("message", resolve);
          worker.on("error", reject);
        })
    )
  ).then((done) => jobs.map((job, i) => ({ job, strings: done[i % count][Math.floor(i / count)] })));
}

const percent = (n, of) => `${((100 * n) / of).toFixed(1)}%`.padStart(6);

function summary(label, results) {
  const failed = (k) => results.filter((r) => r.strings[k] && r.strings[k].verdict !== "ok");
  const kinds = {};
  for (const r of results) for (const s of r.strings) if (s.verdict !== "ok") kinds[s.verdict] = (kinds[s.verdict] ?? 0) + 1;
  const pairs = [0, 1, 2].map((p) => {
    const mine = results.filter((r) => r.job.lower === p);
    return percent(mine.filter((r) => r.strings.some((s) => s.verdict !== "ok")).length, mine.length);
  });
  const either = results.filter((r) => r.strings.some((s) => s.verdict !== "ok")).length;
  console.log(
    `${label.padEnd(30)} fails ${percent(either, results.length)}  lower ${percent(failed(0).length, results.length)}  upper ${percent(failed(1).length, results.length)}  GD DA AE ${pairs.join(" ")}  ${JSON.stringify(kinds)}`
  );
}

async function sweep(variants) {
  const jobs = variants.flatMap(([, options, seeds, step]) => everything(options, seeds, step));
  const results = await run(jobs);
  let at = 0;
  for (const [label, options, seeds, step] of variants) {
    const n = everything(options, seeds, step).length;
    summary(label, results.slice(at, at + n));
    at += n;
  }
  return results;
}

if (!isMainThread && workerData?.doubleStops) {
  parentPort.postMessage(await trials(workerData.doubleStops));
} else if (isMainThread) {
  const what = process.argv[2];
  if (what === "weight") {
    await sweep([
      ["one string", { single: true }],
      ...[1, 1.3, 1.6, 2, 2.5].map((weight) => [`both, weight x${weight}`, { weight }]),
    ]);
  } else if (what === "share") {
    await sweep([0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8].map((share) => [`share of the upper string ${share}`, { share }]));
  } else if (what === "speed") {
    await sweep([undefined, true].flatMap((single) =>
        [0.1, 0.2, 0.32, 0.45].flatMap((speed) =>
          [0.25, 0.45, 0.8].map((force) => [`${single ? "one string" : "both"}, speed ${speed}, pressure ${force}`, { single, speed, force }, 1])
        )
      )
    );
  } else if (what === "level") {
    const results = await run([...everything({ single: true }, 1), ...everything({}, 1)]);
    for (const single of [true, undefined]) {
      for (let lower = 0; lower < 3; lower++) {
        const mine = results.filter((r) => r.job.single === single && r.job.lower === lower);
        const mean = (k) => mine.reduce((sum, r) => sum + r.strings[k].level, 0) / mine.length;
        console.log(`${single ? "alone" : "both "} string ${lower}: ${mean(0).toFixed(1)} dB${single ? "" : `, string ${lower + 1}: ${mean(1).toFixed(1)} dB`}`);
      }
    }
  } else console.log("node scripts/double-stops.mjs weight | share | speed | level");
}
