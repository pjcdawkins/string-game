---
name: score-interpretation
description: Build or refine an interpretation of a score for this repo's violin player - tempo, articulation, stress, bowing, fingering, shifts, rubato, ornaments. Use when adding a piece to recording/scores, when a piece sounds mechanical, rushed, careful or "electronic", or when changing how recording/ plans a performance.
---

# Interpreting a score

An interpretation is everything the notes do not say. Here it is made of a few lines in a score,
the rules that read them, and the user's ear, which decides. `recording/README.md` has the
measurements and the reasons; read "Style" and "A player with a body" there first.

## Keep the layers apart

| Layer | Where | It may know |
|---|---|---|
| The music's own choices | header lines in `recording/scores/*.txt`, written by `scripts/import-score.mjs` | this piece |
| The player's skill | `fingering.ts`, `shifts.ts`, `bowing.ts`, `timing.ts` | score, style, what the body can do |
| The player's body | `body.ts` | reach, travel, time; no music |
| The violin | `src/audio/dsp` | controls only; never the player |

Ask which layer a complaint belongs to before touching anything. "No hand could do that" is the body.
"A violinist would not do that" is skill. "This piece should not do that" is a score line. Do not fix a
musical choice by bending a physical constant. The one exception so far is in `retakeTime`, and says why.

## 1. Read the piece

Before choosing, write down for each section:

- **Character**: dance, song, study or show piece? What would a dancer or singer do?
- **Where the weight is**: which beats of the bar, and what carries it (long notes, big chords).
- **Texture**: a running line, a melody with rests, chords, double stops.
- **What is hard**: thirds, tenths, leaps, high positions; how long each hard stretch lasts, and what is around it.
- **Style**: `style: baroque` turns on conventions that are wrong elsewhere (see `BowStyle` and the README).

## 2. Choose the score lines

Leave a line out where the default is right. Scores are generated, so edit the entry in
`scripts/import-score.mjs` and run it, not the `.txt`.

| Line | Use it for |
|---|---|
| `tempo:` (also per section) | the character. A variation that is slow by choice gets it here, not from `ease` |
| `style: baroque` | trills, lifts at leaps, breaths before chords, discreet shifts |
| `articulation:` `held`, `light`, `lifted` | how separate the strokes are |
| `stress:` `plain`, `light`, `strong` | how much the beats stand out. Subtle by default |
| `beats: strong strong weak` | dances that lean elsewhere than on the downbeat |
| `p`, `mp`, `mf`, `f`, `ff` before a note | how loud from there on; f is the usual, as without a mark. Long notes also change colour |
| `soft:` | how soft a p is; less so for music that is high and weak anyway |
| `strings: G D` (per section) | a colour the source asks for |
| `ease: 1` | hands that need time: fingering, shifts, the bow's plan, breaths |
| `rubato: 1` | each section broadens at its end |
| `phrasing: 1`, and commas between notes where phrases start | each phrase flows on and settles, in the same time. With `style: baroque` it goes in time and settles onto its last beat, more after `,,`, a full close, and at the end of a section |
| `phrasing:` in a baroque score | also holds the last note of each section, and breathes before the next |
| `joined: yes` (per section) | the music runs on into it: it is a section only because of a repeat |
| `swell: 1` | the music swells and fades with its tension (`tension.ts`): the phrase and the height of the line |
| `harmony: 1`, with `swell` and `=` lines | tense chords, and those far from the key, swell too, and relax where they resolve. The user preferred 2 |
| `span: 2` | no swell or change of pace from the line or the harmony is shorter than two bars. For quick dances: the user found the Giga jerky without it |
| `even: 0.8` | the bow makes up for notes the instrument plays louder or softer. On by default; 0 for not at all |
| `gentle: 1` | the bow lets in the notes that come out loud more gently. For notes that sound abrasive. On by default; 0 for not at all |
| `weight: 1`, and `=` lines with the chord on each beat | chord changes stand out as pillars, and notes outside the chord are lighter. Works by the line alone without chords, but less surely |
| `shape:` | how much long bows open out like sung notes, by length and by where the line goes, fade going down and grow going up. 1 by default; 0 for even bows |

`ease` and `rubato` default to 0. The Sarabanda and the Caprice set both. Try them with `--ease 1 --rubato 1`, and
only write them into a score when the user asks, as that changes what the app plays.

### Phrasing a baroque dance

Four pieces went this way (two allemandes, two sarabandes, violin and cello) with the same amounts, so start from them. What has to be read is where the phrases close.

1. Find the closes, from the harmony and the bass: where does it arrive, and in which key? Put `,,` after a full close (a cadence in a new key, or home) and `,` after a lighter one. One every
   three to eight bars is usual; more is fussy. The mark goes before the first note of the *next* phrase, which is often in mid-bar, after the note of arrival. Bars that repeat in fours are a hint, not a rule.
2. Is every section a real one? Where only a repeat, or its first ending, divides the music, give the later section `joined: yes`, or the player stops and breathes there.
3. Set `phrasing: 0.5` and `swell: 1`. If the score has `rubato: 1`, make it 0.5: it then broadens only the end of the piece.
4. Fit the tempo, so that the top speed stays what the user knows: `npm run before-after -- --score NAME --before phrasing=0,swell=0,rubato=1,tempo=OLD --fit`. With `ease`, prefer a tempo near it that keeps the
   number of retakes, as the bow is planned anew for each.
5. Look at the `speed-chart`: closes should be gentle dips, no two alike, and nothing should stop in mid-phrase.
6. Record and cut with the same command and `--bars` instead of `--fit`: a clip over a close and the join of the halves, and the whole piece. It skips takes with a chance slip; judge those over 20 seeds.

The harmony (`=` lines) is optional: only `harmony` and `weight` use it.

Quick dances want less: the Corrente, which the user approved, the cello's Courante and the violin's Giga have `phrasing: 0.3` and `span: 2`, and so do the cello's Menuets (their halves `joined`) and Gigue (`span: 4`, as its bars are short: think of 3 to 6 seconds). So does La Folia (`span: 3`): in variations the ground gives the phrases, and one that runs into the next makes that one `joined`. It has no `style: baroque`; a `,,` anywhere is enough for a score to settle at its closes. Without either, `phrasing` is the simpler arch.
The Caprice, with `span: 4` and `rubato: 0.5`, went the same way: `,,` before each second half; repeats close lightly by themselves.
Not tried yet: preludes.

## 3. What a good player does

Learned by ear, mostly by getting it wrong first.

**Time**
- Never add time where a difficulty falls. It is heard as a rhythm in a surprising place. A player has practised one
  tempo at which the whole passage flows; choose that.
- Do not slow a whole variation for a few hard bars. A short hard run starts broadly, hurries through the middle and
  settles at the end. Only long hard stretches need a steadier tempo.
- Give and take. Broaden little by little before an event, then win the time back after it, so that the pulse returns.
- Skilful beats careful: if in doubt, go a little faster than is comfortable.
- Fast runs of double stops are hard on every note, not only at shifts.

**Bow**
- The wrist loosens by itself for long joined strokes and stiffens for quick ones (`loosenWrist` in `bowing.ts`). If a change of bow sounds wrong, look there, not in the score.
- Going down on the beat sings out, going up breathes in, and a retake is a very short breath. It is heard in
  the tempo, not as a gap.
- Retakes are rare. They belong to big chords (three notes often go down, four nearly always) and to strong beats
  after a long note, as in a sarabande, which they make dance. In a running line, as in an allemande, more than one or two
  sound like a mistake: alternate, and get back up the hair with freer up bows. Small lifts are fine.
- Plan the bow over the whole piece, so that it never has to be taken back merely for want of hair.
- A strong stroke lands already moving; a light one is placed.
- A long chord is spread slowly, a short one quickly (`ROLL` in `doublestops.ts`). It is a rule for every piece.

**Left hand**
- Baroque: mostly first position, for the open sound of long strings. Go up for what is out of reach or for a phrase, then come home.
  Elsewhere the hand may stay up to save shifts. On the lower strings high notes jump an octave more easily.
- Octaves are 1-4. Fingered octaves (1-3, 2-4) are for high positions.
- A shift under a slur can be heard; from a quick note, or with a new bow, a good player hides it.
- Which finger slides matters: the same one, the old one (discreet, and going down), the new one (expressive, going up into a
  beat), or a blend.
- In a slide, everything eases: the hand moves fastest in the middle, the bow lightens most there, the finger relaxes,
  and nothing accents the arrival. Any step or corner sounds electronic.
- No two are alike. Vary them, by a rule that gives the same plan every time.

**Ornaments**
- A trill leans, then beats faster and faster, then stops on its note. Even ones grate. Short ones have no room for shape.

**The violin**
- A string that rings on from before is not a flaw, even where the report calls the note wrong.

## 4. Change one thing, and let the user hear it

1. Say what a violinist would do, and where in the score it matters.
2. Look at the present plan first: list the events in question (`planPerformance` with the options) with bar, beat,
   length and gap. Most surprises were visible there: retakes in a running line, octaves held with 2-3.
3. Change the layer it belongs to. Prefer one rule that a player would recognise to several special cases.
4. Record before and after, and cut a short clip: old version, a second of silence, new version (`npm run before-after`, if options of the plan make the difference). Send that first, then the whole piece.
5. Ask one concrete question about it. You cannot hear it, so say what was measured and leave the verdict to the user.
6. When the user corrects a choice, put the reason in the README in a line or two, with the numbers.

If the user approves a passage, keep it: check afterwards that its timing and fingering are still the same.

## 5. Measure

To see the shape of a line or a bow, draw it: the `loudness-chart` skill, and for the tempo `speed-chart`.

```bash
npm run recording -- --score NAME --bars 1-8 --ease 1 --rubato 1            # quick
npm run recording -- --score NAME --ease 1 --rubato 1 --seeds 20            # wrong notes, a few minutes
```

- Judge wrong notes over 20 seeds, with their error; one run says little. **Player faults** must be none, or explained.
- The count misses a note that is right but weak, and one that speaks late. Compare levels too, note by note.
- A recording starts with `LEAD_S` (0.2 s) of silence: add it to the plan's times.
- What is heard as a gap is the silence and the time the next stroke takes to speak, some 0.05 to 0.1 s.
- A real violinist's recording is a good check of tempo and rubato. Use one that is free to use, only to
  measure from, and do not commit it. It is one player: a guide, not a target.
- Try three or four values of a new constant. Several had a cliff (the finger's pressure in a slide, the speed of a landing bow): stay clear of it and
  note where it is.

`node e2e/recording.mjs` plays the last *build*: use `npm run recording`, or build first, or a change in `src/` is not heard.

Before committing: `npm run lint`, `npm run build`, `npm test`. With `--ease 0 --rubato 0 --phrasing 0 --weight 0 --swell 0` every plan has to stay
exactly as it was, unless changing it is the point.

## Not done yet

*Tension* (`tension.ts`) is a first version. The user calls dynamics by harmony and contour a fundamental musical idea, but wants it balanced with other
concerns, and music without a key has to work too: keep its sources separate, each of them optional.

*Phrasing* knows only where phrases start (README, "The Allemanda's phrases"), not where their high points are. It comes from reading the music, not
from the body, so it is not part of `ease`. Where a phrase settles, ease in from the beat before and out over longer: a tempo that comes
back at once is heard as abrupt. Closes that all have one shape, with strict time between them, are too: draw the `speed-chart`. Players run through many light arrivals, but take time at high points.
Keep a broad pulse: the big chord changes are pillars that fall in time, and what lies between them is largely ornament, which may bend and is paid back around them.
