import { afterEach, expect, it, vi } from "vitest";
import { NowPlaying, quietWav } from "../src/pieces/nowPlaying";

afterEach(() => vi.unstubAllGlobals());

function setUp() {
  const on: Record<string, () => void> = {};
  const audio = {
    paused: true, src: "",
    addEventListener: (type: string, f: () => void) => (on[type] = f),
    play: () => ((audio.paused = false), Promise.resolve()),
    pause: () => void (audio.paused = true),
    removeAttribute: () => (audio.src = ""),
    load: () => {},
  };
  vi.stubGlobal("Audio", function () {
    return audio;
  });
  vi.stubGlobal("navigator", { mediaSession: { setActionHandler: () => {} } }); // and no MediaMetadata
  const calls: string[] = [];
  const media = new NowPlaying();
  media.connect({ play: () => calls.push("play"), pause: () => calls.push("pause"), stop: () => {}, seek: () => {} });
  return { on, audio, calls, media };
}

it("follows the system when it pauses the sound and starts it again, but not itself", () => {
  const { on, audio, calls, media } = setUp();
  media.start({ title: "Giga" });
  on.play();
  media.pause();
  on.pause();
  expect(calls).toEqual([]);
  media.start({ title: "Giga" });
  audio.pause(); // a phone call
  on.pause();
  media.pause(); // as the player does then
  void audio.play();
  on.play();
  expect(calls).toEqual(["pause", "play"]);
});

it("makes a sound that is long enough to count as media", () => {
  const view = new DataView(quietWav());
  expect(view.getUint32(40, true) / view.getUint32(28, true)).toBeGreaterThan(5);
  expect(view.byteLength).toBe(44 + view.getUint32(40, true));
});
