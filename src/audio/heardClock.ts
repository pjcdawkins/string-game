/**
 * Which moment of the audio context is being heard now, for a picture in step with the sound.
 *
 * The browser's own answer, getOutputTimestamp(), goes wrong in Chrome each time the audio
 * thread is held up (turning a phone is enough). Chrome then plays silence, keeps more
 * sound in a queue from there on, and throws some away if the queue is full, but its
 * timestamp counts none of that. So the picture would stay out of step, by up to a few
 * tenths of a second, for as long as the context lives. Chrome's playbackStats do count the
 * queue: about once a second they say how long the sound took on its way out.
 */

/** Not in lib.dom yet. In Chrome since 146. */
interface PlaybackStats {
  readonly totalDuration: number;
  readonly underrunDuration: number;
  readonly averageLatency: number;
  resetLatency(): void;
}

/** The two ways of measuring agree to about 10 ms, or 20 if the audio thread is slow, so
 * less than this is no error. */
const TOLERANCE_S = 0.03;
/** Fewer readings than this in a second, and the page was too busy to measure. */
const MIN_READINGS = 10;

/** As the browser has it. It lags currentTime by the output's latency, which on a phone or
 * a wireless speaker can be seen. */
function reportedTime(ctx: AudioContext): number {
  const now = ctx.currentTime;
  const stamp = ctx.getOutputTimestamp?.();
  if (stamp?.contextTime && stamp.performanceTime) {
    const heard = stamp.contextTime + (performance.now() - stamp.performanceTime) / 1000;
    // some browsers report nonsense at first, or while suspended
    if (heard <= now && heard > now - 1) return heard;
  }
  return now - (ctx.outputLatency || 0);
}

export class HeardClock {
  private ahead = 0; // of the sound, by this much, is what the browser reports
  private readings = 0;
  private sum = 0; // of the time being rendered less the reported time
  private total = 0;
  private underrun = 0;

  constructor(private ctx: AudioContext) {}

  get time(): number {
    return reportedTime(this.ctx) - this.ahead;
  }

  /** Call often while the audio runs, with the context time of a block just rendered.
   * (With a big buffer currentTime moves in big steps, and reading that would be biased.) */
  measure(rendered: number): void {
    const stats = (this.ctx as AudioContext & { playbackStats?: PlaybackStats }).playbackStats;
    if (!stats) return;
    this.readings++;
    this.sum += rendered - reportedTime(this.ctx);
    const { totalDuration, underrunDuration, averageLatency } = stats;
    if (totalDuration === this.total) return; // nothing new yet
    // a second with a dropout in it is part before and part after: wait for the next
    if (underrunDuration === this.underrun && this.readings >= MIN_READINGS) {
      const ahead = averageLatency - this.sum / this.readings;
      if (Math.abs(ahead - this.ahead) > TOLERANCE_S) this.ahead = ahead;
    }
    this.total = totalDuration;
    this.underrun = underrunDuration;
    this.readings = this.sum = 0;
    stats.resetLatency();
  }
}
