import { execFileSync } from "node:child_process";
import { defineConfig } from "vitest/config";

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

export default defineConfig({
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
