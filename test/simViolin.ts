/** The violin model itself as what the player plays, with no audio engine between them. */
import type { ViolinSim } from "../src/audio/dsp/ViolinSim";
import type { Violin } from "../src/player/player";

export const simViolin = (sim: ViolinSim): Violin => ({
  setBow: (bowOn, bowVelocity, bowForce, bowPosition, bowShare = sim.bowShare) =>
    Object.assign(sim, { bowOn, bowVelocity, bowForce, bowPosition, bowShare }),
  setBowOn: (bowOn) => Object.assign(sim, { bowOn }),
  setBowHairWidth: (bowHairWidth) => Object.assign(sim, { bowHairWidth }),
  setFinger: (fingerOn, fingerPosition, fingerPressure) =>
    Object.assign(sim, { fingerOn, fingerPosition, fingerPressure }),
  setSecondFinger: (secondFingerOn, secondFingerPosition, secondFingerPressure) =>
    Object.assign(sim, { secondFingerOn, secondFingerPosition, secondFingerPressure }),
  keepFingers: (strings) => Object.assign(sim, { keptFingers: strings.reduce((sum, s) => sum | (1 << s), 0) }),
  pluck: () => {},
  selectString: (...strings) => sim.selectString(...strings),
});
