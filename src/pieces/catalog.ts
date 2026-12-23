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

export { perform };

export interface Piece {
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
export function readPiece(text: string): Piece {
  const score = parseScore(text);
  const { title = "Untitled", composer, source, licence } = score.meta;
  const [, work, movement] = /^(.*): (.*)$/.exec(title) ?? [];
  const [, sourceUrl, by] = /^(https?:\/\/[^\s,]+)(?:, *(.*))?$/.exec(source ?? "") ?? [];
  return { work: work ?? title, title: movement ?? title, composer, source: by ?? source, sourceUrl, licence, score };
}

export const pieces: Piece[] = Object.keys(files)
  .sort()
  .map((name) => readPiece(files[name]));

const plans = new Map<Piece, Plan>();
function planOf(piece: Piece): Plan {
  const plan = plans.get(piece) ?? planPerformance(piece.score);
  plans.set(piece, plan);
  return plan;
}

/** In seconds, to the end of the last note. */
export const pieceLength = (piece: Piece): number => planOf(piece).duration;

/** Everything the violin and the hands do in a piece. */
export function preparePiece(piece: Piece): PreparedPiece {
  const plan = planOf(piece);
  const actions = plan.actions.map((a) => ({ ...a, time: a.time + LEAD_S }));
  const starts = plan.notes
    .filter((n, i) => n.bar !== plan.notes[i - 1]?.bar || n.beat !== plan.notes[i - 1].beat)
    .map((n) => n.start + LEAD_S);
  return prepare(actions, starts, LEAD_S + plan.duration + TAIL_S);
}
