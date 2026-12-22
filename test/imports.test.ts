import { expect, it } from "vitest";

it("the input layer loads without a browser, so it can be unit-tested", async () => {
  const { Interactions } = await import("../src/input/interactions");
  expect(Interactions).toBeTypeOf("function");
});
