/**
 * How loud a bowed note comes out, as its player hears it: by ear, the violinist knows which
 * notes bloom and which are dull, and shares out the bow accordingly.
 */
import { BODY_OF } from "../src/audio/dsp/bodyModes";
import type { BodyModel } from "../src/audio/dsp/bodyModes";
import { STRINGS_OF } from "../src/instrument";
import type { InstrumentName } from "../src/instrument";

/** What the body makes of a force at the bridge of this frequency: the gain of its resonances together. */
function bodyGain({ modes, dry, gain }: BodyModel, freq: number): number {
  let re = dry;
  let im = 0;
  for (const [f, q, g] of modes) {
    const a = freq / (f * q);
    const b = 1 - (freq / f) ** 2;
    const size = (gain * g * a) / (a * a + b * b);
    re += size * a;
    im += size * b;
  }
  return Math.hypot(re, im);
}

/** How much of each pitch is heard, as a gain, of what is music and not a whisper: broadcast loudness (ITU-R BS.1770, the K curve), which is level down to some 100 Hz and a little more in the treble.
 * The A curve is for faint sounds, and has a cello's low notes hardly count. */
function earGain(freq: number): number {
  const second = (x: number, q: number): number => (x * x) / Math.hypot(1 - x * x, x / q);
  const low = second(freq / 38.1, 0.5);
  const s = (freq / 1682) ** 2;
  const high = (1 + 1.585 * s) / (1 + s);
  return low * high * roomGain(freq);
}
/** The app's own shelf (HEARD in engine.ts). */
const roomGain = (freq: number): number => (1 + 0.668 * (freq / 2500) ** 2) / (1 + (freq / 2500) ** 2);

/** A short string under a bow as wide as that does not swing so ideally: from so many Hz up a note comes out softer by this much (dB) for each octave. Measured on every string of the violin; a cello hardly gets there. */
export const SHORT = { from: 850, perOctave: 5.7 };

/** One partial of a note, as it reaches the listener: its pitch (Hz), and its power, by level alone (`plain`) and at the inner ear. */
interface Partial {
  freq: number;
  plain: number;
  inner: number;
}

/** What the outer and middle ear let through (dB): less and less below 1 kHz, and a little more around 3. */
const middleEar = (freq: number): number => Math.min(0, 2 * Math.log2(freq / 1000)) + 2.5 * Math.exp(-(Math.log2(freq / 3000) ** 2) / 0.5);

/** In its ideal motion the force of a bowed string on the bridge is a sawtooth, in proportion to the string's weight and to the bow's speed over its distance from the bridge. */
function partialsOf(instrument: InstrumentName, string: number, freq: number, contact: number): Partial[] {
  const { f0, impedance = 1 } = STRINGS_OF[instrument][string].spec;
  const share = ((1 - contact) * freq) / f0; // of the string that sounds
  const short = 10 ** ((-SHORT.perOctave * Math.max(0, Math.log2(freq / SHORT.from))) / 10);
  return Array.from({ length: Math.ceil(TOP_HZ / freq) - 1 }, (_, i) => {
    const f = (i + 1) * freq;
    const power = ((bodyGain(BODY_OF[instrument], f) * impedance) / ((i + 1) * share)) ** 2 * short;
    return { freq: f, plain: power * earGain(f) ** 2, inner: power * roomGain(f) ** 2 * 10 ** (middleEar(f) / 10) };
  });
}
const TOP_HZ = 8000;

/** The ear's filters, as Moore and Glasberg have them: two to each step of their scale, each with how steeply it falls off. */
const FILTERS = Array.from({ length: 64 }, (_, i) => {
  const freq = (10 ** ((2 + i / 2) / 21.366) - 1) / 0.004368;
  return { freq, slope: (4 * freq) / (24.7 * ((4.37 * freq) / 1000 + 1)) };
});
/** Each of them answers in so weak a proportion to what it gets (a power), down to this share of the strongest. */
const ANSWERS = { power: 0.2, least: 1e-5 };

/** How loud these partials sound together: what each filter makes of them, added up. So many weak ones, spread out, count for more than their power. In dB of bow: 6 for twice the speed. */
function loudness(partials: Partial[]): number {
  const excited = FILTERS.map(({ freq, slope }) =>
    partials.reduce((sum, p) => {
      const off = slope * Math.abs(p.freq / freq - 1);
      return sum + p.inner * (1 + off) * Math.exp(-off);
    }, 0)
  );
  const least = Math.max(...excited) * ANSWERS.least;
  const answers = excited.reduce((sum, x) => sum + (x + least) ** ANSWERS.power - least ** ANSWERS.power, 0);
  return (10 / ANSWERS.power) * Math.log10(answers);
}
const plainLevel = (partials: Partial[]): number => 10 * Math.log10(partials.reduce((sum, p) => sum + p.plain, 0));

/**
 * A note with a weak fundamental and strong partials above it is bright, and sounds louder than its level says: a cello's B3, a violin's B4. By level alone the player took them for
 * dull and gave them more bow, and they blurted. So much (a share) of the difference counts; with all of it, it was further from what is heard of the violin's open A. What it comes to
 * from the low strings to the high ones is left out: that is the instrument's own voice, and nothing to even out.
 */
const BRIGHT = 0.7;
const registers = new Map<InstrumentName, { at: number; slope: number }>();
function register(instrument: InstrumentName): { at: number; slope: number } {
  const known = registers.get(instrument);
  if (known) return known;
  const all = STRINGS_OF[instrument].flatMap(({ spec }, string) =>
    Array.from({ length: 10 }, (_, semitones) => {
      const freq = spec.f0 * 2 ** (semitones / 12);
      const partials = partialsOf(instrument, string, freq, 0);
      return { x: Math.log2(freq), y: loudness(partials) - plainLevel(partials) };
    })
  );
  const [mx, my] = [all.reduce((sum, p) => sum + p.x, 0) / all.length, all.reduce((sum, p) => sum + p.y, 0) / all.length];
  const slope = all.reduce((sum, p) => sum + (p.x - mx) * (p.y - my), 0) / all.reduce((sum, p) => sum + (p.x - mx) ** 2, 0);
  const found = { at: my - slope * mx, slope };
  registers.set(instrument, found);
  return found;
}

const heard = new Map<string, number>(); // the same few notes come again and again

/** How loud notes sound together (dB, only good for comparing), each on its string, bowed at a given speed at `contact` (a fraction from the nut). */
export function levelOf(instrument: InstrumentName, notes: { string: number; freq: number }[], contact: number): number {
  // the distance from the bridge only scales it
  const key = `${instrument} ${notes.map((n) => `${n.string} ${n.freq}`).join(" ")}`;
  let level = heard.get(key);
  if (level === undefined) {
    const partials = notes.flatMap((n) => partialsOf(instrument, n.string, n.freq, 0));
    const plain = plainLevel(partials);
    const { at, slope } = register(instrument);
    const pitch = notes.reduce((sum, n) => sum + Math.log2(n.freq), 0) / notes.length;
    level = plain + BRIGHT * (loudness(partials) - plain - at - slope * pitch);
    heard.set(key, level);
  }
  return level - 20 * Math.log10(1 - contact);
}

/** The same for one note. */
export const noteLevel = (instrument: InstrumentName, string: number, freq: number, contact: number): number => levelOf(instrument, [{ string, freq }], contact);
