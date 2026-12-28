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

**The bodies follow it since.** Their balance is fitted to the mf notes here (`scripts/body/wood.py`), so the average spectrum no longer tests the model, and the first table and paragraph of the findings are of the body before
(MODEL_NOTES "A wooden body"). The comparisons of an instrument with itself still do.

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
- pp is a p in the app's scores here, its softest mark, mf a note with no mark, and ff an ff. In its own controls dynamics are up to the user.

## Findings (December 2026)

**Average spectrum: the cello is in the neighbourhood, the violin nearly.** Distance, dB rms over third octaves
from 200 Hz to 8 kHz, at mf:

| | model to each recording | recordings to each other |
|---|---|---|
| violin | 5.0 to 6.0 | 3.3 to 3.7 |
| cello | 2.9 to 4.2 | 3.8 to 5.0 |

The cello's body is only the violin's moved down (MODEL_NOTES "Cello"), so that is better than could be hoped.
Where the violin leaves all three recordings: about 5 to 11 dB more at 200 Hz, 4 to 9 more at 1 kHz, 6 to 9 less at
1.6 kHz, and 3 to 7 less around 5 kHz. Some of it is on purpose: its body was made to lean
warm, by ear, which means more below 1.1 kHz and less above (`WARMTH`, MODEL_NOTES "Measured body").

**Loud and soft now differ in tone, within or near the range of real ones.** From pp to ff, the change in
each octave relative to 250-1000 Hz:

| dB | level | violin 2-4k | 4-8k | level | cello 2-4k | 4-8k |
|---|---|---|---|---|---|---|
| recordings | 10 to 20 | 3.5 to 9.1 | 5.3 to 11.5 | 11 to 18 | 4.6 to 9.8 | 3.8 to 6.7 |
| the app | 9.6 | 4.3 | 8.0 | 9.0 | 4.6 | 8.0 |
| `--alike` | 9.2 | 1.4 | 2.1 | 8.7 | 0.8 | 3.1 |

It was the player, not the violin. In the string model, as in a real string, pressure brightens and speed darkens. Changed together, as the player used to for a p, they cancel; `--alike`
still plays so. Now softer is lighter and nearer the fingerboard, louder is heavier and nearer the bridge,
with less change of speed, as players are taught. It costs no reliability in long notes; in short ones, and under
some slurs, the player keeps to the old way (MODEL_NOTES "Dynamics").

The bow for that was chosen from those that speak reliably, for enough contrast on both instruments, not fitted to any one
recording. A cello changes a little too much at 4-8 kHz. Both change less in level than most of the recordings.

**The strings sounded too alike. Largely mended.** The same pitch played high on the next lower string is darker on every real violin and
cello, by 1 to 5 dB at 2-4 kHz and 4 to 8 at 4-8 kHz (mf). In the model it was *brighter* at 4-8 kHz (violin +5.5, cello +2.2). The strings had
no damping of their own, and what there was took most from the highest. With damping as measured on real strings, and their
relative weight, it was +1.8 and -2.1. The rest, on the violin, was largely the bow, which stayed put while the string got
shorter. Now that it follows the finger the violin's is -3.4, and the cello's -1.6 (it varies by up to 1 dB with the bow's noise), still less than half
of what it should be. How, with the sources and what did not work: MODEL_NOTES
"What makes one string unlike another".

**The bow is too clean.** Between the harmonics the recordings have noise at -25 to -44 dB re the note (200 Hz to 5 kHz), the
model -52 to -61. In the 2012 violin it stays 36 dB down at 2-5 kHz from pp to ff, so it is not the room's or the microphone's.
Some may be other strings ringing. The model's only bow noise is a force that varies by up to 4% from sample to sample. Real hair and rosin are
irregular from one slip to the next.

## Next

- Bow noise: irregular slips rather than more hiss. It must not cost reliability.
- What is left of the difference between strings, above all a cello's.
- Other techniques. Iowa has pizzicato at three dynamics on every string, ready to compare with the pluck. No
  free set with harmonics or sul ponticello was found that could be fetched: OrchideaSOL has them, but needs an Ircam
  Forum account and is under its licence, and the Philharmonia's download was refused (HTTP 403).
