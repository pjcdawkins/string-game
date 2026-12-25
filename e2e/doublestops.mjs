/**
 * Plays double stops in the built app by real touch, mouse and keys, on a desktop
 * and a phone screen, checks what is held and that both strings sound, and saves
 * screenshots as e2e/double-stop-<name>.png. Run with:
 *
 *   npm run build && node e2e/doublestops.mjs
 */
import { chromium } from "playwright";
import { preview } from "vite";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const server = await preview({ root, preview: { port: 5197, strictPort: true } });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  args: ["--autoplay-policy=no-user-gesture-required", "--mute-audio"],
});

const errors = [];
async function open(options) {
  const page = await browser.newPage({ deviceScaleFactor: 2, colorScheme: "dark", ...options });
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("http://localhost:5197/");
  await page.click("#closeHelp");
  await page.waitForFunction(() => window.__debug !== undefined);
  return page;
}
const check = (what, good, seen) => {
  console.log(`${good ? "ok" : "FAIL"}: ${what} ${JSON.stringify(seen)}`);
  if (!good) process.exitCode = 1;
};
/** What the page shows and sounds. */
const look = (page) =>
  page.evaluate(() => ({
    note: document.querySelector("#note").textContent,
    strings: [...document.querySelectorAll(".str")].map((b) => b.textContent[0]).join(""),
    lit: [...document.querySelectorAll(".str.on")].map((b) => b.textContent[0]).join(""),
    levels: window.__debug.state.meter.stringLevels.map((v) => Number(v.toFixed(4))),
  }));
async function expectPair(page, name, note, lit) {
  const seen = await look(page);
  const sounding = [...seen.strings].every((s, i) => !lit.includes(s) || seen.levels[i] > 0.003);
  check(name, seen.note === note && seen.lit === lit && sounding, seen);
  await page.screenshot({ path: path.join(root, "e2e", `double-stop-${name}.png`) });
}
const place = (semis) => 1 - 2 ** (-semis / 12) - 0.012;
const laneX = (i, s) => (i - 1.5) * (0.062 + 0.066 * s);
const at = (page, s, x) => page.evaluate(([s, x]) => window.__debug.view.stringToScreen(s, x), [s, x]);

const desktop = await open({ viewport: { width: 1280, height: 800 } });
await desktop.keyboard.press("d");
await desktop.keyboard.press("5");
await desktop.keyboard.press("Shift+A");
await desktop.keyboard.press("2");
await desktop.keyboard.down("Space");
await desktop.waitForTimeout(1500);
await expectPair(desktop, "keys", "G4 + B4", "DA");
await desktop.keyboard.press("e");
await desktop.waitForTimeout(400);
check("a letter goes back to one string", (await look(desktop)).lit === "E", await look(desktop));

let p = await at(desktop, place(2), laneX(1, place(2)));
await desktop.mouse.click(p.clientX, p.clientY);
await desktop.keyboard.down("Shift");
p = await at(desktop, place(4), laneX(0, place(4)));
await desktop.mouse.click(p.clientX, p.clientY);
await desktop.waitForTimeout(800);
await expectPair(desktop, "mouse", "B3 + E4", "GD");
await desktop.click('.str[data-str="2"]');
await desktop.waitForTimeout(800);
await expectPair(desktop, "mouse-button", "E4 + A4", "DA");
await desktop.keyboard.up("Shift");

// a piece's own double stops are drawn, while the buttons keep the
// user's; stopped, it gives back both of the user's strings
await desktop.keyboard.up("Space");
await desktop.click("#listenBtn");
await desktop.click(".piece >> text=Sarabanda");
const during = await desktop
  .waitForFunction(() => {
    const { pieces, view, state } = window.__debug;
    const hands = pieces.update();
    const second = hands?.player.secondString?.string;
    if (second === undefined || !view.second?.visual.group.visible || view.second.index !== second) return null;
    const strings = [hands.state.stringIdx, second];
    return strings.every((s) => state.meter.stringLevels[s] > 0.003) && { strings };
  }, null, { timeout: 15000 })
  .then((found) => found.jsonValue(), () => null);
check("a piece's double stop is drawn and sounds", during !== null, during);
check("the buttons keep the user's strings", (await look(desktop)).lit === "DA", await look(desktop));
await desktop.screenshot({ path: path.join(root, "e2e", "double-stop-piece.png") });
await desktop.click("#pieceStop");
await desktop.keyboard.down("ArrowRight"); // Space would press Listen, which has the focus
await desktop.waitForTimeout(1000);
await expectPair(desktop, "after-piece", "E4 + A4", "DA");
await desktop.keyboard.up("ArrowRight");
// a cello piece leaves the cello, held in the same places
await desktop.click("#listenBtn");
await desktop.click(".piece >> text=Prélude");
await desktop.waitForFunction(() => window.__debug.pieces.elapsed > 0.5, null, { timeout: 8000 });
await desktop.click("#pieceStop");
await desktop.keyboard.down("ArrowLeft");
await desktop.waitForTimeout(1000);
await expectPair(desktop, "after-cello-piece", "A2 + D3", "GD");
await desktop.keyboard.up("ArrowLeft");
await desktop.close();

const phone = await open({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
const cdp = await phone.context().newCDPSession(phone);
const points = new Map();
async function touch(type, id, x, y) {
  if (type === "touchEnd") points.delete(id);
  else points.set(id, { x, y, id });
  await cdp.send("Input.dispatchTouchEvent", { type, touchPoints: [...points.values()] });
}
const first = await at(phone, place(5), laneX(1, place(5)));
await touch("touchStart", 1, first.clientX, first.clientY);
// a fingertip's width to the right: far past the A string's lane
const next = await at(phone, place(2), 0);
await touch("touchStart", 2, first.clientX + 50, next.clientY);
await phone.waitForTimeout(100);
await touch("touchEnd", 2);
await touch("touchEnd", 1);
const bow = await at(phone, 0.88, 0);
/** A bow stroke, there and back. */
async function stroke() {
  await touch("touchStart", 3, 60, bow.clientY);
  for (const dir of [1, -1]) {
    for (let i = 1; i <= 30; i++) {
      await touch("touchMove", 3, dir > 0 ? 60 + i * 9 : 330 - i * 9, bow.clientY);
      await phone.waitForTimeout(20);
    }
  }
}
await stroke();
await expectPair(phone, "phone", "G4 + B4", "DA");
await touch("touchEnd", 3);
// an open string from its button, while a finger holds the D string
await touch("touchStart", 1, first.clientX, first.clientY);
const box = await phone.locator('.str[data-str="0"]').boundingBox();
await touch("touchStart", 2, box.x + box.width / 2, box.y + box.height / 2);
await touch("touchEnd", 2);
await touch("touchEnd", 1);
await stroke();
await expectPair(phone, "phone-button", "G3 + G4", "GD");
await touch("touchEnd", 3);

check("no page errors", errors.length === 0, errors);
await browser.close();
await server.close();
process.exit(process.exitCode ?? 0);
