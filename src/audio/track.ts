/**
 * A track: everything a performance does to the instrument, with the time of each
 * change. It is worked out beforehand (pieces/perform.ts) and handed to the audio
 * worklet in one go, so that the notes keep time however busy the page is.
 */
import type { InstrumentName } from "../instrument";

/** The instrument's continuous controls, as the worklet's parameters. */
export const CONTROLS = [
  { name: "bowOn", defaultValue: 0, minValue: 0, maxValue: 1, automationRate: "k-rate" },
  { name: "bowVelocity", defaultValue: 0, minValue: -1, maxValue: 1, automationRate: "k-rate" },
  // room for the hardest string crossing, on two strings: full pressure, fastest bow (3.65 each)
  { name: "bowForce", defaultValue: 0.3, minValue: 0, maxValue: 8, automationRate: "k-rate" },
  { name: "bowPosition", defaultValue: 0.88, minValue: 0, maxValue: 1, automationRate: "k-rate" },
  { name: "bowTilt", defaultValue: 0, minValue: 0, maxValue: 1, automationRate: "k-rate" },
  { name: "bowHairWidth", defaultValue: 0, minValue: 0, maxValue: 0.2, automationRate: "k-rate" },
  { name: "fingerOn", defaultValue: 0, minValue: 0, maxValue: 1, automationRate: "k-rate" },
  { name: "fingerPosition", defaultValue: 0.3, minValue: -0.1, maxValue: 1, automationRate: "k-rate" },
  { name: "fingerPressure", defaultValue: 0, minValue: 0, maxValue: 1, automationRate: "k-rate" },
  // a double stop's other string: its finger, and its part of the bow's weight
  { name: "secondFingerOn", defaultValue: 0, minValue: 0, maxValue: 1, automationRate: "k-rate" },
  { name: "secondFingerPosition", defaultValue: 0.3, minValue: -0.1, maxValue: 1, automationRate: "k-rate" },
  { name: "secondFingerPressure", defaultValue: 0, minValue: 0, maxValue: 1, automationRate: "k-rate" },
  { name: "bowShare", defaultValue: 0.5, minValue: 0, maxValue: 1, automationRate: "k-rate" },
  // the strings whose finger stays down when the bow leaves them: 1 for the lowest, 2, 4, 8, added up
  { name: "keptFingers", defaultValue: 0, minValue: 0, maxValue: 15, automationRate: "k-rate" },
] as const;
export type ControlName = (typeof CONTROLS)[number]["name"];
export type ControlValues = Record<ControlName, Float32Array>;

export const controlDefaults = (): ControlValues =>
  Object.fromEntries(CONTROLS.map((c) => [c.name, Float32Array.of(c.defaultValue)])) as ControlValues;

/** Turns the player's calls into control values, for the engine and for a track alike. */
export function controlSetters(set: (name: ControlName, value: number) => void) {
  return {
    setBow(on: boolean, velocity: number, force: number, position: number, share?: number): void {
      set("bowOn", on ? 1 : 0);
      set("bowVelocity", velocity);
      set("bowForce", force);
      set("bowPosition", position);
      if (share !== undefined) set("bowShare", share);
    },
    setBowOn(on: boolean): void {
      set("bowOn", on ? 1 : 0);
    },
    setBowHairWidth(width: number): void {
      set("bowHairWidth", width);
    },
    setFinger(on: boolean, position: number, pressure: number): void {
      set("fingerOn", on ? 1 : 0);
      set("fingerPosition", position);
      set("fingerPressure", pressure);
    },
    setSecondFinger(on: boolean, position: number, pressure: number): void {
      set("secondFingerOn", on ? 1 : 0);
      set("secondFingerPosition", position);
      set("secondFingerPressure", pressure);
    },
    keepFingers(strings: number[]): void {
      set("keptFingers", strings.reduce((sum, s) => sum | (1 << s), 0));
    },
  };
}

/** Times are in seconds from the start of the track, in order. */
export interface Track {
  /** What it is played on; a violin if it does not say. */
  instrument?: InstrumentName;
  controls: { time: number; name: ControlName; value: number }[];
  /** The string, or two, under the bow. */
  strings: { time: number; index: number; second?: number }[];
  /** The string is let go, at its time's controls. */
  plucks: Pluck[];
  end: number;
}

export interface Pluck {
  time: number;
  position: number; // of the bow
  at?: number; // where the string is plucked, if not there
  force: number;
  contactWidth: number;
  angle: number;
}

/** A track as it is sent to the worklet. */
export interface PackedTrack {
  instrument: InstrumentName;
  times: Float64Array;
  names: Uint8Array; // indices into CONTROLS
  values: Float32Array;
  strings: Track["strings"];
  plucks: Pluck[];
  end: number;
}

export function packTrack({ instrument = "violin", controls, strings, plucks, end }: Track): PackedTrack {
  const index = new Map(CONTROLS.map(({ name }, i) => [name as string, i]));
  return {
    instrument,
    times: Float64Array.from(controls, (c) => c.time),
    names: Uint8Array.from(controls, (c) => index.get(c.name)!),
    values: Float32Array.from(controls, (c) => c.value),
    strings,
    plucks,
    end,
  };
}

/** Reads a track one audio block at a time, starting anywhere in it. */
export class TrackReader {
  /** The controls as they are now, in the form the worklet's parameters have. */
  readonly controls = controlDefaults();
  private readonly values = CONTROLS.map((c) => this.controls[c.name]);
  private block: number;
  private nextControl = 0;
  private nextString = 0;
  private nextPluck = 0;

  constructor(
    readonly track: PackedTrack,
    from: number,
    private readonly blocksPerSecond: number
  ) {
    this.block = this.blockAt(from);
    // of the strings already played, only the last matters
    while (this.due(track.strings[this.nextString + 1]?.time)) this.nextString++;
    while (this.nextPluck < track.plucks.length && this.blockAt(track.plucks[this.nextPluck].time) < this.block) this.nextPluck++;
  }

  private blockAt(time: number): number {
    return Math.round(time * this.blocksPerSecond);
  }

  private due(time: number | undefined): boolean {
    return time !== undefined && this.blockAt(time) <= this.block;
  }

  /** Put the hands where they are in the next block, without moving on to it. */
  prepare(selectString: (index: number, second?: number) => void): void {
    const { times, names, values, strings } = this.track;
    while (this.due(strings[this.nextString]?.time)) {
      const s = strings[this.nextString++];
      selectString(s.index, s.second);
    }
    while (this.nextControl < times.length && this.due(times[this.nextControl])) {
      this.values[names[this.nextControl]][0] = values[this.nextControl];
      this.nextControl++;
    }
  }

  /** Bring everything up to the next block. False once the track is over. Any `pluck`
   * comes last, and needs the controls to be on the violin already. */
  advance(selectString: (index: number, second?: number) => void, pluck?: (p: Pluck) => void): boolean {
    this.prepare(selectString);
    while (this.due(this.track.plucks[this.nextPluck]?.time)) {
      const p = this.track.plucks[this.nextPluck++]; // moves on even if nobody listens
      pluck?.(p);
    }
    this.block++;
    return this.block <= this.blockAt(this.track.end);
  }

  /** Take the bow off the string; the hand stays where it is. */
  liftBow(): void {
    this.values[0][0] = 0;
  }
}
