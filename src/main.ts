import { SceneView, STRING_LEN } from "./scene/scene";
import { makeFinger, setToolOpacity, rollBow, setBowFlex, BOW_HAIR_TIP, BOW_HAIR_FROG } from "./scene/tools";
import { Interactions, LEFT_CATCH_X, LIFT_ZONE_S } from "./input/interactions";
import { snapFinger } from "./input/snap";
import { laneX } from "./scene/lanes";
import { acrossStrings } from "./bridge";
import { Keyboard } from "./input/keyboard";
import { engine, pieceEngine, shownEngine } from "./audio/engine";
import { engineViolin } from "./audio/engineViolin";
import { detectPitch } from "./audio/pitch";
import { Hud, sawHelp } from "./ui/hud";
import { Listen } from "./ui/listen";
import { PiecePlayer } from "./pieces/piecePlayer";
import type { Status } from "./pieces/piecePlayer";
import { NowPlaying } from "./pieces/nowPlaying";
import type { Hands } from "./pieces/perform";
import { BOW_MAX, DOWN_BOW, fingerStop, FINGER_RADIUS, STOP_PRESSURE } from "./instrument";
import { Player, BOW_END, LEFT_PRESSURE } from "./player/player";
import type { InstrumentName } from "./instrument";
import { reloadIfReplaced } from "./replaced";
import { state, notify } from "./state";
import { choseInstrument, onInstrumentVisited, openingInstrument, pieceAt } from "./route";
import "@fontsource/spectral/latin-500.css";
import "@fontsource/spectral/latin-400-italic.css";
import "@fontsource/spectral/latin-500-italic.css";
import "./style.css";

const canvas = document.getElementById("c") as HTMLCanvasElement;
const uiRoot = document.getElementById("ui") as HTMLElement;

state.instrument = openingInstrument(); // before anything is built for it
engine.setInstrument(state.instrument);
const view = new SceneView(canvas);
const hud = new Hud(uiRoot, {
  liftFinger: () => input.liftFinger(),
  openString: (idx, add) => input.openString(idx, add),
  setInstrument: choose,
});
function choose(name: InstrumentName): void {
  choseInstrument(name);
  takeUp(name);
}
function setInstrument(name: InstrumentName): void {
  state.instrument = name;
  engine.setInstrument(name);
  notify();
}
function takeUp(name: InstrumentName): void {
  if (name === state.instrument) return;
  setInstrument(name);
  player.selectString(state.stringIdx); // the same place on the new one, on one string
}
onInstrumentVisited((name) => {
  takeUp(name); // first, as the end of a piece hands this one over
  pieces.stop();
});
const player = new Player(state, engineViolin, {
  changed: notify,
  plucked: (p, dx, stoppedAt) => view.visual.pluckVisual(p, dx, stoppedAt),
});
const input = new Interactions(view, canvas, player);
new Keyboard(player, input);

// pieces that the violin or the cello plays by itself
const loadPieces = () =>
  import("./pieces/catalog").catch((err: unknown) => {
    void reloadIfReplaced();
    throw err;
  });
let pieceWas: Status = "stopped";
const pieceChanged = (status: Status): void => {
  listen.sync(status);
  // starting a piece, not resuming it, chooses its instrument, also for when it is over
  if (status === "playing" && pieceWas === "stopped") {
    choseInstrument(pieces.instrument, listen.pieceId);
    setInstrument(pieces.instrument); // the user's strings and fingers wait as they are
    pieceEngine.setInstrument(pieces.instrument); // so that it rings on at the end
    engine.putAside();
  } else if (status === "stopped") {
    engine.takeUp();
    engine.selectString(state.stringIdx, player.secondString?.string);
  }
  pieceWas = status;
};
const nowPlaying = new NowPlaying();
const unlockAudio = (): void => {
  void pieceEngine.ensureStarted().catch(() => {});
  nowPlaying.unlock();
};
const pieces: PiecePlayer = new PiecePlayer(pieceEngine, () => [state.stringIdx, player.secondString?.string], pieceChanged, (p, dx, stoppedAt) => view.visual.pluckVisual(p, dx, stoppedAt), nowPlaying);
const listen = new Listen(uiRoot, canvas, pieces, () => {
  pieceEngine.prewarm();
  return loadPieces();
}, unlockAudio);

// a link to a piece offers to play it, and explains the app afterwards; else that comes first
const linked = pieceAt(location.pathname);
if (linked) {
  void listen.invite(linked, state.instrument, {
    declined: () => hud.welcome(),
    explained: sawHelp,
    help: () => hud.showHelp(),
  });
} else hud.welcome();

// initialise the engine's string when audio first becomes available
let stringInitialised = false;

// Warm the audio engine as soon as the page is idle: fetch + compile the
// worklet and build the graph now, while the context sits suspended awaiting
// the first gesture. Left to the first touch, all of that loading happens
// *inside* the opening stroke — a silent second or two on a phone's first
// visit. Idle-scheduled so it stays off the critical path of the first
// rendered frame (setTimeout fallback: Safari has no requestIdleCallback).
const idle = window.requestIdleCallback?.bind(window) ?? ((cb: () => void) => setTimeout(cb, 1));
idle(() => engine.prewarm());

// Cap the visual update + render at ~30fps. The string is a slow-motion
// caricature, so 30fps reads identically to 60 while halving the per-frame
// geometry rebuild — meaningful headroom on weaker devices (e.g. older iPads).
// Audio runs in the worklet thread and is unaffected by this cap.
const FRAME_MS = 1000 / 30;
// The second string of a double stop is drawn a little faster than the first: two
// strings at different pitches never move in step.
const SECOND_SLOW_MO = 1.2;
// Two neighbours both at full swing would run into each other.
const DOUBLE_SWING = 0.55;
// Where the bow is across the strings (see bridge.ts). The user's own goes over to another string in
// about 0.1 s. In a piece it is known in advance, so the bow sets off before the note.
const CROSSING_RATE = 25;
let bowAcross = acrossStrings(state.stringIdx);
let last = performance.now();
function frame(now: number): void {
  requestAnimationFrame(frame);
  // gate on elapsed time, with a few ms of slack so a 60Hz display lands every
  // other vsync (≈30fps) rather than dropping to 20 on the slightest jitter
  const elapsed = now - last;
  if (elapsed < FRAME_MS - 4) return;
  const dt = Math.min(0.05, elapsed / 1000);
  last = now;

  if (engine.started && !stringInitialised) {
    stringInitialised = true;
    engine.selectString(state.stringIdx, player.secondString?.string);
  }

  player.update(dt);
  // a piece's hands, or the user's own
  const piece = pieces.update();
  const hands = piece ?? { state, player };
  const { state: hand, player: played } = hands;
  listen.update();
  view.updateStars(listen.christmas, dt);
  const instrument = piece ? pieces.instrument : state.instrument;
  view.setInstrument(instrument);
  view.setActiveString(hand.stringIdx);
  state.meter = shownEngine().heardMeter;
  if (engine.analyser) {
    // of two notes at once it would find neither, and a piece hides the tuner
    state.detectedFreq = piece || played.secondString ? 0 : detectPitch(engine.analyser, engine.analyser.context.sampleRate, hand.leftMode === "touch" && hand.fingerOn);
  }

  // --- visual string, or two: each swings by its share of the sound
  const second = played.secondString;
  const secondVisual = view.setSecondString(second?.string ?? null);
  const levels = state.meter.stringLevels;
  const loudest = second ? Math.max(levels[hand.stringIdx], levels[second.string]) : 0;
  const share = (string: number): number => (loudest > 0 ? levels[string] / loudest : 1);
  const motion = {
    grabbed: played.grabbed,
    fingerOn: hand.fingerOn,
    fingerPos: hand.fingerPos,
    fingerPressure: played.fingerPressure,
    bowing: state.meter.bowing,
    bowEngaged: played.bowing,
    bowVelSign: played.bowVel * DOWN_BOW[instrument] >= 0 ? 1 : -1, // on screen
    rms: state.meter.rms * share(hand.stringIdx),
    slipRatio: state.meter.slipRatio,
    slowMoHz: state.slowMo,
    swing: second ? DOUBLE_SWING : 1,
  };
  view.visual.update(dt, motion);
  if (second) {
    secondVisual?.update(dt, {
      ...motion,
      fingerOn: second.fingerOn,
      fingerPos: second.fingerPos,
      fingerPressure: second.fingerPressure,
      rms: state.meter.rms * share(second.string),
      slowMoHz: state.slowMo * SECOND_SLOW_MO,
    });
  }

  // idle strings shimmer with their live amplitude (sympathetic resonance,
  // and the ring-down of a string the player just left)
  view.updateStringLevels(state.meter.stringLevels, dt);

  if (piece) bowAcross = pieces.bowAcross;
  else bowAcross += (acrossStrings(hand.stringIdx, second?.string) - bowAcross) * (1 - Math.exp(-CROSSING_RATE * dt));
  updateTools(dt, hands, DOWN_BOW[instrument]);
  // Touch mode hides the guides (the harmonic nodes are what matters there);
  // they return when pressing again. The scale still shows for both hands
  // otherwise. Guides depend on the string too (black-note lines are lighter).
  // They are for the user's own fingers, so a piece hides them too. Until the left
  // hand is at the board they would look like frets, so they wait for it.
  view.setGuides(piece || hand.leftMode === "touch" ? "off" : state.guides, hand.stringIdx, LEFT_PRESSURE[hand.leftMode]);
  view.fadeGuides(state.fingerOn || !!player.secondString?.fingerOn || !!input.hoverStop, dt);
  // node markers: off, only in Touch mode, or always (see MarkersMode)
  view.setNodeMarkersVisible(
    state.markers === "always" || (state.markers === "touch" && hand.leftMode === "touch")
  );
  // node markers follow a firm stop: harmonics of the vibrating portion, which
  // begins at the fingertip's bridge-side edge (the terminating node)
  view.updateNodeMarkers(
    hand.fingerOn && played.fingerPressure > STOP_PRESSURE
      ? fingerStop(hand.fingerPos, played.fingerPressure)
      : 0
  );
  view.updateMapping();
  view.render();

  hud.setUserSecond(player.secondString?.string);
  hud.updateMeters(hand, second);
}

// World-x for the bow group so that the contact point sits at the given
// fraction of the way along the hair: bowX = -BOW_END puts it at the frog
// end, +BOW_END at the tip end, so a full stroke sweeps the whole playable
// hair (and, near the ends, actually reaches them). Everything scales with
// the bow's current on-screen size (view.bowMeshScale).
//
// This is for a level bow; view.placeBow then rolls it about the string.
//
// The bow anchors to the lane fan's centreline (x = 0), not the active lane:
// crossing strings must not translate the bow along its length — as on a real
// bow, the new string simply meets the hair a few millimetres further along.
// Only at the extreme stroke ends does the anchor give, just enough to keep
// the outermost lanes on hair rather than stick.
// `downBow` is the way the bow faces (see DOWN_BOW).
function bowGroupX(view: SceneView, bowX: number, s: number, downBow: 1 | -1): number {
  const t = (bowX + BOW_END) / (2 * BOW_END); // 0 at the frog, 1 at the tip
  const contact = BOW_HAIR_FROG + t * (BOW_HAIR_TIP - BOW_HAIR_FROG);
  const lane = laneX(bowAcross, s) * downBow; // as if the heel were on the right
  const x = -contact * view.bowMeshScale;
  return downBow * Math.min(
    Math.max(x, lane - BOW_HAIR_FROG * view.bowMeshScale),
    lane - BOW_HAIR_TIP * view.bowMeshScale
  );
}

function updateTools(dt: number, { state, player: played }: Hands, downBow: 1 | -1): void {
  const t = view.tools;
  t.bow.visible = false;
  t.pick.visible = false;
  t.rightFinger.visible = false;

  const hover = pieces.status === "stopped" ? input.hover : null; // no previews during a piece
  // The finger previews over (and just beside) the strings on the board; above
  // the nut (s < 0) a tap lifts instead of placing, so no place-ghost there.
  // The implement previews below the board and out in the flanks — where a
  // touch reaches in to bow / pizz sul tasto (matching onDown's routing).
  const hoverLeft = hover && input.hoverStop;
  // the top-left corner is the lift-the-hand tap target — no tool ghost there
  const hoverLift = hover && hover.s < LIFT_ZONE_S && hover.x < -LEFT_CATCH_X;
  const hoverRight = hover && !hoverLeft && !hoverLift && hover.s >= 0 && hover.s <= 1.05;
  // the string lane a left-hand touch here would catch (nearest, sticky)
  const hoverLane = hoverLeft ? input.catchLane(hover!) : state.stringIdx;

  // note guide: show what the cursor position would sound under the finger —
  // through the snap remap, so the readout names the note a tap would land on
  hud.setHoverPosition(hoverLeft && !state.fingerOn ? snapFinger(hover!.s) : null, hoverLane);

  if (state.tool === "bow") {
    // the bow never disappears: solid while stroking, a ghost resting at its
    // contact point otherwise (hovering previews where a stroke would land)
    t.bow.visible = true;
    const engaged = played.bowing;
    const atHover = !engaged && played.contactDir === 0 && hoverRight;
    const s = atHover ? Math.max(player.implementMin(), Math.min(BOW_MAX, hover!.s)) : played.bowPos;
    const bx = atHover ? Math.max(-BOW_END, Math.min(BOW_END, hover!.x * downBow)) : played.bowX;
    const gx = bowGroupX(view, bx, s, downBow);
    setToolOpacity(t.bow, engaged ? 1 : 0.78);
    // on the string, the stick flexes toward the hair under the applied
    // weight — deepest under the contact, most when the contact is mid-hair.
    // The contact in the bow's own coordinates is where the played string
    // crosses the hair (backing the group-anchor clamp out of the world x).
    const contactLocal = ((laneX(bowAcross, s) - gx) * downBow) / view.bowMeshScale;
    rollBow(t.bow, played.bowHair, dt);
    setBowFlex(t.bow, engaged ? played.bowPressure01 : 0, contactLocal, dt);
    view.placeBow(gx, s, bowAcross);
  } else {
    const mesh = state.tool === "pick" ? t.pick : t.rightFinger;
    if (played.grabbed) {
      mesh.visible = true;
      // the grab displacement is relative to the string's own lane
      mesh.position.set(
        view.activeLaneX(played.grabbed.p) + played.grabbed.dx,
        view.sToY(played.grabbed.p + played.grabbed.along / STRING_LEN),
        0.02
      );
      setToolOpacity(mesh, 1);
    } else if (played.pluckAnim) {
      // a keyboard pluck: the implement flicks off the string, retracting from
      // its bent offset back to the lane as the flick decays (life 1 -> 0)
      const a = played.pluckAnim;
      mesh.visible = true;
      mesh.position.set(view.activeLaneX(a.p) + a.dx * a.life, view.sToY(a.p), 0.02);
      setToolOpacity(mesh, 0.5 + 0.5 * a.life);
    } else if (hoverRight) {
      mesh.visible = true;
      const s = Math.max(player.implementMin(), Math.min(BOW_MAX, hover!.s));
      mesh.position.set(hover!.x, view.sToY(s), 0.02);
      setToolOpacity(mesh, 0.45);
    }
  }

  // left-hand finger
  const lf = t.leftFinger;
  if (state.fingerOn) {
    lf.visible = true;
    const depth = Math.min(0.01, 0.012 * played.fingerPressure);
    lf.position.set(view.activeLaneX(state.fingerPos), view.sToY(state.fingerPos), 0.025 - depth);
    setToolOpacity(lf, 1);
    view.showFingerContact(state.fingerPos, played.fingerPressure > 0.7 ? 1 : 0);
  } else if (hoverLeft) {
    lf.visible = true;
    const s = Math.max(0.02, hover!.s);
    // preview on the lane the touch would catch, not just the active string
    lf.position.set(laneX(hoverLane, s), view.sToY(s), 0.025);
    setToolOpacity(lf, 0.45);
    view.showFingerContact(0, 0);
  } else {
    lf.visible = false;
    view.showFingerContact(0, 0);
  }

  // the finger on the other string of a double stop
  const second = played.secondString;
  if (t.secondFinger) t.secondFinger.visible = false;
  if (second?.fingerOn) {
    if (!t.secondFinger) t.leftFinger.parent!.add((t.secondFinger = makeFinger()));
    t.secondFinger.visible = true;
    const depth = Math.min(0.01, 0.012 * second.fingerPressure);
    t.secondFinger.position.set(laneX(second.string, second.fingerPos), view.sToY(second.fingerPos), 0.025 - depth);
    setToolOpacity(t.secondFinger, 1);
  }

  // the fingers left down on other strings
  const kept = played.keptFingers;
  while (t.keptFingers.length < kept.length) {
    const finger = makeFinger();
    t.leftFinger.parent!.add(finger);
    t.keptFingers.push(finger);
  }
  t.keptFingers.forEach((finger, i) => {
    finger.visible = i < kept.length;
    if (kept[i]) finger.position.set(laneX(kept[i].string, kept[i].fingerPos), view.sToY(kept[i].fingerPos), 0.015);
  });
}

requestAnimationFrame(frame);

// debug/automation hook (used by e2e checks)
(window as unknown as Record<string, unknown>).__debug = { state, engine, pieceEngine, view, player, pieces, loadPieces, FINGER_RADIUS };
