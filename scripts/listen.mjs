/**
 * Plays the pieces and listens to how each note sounds (recording/listen.ts): which crackle, hiss, do not speak, start
 * with an accent, blurt out, come too loud or at the wrong pitch, and where. No browser and no ears are needed.
 *
 *   npm run listen                                   # all pieces: totals, and the worst spots of each
 *   npm run listen -- --score bwv1004-1-allemanda
 *   npm run listen -- --against main                 # what got better and worse since
 *   npm run listen -- --heard                        # do the measures agree with what was heard?
 *   npm run listen -- --marks                        # with the pieces that were marked note by note alone
 */
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { mkdir, readFile, rename, rm, stat, symlink, utimes, writeFile } from "node:fs/promises";
import { availableParallelism, homedir, totalmem } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import path from "node:path";
import { load } from "../e2e/recording-replay.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

/** Plays one take of a piece as the code in `dir` has it, and listens to it as the code here does. */
async function take({ dir, score, seed }) {
  const theirs = await import(pathToFileURL(path.join(dir, "e2e/recording-replay.mjs")).href);
  const { planPerformance } = await theirs.load("recording/plan.ts");
  const { parseScore } = await theirs.load("recording/score.ts");
  const { perform } = await theirs.load("src/pieces/perform.ts");
  const { LEAD_S, TAIL_S } = await load("src/pieces/perform.ts");
  const plan = planPerformance(parseScore(await readFile(path.join(dir, "recording/scores", `${score}.txt`), "utf8")), {});
  const { RATE, QUANTUM } = theirs;
  // as in a recording, so that the same seed gives the same take: a bow's noise depends on when it starts
  for (const n of plan.notes) {
    n.start += LEAD_S;
    n.end += LEAD_S;
  }
  for (const a of plan.actions) a.time += LEAD_S;
  const frames = Math.ceil(((LEAD_S + plan.duration + TAIL_S) * RATE) / QUANTUM) * QUANTUM;
  const { track, strokes } = perform(plan.actions, frames / RATE, plan.instrument);
  const block = (time) => Math.round((time * RATE) / QUANTUM);
  const log = {
    params: track.controls.map(({ time, name, value }) => ({ block: block(time), name, value: Math.fround(value) })),
    messages: track.strings.map(({ time, ...string }) => ({ block: block(time), data: { type: "selectString", ...string } })),
    plucks: track.plucks.map(({ time, ...pluck }) => ({ block: block(time), ...pluck })),
  };
  const { out, ...taps } = await theirs.replay(log, seed, frames, plan.instrument);
  const { listen, placesOf } = await load("recording/listen.ts");
  const { analyseNotes } = await load("recording/analyse.ts");
  const { judgeNotes } = await load("recording/report.ts");
  const heard = listen({ dry: out, ...taps }, RATE, plan.notes, strokes);
  const at = new Map(plan.notes.map((n, i) => [n, i]));
  for (const { result: r } of judgeNotes(analyseNotes({ dry: out, ...taps }, RATE, plan.notes), plan.instrument)) heard[at.get(r.note)].pitch = r.verdict === "ok" ? "silent" : r.verdict;
  return { heard, places: placesOf(plan.notes, strokes), notes: plan.notes.map(({ bar, beat, name, start, slurred }) => ({ bar, beat, name, start, slurred })) };
}

if (!isMainThread) {
  parentPort.postMessage(await take(workerData));
} else {
  const { values: args } = parseArgs({
    options: {
      score: { type: "string", multiple: true },
      seeds: { type: "string", default: "3" },
      worst: { type: "string", default: "8" },
      against: { type: "string" },
      heard: { type: "boolean", default: false },
      marks: { type: "boolean", default: false },
      json: { type: "string" },
      help: { type: "boolean", default: false },
    },
  });
  const { FLAWS, PLACES, blemishesOf, flawsOf, gathers } = await load("recording/listen.ts");
  if (args.help) {
    console.log(`npm run listen -- [options]
  --score NAME     a file in recording/scores; can be given more than once (default: all pieces)
  --seeds 3        takes of each: they differ, as a bow's noise does
  --worst 8        how many spots to list for each piece
  --against REF    also play them as a branch or commit has them, and say what changed
  --heard          play the versions that recording/heard.json and marks.json are about, and compare with what was heard
  --marks          only those of marks.json, which takes a minute
  --json FILE      keep every measure of every note

${Object.entries(FLAWS).map(([k, f]) => `  ${k.padEnd(9)}${f.what}; over ${f.from} ${f.unit}`).join("\n")}
  pitch    the wrong note, or none

A blemish is a lesser one: ${Object.entries(FLAWS).filter(([, f]) => f.mild).map(([k, f]) => `${k} over ${f.mild} ${f.unit}`).join(", ")}. All are counted, but only those that come back in every take are listed.`);
    process.exit(0);
  }

  /** The code of another revision, in a folder of its own that is kept for next time. */
  const checkout = async (ref) => {
    const git = (...a) => execFileSync("git", a, { cwd: root, maxBuffer: 2 ** 28 });
    let sha;
    try {
      sha = String(git("rev-parse", "--verify", "--quiet", `${ref}^{commit}`)).trim();
    } catch {
      git("fetch", "--quiet", "origin", ref); // what a pull request had before it was squashed is on GitHub alone
      sha = String(git("rev-parse", "FETCH_HEAD")).trim();
    }
    // its code will be run, so not where another user of the computer could have put it
    const kept = path.join(process.env.XDG_CACHE_HOME || path.join(homedir(), ".cache"), "string-game-listen");
    await mkdir(kept, { recursive: true, mode: 0o700 });
    const { uid, mode } = await stat(kept);
    if (process.getuid && (uid !== process.getuid() || mode & 0o022)) throw new Error(`${kept} can be written by others`);
    const dir = path.join(kept, sha);
    // what has not been used for a month, or was left half done a day ago
    const now = Date.now() / 86400e3;
    for (const name of readdirSync(kept)) {
      const old = now - (await stat(path.join(kept, name)).catch(() => ({ mtimeMs: Infinity }))).mtimeMs / 86400e3;
      if (name !== sha && old > (name.includes(".") ? 1 : 30)) await rm(path.join(kept, name), { recursive: true, force: true });
    }
    if (!existsSync(dir)) {
      const fresh = `${dir}.${process.pid}`;
      await mkdir(fresh, { recursive: true });
      execFileSync("tar", ["-xf", "-", "-C", fresh], { input: git("archive", sha) });
      await symlink(path.join(root, "node_modules"), path.join(fresh, "node_modules"), "dir");
      await rename(fresh, dir).catch(async (error) => {
        if (!existsSync(dir)) throw error;
        await rm(fresh, { recursive: true }); // another run was first
      });
    }
    const modules = path.join(dir, "node_modules");
    if (!existsSync(modules)) {
      // it was another copy of the project that linked it, and has gone since
      await rm(modules, { force: true });
      await symlink(path.join(root, "node_modules"), modules, "dir");
    }
    await utimes(dir, new Date(), new Date());
    return dir;
  };

  /** The longest piece needs 1.7 GB for a take; the rest is for everything else on the computer. */
  const TAKE_BYTES = 3 * 2 ** 30;
  const memory = Math.min(totalmem(), process.constrainedMemory() || Infinity); // a container can have less than the computer
  /** All takes of all jobs, side by side. */
  const play = async (jobs) => {
    const results = [];
    let next = 0;
    await Promise.all(
      Array.from({ length: Math.min(jobs.length, availableParallelism(), Math.max(1, Math.floor(memory / TAKE_BYTES))) }, async () => {
        while (next < jobs.length) {
          const i = next++;
          // a new one for each: two versions of the code in one got in each other's way
          results[i] = await new Promise((done, fail) => {
            const worker = new Worker(fileURLToPath(import.meta.url), { workerData: jobs[i] });
            worker.once("message", done);
            worker.once("error", fail);
            worker.once("exit", (code) => fail(new Error(`a take of ${jobs[i].score} ended without a result (${code})`)));
          });
        }
      })
    );
    return results;
  };

  const KINDS = [...Object.keys(FLAWS), "pitch"];
  const MILD = Object.keys(FLAWS).filter((k) => FLAWS[k].mild);
  const seeds = Array.from({ length: Number(args.seeds) }, (_, i) => i + 1);
  if (!seeds.length) throw new Error("--seeds needs a whole number");
  const flawed = (heard) => [...flawsOf(heard), ...(heard.pitch ? ["pitch"] : [])];
  const mean = (list) => list.reduce((a, b) => a + b, 0) / Math.max(1, list.length);
  /** How many notes of a take have each of these flaws or blemishes, on average. */
  const totals = (takes, kinds, of) => Object.fromEntries(kinds.map((k) => [k, mean(takes.map((t) => t.heard.filter((h) => of(h).includes(k)).length))]));
  const place = ({ bar, beat, name }) => `bar ${String(bar).padStart(3)} beat ${beat.toFixed(2)} ${name.padEnd(3)}`;
  /** Past its limit by how much, in steps that are about as bad for each. */
  const STEP = { crackle: 5, hiss: 4, misspeak: 4, slip: 0.2, accent: 3, blurt: 3, loud: 2 };
  const how = (kind, heards) => {
    if (kind === "pitch") return [...new Set(heards.flatMap((h) => h.pitch ?? []))].join(", ");
    const values = heards.flatMap((h) => h[kind] ?? []).filter(Number.isFinite);
    return `${kind} ${mean(values).toFixed(FLAWS[kind].from < 1 && FLAWS[kind].from > 0 ? 1 : 0)} ${FLAWS[kind].unit}`;
  };
  const spots = (takes) =>
    takes[0].notes
      .flatMap((note, i) =>
        KINDS.flatMap((kind) => {
          const heards = takes.map((t) => t.heard[i]);
          const often = heards.filter((h) => flawed(h).includes(kind)).length;
          if (!often) return [];
          const bad = kind === "pitch" ? 3 : mean(heards.map((h) => Math.min(3, Math.max(0, ((h[kind] ?? -Infinity) - FLAWS[kind].from) / STEP[kind]))));
          return [{ note, kind, often, bad: (bad * often) / takes.length + often / takes.length, text: how(kind, heards) }];
        })
      )
      .sort((a, b) => b.bad - a.bad);

  if (args.heard || args.marks) {
    const verdicts = args.heard ? JSON.parse(await readFile(path.join(root, "recording/heard.json"), "utf8")) : [];
    const marked = JSON.parse(await readFile(path.join(root, "recording/marks.json"), "utf8"));
    const jobs = new Map();
    for (const { version: rev, score, seed } of marked) jobs.set(`${rev} ${score} ${seed}`, { rev, score, seed });
    for (const v of verdicts) for (const rev of [v.version, v.than].filter(Boolean)) for (const seed of seeds) jobs.set(`${rev} ${v.score} ${seed}`, { rev, score: v.score, seed });
    const dirs = new Map();
    for (const { rev } of jobs.values()) if (!dirs.has(rev)) dirs.set(rev, await checkout(rev));
    const list = [...jobs.values()];
    const played = await play(list.map(({ rev, ...job }) => ({ ...job, dir: dirs.get(rev) })));
    const takesOf = (rev, score) => played.filter((_, i) => list[i].rev === rev && list[i].score === score && seeds.includes(list[i].seed));
    let agree = 0;
    for (const v of verdicts) {
      const share = (rev) => {
        const all = takesOf(rev, v.score).flatMap((t) =>
          t.heard.filter((h, i) => {
            const { bar, beat } = t.notes[i];
            return (v.kind === "pitch" || h[v.kind] !== undefined) && (!v.from || bar + beat / 100 >= v.from[0] + v.from[1] / 100 - 1e-6) && (!v.to || bar + beat / 100 <= v.to[0] + v.to[1] / 100 + 1e-6);
          })
        );
        const values = all.map((h) => h[v.kind]).filter(Number.isFinite).sort((a, b) => a - b);
        return { of: all.length, share: mean(all.map((h) => ([...flawed(h), ...(v.mild ? blemishesOf(h) : [])].includes(v.kind) ? 1 : 0))), middle: values[values.length >> 1] };
      };
      const [here, there] = [share(v.version), v.than && share(v.than)];
      // a verdict on nothing that was measured is no agreement
      const ok = !here.of || there?.of === 0 ? false : v.than ? here.share < 0.75 * there.share : v.good ? here.share < 0.34 : here.share > 0.66;
      agree += ok ? 1 : 0;
      const say = (s) => !s.of ? "no note there was measured" : `${(100 * s.share).toFixed(0)}% (middle ${s.middle?.toFixed(1)} ${FLAWS[v.kind]?.unit ?? ""})`;
      const where = v.from ? ` bars ${v.from.join(":")} to ${v.to.join(":")}` : "";
      console.log(`${ok ? "agrees " : "DIFFERS"} ${v.score}${where}, ${v.kind}: ${say(here)}${there ? `, for ${say(there)} before` : ""}\n        heard: ${v.than ? "better" : v.good ? "good" : "bad"}, "${v.heard}"`);
    }
    if (args.heard) console.log(`\n${agree} of ${verdicts.length} agree\n`);
    // pieces that were marked note by note: there the unmarked ones were heard too, and are cleaner
    let fit = true;
    for (const kind of Object.keys(FLAWS).filter((k) => marked.some((m) => m.marks[k]?.length))) {
      const all = { found: 0, of: 0, extra: 0, clean: 0 };
      const lines = marked.map((m) => {
        const { heard, notes } = played[list.findIndex((j) => j.rev === m.version && j.score === m.score && j.seed === m.seed)];
        const indexes = (names) => names.map((name) => {
          const i = parseInt(name);
          const n = notes[i];
          if (name !== `${i} ${n?.bar}:${n?.beat.toFixed(2)} ${n?.name}`) throw new Error(`${m.score}: "${name}" is not a note of ${m.version}`);
          return i;
        });
        const these = new Set(indexes(m.marks[kind] ?? []));
        const any = new Set(indexes(Object.values(m.marks).flat()));
        const listed = heard.map((h) => [...flawed(h), ...blemishesOf(h)].includes(kind));
        const clean = heard.flatMap((h, i) => (h.crackle === undefined || any.has(i) ? [] : [listed[i]])); // what was too short is not listened to
        const missed = [...these].filter((i) => !listed[i]).map((i) => `${notes[i].bar}:${+notes[i].beat.toFixed(2)} ${notes[i].name}`);
        const [found, extra] = [these.size - missed.length, clean.filter(Boolean).length];
        all.found += found;
        all.of += these.size;
        all.extra += extra;
        all.clean += clean.length;
        return `        ${m.score}: ${found} of ${these.size}, and ${extra} of ${clean.length} left clean${missed.length ? `; not ${missed.join(", ")}` : ""}`;
      });
      // what is marked should be listed many times as often as the rest
      const ok = all.found / all.of > 5 * (all.extra / all.clean);
      // a few marks say little either way
      const few = all.of < 5;
      fit &&= ok || few;
      console.log(`${few ? "too few" : ok ? "fits   " : "DIFFERS"} ${kind}: lists ${all.found} of the ${all.of} notes marked for it, and ${all.extra} of ${all.clean} left clean\n${lines.join("\n")}`);
    }
    process.exit(agree === verdicts.length && fit ? 0 : 1);
  }

  /** Notes that are blemished, no more, but in every take. */
  const always = (takes) =>
    takes[0].notes.flatMap((note, i) => Object.keys(FLAWS).flatMap((kind) => {
      const heards = takes.map((t) => t.heard[i]);
      return heards.every((h) => [...blemishesOf(h), ...flawsOf(h)].includes(kind)) && !heards.some((h) => flawsOf(h).includes(kind)) ? [{ text: `${place(note)} ${how(kind, heards)}`, over: (mean(heards.map((h) => h[kind])) - FLAWS[kind].mild) / STEP[kind] }] : [];
    })).sort((a, b) => b.over - a.over);

  const scores = args.score ?? readdirSync(path.join(root, "recording/scores")).filter((f) => f.endsWith(".txt") && f !== "double-stops.txt").map((f) => f.slice(0, -4));
  const versions = [...(args.against ? [{ name: args.against, dir: await checkout(args.against) }] : []), { name: "here", dir: root }];
  const jobs = scores.flatMap((score) => versions.flatMap(({ dir, name }) => seeds.map((seed) => ({ score, dir, name, seed }))));
  const started = Date.now();
  const played = await play(jobs);
  if (args.json) await writeFile(args.json, JSON.stringify(jobs.map(({ score, name, seed }, i) => ({ score, name, seed, ...played[i] }))));
  const takesOf = (score, name) => played.filter((_, i) => jobs[i].score === score && jobs[i].name === name);
  const row = (label, cells) => `${label.padEnd(26)}${cells.map((c) => String(c).padStart(args.against ? 15 : 9)).join("")}`;
  for (const [title, columns, of] of [["flaw", KINDS, flawed], ["blemish", MILD, blemishesOf]]) {
    console.log(`${title === "flaw" ? "" : "\n"}Notes with each ${title}, a take (mean of ${seeds.length})${args.against ? `: ${args.against} -> here` : ""}`);
    console.log(row("", [...columns, "of"]));
    const sums = versions.map(() => Object.fromEntries(columns.map((k) => [k, 0])));
    const cells = (each) => columns.map((k) => each.map((t) => t[k].toFixed(1)).join(" -> "));
    for (const score of scores) {
      const each = versions.map(({ name }) => totals(takesOf(score, name), columns, of));
      each.forEach((t, v) => columns.forEach((k) => (sums[v][k] += t[k])));
      console.log(row(score, [...cells(each), takesOf(score, "here")[0].notes.length]));
    }
    console.log(row("all", cells(sums)));
  }
  for (const score of scores) {
    const now = spots(takesOf(score, "here"));
    const before = args.against ? spots(takesOf(score, args.against)) : [];
    // the same written note comes again in a repeat: which time it is
    const times = (takes) => {
      const seen = new Map();
      return new Map(takes[0].notes.map((note) => {
        const written = `${note.bar} ${note.beat} ${note.name}`;
        seen.set(written, (seen.get(written) ?? 0) + 1);
        return [note, `${written} ${seen.get(written)}`];
      }));
    };
    const which = new Map([...times(takesOf(score, "here")), ...(args.against ? times(takesOf(score, args.against)) : [])]);
    const key = ({ note, kind }) => `${kind} ${which.get(note)}`;
    const badness = (list) => new Map(list.map((s) => [key(s), s.bad]));
    const [was, is] = [badness(before), badness(now)];
    const listed = args.against
      ? [
          ...now.map((s) => ({ ...s, change: s.bad - (was.get(key(s)) ?? 0) })).filter((s) => s.change > 1).map((s) => ({ ...s, sign: "worse " })),
          ...before.map((s) => ({ ...s, change: s.bad - (is.get(key(s)) ?? 0) })).filter((s) => s.change > 1).map((s) => ({ ...s, sign: "better" })),
        ].sort((a, b) => b.sign.localeCompare(a.sign) || b.change - a.change)
      : now.map((s) => ({ ...s, sign: "" }));
    const shown = args.against ? ["worse ", "better"].flatMap((sign) => listed.filter((s) => s.sign === sign).slice(0, Number(args.worst))) : listed.slice(0, Number(args.worst));
    if (shown.length) console.log(`\n${score}${args.against ? "" : ", the worst:"}`);
    for (const { note, often, text, sign } of shown) console.log(`  ${sign}${sign && " "}${place(note)} ${note.slurred ? "slur" : "bow "}  ${text}, ${often} of ${seeds.length}`);
    const mild = seeds.length > 1 ? always(takesOf(score, "here")) : [];
    const takes = takesOf(score, "here");
    const patterns = Object.keys(FLAWS).flatMap((kind) =>
      gathers(takes[0].places, takes[0].notes.map((_, i) => {
        const heards = takes.map((t) => t.heard[i]);
        return heards.some((h) => h[kind] !== undefined) ? mean(heards.map((h) => ([...flawsOf(h), ...blemishesOf(h)].includes(kind) ? 1 : 0))) : undefined;
      })).map(({ place: p, of, faults, elsewhere }) => `  ${kind} gathers on ${PLACES[p]}: ${faults.toFixed(0)} of ${of} (${((100 * faults) / of).toFixed(0)}%), ${(100 * elsewhere).toFixed(0)}% elsewhere`)
    );
    if (!shown.length && !mild.length && patterns.length) console.log(`\n${score}`);
    if (mild.length) console.log(`${shown.length ? "" : `\n${score}\n`}  ${mild.length} with a blemish in every take${args.against ? ` (${always(takesOf(score, args.against)).length} before)` : ""}: ${mild.slice(0, Number(args.worst)).map((m) => m.text.replace(/ +/g, " ")).join("; ")}`);
    for (const p of patterns) console.log(p);
  }
  console.log(`\n${((Date.now() - started) / 1000).toFixed(0)} s`);
  process.exit(0);
}
