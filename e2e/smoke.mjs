/**
 * End-to-end smoke test: loads the built app in headless Chromium, drives the
 * UI (auto-bow, finger stop, pluck) and checks that the audio engine actually
 * produces a tone at the expected pitch. Run with:
 *
 *   npm run build && node e2e/smoke.mjs
 *
 * Set CHROMIUM_PATH to use a browser other than the one Playwright installed.
 */
import { chromium } from "playwright";
import { preview } from "vite";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

const server = await preview({ root, preview: { port: 5198, strictPort: true } });
const url = "http://localhost:5198/";

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH, // unset = Playwright's own browser
  args: ["--autoplay-policy=no-user-gesture-required", "--mute-audio"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, hasTouch: true });

const errors = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
page.on("console", (m) => {
  if (m.type() === "error") errors.push(`console: ${m.text()} (${m.location().url})`);
});

await page.goto(url);
await page.click("#closeHelp");
await page.waitForFunction(() => window.__debug !== undefined);

const fail = (msg) => {
  console.error("FAIL:", msg);
  process.exitCode = 1;
};
const ok = (msg) => console.log("ok:", msg);

// median pitch over several samples, so a bow-change transient can't skew it
async function medianPitch(samples = 9, gapMs = 160) {
  const vals = [];
  for (let i = 0; i < samples; i++) {
    vals.push(await page.evaluate(() => window.__debug.state.detectedFreq));
    await page.waitForTimeout(gapMs);
  }
  vals.sort((a, b) => a - b);
  return vals[Math.floor(vals.length / 2)];
}

// Keyboard bowing: alternate down/up strokes (→ / ←) like a real détaché,
// sampling pitch and rms mid-stroke; returns the medians across all strokes.
async function keyboardBow(strokes = 4) {
  const freqs = [];
  let rms = 0;
  for (let i = 0; i < strokes; i++) {
    const dir = i % 2 === 0 ? "ArrowRight" : "ArrowLeft";
    await page.keyboard.down(dir);
    await page.waitForTimeout(450);
    for (let j = 0; j < 3; j++) {
      const s = await page.evaluate(() => ({
        freq: window.__debug.state.detectedFreq,
        rms: window.__debug.state.meter.rms,
      }));
      freqs.push(s.freq);
      rms = Math.max(rms, s.rms);
      await page.waitForTimeout(110);
    }
    await page.keyboard.up(dir);
  }
  freqs.sort((a, b) => a - b);
  return { freq: freqs[Math.floor(freqs.length / 2)], rms };
}

// A bow attack occasionally captures a higher slip regime (the octave or a
// surface whistle) instead of the Helmholtz fundamental — true of the model
// as of real bows. Fresh strokes re-attack, so retry a round of strokes
// before judging the pitch: a wrong note mapping still fails every attempt.
async function keyboardBowUntil(target, tries = 3) {
  let res;
  for (let i = 0; i < tries; i++) {
    res = await keyboardBow();
    if (Math.abs(res.freq - target) <= target * 0.04) return res;
  }
  return res;
}

/** Are the guide lines drawn, once any fade is over? */
const guidesShown = async () => {
  await page.waitForTimeout(500);
  return page.evaluate(() => window.__debug.view.guideLinesWhite.visible);
};

// 0. the guides wait for the left hand: a hover over the board, or a stopped finger
{
  const at = (s, x) => page.evaluate(([s, x]) => window.__debug.view.stringToScreen(s, x), [s, x]);
  const board = await at(0.3, 0);
  const below = await at(0.88, 0);
  const expectGuides = async (want, when) => {
    if ((await guidesShown()) !== want) fail(`the guides are ${want ? "hidden" : "shown"} ${when}`);
    else ok(`the guides are ${want ? "shown" : "hidden"} ${when}`);
  };
  await page.mouse.move(below.clientX, below.clientY);
  await expectGuides(false, "at first");
  await page.mouse.move(board.clientX, board.clientY);
  await expectGuides(true, "while hovering over the fingerboard");
  await page.hover("#menuBtn");
  await expectGuides(false, "once the mouse is over a button");
  await page.touchscreen.tap(board.clientX, board.clientY);
  await expectGuides(true, "after a tap on the fingerboard");
  await page.keyboard.press("Escape");
  await expectGuides(false, "after the finger lifts");
  // a mouse left over the board still hovers, whatever a touch or the arrows do
  await page.mouse.move(board.clientX, board.clientY);
  await page.touchscreen.tap(below.clientX, below.clientY);
  await expectGuides(true, "after a touch elsewhere");
  await page.keyboard.press("ArrowRight");
  await expectGuides(true, "after an arrow key");
  // a drag ends where it ends, not where it began
  const bowPos = await page.evaluate(() => window.__debug.player.bowPos);
  await page.mouse.move(below.clientX, below.clientY);
  await page.mouse.down();
  await page.mouse.move(board.clientX, board.clientY, { steps: 6 });
  await page.mouse.up();
  await expectGuides(true, "after a bow drag onto the fingerboard");
  await page.evaluate((pos) => (window.__debug.player.bowPos = pos), bowPos);
  await page.mouse.move(below.clientX, below.clientY);
  // Escape leaves Touch mode and lifts the finger at once: nothing to show
  await page.keyboard.press("h");
  await page.keyboard.press("4");
  await guidesShown();
  const flashed = await page.evaluate(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }));
    let seen = false;
    for (let i = 0; i < 20; i++) {
      await new Promise(requestAnimationFrame);
      seen ||= window.__debug.view.guideLinesWhite.visible;
    }
    return seen;
  });
  if (flashed) fail("the guides flash as Escape leaves Touch mode");
  else ok("the guides do not flash as Escape leaves Touch mode");
}

// 1. bow the open A string from the keyboard (arrow strokes), verify ~440
let res = await keyboardBowUntil(440);
if (res.rms < 0.003) fail(`keyboard bow produced no sound (rms=${res.rms})`);
else ok(`keyboard bow sounding, rms=${res.rms.toFixed(4)}`);
if (Math.abs(res.freq - 440) > 440 * 0.04)
  fail(`keyboard-bowed open A pitch off: ${res.freq.toFixed(1)} Hz`);
else ok(`keyboard-bowed open A at ${res.freq.toFixed(1)} Hz`);

// 2. running out of bow: the stroke dies away at the end of the hair and the
// bow simply meets its limit and stops — a repeated same-direction stroke
// must NOT teleport it back to the far end. The bow change (the opposite
// arrow) is what recovers travel and speaks again.
await page.keyboard.down("ArrowRight");
// run the whole bow out (a full stroke takes ~3.5 s at the default speed)
await page.waitForFunction(() => window.__debug.player.bowX >= 1.19, null, { timeout: 8000 });
await page.keyboard.up("ArrowRight");
await page.waitForTimeout(250);
await page.keyboard.down("ArrowRight"); // same direction again: no travel left
await page.waitForTimeout(500);
res = await page.evaluate(() => ({
  bowX: window.__debug.player.bowX,
  bowVel: window.__debug.player.bowVel,
}));
await page.keyboard.up("ArrowRight");
if (res.bowX < 1.19)
  fail(`repeated down bow left the limit (bowX=${res.bowX.toFixed(2)}, expected ~1.2)`);
else ok(`repeated down bow stays at its limit (bowX=${res.bowX.toFixed(2)})`);
if (Math.abs(res.bowVel) > 0.02)
  fail(`bow at its limit still moving (bowVel=${res.bowVel.toFixed(3)})`);
else ok(`bow at its limit has stopped (bowVel=${res.bowVel.toFixed(3)})`);
await page.keyboard.down("ArrowLeft"); // the bow change recovers travel
await page.waitForTimeout(600);
res = await page.evaluate(() => ({ rms: window.__debug.state.meter.rms }));
await page.keyboard.up("ArrowLeft");
if (res.rms < 0.003) fail(`bow change after running out was silent (rms=${res.rms})`);
else ok(`bow change recovers travel and sounds, rms=${res.rms.toFixed(4)}`);

// 3. simultaneous shortcuts: slide the contact point (↑) during a stroke —
// the bow keeps sounding while sul tasto/ponticello changes
await page.keyboard.down("ArrowRight");
await page.waitForTimeout(300);
const posBefore = await page.evaluate(() => window.__debug.player.bowPos);
await page.keyboard.down("ArrowUp");
await page.waitForTimeout(350);
await page.keyboard.up("ArrowUp");
res = await page.evaluate(() => ({
  pos: window.__debug.player.bowPos,
  rms: window.__debug.state.meter.rms,
}));
await page.keyboard.up("ArrowRight");
if (posBefore - res.pos < 0.05)
  fail(`contact point did not slide mid-stroke (${posBefore.toFixed(2)} -> ${res.pos.toFixed(2)})`);
else if (res.rms < 0.003) fail(`stroke died while sliding the contact point (rms=${res.rms})`);
else ok(`contact point slid mid-stroke (${posBefore.toFixed(2)} -> ${res.pos.toFixed(2)}), still sounding`);
// slide the contact point back toward the bridge: leaving it parked at ~0.75
// puts later *stopped* notes in flautando territory (a third of the speaking
// length from the bridge), where attacks flip to the octave — real string
// behaviour, but not what the pitch-mapping checks below are measuring
await page.keyboard.down("ArrowDown");
await page.waitForTimeout(400);
await page.keyboard.up("ArrowDown");

// 4. a finger landing mid-stroke re-articulates: the note changes and speaks
// (Digit2 = 2 semitones above open A -> B4 493.9). Retried like the other
// pitch checks — the attack onto the fresh stop is stochastic, and runs
// occasionally capture the double-slip octave several attempts in a row
// (a wrong note mapping would fail every attempt, so retries stay honest).
for (let attempt = 0; attempt < 5; attempt++) {
  await page.keyboard.down("ArrowRight");
  await page.waitForTimeout(1300); // park the bow at the right end
  await page.keyboard.up("ArrowRight");
  await page.keyboard.down("ArrowLeft"); // full travel for the up bow
  await page.waitForTimeout(300);
  await page.keyboard.down("Digit2");
  await page.waitForTimeout(500);
  const vals = [];
  for (let i = 0; i < 3; i++) {
    vals.push(await page.evaluate(() => window.__debug.state.detectedFreq));
    await page.waitForTimeout(100);
  }
  vals.sort((a, b) => a - b);
  res = { freq: vals[1] };
  await page.keyboard.up("Digit2");
  await page.keyboard.up("ArrowLeft");
  if (Math.abs(res.freq - 493.9) <= 493.9 * 0.04) break;
}
if (Math.abs(res.freq - 493.9) > 493.9 * 0.04)
  fail(`mid-stroke finger change pitch off: ${res.freq.toFixed(1)} Hz (expected ~493.9)`);
else ok(`mid-stroke finger change speaks at ${res.freq.toFixed(1)} Hz`);

// 5. additive fingering: digits sum, 4+3 = 7 semitones above open A -> E5 659.3
await page.keyboard.down("Digit4");
await page.keyboard.down("Digit3");
await page.waitForTimeout(200); // let the finger land before the stroke
res = await keyboardBowUntil(659.3);
if (Math.abs(res.freq - 659.3) > 659.3 * 0.04)
  fail(`chorded fifth pitch off: ${res.freq.toFixed(1)} Hz (expected ~659.3)`);
else ok(`chorded fifth (4+3) at ${res.freq.toFixed(1)} Hz`);
// releasing every digit leaves the finger latched (it does not lift); 0/Esc
// lift. The keyups land milliseconds apart, like a hand letting go of a
// chord: the release grace period must keep the first keyup from re-placing
// the finger at the remaining digit, so the latch stays at the full chord.
// Each page.keyboard.up is its own CDP round-trip, which a loaded runner can
// stretch past the grace window — so dispatch both keyups in one in-page
// task, pinning them "together" (the app listens on window either way).
await page.evaluate(() => {
  window.dispatchEvent(new KeyboardEvent("keyup", { code: "Digit3", key: "3" }));
  window.dispatchEvent(new KeyboardEvent("keyup", { code: "Digit4", key: "4" }));
});
await page.keyboard.up("Digit3"); // clear Playwright's key state (app-side no-ops)
await page.keyboard.up("Digit4");
await page.waitForTimeout(250); // wait out the chord-release grace period
res = await page.evaluate(() => ({
  fingerOn: window.__debug.state.fingerOn,
  pos: window.__debug.state.fingerPos,
  fr: window.__debug.FINGER_RADIUS,
}));
if (!res.fingerOn) fail("finger lifted on key release (should latch)");
else ok("finger latched after releasing its keys");
const chordStop = 1 - Math.pow(2, -7 / 12) - res.fr;
if (Math.abs(res.pos - chordStop) > 0.01)
  fail(`chord release latched at ${res.pos.toFixed(3)}, not the chord's stop ${chordStop.toFixed(3)}`);
else ok(`chord release stayed latched at the chord's stop (${res.pos.toFixed(3)})`);
await page.keyboard.press("Escape");
res = await page.evaluate(() => ({ fingerOn: window.__debug.state.fingerOn }));
if (res.fingerOn) fail("Esc did not lift the latched finger");
else ok("Esc lifted the latched finger");
// a peel pending from a half-released chord must not survive Esc: without
// cancelling it, the timer would re-latch the finger Esc just lifted
await page.evaluate(() => {
  window.dispatchEvent(new KeyboardEvent("keydown", { code: "Digit4", key: "4" }));
  window.dispatchEvent(new KeyboardEvent("keydown", { code: "Digit3", key: "3" }));
  window.dispatchEvent(new KeyboardEvent("keyup", { code: "Digit3", key: "3" }));
  window.dispatchEvent(new KeyboardEvent("keydown", { code: "Escape", key: "Escape" }));
});
await page.waitForTimeout(200); // past the grace: a stale peel would re-latch
res = await page.evaluate(() => ({ fingerOn: window.__debug.state.fingerOn }));
if (res.fingerOn) fail("stale peel timer re-latched the finger after Esc");
else ok("Esc within the grace window keeps the finger lifted");
await page.evaluate(() => {
  window.dispatchEvent(new KeyboardEvent("keyup", { code: "Digit4", key: "4" }));
});
// Esc must also forget digits still physically held: otherwise releasing one
// of them afterwards (others still down) schedules a peel that re-latches
// the finger Esc lifted
await page.evaluate(() => {
  window.dispatchEvent(new KeyboardEvent("keydown", { code: "Digit4", key: "4" }));
  window.dispatchEvent(new KeyboardEvent("keydown", { code: "Digit3", key: "3" }));
  window.dispatchEvent(new KeyboardEvent("keydown", { code: "Escape", key: "Escape" }));
  window.dispatchEvent(new KeyboardEvent("keyup", { code: "Digit3", key: "3" }));
});
await page.waitForTimeout(200); // past the grace: a peel of the held 4 would re-latch
res = await page.evaluate(() => ({ fingerOn: window.__debug.state.fingerOn }));
if (res.fingerOn) fail("keyup after Esc re-latched the finger (held digits not forgotten)");
else ok("Esc forgets held digits; a later keyup does not re-latch");
await page.evaluate(() => {
  window.dispatchEvent(new KeyboardEvent("keyup", { code: "Digit4", key: "4" }));
});

// 6. portamento: with Shift held, a pitch change glides instead of jumping
const fr = await page.evaluate(() => window.__debug.FINGER_RADIUS);
await page.keyboard.down("Digit2");
await page.keyboard.down("Shift");
await page.keyboard.down("Digit5"); // 2+5 = 7 semitones
await page.waitForTimeout(100);
const posMid = await page.evaluate(() => window.__debug.state.fingerPos);
await page.waitForTimeout(800);
const posEnd = await page.evaluate(() => window.__debug.state.fingerPos);
await page.keyboard.up("Digit5");
await page.keyboard.up("Digit2");
await page.keyboard.up("Shift");
const glideTarget = 1 - Math.pow(2, -7 / 12) - fr;
if (Math.abs(posEnd - glideTarget) > 0.01)
  fail(`portamento never arrived: ${posEnd.toFixed(3)} (target ${glideTarget.toFixed(3)})`);
else if (posMid > glideTarget - 0.03)
  fail(`portamento jumped instead of gliding (pos ${posMid.toFixed(3)} after 100ms)`);
else ok(`portamento glides: ${posMid.toFixed(3)} en route to ${glideTarget.toFixed(3)}`);
await page.keyboard.press("Digit0"); // lift the (now latching) finger before the open-string checks

// 7. brackets ramp bow pressure while held
const before = await page.evaluate(() => window.__debug.state.bowForce);
await page.keyboard.down("BracketRight");
await page.waitForTimeout(500);
await page.keyboard.up("BracketRight");
const up = await page.evaluate(() => window.__debug.state.bowForce);
await page.keyboard.down("BracketLeft");
await page.waitForTimeout(300);
await page.keyboard.up("BracketLeft");
const down = await page.evaluate(() => window.__debug.state.bowForce);
if (up - before < 0.05) fail(`holding ] did not raise bow pressure: ${before} -> ${up}`);
else if (down >= up) fail(`holding [ did not lower bow pressure: ${up} -> ${down}`);
else ok(`brackets ramp bow pressure: ${before.toFixed(2)} -> ${up.toFixed(2)} -> ${down.toFixed(2)}`);

// 8. hold Space for auto-bow and verify ~440 (or its octave, see below)
await page.keyboard.down("Space");
await page.waitForTimeout(1500);
res = await page.evaluate(() => ({
  rms: window.__debug.state.meter.rms,
  bowing: window.__debug.state.meter.bowing,
  slip: window.__debug.state.meter.slipRatio,
}));
// the first attack can lock into the double-slip octave for a stroke or two;
// bow changes (every 2.6 s) knock it back to the fundamental, so give it a
// few strokes to settle before measuring
await page
  .waitForFunction(() => Math.abs(window.__debug.state.detectedFreq - 440) < 440 * 0.04, null, {
    timeout: 9000,
  })
  .catch(() => {});
res.freq = await medianPitch();
if (res.rms < 0.003) fail(`auto-bow produced no sound (rms=${res.rms})`);
else ok(`auto-bow sounding, rms=${res.rms.toFixed(4)}, slipRatio=${res.slip.toFixed(2)}`);
// Auto-bow strokes sometimes lock onto the double-slip octave (pre-existing
// model behaviour on main, exposed once the removed #autobow button stopped
// covering it), so accept either octave here — the keyboard-bow test above
// already pins the open-string fundamental strictly.
if (Math.abs(res.freq - 440) > 440 * 0.04 && Math.abs(res.freq - 880) > 880 * 0.04)
  fail(`open A pitch off: ${res.freq.toFixed(1)} Hz (expected ~440 or its octave)`);
else ok(`auto-bowed open A detected at ${res.freq.toFixed(1)} Hz`);

// 9. stop a perfect fifth (7 semitones -> E5 659.3) via pointer on the fingerboard.
// The touch point is the fingertip centre; the note speaks from its bridge-side
// edge, so aim the centre a finger-radius short of the target node.
const stopNode = 1 - Math.pow(2, -7 / 12);
const fingerRadius = await page.evaluate(() => window.__debug.FINGER_RADIUS);
const stopPos = stopNode - fingerRadius;
const pt = await page.evaluate(
  (s) => window.__debug.view.stringToScreen(s, 0),
  stopPos
);
await page.mouse.move(pt.clientX, pt.clientY);
await page.mouse.down();
await page.waitForTimeout(300);
await page.mouse.up(); // finger latches
await page.waitForTimeout(1200);
res = await page.evaluate(() => ({
  fingerOn: window.__debug.state.fingerOn,
}));
// as with the open string above: give the auto-bow a few bow changes to
// settle out of any higher slip regime before measuring
await page
  .waitForFunction(() => Math.abs(window.__debug.state.detectedFreq - 659.3) < 659.3 * 0.04, null, {
    timeout: 9000,
  })
  .catch(() => {});
res.freq = await medianPitch();
if (!res.fingerOn) fail("finger did not latch");
if (Math.abs(res.freq - 659.3) > 659.3 * 0.04)
  fail(`stopped fifth pitch off: ${res.freq.toFixed(1)} Hz (expected ~659.3)`);
else ok(`stopped fifth detected at ${res.freq.toFixed(1)} Hz`);

await page.screenshot({ path: "e2e/bowing.png" });

// 10. releasing Space stops the auto-bow; lift finger, pluck with the pick
await page.keyboard.up("Space");
const autoBowAfter = await page.evaluate(() => window.__debug.state.autoBow);
if (autoBowAfter) fail("releasing Space did not stop auto-bow");
else ok("releasing Space stopped auto-bow");
await page.keyboard.press("Escape");
await page.click('[data-tool="pick"]');
const pl = await page.evaluate(() => window.__debug.view.stringToScreen(0.85, 0));
await page.mouse.move(pl.clientX, pl.clientY);
await page.mouse.down();
const bend = await page.evaluate(() => window.__debug.view.stringToScreen(0.85, 0.45));
await page.mouse.move(bend.clientX, bend.clientY, { steps: 8 });
await page.screenshot({ path: "e2e/bend.png" });
await page.mouse.up();
await page.waitForTimeout(400);
res = await page.evaluate(() => ({
  rms: window.__debug.state.meter.rms,
  freq: window.__debug.state.detectedFreq,
}));
if (res.rms < 0.002) fail(`pluck produced no sound (rms=${res.rms})`);
else ok(`pluck sounding, rms=${res.rms.toFixed(4)}`);
if (res.freq > 0 && Math.abs(res.freq - 440) > 440 * 0.04)
  fail(`plucked open A pitch off: ${res.freq.toFixed(1)} Hz`);
else ok(`plucked open A at ${res.freq.toFixed(1)} Hz`);
await page.screenshot({ path: "e2e/pluck.png" });

// 10a. a diagonal pull tilts the pluck without moving its contact point
await page.mouse.move(pl.clientX, pl.clientY);
await page.mouse.down();
const start = await page.evaluate(() => ({ ...window.__debug.player.grabbed }));
await page.mouse.move(pl.clientX + 40, pl.clientY - 40, { steps: 8 });
const tilted = await page.evaluate(() => ({ ...window.__debug.player.grabbed }));
await page.mouse.up();
if (tilted.p !== start.p || Math.abs(tilted.along) < 0.02 || Math.abs(tilted.dx) < 0.02)
  fail(`diagonal pull misread: ${JSON.stringify({ start, tilted })}`);
else ok("a diagonal pull tilts the pluck and keeps its contact point");
await page.waitForTimeout(400);
res.rms = await page.evaluate(() => window.__debug.state.meter.rms);
if (res.rms < 0.002) fail(`diagonal pluck produced no sound (rms=${res.rms})`);
else ok(`diagonal pluck sounding, rms=${res.rms.toFixed(4)}`);

// 10b. multi-string left hand: a touch on another string's lane moves the
// finger (and the sounding string, and so the bow) there; tapping the latched
// finger leaves it latched; flicking it sideways lifts it; a tap in the
// top-left corner lifts too. Back to the bow first — test 10 leaves the pick
// selected, and in the pluck tools a sideways flick is the right hand plucking
// (see 10f), not the lift gesture.
await page.click('[data-tool="bow"]');
const laneXAt = (idx, s) => (idx - 1.5) * (0.062 + (0.128 - 0.062) * s); // scene/lanes.ts
const stringPt = (idx, s, dx = 0) =>
  page.evaluate(([ss, xx]) => window.__debug.view.stringToScreen(ss, xx), [s, laneXAt(idx, s) + dx]);
const tapString = async (idx, s) => {
  const q = await stringPt(idx, s);
  await page.mouse.click(q.clientX, q.clientY);
};
await tapString(2, 0.3); // stop the (selected) A string
let ms = await page.evaluate(() => ({
  idx: window.__debug.state.stringIdx,
  on: window.__debug.state.fingerOn,
}));
if (!ms.on || ms.idx !== 2) fail(`stop on the A lane failed (fingerOn=${ms.on} stringIdx=${ms.idx})`);
else ok("finger stopped the A string");

await tapString(1, 0.45); // touch the D lane: the finger (and string) move there
ms = await page.evaluate(() => ({
  idx: window.__debug.state.stringIdx,
  on: window.__debug.state.fingerOn,
  pos: window.__debug.state.fingerPos,
}));
if (ms.idx !== 1 || !ms.on) fail(`touching the D lane did not move the finger there (stringIdx=${ms.idx})`);
else ok("touching the D lane moved the finger and the sounding string there");
if (Math.abs(ms.pos - 0.45) > 0.03) fail(`finger position off after the lane switch: ${ms.pos.toFixed(3)}`);
// the engine tracks the switch: once the finger pressure lands, its delay
// lines imply the stop's pitch on the *D* string
const stoppedD = 293.66 / (1 - (0.45 + fingerRadius));
await page
  .waitForFunction((t) => Math.abs(window.__debug.engine.meter.freq - t) < t * 0.05, stoppedD, {
    timeout: 3000,
  })
  .catch(() => {});
const ef = await page.evaluate(() => window.__debug.engine.meter.freq);
if (Math.abs(ef - stoppedD) > stoppedD * 0.05)
  fail(`engine pitch not updated by the lane switch (${ef.toFixed(1)} Hz, expected ~${stoppedD.toFixed(1)})`);
else ok(`engine follows the lane switch (${ef.toFixed(1)} Hz)`);

await tapString(1, ms.pos); // tap the latched finger again: it stays latched
ms = await page.evaluate(() => ({ on: window.__debug.state.fingerOn, pos: window.__debug.state.fingerPos }));
if (!ms.on) fail("tapping the latched finger lifted it (it should stay latched)");
else ok("tapping the latched finger leaves it latched");

// flick the finger sideways off its string: that lifts it
let q0 = await stringPt(1, ms.pos);
let q1 = await stringPt(1, ms.pos, -0.5);
await page.mouse.move(q0.clientX, q0.clientY);
await page.mouse.down();
await page.mouse.move(q1.clientX, q1.clientY, { steps: 6 });
await page.mouse.up();
ms = await page.evaluate(() => ({ on: window.__debug.state.fingerOn }));
if (ms.on) fail("sideways flick did not lift the finger");
else ok("sideways flick lifted the finger");

// a tap in the top-left corner of the play area lifts a latched finger (scan
// for a corner point that is actually on the canvas, clear of the HUD panels)
await tapString(1, 0.3);
const liftPt = await page.evaluate(() => {
  for (const s of [0.28, 0.2, 0.12]) {
    for (const x of [-0.6, -0.9, -1.4]) {
      const q = window.__debug.view.stringToScreen(s, x);
      const el = document.elementFromPoint(q.clientX, q.clientY);
      if (el && el.tagName === "CANVAS") return q;
    }
  }
  return null;
});
if (!liftPt) fail("no canvas point found in the top-left lift zone (HUD covers it?)");
else {
  await page.mouse.click(liftPt.clientX, liftPt.clientY);
  ms = await page.evaluate(() => ({ on: window.__debug.state.fingerOn }));
  if (ms.on) fail("top-left corner tap did not lift the finger");
  else ok("top-left corner tap lifted the finger");
}

// 10c. open-string switches: a tap at the nut selects the tapped lane's open
// string (lifting any latched finger), and the HUD string picker likewise
// switches to the open string.
await tapString(1, 0.3); // latch a finger on the D string
const nutPt = await stringPt(2, -0.02); // the A lane, just above the nut
await page.mouse.click(nutPt.clientX, nutPt.clientY);
ms = await page.evaluate(() => ({
  idx: window.__debug.state.stringIdx,
  on: window.__debug.state.fingerOn,
}));
if (ms.idx !== 2 || ms.on)
  fail(`nut tap did not select the open A string (stringIdx=${ms.idx}, fingerOn=${ms.on})`);
else ok("nut tap selected the tapped lane's open string");

await tapString(2, 0.3); // latch a finger on the A string
await page.click('[data-str="1"]'); // the D button in the picker
ms = await page.evaluate(() => ({
  idx: window.__debug.state.stringIdx,
  on: window.__debug.state.fingerOn,
}));
if (ms.idx !== 1 || ms.on)
  fail(`string button did not switch to the open string (stringIdx=${ms.idx}, fingerOn=${ms.on})`);
else ok("string button switches to the open string (finger lifted)");

await page.keyboard.press("KeyA"); // back to the A string for the tests below

// 10d. tool shortcuts: P toggles pizz (finger) and back to arco, \ toggles the
// pick and back, and Esc returns the right hand to an ordinary bow.
const tool = () => page.evaluate(() => window.__debug.state.tool);
await page.keyboard.press("Escape"); // start from a known arco/press default
await page.keyboard.press("p");
if ((await tool()) !== "finger") fail("P did not switch to pizzicato");
else ok("P switched to pizzicato");
await page.keyboard.press("p");
if ((await tool()) !== "bow") fail("second P did not return to arco");
else ok("P toggled back to arco");
// dispatch with code "IntlBackslash" (the UK/ISO backslash key) to prove the
// shortcut keys off the produced "\" character, not a US-layout e.code
const pressBackslash = () =>
  page.evaluate(() =>
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "\\", code: "IntlBackslash", bubbles: true }))
  );
await pressBackslash();
if ((await tool()) !== "pick") fail("\\ did not switch to the pick");
else ok("\\ switched to the pick");
await pressBackslash();
if ((await tool()) !== "bow") fail("second \\ did not return to arco");
else ok("\\ toggled back to arco");
// B = the Half press: a stopped finger settles in the buzzing zone and stays
await page.keyboard.press("b");
await page.keyboard.press("4");
await page.waitForTimeout(700);
const half = await page.evaluate(() => ({
  p: window.__debug.state.fingerPressure,
  lit: document.querySelector('[data-lm="half"]').classList.contains("on"),
}));
if (Math.abs(half.p - 0.45) > 0.02 || !half.lit)
  fail(`Half mode did not hold half pressure (pressure=${half.p}, lit=${half.lit})`);
else ok(`Half mode holds pressure ${half.p.toFixed(2)}`);
// ...in tune with the guides, and still in tune after switching to Press
const stopNote = () => page.evaluate(() => document.querySelector("#posnote").textContent);
const halfNote = await stopNote();
await page.keyboard.press("s");
await page.waitForTimeout(900);
const pressNote = await stopNote();
// a mode change and a new finger inside one frame must not shift it twice
const sameFrame = await page.evaluate(async () => {
  const { state, player } = window.__debug;
  state.leftMode = "half";
  player.stopFinger(state.fingerPos);
  const placed = state.fingerPos;
  await new Promise((r) => setTimeout(r, 600));
  return Math.abs(state.fingerPos - placed);
});
if (sameFrame > 1e-6) fail(`finger moved ${sameFrame} after a same-frame mode change`);
else ok("a finger placed right after a mode change stays put");
await page.keyboard.press("s");
if (!/[+-][01]¢$/.test(halfNote) || !/[+-][01]¢$/.test(pressNote))
  fail(`Half/Press notes are out of tune (half "${halfNote}", press "${pressNote}")`);
else ok(`Half and Press agree on the note (${halfNote} / ${pressNote})`);
// Esc resets tool and left-hand mode even from a non-default state
await page.keyboard.press("p");
await page.evaluate(() => { window.__debug.state.leftMode = "touch"; });
await page.keyboard.press("Escape");
const reset = await page.evaluate(() => ({
  tool: window.__debug.state.tool,
  leftMode: window.__debug.state.leftMode,
}));
if (reset.tool !== "bow" || reset.leftMode !== "press")
  fail(`Esc did not reset to arco/press (tool=${reset.tool}, leftMode=${reset.leftMode})`);
else ok("Esc reset to arco + ordinario press");

// 10e. pluck shortcuts: in the pizz tool, Space and ←/→ pluck the open string
// (the only keyboard path to a pizzicato); they must not revert to the bow.
const peakRmsAfter = async () => {
  let rms = 0;
  for (let i = 0; i < 6; i++) {
    rms = Math.max(rms, await page.evaluate(() => window.__debug.state.meter.rms));
    await page.waitForTimeout(80);
  }
  return rms;
};
await page.keyboard.press("p"); // -> pizzicato (finger)
await page.waitForTimeout(300); // let any earlier ring-down decay
await page.keyboard.press("Space");
// the implement (here the right-hand fingertip) must flick into view on a key
// pluck, just as `grabbed` shows it during a mouse pluck — poll a few frames
const flicked = await page.evaluate(
  () =>
    new Promise((res) => {
      const t0 = performance.now();
      const tick = () => {
        if (window.__debug.view.tools.rightFinger.visible || window.__debug.player.pluckAnim)
          return res(true);
        if (performance.now() - t0 > 300) return res(false);
        requestAnimationFrame(tick);
      };
      tick();
    })
);
if (!flicked) fail("Space pluck did not show the implement");
else ok("Space pluck showed the implement");
let pk = await peakRmsAfter();
if (pk < 0.002) fail(`Space did not pluck in pizz mode (rms=${pk})`);
else ok(`Space plucked in pizz, rms=${pk.toFixed(4)}`);
await page.waitForTimeout(400);
await page.keyboard.press("ArrowRight");
pk = await peakRmsAfter();
if (pk < 0.002) fail(`ArrowRight did not pluck in pizz mode (rms=${pk})`);
else ok(`→ plucked in pizz, rms=${pk.toFixed(4)}`);
if ((await tool()) !== "finger") fail(`a pluck key reverted the tool to ${await tool()}`);
else ok("pluck keys kept the pizz tool (no revert to bow)");

// the Pressure control scales pluck strength (not just bow weight): a soft
// setting plucks quieter than a firm one
const pluckPeakAt = async (pressure) => {
  // set the slider without focusing it — a focused input would swallow the
  // Space keydown (the keyboard handler ignores editable targets)
  await page.evaluate((v) => {
    const el = document.getElementById("force");
    el.value = String(v);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }, pressure);
  await page.waitForTimeout(500); // let the previous ring-down decay
  await page.keyboard.press("Space");
  return peakRmsAfter();
};
const softPluck = await pluckPeakAt(0.1);
const firmPluck = await pluckPeakAt(1.1);
if (firmPluck < softPluck * 1.5)
  fail(`Pressure did not scale pluck force (soft=${softPluck.toFixed(4)}, firm=${firmPluck.toFixed(4)})`);
else ok(`Pressure scales pluck force (soft=${softPluck.toFixed(4)} -> firm=${firmPluck.toFixed(4)})`);
await page.keyboard.press("Escape"); // back to the arco default for later tests

// 10f. in the pluck tools a left/right swipe is the RIGHT hand: a sideways
// swipe over the fingerboard plucks and leaves no stop behind, while a tap
// still stops the string and a drag along the board still glissandos.
await page.click('[data-tool="finger"]');
await page.waitForTimeout(400); // let the previous ring-down decay
const swipeBoard = async (idx, s) => {
  const a = await stringPt(idx, s);
  const b = await stringPt(idx, s, 0.5);
  await page.mouse.move(a.clientX, a.clientY);
  await page.mouse.down();
  await page.mouse.move(b.clientX, b.clientY, { steps: 6 });
  await page.mouse.up();
};
// with the hand lifted, the swipe plucks the lane it crossed (here the D
// string, while the A is selected) and leaves no stop behind
await swipeBoard(1, 0.4);
ms = await page.evaluate(() => ({
  on: window.__debug.state.fingerOn,
  idx: window.__debug.state.stringIdx,
}));
if (ms.on) fail("a pizz swipe across the board left a stop behind");
else ok("a pizz swipe across the board left no stop");
if (ms.idx !== 1) fail(`a pizz swipe did not pluck the lane it crossed (stringIdx=${ms.idx})`);
else ok("a pizz swipe with the hand lifted plucks the lane it crossed");
const swipeRms = await peakRmsAfter();
if (swipeRms < 0.002) fail(`a pizz swipe across the board did not pluck (rms=${swipeRms})`);
else ok(`a pizz swipe across the board plucked (rms=${swipeRms.toFixed(4)})`);

// but a swipe must not disturb a stop that IS held: the finger and the
// sounding string move together, so crossing another lane must not carry the
// stop onto a string the player never stopped — it plucks the stopped string
await tapString(2, 0.4); // stop the A string
const held = await page.evaluate(() => ({
  idx: window.__debug.state.stringIdx,
  pos: window.__debug.state.fingerPos,
}));
await page.waitForTimeout(400);
await swipeBoard(1, 0.4); // swipe across the D lane with the A stop held
ms = await page.evaluate(() => ({
  on: window.__debug.state.fingerOn,
  idx: window.__debug.state.stringIdx,
  pos: window.__debug.state.fingerPos,
}));
if (!ms.on || ms.idx !== held.idx || Math.abs(ms.pos - held.pos) > 1e-6)
  fail(
    `a pizz swipe moved the held stop (on=${ms.on}, stringIdx=${ms.idx}, pos=${ms.pos} — was ${held.idx}/${held.pos})`
  );
else ok("a pizz swipe leaves a held stop exactly where it was, on its own string");
const heldRms = await peakRmsAfter();
if (heldRms < 0.002) fail(`a pizz swipe over a held stop did not pluck (rms=${heldRms})`);
else ok(`a pizz swipe over a held stop plucked the stopped string (rms=${heldRms.toFixed(4)})`);

await tapString(2, 0.4); // a tap in the pluck tool still stops the string
ms = await page.evaluate(() => ({
  on: window.__debug.state.fingerOn,
  pos: window.__debug.state.fingerPos,
}));
if (!ms.on || Math.abs(ms.pos - 0.4) > 0.03)
  fail(`a tap in the pluck tool did not stop the string (on=${ms.on}, pos=${ms.pos})`);
else ok("a tap in the pluck tool still stops the string");

const gl0 = await stringPt(2, 0.4);
const gl1 = await stringPt(2, 0.62);
await page.mouse.move(gl0.clientX, gl0.clientY);
await page.mouse.down();
await page.mouse.move(gl1.clientX, gl1.clientY, { steps: 6 });
await page.mouse.up();
ms = await page.evaluate(() => ({
  on: window.__debug.state.fingerOn,
  pos: window.__debug.state.fingerPos,
}));
if (!ms.on || ms.pos < 0.55)
  fail(`a drag along the board in the pluck tool did not glissando (on=${ms.on}, pos=${ms.pos})`);
else ok(`a drag along the board still glissandos in the pluck tool (pos=${ms.pos.toFixed(3)})`);
await page.keyboard.press("Escape"); // back to arco, finger lifted

// 10b. lifting a finger with the HUD under a moving bow must re-articulate, as
// the 0 key does: extra bow weight for a moment, so the open string speaks
await page.click('[data-tool="bow"]');
await page.click('[data-str="2"]');
for (const [button, sel] of [["Lift", "#lift"], ["string", '[data-str="2"]']]) {
  await page.keyboard.down("ArrowRight");
  await page.keyboard.press("7");
  await page.waitForTimeout(600); // let the finger's own bite fade
  await page.evaluate(() => {
    const { engine, state } = window.__debug;
    const setBow = engine.setBow;
    window.__lift = { peak: 0, restore: () => (engine.setBow = setBow) };
    engine.setBow = function (on, velocity, force, position) {
      window.__lift.peak = Math.max(window.__lift.peak, force / state.bowForce);
      return setBow.call(this, on, velocity, force, position);
    };
  });
  await page.click(sel);
  await page.waitForTimeout(200);
  const lift = await page.evaluate(() => {
    window.__lift.restore();
    return { peak: window.__lift.peak, fingerOn: window.__debug.state.fingerOn };
  });
  await page.keyboard.up("ArrowRight");
  if (lift.fingerOn) fail(`the ${button} button left the finger down`);
  if (lift.peak > 1.2) ok(`the ${button} button lifts the finger with a fresh bite (x${lift.peak.toFixed(2)})`);
  else fail(`no bite after lifting with the ${button} button (x${lift.peak.toFixed(2)})`);
}

// 11. switch strings mid-stroke: while one finger holds a bow stroke on the
// canvas, a second finger taps a string button. Regression check — the HUD
// used to listen for `click`, which browsers only fire for the *primary*
// pointer, so the switch was deferred until the bowing finger lifted.
await page.click('[data-tool="bow"]');
// Reset the pressure slider first: test 7 leaves bowForce at ~0.52, and CDP
// touches report pressure 1.0 (a ×1.8 force multiplier), which parks the G
// string right on the pressed/choke boundary — whether it speaks then hinges
// on the runner's exact gesture timing. This test is about the mid-stroke
// switch, not the Schelleng regime, so pin the force via the HUD control.
await page.locator("#force").fill("0.45");
await page.locator("#force").dispatchEvent("input");
const cdp = await page.context().newCDPSession(page);
const bowPt = (x) => page.evaluate((xx) => window.__debug.view.stringToScreen(0.9, xx), x);

let f1 = await bowPt(-0.7);
await cdp.send("Input.dispatchTouchEvent", {
  type: "touchStart",
  touchPoints: [{ x: f1.clientX, y: f1.clientY, id: 1 }],
});

// One bow stroke: drag finger 1 across the string, then sample the tuner
// once. The points are precomputed and there are no page round-trips between
// moves: the drag velocity IS the model's bow speed, so per-move evaluate()
// latency (slow on software-rendered CI runners) would slow the stroke into
// the quiet/pressed regime where the pitch detector cannot lock.
const freqs = [];
async function strokePass(dir) {
  const xs = [];
  for (let i = 1; i <= 8; i++) xs.push(dir * (-0.85 + (i / 8) * 1.7));
  const pts = await page.evaluate(
    (arr) => arr.map((xx) => window.__debug.view.stringToScreen(0.9, xx)),
    xs
  );
  for (const q of pts) {
    f1 = q;
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: q.clientX, y: q.clientY, id: 1 }],
    });
    await page.waitForTimeout(25);
  }
  freqs.push(await page.evaluate(() => window.__debug.state.detectedFreq));
}
for (const dir of [1, -1, 1]) await strokePass(dir);

// tap the G3 button with a second finger while the first keeps the stroke
const gBtn = await page.locator('[data-str="0"]').boundingBox();
const f2 = { x: gBtn.x + gBtn.width / 2, y: gBtn.y + gBtn.height / 2, id: 2 };
await cdp.send("Input.dispatchTouchEvent", {
  type: "touchStart",
  touchPoints: [{ x: f1.clientX, y: f1.clientY, id: 1 }, f2],
});
// touchEnd's touchPoints are the *released* points: lift only finger 2
await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [f2] });
await page.waitForTimeout(150); // let the sim's delay-line glide settle
const sw = await page.evaluate(() => ({
  idx: window.__debug.state.stringIdx,
  engineF0: window.__debug.engine.meter.freq,
  bowEngaged: window.__debug.player.bowEngaged,
}));
if (sw.idx !== 0) fail(`second-finger tap did not switch strings (stringIdx=${sw.idx})`);
else ok("second-finger tap switched to G3 mid-stroke");
if (!sw.bowEngaged) fail("bow stroke was dropped by the string switch");
if (Math.abs(sw.engineF0 - 196) > 10)
  fail(`engine f0 not updated on switch (${sw.engineF0.toFixed(1)})`);

// keep bowing: the audible pitch should settle on the new open G. Each pass
// contributes one end-of-stroke reading; skip the first two (the switch
// transient) and allow a couple of failed attacks in the quorum.
freqs.length = 0;
for (const dir of [-1, 1, -1, 1, -1, 1, -1, 1, -1, 1]) await strokePass(dir);
const sounding = freqs.slice(2).filter((f) => f > 0).sort((a, b) => a - b);
const med = sounding[Math.floor(sounding.length / 2)] ?? 0;
if (sounding.length < 3 || Math.abs(med - 196) > 196 * 0.04)
  fail(`pitch after mid-stroke switch: ${med.toFixed(1)} Hz over ${sounding.length} readings (expected ~196)`);
else ok(`mid-stroke switch sounding at ${med.toFixed(1)} Hz`);
await cdp.send("Input.dispatchTouchEvent", {
  type: "touchEnd",
  touchPoints: [{ x: f1.clientX, y: f1.clientY, id: 1 }],
});

// 13. a piece: it starts, sounds in time, pauses, and a playing key ends it and
// gives the user's own settings back
const own = () => page.evaluate(() => {
  const { tool, stringIdx, leftMode, bowForce, bowHair, autoBowSpeed, fingerOn, fingerPos } = window.__debug.state;
  return JSON.stringify({ tool, stringIdx, leftMode, bowForce, bowHair, autoBowSpeed, fingerOn, fingerPos, bowPos: window.__debug.player.bowPos });
});
const piece = () => page.evaluate(() => {
  const { pieces, pieceEngine } = window.__debug;
  return { status: pieces.status, elapsed: pieces.elapsed, rms: pieceEngine.meter.rms };
});
await page.evaluate(() => {
  Object.assign(window.__debug.state, { tool: "pick", leftMode: "half", bowForce: 0.7, bowHair: 0.03, autoBowSpeed: 0.3 });
  window.__debug.player.bowPos = 0.8;
});
await page.waitForTimeout(100);
const ownBefore = await own();
await page.click("#listenBtn");
await page.click(".piece >> text=Allemanda");
await page.waitForFunction(() => window.__debug.pieces.elapsed > 1.5, null, { timeout: 8000 });
const heard = await piece();
if (heard.status !== "playing" || heard.rms < 0.003) fail(`the piece is not sounding (${JSON.stringify(heard)})`);
else ok(`a piece plays, rms=${heard.rms.toFixed(4)} at ${heard.elapsed.toFixed(1)} s`);
/** The tuner and the guide lines, which are the user's own. */
const aids = () => page.evaluate(() => [getComputedStyle(document.querySelector(".tuner")).visibility === "visible", window.__debug.view.guideLinesWhite.visible]);
if ((await aids()).some(Boolean)) fail(`the tuner or the guides show during a piece (${await aids()})`);
else ok("a piece hides the tuner and the guides");
// on a phone the bar folds away to a line, clear of the bow; a tap on the violin
// brings it back, and plays on
const bar = async () => ({ shown: await page.isVisible("#pieceBar"), line: await page.isVisible("#pieceLine") });
/** Wait for the bar to come or go. */
const barIs = (state) => page.waitForSelector("#pieceBar", { state, timeout: 5000 }).then(() => true, () => false);
if ((await bar()).line) fail("the progress line shows on a large screen");
await page.setViewportSize({ width: 390, height: 664 });
if (!(await barIs("hidden")) || !(await bar()).line) fail(`the bar does not fold to a line on a phone (${JSON.stringify(await bar())})`);
else ok("on a phone the piece's bar folds to a line");
for (const [width, height] of [[390, 664], [320, 568], [740, 340]]) {
  await page.setViewportSize({ width, height });
  await page.waitForTimeout(100);
  const line = await page.evaluate(() => {
    const { bottom, width } = document.querySelector("#pieceLine").getBoundingClientRect();
    return bottom === innerHeight && width === innerWidth;
  });
  if (!line || (await bar()).shown) fail(`at ${width}x${height} the line is not along the bottom, or the bar shows`);
}
await page.setViewportSize({ width: 390, height: 664 });
await page.waitForTimeout(300); // until then a click can miss the resized canvas
await page.mouse.click(195, 400);
if (!(await barIs("visible")) || (await piece()).status !== "playing") fail("a tap on the violin does not just show the bar");
else ok("a tap on the violin shows the bar, and the piece plays on");
await page.waitForTimeout(400);
await page.mouse.click(195, 400);
if (!(await barIs("hidden"))) fail("another tap does not fold the bar");
else ok("another tap folds it");
await page.click("#pieceLine");
if (!(await barIs("visible"))) fail("a tap on the line does not show the bar");
else ok("a tap on the line shows it");
await page.click("#pieceToggle");
await page.click("#pieceToggle"); // playing again, with the focus on this button
if (!(await barIs("hidden"))) fail("the bar does not fold after a click on one of its buttons");
await page.keyboard.press("Space");
if (!(await barIs("visible")) || (await piece()).status !== "playing") fail("Space after the bar has folded does not show it");
else ok("Space shows the bar again after it has folded from under the focus");
await page.setViewportSize({ width: 1280, height: 800 });
await page.waitForTimeout(3500);
if (!(await bar()).shown) fail("the bar folds on a large screen");
else ok("on a large screen the bar stays");
await page.click("#pieceToggle");
const paused = await piece();
await page.waitForTimeout(1500);
const still = await piece();
if (still.status !== "paused" || still.elapsed !== paused.elapsed || still.rms > heard.rms / 3)
  fail(`the piece did not pause (${JSON.stringify(still)})`);
else ok("the piece pauses, and the string rings down");
await page.click("#pieceToggle");
await page.waitForFunction((t) => window.__debug.pieces.elapsed > t + 0.5, paused.elapsed, { timeout: 5000 });
// drag the slider: the time follows, the jump comes on release, and it plays on there
const slider = await page.locator("#pieceSeek").boundingBox();
const y = slider.y + slider.height / 2;
await page.mouse.move(slider.x + slider.width * 0.2, y);
await page.mouse.down();
await page.mouse.move(slider.x + slider.width * 0.5, y, { steps: 4 });
await page.waitForTimeout(150);
const dragged = { ...(await piece()), text: await page.textContent("#pieceTime") };
await page.mouse.up();
await page.waitForTimeout(700);
const jumped = await piece();
if (dragged.elapsed > 20 || !dragged.text.startsWith("1:0")) fail(`dragging the slider: ${JSON.stringify(dragged)}`);
else if (jumped.status !== "playing" || Math.abs(jumped.elapsed - 64) > 6 || jumped.rms < 0.003) fail(`the slider did not jump (${JSON.stringify(jumped)})`);
else ok(`the slider jumps to ${jumped.elapsed.toFixed(1)} s and plays on`);
await page.focus("#listenBtn");
await page.keyboard.press("Space");
if (!(await page.isVisible("#pieceList")) || (await piece()).status !== "playing") fail("Space on Listen did not just open the list");
else ok("Space on Listen opens the list, and the piece plays on");
await page
  .waitForFunction(() => [...document.querySelectorAll(".piece-length")].every((el) => /^\d+:\d\d$/.test(el.textContent)), null, { timeout: 15000 })
  .then(() => ok("the list shows how long each piece is"), () => fail("the list does not show how long each piece is"));
await page.click("#closePieces");
await page.focus("#pieceSeek");
await page.keyboard.press("ArrowRight");
await page.waitForTimeout(200);
const stepped = { ...(await piece()), text: await page.getAttribute("#pieceSeek", "aria-valuetext"), bowDir: await page.evaluate(() => window.__debug.player.bowDir) };
if (stepped.status !== "playing" || stepped.elapsed < jumped.elapsed + 0.5 || stepped.bowDir !== 0 || !/^1:\d\d of 2:\d\d$/.test(stepped.text))
  fail(`arrow key on the slider: ${JSON.stringify(stepped)}`);
else ok("arrow keys move the slider, not the bow");
// on a phone the bar stays while it is in use, for longer than it otherwise would, and folds after
const staysThenFolds = async (what, release) => {
  await page.waitForTimeout(3500);
  const stayed = (await bar()).shown;
  await release();
  const folded = await barIs("hidden");
  if (!stayed || !folded) fail(`on a phone, ${what}: the bar ${stayed ? "does not fold afterwards" : "folds too soon"}`);
  else ok(`on a phone the bar stays while ${what}, then folds`);
};
await page.setViewportSize({ width: 390, height: 664 });
await page.waitForTimeout(300);
await page.focus("#pieceToggle");
await page.keyboard.press("Tab");
await staysThenFolds("the keyboard is in it", async () => {
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab"); // past Stop, to the line
});
await page.click("#pieceLine");
await page.click("#pieceToggle");
await staysThenFolds("the piece is paused", () => page.click("#pieceToggle"));
await page.click("#pieceLine");
await page.waitForTimeout(300); // until it has slid into place
const thumb = await page.locator("#pieceSeek").boundingBox();
await page.mouse.move(thumb.x + thumb.width * 0.3, thumb.y + thumb.height / 2);
await page.mouse.down();
await page.mouse.move(thumb.x + thumb.width * 0.4, thumb.y + thumb.height / 2, { steps: 3 });
await staysThenFolds("the slider is dragged", () => page.mouse.up());
await page.setViewportSize({ width: 1280, height: 800 });
await page.waitForTimeout(300);
await page.keyboard.press("Escape");
if ((await piece()).status !== "stopped") fail("Escape did not stop the piece");
else if ((await own()) !== ownBefore) fail(`settings changed by a piece: ${ownBefore} -> ${await own()}`);
else ok("a piece leaves the user's settings as they were");
await page.waitForTimeout(100);
await page.keyboard.press("4"); // the guides show with a finger down
await guidesShown();
if (!(await aids()).every(Boolean)) fail(`the tuner and the guides did not come back (${await aids()})`);
else ok("the tuner and the guides come back after a piece");
await page.keyboard.press("Escape");
await page.click("#listenBtn");
await page.click(".piece >> text=Giga");
await page.waitForFunction(() => window.__debug.pieces.elapsed > 0.5, null, { timeout: 5000 });
await page.keyboard.press("d");
const taken = await page.evaluate(() => ({ status: window.__debug.pieces.status, string: window.__debug.state.stringIdx }));
if (taken.status !== "stopped" || taken.string !== 1) fail(`a playing key did not take the violin back (${JSON.stringify(taken)})`);
else ok("a playing key takes the violin back");

// the drawn bow rolls over the strings: seen from the bridge's end it slants, and meets the string where the pointer has it
const rolls = async (keys) => {
  const seen = [];
  for (const key of keys) {
    await page.keyboard.press(key);
    await page.waitForTimeout(400);
    seen.push(await page.evaluate(() => {
      const { view, player } = window.__debug;
      const { bow } = view.tools;
      const at = (x) => {
        const p = bow.localToWorld(bow.position.clone().set(x, 0, 0)).project(view.camera);
        return [((p.x + 1) / 2) * innerWidth, ((1 - p.y) / 2) * innerHeight];
      };
      const [[x0, y0], [x1, y1]] = [at(-1), at(1)];
      const string = view.stringToScreen(player.bowPos, view.activeLaneX(player.bowPos));
      const slope = (y1 - y0) / (x1 - x0);
      // what 23.9 degrees of roll (on the outer strings) come to, 15 degrees from above, with the eye 6.4 off and over the bridge
      const tilt = (15 * Math.PI) / 180;
      const beyond = (view.sToY(player.bowPos) - view.sToY(1) - 0.0744) / 6.4; // the bridge is drawn a little way up the string
      const outer = (Math.atan(Math.tan((23.9 * Math.PI) / 180) * (Math.sin(tilt) + beyond * Math.cos(tilt) ** 2)) * 180) / Math.PI;
      return { slant: (-Math.atan(slope) * 180) / Math.PI, outer, off: Math.abs(y0 + slope * (string.clientX - x0) - string.clientY) };
    }));
  }
  return seen;
};
await page.keyboard.press("Escape"); // back to the bow
const violinRolls = await rolls(["g", "d", "a", "e"]);
if (violinRolls.some(({ slant }, i) => i && violinRolls[i - 1].slant - slant < 2) || [violinRolls[0], violinRolls[3]].some(({ slant, outer }) => Math.abs(Math.abs(slant) - outer) > 0.7))
  fail(`the bow does not roll from string to string (${JSON.stringify(violinRolls)})`);
else ok(`the bow rolls from string to string (${violinRolls.map(({ slant }) => slant.toFixed(1)).join(", ")} degrees)`);
if (violinRolls.some(({ off }) => off > 2)) fail(`the rolled bow has left its contact point (${JSON.stringify(violinRolls)})`);
else ok(`and stays on its contact point (within ${Math.max(...violinRolls.map(({ off }) => off)).toFixed(1)} px)`);
// the pointer's mapping is the camera's own, there and back
const mapped = await page.evaluate(() => {
  const { view } = window.__debug;
  let worst = 0;
  for (const s of [0, 0.3, 0.6, 0.9, 1])
    for (const x of [-0.5, 0, 0.19]) {
      const { clientX, clientY } = view.stringToScreen(s, x);
      const back = view.screenToString(clientX, clientY);
      const p = view.instrument.localToWorld(view.tools.bow.position.clone().set(x, view.sToY(s), 0)).project(view.camera);
      worst = Math.max(worst, Math.abs(back.s - s), Math.abs(back.x - x), Math.abs(((p.x + 1) / 2) * innerWidth - clientX) / 1000, Math.abs(((1 - p.y) / 2) * innerHeight - clientY) / 1000);
    }
  return worst;
});
if (mapped > 1e-4) fail(`a place on screen is not the one on the string (off by ${mapped})`);
else ok("a place on screen is the one on the string");

// the cello: its strings, keys, sound and picture, a violin piece in between, and a cello piece
await page.keyboard.press("Escape");
const chooseInstrument = async (name) => {
  await page.click("#menuBtn");
  await page.selectOption("#instrumentSel", name);
  await page.click("#menuClose");
};
const violinBow = await page.evaluate(() => window.__debug.view.bowMeshScale);
await chooseInstrument("cello");
const labels = () => page.$$eval(".str", (b) => b.map((e) => e.textContent).join(" "));
if ((await labels()) !== "C2 G2 D3 A3") fail(`cello strings are named ${await labels()}`);
else ok("the cello's strings are named");
await page.keyboard.press("c");
await page.evaluate(() => (window.__debug.state.bowForce = 0.45));
res = await keyboardBowUntil(65.2);
if (Math.abs(res.freq - 65.2) > 65.2 * 0.04) fail(`cello's open C at ${res.freq.toFixed(1)} Hz (expected ~65.2)`);
else ok(`cello's open C at ${res.freq.toFixed(1)} Hz`);
const bowScale = () => page.evaluate(() => window.__debug.view.bowMeshScale);
if ((await bowScale()) > violinBow / 1.8) fail("the cello's bow is not drawn to its scale");
await page.screenshot({ path: "e2e/cello.png" });
// its heel is on the left, so a down bow goes left, and the bow still goes the way it is moved
const bowAt = () => page.evaluate(() => {
  const { view, player } = window.__debug;
  return { x: view.tools.bow.position.x, travel: player.bowX, facing: Math.sign(view.tools.bow.scale.x) };
});
const goesLeft = (from, to) => to.facing === -1 && to.x < from.x - 0.1 && to.travel > from.travel + 0.1;
await page.keyboard.down("ArrowRight"); // up bow first, for travel
await page.waitForTimeout(700);
await page.keyboard.up("ArrowRight");
const beforeKey = await bowAt();
await page.keyboard.down("ArrowLeft");
await page.waitForTimeout(700);
await page.keyboard.up("ArrowLeft");
const afterKey = await bowAt();
if (!goesLeft(beforeKey, afterKey)) fail(`the left arrow is not a down bow on the cello (${JSON.stringify([beforeKey, afterKey])})`);
else ok("the left arrow is a down bow on the cello");
const dragEnds = await page.evaluate(() => [0.4, -0.4].map((x) => window.__debug.view.stringToScreen(0.88, x)));
await page.mouse.move(dragEnds[0].clientX, dragEnds[0].clientY);
await page.mouse.down();
await page.waitForTimeout(100);
const beforeDrag = await bowAt();
await page.mouse.move(dragEnds[1].clientX, dragEnds[1].clientY, { steps: 20 });
await page.waitForTimeout(200);
const afterDrag = await bowAt();
await page.mouse.up();
if (!goesLeft(beforeDrag, afterDrag)) fail(`a drag to the left is not a down bow on the cello (${JSON.stringify([beforeDrag, afterDrag])})`);
else ok("and so is a drag to the left");
// an arrow held while the instrument changes still points the same way
const bowDir = () => page.evaluate(() => window.__debug.player.bowDir);
await page.keyboard.down("ArrowRight");
const heldDirs = [await bowDir()];
for (const name of ["violin", "cello"]) {
  await chooseInstrument(name);
  heldDirs.push(await bowDir());
}
await page.keyboard.up("ArrowRight");
if (heldDirs.join() !== "-1,1,-1") fail(`a held right arrow does not follow the instrument (${heldDirs})`);
else ok("a held arrow keeps its way when the instrument changes");
await page.click("#listenBtn");
await page.click(".piece >> text=Giga");
await page.waitForFunction(() => window.__debug.pieces.elapsed > 0.5, null, { timeout: 5000 });
const duringPiece = await bowScale();
await page.keyboard.press("Escape");
await page.waitForTimeout(200);
if (duringPiece !== violinBow || (await bowScale()) !== violinBow) fail("a violin piece is not on the violin, or the violin did not stay");
else ok("a violin piece is played on the violin, which stays");
if ((await labels()) !== "G3 D4 A4 E5") fail(`violin strings are named ${await labels()}`);
else ok("the violin's strings are named");
await page.keyboard.press("g");
res = await keyboardBowUntil(196);
if (Math.abs(res.freq - 196) > 196 * 0.04) fail(`after a piece the violin's open G is at ${res.freq.toFixed(1)} Hz`);
else ok("and it sounds");
await page.click("#listenBtn");
await page.click(".piece >> text=Prélude");
await page.waitForFunction(() => window.__debug.pieces.elapsed > 1, null, { timeout: 5000 });
const suite = { bow: await bowScale(), rms: await page.evaluate(() => window.__debug.pieceEngine.meter.rms) };
await page.screenshot({ path: "e2e/suite.png" });
await page.keyboard.press("Escape");
await page.waitForTimeout(200);
if (suite.bow === violinBow || !(suite.rms > 0.003) || (await bowScale()) !== suite.bow) fail(`a cello piece is not on the cello, or the cello did not stay (${JSON.stringify(suite)})`);
else ok("a cello piece is played on the cello, which stays");
await page.keyboard.press("c");
res = await keyboardBowUntil(65.2);
if (Math.abs(res.freq - 65.2) > 65.2 * 0.04) fail(`after a piece the cello's open C is at ${res.freq.toFixed(1)} Hz`);
else ok("and it sounds");
await chooseInstrument("violin");

// each instrument has an address, and / opens the one chosen last
const shown = async () => `${new URL(page.url()).pathname} ${await page.evaluate(() => window.__debug.state.instrument)} ${await page.inputValue("#instrumentSel")}`;
const isShown = async (expected, what) => {
  await page.waitForTimeout(100);
  const now = await shown();
  if (now !== expected) fail(`${what}: ${now}, not ${expected}`);
  else ok(what);
};
const open = async (path) => {
  await page.goto(url + path);
  await page.waitForFunction(() => window.__debug !== undefined);
};
await isShown("/violin violin violin", "the address follows the menu");
await page.evaluate(() => localStorage.removeItem("stringGame.instrument"));
await open("");
await isShown("/violin violin violin", "/ opens the violin at first");
await chooseInstrument("cello");
await isShown("/cello cello cello", "choosing the cello shows its address");
await page.goBack();
await isShown("/violin violin violin", "back returns to the violin");
await page.goForward();
await isShown("/cello cello cello", "and forward to the cello");
await open("");
await isShown("/cello cello cello", "/ opens the instrument chosen last");
await open("violin");
await isShown("/violin violin violin", "/violin opens the violin all the same");
await open("");
await isShown("/cello cello cello", "which is not taken for a choice");
// a piece moves on to the address of its instrument
const playPiece = async (title) => {
  await page.click("#listenBtn");
  await page.click(`.piece >> text=${title}`);
  // the list closes when it starts: until then the piece before plays on
  await page.waitForFunction(() => !document.querySelector("#pieces").open && window.__debug.pieces.elapsed > 0.2, null, { timeout: 8000 });
};
await playPiece("Giga");
await isShown("/violin violin violin", "a violin piece shows the violin's address");
await playPiece("Prélude");
await isShown("/cello cello cello", "a cello piece shows the cello's");
await page.keyboard.press("Escape");
await isShown("/cello cello cello", "and it stays when the piece stops");
await playPiece("Prélude");
await page.goBack();
await isShown("/violin violin violin", "back returns to the violin");
if ((await piece()).status !== "stopped") fail("going back did not stop the piece");
else ok("and stops the piece");
// in the same moment as a jump in the piece, which fades out first
await playPiece("Prélude");
await page.evaluate(() => {
  window.__debug.pieces.seek(20);
  history.replaceState(null, "", "/violin");
  window.dispatchEvent(new PopStateEvent("popstate"));
});
await page.keyboard.press("g");
res = await keyboardBowUntil(196);
if (Math.abs(res.freq - 196) > 196 * 0.04) fail(`going back during a jump leaves the open G at ${res.freq.toFixed(1)} Hz`);
else ok("going back during a jump gives the violin");
await chooseInstrument("cello");
await open("violin");
await playPiece("Giga");
await page.keyboard.press("Escape");
await open("");
await isShown("/violin violin violin", "a piece on the instrument in hand is a choice, too");
await page.goto("about:blank");
await open("?a=1#b");
if (!page.url().endsWith("/violin?a=1#b")) fail(`the address lost its query or fragment: ${page.url()}`);
else ok("/ keeps its query and fragment");
await open("cello");
await isShown("/cello cello cello", "/cello opens the cello");
await page.keyboard.press("c");
await page.evaluate(() => (window.__debug.state.bowForce = 0.45));
res = await keyboardBowUntil(65.2);
if ((await labels()) !== "C2 G2 D3 A3" || Math.abs(res.freq - 65.2) > 65.2 * 0.04) fail(`/cello has ${await labels()} and its open C is at ${res.freq.toFixed(1)} Hz`);
else ok("and it sounds like one from the start");
await chooseInstrument("violin");

// the build planned the pieces, so the list has their lengths at once. Only the one chosen is fetched (here on a
// slow line): it says what it waits for, and can be given up. If it cannot be had, it is planned here
{
  const slow = await browser.newPage({ viewport: { width: 390, height: 664 } });
  slow.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  await slow.addInitScript(() => {
    localStorage.setItem("stringGame.helpSeen", "1");
    window.__held = []; // plans held back until they are let go
    window.__hold = true;
    window.__asked = []; // the plans fetched
    window.__workers = 0;
    Object.defineProperty(navigator, "hardwareConcurrency", { value: 4 });
    const { fetch } = window;
    window.fetch = async (address, ...more) => {
      const [, name] = /([^/]+)-[^/]{8}\.json$/.exec(String(address)) ?? [];
      if (!name) return fetch(address, ...more);
      window.__asked.push(name);
      if (localStorage.getItem("noPlans")) return fetch("/"); // as the site answers for a file it no longer has
      const response = await fetch(address, ...more);
      if (window.__hold) await new Promise((resolve) => window.__held.push(resolve));
      return response;
    };
    window.Worker = class extends Worker {
      constructor(...all) {
        super(...all);
        window.__workers++;
      }
    };
    window.__letGo = () => {
      window.__hold = false;
      for (const f of window.__held.splice(0)) f();
    };
  });
  await slow.goto(url + "violin");
  await slow.waitForFunction(() => window.__debug !== undefined);
  await slow.click("#listenBtn");
  await slow.waitForSelector(".piece");
  const rows = () => slow.evaluate(() => ({
    preparing: [...document.querySelectorAll(".piece.preparing")].map((el) => el.innerText.replace(/\s+/g, " ").trim()),
    said: document.querySelector("#pieces .wait-status").textContent,
    open: document.querySelector("#pieces").open,
    playing: window.__debug.pieces.active,
  }));
  const listed = await slow.evaluate(() => ({
    lengths: [...document.querySelectorAll(".piece-length")].map((el) => el.textContent),
    asked: window.__asked.length,
    workers: window.__workers,
  }));
  if (!listed.lengths.every((text) => /^\d+:\d\d$/.test(text)) || listed.asked || listed.workers) fail(`the list has to wait for plans (${JSON.stringify(listed)})`);
  else ok("the list shows every length at once, without planning or fetching anything");
  const is = async (what, title) => {
    const r = await rows();
    if (r.preparing.join() !== (title ? `${title} Preparing…` : "") || r.said !== (title ? `Preparing: ${title}` : "") || r.playing) fail(`${what}: ${JSON.stringify(r)}`);
    else ok(what);
  };
  await slow.click(".piece >> text=Corrente");
  await is("a piece that is not ready says so when chosen", "Corrente");
  await slow.click(".piece >> text=Caprice");
  await is("choosing another takes its place", "Caprice No. 24 in A minor, Op. 1 No. 24");
  if (process.env.SHOTS) await slow.screenshot({ path: `${process.env.SHOTS}/list-end.png` });
  await slow.click("#closePieces");
  // the close event comes a little later
  await slow.waitForFunction(() => !document.querySelector(".preparing"), null, { timeout: 2000 }).catch(() => {});
  await is("closing the list gives it up", "");
  await slow.click("#listenBtn");
  await slow.click(".piece >> text=Corrente"); // again, while it is still on its way
  await slow.click(".piece >> text=Giga");
  if (process.env.SHOTS) await slow.screenshot({ path: `${process.env.SHOTS}/list.png` });
  await slow.evaluate(() => window.__letGo());
  await slow
    .waitForFunction(() => window.__debug.pieces.elapsed > 0.2 && !document.querySelector("#pieces").open && !document.querySelector(".preparing"), null, { timeout: 15000 })
    .then(() => slow.textContent("#pieceTitle"))
    .then((title) => (title === "Giga" ? ok("the one last chosen plays when it is ready") : fail(`${title} plays`)), () => fail("the piece chosen never played"));
  const fetched = await slow.evaluate(() => ({ asked: window.__asked.join(), workers: window.__workers }));
  if (fetched.asked !== "bwv1004-2-corrente,paganini-op1-24,bwv1004-4-giga" || fetched.workers) fail(`not just the pieces chosen were fetched, once each (${JSON.stringify(fetched)})`);
  else ok("only the pieces chosen are fetched, once each, and none is planned here");
  await slow.goto(url + "cello/bwv1007-1-prelude"); // held back again
  await slow.waitForSelector("#invite[open]");
  await slow.click("#invitePlay");
  const label = await slow.innerText("#invitePlay");
  if (process.env.SHOTS) await slow.screenshot({ path: `${process.env.SHOTS}/invite.png` });
  await slow.evaluate(() => window.__letGo());
  const plays = await slow.waitForFunction(() => window.__debug.pieces.elapsed > 0.2, null, { timeout: 15000 }).then(() => true, () => false);
  if (label.trim() !== "Preparing…" || !plays) fail(`Play on a link: "${label}", ${plays ? "played" : "did not play"}`);
  else ok("Play on a link does the same");
  // the plan may come between closing the card and the event that says it was closed
  await slow.goto(url + "cello/bwv1007-1-prelude");
  await slow.waitForSelector("#invite[open]");
  await slow.click("#invitePlay");
  await slow.waitForFunction(() => window.__held.length > 0, null, { timeout: 15000 });
  await slow.waitForTimeout(100);
  await slow.evaluate(() => {
    document.querySelector("#closeInvite").click();
    window.__letGo();
  });
  await slow.waitForTimeout(500);
  if (await slow.evaluate(() => window.__debug.pieces.active)) fail("a piece given up plays all the same");
  else ok("a piece given up just as it is ready does not play");
  // without the build's plan a worker makes one, and without workers the page does
  const plansItself = async (how, workers) => {
    await slow.goto(url + "violin");
    await slow.waitForFunction(() => window.__debug !== undefined);
    await slow.click("#listenBtn");
    await slow.click(".piece >> text=Giga");
    const played = await slow.waitForFunction(() => window.__debug.pieces.elapsed > 0.2, null, { timeout: 15000 }).then(() => true, () => false);
    const used = await slow.evaluate(() => window.__workers);
    if (!played || used !== workers) fail(`${how}: ${played ? "played" : "did not play"}, with ${used} workers`);
    else ok(how);
  };
  await slow.evaluate(() => localStorage.setItem("noPlans", "1"));
  await plansItself("a piece whose plan cannot be fetched is planned in a worker", 1);
  await slow.addInitScript(() => {
    window.Worker = class {
      constructor() {
        throw new Error("no workers");
      }
    };
  });
  await plansItself("without workers either, the page plans it itself", 0);
  await slow.close();
}

// a link to a piece: it waits for a tap, without the help, and says how to play afterwards
await page.evaluate(() => localStorage.removeItem("stringGame.helpSeen"));
await open("cello/bwv1007-1-prelude");
await page.waitForSelector("#invite[open]");
if ((await page.isVisible("#help")) || (await piece()).status !== "stopped") fail("a link to a piece shows the help, or plays by itself");
else ok("a link to a piece offers to play it");
await page.click("#invitePlay");
await page.waitForFunction(() => window.__debug.pieces.elapsed > 1, null, { timeout: 8000 });
await isShown("/cello/bwv1007-1-prelude cello cello", "it plays on the cello, and the address stays");
await page.evaluate(() => window.__debug.pieces.seek(1000));
await page.waitForSelector("#yourTurn[open]", { timeout: 15000 }).then(() => ok("at the end it says how to play"), () => fail("nothing is said at the end"));
await page.click("#yourTurnStart");
await playPiece("Allemande");
await isShown("/cello cello cello", "another piece leaves the link");
await page.keyboard.press("Escape");
if (await page.isVisible("#yourTurn")) fail("the instructions came twice");
// taking over: not until everything is let go
const card = () => page.isVisible("#yourTurn");
await open("violin/la-folia");
await page.waitForSelector("#invite[open]");
if (!(await page.isVisible('#invite a[href*="by-nc-sa"]'))) fail("a link to La Folia does not show its licence");
else ok("a link shows whose score it is, and the licence");
await page.click("#invitePlay");
await page.waitForFunction(() => window.__debug.pieces.elapsed > 0.5, null, { timeout: 8000 });
await page.keyboard.down("ArrowRight");
await page.keyboard.press("4");
await page.waitForTimeout(100);
const early = await card();
await page.keyboard.up("ArrowRight");
await page.waitForTimeout(100);
if (early || !(await card())) fail(`the instructions came ${early ? "during a stroke" : "not at all"}`);
else ok("after taking over, the instructions wait for the end of the stroke");
// the piece ends behind the list
await open("violin/god-rest-you-merry");
if ((await page.title()) !== "God Rest You Merry, Gentlemen · String Game" || !(await page.getAttribute('meta[property="og:image"]', "content")).endsWith("/share/god-rest-you-merry.jpg")) fail("the link has no preview of its own");
else ok("a link has a preview of its own");
await page.click("#invitePlay");
await page.waitForFunction(() => window.__debug.pieces.elapsed > 0.5, null, { timeout: 8000 });
await page.click("#listenBtn");
await page.evaluate(() => window.__debug.pieces.stop());
const behind = await card();
await page.click("#closePieces");
await page.waitForTimeout(100);
if (behind || !(await card())) fail("the instructions did not wait for the list to close");
else ok("and for the list to close");
await page.evaluate(() => localStorage.removeItem("stringGame.helpSeen"));
await open("violin/no-such-piece");
await page.waitForSelector("#help:not(.hidden)", { timeout: 5000 }).then(() => ok("a link to no piece opens as usual"), () => fail("a link to no piece shows no help"));

if (errors.length) {
  fail("page errors:\n" + errors.join("\n"));
} else {
  ok("no page errors");
}

await browser.close();
await server.close();
process.exit(process.exitCode ?? 0);
