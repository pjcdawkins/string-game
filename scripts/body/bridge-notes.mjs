/**
 * What the bowed string alone gives the bridge, note by note, as `reference/` measures a recording: input for wood.py.
 *
 *   node scripts/body/bridge-notes.mjs > bridge.json
 */
import { load } from "../../e2e/recording-replay.mjs";

const { playNote, BOWS, RATE } = await load("reference/play.ts");
const { measureNote } = await load("reference/measure.ts");
const { STRINGS_OF } = await load("src/instrument.ts");
const notes = {};
for (const [instrument, strings] of Object.entries(STRINGS_OF)) {
  notes[instrument] = strings.flatMap(({ spec }, string) =>
    Array.from({ length: 13 }, (_, semitone) => {
      const { bridge } = playNote(instrument, string, semitone, BOWS.mf);
      const from = Math.round(bridge.length * 0.4);
      const m = measureNote(bridge, RATE, spec.f0 * 2 ** (semitone / 12), { from, to: Math.round(bridge.length * 0.75) });
      return m ? [{ string, semitone, f0: m.f0, harmonics: m.harmonics }] : [];
    }).flat()
  );
}
console.log(JSON.stringify(notes));
