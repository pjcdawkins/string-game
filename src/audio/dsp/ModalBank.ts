import type { BodyMode } from "./bodyModes";

/** Below this a mode is inaudible by hundreds of dB; see flush(). */
const FLUSH = 1e-30;

/**
 * Many resonances in parallel, driven by one input: the sum of BiquadBP
 * sections (RBJ constant-peak bandpass), laid out for speed. All sections share
 * the numerator x[n] - x[n-2], so a mode costs three multiplies, and the state
 * lives in flat typed arrays instead of one object per mode.
 *
 * The RBJ bandpass is the bilinear transform of g / (1 + jQ(f/f0 - f0/f)), which
 * is positive real for g > 0 — a property the bilinear transform preserves. So
 * a bank with positive gains is a passive admittance in discrete time too.
 */
export class ModalBank {
  /** instantaneous gain: how much of x[n] appears in this sample's output */
  readonly direct: number;

  private n: number;
  private b: Float64Array;
  private a1: Float64Array;
  private a2: Float64Array;
  private y1: Float64Array;
  private y2: Float64Array;
  private x1 = 0;
  private x2 = 0;

  constructor(modes: readonly BodyMode[], sampleRate: number, gain = 1) {
    const usable = modes.filter(([f]) => f < 0.45 * sampleRate);
    this.n = usable.length;
    this.b = new Float64Array(this.n);
    this.a1 = new Float64Array(this.n);
    this.a2 = new Float64Array(this.n);
    this.y1 = new Float64Array(this.n);
    this.y2 = new Float64Array(this.n);
    let direct = 0;
    usable.forEach(([f, q, g], i) => {
      const w0 = (2 * Math.PI * f) / sampleRate;
      const alpha = Math.sin(w0) / (2 * q);
      const a0 = 1 + alpha;
      this.b[i] = (gain * g * alpha) / a0;
      this.a1[i] = (-2 * Math.cos(w0)) / a0;
      this.a2[i] = (1 - alpha) / a0;
      direct += this.b[i];
    });
    this.direct = direct;
  }

  process(input: number): number {
    // a decaying source (the DC blocker, for one) sits on the smallest denormal
    // for good: cut it off here, or it would keep the whole bank there with it
    const x = input < FLUSH && input > -FLUSH ? 0 : input;
    const { n, b, a1, a2, y1, y2 } = this;
    const d = x - this.x2;
    this.x2 = this.x1;
    this.x1 = x;
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const p = y1[i];
      const y = b[i] * d - a1[i] * p - a2[i] * y2[i];
      y2[i] = p;
      y1[i] = y;
      sum += y;
    }
    return sum;
  }

  /** The next output if the next input were 0. The full output is this plus
   * `direct` times the input, which lets a junction solve for both at once. */
  memory(): number {
    const { n, b, a1, a2, y1, y2 } = this;
    let sum = 0;
    for (let i = 0; i < n; i++) sum -= b[i] * this.x2 + a1[i] * y1[i] + a2[i] * y2[i];
    return sum;
  }

  /** Zero modes that have died away. A ringing filter fed silence decays into
   * denormal numbers, which are many times slower to compute on some CPUs. Call
   * now and then (once a metering block), not per sample. */
  flush(): void {
    const { n, y1, y2 } = this;
    for (let i = 0; i < n; i++) {
      if (Math.abs(y1[i]) < FLUSH && Math.abs(y2[i]) < FLUSH) y1[i] = y2[i] = 0;
    }
    if (Math.abs(this.x1) < FLUSH) this.x1 = 0;
    if (Math.abs(this.x2) < FLUSH) this.x2 = 0;
  }

  clear(): void {
    this.y1.fill(0);
    this.y2.fill(0);
    this.x1 = this.x2 = 0;
  }
}
