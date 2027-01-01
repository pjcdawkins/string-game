# Recording a real piece

The scores and the planner here serve two purposes: the app's **Listen** list plays them
live, and `npm run recording` builds the app, plays a score on it, and writes a WAV and a
report. It is run by hand; CI and `npm test` only cover the score, planning and
listening code (`test/recording.test.ts`).

```bash
npm run recording                      # the whole Allemanda, about a minute
npm run recording -- --bars 1-4        # a few bars, a few seconds
npm run recording -- --seeds 20        # and judge 20 noise seeds, a few minutes
npm run recording -- --repeats --tempo 66 --tuning equal --seed 2
npm run recording -- --score bwv1004-4-giga --articulation lifted
npm run recording -- --score bwv1004-3-sarabanda   # double stops and chords
npm run recording -- --score double-stops          # the same, in plain intervals
npm run recording -- --score paganini-op1-24       # Caprice No. 24, 3.4 minutes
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
In the report's `Level` line, heard is about 6 dB below dry: a 5 dB step down before
the limiter, and what the limiter takes off the loudest notes.

## Listening without ears

`npm run listen` plays every piece in Node, three takes each, and says where a note is the right one but sounds wrong. It takes some 6 minutes for all, or 10 to 20 s for a piece.

```bash
npm run listen                                    # totals, and the worst spots of each piece
npm run listen -- --score bwv1004-1-allemanda
npm run listen -- --against main                  # what got better and worse, by bar and beat
npm run listen -- --heard                         # do the measures agree with a violinist?
npm run listen -- --marks                         # the same, with the marked pieces alone
```

`listen.ts` has the measures, each for something that a violinist heard in the pieces and described, not all of it in the files below:

| | What it is | Heard as |
|---|---|---|
| crackle | the string slips at random | "it still crackles" |
| hiss | noise between the harmonics of a settled note | "a lot of pressure" on the E |
| misspeak | a new bow, or a slur onto another string, slips several times a period | "doesn't speak", "squeaks", "an overly acute attack" |
| slip | a second, smaller slip in every period, 60 to 160 ms into the note | "distorted, like insufficient rosin" |
| accent | the start stands out above the rest of the note | "blurt-y" |
| blurt | the note swells late, and beyond the notes around it | marked "too loud"; "we could call it blurting" |
| loud | a slurred line is louder than what led up to it | "musically it's too loud" |
| pitch | the wrong note (`report.ts`) | |

`heard.json` has verdicts given in words, with the version of the code that each was about. `--heard` plays these versions again and checks that the measures say the same, good and bad: all 16 do, though the accents by little (7% of the notes, then 3%). Those with `mild` count blemishes too: for `misspeak` they were first written against a single limit of 6 dB. The limits in `listen.ts` were set on
the same verdicts, so this shows that they fit, not that they will hold for the next one. When something new is heard, add it there first: a measure that misses it is not yet good enough.
Without knowing where to listen, `--against` found both faults of #142 as it first was, the crackling A in bar 9 of the Allemanda and the E in bar 10, among 547 notes.
Then nine excerpts were judged blind, six of them with a flaw. Three of those sounded wrong to the violinist, and one had an accent on the note after. The other two, both low notes of the cello, were fine: crackle was counted in milliseconds,
and is now in periods. Two others had a "harsh bow change" where nothing was listed. One turned out to be a blemish of 2.1 periods, in every take (Corrente bar 18, B4). The other, an open G of the cello, "slightly harsh", is still not caught (Allemande bar 4). Crackles heard at the end of two excerpts were first put down to the cutting, but were on two more notes that had been flagged.

There are two grades. A flaw would rule out a take. A blemish is what "a good player on a good cello wouldn't have most of the time. But if I had to select takes for a recording, that bite wouldn't make me exclude it": it is listed only if it is in every take, as then it is the instrument and not chance.

Then four dances were marked note by note, all as minor faults, with the rest cleaner than those (`marks.json`, with the version and the seed, as each take is different). `--marks` plays those takes again, in a minute, and counts what the measures list; `--heard` does so too:

| | "Doesn't speak" | Left clean | "Too loud" | Left clean |
|---|---|---|---|---|
| Menuets, cello | 25 of 30 | 27 of 345 | 5 of 6 | 4 of 345 |
| Gigue, cello | 12 of 16 | 20 of 192 | 0 of 4 | 1 of 192 |
| Allemanda, violin | 4 of 6 | 4 of 502 | 16 of 34 | 6 of 502 |
| Corrente, violin | 1 of 1 | 3 of 329 | 2 of 7 | 12 of 329 |

The limits were set on the two cello dances, and tried on the violin's without a change. "Harsh" and "doesn't speak" turned out to be one fault, so there is one measure, `misspeak`. "Too quiet" could be marked too and never was, though some notes are 5 to 8 dB under the rest, so nothing checks for that.
Half of the notes that are too loud are still not listed. 28 of the 34 in the Allemanda are the fourth semiquaver of a beat on a bow of its own, "which should be light musically speaking": 2 to 5 dB is too much there, and passes elsewhere. A lower limit for such notes found one more for every three that had been left clean, so there is none.
A marked note of the Menuets misspeaks again in only half of the other takes: chance has a large part in it. So compare counts over several takes, not single notes. A take has the lead-in of a recording, so `--seed 2` of `npm run recording` is the second one here.

`slip` was found last, in exercises on open strings, and turned out to be most of what was marked "doesn't speak": it tells those notes from the clean ones as well as `misspeak` does on the cello (0.92 of all pairs in the right order, for 0.91) and better on the violin (0.99, for 0.91; 7 notes). A string that slips twice in each period is quite regular, so nothing that looks for irregularity hears it. Among trial bows `misspeak` alone was misleading: a quicker bow without more weight had fewer of those, and twice the second slips.

After the worst spots comes where a fault gathers, if it does so three times as often there as elsewhere: that points to its cause. The blurts are on short bows after one at least twice as long: 28% of those in the Allemanda, for 2% of the other new bows, and in the Corrente, the Allegro assai and the cello's Prelude, Courante and Menuets too.

It cannot tell whether a passage is well played, or whether the tone is beautiful. A flaw in the list is a place to listen, not always a fault: slurs in a crescendo are louder on purpose.

## How it works

1. `score.ts` reads a small text score from `scores/`.
2. `plan.ts` decides strings, bowing and timing. Its header lists the choices.
   `doublestops.ts` puts the notes on the strings, two at a time where the score has
   them, and rolls bigger chords; `bowing.ts` draws the bow. Two held notes are tuned to
   each other, unless `--together fixed`. Trills are played over a held note. A note held
   through a change of bow keeps the bow on the string, whatever the articulation.
3. `src/pieces/perform.ts`, the performer the app itself uses, has the app's `Player`
   (`src/player/player.ts`) play the plan on a virtual 30 fps clock with an extra frame
   on every note. The result is a track: every control sent to the violin, with its time.
4. `e2e/recording.mjs` loads the built page unchanged, swaps in an `OfflineAudioContext`
   and has the app's worklet play the track, as it does live. So the attacks, bow bite and
   finger landing are the app's, as are the worklet, limiter and reverb.
5. The same track is replayed through `ViolinSim` in Node. The two agree
   to about 1e-7, so each control change landed on its intended block.
   The replay also taps the bowed string on its own, which is where pitch is
   measured: strings that were left ring on, and confuse a pitch detector.
6. `report.ts` first checks from the control log that the player asked for the
   right thing. What is left is the violin.

Not covered: the mouse, touch and key events themselves, and the drawn scene.

Live, the same track was compared with the violin model over the first 12 s of the Giga:
all 61 bow strokes started on their planned block, also with the page's CPU slowed six
times. Setting off the notes from the frame loop would have made them up to 20 ms late,
and up to 58 ms on the slowed CPU.

Moving to another place starts on the note there, with a new bow stroke if it was under
a slur. In 560 random jumps (80 in each piece, 240 in the Sarabanda), 4 of the notes
started on settled an octave high, which is about as rare as when playing through.

It uses `window.__debug`, `playTrack` in `src/audio/engine.ts`, and the
`bridgeForce`, `playedIndex` and `output` members of `ViolinSim`. A branch that
renames those needs the script updated.

## What was measured

On main at 7538f78, quarter = 60, 541 judged notes a run, noise seeds 1 to 20
(`--seeds 20`) unless marked:

- 4.1 notes a run (standard error 0.4, range 1 to 8) settle in the wrong regime,
  an octave or a higher partial. 3.6 of them are under slurs, where the finger or
  string changes in mid-bow. Before #85 it was 9.1. The Bb4 at bar 30 beat 1.5
  fails most often, 13 times in 20.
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
a body in the browser that differs from the one in Node, a heard peak within 1 dB of clipping, or
a left string sounding its open pitch above -20 dB against the bowed one.
They are not set to make main pass.

Two choices of the player affected the count when they were tried, on two seeds
each before #83 and #85. Moving the bow nearer the bridge on higher notes doubled
the wrong notes, so it stays at the app's default contact point. Easing the bow at
string crossings inside a slur removed about two thirds of them (measured with
that earlier contact point), but breaks the slur, so it is not done.

The figures in this file predate the crossings that meet the string further from the
bridge (MODEL_NOTES "Crossings: where the bow meets the string"). With those, as the pieces
now play and over 20 seeds, failed notes a run are 2.6 in the Allemanda, 1.6 in the Allegro
assai (2.5 +- 0.4 since it has light stress, which chance can explain), 0.7 in the Corrente and 3.1 in the Giga. Slurred ones went from 14.6 to 2.9 in all;
new bows stayed at about 5.

### The Corrente and the Giga

With the violin of main at 8114d32, held notes and 20 seeds unless marked:

| | failed notes a run | on a new bow | slurred |
|---|---|---|---|
| Corrente, quarter = 80 | 4.2 +- 0.5 of 430 | 0.6 | 3.6 |
| Corrente, 120 (the default) | 3.5 +- 0.4 of 426 | 0.3 | 3.1 |
| Corrente, 160 | 2.6 +- 0.3 of 424 | 0.3 | 2.3 |
| Giga, dotted quarter = 56 | 4.5 +- 0.3 of 908 | 1.6 | 3.0 |
| Giga, 84 (the default) | 5.0 +- 0.4 | 1.6 | 3.5 |
| Giga, 107 | 4.7 +- 0.5 | 1.6 | 3.1 |

(The Giga rows had a louder p, at 0.6 of the speed and 0.7 of the pressure. At today's
half and half the default Giga gives 4.1 +- 0.5.)

- *Speed is not what breaks them.* Down to 94 ms a note, nothing gets clearly worse.
- *Slurred crossings are.* Over all the runs of the four movements, a slurred note reached
  by crossing to a higher string fails 5% of the time if stopped and 8% if open,
  against 0.1-0.7% for a slur on one string. What matters is where the new note is:
  7-10% within two semitones of the open string, under 1.5% from four to six.
  How long the string has been quiet, and how far into the bow the change comes, make no
  difference.
- *New bows rarely fail* (0.2%), and more often on the string already sounding
  (0.4%) than on another (0.05%).
- *The contact point trades one for the other.* 12 seeds each, slurred / new bow:

  | contact | Corrente | Giga |
  |---|---|---|
  | 0.88 (the app's) | 2.8 / 0.3 | 3.8 / 1.6 |
  | 0.86 | 0.8 / 1.5 | 0.9 / 4.3 |
  | 0.84 | 1.1 / 0.9 | 2.1 / 8.8 |
  | 0.82 | 2.3 / 1.8 | 3.4 / 10.4 |

- *Articulation is free.* Light and lifted bowing, with every stroke lifted, fail as often as held (Corrente 2.5
  and 3.0, Giga 4.5 and 5.3). At each bow change the level dips 10-13 dB even in
  held notes, as every stroke starts from rest. Lifting mostly makes that dip longer, not
  deeper: the string rings on when the bow is off it, and the player has no way
  to stop the bow on the string.
- *The user chose lifted by ear* for these two dances (`articulation: lifted` in the
  score); other scores stay held. Failed notes, before the last refinements below:
  Corrente 2.9 +- 0.3, Giga 5.4 +- 0.4.
- *Soft and loud* are played with speed, pressure and contact point together, where a note has time: MODEL_NOTES "Dynamics".
- *Soft bars come out of the limiter less soft.* The Giga's p is 7 dB down at the
  instrument and about 2 dB down as heard.

The bowing and accent rules that came with these movements changed the other two.
Over 60 seeds the Allegro assai is the same (9.1 before, 9.4 after) and the Allemanda
perhaps slightly worse (3.2 +- 0.25 before, 3.9 +- 0.3 after), in bars that follow its one
changed bow, bar 21.

## Style

Conventions that belong to one kind of music are used only if the score names it, with
a line `style: baroque`. A score without one, Brahms say, gets none of these. The bow of it, with its breaths, light notes and light up bows, can be had alone with `bow: expressive` (MODEL_NOTES "An expressive bow"):

- Steps are "on" and leaps "off", where strokes are lifted. Separate bows are joined
  when the line moves by step and either note is quick (0.2 s or less), so the Giga's
  opening eighths are all lifted and its running sixteenths are not. A third is joined
  too in a quick passage mostly of steps (Giga, bars 3 and 4). The ends of slurs lift.
- Trills start from the note above if the melody comes down to them, and otherwise on the
  note itself, as the user asked. All those in the scores here are come down to.

### Trills

Even trills were "a bit grating" to the user after a few, and long ones mechanical. So a trill
now has the three parts that Baroque sources describe (`TRILL` in `plan.ts`):

- *It leans* on the note above, if it starts there, for 0.35 of its time: an appoggiatura.
  [Duffin](https://casfaculty.case.edu/ross-duffin/?p=2296), after Aldrich, calls this the *appuy* and
  gives a prepared trill about half the note, which the user found too long. The full 0.35 is only
  for a note the line has just played with its own bow (bars 13 and 17 of the Sarabanda). In bar 4 it
  is still sounding under the slur (the "tied trill"), and in bar 9 the line leaps down past it; there
  the user wanted less, so the lean is 0.18 of the time. Over a held note, the lean is tuned to it.
- *It beats*, slower at first (about 105 ms a note) than at the end (65). Couperin, *L'art de
  toucher le clavecin* (1716), says trills begin more slowly than they end, imperceptibly.
  Leopold Mozart (1756) wants slow trills in sad and slow pieces, and Quantz (1752) in melancholy
  ones; L. Mozart keeps the accelerating kind mostly for cadenzas, so the change is small here.
- *It stops* on the written note for the last fifth: Duffin's *point d'arrêt*.

Only Duffin was read directly; the others are from quotations and summaries found by searching.
The proportions between are choices, not rules. In a short trill this comes to four notes, as Duffin
gives for a quick one. Under 0.28 s there is no shape, only even notes. There is no fade
of its own, only what the beat calls for: one bow would fade the held note as well.

Two more choices are made per score, each with an option to override it. The user
picked these by ear:

| | `articulation:` | `stress:` |
|---|---|---|
| Allemanda | held | light |
| Corrente | lifted | light |
| Giga | lifted | strong |

*The wrist* is not in the score: the user asked for it to depend on speed and articulation, as a
player's does. Where the bow turns round on the string, the wrist and fingers give (`src/player/wrist.ts`),
so that the bow swings through the turn and the string rings on. They heard it first in the Allemanda, "the
epitome of legato 16ths", and then on the cello. For very fast music a player stiffens it. So the quicker of the
two strokes at a turn decides (`loosenWrist` in `bowing.ts`): on one string stiff up to 0.08 s, fully elastic from 0.1 s, and onto
another string stiff up to 0.16 s, fully elastic from 0.2 s, as quick crossings on the violin speak better so. Where a slur brings the new string in, the limits are 0.05 and 0.06 s, and a quick note is caught with half as much weight again (MODEL_NOTES "What keeps a note from speaking cleanly").
It was the second pair for both, until the user preferred the 0.125 s sixteenths of the Corrente and the cello's Courante elastic (heard with
the crossings loose too). Where the bow is lifted it does not turn, so detached notes are left alone. The lower the note, the
longer the weight takes to come back (MODEL_NOTES "A lower note needs longer"). The table is from before both of these. Failed notes a run, in Node, 8 seeds (Prélude 16):

| | stiff | by itself |
|---|---|---|
| Allemanda | 0.8 ± 0.4 | 0.5 ± 0.3 |
| Corrente | 1.5 ± 0.5 | 1.1 ± 0.3 |
| Sarabanda | 0.6 ± 0.2 | 0.3 ± 0.2 |
| Allegro assai | 3.1 ± 0.8 | 3.4 ± 1.0 |
| Caprice | 2.1 ± 0.4 | 2.6 ± 0.4 |
| La Folia | 4.5 ± 0.5 | 4.9 ± 1.1 |
| cello Prélude | 0.8 ± 0.2 | 1.1 ± 0.2 |
| cello Allemande | 0.8 ± 0.3 | 0.4 ± 0.2 |
| cello Courante | 0.1 ± 0.1 | 0.1 ± 0.1 |
| cello Menuets | 0.1 ± 0.1 | 0.5 ± 0.3 |
| cello Sarabande (20 seeds) | 0.4 ± 0.1 | 0.1 ± 0.1 |

The two gigues then had no turn long enough to loosen it: the same with both, 0.3 and 0.5 (4 seeds).

With 0.1 s for the limit on one string, not 0.16 (6 seeds, La Folia 18):

| | 0.16 s | 0.1 s |
|---|---|---|
| Corrente | 0.5 ± 0.5 | 0 |
| Giga | 0.2 ± 0.2 | 0.5 ± 0.3 |
| Allegro assai | 2.0 ± 0.7 | 1.7 ± 0.4 |
| Caprice | 2.0 ± 0.6 | 1.7 ± 0.7 |
| La Folia | 3.4 ± 0.4 | 5.0 ± 0.6 |
| cello Courante, Gigue | 0 | 0 |

La Folia (2696 notes) perhaps pays for it. Its failures are scattered, and most are not at a turn that this loosened.

That was before notes were drawn out at string changes (below). With both, against that alone (8 seeds, La Folia 16), nothing is worse: La Folia
4.2 ± 0.5 and now 3.2 ± 0.4, Allemanda 0.6 and 0.4, Corrente 0.9 and 0.2, Sarabanda 0.4 and 0.1, cello Allemande 0.9 and 0.1, Courante 0.2
and 0.1, Sarabande 0.4 and 0.2 (0.1 to 0.5 either way).

The limit on one string is now 0.08 s: MODEL_NOTES "More give at quick bow changes".

The wrist also gives where a slur goes over to another string, if the new note is long enough by the same rule: the bow starts slowly
there and draws the string out, instead of leaning into it. Turns into strokes over 0.3 s are gentler too. The user heard the
changes of string in the Sarabanda as accents (MODEL_NOTES "Drawing a note out").

*Evening out* (`evenOut` in `bowing.ts`). A violinist hears a note bloom and gives it less bow. The player now knows how loud each
note comes out (`loudness.ts`) and does two things with that. The user heard the C#4 at the end of the Sarabanda's bar 5 stick out, 6 dB above
the D4 before it, and called 1 to 2 dB fine; and they suggested that where one thing already makes an accent, the others should hold back.

- A note that a slur brings in on a new string may be 1.5 dB louder than the one before, and so may those that follow until the bow is back at its usual speed.
  A note gets at least half its bow, and notes under 0.3 s, which have less time to bloom, are corrected less.
- A stronger beat on a joined bow change may rise 4 dB in all. What the note gains by itself comes off the beat's stress, up to half of it.

Each stroke is also held against the line around it when the bow is planned (`LINE` in `bowing.ts`): MODEL_NOTES "An even line". The plan hears each note as the bow will really draw it (`EAR`): "The violin's line by ear", which the cello has too.

`even` (`--even`, 0.8 by default, 0 for not at all) goes further, and evens out the whole line (`evenLine`). The user heard "jerkiness between notes" in the Allemanda. It is not from the timing or the swells: with either off, the joins measure
the same. Nor are there gaps: under a slur on one string the level dips by 0.3 dB. But two notes next to each other differ by over 4 dB in the median, and by over 8 dB at 1 join in 5, mostly as the violin itself is louder on some notes: which note
it is explains 70% of the variance (A4 comes out 11 dB above B4 under the same slur). In the cello's Allemande it is 54%, and half the jump. `noteLevel` foresees that well for the violin (r 0.83), less so for the cello (0.61). So the bow makes up for
most of what each note is off by. The user heard it at 0.5 and asked for 0.8, as "a violinist would be going for 100%".
All of that is by level. To the ear the notes differ far less, and the player goes by that now: see MODEL_NOTES.md, "An ear for brightness". A pedal is kept under the line that moves against it (`background.ts`, "Line and background" there), and a slur grows into a beat that would jump out ("Into the beat").

| Joins over 8 dB (median join) | `even: 0` | 0.8 |
|---|---|---|
| Allemanda | 106 of 539 (4.2 dB) | 7 (2.2) |
| Sarabanda, with up to 2 dB more bow | 35 of 240 (3.8) | 16 (2.5) |
| God Rest You Merry, the same | 22 of 133 (3.1) | 2 (2.1) |
| the cello's Allemande, the same | 9 of 473 (2.5) | 5 (2.1) |
| the cello's Sarabande, the same | 4 of 142 (2.2) | 7 (2.0) |

A note gets at most 6 dB less bow, and 3 dB more: with 2 the dull notes stay behind (10 joins over 8 dB), and with 4 the bow is half as fast again as it ever was. The Allemanda has 16 retakes instead of 13, as the bow is planned
anew. Wrong notes over 20 seeds: 1.0 +- 0.2, against 0.8 +- 0.2, and the Sarabanda 0.3 +- 0.1, against 0.4 +- 0.2. The other pieces, over 10 seeds, without and with it: Corrente 0.0 and 0.7 +- 0.4, Giga 0.9 and 1.1, Allegro assai 3.5 and 1.8,
Prelude 1.1 and 0.7, Courante 0.0 and 0.2, Menuets 0.2 and 0.6, Gigue none, God Rest You Merry 0.3 and 0.0, Caprice 2.7 +- 0.5 and 4.1 +- 0.7, La Folia 4.1 and 4.9 +- 0.6: some up, some down, and most within the error.

What the user wanted to keep is kept: against the notes around them, beats 1 and 3 are 1.9 dB louder and those between beats 0.4 softer (2.1 and 0.4 without), and new down bows are 1.4 dB above up bows (1.3).
Another fingering, the user's other idea, would do little here: A4, B4 and C5 come out within 2 dB of the same on D and A, and F#4 is louder still on the G.
Notes that a slur brings in on a new string are not made lighter by it, as they have the rule above.

*Short notes.* A note under 0.12 s used to copy what the one before it got, which was meant for trills. So in a line of short separate bows one deep note, played 6 dB softer, took a whole bar with it, and the Giga changed everywhere when its
sixteenths went from 0.119 to 0.122 s. Now a new bow starts afresh, and the evening fades in from 0.08 to 0.12 s. The Allemanda, both Sarabandes, the Prelude and the Menuets play as before, within 1 dB.

*The open A in a slur.* The violin's open A, brought in from another string by a slur, was not reliable, with or without `even`: from take to take it differed by 5.7 dB on average in the Allemanda, at the right pitch, and by 5.1 in the Giga,
as the string took its time to swing. Less weight is worse, more helps. Now the bow catches it with 1.8 times the weight for 0.05 s and draws it out at 0.7 of the speed (`CATCH` in `wrist.ts`). That leaves 0.8 dB, and 0.6 in the Giga, at the
same level. 2.5 times is no better, and rasps. (Since the finer hair 1.2 times is enough: over 6 takes of the Allemanda they differ by 0.1 dB. See MODEL_NOTES "Too few hairs". And no more than the slowed bow can carry where it is, or it crackles: "The crackle was in the playing" there.) The other open strings, and the cello's, differ by some 1 dB as they are, and are not helped by it.

As all of this now plays (`even: 0.8`, `gentle: 1`, the caught A), wrong notes over 20 seeds: Allemanda 0.5 +- 0.2, Corrente 0.3 +- 0.1, Sarabanda 0.1, the cello's Allemande 0.4 +- 0.2 and Sarabande 0.1 +- 0.1; over 10: Giga 1.1 +- 0.3,
Allegro assai 2.2 +- 0.5, Prelude 0.6 +- 0.2, Courante 0.1 +- 0.1, Menuets 0.6 +- 0.2, Gigue and God Rest You Merry none, Caprice 4.0 +- 0.9, La Folia 4.1 +- 0.6. Only the Caprice (2.7 +- 0.5) and the Menuets (0.2 +- 0.1) had fewer before.
Since short notes stand on their own (below) and the open C is firmer: Caprice 3.2 +- 0.8, La Folia 4.7 +- 0.4, Allegro assai 2.2 +- 0.4 (10 seeds); Corrente 0.5 +- 0.2, the cello's Allemande 0.1 +- 0.1, Courante 0.3 +- 0.2 with its phrasing (20 seeds).

`gentle` (`--gentle`, 1 by default, 0 for not at all) lets the notes that come out loud in more gently (`letIn`, and `GENTLE` in `wrist.ts`), which the user asked for as they sound abrasive. The gentler turns above are only for strokes over 0.3 s, and the
Allemanda's sixteenths have 0.26. It is wholly gentle if the note is 2 dB louder than usual, and not at all if it is 1 dB softer, or has an accent in the score: 135 of 337 strokes in the Allemanda. It is for strokes of 0.25 s or
more, and less so down to 0.15 s. The user heard a first step and asked for more, "if it's physically plausible". In quick separate strokes an arm is hardly ever at a steady speed, so it may take about half the note to gather it: 90% comes after 0.11 s.

| `gentle` strokes of 0.2 to 0.32 s in the Allemanda | Off | First step | Now |
|---|---|---|---|
| Speed gathered in, s | 0.04 | 0.12 | 0.16 |
| Slowing down before the turn, s | 0.02 | 0.02 | 0.04 |
| Weight back later by, s | 0 | 0 | 0.03 |
| Within 3 dB of its full level after, ms | 30 | 60 | 80 |
| Above 2.5 kHz in the first 60 ms, against the settled note, dB | -0.6 | -2.2 | -4.5 |
| Wrong notes, 20 seeds | 1.0 +- 0.2 | 0.3 +- 0.1 | 0.4 +- 0.2 |

In the cello's Allemande the scrape goes from -1.2 to -5.0 dB. The bite stays at 1.2 (of the usual 1.5, or 2 on a new string): in 0.08 s with 0.6 notes start an octave high, six a take. 0.2 s with a bite of 0.8 is no gentler by this measure.
The other three, over 20 seeds: the cello's Allemande 0.8 +- 0.3 (0.7 without; the F#3 that starts bar 8 failed in 4 of 20, as the first note of a trill was over before the bow had its speed: now the first note itself has to last 0.12 to 0.2 s), its Sarabande 0.1 +- 0.1 (0.1), the Sarabanda none (0.3 +- 0.1).

`--wrist stiff` or `--wrist elastic` has it the same at every turn, to compare.

`stress` leans on the beats and lightens up bows on slower notes (the "good" and "bad"
notes). A score that names neither is held, with light stress: the user wanted subtle
accents by default.

`beats:` says what each beat of the bar weighs, for dances that do not lean on the downbeat
alone. The Sarabanda has `beats: strong strong weak`: the user wanted its third beat
"particularly light compared to 1 and 2". Bow speed and pressure both halve there, and
a note held into it from the second beat eases off within the stroke. As heard, the third beat is 4.4 dB below the mean of
the other two over bars 1 to 27 (0.0 with plain stress), though not in every bar: in bars
2, 6, 14 and 15 it is about level. Wrong notes were no more frequent for it
(1.3 +- 0.2 a run, from 1.2 +- 0.3, before the crossing fix).

As they now play, 20 seeds: Allemanda 3.2 +- 0.4 failed notes of 541, Corrente 2.5 +- 0.3
of 426, Giga 4.7 +- 0.4 of 908.

Until then chords were broken, one string at a time. All pieces now hold them as double
stops, with the slower bow that keeps two strings in tune (`BASE_SPEED` in `bowing.ts`), also
where there are none. 12 seeds, failed notes a run, and the level heard (seed 1):

| | broken | held | broken | held |
|---|---|---|---|---|
| Corrente | 0.9 +- 0.4 | 0.6 +- 0.2 | -10.4 dB | -11.7 |
| Giga | 3.1 +- 0.4 | 2.9 +- 0.5 | -13.5 | -16.3 |
| Allegro assai | 2.0 +- 0.4 | 2.8 +- 0.6 | -12.0 | -13.5 |
| Allemanda | | 2.5 +- 0.4 | -10.6 | -11.5 |
| Sarabanda | | 0.8 +- 0.4 | | -11.2 |

The Giga loses most because strong stress only lightens the weaker beats, and has the most
to take off.

How to choose all this for a piece, and to work on it with the user, is in `.claude/skills/score-interpretation/SKILL.md`.

Left for later:

- *Phrasing*: shaping a line over several beats or bars, which the Allemanda above all
  needs. Nothing here looks further than the notes next door.
- *Interpretation on import*: these choices depend on the piece, so importing scores
  automatically would need something that reads the music and decides them, perhaps a
  language model. The lines above are what it would write.
- *A detailed score*: the user expects to go further, with choices made note by note (how long this
  trill leans, how that chord rolls) by an agent given enough context, and written into a detailed
  score between the plain one and the plan. The rules here would then be its defaults.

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

In the cello's Allemande the trill in bar 19 has a natural that the file leaves out: E with F, as in the bar before and the C major around it. The user heard the F#. No other trill or mordent
has a note that contradicts the ones around it.

`scores/bwv1004-2-corrente.txt` and `scores/bwv1004-4-giga.txt` come from the same
file. Against the Mutopia Project's encodings (also from the 1879 edition), every
rhythm, tie and trill is the same and four pitches differ. Nobody has looked these up
in the autograph; the MuseScore file's are kept:

| | here | Mutopia |
|---|---|---|
| Corrente bar 41, beat 3, first note | Bb4 | B4 |
| Giga bar 22, last two notes | C5 Bb4 | C#5 B4 |
| Giga bar 23, beat 3, third note of the slur | F#4 | F4 |

Mutopia joins the Corrente's slurs differently in about half its bars, mostly taking
in the first note of a run; in the Giga only bars 17, 21 and 38 differ. The
Corrente's dotted notes are played as written, not softened to match the triplets.

`scores/bwv1005.mxl` is the whole Sonata No. 3 in C major, by the same transcriber
under the same licence, published at <https://musescore.com/musemeister/bach_1005>. `scores/bwv1005-4-allegro-assai.txt` comes from it: `npm run recording --
--score bwv1005-4-allegro-assai`. It has not been compared with another edition.

`scores/bwv1004-3-sarabanda.txt` is the Sarabanda from the same Partita file, with its
independent voices, ties and first ending. It has not been compared with another
edition either. 20 seeds: 0.4 +- 0.1 of 299 judged notes a run settle an octave high (0.8 +- 0.2
before bar 3 was changed as below, which chance can explain), and two notes held together are typically 1.0 cents from
the interval planned (95% within 3.7). Its trills are in bars 4, 9, 13 and 17, and in the first
ending, bar 25a, heard only with `--repeats`. The quick notes after the one in bar 4 are touchy: moving
its notes by 10 ms took the octaves on the E4 there from 2 to 9 in 100 runs, and in a shorter excerpt the
other way, so its timing was not chosen by that. Two held notes are let go early.

Bar 3 is played as the user would, not as the source has it, with every eighth on its own bow: the
eighths of beats 1 and 2 are slurred in pairs, over the held F4 and E4, and on beat 3 the chord ends
with its eighth, so that the D5 is on its own. Such changes are listed in the import script
(`changes`), and the generated score has them.

`scores/paganini-op1-24.txt` is Paganini's Caprice No. 24, by the same transcriber under the
same licence, published at <https://musescore.com/user/13502736/scores/5582243>. It has not been
compared with another edition. See "The Caprice" below.

`scores/la-folia.txt` is *La Folia*, Corelli's variations in Fritz Kreisler's arrangement of 1910, "tweaked"
and transcribed by David Bookstaber, published at <https://musescore.com/user/33798709/scores/6033109>. It is
under [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/), not CC0: no commercial use, and
the `.txt` and recordings of it stay under that licence. `scores/la-folia.mxl` is the file as
published. It has not been compared with another edition. See "La Folia" below.

`scores/bwv1007.mxl` is the whole Suite No. 1 in G major for cello, transcribed by mooing and published at
<https://musescore.com/score/1640691> as CC0 1.0 Universal. The six `scores/bwv1007-*.txt` come from it, with
`instrument: cello`: `npm run recording -- --score bwv1007-1-prelude`. See "The Cello Suite" below.

`scores/god-rest-you-merry.txt` is the voice of the carol in *Christmas Carols* (ed. L. Edna Walter, 1922), transcribed
by Linda Cantoni for [Project Gutenberg](https://www.gutenberg.org/ebooks/72492); the `.mxl` is the file as published. It is
played twice, as two verses. The tempo, the lifted bow, the phrases and the rubato are ours:
at 152, held and in strict time the user wanted it "a lick faster and more articulated", with a bit of rubato;
after 168, 200. The rubato was "a good amount", then 10% more. The slurs are the user's: in the source they only
mark syllables of two notes. The bow is not lifted after them ("-"). 0.3 of 134 notes a run fail (20 seeds).

`scores/double-stops.txt` is not a piece, only plain intervals and chords to listen to.

To add a piece, add its file to `scores/` and an entry to the import script, or
write the text format by hand; it is described at the top of `score.ts`. It then appears
in the app too. The list shows `title:` (split at its last `: ` into the work and the
movement), `composer:`, `source:` (an address, then who made it) and `licence:`.

### Spreading chords

Every chord of three or four notes used to be spread in 0.12 s, or half its time if it was shorter. The user wanted that to follow "the speed and length of the chord". So it takes 17% of the time
until something in the chord changes (`ROLL` in `doublestops.ts`), and at most 0.35 s. It is never quicker than 0.12 s unless the chord is under 0.24 s, as the upper notes then miss more often: so only chords
longer than 0.7 s are new. In the Sarabanda most now take 0.20 to 0.24 s. It applies to every piece, and moves no beat. The user found it a clear improvement. Failed notes, 20 seeds: Sarabanda 0.3 +- 0.1 of 299 (before 0.1 +- 0.1), cello Allemande, with the longer join too, 0.6 +- 0.2 of 507 (0.3 +- 0.1).

## The Caprice

Paganini's Caprice No. 24 is here as a challenge: a theme, eleven variations and a finale, up to F7,
where the Bach pieces stop at D6. It asked for things the scores could not say before:

- *Left-hand pizzicato* (Var. 9): the bow leaves the string and a finger of the left hand plucks it.
  A track can now hold plucks. The string is plucked where the hand is: by the finger that stopped the
  note before, as it leaves, if that was up to 5 semitones higher on the same string, and otherwise by the
  next finger, 3 semitones above the note. That is 16 to 81 mm past the stopped (or open) end. The E
  string is plucked harder than the others, as it rings least.
- *Repeats* are played, in the app too, as the score says `repeats: yes`. `--no-repeats` leaves them out.
- *Grace notes* are played before the beat, 50 ms each, but never in more than half the time of the
  note before. They are too short to judge, so the report leaves them out.
- *Staccato under a slur* (Var. 1): each note starts afresh in the same bow, lifted between. It is not a
  thrown bow: nothing here bounces.
- *A tempo for each part*, the source's. `--tempo` moves them all alike.
- *Strings*: Var. 3 is `strings: G D`, for the source's "sempre sul G e D".
- *High positions*: the bow moves nearer the bridge as the finger goes up, in every piece
  (MODEL_NOTES "The player on these strings"), as far as it can get in the time ("The bow drifts along the string"). Under two notes it goes by the lower finger, within 0.18 of
  what the higher leaves to sound.
- *Tenths* (Var. 6) are held where the fingers are no more than 0.34 of the string apart.

Choices that are not in the source are in the import script. Var. 8 strikes all three notes of every
chord, where the source holds the top one: the bow cannot hold it while the lower two move. The "sempre
legato" bars of Var. 10 get one slur each. The last chord has its own bow, after the trill. A p
is not very soft (`LOUDNESS` in `recording/bowing.ts` has it), because the highest notes are weak already: those of Var. 10 are some
15 dB below the loud variations at the instrument with the usual 0.5, and 0.65 gains 2 dB.

4 seeds, with the repeats: 9.0 +- 1.6 of 1597 judged notes a run fail. The most frequent are the C#6
plucked in bar 113, too quiet, and the quick low A3 that starts bar 155, both every time. An open E slurred from the E an octave above went on ringing at the octave
every time, so the planner no longer does that.

It is also the piece for `npm run performance`. In a 4-core cloud container the violin model takes 3 to 4% of
the time each audio block has, no more at the end than at the start. The heap of the page is the same after
90 plays as after 45, and steady through the whole piece. The pieces are planned in up to 4 workers when
the list first opens, so the page does not wait for them, and one that is chosen goes first, alone. It does not read the audio thread's own heap, but the memory of the
whole renderer process levelled off too, over 60 plays.

Not done: accents only count at the start of a bow, and there is no vibrato.

## La Folia

A theme of 16 bars and its variations, for violin alone, 8.1 minutes. The source has tempos, metres and double bars, but
no names: "Var. 1" and so on are ours. It needed these:

- *A metre for each section* (`time:`), from 3/4 to 12/8, and `beats:` for each. The theme leans on its second
  beat, like a sarabande, so it has `beats: strong strong weak` wherever it returns, and so does Var. 1, which starts on that beat.
- *Turns* (`tu`; `TURN` in `plan.ts`): note above, note, note below, note, at most 70 ms each, on the beat. The source's sharps
  and naturals for the note below are kept. The notes next door in a turn or trill are never an augmented second away, so
  C#5 turns through B, not Bb, also where the source does not say so.
- *Tremolos* are written out: a chord struck again (Var. 11, 12), or two notes in turn under a held melody (Var. 4), 107 ms each. There the
  fingers stay where they are, so only the first two notes count in choosing strings; before that, the planner let
  the melody go after its first few notes.
- *Fermatas* (`^`) hold a note 1.5 times its length, `rit` comes down to 0.75 of the tempo, and `n` and `v` are the source's down and up
  bows. The importer reads them only if asked to (`marks`), as the other scores have some that they do without.

Where it differs from the source:

- Hairpins and breath marks are left out.
- The five notes marked as natural harmonics (bars 9, 18, 86, 96 and 153) are stopped as usual.
- Grace notes that are chords are played one by one from the lowest, before the beat. In bars 3 and 11 the
  grace note is slurred from the note before, and played as the sixteenth that bar 147 writes there.
- A trill or turn on a double stop is on its top note. The file does not say which, but in bar 168 the notes after the
  trill lead to the top one.
- Bar 31 starts with two even eighths, as bar 47 does. With the source's dotted ones, its three grace notes
  would have 23 ms each, too short for the bow to get going.
- The upbeat to bar 161 has its own bow, so that Var. 9 starts down.

6 seeds in three stretches: 8.7 of 2696 judged notes a run fail (1.0 +- 0.6 in bars 1 to 64, 4.5 +- 0.3 to 128 and
3.2 +- 0.9 to the end). The most frequent are the last C5 of bar 76, cut to 9 ms by the grace notes after it, every time, and the slurred
E5 that enters on the E string in bars 97 and 103. Two notes held together are typically 0.5 to 1.2 cents from the interval
planned. In bar 79 the first D6 is let go after a thirty-second, as the hand moves for the tremolo below.

## The Cello Suite

`instrument: cello` in a score's header picks the strings, the tuning of the hand and the body
(`strings.ts`). A cellist's hand spans less, in semitones, than a violinist's, so the planner changes string
or position sooner.

It is a cellist's (`HANDS` in `body.ts`): neighbouring fingers a semitone apart, so a minor third from
first to fourth, or a major one with the hand extended (a tone from first to second is then some 67 mm; one teacher says
about 7 cm). A shift costs as much for the same interval as on the violin, though it is twice as far. No measured shift
times were found, so the times are the violinist's. The thumb stays behind the neck: no first finger above the octave.

Only the Sarabande has `ease: 1` and `rubato: 1`, as the user suggested. It then shifts four times, for the trills in bars 6 and
10, takes eight breaths with the bow, and lasts 74 s, not 72. As many notes go wrong as without (1.4 +- 0.6 of 184,
20 seeds each).

Compared with the Mutopia Project's encoding, bars and note lengths agree but for one ornament in the
Sarabande. Where they differ the scores are corrected as Mutopia has them (`changes` in the import script). Five are slips that break the pattern around them:
Prélude bar 5 (second note E3, not G3) and bar 11 (last note D3, not F3),
Allemande bar 29 (G2, not A2, under the chord), Courante bar 27 (four notes a step low), and Menuet I bar 19
(second note E3, not D3; also where it returns, bar 67). For the rest the user trusts Mutopia: they heard the first of them as a wrong note, and checked
the next three. Nobody has looked these up in a manuscript:

| | the source | Mutopia, and here |
|---|---|---|
| Prélude bar 22, beat 2 | B3 | A3 |
| Allemande bar 29, the two notes before beat 3 | G3 F#3 | F#3 D3 |
| Courante bar 7, beat 2.5 | D3 | B2 |
| Sarabande bar 2, second and third notes | G3 A3 | A3 B3 |
| Sarabande bar 3, end of beat 2 | D3 C3 B2 | E3 D3 C3 B2 |
| Sarabande bar 4, note before beat 2, and beat 2 | A3, chord D2 A2 F#3 | G3, F#3 alone |
| Menuet II bar 31, last E | E2 | Eb2 |

The tempos are the source's, but for the Sarabande: 40 rather than its 30, which is very slow. The first
Menuet is played again after the second, as bars 49 to 72. A mordent is the note, the one below, and the note.

The Courante is `held`. Lifted strokes leave its sixteenths 81 ms, and a cello string takes 50 to 70 ms to
speak: 24.0 +- 0.6 of 417 notes a run had no clear pitch, against 2.5 +- 0.6 held (8 seeds each).

Wrong notes a run, over 8 seeds (the Sarabande 20):

| | judged | failed |
|---|---|---|
| Prélude | 655 | 2.5 +- 0.4 |
| Allemande | 503 | 2.1 +- 0.8 |
| Courante | 417 | 2.5 +- 0.6 |
| Sarabande | 182 | 1.1 +- 0.4 |
| Menuets | 406 | 1.4 +- 0.6 |
| Gigue | 218 | 0.4 +- 0.3 |

Two fail in most runs: the D4 that starts the trill in Courante bar 10, and the F#3 that starts the mordent in
Allemande bar 8. Both are too short for a pitch to settle.

## The Allemanda's phrases

Its running sixteenths hide where it closes, so somebody has to read it. The user approved the result below, so the score
has a `phrasing:` line; `--phrasing 0` is strict time.

| Bar, beat | What closes there | Mark |
|---|---|---|
| 1, 4 | no close: the first gesture rises to a held E5 | `,` |
| 6, 1 | F major, the first full close | `,,` |
| 9, 2 | no close: a breath before the long dominant of A minor | `,` |
| 12, 3 | the falling sequence comes to rest on D4 | `,` |
| 15, 3 | A minor, after the long dominant and the piece's highest notes | `,,` |
| 16, 3 | the A major chord, a half close: the end of the section | (section) |
| 18, 2 | no close: the line has leapt to F5 | `,` |
| 23, 1 | G minor, after two bars pressing into it | `,,` |
| 28, 1 | no close: the line reaches A5, and the long last sequence starts | `,` |
| 31, 2 | no close: the high Bb5, before the last dominant | `,` |
| 32, 3 | D minor, the end | (section) |

Lighter arrivals (D minor in bar 3, A minor in 11, B flat in 19, F in 25) had commas at first. They are gone, as the players below run straight
through them. The [DCML corpus](https://github.com/DCMLab/bach_solo) ends phrases at 6, 16, 23 and 32 too, but not at the others. The user wanted settling "more and more often", so
the light ones in bars 1, 12, 18 and 31 were added where all three players take time. Bar 9 is a reading: only one of them clearly does.

The arch of `shapePhrases` is for a song. Baroque lines go in time until they settle onto the last beat of the phrase (`settlePhrases`), as in the
Baroque presets of the KTH rules ([Director Musices](https://github.com/docfry/Director-Musices)): hardly at first. The rest of this section is how the
figures came about; the ones in use are at its end.

The pulse stays regular on the whole. In the user's words, "the big chord changes are pillars and many of the notes between are ornamentation". So what a
close takes is given back over some 12 s on either side of it, and the chord it arrives on falls in time: within 0.12 s of a steady pulse at every close
but the last of each half. Those are not given back, as the pulse starts afresh after the double bar. The piece takes 130.0 s, not 128.4.

At first the tempo was back within 1 s, fastest at once, and it was slowest on the last note, which in bar 6 is the third sixteenth of the beat. The user found
the amount "about right", but the pick-up and the start of bar 6 very abrupt. So a phrase now arrives on its last *beat*, eased into from the beat before, and
the tempo comes back over 1.6, 2 or 3 s, longer after a firmer close, with no corner anywhere.

Then it settled by 14, 25 and 45% and flowed 6% faster between, giving back only some of it. The user missed the pulse, and found the notes' speeds too far apart. Bars had been
3.8 to 5.1 s long, and the second half ran over 2 s late; away from the double bar they are now 3.9 to 4.2 s. Notes are 0.96 to 1.30 times their
length, not 0.94 to 1.45. The violinists below are less regular than either: without the ends of the halves their bars vary by 5 to 12% (standard deviation), these by 2%
and the version before by 6%. But theirs change more from one beat to the next, where that version wandered slowly.

That was 7, 15 and 30%, and the violinists below are compared with it. The figures were set against three violinists in the [Bach Violin Dataset](https://github.com/salu133445/bach-violin-dataset) (Telmanyi, Sato, Jongerius; the last two with repeats,
averaged), from its alignments, whose steps are 32 ms. How much longer (%) than its neighbours each beat is, from two beats before the close to one after:

| Close | here | players |
|---|---|---|
| 6, 1 | -2 7 11 7 | -7 3 22 16 |
| 15, 3 | -3 6 11 6 | 9 6 22 4 |
| 16, 3 | -1 15 26 26 | -1 16 45 35 |
| 23, 1 | -2 7 11 7 | 18 14 18 3 |

Over all beats the correlation with their average is 0.78, and 0.66 without the ends of the two halves. With single players it is 0.56 to 0.66; theirs
with each other are 0.31 to 0.56. But the marks and figures were chosen with these same recordings in view, so that is a fit, not a test.

Failed notes, 20 seeds: 0.6 +- 0.2 of 545 a run, and 0.6 +- 0.2 in strict time, so no more than before.

*Organic time.* A chart of the speed (`npm run speed-chart`) then showed strict time for bars on end, and the same dip at every close. The user agreed: "the speed changes
are too abrupt compared to the rest". So now:

- A close is 4.5, 9 or 20% slower. The tempo falls towards it over 40% of the phrase and picks up over 30% of the next, within limits, so no two go alike. The end of a
  half is felt coming from before its last phrase: bars 15 and 16 are one long broadening.
- Between closes the player moves on as the music grows tense and eases as it relaxes: a note comes 0.09 s sooner for each 1 of tension (`tension.ts`, below). As that
  moves notes and not the tempo, the pulse cannot drift.

Speeds go from 50 to 63 beats a minute, not 46 to 62, and the middle 80% from 56.7 to 62.0, about as before; each close is within 0.1 s of the pulse, but for the ends of the halves. `phrasing: 0.8` would be a
fifth less of all of it. The correlation with the three violinists fell from 0.78 to 0.66. Away from the closes nothing tried explains their give and take (the height of the line, its rise,
leaps, the harmony, how quick the notes are, the beat: all within 0.21), and there they agree with each other only by 0.25 to 0.31. So this is a choice, not a copy.

The user found that "certainly smoother", but "the speedups are too much", and asked for half the variation and for the fastest note to go at the old tempo of 60.
So the score has `phrasing: 0.5` and `tempo: 58.5`: speeds go from 53 to 60, and the middle 80% from 56.9 to 59.4.

### Between the halves

The user missed time "on the final note of the first half, and before the second half starts", above all in the cello's Allemande, whose last note led straight into the next upbeat; the
Allemanda has a short rest there. The three violinists take 2.1 to 3.9 beats over the Allemanda's last chord and rest, at seven joins, where 1.75 are written: 1.2 more on average. So at
the end of a section the last note is held for 0.9 s more, and a breath of 0.7 s follows, any written rest included, both times `phrasing` (`finishSections`). At 0.5 the Allemanda
takes 2.4 beats there; the cello holds its note for 1.09 s, not 0.77, and is then silent for 0.35 s. The user found it a clear improvement. The last note of the piece is held as well. Nothing of it is given back.

## Swells

The user had this turned on for the Allemanda. `swell: 1` (`--swell 1`) has the music swell and fade with its tension, the same curve that bends the time, by 5 dB for each 1. Three sources add up (`tension.ts`): the phrase, which builds until 62% of the way and
relaxes, in full if it has 14 beats; the line, by how much higher it is than it has been of late; and the harmony, if it is asked for (below).
Without a key the first two do it. In the Allemanda it is up to 2.8 dB each way by the half bar, always gradual. The high notes are the violin's weakest, so a swell towards them mostly
makes up for that: the loudest and softest half bars are 7.6 dB apart, and 7.2 without. Failed notes, 20 seeds: 0.8 +- 0.3 of 545 a run.

### The cello's Allemande

The same method on a second piece (BWV 1007), with the Allemanda's settings: `phrasing: 0.5` and `swell: 1`. The phrases and the harmony are our reading, helped by a published
analysis of the harmony. Full closes: bar 4 (G), bar 24 (A minor) and bar 29 (G). Light ones: bars 6, 8, 12 and 22. It was first played at 64.25, not 66 (see "The tempos" below).

Speeds go from 58 to 66 beats a minute, the middle 80% from 62.4 to 65.2. Barlines keep within 0.06 s of a steady pulse in the first half; in the second they come some 0.2 s late as a whole, from the slow start
after the double bar. The swells are up to 2.6 dB each way by the half bar. It lasts 120 s, not 117. Failed notes, 20 seeds: 0.3 +- 0.1 of 507, and 0.6 +- 0.2 of 503 before.

### The Sarabanda's phrases

The same again for the violin's Sarabanda, whose harmony and phrases are our own reading. Full closes: bar 8 (A, the half), bar 16 (G minor) and the first beat of bar 24, where the coda starts. Light ones: bars 5, 13 and 21.
Its sections at bars 10 and 24 are there only for the repeat, so they say `joined: yes`: no phrase ends there.

It had time of its own already, from the breaths of the bow, which stay, and from `rubato`, since retired. At first the tempo was
45.5, not 46 (see "The tempos" below). The third beat is still light, 3.8 dB below the others (4.1 before). It lasts 113 s, not 112. Failed notes, 20
seeds: 0.1 +- 0.1 of 301. Two violinists hold the end of the first half less than we do: one by 0.6 s once and not at all the other time, one hardly.

The lower half of the chord in bar 21, two As an octave apart, rings some 10 dB louder than the rest of it, and in about 1 take of 10 speaks weakly instead. That was so before; the report does not judge notes touched in passing.

### The cello's Sarabande

The fourth piece, as a test of how far this carries: nothing in the player was changed for it, and the amounts are the violin Sarabanda's. All that was read are its phrases, four of four bars: a light close
in bar 4 (D), the half in bar 8, and a full one in bar 12 (E minor). The tempo is 39.5, not 40, found by `npm run before-after -- --fit`, which also gives the tempos of both allemandes as they had been chosen by hand, and 46 for the Sarabanda's 45.5.
The user then wanted it "a touch quicker": 42, at which it lasts 72 s, and fails 0.3 +- 0.1 notes as before.
The third beat stays 4.7 dB below the others (4.5 before); the last note of the first half gets 1.95 s and a breath of 0.36 s, not 1.74 and none. It lasts 76 s, not 74. Failed notes, 20 seeds: 0.3 +- 0.1 of 182
(0.1 +- 0.1 before), all of them the G#2 in bar 14 (3 of 20) or the C#3 in bar 8 (2 of 20).

*Is the harmony worth writing out?* Not for the swells. Without the `=` lines they differ by 0.1 to 0.2 dB in these four pieces, 0.7 dB at most, and no note moves by more than 9 ms. It is one voice of three, smoothed over 1.2 beats.
The harmony does its work earlier, in finding where the phrases close. (It was then made louder: see below.) The method is in the `score-interpretation` skill, "Phrasing a baroque dance".

### The Corrente's phrases

The first quick dance. The same method, but `phrasing: 0.3`, as a dance in one flow bends less, with `swell: 1` and `harmony: 2`. The closes: A at bar 4 (light), F at 12 (full), and one long arch over E and A from 17 to the double bar; then D minor at 28
(light), G minor at 37 (full, and the next phrase starts on the very next note), A at 44 (light), and after the C#6 of bar 49, the highest note, the last phrase from 50, with its turn aside at 51 (Bb, G#o7). The chords are our own reading, beat by beat.
At 117, as at first, the middle 80% of its notes go at 113 to 119, and only the A that ends the first half is much broader. It lasts 82 s, not 81, and has 6 retakes, not 4. Wrong notes: 0.3 +- 0.1 of 431.

### The cello's Courante

As the violin's Corrente, which the user approved: `phrasing: 0.3`, `swell: 1`, `harmony: 2`. It closes in G at bar 8 and in E minor at 28 (both full, in mid-bar), and lightly in G at 22 and before 14 and 36, where the line
climbs over a held D, and later G. The harmony is our reading, helped by the DCML corpus as in the Allemande. The middle 80% go at 114 to 119. It lasts 66 s, not 63, with 4 retakes, not 6. Wrong notes over 20 seeds: 0.5 +- 0.2 of 417, against 0.1 +- 0.1 over 10 without phrasing.
The C2 that starts bar 35 failed in 3 of 20: the open C swings slowly, and let in very gently it can start an octave high (bars 34 and 35 alone: 5 of 100 with `gentle: 1`, 3 with 0.5, none with 0.25 or 0). So it gets 0.25 at most
(`OPEN_C`). The G2 of bar 8 failed in 2 of 20, but in none of 100 in bars 7 and 8 alone.

### The Giga's phrases

`phrasing: 0.3`, `swell: 1` and `harmony: 2` again. The full closes are in F at bar 8 and in G minor in the middle of 30, the lighter ones in D minor in 5 and 34 and A minor in 16; phrases also start
at 12, after the echo, and at 25. The echoes of 11 and 26 stay as marked. The chords are our own reading, as the DCML corpus has no Giga. The middle 80% go at 80 to 83 dotted quarters a minute. It lasts 118 s, not 114, of which the A before the double bar takes 1.

The user found it "too jerky", as if there was "a change every few notes", and wanted shapes of two bars or more. What was looked at:

- *The shaping.* The line is heard over 1.5 beats and the harmony over 0.7. That is slow in an allemande, but beats go by quickly here: the swell turned round every bar, by up to 6.3 dB in half a bar. So a score could say how short a shape may be (`span: 2`, until "Tension by the clock" below made that needless):
  neither then makes waves shorter than two bars. It now turns every two bars, 3.2 dB at most in half a bar. Three phrases that were hardly longer than that are gone.
- *The lifts?* In the arpeggios the separate sixteenths are lifted after 0.08 of their 0.12 s, and come out 9 dB softer than the slurred ones between them, by threes. Leaving them on the string, as nothing under 0.13 s was lifted, brought the notes over 6 dB
  from the one before down from 21% to 6% (4% in the Allemanda). But the user found the lifting there "nice and idiomatic", so it is back: contrast between slurred and lifted notes is part of the figure, and not a fault to even out.

Wrong notes over 20 seeds: 1.0 +- 0.2 of 908 (1.6 +- 0.4 on the string).

With the lifts back, the user found the Giga "much better", so the Corrente and the cello's Courante have `span: 2` too. The Corrente's swell turned round every 1.2 bars and now every 2.3, with 2.7 dB at most in half a bar, not 5.2. The Courante's did so every
2.3 bars already, but with 2.8 dB at most, not 4.7. Both stay at 117. Wrong notes over 20 seeds: Corrente 0.6 +- 0.2 (0.5 +- 0.2 without), Courante 0.6 +- 0.2 (0.3 +- 0.2), with the long D2 of its bar 18 an octave high in 3 of 20.

### The cello's Menuets and Gigue

The last of the dances, as the others: `phrasing: 0.3`, `swell: 1`, `harmony: 2`. The harmony is our reading, helped by the DCML corpus.

*Menuets.* `span: 2`. Phrases of four bars, with full closes at each half and in the middle of 16 (E minor) and at 40 (B flat). The halves of each menuet are `joined`, as a hold and a breath every eight bars stop the
dance: they are left for where one menuet gives way to the other. The middle 80% go at 114 to 119. It lasts 113 s, not 108.

*Gigue.* Its bars are half as long as those of the violin's Giga, so `span: 4`; 2 would allow what was too jerky there. Closes: light in bars 4 and 8, full in E minor at 20 and on the first note of 28, and light in D at 24.
The middle 80% go at 83 to 88. It lasts 48 s, not 46.

*Soft low notes.* The D2 at the end of the Courante's first half began an octave high in 3 of 20 takes. It started with 1.45 of weight for its speed (some 2 is usual), and at 1.7, in bars 1 to 18 alone, it failed in 1 of 40 at most. So on the cello's C string a stroke starts with 1.75 at least
and lightens after 0.1 s (`firmlyInto`): six notes in the Suite.

In the Menuets the F#3 of bar 47, soft at a close, began an octave high in 16 of 40 takes. The bow was at 0.136 of the string, as softer notes are played further from the bridge, and near a seventh a new bow finds the octave. At 0.13, or with a tenth more weight, none of 40 failed. Many notes are there and
do no harm, so only the quick ones of a cello with a bow of their own, which have no time to recover, now stay within 0.135 (`RECOVERS_S`): 85 in the Allemande, 31 in the Menuets, 12 in the Gigue, 4 elsewhere in the Suite.

Wrong notes over 20 seeds: Menuets 0.3 +- 0.1 of 406, Gigue 0.1 +- 0.1 of 218, Allemande 0.1 +- 0.1, Courante 0.5 +- 0.2, Sarabande 0.1 +- 0.1; over 10: Prelude 0.5 +- 0.2.

### La Folia's phrases

`phrasing: 0.3`, `swell: 1`, `harmony: 2`, as the quick dances, and it is as long as five of them.

- *The ground gives the phrases.* Dm A Dm C F C Dm A, then the same to a close on Dm: a full close (`,,`) after every eight bars of it, and a light one (`,`) after four where they are slow, in the theme, Var. 4, the Finale and the Coda. Var. 9 and 10 have two bars of it in each of theirs. The harmony is our
  reading: the ground, and what each variation makes of it. The theme's return, which strays to F# minor and D major, has the most notes from outside the key.
- *Where one variation runs into the next* (2 into 3, the theme's upbeat into 9, 9 into 10, 11 into 12) the later one is `joined`. After the others the player holds the last note a little, and breathes for 0.2 s.
- *`span: 3`.* It counts in the piece's last metre, 3/4, so it is nine quarters in every metre: 5 s at the quickest tempo, and two bars of the longest, 9/8. The swell turns once every 2 to 5 bars, and only the grandest, in Var. 6, reaches 4 dB.
- *Tempos* are the source's. It lasts 496 s, not 488. Within a variation the bars go at 94 to 102% of what is written, but for the last.
- *At first no `style: baroque`*, as this is Kreisler's Corelli. It has it since, as the user preferred that blind in four passages of five. Its bow had a fuller tone than that of the pieces by Bach, until they were given the same (MODEL_NOTES "One bow"). A score with a full close in it settles at its closes as the dances do, whatever its style (`settles` in `plan.ts`).
- *Grace notes that open a section* belong to it. The hold at the end of Var. 12 fell on those of the Finale, not on the chord with the fermata: the first bar was at 82% of its tempo, and is now at 96%.

3.8 +- 0.4 notes of 2698 go wrong in a run, over 10 seeds, and 4.2 +- 0.6 without all this.

### The Caprice's phrases

`phrasing: 0.3`, `swell: 1`, `harmony: 2`, as La Folia. The harmony is our reading.

- *Phrases* are the halves of each variation, four bars and eight, with a full close between them. The first half is repeated, and closes only lightly before that: a repeat is no longer taken for the end of a section, with a hold and a breath (`unfold` in `plan.ts`).
  The last variation runs on into the Finale, which has phrases at 148 and where it turns to A major, at 152.
- *`span: 4`*, as its bars take less than a second: 3.7 s. The swell then turns once in 3.4 bars, and in 2.1 without.
- *`rubato: 0.5`*, not 1, as phrases settle by themselves. The last bar of a variation takes 1.5 to 2.0 s, a little longer than before; that of the first half no longer broadens by itself.
- *Tempos* are as they were. It lasts 223 s, not 221, with the same four retakes.

3.3 +- 0.5 notes of 1607 go wrong in a run, over 20 seeds, and 2.9 +- 0.5 without all this.

### The Prélude and the Allegro assai

The last two pieces to be phrased, and neither is a dance. The user has not heard them so yet.

- *The Prélude* has `phrasing: 0.5`, as the allemandes, `swell: 1` and `harmony: 2`. The DCML corpus has our phrases too: closes at bar 10 (in D, the full one), at the hold in 22 and at 28, all but the lightest, before 5, 15, 20 and 37.
  The last is there for the climb: without it the bars from 29 to the end were one swell, whose top was over before the G4s of 39 to 41, and bar 27 was louder than they. Now the player draws back at the end of 36 and grows to 41. Bar 39 is
  read as D7, not G: it is the six-four before the dominant, and as a G chord it relaxed there. It lasts 144 s, not 142.
- *The Allegro assai* is as quick as the Corrente, so `phrasing: 0.3`. Lightly closed before 5, 15, 21, 29 and 37, and 47, 55, 63, 69, 77, 85 and 97, by the changes of figure and key. The harmony is our reading; the corpus does not have the piece.
  A mark at 101, where the opening comes back, made a last phrase of two bars, too short to swell, so there is none. 143 s, not 141.

### The tempos

Phrasing eases more than it hurries, so a piece gets longer. For the Allemanda the user asked for a tempo at which its fastest note goes as fast as before (58.5, not 60), and so the others were lowered too, by 1 to 3%. That was wrong: "most things have got too slow". All but
the Allemanda are back at their own tempos, and the cello's Sarabande stays at 42, which the user asked for. Phrased, they last 1 to 2% longer than without. Speeds, wrong notes and some of the lengths above were measured at the lower tempos; at these, over 20 seeds (La Folia 8): Corrente 0.3 +- 0.1, Sarabanda 0.3 +- 0.2, Giga 0.7 +- 0.2, cello Allemande 0.8 +- 0.3 (0.1 at 64.25), Courante 0.1 +- 0.1, Menuets 0.5 +- 0.2, Gigue 0.1 +- 0.1, La Folia 3.6 +- 0.5.

### Phrasing broadens the ends

`rubato:` is gone. It broadened the end of every section, as measured from one violinist, and phrases now see to most of that. What was left, half of it, at the end of a piece or a variation, is part of `phrasing` (`BROADENS` in `plan.ts`): in full from 0.3 up, so in a quick dance too. "It's conservative
compared to a human in a live concert but it's probably good for a recording". The Caprice, both Sarabandes and the carol play just as they did with their `rubato`; the other phrased pieces have it now as well, and La Folia, with its variations, lasts 504 s instead of 496. An excerpt that stops within a section does not broaden.

### Harmony in the swells

`harmony: 1` (`--harmony 1`), next to `swell`, gives the harmony a say that can be heard. A chord is tense by its kind (a seventh 0.35, a diminished one 0.7) and by how far it is from home: 0.3 for each note from outside the key, whose
raised seventh in minor belongs to it. So in D minor Dm is 0, A7 0.35, E7 0.95 and G#o7 1.2. That is felt over 0.7 beats, not 1.2, counts 0.6 in the tension, and relaxes where the chord resolves. In the Allemanda it asks for up to
2.9 dB; as heard, most beats change by -1.5 to 1.4 dB, and at 2 by -1.9 to 1.8. Bar 13 (Bb) steps back, bar 14 (E7) grows, and Am relaxes. In bars 9 and 10, in long slurs, little of it comes out.
The user heard it and preferred it at 2, so the four Bach dances with `swell` have `harmony: 2`. Wrong notes over 20 seeds: Allemanda 0.8 +- 0.2, the cello's Allemande 0.5 +- 0.2 and Sarabande 0.3 +- 0.3, all as before; the Sarabanda 0.4 +- 0.2, from 0.1 +- 0.1, as the F4 in bar 5 now slips an octave up in 4 of 20. The old, inaudible share of the harmony is gone with it. No recording was at hand to measure how violinists do it.

### Tension by the clock

The tension (`tension.ts`) was measured in beats, chord names and semitones, all fitted by ear to the Allemanda, so each piece with quicker beats needed a line of its own, `span`, that
kept its swells to two bars or more. It now goes by what a listener has: seconds, the notes of a chord, and the piece's own range.

- *Seconds.* The line is heard over 1.5 s and against the last 5, a harmony is felt over 1 s, and a phrase of 8 s builds up in full. In a quick dance that evens out what comes and goes within two bars, so `span` is gone:
  the swell turns round every 3.1 s in the Corrente (two bars), 4.4 s in the Giga (2.3 bars), 2.8 s in the Menuets (1.9) and 3.0 s in the Caprice (3.3).
- *Dissonance.* A chord is as tense as its notes grate: 0.35 for each tritone, 0.25 for a semitone and 0.1 for a whole tone, and 0.3 for each note from outside the key as before. A dominant seventh is then 0.45 (it was 0.35), a diminished seventh 0.7 (as before),
  and a minor seventh, which was as tense as a dominant, 0.1. Any set of notes will do, in no key at all.
- *High* is by the piece's own range: 1.2 standard deviations of its line, not 6 semitones.
- *The peak* of a phrase was at 62% of the way, always. It is now where line and harmony are most tense, if that is not far from there: mostly between 50 and 75%.

One set of numbers for all, chosen to stay close to what the user had approved in eleven pieces: the new curves have a correlation of 0.94 to 0.98 with the old, and half of all moments are within 0.2 to 0.5 dB of what they were (95% within 0.6 to 1.3).
What each source says (`SAYS`) and the 5 dB of a swell are taste, and stay as they were.

*Wrong notes a run*, as everything now plays, with all pieces phrased and the drifting bow of MODEL_NOTES (5 to 16 seeds):
Allemanda 0.6 ± 0.2, Corrente 1.0 ± 0.3, Sarabanda 0.4 ± 0.2, Giga 2.1 ± 0.4, Allegro assai 4.8 ± 0.8, La Folia 5.6 ± 0.4, Caprice some 5 (4.0, 5.1 and 5.9, ± 1 each, in three counts), God Rest You Merry 0.1 ± 0.1;
cello Prélude 1.1 ± 0.3, Allemande 0.8 ± 0.3, Courante 1.0 ± 0.3, Sarabande 0.3 ± 0.2, Menuets 0.5 ± 0.3, Gigue 0.3 ± 0.1. Before the bow drifted the Giga had 1.2 ± 0.3 and the
Allegro assai 2.9 ± 0.4. The Caprice had 11.5 ± 1.0 until the bow leaned in more (MODEL_NOTES "Leaning in more").

### Pillars and ornament

A `weight:` once made chord changes stand out from the ornament between them, by 1 to 2 dB up and 1.5 down. The user found the differences too much, no score used it, and it is gone. What the harmony says is in the swells.
The harmony is written in the score, a line under each bar with a chord a beat (`=  | Dm . A7 .`). It is a reading, as a single line only implies its chords.
In the Allemanda 73 of its 86 changes fell where the [DCML corpus](https://github.com/DCMLab/bach_solo) has one too, before bar 22 was corrected against it. Finding the changes from the notes alone was tried on
68 movements in that corpus, by how much the pitches differ from beat to beat, how low the note is and the place in the bar: 0.74 (area under the curve, 0.5 being chance), and 0.72
by the place in the bar alone. That is not enough to go by, and in an allemande most beats bring a new chord anyway.

## A player with a body

Every piece is played by one. At first the planner's left hand could be anywhere at once, and its time was as strict as a machine's; a player
with a body was an option, `ease`, that only the Caprice and both sarabandes had. It is always there now, and the option is gone:

- The bow is taken back less in the pieces that did without: in the Allemanda once, not 16 times, and in the Prélude not at all, instead of 13 times.
- To manage that, short up bows go quicker, to get back up the hair. They had more pressure for it as well, which made the weak
  notes the loud ones: 28 steps of over 5 dB in the Prélude, where there had been 12. With little more pressure there are 12 to 19, and in the Allemanda 34 to 44,
  where there had been 50. With none more they were too light, and began an octave high: 2.2 +- 0.4 notes a run failed in the Giga, and with `LIGHTEST` 0.9 to 1.6.
- A few grace notes between held ones no longer set the tempo of a passage. They had slowed La Folia's Finale by 60%.
- A player starts in first position (`startAt` in `fingering.ts`), and outside baroque music is drawn back to it a little too (`HOMELY`), or the
  Christmas carol went up the neck to spare one crossing. In the Caprice that moved 16 of 1711 notes.

What the body can do is kept apart from what the player makes of it:

- *The body* (`body.ts`): four fingers, what each can reach from where the hand is, and the least time both
  hands need from one note to the next: for a finger to fall, two to land together in tune, the hand to travel,
  the bow to turn, cross or roll. It knows no music, and the violin model knows nothing of it.
- *Fingering* (`fingering.ts`), a skill: sparing the hand. The search in `doublestops.ts` goes over strings,
  fingers and hand positions together. In a baroque score the player also likes the open sound of long strings: each
  note above first position costs a little (`HOME`), so the hand comes home soon. Without that it settled higher up: 553 of the
  Allegro assai's 1196 notes were stopped from above first position, and now 71 are. From 0.6 to 1 a note, `HOME` gives nearly the same fingering.
- *Pace* (`choosePace` in `timing.ts`), a skill: one tempo for each variation, at which its harder stretches are
  fluent, never faster than written. The tempo then bends slowly between hard and easy bars.
- *Runs* (`shortRuns` there), a skill: a hard run of up to 3 s between held notes does not slow the rest. The
  player starts it broadly, sprints through the middle, faster than the hands could keep up, and settles at the end.
- *Shifts* (`shifts.ts`), a skill: under a slur, a finger leaving a note of 0.2 s or more is carried along the string
  with the hand, for up to 0.12 s: gently at first, fast through the middle, then settling. The bow dips smoothly, to some 0.43 of its
  speed and pressure in a rising shift onto a beat and 0.28 in one to be hidden, each up to 0.08 more or less, and is back 0.05 s after the beat. The finger relaxes to 0.45 of a firm stop in the middle, which takes the edge off the high partials; at 0.35 the
  next notes start to fail. The finger heard is the same one (octaves), the old one (going down, and always in a baroque score;
  the new one falls on the beat), the new one (going up onto a beat: it takes over at once and slides into its note), or a blend
  (going up between beats: they change over half way). One that is there before the beat gets no new accent. (With the bow lightened in one step and an accent on arrival, slides sounded "electronicky".)
  From quicker notes the shift is hidden. `--slides` scales them, and 0 leaves them out.
- *Ringing* (`ringing.ts`), a skill: a finger stays down when the bow leaves its string, if the hand can spare it and its note goes with the next ones, until the string has died away, so that chords and broken chords
  ring on. `--ring off` lifts them all, and `--ring all` keeps neighbours in a scale too. See MODEL_NOTES "Fingers left down".
- *Octaves* (`fingering.ts`) are held with 1 and 4, and fingered (1-3, 2-4) only high up, where they are narrow enough.
- *The bow* (`planBow` in `bowing.ts`), a skill: planned ahead over the whole piece. How long a retake takes is the body's
  (`retakeTime`: 0.02 to 0.08 s, by how far the arm goes back; quicker than a real arm, as the next stroke takes 0.05 to 0.1 s more to speak and the ear counts that in). Some of that comes off the end of the note before. In the Caprice
  retakes are spared: many strokes each a little faster or slower do instead, and what is left goes into rests and after long notes.
- *Landing* (`LANDING` there): after a retake a strong stroke lands moving at 0.3 of its speed (0.15 on the cello), and is 2 to 4 dB louder in its first 0.1 s.
  At 0.5 a D4 in the Sarabanda jumped an octave in 6 of 20 runs. Light strokes start from rest: landing left them up to 7 dB weaker throughout.
- *Breaths* (`takeBreaths` in `timing.ts`), a skill, only with `style: baroque`. The user hears
  a down bow on the beat as singing out, an up bow as breathing in, and a retake as a very short breath. It belongs to big chords and
  strong beats that go down again after a note of a third of a second or more: a dozen in the Sarabanda, which makes it dance. A line of quick
  notes alternates instead, and a retake in it sounds like a mistake; so the Allemanda has one, between its halves, and short up bows are free
  to go further up the hair. A breath is heard in the tempo, not as a hole: the two beats before broaden little by little, by the time the arm
  needs and a tenth of a beat more, and the next three win it back. The piece is as long as before.
- *Phrasing* (`shapePhrases` in `phrasing.ts`), interpretation: with `phrasing: 1` each phrase starts 9% slower than written, flows on
  through the middle, some 6% faster, and settles to 15% slower at its end. It takes as long as in strict time. A comma in the
  score is where one starts. Only the carol plays with it; the figures are a first guess, not measured from a player. It knows
  nothing of harmony or contour. With `style: baroque` it is `settlePhrases` instead: see "The Allemanda's phrases".
- *Shape* (`shapeAt` in `bowing.ts`), the player's arm and ear, in every piece (`--shape 0` for none): a long bow, one note or a slur, is not even. The user, a violinist: it is "like
  a sung note, some development in the middle", and a down bow fades and an up bow grows a little, "which modern violinists work to avoid but it's natural". The
  first version gave every bow of a second or more the same swell; before hearing it the user warned that this "would be too regular and can feel seasick". So now it grows with
  the length of the bow (none at 0.5 s, all at 2 s), is halved in a slur of three notes or more, and is fullest later before a higher note and earlier before a lower one.
  It adds 1.5 to 2.5 dB within a long bow. On a phone's speaker that is hard to hear; more than three times as much, without the stress of the beats, was heard "certainly". The user found La Folia
  "a great example", but wanted it smoother, so the shape is one curve, together with the lighter beats (MODEL_NOTES "Within long bows"). Then they asked for it in every piece.
- *Drawing the bow* (`DRAW`, `PLACES`, `FULL` and `leverAt` in `bowing.ts`), the arm's skill, in every piece (`--draw 0` for none): each stroke has its place on the hair, slurs and separate notes go at about one speed,
  a single note wins back a slur's hair, the bow is held at one end, and joined strokes lean into the beat. See MODEL_NOTES "How the bow is drawn".
- *Broadening* (`broadenEnds` in `timing.ts`), interpretation: a piece or variation broadens at its end, as part of `phrasing`.

At first each move was given its time where it fell. The user heard "a rhythm in surprising places":
a violinist has practised a tempo at which the passage flows. And as only shifts took time, runs of thirds and tenths
stayed far too fast. Then all of Var. 6 went at 75, and the user found it too slow, suggesting that a violinist would
rather shape the runs. So does the one below: her sixteenths there take about 225 and 220 ms at the start of a run, 155 to 175 in
the middle, and 215 or more at the end. Here they take about 165,
130 and 165, and the held notes 1.13 times their length. At 180, 140 and 180 it was "slightly on the side of careful".

The figures were set against one violinist's bar-by-bar tempo: Elizaveta Lutsenko, a
[studio recording of 2007](https://archive.org/details/art-without-borders-2007) that its uploader marks as public
domain. It was aligned with the strict recording made here (dynamic time warping on semitone bands). Repeats agree
within some 6%. Quarters a minute, the median over the bars:

| | written | violinist | here |
|---|---|---|---|
| Theme | 130 | 131-141 | 130 |
| Var. 1, 2 | 130 | 119-128 | 130 |
| Var. 3 | 100 | 62-71 | 100 |
| Var. 4 | 140 | 133-158 | 140 |
| Var. 5 | 140 | 108-125 | 140 |
| Var. 6 | 130 | 66-82 | 117, and less in the runs |
| Var. 7 | 130 | 96-108 | 127 |
| Var. 8 | 130 | 127-135 | 124 |
| Var. 9 | 130 | 115-130 | 130 |
| Var. 10 | 100 | 64-67 | 100 |
| Var. 11 | 110 | 65-73 | 83 |
| Finale | 110 | 106 | 88, but more in its easy bars |

It is one player, and the figures were fitted by hand to these few tempos, so they are no more than plausible. Var. 3
and 10 are slow by choice, not because the hands need it: that would be a `tempo:` in the score. The leaps of Var. 5 are still
too easy. In the violinist's rubato the last beat of a first half takes 1.13 times its length, and the last four of a
variation 1.05, 1.17, 1.4 and 1.66, with the breath before the next. Nothing like it happens at shifts.

With the repeats, the Caprice lasts 222 s, and not 202 as in strict time (the violinist 270, Perlman's 1972 recording 266). In the
Bach pieces the body changes the time only for breaths.

By the report's count more notes went wrong with it at first, 14.2 +- 0.8 of 1605 a run and not 9.4 +- 0.6 (20 seeds; 15.4 +- 1.1 since the bow is planned as now): slurred ones (9.3, from 5.0), where the new
fingering crosses strings, such as the A4 at bar 82 beat 2.75 and the E5 at bar 135 beat 1.25.
A slurred
crossing to a string that last played an octave away is counted as wrong 18% of the time, others 1 to 3%: the string rings on
from before. A rule to avoid that was tried and taken out. The user finds the ringing "a nice touch a lot of the time", so
those counts are not all faults.

Planning the Caprice takes some 2 s on a desktop, and without a body took 0.3 s. The app does it in a worker.
