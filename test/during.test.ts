import { expect, it } from "vitest";
import { during } from "../recording/during";

it("finds every note that sounds in a stretch of time or touches it, in order, also a long one that began far back", () => {
  const notes = [{ start: 0, end: 9 }, ...Array.from({ length: 40 }, (_, i) => ({ start: 1 + i * 0.2, end: 1.2 + i * 0.2 }))];
  const found = during(notes);
  for (const [from, to] of [[0, 0], [3, 3], [4.05, 4.5], [8.95, 20], [-1, -0.5]]) {
    const all = notes.filter((n) => n.start <= to + 1e-6 && n.end >= from - 1e-6);
    const near = found(from, to);
    expect(near.filter((n) => all.includes(n))).toEqual(all);
    expect(near).toEqual(notes.filter((n) => near.includes(n)));
  }
  expect(during([])(1)).toEqual([]);
});
