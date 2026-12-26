/**
 * Small DSP building blocks shared by the string simulation.
 * Pure TypeScript, no Web Audio / DOM dependencies, so everything here
 * can be unit-tested in Node.
 */

/** State below this (-600 dB) counts as silence. A decaying recursion otherwise
 * ends up stuck on denormal numbers, which many CPUs compute several times more
 * slowly. The owners of these blocks flush once per metering period, not per
 * sample; the limit leaves ample room above float32's denormals (~1e-38). */
const NEGLIGIBLE = 1e-30;

/** `v`, or exactly 0 once it has decayed to nothing (see NEGLIGIBLE). */
export function flushed(v: number): number {
  return Math.abs(v) < NEGLIGIBLE ? 0 : v;
}

/**
 * A place `delay` samples back, between samples, for reading any number of delay lines there.
 * It interpolates with a cubic (Lagrange), which passes everything audible: a straight line takes up
 * to 0.3 dB off 4 kHz at every read, and as a short string is read more often, that dulled the
 * high strings most.
 */
export class Tap {
  whole = 1; // the nearest sample at least as far back
  // weights of that sample's neighbour before, itself, and the two after
  before = 0;
  at = 1;
  next = 0;
  after = 0;

  /** `delay` >= 1, fractional ok. */
  set(delay: number): this {
    const whole = Math.ceil(delay);
    const t = whole - delay;
    this.whole = whole;
    if (whole < 3) {
      // too short for the cubic: its newest sample is not written yet
      this.before = this.after = 0;
      this.at = 1 - t;
      this.next = t;
      return this;
    }
    const a = t + 1;
    const b = t - 1;
    const c = t - 2;
    this.before = (-t * b * c) / 6;
    this.at = (a * b * c) / 2;
    this.next = (-a * t * c) / 2;
    this.after = (a * t * b) / 6;
    return this;
  }
}

/** Ring-buffer delay line with a fractional read (Tap). */
export class DelayLine {
  private buf: Float32Array;
  private mask: number;
  private writeIdx = 0;
  private tap = new Tap();

  constructor(maxDelay: number) {
    // power-of-two size for cheap wrapping
    let size = 1;
    while (size < maxDelay + 4) size <<= 1;
    this.buf = new Float32Array(size);
    this.mask = size - 1;
  }

  /** Read the sample written `delay` steps ago (delay >= 1, fractional ok). */
  read(delay: number): number {
    return this.readAt(this.tap.set(delay));
  }

  /** The same at a tap already set, to share it between lines. */
  readAt(tap: Tap): number {
    const { buf, mask } = this;
    const i = this.writeIdx - tap.whole;
    return tap.before * buf[(i - 1) & mask] + tap.at * buf[i & mask] + tap.next * buf[(i + 1) & mask] + tap.after * buf[(i + 2) & mask];
  }

  write(x: number): void {
    this.buf[this.writeIdx & this.mask] = x;
    this.writeIdx++;
  }

  /**
   * Add `x` into the sample sitting `delay` steps back — the one `read(delay)`
   * would return. Used to load a travelling-wave initial condition along a
   * segment (a plucked string's released shape) rather than to inject a signal
   * at its input end. Adds rather than replaces, so a pluck lands on top of
   * whatever the string was already doing.
   */
  addAt(delay: number, x: number): void {
    this.buf[(this.writeIdx - delay) & this.mask] += x;
  }

  /** True if nothing but negligible samples is left. Stops at the first sample
   * that isn't, so asking a sounding line costs next to nothing. */
  isSilent(): boolean {
    for (let i = 0; i < this.buf.length; i++) {
      if (flushed(this.buf[i]) !== 0) return false;
    }
    return true;
  }

  clear(): void {
    this.buf.fill(0);
  }
}

/** One-pole lowpass used as the lossy bridge reflection filter, and for a string's own damping. */
export class OnePoleLP {
  private y1 = 0;
  a = 0.3; // 0 = no filtering, ->1 = darker
  gain = 1;

  process(x: number): number {
    this.y1 = (1 - this.a) * x + this.a * this.y1;
    return this.gain * this.y1;
  }

  /** Approximate phase delay in samples at low frequencies. */
  phaseDelay(): number {
    return this.a / (1 - this.a);
  }

  /** Lose the share `loss` w^2 of a wave of frequency w (radians a sample), for small w. */
  setLoss(loss: number): void {
    // what it takes is a / (1 - a)^2 w^2 / 2; this is the root below 1
    const k = 2 * loss;
    this.a = k > 0 ? 1 + (1 - Math.sqrt(1 + 4 * k)) / (2 * k) : 0;
  }

  /** Add `v` to a wave that has been passing through for ever. */
  addSteady(v: number): void {
    this.y1 += v;
  }

  clear(): void {
    this.y1 = 0;
  }
}

/** First-order allpass for string stiffness (dispersion). */
export class AllpassDispersion {
  private x1 = 0;
  private y1 = 0;
  c = 0; // coefficient in (-1, 1); 0 = bypass

  process(x: number): number {
    const y = this.c * x + this.x1 - this.c * this.y1;
    this.x1 = x;
    this.y1 = y;
    return y;
  }

  /** Group delay at DC in samples. */
  delayAtDC(): number {
    return (1 - this.c) / (1 + this.c);
  }

  clear(): void {
    this.x1 = 0;
    this.y1 = 0;
  }
}

/** RBJ constant-peak bandpass biquad, used for body resonances. */
export class BiquadBP {
  private x1 = 0;
  private x2 = 0;
  private y1 = 0;
  private y2 = 0;
  private b0 = 0;
  private b2 = 0;
  private a1 = 0;
  private a2 = 0;
  gain = 1;

  set(freq: number, q: number, gain: number, fs: number): void {
    this.gain = gain;
    const w0 = (2 * Math.PI * freq) / fs;
    const alpha = Math.sin(w0) / (2 * q);
    const a0 = 1 + alpha;
    this.b0 = alpha / a0;
    this.b2 = -alpha / a0;
    this.a1 = (-2 * Math.cos(w0)) / a0;
    this.a2 = (1 - alpha) / a0;
  }

  process(x: number): number {
    const y = this.b0 * x + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return this.gain * y;
  }

  flush(): void {
    if (flushed(this.y1) === 0 && flushed(this.y2) === 0) this.y1 = this.y2 = 0;
    // the input can still be loud (at Nyquist it cancels), so it is judged apart
    this.x1 = flushed(this.x1);
    this.x2 = flushed(this.x2);
  }

  clear(): void {
    this.x1 = this.x2 = this.y1 = this.y2 = 0;
  }
}

/** DC blocker. */
export class DCBlocker {
  private x1 = 0;
  private y1 = 0;

  process(x: number): number {
    const y = x - this.x1 + 0.995 * this.y1;
    this.x1 = x;
    this.y1 = y;
    return y;
  }

  flush(): void {
    this.y1 = flushed(this.y1); // x1 is just the last input: it may be steady
  }

  clear(): void {
    this.x1 = 0;
    this.y1 = 0;
  }
}

/**
 * Center-weighted moving average modelling a bow-hair ribbon's contact patch.
 * The friction at the bow responds to the string velocity averaged across the
 * hair, and a real ribbon presses hardest at its centre — so the weighting is a
 * triangular (Bartlett) profile, not a flat boxcar. A triangle is the
 * convolution of two rectangles, so it is realised here as two cascaded boxcars
 * and still costs O(1) per sample. Versus a flat window of the same span the
 * triangle has a much gentler high-frequency roll-off (no deep sinc notches),
 * so it averages slip timing to tame double-slip while keeping more of the
 * bright sul-ponticello partials.
 *
 * The single boxcar length is `halfLen` (L); the resulting triangular window
 * spans 2L-1 samples with an equivalent smoothing width of ~L. halfLen = 1 is a
 * pass-through — a mathematical point contact.
 */
export class RibbonAverager {
  private r1: Float64Array; // float64 so each running sum subtracts exactly what
  private r2: Float64Array; // it added (no float32 truncation drift over a stroke)
  private p1 = 0;
  private p2 = 0;
  private s1 = 0;
  private s2 = 0;
  private len = 1;
  private lastOut = 0; // last value returned, for a click-free length change

  constructor(maxHalfLen: number) {
    this.r1 = new Float64Array(Math.max(1, maxHalfLen));
    this.r2 = new Float64Array(Math.max(1, maxHalfLen));
  }

  /** Set the boxcar half-length L (triangular base spans 2L-1 samples). The
   * length changes as the player drags the Hair slider mid-stroke, so instead of
   * zeroing the running sums (which would make the output collapse toward 0 for
   * ~2L samples — an audible click) re-seed both stages with the last output:
   * the average stays continuous and simply relaxes into the new window. */
  setHalfLength(L: number): void {
    const clamped = Math.max(1, Math.min(this.r1.length, Math.floor(L)));
    if (clamped === this.len) return;
    this.len = clamped;
    const v = this.lastOut;
    this.r1.fill(v);
    this.r2.fill(v);
    this.s1 = v * clamped;
    this.s2 = v * clamped;
    this.p1 = this.p2 = 0;
  }

  process(x: number): number {
    const L = this.len;
    this.s1 += x - this.r1[this.p1];
    this.r1[this.p1] = x;
    if (++this.p1 >= L) this.p1 = 0;
    const a1 = this.s1 / L;
    this.s2 += a1 - this.r2[this.p2];
    this.r2[this.p2] = a1;
    if (++this.p2 >= L) this.p2 = 0;
    this.lastOut = this.s2 / L;
    return this.lastOut;
  }

  clear(): void {
    this.r1.fill(0);
    this.r2.fill(0);
    this.p1 = this.p2 = this.s1 = this.s2 = 0;
    this.lastOut = 0;
  }
}

/** Per-sample exponential smoother for control parameters. */
export class Smoother {
  value: number;
  private coeff: number;

  constructor(initial: number, timeConstantSamples: number) {
    this.value = initial;
    this.coeff = 1 - Math.exp(-1 / Math.max(1, timeConstantSamples));
  }

  setTimeConstant(samples: number): void {
    this.coeff = 1 - Math.exp(-1 / Math.max(1, samples));
  }

  tick(target: number): number {
    this.value += this.coeff * (target - this.value);
    return this.value;
  }

  jump(v: number): void {
    this.value = v;
  }

  flush(): void {
    this.value = flushed(this.value);
  }
}
