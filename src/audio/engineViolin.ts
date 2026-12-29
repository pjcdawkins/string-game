/** The violin the player plays in the app: the audio engine. */
import type { Violin } from "../player/player";
import { engine } from "./engine";

export const engineViolin: Violin = {
  setBow: (...bow) => engine.setBow(...bow),
  setBowOn: (on) => engine.setBowOn(on),
  setBowHairWidth: (width) => engine.setBowHairWidth(width),
  setFinger: (on, position, pressure) => engine.setFinger(on, position, pressure),
  pluck: (...pluck) => engine.pluck(...pluck),
  // the first touch may be the one that starts the audio; after that, at once, so
  // that a pluck straight afterwards finds the string chosen
  selectString: (...strings) => {
    const ready = engine.started;
    const starting = engine.ensureStarted();
    if (ready) engine.selectString(...strings);
    else void starting.then(() => engine.selectString(...strings));
  },
  setSecondFinger: (on, position, pressure) => engine.setSecondFinger(on, position, pressure),
  keepFingers: (strings) => engine.keepFingers(strings),
};
