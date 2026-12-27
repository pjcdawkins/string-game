/**
 * How the bow moves along the string in a piece, from the controls alone: where it jumps, how far,
 * and how much aslant the bow has to be drawn to get there.
 *
 *   node scripts/contact-point.mjs la-folia bwv1007-1-prelude     # a summary of each
 *   node scripts/contact-point.mjs la-folia --list                # and every jump, with its bar
 */
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { parseArgs } from "node:util";
import { load } from "../e2e/recording-replay.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const { positionals, values: args } = parseArgs({ allowPositionals: true, options: { list: { type: "boolean", default: false }, least: { type: "string", default: "1" } } });
const { parseScore } = await load("recording/score.ts");
const { planPerformance } = await load("recording/plan.ts");
const { perform } = await load("src/pieces/perform.ts");
const { HANDS } = await load("recording/body.ts");
const HAIR_MM = 570; // that passes in a second at speed 1
const SAMPLE_S = 0.02;
const STEP_S = 0.005; // two controls within this are one jump

for (const name of positionals) {
  const score = parseScore(await readFile(path.join(root, "recording/scores", `${name}.txt`), "utf8"));
  const plan = planPerformance(score);
  const mm = HANDS[plan.instrument].stringMm;
  const { track } = perform(plan.actions, plan.duration, plan.instrument);
  let on = false;
  let at; // mm from the bridge
  let landed = -1;
  const moves = [];
  for (const c of track.controls) {
    if (c.name === "bowOn") {
      if (c.value > 0.5 && !on) landed = c.time;
      on = c.value > 0.5;
    }
    if (c.name !== "bowPosition") continue;
    const to = (1 - c.value) * mm;
    if (at !== undefined && on && c.time > landed + 1e-6) moves.push({ time: c.time, by: to - at, from: at, to });
    at = to;
  }
  const least = Number(args.least);
  // a frame of a glide moves a little; a jump is all at once
  const jumps = moves.filter((m) => Math.abs(m.by) >= least * mm / 328);
  const bowed = plan.notes.filter((n) => !n.plucked);
  const starts = [...new Set(bowed.map((n) => n.start))];
  const jumped = starts.filter((s) => jumps.some((j) => Math.abs(j.time - s) < STEP_S));
  const sizes = jumps.map((j) => Math.abs(j.by)).sort((a, b) => a - b);
  const q = (p) => sizes[Math.floor(p * (sizes.length - 1))]?.toFixed(1);
  const reader = (name) => {
    const c = track.controls.filter((e) => e.name === name);
    let i = 0;
    return (time) => {
      while (c[i + 1]?.time <= time + 1e-9) i++;
      return c[i].value;
    };
  };
  const [placeAt, onAt] = ["bowPosition", "bowOn"].map(reader);
  const slants = [];
  let along = 0;
  let was;
  // the hair drawn since the last sample: the speed changes a lot within one at a turn or an attack
  const speeds = track.controls.filter((c) => c.name === "bowVelocity");
  let next = 0;
  let speed = 0;
  let upTo = 0;
  const drawnBy = (time) => {
    let mm = 0;
    for (; speeds[next]?.time <= time; next++) {
      mm += Math.abs(speed) * HAIR_MM * (speeds[next].time - upTo);
      upTo = speeds[next].time;
      speed = speeds[next].value;
    }
    mm += Math.abs(speed) * HAIR_MM * (time - upTo);
    upTo = time;
    return mm;
  };
  for (let t = 0; t < plan.duration; t += SAMPLE_S) {
    const place = onAt(t) > 0.5 ? (1 - placeAt(t)) * mm : undefined;
    const drawn = drawnBy(t);
    if (place !== undefined && was !== undefined) {
      along += Math.abs(place - was);
      if (drawn > 20 * SAMPLE_S) slants.push((Math.atan(Math.abs(place - was) / drawn) * 180) / Math.PI);
    }
    was = place;
  }
  slants.sort((a, b) => a - b);
  const slant = (p) => slants[Math.floor(p * (slants.length - 1))]?.toFixed(1) ?? "-"; // none if all is plucked
  const size = jumps.length ? `, median ${q(0.5)} mm, 95% ${q(0.95)}, most ${q(1)}` : "";
  console.log(`${name}: ${jumped.length} of ${starts.length} note starts jump (${((100 * jumped.length) / Math.max(1, starts.length)).toFixed(0)}%)${size}; along the string ${(along / plan.duration).toFixed(1)} mm/s; slant median ${slant(0.5)}, 95% ${slant(0.95)}, most ${slant(1)} degrees`);
  if (!args.list) continue;
  for (const j of jumps) {
    const n = bowed.find((x) => Math.abs(x.start - j.time) < STEP_S);
    const prev = n && bowed.filter((x) => x.end <= n.start + 1e-6).at(-1);
    console.log(`  ${j.time.toFixed(2).padStart(7)} s  ${n ? `bar ${n.bar} beat ${n.beat.toFixed(2)} ${prev?.name ?? "-"}/${prev?.string ?? "-"} -> ${n.name}/${n.string} ${n.slurred ? "slur" : "bow "} ${((n.end - n.start) * 1000).toFixed(0)} ms` : "within a note"}  ${j.from.toFixed(1)} -> ${j.to.toFixed(1)} mm`);
  }
}
