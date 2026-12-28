---
name: speed-chart
description: Draw how fast each note of a score in this repo is played, as a chart (PNG) of the tempo over the bars, for one version or up to three together. Use when the user asks to see or draw the tempo, the speed of the notes, rubato or phrasing, or says that the time is too regular, abrupt, uneven, rushed or drags; also to show what a change to the timing did.
---

# Speed chart

`scripts/speed-chart.mjs` plans a passage and draws each note's speed: its written length over the time it gets. Bars are equally wide, so
versions of different length line up. It makes no sound and takes a second or two. For loudness, see the `loudness-chart` skill.

```bash
npm run speed-chart -- --score bwv1004-1-allemanda                                    # the whole piece
npm run speed-chart -- --score bwv1004-1-allemanda --line phrasing=0 --line phrasing=1   # settings against each other
npm run speed-chart -- --score bwv1004-1-allemanda --save /tmp/before.json             # then change the code, and
npm run speed-chart -- --score bwv1004-1-allemanda --with /tmp/before.json             # draw both
```

`--help` lists the rest. In a cloud session set `CHROMIUM_PATH=/opt/pw-browsers/chromium` if the browser is not found.
The score has to be in one metre.

## Reading it

- Higher is faster. The axis fits the lines, so read its numbers: a deep dip may be 5%.
- *A long flat stretch* is strict time, which can sound mechanical next to a dip. *Dips all of one shape* sound like a habit.
- *A steep side* is what is heard as abrupt, more than a deep dip with gentle sides.
- `--with` takes any line in the same form (`speeds`: from bar, to bar, beats a minute), such as a violinist's, measured. Do not commit those.
  An alignment is only so fine: at 32 ms a step, a beat of 1 s is out by up to 3%, and single sixteenths mean nothing.

Look at the picture yourself first, and send it with what to look at, by bar and beat.
