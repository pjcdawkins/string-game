/** The violin the player plays in the app: the audio engine. */
import type { Violin } from "../player/player";
import { engine } from "./engine";

export const engineViolin: Violin = {
  setBow: (...bow) => engine.setBow(...bow),
  setBowOn: (on) => engine.setBowOn(on),
  setBowHairWidth: (width) => engine.setBowHairWidth(width),
  setFinger: (on, position, pressure) => engine.setFinger(on, position, pressure),
  pluck: (position, force, width, angle) => engine.pluck(position, force, width, angle),
  // the first touch may be the one that starts the audio
  selectString: (...strings) => void engine.ensureStarted().then(() => engine.selectString(...strings)),
  setSecondFinger: (on, position, pressure) => engine.setSecondFinger(on, position, pressure),
};
