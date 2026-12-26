# Measured against real instruments

`npm run reference` plays the violin and the cello, note by note, with the app's own player and
model, and compares the sound with recordings of real ones: every semitone of the first octave of each string, bowed long,
at pp, mf and ff. It takes a few seconds and needs no audio: what was measured in the recordings is in
`recorded.json`. `test/reference.test.ts` runs a part of it.

**It is a diagnosis, not a target.** The aim is a faithful physical model, not the sound of one
sample. So:

- There are three real instruments of each kind, and their distance from each other is the
  yardstick. A difference from one recording means little; one from all three, in the same direction, does.
- The spectrum of a note is mostly its body, room and microphone. They cancel when an instrument
  is compared *with itself*: loud with soft, or one pitch on two strings. Those comparisons test the
  bow and the string, and matter most here.
- Long notes are the easy case. A bow that is lighter, faster or nearer the bridge may match a
  recording better and then whistle, or jump an octave, in a fast passage or a string crossing. A change made
  because of these numbers has to pass the attack maps, slurs, crossings and scores (`npm run
  attack-maps`, `npm run recording`, MODEL_NOTES.md) as well.

## The recordings

| | room | microphone |
|---|---|---|
| [University of Iowa MIS](https://theremin.music.uiowa.edu/MIS.html), before 2012 | anechoic | Neumann KM 84 |
| the same, 2012: other recordings of violin and cello | anechoic | Earthworks QTC-40, about 1.5 m |
| [TinySOL](https://doi.org/10.5281/zenodo.3685367) 6.0 (Ircam, 1996-99) | not anechoic | not stated |

Iowa's may be "used for any projects, without restrictions". TinySOL is by Cella, Ghisi, Lostanlen,
Lévy, Fineberg and Maresz, under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); changes: reduced to the
measurements in `recorded.json`. No audio is kept here. `node scripts/reference.mjs fetch DIR`, then `measure DIR`,
rebuilds the file. 912 of the 936 notes are in it; the others were not found by their pitch.

Whether the two Iowa sessions used different instruments is not stated; they sound as far apart as any two.

## What is measured

Over the steady middle of a note (`measure.ts`): the level of each harmonic up to 10 kHz, the noise halfway
between them, pitch and its spread, level, and the length of the attack. Model and recordings go
through the same code. For the model, whether the string settled on the note is judged at the bridge.

- Levels compare only within one source, and only the older Iowa set is documented as recorded at one gain.
- Vibrato leaks into the noise of low notes, and more in higher bands. With a pitch spread of 3 cents, about the
  most in the Iowa sets, a pure tone at 65 Hz reads -61, -52 and -40 dB in the three bands. So a cello's noise above 5 kHz says
  nothing, and TinySOL's cello, with more vibrato, little above 2 kHz. A violin's is not affected.
- The attacks are the players' choice, from 30 to 560 ms, so nothing is concluded from them.
- The app has no dynamics. Its scores play p at half the usual speed and pressure, so pp is that here, and ff is twice both.

## Findings (December 2026)

**Average spectrum: the cello is in the neighbourhood, the violin nearly.** Distance, dB rms over third octaves
from 200 Hz to 8 kHz, at mf:

| | model to each recording | recordings to each other |
|---|---|---|
| violin | 5.5 to 7.0 | 3.3 to 3.7 |
| cello | 3.3 to 5.2 | 3.8 to 5.0 |

The cello's body is only the violin's moved down (MODEL_NOTES "Cello"), so that is better than could be hoped.
Where the violin leaves all three recordings: about 7 to 12 dB more at 200 Hz, 6 to 10 more at 1 kHz, 6 to 9 less at
1.6 kHz, and 6 to 10 less around 5 kHz. Some of it is on purpose: its body was made to lean
warm, by ear, which means more below 1.1 kHz and less above (`WARMTH`, MODEL_NOTES "Measured body").

**Loud and soft differ in loudness only. That is the player's doing, not the violin's.** From pp to ff, the change in
each octave relative to 250-1000 Hz:

| dB | violin 2-4k | 4-8k | cello 2-4k | 4-8k |
|---|---|---|---|---|
| recordings | 3.3 to 9.3 | 5.4 to 11.5 | 4.8 to 9.6 | 3.5 to 6.5 |
| the app | 1.7 | 2.6 | 1.1 | 4.3 |
| `--lean` | 5.8 | 5.6 | 4.7 | 9.2 |

The string model does what the physics says: twice the pressure adds 8 dB at 4-8 kHz on the violin, twice the speed takes 6 away at
2-4 kHz. Changed together, as a p in a score does, they cancel. `--lean` plays as players are taught to: softer is lighter and
nearer the fingerboard, louder is heavier and nearer the bridge, with less change of speed. That
alone brings the contrast to the real range, or to within half a decibel of it at 2-4 kHz on the cello, and past it at 4-8.

It has a price. Notes that did not settle on their pitch, of 208 each (four noise seeds):

| | violin pp, mf, ff | cello pp, mf, ff |
|---|---|---|
| the app | 1, 0, 1 | 0, 2, 2 |
| `--lean` | 2, 0, 5 | 2, 2, 5 |

These are few, so only a hint, but they are from rest and unhurried; expect worse in a passage. A player should probably lean this way
in long notes and less in fast ones.

**The strings sound too alike.** The same pitch played high on the next lower string is darker on every real violin and
cello, by 1 to 5 dB at 2-4 kHz (mf). In the model it is *brighter* at 4-8 kHz (violin +5, cello +2), because the bow stays put while the string gets shorter.
With the bow at the same share of the speaking length the violin's strings are within about a decibel of each other,
which is still not dark enough. The amounts of torsion, thermal friction and stiffness hardly matter (one
experiment each), and neither does `darkness`: 0.3 more on the G takes off less than 1 dB. One candidate: every string has the same impedance here, so one
pressure is the same to all, where a heavier string needs more. Dividing the pressure by the impedance moved the G and D the right way (4-8 kHz from
+5.6 to -1.0 dB) with the bow in its usual place, but not together with the shifted bow, so it is not the whole answer.

**The bow is too clean.** Between the harmonics the recordings have noise at -25 to -44 dB re the note (200 Hz to 5 kHz), the
model -52 to -61. In the 2012 violin it stays 36 dB down at 2-5 kHz from pp to ff, so it is not the room's or the microphone's.
Some may be other strings ringing. The model's only bow noise is a force that varies by up to 4% from sample to sample. Real hair and rosin are
irregular from one slip to the next.

## Next

- Dynamics in the player, as above. The change with the most to gain, and it needs no new physics.
- Bow noise: irregular slips rather than more hiss. It must not cost reliability.
- Impedance per string.
- Other techniques. Iowa has pizzicato at three dynamics on every string, ready to compare with the pluck. No
  free set with harmonics or sul ponticello was found that could be fetched: OrchideaSOL has them, but needs an Ircam
  Forum account and is under its licence, and the Philharmonia's download was refused (HTTP 403).
