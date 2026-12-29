import { afterEach, expect, it, vi } from "vitest";
import { Engine } from "../src/audio/engine";
import { PEAK_CEILING } from "../src/audio/peakCatcher";
import { FS, playAutoBow } from "./autoBowDriver";

/**
 * Soft playing must be heard as soft. The engine builds its real graph on a
 * stand-in AudioContext, and strokes from the real player and violin go through
 * it, from where it leaves the body. The room is left out, 17 dB down, and so is the treble shelf.
 */
class FakeNode {
  to: FakeNode[] = [];
  curve: Float32Array | null = null;
  gain = { value: 1 };
  threshold = { value: -24 };
  knee = { value: 30 };
  ratio = { value: 12 };
  frequency = { value: 350 };
  attack = { value: 0.003 };
  release = { value: 0.25 };
  port = {};
  constructor(readonly kind: string) {}
  connect(n: FakeNode): void {
    this.to.push(n);
  }

  run(x: Float32Array): Float32Array {
    if (this.kind === "gain") return x.map((v) => v * this.gain.value);
    if (this.kind === "shaper") {
      const c = this.curve!;
      return x.map((v) => c[Math.round(((Math.min(1, Math.max(-1, v)) + 1) / 2) * (c.length - 1))]);
    }
    return this.kind === "compressor" ? this.compress(x) : x;
  }

  /** The Web Audio specification's compressor, make-up gain included, with a
   * plain attack and release and the 6 ms look-ahead browsers use. */
  private compress(x: Float32Array): Float32Array {
    const [threshold, knee, slope] = [this.threshold.value, this.knee.value, 1 - 1 / this.ratio.value];
    const reduction = (level: number): number => {
      const over = level - threshold;
      if (over <= 0) return 0;
      return over < knee ? (slope * over * over) / (2 * knee) : slope * (over - knee / 2);
    };
    const makeup = 0.6 * reduction(0);
    const up = 1 - Math.exp(-1 / (this.attack.value * FS));
    const down = 1 - Math.exp(-1 / (this.release.value * FS));
    const ahead = Math.round(0.006 * FS);
    let held = 0;
    return x.map((_, i) => {
      const want = reduction(20 * Math.log10(Math.abs(x[i]) + 1e-9));
      held += (want - held) * (want > held ? up : down);
      return (x[i - ahead] ?? 0) * 10 ** ((makeup - held) / 20);
    });
  }
}

let source: FakeNode;
let speakers: FakeNode;

async function buildGraph(): Promise<void> {
  speakers = new FakeNode("speakers");
  const make = (kind: string) => () => new FakeNode(kind);
  vi.stubGlobal("navigator", {});
  vi.stubGlobal("AudioWorkletNode", function () {
    return (source = new FakeNode("violin"));
  });
  vi.stubGlobal("window", {
    addEventListener: () => {},
    AudioContext: function () {
      return {
        sampleRate: FS,
        state: "running",
        destination: speakers,
        resume: () => Promise.resolve(),
        audioWorklet: { addModule: () => Promise.resolve() },
        createBuffer: (_: number, length: number) => ({ length, copyToChannel: () => {} }),
        createAnalyser: make("analyser"),
        createGain: make("gain"),
        createBiquadFilter: make("shelf"),
        createConvolver: make("convolver"),
        createDynamicsCompressor: make("compressor"),
        createWaveShaper: make("shaper"),
      };
    },
  });
  await new Engine().ensureStarted();
}

/** What reaches the speakers along the dry path, of what leaves the body. */
function heard(x: Float32Array): Float32Array {
  let node = source.to.find((n) => n.kind === "convolver")!.to[0];
  x = node.run(x);
  while (node !== speakers) {
    node = node.to.find((n) => n.kind !== "convolver")!;
    x = node.run(x);
  }
  return x;
}

const settled = (x: Float32Array): Float32Array => x.subarray(FS / 2);
const rmsDb = (x: Float32Array): number => 10 * Math.log10(settled(x).reduce((s, v) => s + v * v, 0) / settled(x).length);
const peak = (x: Float32Array): number => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);

afterEach(() => void vi.unstubAllGlobals());

it("keeps the difference between soft and loud bowing", async () => {
  await buildGraph();
  const usualPeaks: number[] = [];
  for (const string of [0, 1, 2, 3]) {
    // the app's default speed and pressure, half of both, and half as much again
    const [soft, usual, loud] = [0.5, 1, 1.5].map((k) => {
      const { audio } = playAutoBow({ string, speed: 0.22 * k, force: 0.45 * k, stop: 0.1091, seconds: 2 });
      const out = heard(audio);
      expect(peak(out)).toBeLessThanOrEqual(PEAK_CEILING);
      return { played: rmsDb(audio), heard: rmsDb(out), peak: peak(out) };
    });
    const range = loud.played - soft.played;
    expect(range).toBeGreaterThan(6);
    expect(loud.heard - soft.heard).toBeGreaterThan(range - 1.5);
    usualPeaks.push(usual.peak);
  }
  // not bought with a needlessly quiet instrument: single notes differ with the
  // body's resonances, but the strongest usual stroke should come near the limiter
  expect(Math.max(...usualPeaks)).toBeGreaterThan(0.7);
});
