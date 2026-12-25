/**
 * Makes the pictures shown for links to the app (public/share, 1200 x 630): the
 * built app in the middle of a piece, with a title over it. Run with:
 *
 *   npm run build && node e2e/share-images.mjs
 *
 * A piece without a picture of its own has its instrument's (vite.config.ts).
 */
import { chromium } from "playwright";
import { preview } from "vite";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const out = path.join(root, "public/share");

/** `at` is a moment in the piece, in seconds, with the bow well placed. */
const PICTURES = [
  { file: "violin", link: "violin/bwv1004-4-giga", at: 20, title: "String Game", text: "Play a violin or a cello in your browser" },
  { file: "cello", link: "cello/bwv1007-1-prelude", at: 20, title: "String Game", text: "Play a cello in your browser" },
  { file: "god-rest-you-merry", link: "violin/god-rest-you-merry", at: 14, title: "God Rest You Merry, Gentlemen", text: "A Christmas tune for violin", snow: true },
  { file: "o-holy-night", link: "cello/o-holy-night", at: 62, title: "O Holy Night", text: "A Christmas tune for cello", snow: true },
];

await mkdir(out, { recursive: true });
const server = await preview({ root, preview: { port: 5197, strictPort: true } });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH, // unset = Playwright's own browser
  args: ["--autoplay-policy=no-user-gesture-required", "--mute-audio"],
});
for (const { file, link, at, title, text, snow } of PICTURES) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, colorScheme: "dark" });
  await page.goto(`http://localhost:5197/${link}`);
  await page.evaluate(() => (window.__debug.view.updateStars = () => {})); // the picture has its own, all over
  await page.click("#invitePlay");
  await page.waitForFunction(() => window.__debug.pieces.status === "playing");
  await page.evaluate((t) => window.__debug.pieces.seek(t), at);
  await page.evaluate(
    ({ title, text, snow }) => {
      document.querySelector("#ui").style.display = "none";
      document.querySelector("#c").style.transform = "translateX(190px)"; // beside the title
      const card = document.createElement("div");
      card.style.cssText = "position:fixed;inset:0;z-index:99;display:flex;flex-direction:column;justify-content:center;padding:0 0 0 64px;background:linear-gradient(90deg,#0b0e14 0%,#0b0e14 36%,#0b0e1400 56%)";
      const line = (words, css) => {
        const el = document.createElement("div");
        el.textContent = words;
        el.style.cssText = css;
        card.append(el);
      };
      line(title, "font:500 76px/1.08 Spectral,serif;color:#eaf2ff;max-width:480px");
      line("", "width:120px;height:3px;background:#e6b06a;margin:26px 0");
      line(text, "font:italic 400 32px/1.3 Spectral,serif;color:#cdd6e4;max-width:440px");
      if (title !== "String Game") line("String Game", "font:500 24px Spectral,serif;color:#cfa268;position:absolute;bottom:44px");
      // always the same flakes
      for (let i = 0, r = 7; snow && i < 110; i++) {
        const next = () => (r = (r * 16807) % 2147483647) / 2147483647;
        const size = 2 + next() ** 2 * 7;
        line("", `position:absolute;left:${next() * 100}%;top:${next() * 100}%;width:${size}px;height:${size}px;border-radius:50%;background:#fff;opacity:${0.25 + next() * 0.5};filter:blur(${size / 8}px)`);
      }
      document.body.append(card);
    },
    { title, text, snow }
  );
  await page.waitForTimeout(1200);
  await page.screenshot({ path: path.join(out, `${file}.jpg`), type: "jpeg", quality: 86 });
  console.log(`${file}.jpg`);
  await page.close();
}
await browser.close();
await server.close();
process.exit(0);
