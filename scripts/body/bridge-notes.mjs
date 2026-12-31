/**
 * What the bowed string alone gives the bridge, note by note, as `reference/` measures a recording: input for wood.py.
 *
 *   node scripts/body/bridge-notes.mjs > bridge.json
 */
import { load } from "../../e2e/recording-replay.mjs";

const { playNote, BOWS, RATE } = await load("reference/play.ts");
const { measureNote } = await load("reference/measure.ts");
const { STRINGS_OF } = await load("src/instrument.ts");
const { contactFor } = await load("recording/plan.ts");
const { gripFor } = await load("src/player/grip.ts");
const { steadySpeed } = await load("src/player/player.ts");
const { PLAYER_DEFAULTS } = await load("src/state.ts");
/** As the pieces are bowed: where that instrument's bow goes, and as firmly as it takes to grip. A lighter bow nearer the bridge sounds duller, and the body made up for it. */
const asPlayed = (instrument, semitone, freq) => {
  const stop = 1 - 2 ** (-semitone / 12);
  const contact = contactFor([{ stop }], BOWS.mf.reach, instrument);
  const speed = steadySpeed(PLAYER_DEFAULTS.autoBowSpeed * BOWS.mf.speed);
  const force = (gripFor(freq) * speed * (1 - stop)) / (1 - contact);
  return { ...BOWS.mf, contact, pressure: Math.max(BOWS.mf.pressure, force / PLAYER_DEFAULTS.bowForce) };
};
const notes = {};
for (const [instrument, strings] of Object.entries(STRINGS_OF)) {
  notes[instrument] = strings.flatMap(({ spec }, string) =>
    Array.from({ length: 13 }, (_, semitone) => {
      const { bridge } = playNote(instrument, string, semitone, asPlayed(instrument, semitone, spec.f0 * 2 ** (semitone / 12)));
      const from = Math.round(bridge.length * 0.4);
      const m = measureNote(bridge, RATE, spec.f0 * 2 ** (semitone / 12), { from, to: Math.round(bridge.length * 0.75) });
      return m ? [{ string, semitone, f0: m.f0, harmonics: m.harmonics }] : [];
    }).flat()
  );
}
console.log(JSON.stringify(notes));
