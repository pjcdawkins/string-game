/**
 * Plans scores in several workers at once, away from the thread that draws. One that somebody
 * waits for has the device to itself. The workers are there only while there is work.
 */
import type { Plan } from "../../recording/plan";
import type { Score } from "../../recording/score";

/** The part of a Worker this needs. */
export type PlanWorker = Pick<Worker, "postMessage" | "terminate" | "onmessage" | "onerror">;

interface Job {
  score: Score;
  promise: Promise<Plan>;
  resolve(plan: Plan): void;
  reject(reason: unknown): void;
}

/** How many to run at once: all the cores but the one that draws, though a phone's memory has its limits. */
export const workersFor = (cores = 2): number => Math.min(4, Math.max(1, cores - 1));

/** In place of a worker where there are none to be had: plans here, with a pause for the page before each. */
export function planHere(plan: (score: Score) => Plan): PlanWorker {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const worker: PlanWorker = {
    onmessage: null,
    onerror: null,
    postMessage: (score: Score) => {
      timer = setTimeout(() => {
        let data: Plan;
        try {
          data = plan(score);
        } catch (error) {
          worker.onerror?.call(worker as Worker, { error } as ErrorEvent);
          return;
        }
        worker.onmessage?.call(worker as Worker, { data } as MessageEvent<Plan>);
      }, 50); // time to draw what has changed
    },
    terminate: () => clearTimeout(timer),
  };
  return worker;
}

export class Planners {
  private jobs = new Map<Score, Job>(); // waiting or being planned
  private waiting: Job[] = [];
  private running = new Map<Job, PlanWorker>(); // in the order they were started
  private idle: PlanWorker[] = [];
  private broken = false; // a worker has failed: `instead` from now on

  constructor(
    private makeWorker: () => PlanWorker,
    private instead: () => PlanWorker,
    private most: number
  ) {}

  /** Run at most so many at once, from now on. */
  limit(most: number): void {
    this.most = most;
    this.stop([...this.running.keys()].slice(most));
    this.next();
  }

  /** Asked again for a score that is not ready yet, it gives the same plan. An `urgent` one starts
   * at once, and those being planned stop for it, to start again later. */
  plan(score: Score, urgent = false): Promise<Plan> {
    let job = this.jobs.get(score);
    if (!job) {
      let resolve!: Job["resolve"];
      let reject!: Job["reject"];
      const promise = new Promise<Plan>((yes, no) => ([resolve, reject] = [yes, no]));
      job = { score, promise, resolve, reject };
      this.jobs.set(score, job);
      this.waiting.push(job);
    }
    if (urgent) {
      this.stop([...this.running.keys()].filter((other) => other !== job));
      const at = this.waiting.indexOf(job);
      if (at >= 0) this.waiting.unshift(...this.waiting.splice(at, 1));
    }
    this.next(urgent ? 1 : this.most);
    return job.promise;
  }

  /** A worker cannot be interrupted, only ended. */
  private stop(jobs: Job[]): void {
    for (const job of jobs) {
      this.running.get(job)!.terminate();
      this.running.delete(job);
    }
    this.waiting.unshift(...jobs);
  }

  private next(most = this.most): void {
    while (this.waiting.length && this.running.size < (this.broken ? 1 : most)) this.run(this.waiting.shift()!);
    if (!this.waiting.length) for (const worker of this.idle.splice(0)) worker.terminate();
  }

  private run(job: Job): void {
    const here = this.broken;
    let worker: PlanWorker | undefined;
    const failed = (reason: unknown): void => {
      this.running.delete(job);
      worker?.terminate();
      if (here) {
        this.jobs.delete(job.score);
        job.reject(reason);
        return;
      }
      this.broken = true;
      for (const other of this.idle.splice(0)) other.terminate();
      this.waiting.unshift(job);
    };
    try {
      const mine = (worker = this.idle.pop() ?? (here ? this.instead() : this.makeWorker()));
      this.running.set(job, mine);
      // what a worker sent just before it was stopped does not count
      const current = (): boolean => this.running.get(job) === mine;
      mine.onmessage = (e: MessageEvent<Plan>) => {
        if (!current()) return;
        this.running.delete(job);
        this.jobs.delete(job.score);
        if (here === this.broken) this.idle.push(mine);
        else mine.terminate();
        job.resolve(e.data);
        this.next();
      };
      mine.onerror = (e) => {
        if (!current()) return;
        failed(e);
        this.next();
      };
      mine.postMessage(job.score);
    } catch (err) {
      failed(err); // next() is still going round
    }
  }
}
