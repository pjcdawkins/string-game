/**
 * What the tuner shows. The raw reading is fresh every frame, and hears the end of one
 * note in the start of the next, so in quick music it is unreadable and often wrong.
 * Only what has stayed put for a moment is shown, and nothing in between.
 */

/** How long a note must hold still before it is shown (s). */
export const SETTLE_S = 0.12;
/** A note that ends sooner than this only flashed up (s). */
export const BRIEF_S = 0.35;
/** A silence as long as this ends a quick passage (s). */
const REST_S = 0.5;
/** How far it may stray from its mean (semitones): room for a vibrato, but not a new note. */
const TOLERANCE = 0.6;
/** Shorter gaps and slips of the detector do not take a note away (s). */
const LAPSE_S = 0.05;
/** Time constant of the mean (s). */
const MEAN_S = 0.15;

const semitones = (freq: number): number => 12 * Math.log2(freq / 440);

/** A run of readings close to one pitch. */
interface Run {
  mean: number; // semitones from A440
  lasted: number;
}

function follow(run: Run | null, at: number, dt: number): Run | null {
  if (!run || Math.abs(at - run.mean) > TOLERANCE) return null;
  return { mean: run.mean + (at - run.mean) * (1 - Math.exp(-dt / MEAN_S)), lasted: run.lasted + dt };
}

export interface Reading {
  freq: number; // Hz; 0 if it is two notes, by name
  names: string | null;
}

export class Settled {
  private run: Run | null = null;
  private away = 0; // time since a reading belonged to the run
  private next: Run | null = null; // what those readings since may be the start of
  private names: string | null = null;
  private named = 0; // how long they have been those

  private wait = SETTLE_S;
  private lasted = 0; // the note there is, or was
  private silent = 0;

  /** Take a frame's reading (Hz, 0 for none), or the names of two held notes, and
   * return what to show, if anything. */
  update(freq: number, names: string | null, dt: number): Reading | null {
    this.named = names !== null && names === this.names ? this.named + dt : 0;
    this.names = names;
    this.measure(names === null ? freq : 0, dt);
    if (!this.longEnough(names === null ? (this.run?.lasted ?? 0) : this.named, dt)) return null;
    return names === null ? { freq: 440 * 2 ** (this.run!.mean / 12), names } : { freq: 0, names };
  }

  private measure(freq: number, dt: number): void {
    const at = freq > 0 ? semitones(freq) : null;
    const on = at === null ? null : follow(this.run, at, dt);
    if (on) {
      this.run = on;
      this.away = 0;
      this.next = null;
      return;
    }
    this.away += dt;
    this.next = at === null ? null : (follow(this.next, at, dt) ?? { mean: at, lasted: 0 });
    if (this.run && this.away <= LAPSE_S) return;
    this.run = this.next;
    this.next = null;
    this.away = 0;
  }

  /** Notes that would only flash up, one after another, are no better than none: after
   * one that did, the next must last longer, until one has or there is a rest. */
  private longEnough(lasted: number, dt: number): boolean {
    if (lasted < this.lasted && this.lasted >= SETTLE_S - 1e-6 && this.lasted < BRIEF_S) this.wait = BRIEF_S;
    this.silent = lasted > 0 ? 0 : this.silent + dt;
    if (lasted >= BRIEF_S || this.silent > REST_S) this.wait = SETTLE_S;
    this.lasted = lasted;
    return lasted >= this.wait - 1e-6;
  }
}
