/** Plans the scores it is sent, in turn, away from the thread that draws. See planAll in catalog.ts. */
import { planPerformance } from "../../recording/plan";
import type { Score } from "../../recording/score";

self.onmessage = (e: MessageEvent<Score>) => self.postMessage(planPerformance(e.data));
