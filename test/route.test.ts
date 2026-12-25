import { describe, expect, it } from "vitest";
import { instrumentAt, pieceAt } from "../src/route";

describe("the address", () => {
  it("names an instrument, or none", () => {
    expect(["/cello", "/violin", "/cello/", "/Cello"].map(instrumentAt)).toEqual(["cello", "violin", "cello", "cello"]);
    expect(["/", "/viola", "/cello/x/y", "/constructor", "/toString"].map(instrumentAt)).toEqual([null, null, null, null, null]);
  });

  it("names a piece after its instrument, or none", () => {
    expect(["/cello/bwv1007-1-prelude", "/violin/la-folia/"].map((p) => [instrumentAt(p), pieceAt(p)])).toEqual([["cello", "bwv1007-1-prelude"], ["violin", "la-folia"]]);
    expect(["/", "/cello", "/cello/", "/viola/x", "/cello/x/y"].map(pieceAt)).toEqual([null, null, null, null, null]);
  });
});
