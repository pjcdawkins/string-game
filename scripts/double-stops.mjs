/**
 * How reliably one bow sounds two strings: every pair of strings with every
 * first-position stop (0 to 7 semitones) on each, bowed from rest as the player's
 * steady stroke does, and judged string by string at the bridge.
 *
 *   node scripts/double-stops.mjs weight   # total bow weight against a single string's
 *   node scripts/double-stops.mjs share    # how the weight is split
 *   node scripts/double-stops.mjs speed    # bow speed against pressure
 *   node scripts/double-stops.mjs level    # how loud each string is
 *   node scripts/double-stops.mjs moves    # changes under the bow, and rolled chords,
 *                                          # played by the real player; --bow=1.3,2.5,0.92 for another
 *                                          # speed and pressure (shares of the usual) and contact point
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

/**
 * The real player going through `steps`: at each, the strings held (index to
 * semitones), the bow direction, and whether the fingers were ready. Judges the
 * last step from 0.12 s after it, and says whether each earlier one spoke.
 */
async function moves(jobs) {
  const { ViolinSim } = await load("src/audio/dsp/ViolinSim.ts");
  const { STRINGS, FINGER_RADIUS } = await load("src/instrument.ts");
  const { Player } = await load("src/player/player.ts");
  const { state } = await load("src/state.ts");
  const { simViolin } = await load("test/simViolin.ts");
  const { framePitch } = await load("recording/analyse.ts");
  const initial = { ...state };
  const specs = STRINGS.map((s) => s.spec);
  const freq = (s, semis) => specs[s].f0 * 2 ** (semis / 12);
  const hold = (s, semis) => ({ string: s, position: semis ? 1 - 2 ** (-semis / 12) - FINGER_RADIUS : null });
  return jobs.map(({ steps, seed, bow }) => {
    Math.random = seededRandom(seed);
    Object.assign(state, initial);
    const sim = new ViolinSim(FS, specs, 2);
    const player = new Player(state, simViolin(sim));
    if (bow) {
      state.autoBowSpeed *= bow[0];
      state.bowForce *= bow[1];
      player.bowPos = bow[2];
    }
    const total = steps.reduce((sum, st) => sum + st.seconds, 0);
    const n = Math.ceil((total * FS) / BLOCK) * BLOCK;
    const taps = specs.map(() => new Float32Array(n));
    const process = sim.output.process.bind(sim.output);
    let at = 0;
    sim.output.process = (force) => {
      taps.forEach((x, k) => (x[at] = sim.strings[k].bridgeForce));
      at++;
      return process(force);
    };
    const out = new Float32Array(BLOCK);
    const render = (until) => {
      while (at < until) sim.process(out);
    };
    let start = 0;
    const judged = steps.map((step, i) => {
      const held = Object.entries(step.hold).map(([k, v]) => [Number(k), v]);
      if (held.length === 2) player.doubleStop(hold(...held[0]), hold(...held[1]), step.ready);
      else {
        const [[s, semis]] = held;
        const { stringIdx, fingerPos, fingerOn } = state;
        const kept = player.secondString?.string === s ? player.secondString : { fingerPos, fingerOn: fingerOn && stringIdx === s };
        if (stringIdx !== s || player.secondString) player.selectString(s);
        const to = hold(s, semis).position;
        if (to === null) {
          if (state.fingerOn) player.liftFinger();
        } else if (!kept.fingerOn || kept.fingerPos !== to) player.stopFinger(to);
      }
      player.bowDir = step.bow;
      // about 30 frames a second, with one on every change, as in the recording
      const frames = Math.max(1, Math.ceil(step.seconds * 30));
      for (let f = 0; f < frames; f++) {
        player.update(step.seconds / frames);
        render((start + ((f + 1) * step.seconds) / frames) * FS);
      }
      const from = start;
      start += step.seconds;
      return held.map(([s, semis]) => ({ s, f: freq(s, semis), from, to: start, last: i === steps.length - 1 }));
    });
    return judged.map((held) =>
      held.map(({ s, f, from, to, last }) => {
        let good = 0;
        let all = 0;
        let octave = 0;
        let onset = NaN;
        for (let t = from + 0.01; t < to - 0.01; t += 0.01) {
          const got = framePitch(taps[s], t * FS, FS, f);
          const off = 1200 * Math.log2(got / f);
          const ok = got > 0 && Math.abs(off) <= 50;
          if (ok && Number.isNaN(onset)) onset = t - from;
          if (t - from < (last ? 0.12 : 0)) continue;
          all++;
          if (ok) good++;
          else if (Math.abs(off - 1200) <= 50) octave++;
        }
        return { ok: last ? good > all / 2 : good > 0, octave: octave > all / 2, onset };
      })
    );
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
  const jobs = workerData.doubleStops;
  parentPort.postMessage(await (jobs[0].steps ? moves(jobs) : trials(jobs)));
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
  } else if (what === "moves") {
    const N = 240;
    const random = seededRandom(7);
    const pick = (n) => Math.floor(random() * n);
    const other = (x) => (x + 1 + pick(7)) % 8;
    const kinds = {
      "one string: finger moves": () => {
        const [s, a] = [pick(4), pick(8)];
        return [{ [s]: a }, { [s]: other(a) }];
      },
      "one string to its neighbour": () => {
        const s = pick(3);
        const [x, y] = random() < 0.5 ? [s, s + 1] : [s + 1, s];
        return [{ [x]: pick(8) }, { [y]: pick(8) }];
      },
      "a string is added": () => {
        const [s, a, b] = [pick(3), pick(8), pick(8)];
        return [random() < 0.5 ? { [s]: a } : { [s + 1]: b }, { [s]: a, [s + 1]: b }];
      },
      "a string is dropped": () => {
        const [s, a, b] = [pick(3), pick(8), pick(8)];
        return [{ [s]: a, [s + 1]: b }, random() < 0.5 ? { [s]: a } : { [s + 1]: b }];
      },
      "one finger of two moves": () => {
        const [s, a, b] = [pick(3), pick(8), pick(8)];
        return [{ [s]: a, [s + 1]: b }, random() < 0.5 ? { [s]: other(a), [s + 1]: b } : { [s]: a, [s + 1]: other(b) }];
      },
      "both fingers move": () => {
        const [s, a, b] = [pick(3), pick(8), pick(8)];
        return [{ [s]: a, [s + 1]: b }, { [s]: other(a), [s + 1]: other(b) }];
      },
      "to the next pair": () => {
        const [s, m] = [pick(2), pick(8)];
        const pairs = [{ [s]: pick(8), [s + 1]: m }, { [s + 1]: m, [s + 2]: pick(8) }];
        return random() < 0.5 ? pairs : pairs.reverse();
      },
    };
    const jobs = [];
    for (const [label, make] of Object.entries(kinds)) {
      for (const bow of [1, -1]) {
        for (let i = 0; i < N; i++) {
          const [from, to] = make();
          jobs.push({ label: `${label}, ${bow > 0 ? "slurred" : "new bow"}`, seed: jobs.length, steps: [{ hold: from, bow: 1, seconds: 0.4 }, { hold: to, bow, seconds: 0.4 }] });
        }
      }
    }
    for (const seconds of [0.06, 0.09, 0.12, 0.16]) {
      for (const notes of [3, 4]) {
        for (let i = 0; i < N; i++) {
          const [a, b, c, d] = [pick(8), pick(8), pick(8), pick(8)];
          const s = pick(2);
          const [low, high] = notes === 4 ? [{ 0: a, 1: b }, { 2: c, 3: d }] : [{ [s]: a, [s + 1]: b }, { [s + 1]: b, [s + 2]: c }];
          jobs.push({ label: `${notes}-note chord, lower pair ${seconds * 1000} ms`, seed: jobs.length, steps: [{ hold: low, bow: 1, seconds }, { hold: high, bow: 1, seconds: 0.45, ready: true }] });
        }
      }
    }
    const bow = process.argv.find((a) => a.startsWith("--bow="))?.slice(6).split(",").map(Number);
    const results = await run(jobs.map((job) => ({ ...job, bow })));
    for (const label of new Set(jobs.map((j) => j.label))) {
      const mine = results.filter((r) => r.job.label === label).map((r) => r.strings);
      const notes = mine.flatMap(([, end]) => end);
      const wrong = notes.filter((n) => !n.ok);
      const start = mine.flatMap(([begin]) => begin);
      const onsets = notes.map((n) => n.onset).filter((x) => x > 0).sort((a, b) => a - b);
      console.log(
        `${label.padEnd(40)} notes wrong ${percent(wrong.length, notes.length)} (${wrong.filter((n) => n.octave).length} octave of ${wrong.length}/${notes.length}), 90% speak within ${(onsets[Math.floor(0.9 * onsets.length)] * 1000).toFixed(0)} ms` +
          (label.includes("chord") ? `; lower notes that spoke ${percent(start.filter((n) => n.ok).length, start.length)}` : "")
      );
    }
  } else console.log("node scripts/double-stops.mjs weight | share | speed | level | moves");
}
