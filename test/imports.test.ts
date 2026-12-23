import ts from "typescript";
import { expect, it } from "vitest";

it("the input layer loads without a browser, so it can be unit-tested", async () => {
  const { Interactions } = await import("../src/input/interactions");
  expect(Interactions).toBeTypeOf("function");
});

const files = Object.keys(import.meta.glob("../src/{player,audio/dsp}/*.ts")).map((f) => f.slice(3));

/** Everything a set of files needs, types included, compiled with no browser. */
const compile = (roots: string[]): ts.Program =>
  ts.createProgram(roots, {
    target: ts.ScriptTarget.ES2020,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    lib: ["lib.es2021.d.ts"],
    types: [],
    strict: true,
    noEmit: true,
  });
const reached = (program: ts.Program): string[] =>
  program
    .getSourceFiles()
    .filter((f) => !program.isSourceFileDefaultLibrary(f))
    .map((f) => f.fileName.replace(/^.*?\/(?=src\/|node_modules\/)/, "")); // some come back absolute

it("the player and the violin model need nothing of the scene, UI, input, engine or browser", () => {
  expect(files).toContain("src/player/player.ts");
  expect(files).toContain("src/audio/dsp/ViolinSim.ts");
  const program = compile(files);
  expect(reached(program).filter((f) => !/^src\/(player|audio\/dsp)\/|^src\/instrument\.ts$/.test(f))).toEqual([]);
  // a use of `window`, `document` and so on does not compile here
  const errors = ts.getPreEmitDiagnostics(program).map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"));
  expect(errors).toEqual([]);
});

it("intonation needs only the instrument", () => {
  const program = compile(["src/intonation.ts"]);
  const allowed = /^src\/(intonation|instrument|audio\/dsp\/\w+)\.ts$/;
  expect(reached(program).filter((f) => !allowed.test(f))).toEqual([]);
  expect(ts.getPreEmitDiagnostics(program)).toEqual([]);
});

it("the violin model does not know its player, and the worklet carries neither UI state nor player", () => {
  const model = compile(files.filter((f) => f.startsWith("src/audio/dsp/")));
  expect(reached(model).filter((f) => !/^src\/audio\/dsp\/|^src\/instrument\.ts$/.test(f))).toEqual([]);
  const worklet = reached(compile(["src/audio/processor.worklet.ts"]));
  expect(worklet.filter((f) => !/^src\/audio\/(dsp\/|processor|track)|^src\/instrument\.ts$/.test(f))).toEqual([]);
});
