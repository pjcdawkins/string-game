import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { defineConfig } from "vitest/config";
import { planScores } from "./scripts/plans.mjs";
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

/** Where the site lives: link previews need whole addresses. */
const SITE = "https://string.ligetiquartet.com";

interface Page {
  path: string; // "violin/god-rest-you-merry", or "" for the front page
  title: string;
  description: string;
  image: string; // in public/share, made by e2e/share-images.mjs
}

const SCORES = "recording/scores";
/** The scores of the app's pieces, as in src/pieces/catalog.ts. */
const scoreFiles = (root: string): string[] => readdirSync(path.join(root, SCORES)).filter((file) => file.endsWith(".txt") && file !== "double-stops.txt");

/** The front page, one for each instrument, and one for each piece (src/route.ts). */
function pages(root: string): Page[] {
  const instruments = Object.keys(STRINGS_OF);
  const home = (path: string, a: string, image: string): Page => ({
    path,
    title: "String Game",
    description: `Bow or pluck ${a} in your browser, and watch the strings vibrate in slow motion. Your device makes the sound as you play.`,
    image,
  });
  const pieces = scoreFiles(root)
    .map((file): Page => {
      const text = readFileSync(path.join(root, SCORES, file), "utf8");
      const header = (key: string): string | undefined => new RegExp(`^${key}: *(.+)$`, "m").exec(text)?.[1];
      const id = file.replace(/\.txt$/, "");
      const instrument = header("instrument") ?? "violin";
      const own = existsSync(path.join(root, `public/share/${id}.jpg`));
      return {
        path: `${instrument}/${id}`,
        title: header("title") ?? id,
        description: `${header("composer") ?? "Music"}, on a simulated ${instrument}. Press play to watch the bow and the strings in slow motion, then play it yourself.`,
        image: own ? id : instrument,
      };
    });
  return [home("", "a violin or a cello", "violin"), ...instruments.map((name) => home(name, `a ${name}`, name)), ...pieces];
}

const escape = (s: string): string => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/** The page's own title, and what Facebook, X and chats show for a link to it. */
function withPreview(html: string, { path, title, description, image }: Page): string {
  const url = `${SITE}/${path}`;
  const picture = `${SITE}/share/${image}.jpg`;
  const tags = [
    ["name", "description", description],
    ["property", "og:type", "website"],
    ["property", "og:site_name", "String Game"],
    ["property", "og:title", title],
    ["property", "og:description", description],
    ["property", "og:url", url],
    ["property", "og:image", picture],
    ["property", "og:image:type", "image/jpeg"],
    ["property", "og:image:width", "1200"],
    ["property", "og:image:height", "630"],
    ["property", "og:image:alt", "A bow on the strings, seen from above"],
    ["name", "twitter:card", "summary_large_image"],
    ["name", "twitter:title", title],
    ["name", "twitter:description", description],
    ["name", "twitter:image", picture],
  ].map(([kind, name, content]) => `    <meta ${kind}="${name}" content="${escape(content)}" />\n`);
  const name = title === "String Game" ? title : `${title} · String Game`;
  return html
    .replace(/<title>.*<\/title>/, () => `<title>${escape(name)}</title>`)
    .replace(/ *<\/head>/, (end) => `${tags.join("")}    <link rel="canonical" href="${url}" />\n${end}`);
}

/** A file for each address: the same app, with its own preview, as crawlers run no scripts. Cloudflare's
 * branch previews also answer 404 for an address without a file, whatever wrangler.toml says of single-page apps. */
function sharedPages() {
  let root = "";
  let out = "";
  return {
    name: "shared-pages",
    apply: "build" as const,
    configResolved(config: { root: string; build: { outDir: string } }): void {
      root = config.root;
      out = path.resolve(root, config.build.outDir);
    },
    writeBundle(): void {
      const html = readFileSync(path.join(out, "index.html"), "utf8");
      for (const page of pages(root)) {
        const file = path.join(out, `${page.path || "index"}.html`);
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(file, withPreview(html, page));
      }
    },
  };
}

/** `virtual:plans` (src/build.d.ts): each piece planned in advance, in a file of its own. Only for the build: the
 * development server leaves it to the page, which then follows every change to the planner. */
function plannedPieces() {
  const id = "\0virtual:plans";
  let root = "";
  let building = false;
  return {
    name: "planned-pieces",
    configResolved(config: { root: string; command: string }): void {
      root = config.root;
      building = config.command === "build";
    },
    resolveId: (source: string): string | undefined => (source === "virtual:plans" ? id : undefined),
    async load(this: { emitFile(file: { type: "asset"; name: string; source: string }): string }, source: string): Promise<string | undefined> {
      if (source !== id) return undefined;
      if (!building) return "export default {};";
      const files = scoreFiles(root);
      const plans = await planScores(files.map((file) => path.join(root, SCORES, file)));
      const entries = plans.map(({ json, duration }, i) => {
        const name = files[i].replace(/\.txt$/, "");
        const ref = this.emitFile({ type: "asset", name: `${name}.json`, source: json });
        return `${JSON.stringify(name)}: { url: import.meta.ROLLUP_FILE_URL_${ref}, duration: ${duration} }`;
      });
      return `export default { ${entries.join(", ")} };`;
    },
  };
}

export default defineConfig({
  plugins: [sharedPages(), plannedPieces()],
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
    testTimeout: 20_000, // planning a whole piece takes seconds, several on a slow machine
  },
});
