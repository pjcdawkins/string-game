# String Game

[Play String Game](https://string.ligetiquartet.com/) in your browser.
Bow or pluck the strings of a violin or a cello and watch them vibrate in slow motion.
Your device generates the sound as you play.

## Play your first note

1. Drag sideways below the fingerboard to bow. Reverse direction to keep the sound going.
2. Tap the fingerboard, then bow again to hear a higher note. Drag toward the bridge to slide higher.
3. Tap **Lift** to release the note, or choose **G**, **D**, **A** or **E** to play an open string.

On a touchscreen, hold a note with one finger and bow with another.
To play two strings at once, hold a note and put a second finger beside it,
or hold **Shift** and click the next string.
On a keyboard, hold **Space** to keep bowing and press **1** through **9** to change pitch.
Press **?** or open **☰ → How to play** for all the shortcuts.

## Try a different sound

- **Pluck.** Choose **Pizz** for a soft fingertip sound or **Pick** for a brighter attack.
  Pull the string sideways and release. Try a diagonal pull for a longer ring.
- **Change the tone.** Bow near the bridge for a glassy sound or over the fingerboard
  for a softer one. To bow over the fingerboard, start your stroke beside it.
- **Play a harmonic.** Choose **Touch**, tap the dot halfway along the string and bow.
  Listen for the octave above the open string.
- **Make it buzz.** Choose **Half**, tap a note and bow. The finger is too light to
  hold the string still. Raise **Pressure** and bow slowly for a crunch.
- **Practise a scale.** Choose **☰ → Guides → Major** or **Minor**. The lines appear
  when you hover over the fingerboard or tap it. Tap along them to play the scale. Turn off **Snap to guides** to practise placing notes by ear.

- **Play the cello.** Choose **☰ → Instrument → Cello**. Its strings are C, G, D and A.
  Or go straight to `/cello` or `/violin`; `/` goes to the one you chose last.

## Listen

Tap **Listen** and choose a piece. The violin or the cello plays it live, with the
bow and fingers moving on screen. Stop it
or use a playing key to take over: you keep that instrument, with your settings as you left them.
On a phone the controls fold away to a line at the bottom: tap the line or the violin to bring them back.

To share a piece, link to its instrument and the name of its score:
[`/violin/god-rest-you-merry`](https://string.ligetiquartet.com/violin/god-rest-you-merry).

## Run locally

Use Node.js 24 and npm. Chromium is recommended for development.

```sh
npm ci
npm run dev
```

Open the URL printed by Vite.

| Command | What it does |
| --- | --- |
| `npm run lint` | Check the code with ESLint |
| `npm test` | Run unit tests, including pitch, harmonics and bow response |
| `npm run build` | Type-check and build the app into `dist/` |
| `npm run e2e` | Build and run the Chromium smoke test |
| `npm run recording` | Play a piece on the built app, to a WAV and a [report](recording/README.md) |
| `node e2e/share-images.mjs` | After a build, make the pictures shown for links to the app |
| `npm run performance` | Time a long piece on the built app, and check that playing it does not leak memory |

For the smoke test, the recording and the performance test, run `npx playwright install chromium` first or set
`CHROMIUM_PATH` to an existing Chromium executable.

## How it works

The player and the violin are separate. [Gestures](src/input/interactions.ts) and
[keys](src/input/keyboard.ts) say what to play: stop a finger here, bow that way.
The [player](src/player/player.ts) decides how: the attack, bow changes, string
crossings, how a finger lands or slides. It sends the violin only what a real one
would get: bow speed, force, position and hair width, the finger's place and
pressure, plucks, and which string. The violin does the rest, and the scene draws
both. Neither the player nor the violin model needs a browser, so tests can put
the two together directly.

[Each string](src/audio/dsp/StringSim.ts) uses a digital waveguide to simulate
waves travelling between the nut and bridge. The bow grips and releases the
string. A pluck starts with a bent string, and the width of the pick or
fingertip shapes the sound.

[All four strings](src/audio/dsp/ViolinSim.ts) share a bridge, so playing one
can set the others ringing. The [body](src/audio/dsp/body.ts) has over 200
resonances: the lowest were measured on a real violin (and moved down for the cello), the others are what spruce and maple plates
would have, with the balance of recorded instruments. The browser's own convolution applies them. The [audio worklet](src/audio/processor.worklet.ts)
runs the simulation. The [Three.js scene](src/scene/) uses live measurements
to show the motion at a speed you can follow.

A piece is played by the same player and violin. The [performer](src/pieces/perform.ts)
runs the player over the whole [plan](recording/plan.ts) in advance, on a clock of its
own, and notes every control with its time. The worklet then plays that track, so the
rhythm does not depend on how fast the page draws, and the picture follows the sound. Pieces have an audio engine of
their own, with a bigger buffer: it rides out a busy moment on a phone, where your own playing
needs a quick answer instead. Only one of the two is awake.
The plan is the same each time, so `npm run build` makes those of all the pieces, which takes several seconds, and
the page fetches the one it needs. The sound is made live.
The pieces are the [scores](recording/scores) that `npm run recording` also uses. To add
one, add its file there.

`npm run reference` compares its long notes with [recordings of real instruments](reference/README.md).

See the [model notes](MODEL_NOTES.md) for details on bow friction and
the [UI guide](UI_STATUS.md) for controls and limitations.

## Data credits

The body resonances are derived from the
[CNSM Dataset](https://doi.org/10.5281/zenodo.18696785) v1.0.0 by Hugo Pauget
Ballesteros (2026), licensed under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Changes: a modal model
was fitted to one of its bridge admittances, with output gains derived from its
recordings. Its lowest resonances are in the violin's body, and at lower frequencies in the cello's. The balance of both
bodies follows the recordings credited below.

The measurements of real notes in [`reference/recorded.json`](reference/README.md) were made from the
[University of Iowa Musical Instrument Samples](https://theremin.music.uiowa.edu/MIS.html) and from
[TinySOL](https://doi.org/10.5281/zenodo.3685367) by Cella, Ghisi, Lostanlen, Lévy, Fineberg and Maresz, licensed under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The app contains no samples of either.

The Bach and Paganini scores were transcribed by Quasi Cantando and published on
MuseScore ([Bach](https://musescore.com/musemeister),
[Paganini](https://musescore.com/user/13502736/scores/5582243)) under
[CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). Details are in the
[recording notes](recording/README.md#scores).

The first Cello Suite was [transcribed by mooing](https://musescore.com/score/1640691), under
[CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) too. Five slips in it are
[corrected](recording/README.md#scores).

*God Rest You Merry, Gentlemen* was
[transcribed by Linda Cantoni](https://www.gutenberg.org/ebooks/72492) for Project Gutenberg, and is
in the public domain.

*La Folia* is by Arcangelo Corelli in Fritz Kreisler's arrangement of 1910, transcribed and
adapted by David Bookstaber and [published on MuseScore](https://musescore.com/user/33798709/scores/6033109)
under [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/). Unlike the others,
it may not be used commercially, and what is made from it has to be shared under the same licence. That
covers [the source](recording/scores/la-folia.mxl), [the score made from it](recording/scores/la-folia.txt)
and recordings of it. Changes: converted to this project's format, with
[a few differences](recording/README.md#la-folia).
