import { expect, it, vi } from "vitest";
import { Planners, planHere, workersFor } from "../src/pieces/planners";
import type { PlanWorker } from "../src/pieces/planners";
import type { Plan } from "../recording/plan";
import type { Score } from "../recording/score";

/** Scores and plans are only passed on, so names will do. */
const score = (name: string): Score => ({ name }) as unknown as Score;

const plan = (s: Score): Plan => {
  const { name } = s as unknown as { name: string };
  if (name === "bad") throw new Error("bad score");
  return `made here: ${name}` as unknown as Plan;
};

function setUp(most: number) {
  const started: string[] = [];
  const running = new Map<string, PlanWorker>();
  let alive = 0;
  const planners = new Planners(() => {
    alive++;
    const worker: PlanWorker = {
      onmessage: null,
      onerror: null,
      postMessage: ({ name }: { name: string }) => {
        started.push(name);
        running.set(name, worker);
      },
      terminate: () => void alive--,
    };
    return worker;
  }, () => planHere(plan), most);
  const finish = (name: string): void => running.get(name)!.onmessage!.call(null as never, { data: `plan of ${name}` as unknown as Plan } as MessageEvent);
  const fail = (name: string): void => running.get(name)!.onerror!.call(null as never, { message: "broken" } as ErrorEvent);
  return { planners, started, finish, fail, alive: () => alive };
}

it("plans several at once, in order, and lets the workers go", async () => {
  const { planners, started, finish, alive } = setUp(2);
  const all = ["a", "b", "c"].map((name) => planners.plan(score(name)));
  expect(started).toEqual(["a", "b"]);
  finish("b");
  expect([started, alive()]).toEqual([["a", "b", "c"], 2]);
  finish("a");
  finish("c");
  expect(await Promise.all(all)).toEqual(["plan of a", "plan of b", "plan of c"]);
  expect(alive()).toBe(0);
});

it("stops the others for one that is waited for, and then goes on with them", async () => {
  const { planners, started, finish, alive } = setUp(2);
  const [a, b, c, d] = ["a", "b", "c", "d"].map(score);
  const plans = [a, b, c, d].map((s) => planners.plan(s));
  planners.limit(1);
  expect([started, alive()]).toEqual([["a", "b"], 1]);
  planners.limit(2);
  expect(started).toEqual(["a", "b", "b"]);
  started.pop();
  const again = planners.plan(d, true); // alone, whatever the limit
  planners.limit(1);
  expect([started, alive()]).toEqual([["a", "b", "d"], 1]);
  finish("a"); // too late: it was stopped
  finish("d");
  expect(started).toEqual(["a", "b", "d", "a"]);
  void planners.plan(a, true); // already under way
  planners.limit(2);
  expect(started).toEqual(["a", "b", "d", "a", "b"]);
  for (const name of ["a", "b", "c"]) finish(name);
  expect(await Promise.all(plans)).toEqual(["plan of a", "plan of b", "plan of c", "plan of d"]);
  expect(await again).toBe("plan of d");
  expect(alive()).toBe(0);
});

it("plans here once a worker has failed, one at a time, and what is waited for first", async () => {
  vi.useFakeTimers();
  try {
    const { planners, started, fail, alive } = setUp(2);
    const [a, b, c, bad] = ["a", "b", "c", "bad"].map(score);
    const order: string[] = [];
    const ask = (s: Score, urgent = false) => planners.plan(s, urgent).then((made) => void order.push(String(made)));
    const all = [a, b, c].map((s) => ask(s));
    const failing = expect(planners.plan(bad)).rejects.toMatchObject({ error: { message: "bad score" } });
    fail("a");
    fail("b");
    expect([started, alive()]).toEqual([["a", "b"], 0]);
    all.push(ask(c, true));
    await vi.runAllTimersAsync();
    await Promise.all(all);
    await failing;
    expect(order.map((made) => made.slice(-1))).toEqual(["c", "c", "b", "a"]);
  } finally {
    vi.useRealTimers();
  }
});

it("does without workers where they cannot be made", async () => {
  const planners = new Planners(() => {
    throw new Error("none");
  }, () => planHere(plan), 2);
  expect(await Promise.all(["a", "b"].map((name) => planners.plan(score(name))))).toEqual(["made here: a", "made here: b"]);
});

it("leaves a core for the page", () => {
  expect([undefined, 1, 2, 4, 16].map(workersFor)).toEqual([1, 1, 1, 3, 4]);
});
