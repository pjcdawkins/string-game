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

/** The picture keeps the page's own steady clock, drawn towards the browser's reports in about this time... */
const SETTLE_S = 0.5;
/** ...unless they are this far apart: then it goes there at once. */
const JUMP_S = 0.3;

/** A single report cannot be trusted, and a bow drawn by them would shake. While the audio thread is
 * still at work on a big buffer, Chrome gives the time it has got to with a moment that lies too far ahead, so the sound seems
 * late: by a few ms if the thread is quick, by up to a second if it is busy, and rightly again once the buffer is done. So
 * believe what the reports of the last `overS` seconds say when they put the sound late the least, but for the `most` extreme. */
const REPORTS = { overS: 1, most: 0.2 };

/** With a big buffer currentTime waits for the next one, and what is heard may overtake it. */
const latestHeard = (ctx: AudioContext): number => ctx.currentTime + (ctx.baseLatency || 0);

/** Of the sound over the page's clock, as the browser has it, in seconds. Null if this report is plainly wrong,
 * and `doubtful` if it may be. */
function reportedLead(ctx: AudioContext, now: number): { lead: number; doubtful: boolean } | null {
  const stamp = ctx.getOutputTimestamp?.();
  if (!stamp?.contextTime || !stamp.performanceTime) return null;
  const at = stamp.performanceTime / 1000;
  // what is rendered now is heard after the output's latency, so no report can be about a later moment
  if (ctx.outputLatency && at - now > ctx.outputLatency) return null;
  // where that is not known, only one about a moment that has come is safe (but for rounding)
  const doubtful = !ctx.outputLatency && at - now > 0.001;
  const lead = stamp.contextTime - at;
  const heard = lead + now;
  // some browsers report nonsense at first, or while suspended
  return heard <= latestHeard(ctx) && heard > ctx.currentTime - 1 ? { lead, doubtful } : null;
}

/** The leads reported of late. */
class Reports {
  private kept: { at: number; lead: number }[] = [];

  add(at: number, lead: number): void {
    this.kept.push({ at, lead });
    while (this.kept[0].at < at - REPORTS.overS) this.kept.shift();
  }

  /** The one to believe. If none came lately, still the last ones: a busy thread may give no good one for
   * seconds, and until it does the sound goes on as it was. */
  best(): number | null {
    const leads = this.kept.map(({ lead }) => lead).sort((a, b) => b - a);
    return leads.length ? leads[Math.floor(REPORTS.most * leads.length)] : null;
  }
}

export class HeardClock {
  private ahead = 0; // of the sound, by this much, is what the browser reports
  private lead: number | null = null; // of the sound over the page's clock, smoothed
  private readAt = 0;
  private reports = new Reports();
  private doubtful = new Reports(); // for want of better ones
  private guesses = new Reports(); // where there are no reports
  private readings = 0;
  private sum = 0; // of the time being rendered less the reported time
  private total = 0;
  private underrun = 0;
  private beganAt = 0; // the second now being measured
  private latency = 0; // of the output, when it last changed
  private changedAt = -Infinity;

  constructor(private ctx: AudioContext) {}

  /** Of the sound over the page's clock, by the browser's reports. It lags currentTime by the output's
   * latency, which on a phone or a wireless speaker can be seen. */
  private reported(now: number): number {
    const { ctx } = this;
    const report = reportedLead(ctx, now);
    if (report) (report.doubtful ? this.doubtful : this.reports).add(now, report.lead);
    this.guesses.add(now, ctx.currentTime - (ctx.outputLatency || 0) - now);
    return this.reports.best() ?? this.doubtful.best() ?? this.guesses.best()!;
  }

  get time(): number {
    const now = performance.now() / 1000;
    const lead = this.reported(now) - this.ahead;
    if (this.lead === null || Math.abs(lead - this.lead) > JUMP_S) this.lead = lead;
    else this.lead += (lead - this.lead) * (1 - Math.exp((this.readAt - now) / SETTLE_S));
    this.readAt = now;
    // if the audio stands still, so does the picture: nothing is heard before it is rendered
    return Math.min(now + this.lead, latestHeard(this.ctx));
  }

  /** The audio has stopped or started, so its clock and the page's have come apart. */
  restart(): void {
    this.lead = null;
    this.reports = new Reports();
    this.doubtful = new Reports();
    this.guesses = new Reports();
  }

  /** Call often while the audio runs, with the context time of a block just rendered.
   * (With a big buffer currentTime moves in big steps, and reading that would be biased.)
   * `sentAt` is when, by Date.now(): a busy page hears of it late. */
  measure(rendered: number, sentAt: number): void {
    const stats = (this.ctx as AudioContext & { playbackStats?: PlaybackStats }).playbackStats;
    if (!stats) return;
    this.readings++;
    const late = Math.max(0, Date.now() - sentAt) / 1000;
    const now = performance.now() / 1000;
    this.sum += rendered - (this.reported(now) + now - late);
    const latency = this.ctx.outputLatency || 0;
    if (Math.abs(latency - this.latency) > TOLERANCE_S) [this.latency, this.changedAt] = [latency, now];
    const { totalDuration, underrunDuration, averageLatency } = stats;
    if (totalDuration === this.total) return; // nothing new yet
    // a second with a dropout in it is part before and part after: wait for the next. And after the output
    // itself has changed, as for wireless headphones, wait until the reports are all from since then.
    const settled = this.beganAt > this.changedAt + REPORTS.overS;
    if (settled && underrunDuration === this.underrun && this.readings >= MIN_READINGS) {
      const ahead = averageLatency - this.sum / this.readings;
      if (Math.abs(ahead - this.ahead) > TOLERANCE_S) this.ahead = ahead;
    }
    this.total = totalDuration;
    this.underrun = underrunDuration;
    this.readings = this.sum = 0;
    this.beganAt = now;
    stats.resetLatency();
  }
}
