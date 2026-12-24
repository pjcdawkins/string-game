import { execFileSync } from "node:child_process";
import { copyFileSync } from "node:fs";
import path from "node:path";
import { defineConfig } from "vitest/config";
import { STRINGS_OF } from "./src/instrument";

/** When the commit being built was made, or now if git cannot say. */
function lastUpdated(): string {
  try {
    const seconds = Number(execFileSync("git", ["log", "-1", "--format=%ct"], { encoding: "utf8" }));
    if (seconds > 0) return new Date(seconds * 1000).toISOString();
  } catch {
    // not a git checkout
  }
  return new Date().toISOString();
}

/** A page for each instrument's address (src/route.ts): the same one. Cloudflare's branch previews
 * answer 404 for an address without a file, whatever wrangler.toml says of single-page apps. */
function instrumentPages() {
  let out = "";
  return {
    name: "instrument-pages",
    apply: "build" as const,
    configResolved(config: { root: string; build: { outDir: string } }): void {
      out = path.resolve(config.root, config.build.outDir);
    },
    writeBundle(): void {
      for (const name of Object.keys(STRINGS_OF)) copyFileSync(path.join(out, "index.html"), path.join(out, `${name}.html`));
    },
  };
}

export default defineConfig({
  plugins: [instrumentPages()],
  define: {
    __LAST_UPDATED__: JSON.stringify(lastUpdated()),
  },
  build: {
    target: "es2020",
  },
  worker: {
    format: "es",
  },
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    setupFiles: ["test/setup.ts"],
  },
});
