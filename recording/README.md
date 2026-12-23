# Recording a real piece

`npm run recording` builds the app, plays a score on it, and writes a WAV and a
report. It is run by hand; CI and `npm test` only cover the score, planning and
listening code (`test/recording.test.ts`).

```bash
npm run recording                      # the whole Allemanda, about a minute
npm run recording -- --bars 1-4        # a few bars, a few seconds
npm run recording -- --seeds 20        # and judge 20 noise seeds, a few minutes
npm run recording -- --repeats --tempo 66 --tuning equal --seed 2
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
3. `e2e/recording.mjs` loads the built page unchanged and swaps in an
   `OfflineAudioContext`. It drives the app's own `Interactions` on a virtual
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

It uses `window.__debug`, the public fields of `Interactions`, and the
`bridgeForce`, `playedIndex` and `output` members of `ViolinSim`. A branch that
renames those needs the script updated.

## What was measured

On main at 0cf8764, quarter = 60, noise seeds 1 to 3, 541 judged notes a run:

- 8 to 10 notes a run settle in the wrong regime (an octave or higher partial).
  25 of the 27 were under slurs, where the finger or string changes in mid-bow.
- Tuning: typical error 2 cents, 95% of notes within about 6.
- After the bow leaves a stopped string, that string rings on at its *open*
  pitch: the model has no finger on unplayed strings. Against the bowed string
  the open pitch has a median of -30 dB, and is above -20 dB at 40 of 142 such
  crossings. The pitch it was stopped at is gone (-75 dB).
- About 1.7% of samples are within a tenth of the safety saturator's ceiling
  at the app's default bow speed and pressure.

The limits in `report.ts` only catch what is plainly wrong: a pitch more than a
quarter tone out for most of a note, a note 25 dB below the typical one,
over 0.1% of samples heavily saturated, a heard peak within 1 dB of clipping, or
a left string sounding its open pitch above -20 dB against the bowed one.
They are not set to make main pass. The saturator's ceiling is measured on each
branch by overdriving the output stage.

Two choices of the player affect the count, so are worth knowing. Moving the
bow nearer the bridge on higher notes doubled the wrong notes, so it stays at
the app's default contact point. Easing the bow at string crossings inside a
slur removed about two thirds of them (measured with that earlier contact
point), but breaks the slur, so it is not done.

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

To add a piece, add its file to `scores/` and an entry to the import script, or
write the text format by hand; it is described at the top of `score.ts`.
