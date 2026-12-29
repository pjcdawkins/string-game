import { afterEach, describe, expect, it, vi } from "vitest";
import { playAutoBow, regimeAt } from "./autoBowDriver";
import { OUTPUTS, STRINGS_ONLY } from "../src/audio/dsp/body";
import { BODY_OF } from "../src/audio/dsp/bodyModes";
import { ViolinSim } from "../src/audio/dsp/ViolinSim";
import { detectPitch } from "../src/audio/pitch";
import { CONTROLS, packTrack } from "../src/audio/track";
import { CELLO_STRINGS, STRINGS } from "../src/instrument";
import { isPlayingKey } from "../src/input/keyboard";
import { BOW_HAIR } from "../src/player/player";
import { state } from "../src/state";

const FS = 48000;

afterEach(() => {
  state.instrument = "violin";
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("is tuned C2 G2 D3 A3, in pure fifths", () => {
  const f = CELLO_STRINGS.map((s) => s.spec.f0);
  expect(f[3]).toBe(220);
  for (let i = 0; i < 3; i++) expect(f[i + 1] / f[i]).toBeCloseTo(1.5, 10);
  // its top two are the octave below the violin's middle two
  expect(f[2]).toBeCloseTo(STRINGS[1].spec.f0 / 2, 10);
});

describe("under the automatic bow", () => {
  it.each([0, 1, 2, 3])("string %i locks onto the note in every stroke, open and stopped", (string) => {
    for (const stop of [0, 0.3326]) {
      const take = playAutoBow({ instrument: "cello", string, stop, speed: 0.22, seconds: 6.6 });
      for (let i = 0; i < 2; i++) {
        const [t0, t1] = [take.frames[take.strokes[i]].t, take.frames[take.strokes[i + 1]].t];
        for (const u of [0.25, 0.5, 0.75, 0.9]) {
          const heard = regimeAt(take.audio, t0 + u * (t1 - t0), take.f0);
          const where = `stop ${stop} stroke ${i} at ${u}`;
          expect(heard.regime, where).toBe("ok");
          expect(Math.abs(heard.cents), where).toBeLessThan(20);
        }
      }
    }
  });

  it("the open C speaks however flat the hair and whatever the bow's noise", () => {
    for (const hair of [BOW_HAIR.least, 0.5, 0.8, BOW_HAIR.most]) {
      for (let n = 0; n < 4; n++) {
        const take = playAutoBow({ instrument: "cello", string: 0, hair, speed: 0.22, seconds: 1.2 });
        for (const t of [0.5, 0.8, 1.1]) expect(regimeAt(take.audio, t, take.f0).regime, `hair ${hair}`).toBe("ok");
      }
    }
  });

  it("the C holds its note under a slow and heavy bow, at the usual amount of hair", () => {
    const { spec } = CELLO_STRINGS[0];
    for (const [force, speed] of [[0.65, 0.1], [0.9, 0.1], [1.2, 0.22]]) {
      const sim = new ViolinSim(FS, CELLO_STRINGS.map((s) => s.spec), 0, BODY_OF.cello);
      sim.bowOn = true;
      sim.bowPosition = 0.88;
      sim.bowForce = force;
      const out = new Float32Array(128 * 500);
      for (let i = 0; i < out.length; i += 128) {
        sim.bowVelocity = speed * Math.min(1, i / FS / 0.1);
        sim.process(out.subarray(i, i + 128));
      }
      const { regime, cents } = regimeAt(out, 1, spec.f0);
      expect(regime, `force ${force}`).toBe("ok");
      expect(Math.abs(cents), `force ${force}`).toBeLessThan(35);
    }
  });
});

it("the tuner reads every open string, down to the C", () => {
  CELLO_STRINGS.forEach(({ spec }, k) => {
    const v = new ViolinSim(FS, CELLO_STRINGS.map((s) => s.spec), k, BODY_OF.cello);
    v.pluck(0.5, 0.16);
    const out = new Float32Array(FS / 2);
    v.process(out);
    for (let at = 4800; at < 19200; at += 2400) {
      const analyser = { getFloatTimeDomainData: (b: Float32Array) => b.set(out.subarray(at, at + b.length)) };
      expect(Math.abs(detectPitch(analyser as unknown as AnalyserNode, FS) / spec.f0 - 1)).toBeLessThan(0.02);
    }
  });
});

it("C is a playing key on the cello, and E is not", () => {
  vi.stubGlobal("HTMLElement", class {});
  const plays = (key: string): boolean => isPlayingKey({ key, code: `Key${key.toUpperCase()}`, target: null } as KeyboardEvent);
  expect([plays("c"), plays("e")]).toEqual([false, true]);
  state.instrument = "cello";
  expect([plays("c"), plays("e")]).toEqual([true, false]);
});

describe("in the worklet", () => {
  type Sim = { bowOn: boolean; fingerOn: boolean; stringAmplitudes(): number[]; strings: { getSpec(): { f0: number } }[] };
  type Processor = { port: { onmessage(e: unknown): void }; sim: Sim; process(i: unknown, o: Float32Array[][], p: unknown): boolean };
  const worklet = async (options?: unknown) => {
    let Made!: new (o?: unknown) => Processor;
    vi.resetModules();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.stubGlobal("sampleRate", FS);
    vi.stubGlobal("currentTime", 0);
    vi.stubGlobal("AudioWorkletProcessor", class { port = { postMessage: () => {} }; });
    vi.stubGlobal("registerProcessor", (_: string, ctor: typeof Made) => (Made = ctor));
    await import("../src/audio/processor.worklet");
    const p = new Made(options);
    const live = Object.fromEntries(CONTROLS.map((c) => [c.name, Float32Array.of(c.defaultValue)]));
    return {
      live,
      fingerOn: (): boolean => p.sim.fingerOn,
      bowOn: (): boolean => p.sim.bowOn,
      levels: (): number[] => [...p.sim.stringAmplitudes()],
      send: (data: unknown): void => p.port.onmessage({ data }),
      lowest: (): number => p.sim.strings[0].getSpec().f0,
      run: (blocks: number): number[] =>
        Array.from({ length: blocks }, () => {
          // an output for each instrument, turned down until the body (STRINGS_ONLY)
          const outputs = OUTPUTS.map(() => [new Float32Array(128)]);
          p.process([], outputs, live);
          return Math.max(...outputs.flatMap(([out]) => [...out].map(Math.abs))) / STRINGS_ONLY.dry;
        }),
    };
  };
  const pluck = { type: "pluck", position: 0.85, force: 1, contactWidth: 0.1, angle: 0.5 };
  const [C, G] = [CELLO_STRINGS[0].spec.f0, STRINGS[0].spec.f0];

  it("starts with the instrument chosen before the sound was ready", async () => {
    expect((await worklet({ processorOptions: { instrument: "cello" } })).lowest()).toBe(C);
    expect((await worklet()).lowest()).toBe(G);
  });

  it("fades out the instrument put down, which is silent when taken up again", async () => {
    const { send, run, lowest } = await worklet();
    send(pluck);
    const before = Math.max(...run(100).slice(-10));
    send({ type: "instrument", name: "cello" });
    expect(lowest()).toBe(C);
    const after = run(20);
    expect(after[0]).toBeGreaterThan(before / 10);
    expect(after.slice(8)).toEqual(Array(12).fill(0));
    send({ type: "instrument", name: "violin" });
    expect(Math.max(...run(20))).toBe(0);
  });

  it("plays a cello piece on the cello, then gives the violin back", async () => {
    const { send, run, lowest } = await worklet();
    const track = { instrument: "cello" as const, controls: [], strings: [], plucks: [], end: 10 };
    send({ type: "play", id: 1, track: packTrack(track), from: 0, jump: false });
    run(4);
    expect(lowest()).toBe(C);
    send({ type: "release" });
    expect(lowest()).toBe(G);
  });

  it("takes up another instrument while a piece that was stopped in a jump fades out", async () => {
    const { send, run, lowest } = await worklet({ processorOptions: { instrument: "cello" } });
    const track = { instrument: "cello" as const, controls: [], strings: [], plucks: [], end: 10 };
    send({ type: "play", id: 1, track: packTrack(track), from: 0, jump: false });
    run(4);
    send({ type: "play", id: 2, track: packTrack(track), from: 5, jump: true });
    run(3);
    send({ type: "release" });
    send({ type: "instrument", name: "violin" });
    expect(lowest()).toBe(G);
    run(20);
    send(pluck);
    expect(Math.max(...run(20))).toBeGreaterThan(0.05);
  });

  // the second is just over, but its strings are not at rest yet
  it.each([
    ["release", 4],
    ["play", 4],
    ["release", 8],
    ["play", 8],
  ])("goes on with a fade when a %s changes the instrument %i blocks into it", async (how, blocks) => {
    const track = { instrument: "cello" as const, controls: [], strings: [], plucks: [], end: 10 };
    const fade = async (change: boolean): Promise<number[]> => {
      const { send, run } = await worklet({ processorOptions: { instrument: "cello" } });
      send(pluck);
      run(50);
      send({ type: "play", id: 1, track: packTrack(track), from: 0, jump: true });
      run(blocks);
      if (how === "release") {
        send({ type: "release" });
        if (change) send({ type: "instrument", name: "violin" });
      } else {
        send({ type: "play", id: 2, track: packTrack({ ...track, instrument: change ? "violin" : "cello" }), from: 0, jump: true });
      }
      return run(4);
    };
    const [same, changed] = [await fade(false), await fade(true)];
    if (blocks < 8) expect(same[0]).toBeGreaterThan(0.01);
    else expect(Math.max(...same)).toBe(0);
    changed.forEach((level, i) => expect(level).toBeCloseTo(same[i], 3));
  });

  it("lets a pluck ring that takes over during a jump", async () => {
    const { send, run } = await worklet({ processorOptions: { instrument: "cello" } });
    const track = { instrument: "cello" as const, controls: [], strings: [], plucks: [], end: 10 };
    send({ type: "play", id: 1, track: packTrack(track), from: 0, jump: false });
    run(4);
    send({ type: "play", id: 2, track: packTrack(track), from: 5, jump: true });
    run(3);
    send({ type: "release" });
    send(pluck);
    expect(Math.max(...run(40).slice(-10))).toBeGreaterThan(0.05);
  });

  it("keeps plucks on several strings that take over during a jump", async () => {
    const played = async (duringJump: boolean): Promise<number[]> => {
      const { send, run, levels } = await worklet({ processorOptions: { instrument: "cello" } });
      const track = { instrument: "cello" as const, controls: [], strings: [], plucks: [], end: 10 };
      if (duringJump) {
        send({ type: "play", id: 1, track: packTrack(track), from: 0, jump: false });
        run(4);
        send({ type: "play", id: 2, track: packTrack(track), from: 5, jump: true });
        run(3);
        send({ type: "release" });
      }
      for (const index of [0, 3]) {
        send({ type: "selectString", index });
        send(pluck);
      }
      send({ type: "selectString", index: 1 });
      run(duringJump ? 25 : 20); // 5 blocks of the fade are left
      return levels();
    };
    const [plain, late] = [await played(false), await played(true)];
    expect(Math.min(plain[0], plain[3])).toBeGreaterThan(3 * plain[1]);
    late.forEach((level, i) => expect(level).toBeCloseTo(plain[i], 3));
  });

  it("bows the user's string, not the piece's, when the bow takes over during a jump", async () => {
    const { send, run, live, bowOn, fingerOn, levels } = await worklet({ processorOptions: { instrument: "cello" } });
    const track = { instrument: "cello" as const, controls: [], strings: [{ time: 0, index: 3 }], plucks: [], end: 10 };
    send({ type: "play", id: 1, track: packTrack(track), from: 0, jump: false });
    run(4);
    send({ type: "play", id: 2, track: packTrack(track), from: 5, jump: true });
    run(3);
    send({ type: "release" });
    send({ type: "selectString", index: 0 });
    for (const [name, value] of Object.entries({ bowOn: 1, bowVelocity: 0.22, bowForce: 0.45, fingerOn: 1 })) live[name][0] = value;
    run(4);
    expect([bowOn(), fingerOn()]).toEqual([false, false]);
    run(2);
    expect([bowOn(), fingerOn()]).toEqual([true, true]);
    run(150);
    expect(levels()[0]).toBeGreaterThan(3 * levels()[3]);
  });

  it("has the user's finger down at once on an instrument taken up in a fade", async () => {
    const { send, run, live, fingerOn } = await worklet({ processorOptions: { instrument: "cello" } });
    const track = { instrument: "cello" as const, controls: [], strings: [], plucks: [], end: 10 };
    live.fingerOn[0] = 1;
    send({ type: "play", id: 1, track: packTrack(track), from: 0, jump: false });
    run(4);
    send({ type: "play", id: 2, track: packTrack(track), from: 5, jump: true });
    run(3);
    send({ type: "release" });
    send({ type: "instrument", name: "violin" });
    expect(fingerOn()).toBe(true);
  });

  it("plays a violin piece on the violin, then gives the cello back", async () => {
    const { send, run, lowest } = await worklet({ processorOptions: { instrument: "cello" } });
    const track = { controls: [], strings: [], plucks: [], end: 10 };
    send({ type: "play", id: 1, track: packTrack(track), from: 0, jump: false });
    run(4);
    expect(lowest()).toBe(G);
    send({ type: "play", id: 2, track: packTrack(track), from: 5, jump: true });
    run(3);
    send({ type: "release" }); // in the middle of a jump
    expect(lowest()).toBe(C);
    run(20);
    send(pluck);
    expect(Math.max(...run(20))).toBeGreaterThan(0.05);
  });
});
