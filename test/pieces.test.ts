import { afterEach, describe, expect, it, vi } from "vitest";
import { CONTROLS, TrackReader, packTrack } from "../src/audio/track";
import type { Track } from "../src/audio/track";
import { FINGER_RADIUS } from "../src/instrument";
import { Keyboard, isPlayingKey } from "../src/input/keyboard";
import type { Interactions } from "../src/input/interactions";
import { LEAD_S, TAIL_S } from "../src/pieces/perform";
import { PiecePlayer } from "../src/pieces/piecePlayer";
import { acrossStrings } from "../src/bridge";
import type { TrackEngine } from "../src/pieces/piecePlayer";
import { pieceLength, pieces, preparePiece, readPiece } from "../src/pieces/catalog";
import { Player } from "../src/player/player";
import { planPerformance } from "../recording/plan";
import { validateScore } from "../recording/score";
import { state } from "../src/state";

vi.mock("../src/audio/engine", () => ({ engine: { ensureStarted: () => Promise.resolve() } }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const corrente = pieces.find((p) => p.title === "Corrente")!;
const sarabanda = pieces.find((p) => p.title === "Sarabanda")!;
const RATE = 48000 / 128;

describe("the catalog", () => {
  it("has the Christmas tune, playable without running out of bow", () => {
    const piece = pieces.find((p) => p.id === "god-rest-you-merry")!;
    expect(validateScore(piece.score)).toEqual([]);
    const { whole } = preparePiece(piece);
    expect([whole.track.instrument ?? "violin", whole.maxDrift < 0.12, whole.outOfBow]).toEqual(["violin", true, 0]);
  });

  it("lists the scores by their headers, without the test sheet", () => {
    expect(pieces.map((p) => p.title)).toEqual(["Allemanda", "Corrente", "Sarabanda", "Giga", "Allegro assai", "Prélude", "Allemande", "Courante", "Sarabande", "Menuets I and II", "Gigue", "God Rest You Merry, Gentlemen", "La Folia", "Caprice No. 24 in A minor, Op. 1 No. 24"]);
    expect(corrente).toMatchObject({
      work: "Partita No. 2 in D minor, BWV 1004",
      composer: "J. S. Bach",
      source: "transcribed by Quasi Cantando",
      sourceUrl: "https://musescore.com/musemeister/bach_1004",
      licence: "CC0 1.0 Universal",
    });
  });

  it("copes with a score that says little about itself", () => {
    const piece = readPiece("title: Tune\ntime: 4/4\nsection A\n1 | D4/1");
    expect(piece).toMatchObject({ work: "Tune", title: "Tune", source: undefined, sourceUrl: undefined });
    expect(preparePiece(piece).whole.strokes).toEqual([LEAD_S]);
  });
});

describe("the instrument", () => {
  it("is a violin, or what the score names", async () => {
    vi.useFakeTimers();
    const played: Track[] = [];
    const engine = { trackTime: 0, ensureStarted: () => Promise.resolve(), playTrack: (t: Track) => void played.push(t), pauseTrack: () => {}, releaseTrack: () => {} };
    const player = new PiecePlayer(engine, () => [2]);
    const on = async (title: string): Promise<string[]> => {
      await player.play(preparePiece(pieces.find((p) => p.title === title)!));
      return [player.instrument, packTrack(played[played.length - 1]).instrument];
    };
    expect(await on("Sarabande")).toEqual(["cello", "cello"]);
    expect(await on("Sarabanda")).toEqual(["violin", "violin"]);
  });
});

describe("the performer", () => {
  it("puts every planned note on the violin at its time", () => {
    for (const piece of [corrente, sarabanda]) {
      const { track, maxDrift, outOfBow } = preparePiece(piece).whole;
      const reader = new TrackReader(packTrack(track), 0, RATE);
      let strings: number[] = [];
      let block = -1;
      const goTo = (time: number): void => {
        while (block < Math.round(time * RATE)) {
          reader.advance((index, second) => (strings = second === undefined ? [index] : [index, second]));
          block++;
        }
      };
      const { controls } = reader;
      for (const n of planPerformance(piece.score).notes) {
        goTo(n.start + LEAD_S);
        expect(strings).toContain(n.string);
        const [on, at] = strings[0] === n.string ? [controls.fingerOn, controls.fingerPosition] : [controls.secondFingerOn, controls.secondFingerPosition];
        expect(on[0]).toBe(n.stop ? 1 : 0);
        // the finger rolls by a few cents where it holds the same note for longer
        if (n.stop) expect(Math.abs(1200 * Math.log2((1 - at[0] - FINGER_RADIUS) / (1 - n.stop)))).toBeLessThan(6);
        expect(controls.bowOn[0]).toBe(1);
      }
      goTo(track.end - 1);
      expect(controls.bowOn[0]).toBe(0);
      expect(maxDrift).toBeLessThan(0.12); // under a bow whose speed keeps changing, a frame or so of each change: 3 cm of a stroke of some 30
      expect(outOfBow).toBe(0);
    }
  });

  it("can start afresh on any note, even under a slur, and plays on as planned", () => {
    for (const piece of [corrente, sarabanda]) {
      const { whole, starts, startingAt } = preparePiece(piece);
      const slurred = starts.filter((t) => !whole.strokes.includes(t));
      expect(slurred.length).toBeGreaterThan(20);
      // a stroke in the middle that no legato turn of the bow leads into
      const plain = planPerformance(piece.score).actions.filter((a) => a.bow && !a.give).map((a) => a.time + LEAD_S);
      const usual = whole.strokes.filter((t) => plain.some((p) => Math.abs(p - t) < 1e-6));
      expect(usual.length).toBeGreaterThan(4);
      expect(startingAt(usual[Math.floor(usual.length / 2)])).toBe(whole);
      const at = slurred[10];
      const again = startingAt(at);
      expect(again.strokes.filter((t) => !whole.strokes.includes(t))).toEqual([at]);
      const speed = (track: Track, time: number): number => Math.abs(track.controls.filter((c) => c.name === "bowVelocity" && c.time <= time).pop()!.value);
      expect(speed(again.track, at + 0.001)).toBeLessThan(speed(whole.track, at + 0.001) / 4);
      // from the next stroke on it is the same performance
      const next = whole.strokes.find((t) => t > at)! + 1;
      const drifts = ["bowPosition", "bowForce", "bowShare"]; // looks ahead and back over the whole piece, so hardly differs
      const rest = ({ track }: typeof whole) => track.controls.filter((c) => c.time > next && c.name !== "bowHair" && !drifts.includes(c.name));
      expect(rest(again)).toEqual(rest(whole));
      const reader = ({ track }: typeof whole, name: string): ((time: number) => number) => {
        const c = track.controls.filter((e) => e.name === name);
        let i = 0;
        return (time) => {
          while (c[i + 1]?.time <= time + 1e-9) i++;
          return c[i].value;
        };
      };
      for (const name of drifts) {
        const [a, b] = [reader(again, name), reader(whole, name)];
        for (let time = next; time < whole.track.end; time += 0.0503) expect(Math.abs(a(time) - b(time)), `${name} at ${time}`).toBeLessThan(0.002);
      }
    }
  });

  it("neither follows nor touches the user's settings", () => {
    const plain = JSON.stringify(preparePiece(corrente));
    const mine = { tool: "pick", leftMode: "touch", bowForce: 1.1, bowHair: 0.5, autoBowSpeed: 0.5, stringIdx: 0, fingerOn: true, fingerPos: 0.2 } as const;
    const original = { ...state };
    Object.assign(state, mine);
    const again = JSON.stringify(preparePiece(corrente));
    expect(state).toMatchObject(mine);
    Object.assign(state, original);
    expect(again).toBe(plain);
  });
});

describe("left-hand pizzicato", () => {
  // bowed, then two plucks: the bow is off for them, and the finger down
  const piece = readPiece("title: Tune\ntime: 2/4\ntempo: 60\nsection A\n1 | C5/4 B4/8+ A4/8+\n2 | C5/2");

  it("lifts the bow and plucks each note once, with the hand in place", () => {
    const { track, plucks } = preparePiece(piece).whole;
    expect(track.plucks.map((p) => p.time - LEAD_S)).toEqual([1, 1.5].map((t) => expect.closeTo(t, 9)));
    expect(plucks.map((p) => p.stoppedAt > 0)).toEqual([true, false]);
    const reader = new TrackReader(packTrack(track), 0, RATE);
    const heard: number[][] = [];
    const { bowOn, fingerOn, fingerPressure } = reader.controls;
    while (reader.advance(() => {}, () => heard.push([bowOn[0], fingerOn[0], fingerPressure[0]])));
    expect(heard).toHaveLength(2);
    expect(heard[0]).toEqual([0, 1, 1]);
    expect(heard[1].slice(0, 2)).toEqual([0, 0]);
  });

  it("plucks with the finger that stopped the note before, or the next one", () => {
    const at = (bar: string): number =>
      preparePiece(readPiece(`title: Tune\ntime: 2/4\ntempo: 60\nsection A\n1 | ${bar}`)).whole.track.plucks[0].at!;
    const place = (semitones: number): number => 1 - 2 ** (-semitones / 12);
    expect(at("C5/4 B4/4+")).toBeCloseTo(place(3), 2); // C5 is 3 above the open A
    expect(at("A4/4+ C5/4")).toBeCloseTo(place(3), 2); // nothing before it: the next finger
  });

  it("reads past plucks that nobody listens for", () => {
    const { track } = preparePiece(readPiece("title: Tune\ntime: 2/4\ntempo: 60\nsection A\n1 | C5/4 B4/4+")).whole;
    const reader = new TrackReader(packTrack(track), 0, RATE);
    let blocks = 1;
    while (reader.advance(() => {}) && blocks < 1e5) blocks++;
    expect(blocks).toBe(Math.round(track.end * RATE) + 1);
  });

  it("leaves out the plucks before the place where a track is joined", () => {
    const { track } = preparePiece(piece).whole;
    const from = track.plucks[1].time;
    const reader = new TrackReader(packTrack(track), from, RATE);
    let count = 0;
    while (reader.advance(() => {}, () => count++));
    expect(count).toBe(1);
  });

  it("is drawn when heard, once", async () => {
    const engine = { trackTime: 0, ensureStarted: () => Promise.resolve(), playTrack: () => {}, pauseTrack: () => {}, releaseTrack: () => {} };
    const drawn: number[] = [];
    const player = new PiecePlayer(engine, () => [0], undefined, (_p, _dx, stoppedAt) => drawn.push(stoppedAt));
    const prepared = preparePiece(piece);
    await player.play(prepared);
    const [first, second] = prepared.whole.plucks;
    for (const t of [first.time - 0.01, first.time + 0.01, first.time + 0.04, second.time + 0.02]) {
      engine.trackTime = t;
      player.update();
    }
    expect(drawn).toEqual([first.stoppedAt, second.stoppedAt]);
  });
});

describe("a track in the worklet", () => {
  const live0 = (name: string): number => Math.fround(CONTROLS.find((c) => c.name === name)!.defaultValue);

  it("can be joined anywhere, with the controls and string of that moment", () => {
    const { track, strokes } = preparePiece(sarabanda).whole;
    const packed = packTrack(track);
    const from = strokes[Math.floor(strokes.length / 2)];
    const read = (start: number): [TrackReader, unknown[]] => {
      const reader = new TrackReader(packed, start, RATE);
      let strings: unknown[] = [];
      for (let b = Math.round(start * RATE); b <= Math.round(from * RATE); b++) reader.advance((...s) => (strings = s));
      return [reader, strings];
    };
    const [through, strings] = read(0);
    const [joined, joinedStrings] = read(from);
    expect(joined.controls).toEqual(through.controls);
    expect(joinedStrings).toEqual(strings);
  });

  /** The worklet's processor, with the live controls and a way to run it. */
  const worklet = async () => {
    type Processor = { port: { onmessage(e: unknown): void }; process(i: unknown, o: Float32Array[][], p: unknown): boolean; sim: Record<string, unknown> };
    let Made!: new () => Processor;
    const posted: { type: string; id?: number }[] = [];
    vi.resetModules();
    vi.stubGlobal("sampleRate", 48000);
    vi.stubGlobal("currentTime", 7);
    vi.useFakeTimers({ toFake: ["Date"] }); // the wall clock stands still, like the audio's
    vi.stubGlobal("AudioWorkletProcessor", class { port = { postMessage: (m: { type: string }) => posted.push(m) }; });
    vi.stubGlobal("registerProcessor", (_: string, ctor: typeof Made) => (Made = ctor));
    await import("../src/audio/processor.worklet");
    const p = new Made();
    const send = (data: unknown): void => p.port.onmessage({ data });
    const live = Object.fromEntries(CONTROLS.map((c) => [c.name, Float32Array.of(c.defaultValue)]));
    const block = (): Float32Array => {
      const out = new Float32Array(128);
      p.process([], [[out]], live);
      return out;
    };
    return { p, posted, send, live, block };
  };

  it("jumps by fading out, a silence, and a fresh start in the new place", async () => {
    const { p, posted, send, block } = await worklet();
    const { track, strokes } = preparePiece(sarabanda).whole;
    const run = (n: number): number[] => Array.from({ length: n }, () => Math.max(...block().map(Math.abs)));
    const play = (id: number, from: number, jump = true): void => send({ type: "play", id, track: packTrack(track), from, jump });
    play(1, strokes[10], false);
    const before = run(200).pop()!;
    expect(before).toBeGreaterThan(0.01);
    play(2, strokes[40]);
    play(3, strokes[60]); // changed its mind
    const levels = run(24);
    expect(levels[0]).toBeGreaterThan(before / 10);
    expect(levels[7]).toBeLessThan(before / 3);
    expect(levels.slice(8)).toEqual(Array(16).fill(0));
    expect(posted.filter((m) => m.type === "playing").map((m) => m.id)).toEqual([1]);
    run(200);
    expect(posted.filter((m) => m.type === "playing").map((m) => m.id)).toEqual([1, 3]);
    const reader = new TrackReader(packTrack(track), strokes[60], RATE);
    let strings: (number | undefined)[] = [];
    for (let i = 0; i < 200; i++) reader.advance((...s) => (strings = s));
    expect([p.sim.playedIndex, p.sim.secondIndex]).toEqual([strings[0], strings[1] ?? -1]);
    expect(p.sim.fingerPosition).toBe(reader.controls.fingerPosition[0]);

    // paused on the way: it gets there, and stays silent
    play(4, strokes[80]);
    run(3);
    send({ type: "pause" });
    expect(run(100).slice(5)).toEqual(Array(95).fill(0));
    expect(p.sim.bowOn).toBe(false);
    // stopped on the way: the user's own controls, once it has faded
    play(5, strokes[10]);
    run(3);
    send({ type: "release" });
    send({ type: "selectString", index: 3 });
    run(30);
    expect([p.sim.playedIndex, p.sim.secondIndex, p.sim.fingerPosition]).toEqual([3, -1, live0("fingerPosition")]);
    expect(posted.filter((m) => m.type === "playing").map((m) => m.id)).toEqual([1, 3]);
  });

  it("falls silent when it is behind the clock, and starts afresh when told to", async () => {
    const { p, posted, send, block } = await worklet();
    const { track, strokes } = preparePiece(sarabanda).whole;
    const peak = (n: number): number => Math.max(...Array.from({ length: n }, () => Math.max(...block().map(Math.abs))));
    const play = (id: number): void => send({ type: "play", id, track: packTrack(track), from: strokes[10], jump: id > 1 });
    const stalls = (): unknown[] => posted.filter((m) => m.type === "stalled");
    play(1);
    expect(peak(200)).toBeGreaterThan(0.01);
    vi.setSystemTime(Date.now() + 400); // late, but not too late
    block();
    expect(stalls()).toEqual([]);
    vi.setSystemTime(Date.now() + 30000);
    expect(peak(500)).toBe(0);
    expect(stalls()).toEqual([{ type: "stalled", id: 1, time: 7 }]);
    play(2);
    expect(peak(16)).toBe(0);
    expect(peak(200)).toBeGreaterThan(0.01);
    expect(stalls()).toHaveLength(1);
    // and the user's own violin works after a stall
    vi.setSystemTime(Date.now() + 30000);
    block();
    send({ type: "release" });
    send({ type: "pluck", position: 0.8, force: 1 });
    expect(peak(50)).toBeGreaterThan(0.001);
    expect(p.sim.bowOn).toBe(false);
  });

  it("plays in place of the live controls, and gives them back", async () => {
    const { p, posted, send, live, block } = await worklet();
    live.bowForce[0] = 0.75;
    const track: Track = {
      controls: [
        { time: 0, name: "bowForce", value: 0.5 },
        { time: 0, name: "bowOn", value: 1 },
        { time: 2 / RATE, name: "bowForce", value: 0.25 },
      ],
      plucks: [],
      strings: [{ time: 1 / RATE, index: 0, second: 1 }],
      end: 4 / RATE,
    };
    send({ type: "selectString", index: 3 });
    block();
    expect(p.sim.bowForce).toBe(0.75);
    send({ type: "play", id: 1, track: packTrack(track), from: 0 });
    expect(posted.find((m) => m.type === "playing")).toEqual({ type: "playing", id: 1, time: 7 });
    const forces: unknown[] = [];
    for (let i = 0; i < 3; i++) {
      block();
      forces.push([p.sim.bowForce, p.sim.playedIndex, p.sim.secondIndex]);
      send({ type: "selectString", index: 2 }); // not now
    }
    expect(forces).toEqual([[0.5, 3, -1], [0.5, 0, 1], [0.25, 0, 1]]);
    send({ type: "pause" });
    block();
    expect([p.sim.bowOn, p.sim.bowForce]).toEqual([false, 0.25]);
    live.fingerPosition[0] = 0.25;
    block();
    send({ type: "release" });
    // before the next block, as a pluck right after would need it
    expect([p.sim.bowForce, p.sim.fingerPosition]).toEqual([0.75, 0.25]);
    send({ type: "selectString", index: 3 });
    block();
    expect([p.sim.bowForce, p.sim.playedIndex, p.sim.secondIndex]).toEqual([0.75, 3, -1]);
  });
});

describe("playing a piece", () => {
  const setUp = (): { engine: TrackEngine & { trackTime: number }; calls: unknown[][]; player: PiecePlayer; heard: string[] } => {
    const calls: unknown[][] = [];
    const engine = {
      trackTime: 0,
      ensureStarted: () => Promise.resolve(),
      playTrack: (_: Track, from: number, jump = false) => {
        calls.push(["play", from, jump]);
        engine.trackTime = from;
      },
      pauseTrack: () => void calls.push(["pause"]),
      releaseTrack: (...strings: number[]) => void calls.push(["release", ...strings]),
    };
    const heard: string[] = [];
    return { engine, calls, heard, player: new PiecePlayer(engine, () => [3, 2], (s) => heard.push(s)) };
  };
  const prepared = preparePiece(corrente);
  const performance = prepared.whole;

  it("rolls the bow over to the next string, halfway there as it takes over", async () => {
    const { engine, player } = setUp();
    await player.play(prepared);
    const at = (time: number): number => {
      engine.trackTime = time;
      player.update();
      return player.bowAcross;
    };
    const { frames } = performance;
    const held = (i: number): number => acrossStrings(frames[i].state.stringIdx, frames[i].player.secondString?.string);
    const changes = frames.flatMap((f, i) => (i && held(i) !== held(i - 1) ? [{ time: f.time, from: held(i - 1), to: held(i) }] : []));
    const lone = changes.filter((c, i) => c.time - (changes[i - 1]?.time ?? 0) > 0.13 && (changes[i + 1]?.time ?? Infinity) - c.time > 0.13);
    expect(lone.length).toBeGreaterThan(50);
    for (const { time, from, to } of lone) {
      expect(at(time - 0.065)).toBeCloseTo(from, 6);
      expect(at(time)).toBeCloseTo((from + to) / 2, 6);
      expect(at(time + 0.065)).toBeCloseTo(to, 6);
    }
    // and never a jump
    let last = at(0);
    for (let time = 0.01; time < player.total; time += 0.01) {
      const now = at(time);
      expect(Math.abs(now - last)).toBeLessThan(0.3);
      last = now;
    }
    for (const t of [0, performance.track.end - 0.01]) expect(Number.isFinite(at(t))).toBe(true);
  });

  it("shows the hands of the moment, and hands back at the end", async () => {
    const { engine, calls, heard, player } = setUp();
    expect(player.update()).toBeNull();
    await player.play(prepared);
    expect(player.total).toBeCloseTo(pieceLength(corrente), 9);
    const { frames } = performance;
    for (const i of [500, 1500, 1000]) {
      engine.trackTime = frames[i].time;
      expect(player.update()?.state).toEqual(frames.filter((f) => f.time <= frames[i].time).pop()!.state);
      expect(player.elapsed).toBeCloseTo(frames[i].time - LEAD_S, 9);
    }
    engine.trackTime = performance.track.end - TAIL_S / 2;
    expect(player.elapsed).toBe(player.total);
    engine.trackTime = performance.track.end;
    expect(player.update()).toBeNull();
    expect(calls).toEqual([["play", 0, false], ["release", 3, 2]]);
    expect(heard).toEqual(["playing", "stopped"]);
  });

  it("goes on after a pause from the start of the note", async () => {
    const { engine, calls, player } = setUp();
    await player.play(prepared);
    const [note, next] = prepared.starts.slice(20);
    engine.trackTime = (note + next) / 2;
    player.pause();
    expect(player.update()?.player.bowing).toBe(false);
    await player.resume();
    expect(calls).toEqual([["play", 0, false], ["pause"], ["play", note, true]]);
  });

  it("jumps to the note at the time asked for, playing or paused", async () => {
    const { engine, calls, player } = setUp();
    player.seek(10); // nothing to seek in
    await player.play(prepared);
    const { starts } = prepared;
    const i = starts.findIndex((t, k) => k > 50 && !performance.strokes.includes(t)); // under a slur
    player.seek((starts[i] + starts[i + 1]) / 2 - LEAD_S);
    expect(player.elapsed).toBeCloseTo(starts[i] - LEAD_S, 9);
    player.pause();
    player.seek(0);
    expect([player.status, player.elapsed]).toEqual(["paused", 0]);
    expect(player.update()?.state).toEqual(performance.frames.filter((f) => f.time <= starts[0]).pop()!.state);
    player.seek(player.total + 100);
    await player.resume();
    const last = starts[starts.length - 1];
    expect(calls).toEqual([["play", 0, false], ["play", starts[i], true], ["pause"], ["play", last, true]]);
    engine.trackTime = performance.track.end;
    expect(player.update()).toBeNull();
    player.seek(5);
    expect(player.status).toBe("stopped");
  });

  it("goes on after a stall, but waits if it stalls again in the background", async () => {
    let visible!: () => void;
    const page = { hidden: true, addEventListener: (_: string, fn: () => void) => (visible = fn) };
    vi.stubGlobal("document", page);
    const { engine, calls, player } = setUp();
    const stall = async (time: number): Promise<void> => {
      engine.trackTime = time;
      (engine as TrackEngine).onTrack!("stalled");
      await Promise.resolve();
      await Promise.resolve();
    };
    await player.play(prepared);
    const [a, b, c] = [20, 40, 60].map((i) => prepared.starts[i]);
    await stall(a + 0.01);
    await stall(b + 0.01);
    engine.trackTime = b + 5; // the missed blocks go by
    expect([player.status, player.elapsed]).toEqual(["playing", b + 0.01 - LEAD_S]);
    expect(calls).toEqual([["play", 0, false], ["play", a, true]]);
    page.hidden = false;
    visible();
    await Promise.resolve();
    await Promise.resolve();
    expect(calls.slice(2)).toEqual([["play", b, true]]);
    await stall(c + 0.01); // in full view: no use
    expect(calls.slice(3)).toEqual([["pause"]]);
    expect(player.status).toBe("paused");
  });

  it("ends in the background, where no frames are drawn", async () => {
    vi.useFakeTimers();
    const { engine, heard, player } = setUp();
    await player.play(prepared);
    engine.trackTime = performance.track.end;
    (engine as TrackEngine).onTrack!("ended");
    vi.advanceTimersByTime(1000);
    expect(heard).toEqual(["playing", "stopped"]);
  });

  it("ends in the background even if the clock lags, but not if moved back just then", async () => {
    vi.useFakeTimers();
    const { engine, player } = setUp();
    const end = (): void => {
      engine.trackTime = performance.track.end - 0.5;
      (engine as TrackEngine).onTrack!("ended");
    };
    await player.play(prepared);
    end();
    player.seek(5);
    vi.advanceTimersByTime(2000);
    expect(player.status).toBe("playing");
    end();
    vi.advanceTimersByTime(1000);
    expect(player.status).toBe("stopped");
  });

  it("does not play the last chord again if it stalls or is paused after it", async () => {
    const last = prepared.starts[prepared.starts.length - 1];
    const ringing = performance.track.end - TAIL_S / 2;
    for (const [time, what] of [[last + 0.1, "stall"], [ringing, "stall"], [ringing, "pause"]] as const) {
      const { engine, calls, player } = setUp();
      await player.play(prepared);
      engine.trackTime = time;
      if (what === "stall") (engine as TrackEngine).onTrack!("stalled");
      else player.pause(); // as the system does when another app wants the sound
      await player.resume();
      expect(player.status).toBe("stopped");
      expect(calls).toEqual([["play", 0, false], ["release", 3, 2]]);
    }
  });

  it("does not start if it was stopped while the audio was loading", async () => {
    const { calls, player } = setUp();
    const started = player.play(prepared);
    expect([player.active, player.status]).toEqual([true, "stopped"]);
    player.stop();
    expect(player.active).toBe(false);
    await started;
    expect(player.status).toBe("stopped");
    expect(calls).toEqual([["release", 3, 2]]);
  });

  it("knows the playing keys: those the keyboard acts on", () => {
    let press!: (e: unknown) => void;
    vi.stubGlobal("window", { addEventListener: (type: string, fn: typeof press) => type === "keydown" && (press = fn) });
    vi.stubGlobal("HTMLElement", class {});
    const violin = new Proxy({}, { get: () => () => {} });
    new Keyboard(new Player({ ...state }, violin as never), { liftFinger: () => {} } as Interactions);
    const original = { ...state };
    const keys: [string, string][] = [
      ..."1234567890".split("").map((k): [string, string] => [`Digit${k}`, k]),
      ..."abcdefghijklmnopqrstuvwxyz".split("").map((k): [string, string] => [`Key${k.toUpperCase()}`, k]),
      ...["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "PageUp", "PageDown", "Tab", "Enter", "F5"].map((k): [string, string] => [k, k]),
      ["Space", " "], ["Comma", ","], ["Period", "."], ["BracketLeft", "["], ["BracketRight", "]"], ["Semicolon", ";"], ["Quote", "'"],
      ["Backslash", "\\"], ["IntlBackslash", "\\"], ["Slash", "?"], ["Minus", "-"],
    ];
    for (const [code, key] of keys) {
      for (const ctrlKey of [false, true]) {
        let acted = false;
        const event = { code, key, ctrlKey, target: null, preventDefault: () => (acted = true) };
        press(event);
        expect([code, ctrlKey, isPlayingKey(event as unknown as KeyboardEvent)]).toEqual([code, ctrlKey, acted]);
      }
    }
    expect(isPlayingKey({ code: "Escape", key: "Escape", target: null } as unknown as KeyboardEvent)).toBe(true);
    Object.assign(state, original);
  });
});
