/**
 * The pieces the app can play: every score in recording/scores but the test sheet.
 * This, the scores and the planner are loaded only when somebody wants them.
 */
import { planPerformance } from "../../recording/plan";
import type { Plan } from "../../recording/plan";
import { parseScore } from "../../recording/score";
import type { Score } from "../../recording/score";
import { LEAD_S, TAIL_S, perform, prepare } from "./perform";
import type { PreparedPiece } from "./perform";
import { Planners, workersFor } from "./planners";

export { perform };

export interface Piece {
  /** The name of its file, and in a link to it: "bwv1004-1-allemanda". */
  id: string;
  /** "Partita No. 2 in D minor, BWV 1004"; the same as `title` if it stands alone. */
  work: string;
  title: string; // "Allemanda"
  composer?: string;
  /** Who made the score, where it is from, and on what terms. */
  source?: string;
  sourceUrl?: string;
  licence?: string;
  score: Score;
}

const files = import.meta.glob<string>(["../../recording/scores/*.txt", "!**/double-stops.txt"], {
  query: "?raw",
  import: "default",
  eager: true,
});

/** Reads the header: `title: work: movement`, and `source: url, by whom`. */
export function readPiece(text: string, id = ""): Piece {
  const score = parseScore(text);
  const { title = "Untitled", composer, source, licence } = score.meta;
  const [, work, movement] = /^(.*): (.*)$/.exec(title) ?? [];
  const [, sourceUrl, by] = /^(https?:\/\/[^\s,]+)(?:, *(.*))?$/.exec(source ?? "") ?? [];
  return { id, work: work ?? title, title: movement ?? title, composer, source: by ?? source, sourceUrl, licence, score };
}

export const pieces: Piece[] = Object.keys(files)
  .sort()
  .map((name) => readPiece(files[name], /([^/]+)\.txt$/.exec(name)![1]));

const plans = new Map<Piece, Plan>();
function planOf(piece: Piece): Plan {
  const plan = plans.get(piece) ?? planPerformance(piece.score);
  plans.set(piece, plan);
  return plan;
}

const WORKERS = workersFor(globalThis.navigator?.hardwareConcurrency);
const planners = new Planners(
  () => new Worker(new URL("./planner.worker.ts", import.meta.url), { type: "module" }),
  WORKERS
);
/** Plan one piece at a time, to leave the device to one that plays or is about to. */
export const planGently = (gently: boolean): void => planners.limit(gently ? 1 : WORKERS);

/** Plan a piece in a worker, as one can take a slow phone over a second: afterwards its length is known, and it
 * is soon prepared. If somebody is waiting for it, it is `urgent`, and the others wait. */
export async function planAhead(piece: Piece, urgent = false): Promise<void> {
  if (plans.has(piece)) return;
  try {
    const plan = await planners.plan(piece.score, urgent);
    if (!plans.has(piece)) plans.set(piece, plan); // it may have been wanted meanwhile
  } catch {
    // no worker to be had: here, then, with a pause for the page between pieces
    await new Promise((resolve) => setTimeout(resolve));
    planOf(piece);
  }
}

/** Plan every piece, several at once. `planned` is told of each as it is ready. */
export async function planAll(planned: (piece: Piece) => void): Promise<void> {
  await Promise.all(pieces.map((piece) => planAhead(piece).then(() => planned(piece))));
}

/** In seconds, to the end of the last note. */
export const pieceLength = (piece: Piece): number => planOf(piece).duration;

/** Everything the instrument and the hands do in a piece. */
export function preparePiece(piece: Piece): PreparedPiece {
  const plan = planOf(piece);
  const actions = plan.actions.map((a) => ({ ...a, time: a.time + LEAD_S }));
  const starts = plan.notes
    .filter((n, i) => n.bar !== plan.notes[i - 1]?.bar || n.beat !== plan.notes[i - 1].beat)
    .map((n) => n.start + LEAD_S);
  return prepare(actions, starts, LEAD_S + plan.duration + TAIL_S, plan.instrument);
}
