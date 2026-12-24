import { describe, expect, it } from "vitest";
import { instrumentAt } from "../src/route";

describe("the address", () => {
  it("names an instrument, or none", () => {
    expect(["/cello", "/violin", "/cello/", "/Cello"].map(instrumentAt)).toEqual(["cello", "violin", "cello", "cello"]);
    expect(["/", "/viola", "/cello/x", "/constructor", "/toString"].map(instrumentAt)).toEqual([null, null, null, null, null]);
  });
});
