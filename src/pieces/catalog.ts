/**
 * The pieces the app can play: every score in recording/scores but the test sheet.
 * This, the scores and the planner are loaded only when somebody wants them.
 */
import planned from "virtual:plans";
import { planPerformance } from "../../recording/plan";
import { parseScore } from "../../recording/score";
import type { Score } from "../../recording/score";
import { LEAD_S, TAIL_S, perform, prepare } from "./perform";
import type { PreparedPiece } from "./perform";
import { Planners, planHere, workersFor } from "./planners";
import { playable } from "./playable";
import type { Playable } from "./playable";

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

const plans = new Map<Piece, Playable>();
function planOf(piece: Piece): Playable {
  const plan = plans.get(piece) ?? playable(planPerformance(piece.score));
  plans.set(piece, plan);
  return plan;
}

/** By then even a slow phone would have planned most pieces itself. */
const GIVE_UP_MS = 15000;

/** The plan the build made of a piece, if it did and it can be had. */
async function download(piece: Piece): Promise<Playable | undefined> {
  const { url } = planned[piece.id] ?? {};
  if (!url) return undefined;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(GIVE_UP_MS) });
    if (!response.ok) return undefined;
    return (await response.json()) as Playable; // the site answers with its front page for a file of an older version
  } catch {
    return undefined; // it can still be planned here
  }
}
const downloads = new Map<Piece, Promise<Playable | undefined>>(); // under way

const WORKERS = workersFor(globalThis.navigator?.hardwareConcurrency);
const planners = new Planners(
  () => new Worker(new URL("./planner.worker.ts", import.meta.url), { type: "module" }),
  () => planHere(planPerformance),
  WORKERS
);
/** Plan one piece at a time, to leave the device to one that plays or is about to. */
export const planGently = (gently: boolean): void => planners.limit(gently ? 1 : WORKERS);

/** Get a piece's plan, so that it is soon prepared: the one the build made, or else a worker makes it, as that can
 * take a slow phone many seconds. If somebody is waiting for it, it is `urgent`, and the others wait. */
export async function planAhead(piece: Piece, urgent = false): Promise<void> {
  if (plans.has(piece)) return;
  let plan: Playable | undefined;
  if (planned[piece.id]) {
    const coming = downloads.get(piece) ?? download(piece).finally(() => downloads.delete(piece));
    downloads.set(piece, coming);
    plan = await coming;
  }
  plan ??= playable(await planners.plan(piece.score, urgent));
  if (!plans.has(piece)) plans.set(piece, plan); // it may have been wanted meanwhile
}

/** Find out how long every piece is. `known` is told of each in turn: at once, if the build planned them. */
export async function measureAll(known: (piece: Piece) => void): Promise<void> {
  await Promise.all(
    pieces.map(async (piece) => {
      if (!planned[piece.id]) await planAhead(piece);
      known(piece);
    })
  );
}

/** In seconds, to the end of the last note. */
export const pieceLength = (piece: Piece): number => planned[piece.id]?.duration ?? planOf(piece).duration;

/** Everything the instrument and the hands do in a piece. */
export function preparePiece(piece: Piece): PreparedPiece {
  const plan = planOf(piece);
  const actions = plan.actions.map((a) => ({ ...a, time: a.time + LEAD_S }));
  return prepare(actions, plan.starts.map((t) => t + LEAD_S), LEAD_S + plan.duration + TAIL_S, plan.instrument);
}
