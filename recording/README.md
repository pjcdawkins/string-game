# Recording a real piece

`npm run recording` builds the app, plays a score on it, and writes a WAV and a
report. It is run by hand; CI and `npm test` only cover the score, planning and
listening code (`test/recording.test.ts`).

```bash
npm run recording                      # the whole Allemanda, about a minute
npm run recording -- --bars 1-4        # a few bars, a few seconds
npm run recording -- --seeds 20        # and judge 20 noise seeds, a few minutes
npm run recording -- --repeats --tempo 66 --tuning equal --seed 2
npm run recording -- --score bwv1004-3-sarabanda   # double stops and chords
npm run recording -- --score double-stops          # the same, in plain intervals
npm run recording -- --help            # every option, and the tunings
```

`CHROMIUM_PATH` picks a browser, as for `npm run e2e`. Output goes to
`recordings/<score>-<options>-<branch>.wav`, with per-note results in a `.json`
beside it, so runs on different branches or with other options sit side by side. The exit code is 1 if there is
any fault.

Which notes fail varies with the random bow noise, so compare branches over many
seeds rather than one run. `--seeds 20` plays the first seed in the browser, and
replays its controls in Node with the others. It gives each count as a mean with
its standard error, and lists the notes that fail repeatedly. Only the first seed
gets a WAV, a browser-to-Node check and a check of the level after the limiter.

## How it works

1. `score.ts` reads a small text score from `scores/`.
2. `plan.ts` decides strings, bowing and timing. Its header lists the choices.
   Chords are broken, one string at a time, unless the score says `chords: held` (or
   `--chords held`). Then `doublestops.ts` plans them for a bow on two strings; its
   header lists what that adds. Two held notes are tuned
   to each other, unless `--together fixed`.
3. `e2e/recording.mjs` loads the built page unchanged and swaps in an
   `OfflineAudioContext`. It drives the app's own `Player` (`src/player/player.ts`) on a virtual
   30 fps clock with an extra frame on every note. So the attacks, bow bite and
   finger landing are the app's, as are the worklet, limiter and reverb.
4. The same control log is replayed through `ViolinSim` in Node. The two agree
   to about 1e-7, so each control change landed on its intended block.
   The replay also taps the bowed string on its own, which is where pitch is
   measured: strings that were left ring on, and confuse a pitch detector.
5. `report.ts` first checks from the control log that the player asked for the
   right thing. What is left is the violin.

Not covered: real-time scheduling, the mouse, touch and key events themselves,
and the drawn scene.

It uses `window.__debug`, the methods and public fields of `Player`, and the
`bridgeForce`, `playedIndex` and `output` members of `ViolinSim`. A branch that
renames those needs the script updated.

## What was measured

On main at 7538f78, quarter = 60, 541 judged notes a run, noise seeds 1 to 20
(`--seeds 20`) unless marked:

- 4.1 notes a run (standard error 0.4, range 1 to 8) settle in the wrong regime,
  an octave or a higher partial. 3.6 of them are under slurs, where the finger or
  string changes in mid-bow. Before #85 it was 9.1. The Bb4 at bar 30 beat 1.5
  fails most often, 13 times in 20.
- About 2.1% of samples are within a tenth of the safety saturator's ceiling
  at the app's default bow speed and pressure.
- No stopped string sounds its open pitch when the bow leaves it. Before #83 about
  40 of 142 did.
- Tuning (seed 1): typical error 2 cents, 95% of notes within about 6.

These were all in Pythagorean tuning (`--tuning pythagorean`), the default until the
user chose anchored-key by ear. It places the notes by the score's `key:` line; a
score without one is still played in Pythagorean. The
tunings are defined in `src/intonation.ts` and compared in `MODEL_NOTES.md`,
"Intonation".

The limits in `report.ts` only catch what is plainly wrong: a pitch more than a
quarter tone out for most of a note, a note 25 dB below the typical one,
over 0.1% of samples heavily saturated, a heard peak within 1 dB of clipping, or
a left string sounding its open pitch above -20 dB against the bowed one.
They are not set to make main pass. The saturator's ceiling is measured on each
branch by overdriving the output stage.

Two choices of the player affected the count when they were tried, on two seeds
each before #83 and #85. Moving the bow nearer the bridge on higher notes doubled
the wrong notes, so it stays at the app's default contact point. Easing the bow at
string crossings inside a slur removed about two thirds of them (measured with
that earlier contact point), but breaks the slur, so it is not done.

## Scores

`scores/bwv1004.mxl` is the whole Partita No. 2 in D minor by J. S. Bach,
transcribed by Quasi Cantando (formerly musemeister) and published at
<https://musescore.com/musemeister/bach_1004> as CC0 1.0 Universal (public
domain dedication). `scores/bwv1004-1-allemanda.txt` is generated from it by
`node scripts/import-score.mjs`, which checks bar lengths, range and slurs.

Its pitches and rhythms were compared with a separate encoding, the Mutopia
Project's from the 1879 Bach-Gesellschaft edition: all 32 bars are the same.
The slurs differ in nine bars (7, 9, 10, 12, 18, 19, 20, 22 and 26); the ones
here are the MuseScore file's.

`scores/bwv1005.mxl` is the whole Sonata No. 3 in C major, by the same transcriber
under the same licence, published at <https://musescore.com/musemeister/bach_1005>. `scores/bwv1005-4-allegro-assai.txt` comes from it: `npm run recording --
--score bwv1005-4-allegro-assai`. It has not been compared with another edition.

`scores/bwv1004-3-sarabanda.txt` is the Sarabanda from the same Partita file, with its
independent voices, ties and first ending. It has not been compared with another
edition either. On the double-stops branch, 20 seeds: 1.2 +- 0.3 of 265 judged notes a run
settle an octave high, and two notes held together are typically 0.9 cents from the interval
planned (95% within 2.4). Its four trills are played plain; two held notes are let go early.

`scores/double-stops.txt` is not a piece, only plain intervals and chords to listen to.
The importer still refuses grace notes and ornaments other than trills.

To add a piece, add its file to `scores/` and an entry to the import script, or
write the text format by hand; it is described at the top of `score.ts`.
