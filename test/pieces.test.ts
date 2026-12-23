import { afterEach, describe, expect, it, vi } from "vitest";
import { CONTROLS, TrackReader, packTrack } from "../src/audio/track";
import type { Track } from "../src/audio/track";
import { FINGER_RADIUS } from "../src/instrument";
import { Keyboard, isPlayingKey } from "../src/input/keyboard";
import type { Interactions } from "../src/input/interactions";
import { LEAD_S, TAIL_S } from "../src/pieces/perform";
import { PiecePlayer } from "../src/pieces/piecePlayer";
import type { TrackEngine } from "../src/pieces/piecePlayer";
import { pieceLength, pieces, preparePiece, readPiece } from "../src/pieces/catalog";
import { Player } from "../src/player/player";
import { planPerformance } from "../recording/plan";
import { state } from "../src/state";

vi.mock("../src/audio/engine", () => ({ engine: { ensureStarted: () => Promise.resolve() } }));
afterEach(() => vi.unstubAllGlobals());

const corrente = pieces.find((p) => p.title === "Corrente")!;
const sarabanda = pieces.find((p) => p.title === "Sarabanda")!;
const RATE = 48000 / 128;

describe("the catalog", () => {
  it("lists the scores by their headers, without the test sheet", () => {
    expect(pieces.map((p) => p.title)).toEqual(["Allemanda", "Corrente", "Sarabanda", "Giga", "Allegro assai"]);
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
    expect(preparePiece(piece).strokes).toEqual([LEAD_S]);
  });
});

describe("the performer", () => {
  it("puts every planned note on the violin at its time", () => {
    for (const piece of [corrente, sarabanda]) {
      const { track, maxDrift, outOfBow } = preparePiece(piece);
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
        if (n.stop) expect(at[0]).toBeCloseTo(n.stop - FINGER_RADIUS, 5);
        expect(controls.bowOn[0]).toBe(1);
      }
      goTo(track.end - 1);
      expect(controls.bowOn[0]).toBe(0);
      expect(maxDrift).toBeLessThan(0.02);
      expect(outOfBow).toBe(0);
    }
  });

  it("neither follows nor touches the user's settings", () => {
    const plain = JSON.stringify(preparePiece(corrente));
    const mine = { tool: "pick", leftMode: "touch", bowForce: 1.1, bowHairWidth: 0.05, autoBowSpeed: 0.5, stringIdx: 0, fingerOn: true, fingerPos: 0.2 } as const;
    const original = { ...state };
    Object.assign(state, mine);
    const again = JSON.stringify(preparePiece(corrente));
    expect(state).toMatchObject(mine);
    Object.assign(state, original);
    expect(again).toBe(plain);
  });
});

describe("a track in the worklet", () => {
  it("can be joined anywhere, with the controls and string of that moment", () => {
    const { track, strokes } = preparePiece(sarabanda);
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

  it("plays in place of the live controls, and gives them back", async () => {
    type Processor = { port: { onmessage(e: unknown): void }; process(i: unknown, o: Float32Array[][], p: unknown): boolean; sim: Record<string, unknown> };
    let Made!: new () => Processor;
    const posted: { type: string }[] = [];
    vi.stubGlobal("sampleRate", 48000);
    vi.stubGlobal("currentTime", 7);
    vi.stubGlobal("AudioWorkletProcessor", class { port = { postMessage: (m: { type: string }) => posted.push(m) }; });
    vi.stubGlobal("registerProcessor", (_: string, ctor: typeof Made) => (Made = ctor));
    await import("../src/audio/processor.worklet");
    const p = new Made();
    const send = (data: unknown): void => p.port.onmessage({ data });
    const live = Object.fromEntries(CONTROLS.map((c) => [c.name, Float32Array.of(c.defaultValue)]));
    live.bowForce[0] = 0.75;
    const block = (): boolean => p.process([], [[new Float32Array(128)]], live);
    const track: Track = {
      controls: [
        { time: 0, name: "bowForce", value: 0.5 },
        { time: 0, name: "bowOn", value: 1 },
        { time: 2 / RATE, name: "bowForce", value: 0.25 },
      ],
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
    send({ type: "release" });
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
      playTrack: (_: Track, from: number) => {
        calls.push(["play", from]);
        engine.trackTime = from;
      },
      pauseTrack: () => void calls.push(["pause"]),
      releaseTrack: (string: number) => void calls.push(["release", string]),
    };
    const heard: string[] = [];
    return { engine, calls, heard, player: new PiecePlayer(engine, () => 3, (s) => heard.push(s)) };
  };
  const performance = preparePiece(corrente);

  it("shows the hands of the moment, and hands back at the end", async () => {
    const { engine, calls, heard, player } = setUp();
    expect(player.update()).toBeNull();
    await player.play(performance);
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
    expect(calls).toEqual([["play", 0], ["release", 3]]);
    expect(heard).toEqual(["playing", "stopped"]);
  });

  it("goes on after a pause from the start of the bow stroke", async () => {
    const { engine, calls, player } = setUp();
    await player.play(performance);
    const [stroke, next] = performance.strokes.slice(20);
    engine.trackTime = (stroke + next) / 2;
    player.pause();
    expect(player.update()?.player.bowing).toBe(false);
    await player.resume();
    expect(calls).toEqual([["play", 0], ["pause"], ["play", stroke]]);
  });

  it("does not start if it was stopped while the audio was loading", async () => {
    const { calls, player } = setUp();
    const started = player.play(performance);
    player.stop();
    await started;
    expect(player.status).toBe("stopped");
    expect(calls).toEqual([["release", 3]]);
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
