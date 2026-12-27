---
name: loudness-chart
description: Draw how loud a passage of a score in this repo comes out over time, as a chart (PNG) with the bow strokes, notes and bars, for one version or up to three together. Use when the user asks to see or draw the shape of a line, a bow, a phrase or an accent, asks for a loudness or level chart, or says that something sticks out, bumps, pumps, dips or is not smooth; also to show what a change to the player or the violin did.
---

# Loudness chart

`scripts/loudness-chart.mjs` plays a passage with the app's own player and violin model in Node, and draws its level.
It takes some 10 to 20 s for a few bars, and needs no build.

```bash
# how it is now
npm run loudness-chart -- --score la-folia --bars 1-4

# settings against each other: options of the plan, commas between several
npm run loudness-chart -- --score la-folia --bars 1-4 --line shape=0 --line shape=1 --name "Even bows" --name "With shape"

# a change to the code: keep the line first, then draw both
npm run loudness-chart -- --score la-folia --bars 1-4 --save /tmp/before.json
npm run loudness-chart -- --score la-folia --bars 1-4 --with /tmp/before.json
```

`--help` lists the rest. The picture goes to `recordings/` (not in git) unless `--out` says otherwise. In a cloud
session set `CHROMIUM_PATH=/opt/pw-browsers/chromium` if the browser is not found.

## Choosing what to draw

- Four to eight bars. A row holds the whole bars that fit in 12 s (`--row`); fast music wants shorter rows, 4 to 6 s.
- Two lines are easier to read than three. Draw the one that matters last: it is on top, and the bows and notes are its own.
- Compare like with like: the same bars, and settings that do not change the tempo, or the lines drift apart.

## Reading it

- *A sharp notch at a grey line* is the bow turning. That is the player's wrist, not the shape of the note: 5 to 8 dB there is normal.
- *A cliff in mid-stroke* is a sudden change of bow. If it comes just before a beat, suspect the lighter beats (`easing` in `recording/bowing.ts`).
- *Ripples at an even spacing* are the bow moving in steps that are too big.
- *Ripples that are not even*, 5 to 8 a second, may be a trill or double stops beating.
- *A step where the note changes under one bow* is the violin: some notes bloom (MODEL_NOTES "Which notes bloom").
- It is the level of the instrument before the limiter and the reverb. The app holds the loudest moments down, so there the difference is less to the ear.
  It is not weighted for the ear either: a low note can look louder than it sounds, above all on a small speaker.
- Under 1 dB is hard to hear. Say so, rather than explain every wiggle.

## Showing it to the user

Look at the picture yourself first. Send it with one or two sentences on what to look at, by bar and beat, and a clip of the
same bars (`npm run recording`): the user judges by ear, and the chart only says where to listen.
