# Model notes: bow-attack reliability, and where to take the model next

## Silence is exactly zero

Every recursive state here decays geometrically, so left alone it does not reach
0: it sinks into denormal numbers and, with rounding, can stay there for good
(`DCBlocker` parked at -4.9e-322). CPUs compute those several times more slowly,
so an instrument that had fallen silent cost *more* than one being played.
Measured after a single pluck, as a share of real time: ~2% for the first 80 s,
then 8–11% and staying there. **Browsers are affected**: Chromium's AudioWorklet
thread does not flush denormals (checked in an actual worklet, version 159; same
jump as in Node). Firefox and Safari were not measured.

- *Contributors.* The output chain is most of the cost (DC blocker plus eight
  biquads then; since, one bank of 45 modes, flushed the same way). The delay lines get stuck too, at float32's much higher limit
  (~1e-38), and feed everything after them. The contact temperature, the
  torsional reduction and the bow smoothers go denormal within seconds of a bow
  lift, while the strings still ring; they cost little.
- *The fix.* State below 1e-30 (-600 dB) is set to 0 (`flushed` in
  `filters.ts`), at the existing 512-sample metering ticks, so nothing is added
  per sample and the block size does not matter. A string's waves are cleared
  all together, and only once all six lines are below the limit: a sounding
  string is never touched. 32 s of mixed bowing, stopping, plucking and
  ringing on came out bit-identical to the old code, with the hair at 0 and 0.05.
- *Adding a state?* Flush it in `StringSim.flush` or `BodyOutput.process`.
  `test/denormals.test.ts` walks all state and fails on any denormal, bar a few stray samples
  in a delay line.

## What makes one string unlike another (added later than the notes below)

**The complaint.** The strings of one instrument sound too much alike. The same pitch played high on the next lower string
is darker on all three recorded violins and cellos (`reference/README.md`). In the model it was
brighter at 4-8 kHz.

**What was missing is the string's own damping.** `darkness` and `loss` act once per bounce at the bridge, by amounts
chosen by hand. A real string loses its treble inside itself, all along its length, and a thick
wound one far more than a steel E. How fast a partial at 4 kHz fades on an open violin string, 1/s:

| | G | D | A | E |
|---|---|---|---|---|
| real, extrapolated from Percival's fits | 86 | 51 | 24 | 8 |
| the model before | 37 | 52 | 76 | 106 |

It had the order upside down, and much of that was arithmetic. The delay lines interpolated with a
straight line, which takes some treble off at every read, and a short string is read more often. That alone cost the E about
90 of its 106.

**What was done**

- `bendLoss`: damping that grows with the square of the frequency and with the length that sounds. One one-pole
  filter a string, between finger and bow, tuned out like the others. `darkness` is now 0 on every
  string; a little loss at the bridge is left in `beginBlock`. The second polarisation has the same damping.
- The delay lines read with a cubic (`Tap` in `filters.ts`).
- `impedance`: a heavier string pushes the bridge harder. From the tension: Z = T / (2 L f0). A pluck is a pull of a given
  force, so its loudness stays as it was.
- The bow. Pressure means the same force on the violin's D, A and E, and the lighter ones feel it more: x1.23 on the A, x1.31 on the
  E, by impedance. On the G the player leans in by the same rule turned round, x1.47, for a damped string needs more
  force to hold a note (Mansour et al. found that too). The cello's `CELLO_BOW_WEIGHT` went from 1.3 to 2.
- One derived number, `ORDINARY_AMP2` = (v / beta)^2 / 12, replaces the eight hand-measured `nlAmp2Ref`. Those were
  taken at the auto-bow's 0.22, so the keyboard's stroke, at 0.32, was up to 10 cents
  sharp. Long notes are now within 3 cents.
  Only an open or low-stopped string still goes sharp, up to 8 cents, under a bow faster than that. The planner works that out
  from the same formula (`drift` in `recording/doublestops.ts`), where it had eight fitted rows and a limit.

**Sources.** Numbers only; all of these works are under copyright.

- G. Percival, *Physical modelling meets machine learning* (PhD thesis, Glasgow 2013), tables 3.3 and 3.5: decay and inharmonicity
  of five violins and three cellos, measured on the instrument, partials up to about the tenth. The violin's `bendLoss` is the
  median of his B2 over f0^2. The first table is his whole fit, B1 + B2 (n - 1)^2. B1, the same at every frequency, is what `loss` and the nut
  already do, and most of what an E loses.
- H. Mansour, J. Woodhouse, G. Scavone, "Enhanced wave-based modelling of musical strings", parts 1 and 2 (Acta Acustica
  102, 2016), table I: tension, impedance, stiffness and damping of D'Addario Kaplan Solutions cello strings, on a granite
  base. The cello's `bendLoss` is fitted by eye to their formula at 2-4 kHz. Percival's cellos have 1.4 to 3 times as much. Since doubled for that
  reason, see "What keeps a note from speaking cleanly"; the figures in this section are from before.
- "Typical string properties", knutsacoustics.com: ranges of tension and impedance, which the violin's typical 44, 45, 55 and 77 N lie in.
- C. Desvages (PhD thesis, Edinburgh 2018): Pickering's constants for violin strings.

Not used for fitting: the lower partials of Percival's plucks. The open G's 1st, 2nd, 3rd, 5th and 10th now fade at 1.5, 2.2, 3.6, 6.9 and
22 per second; his medians are 0.6, 2.0, 2.0, 5.4 and 20.

**What it did.** Same pitch, next lower string, mf, dB relative to 250-1000 Hz:

| | violin 2-4k | 4-8k | cello 2-4k | 4-8k |
|---|---|---|---|---|
| recordings | -1.5 to -4.6 | -4.6 to -7.8 | -3.4 to -5.2 | -4.3 to -5.1 |
| before, bow at its fixed place | 0.9 | 5.5 | -1.3 | 2.2 |
| after | 0.5 | 1.8 | -2.8 | -2.1 |
| before, bow at the same share of the string | -0.6 | -1.1 | -0.1 | 0.0 |
| after | -1.1 | -3.5 | -2.1 | -2.2 |

(Four noise seeds; the cello varies by up to 1 dB either way between them, the violin by half that.) So the string's part of the difference is mostly there. What is left on the violin is largely the bow, which stays put as the string gets
shorter. The levels came right too: the lower string was 2 to 3 dB too quiet and is within the recordings' spread, or
near it. The violin's average spectrum is 5.4, 4.9 and 5.7 dB from the three recordings (was 6.0, 5.3, 6.8).

**What it did to reliability**

| | before | after |
|---|---|---|
| attack maps, clean, all cells (16 trials) | 68% | 79% |
| cello C, G in Helmholtz motion at mf | 50, 69% | 78, 97% |

Wrong notes a run in the scores, with the player's dynamics in both (12 seeds):

| | notes | before | after |
|---|---|---|---|
| Allemanda | 545 | 0.5 +- 0.2 | 2.7 +- 0.4 |
| Giga | 908 | 1.9 +- 0.6 | 2.5 +- 0.4 |
| La Folia | 2696 | 7.4 +- 0.7 | 8.8 +- 1.1 |
| Paganini 24 | 1605 | 4.6 +- 0.6 | 5.5 +- 0.6 |
| cello Prelude | 655 | 1.8 +- 0.5 | 1.5 +- 0.3 |
| cello Gigue | 218 | 0.2 +- 0.2 | 0.0 |

Double stops, chords, slurs and crossings are as good or better, but for double stops at 1.6 times the weight (1.6% fail, was
0.8%). A note on a new bow takes some 10 ms longer to speak in the slowest tenth of cases. CPU: about 2.8% of real time
instead of 2.5.

**The clean ranges have moved.** Any map of pressure against contact point made before this is out of date: the G takes 1.47 times the force
per unit of Pressure, the A 1.23, the E 1.31, the D 1, all cello strings 1.54. And the strings themselves want something else.

**Judge by "in Helmholtz motion", not by pitch.** `settles()` accepts a note at pitch that slips twice a period. A cello's C did that
half the time while hardly ever counted as failed.

### The player on these strings

**Where a new bow starts an octave high.** The rise in wrong notes above was in new bows on the A and E: G5, C5 and C#6. Bowed at a simple fraction of the string
left to sound, a new stroke can settle on the octave. E string, a sixth up, 80 new bows and slurred crossings a cell, wrong at 0.3 s:

| 1 / share | 4.4 | 4.6 | 4.8 | 5.0 | 5.2 | 5.4 to 7.4 |
|---|---|---|---|---|---|---|
| wrong | 0 | 0 | 10 | 13 | 3 | 0 |

The A does it less (4 at most). From 0.7 to 1.8 times the pressure it stays. G5 on the E and C5 on the A had the bow at a seventh.
Whether the old strings hid this was not tested.

**So the bow follows the finger** (`contactFor` in `recording/plan.ts`), as a player's does: no further from the bridge than 0.135 of
the string left to sound. Under two notes that is of the longer string, and no more than 0.18 of the shorter: following the higher finger, the
lower notes of the Caprice's octaves failed (36 a run). Failed notes a run, 8 to 16 seeds:

| | bow at 0.12 (at most 0.285) | at most 0.18 | 0.135 | 0.12, but off a 5th, 6th and 7th | 0.135 and 0.18, as now |
|---|---|---|---|---|---|
| Allemanda | 2.7 +- 0.4 | 2.5 +- 0.3 | 0.4 +- 0.1 | 0.8 +- 0.2 | 0.1 +- 0.1 |
| Giga | 2.5 +- 0.5 | 2.5 +- 0.5 | 0.4 +- 0.2 | 1.6 +- 0.4 | |
| La Folia | 9.8 +- 1.0 | 5.4 +- 0.6 | 5.3 +- 1.0 | 4.9 +- 0.8 | 4.6 +- 1.0 |
| Caprice | 5.4 +- 0.8 | 4.1 +- 0.5 | 36.1 +- 3.8 | 4.5 +- 0.6 | 3.9 +- 0.9 |
| cello Prelude | | | 1.0 +- 0.3 | 1.8 +- 0.3 | |

With the dynamics below as well: Allemanda 0.2, Corrente 0, Sarabanda 0, Giga 0.4, Allegro assai 1.8, La Folia 4.0 +- 0.7, Caprice 1.8 +- 0.5; cello
Prelude 1.0, Menuets 0.2, Gigue 0. One note fails every time: the C5 that ends bar 76 of La Folia.

It also does much of what was left to do for the difference between strings: a pitch on the violin's next lower string is now 3.4 dB darker at 4-8 kHz, and 1.1 at 2-4.
This is for scores. In the app the bow is where the user puts it, and a C#6 there can still jump.

### Dead ends

- **Bending stiffness.** Real strings are far stiffer than `stiffness` ever made these (now 0): partial 20 of an open G is some
  20 to 90 cents sharp. Four allpasses a string did it properly, and it helped the contrast (cello -4 dB
  at 1-2 kHz). But it moved the violin's spectrum away from all three recordings, made bowed notes 1 to 7 cents
  sharp, and fast notes jump the octave: 7.1 wrong notes against 2.8 in the Giga, 3.8 against 1.0 in the Allemanda. The two
  sources also differ by 4 to 8 times on the wound cello strings. Worth another try with better data, or
  with a player that can cope.
- **More force on every string.** x1.25 mended the Allemanda and spoiled the Giga.
- **Full impedance at the bow** (E at 1.9 times the force): the E goes wrong in the Giga, on Bb5.
- **The straight-line interpolation kept.** Its loss had been holding the E steady under slurs into high positions. With it
  the violin's contrast is gone again (4-8 kHz about +4.6 and 0.0).
- **Loss at the finger** instead (`loss` x2, x3): hardly helps the E and harms the G. A real finger's is some 15 times too small to do that job.

### Next

- **Gut strings.** In a set of equal tension, traditional on baroque violins, the gauge goes as 1 / pitch. Then Z goes as 1 / f0: a G has 3.4 times an
  E's impedance, not the 1.9 here. `physical()` takes it as four tensions, but the damping of gut has to be found.
- `torsional` and `thermal` are still by hand. Only the cello's D has a published torsional impedance here (1.8 kg/s to 0.55).
- The strings still ring in sympathy as if all had the same impedance (`BRIDGE_COUPLING`).

## The string rolls under the bow (fix: the rasp, or bitone)

Replaces the two kinds of torsional loss described in the next section, which is kept
for what it measured. It is in `tickComplete` (`src/audio/dsp/StringSim.ts`), with
the same per-string `torsional` amounts.

**The complaint.** A raspy medium-high sound under any but the shortest strokes, on all
strings, worst on the lowest (a cello's C, a violin's G): "a bit like a bitone, as if we
were stopping the string where the bow is placed".

**The cause is exactly that.** The bow used to be a rigid stop while the string stuck to
it (`vJ = vBow`; the torsional loss acted only in slip). Between slips the short piece of
string from bow to bridge rang on by itself, at f0 / beta (beta: the bow's distance from
the bridge as a share of the sounding string): 543 Hz on a cello's open C with the bow at
0.88, 1630 Hz on a violin's G. On a real string these ripples are damped, because the bow
holds the string's *surface* and the string rolls under the hair.

- The part of it that is in step with the note is only tone colour: harmonics near 1/beta,
  2/beta... stand out. The part out of step is the rasp: energy *between* the harmonics,
  14 dB above its surroundings within a few percent of k f0 / beta, on all four strings measured.
- It is not the bow's force noise. With that at 0 the level stays the same: the motion is
  irregular by itself.
- Not the thermal friction, the hair, the coupling of the strings or the pitch drift
  either: none of them, switched off, took it away. Nor the body: it is in the bridge wave.
- A higher sample rate (96 and 192 kHz, filters matched) lowers the noise by some 5 to
  15 dB in many strokes, but leaves it at -24 dB against the harmonics on the cello's C.
  So the coarse timing of the slips feeds it, but is not the origin.
- On the cello's open C a stroke at the auto-bow's default speed and pressure was not even Helmholtz motion: the
  fundamental was 7 dB short of an ideal bowed string's, and the ripple the largest thing
  in the wave. The tuner and the recordings' report still read the right pitch, so
  neither can catch this.

**The model.** Friction that moves the string by an excursion e also rolls it, at the speed
`roll * (e - rollSpring)`, where `rollSpring` follows e slowly: a dashpot (the twist runs
off along the string and is lost) beside a spring (a twist cannot grow for ever). The
surface, not the string's centre, sticks to the bow or slides under it, in both phases, so
there is no step in the force where they meet. The spring is what the first attempt at a
torsion in both phases lacked (see the next section): without it the bow slips away over a
rolling string, the threshold rises, and slow or heavy bows choke. `ROLL_RETURN`, how fast
it takes over, is 0.3 times the open string's frequency.

**Measured.** Bridge wave, at 48 kHz, keyboard, auto-bow and slow strokes, open strings and
a fourth up; energy between the harmonics near k f0 / beta, against the whole note (these
four rows with `ROLL_RETURN` at 1):

| | before | after |
|---|---|---|
| cello C | -41 dB | -60 dB |
| cello G | -45 | -60 |
| violin G | -47 | -59 |
| violin A | -42 | -49 |

All noise between the harmonics, 1 to 8 kHz, against the harmonics there, and the strokes
with exactly one slip per period (open, 2 and 7 semitones up; keyboard, auto-bow, slow and
hard strokes; 3 seeds; `ROLL_RETURN` 0.3):

| | noise before | after | one slip per period before | after |
|---|---|---|---|---|
| cello C | -23 dB | -33 dB | 47% | 58% |
| cello G | -25 | -34 | 58% | 83% |
| cello D | -30 | -39 | 92% | 97% |
| violin G | -30 | -38 | 92% | 100% |
| violin D | -30 | -36 | 97% | 100% |

The level is the same within 0.3 dB, and there is 0.7 dB less of 1 to 8 kHz.

Whole pieces, 20 noise seeds (`npm run recording -- --seeds 20`; the times are from seed 1):

| | failed notes per run, before | after | median time to speak, new bow, before | after |
|---|---|---|---|---|
| Prélude, cello (655 notes) | 2.7 ± 0.3 | 1.7 ± 0.3 | 50 ms | 40 ms |
| Sarabande, cello (182) | 1.1 ± 0.4 | 0.8 ± 0.5 | 50 | 35 |
| Allemanda, violin (545) | 2.4 ± 0.4 | 0.8 ± 0.2 | 30 | 25 |
| Giga, violin (908) | 2.8 ± 0.4 | 1.9 ± 0.5 | 30 | 20 |

The Giga's and the Sarabande's gains in failed notes are within the scatter. Heard by the user:
on the cello's open C the second note is gone, or too low to notice.

**What it does not do.** The in-step part, the stronger harmonics near 1/beta, is hardly
changed. It comes from the drop in friction at each slip, so it grows with pressure. What
lowers it, tried on top of the roll:

- *Less thermal softening.* The contact heats enough to take the sliding friction from 0.3
  to about 0.05. With a floor at half of 0.3 the ripple loses 1 to 2.5 dB, without softening
  3 to 5, but fewer notes settle (cello C: 56% of strokes with one slip per period, 42%
  with the floor, 15% without softening).
- *Treble loss on the nut side as well* (all of it is at the bridge now): about 1 dB.
  *A darker bridge*: 0.5 to 1 dB.
- *A lighter cello bow* (1.0 for 1.3): 2 to 5 dB, but the open strings catch less often.
- *Finite hair width* made it worse with the roll, and before it helped only the cello's C.

**Also tried.** Rolling in the stick phase alone, with the old slip loss kept: nearly the
same noise, one more mechanism. Both the roll and the old slip loss: more strokes on the
cello's G and violin's G fail to settle. More roll (1.4 times) or less (0.7): the
same within the scatter, but 1.4 is worse with a fast spring. At 0.7 the cello's C and G have 58% and
69% of strokes with one slip per period, and noise at -34 and -33 dB. `ROLL_RETURN` 2 or more lets fewer strokes settle.

**The rasp** is pinned in `test/stringsim.test.ts`: energy between the 8th and 9th harmonics.

## Torsional loss at the bow (replaced: see the section above)

Implements the top item under "Why the model is more capture-prone" below: a
simplified lossy torsional impedance at the bow junction. It lives in the
bow's stick–slip solver in `src/audio/dsp/StringSim.ts` (`tickComplete`), with a
per-string `torsional` amount in `StringSpec` (default 0 = off) set in
`instrument.ts`.

**The physics, and the one design choice that matters.** The bow rides on the
string *surface*, which twists as well as translates. During a slip the sudden
release spins the string; that twist is heavily damped, so we treat it as a
pure loss that carries off part of the slip instead of launching it all as a
transverse wave. Concretely, a slip moves the transverse junction only
`torsTransFrac = 1/(1 + torsional)` of the way from the incoming (free) velocity
toward the solved slip velocity — the remainder is dissipated. That is a loss
channel *right at the bow point*, where an attack's aperiodic junk lives, so it
damps the spurious double-slip/whistle regimes that a hard attack captures.

The choice that matters: **the shunt acts only in the slip branch; the stick
phase is left exactly as it was** (same threshold, `vJ = vBow`). An earlier,
more "complete" version modelled torsion as an admittance in parallel with the
transverse waveguide across *both* phases — physically tidier, but it raised the
stick threshold, so at low bow speed or crushing force the string stuck
permanently and the note choked to silence (over-pressure and slow bows died).
Restricting the loss to slip keeps every stick-dominated regime — sustained
tone, slow bows, over-pressure, the sul-tasto subharmonic — behaving as before,
because those are stick-heavy and the attack transient is slip-heavy. This is
where the physical benefit concentrates anyway.

**What it does, measured** (harness scripts drive `StringSim` in Node exactly as
the attack-tuning method below; classify settled pitch by autocorrelation over
many stochastic strokes):

- *Widens the attack wedge.* At the hardest attack corner — a stopped note with
  the finger still landing, fast bow ramp, no bite ("land", the narrowest case
  documented below) — G-string capture climbs monotonically from ~92% (off) to
  100% around `torsional` 0.4–0.5 and stays there; the octave-flips it used to
  throw are gone. The effect is a clean, basin-free rise (unlike the parallel
  model, which had a nasty non-monotone hole near 0.2). Easier attacks were
  already reliable, so there the change is neutral — the win is at the edge.
- *Extremes preserved.* Sul ponticello brightness is unchanged within stroke
  noise (still ≫ sul tasto); over-pressure still crunches; a very slow bow still
  speaks; and the extreme-tasto subharmonic (period-doubling on the low strings)
  survives — if anything the added damping brings it out.
- *Cost.* A slight rounding of the Helmholtz corner sul tasto (a real
  Cremer-style effect), and steady level a hair lower — both small.

**Chosen amounts** (`instrument.ts`): G3 0.55, D4 0.5, A4 0.45, E5 0.4 — more on the
thicker, wound low strings, which twist more freely relative to their transverse
impedance. All sit at the top of the useful range found above.

**Still simplified.** This is a broadband resistive loss gated to the slip
phase, not the frequency-dependent, travelling-and-reflecting torsional
waveguide of a real string. That richer model (or the thermal-friction and
finite-bow-width stabilisers below) is the route to a *larger* effect; this one
is the cheap, safe first cut the note anticipated.

### The torsional reduction is low-passed (fix: the metallic comb; replaced too)

The original shunt applied its scaling *instantaneously*: the slip branch's
excursion was `(ad − s)·torsFrac` while the stick branch was untouched, so the
friction force **stepped** by `(1 − torsFrac)·k·muS` at every slip onset and
release — twice per Helmholtz period. A periodic step train is a bright
harmonic comb, and it was audible: a metallic, glassy buzz ("playing on the
metal winding") riding on a correctly locked note. Measured with the held-note
probe in `test/bowNoiseHarness.test.ts`: the 2.5–8 kHz content of a locked
note is 97–99% *harmonic* (a comb on f0, not noise), and at a slow, heavy
stroke (open G, vel 0.05, force 0.6) the instantaneous shunt made the regime
**bistable** — most strokes settled at ~15–19% high-comb energy vs a tight
~3.5% with torsion off; the shipped torsional+thermal combination landed in
the buzzy state on a minority of strokes (clean median, upper quartile ~18%).
Touch bowing lives near that corner (slow, heavy relative to speed, each
stroke re-rolling the stochastic dice), and small phone speakers emphasise
exactly that band while dropping the fundamentals — which is why it presented
as "many high-pitched harmonicy noises, much worse on mobile".

The fix: the reduction the shunt applies is now a **one-pole state**
(`torsRed`, time constant `TORS_TAU_S` = 0.2 ms ≈ 10 samples at 48 kHz) that
relaxes toward `(1 − torsFrac)·excursion` during slip and toward 0 in
stick/silence, and is subtracted from the junction velocity wherever it
stands. A sustained slip converges to the same shunted junction as before
(the loss — and the wedge-widening — is preserved); the stick/slip boundaries
now ramp over ~10 samples instead of stepping, which removes the comb's
content in the audible 2.5–8 kHz band. Physically: the twist that soaks up a
slip is a wave leaving the contact, not an instantaneous sink. `torsional = 0`
keeps `torsRed` identically 0 and the junction bit-for-bit unchanged.

Measured after the fix (same probes): the bistable buzzy state is gone — the
shipped combination is the *tightest* variant at the slow-heavy corner (median
0.62%, IQR 0.61–0.66%) and unchanged at ordinary strokes; the attack corners
hold or improve (torsional "land" corner 98–100% capture at all amounts; the
thermal octave corner with full torsional layered on rises 90% → 98%); the
stopped-unison sympathetic ring is a comfortable ~4.1–4.2× the detuned
control (the old instantaneous shunt's buzz had been artificially feeding the
coincidence partials at ~4.5–5×; a naive boundary-matched form without the
loss dropped it to a marginal ~2.9×). All existing pinned tests pass
unchanged.

One instructive dead end, for the record: matching the slip branch to the
stick boundary *instantaneously* (`k·muS + (ad − s − k·muS)·torsFrac`) also
removes the comb, but it **raises** the friction force during slip toward the
stick value instead of dissipating — the wedge collapses (the octave corner
fell from 90% to 0% capture). Continuity had to come from the reduction's
*time constant*, not from re-anchoring its magnitude.

### Bow-speed gate (applies to both the torsional and thermal wedge)

Both the torsional slip-loss and the thermal softening widen the Helmholtz
*capture* region — that is precisely what makes an attack lock the fundamental.
But a wider capture region is only wanted for a bow drawn **across** the string.
When the bow is instead dragged **along** the string (a vertical drag over the
fingerboard, near-zero transverse motion), the only transverse velocity the
model sees is the pointer's residual lateral jitter — and a widened wedge lets
that jitter capture the string into a spurious, sustained, over-loud pitched
tone. On a real instrument a bow moving only along the string does not sound the
string at all (you hear the hair vibrating, not the string). Measured on the low
G, the two effects roughly *doubled* the string's output at jitter-level bow
speeds (`|vBow|` ≈ 0.002–0.01) versus with them off — audibly "activating" the
string during a vertical drag.

Fix: gate both effects by transverse bow speed. A `wedge` factor ramps from 0
below `WEDGE_V0` (0.005) to 1 at `WEDGE_V1` (0.02) — the torsional transverse
fraction fades back toward 1 (no twist loss) and the thermal `β` toward 0 (no
softening) as it closes, so a near-stationary transverse contact reverts to the
plain velocity curve while any genuine stroke keeps the full wedge. The window
sits far under real playing speeds (~0.05–0.3, slow bows included) yet above
jitter, so sustained tone, attacks (the ramp crosses `WEDGE_V1` almost at once)
and the slow-bow/over-pressure extremes are untouched. Because the gate only
scales the torsional/thermal *deviations* — both zero when their amounts are zero
— the `torsional = 0` / `thermal = 0` paths stay byte-for-byte the classic curve.

## Thermal (plastic) friction (added later than the notes below)

Implements the second item under "Why the model is more capture-prone" below:
the friction coefficients are modulated by a lumped contact temperature instead
of held constant. It lives in the same bow stick–slip solver
(`src/audio/dsp/StringSim.ts`, `tickComplete`), with a per-string `thermal`
amount in `StringSpec` (default 0 = off) set in `instrument.ts`.

**The physics, and the one design choice that matters.** Real rosin friction is
set by contact *temperature*, not sliding speed (Smith & Woodhouse 2000): the
contact flash-heats while the string slips, the rosin softens and the friction
drops — then recovers as the contact cools between slips. Crucially the heat
*lags* the sliding by the flash-contact time constant, so the coefficient the
curve uses this sample depends on the recent slip history, not the instantaneous
velocity: the friction curve opens into a hysteresis loop. That lag is what
damps the runaway the plain velocity curve is prone to, so it stabilises attacks
and widens the Helmholtz regime. The cheap lumped model (cf. the torsional
note): one scalar contact temperature `T` per string, a first-order state like a
`Smoother`. Heating during slip is the frictional power `T += kHeat·fFric·|vSlip|`
(both measured in the patch-averaged sense the stick/slip decision uses, so it
composes with the bow-hair ribbon); cooling every sample is `T -= T/tauCool`,
with `tauCool` the flash time (~0.4 ms, ~19 samples at 48 kHz — that short lag
*is* the hysteresis). The coefficient is softened by `θ(T) = 1/(1 + β·T)`, `β`
scaled by the per-string `thermal` amount so it is a no-op at 0 and monotone
above it.

The choice that matters: **θ softens only the DYNAMIC coefficient `muD` (the slip
branch), NOT the static stick threshold `muS`.** The recommended first cut
softens both. But softening `muS` lowers the stick threshold, which lets a
*working* Helmholtz break into slip too readily — and it shows up as a
non-monotone capture hole (a settled stopped note that flips out and back as
`thermal` rises) and a measurable loss of ponticello brightness. Softening only
the slip branch leaves the stick threshold — and with it every stick-dominated
regime — exactly where it was, and widens the attack wedge cleanly. This is the
same move as the torsional note's "act only in the slip branch", for the same
reason: the attack transient is slip-heavy, the sustained regimes are
stick-heavy, and the thermal benefit concentrates in the transient.

**What it does, measured** (same harness method as the torsional note: drive
`StringSim` in Node, classify settled pitch by autocorrelation over many
stochastic strokes):

- *Widens the attack wedge, monotonically.* At a genuinely octave-prone corner —
  a high stop (node ~0.7) on the G bowed over the fingerboard, fast ramp, finger
  still landing — the classic velocity curve locks the octave essentially every
  time (~0% fundamental capture). Thermal pulls it up monotonically to 100% and
  holds it across `thermal` ≈ 0.2–0.5, degrading only past ~0.6 as too much
  softening starves the slip. The chosen amounts sit mid-plateau. Corners the
  attack choreography already lands were reliable anyway, so there the change is
  neutral — the win is at the edge.
- *Opens the hysteresis loop.* Plotting the transverse friction force against the
  bow-string sliding velocity over a Helmholtz cycle: with the classic curve the
  trajectory retraces a single-valued curve (near-zero enclosed area — only
  force-noise scatter); with thermal the slip branch traces a genuine loop, ~7×
  the area. `test/stringsim.test.ts` pins the loop opening and the wedge.
- *Tames the flat-hair pressure whistle.* The heavy, near-bridge low-G stroke
  that whistles ~100% of the time with the hair laid flat and the classic curve
  holds the fundamental ~100% of the time with thermal engaged — see the hair
  section, whose forward reference this confirms.
- *Extremes preserved.* Over-pressure still crunches, a slow bow still speaks (a
  hair louder, if anything), sul ponticello stays ≫ sul tasto, and the
  extreme-tasto subharmonic survives intact. Ponticello brightness on the high
  strings is unchanged (measured).

**Chosen amounts** (`instrument.ts`): G3 0.4, D4 0.35, A4 0.3, E5 0.25 — graded down
like the torsional shunt. The win concentrates on the low strings, where the
hardest attacks (and the flat-hair whistle) live; the high strings are already
reliable on ordinary attacks and carry a smaller amount that leaves their tone
untouched.

**Still simplified.** The true contact temperature comes from 1-D heat diffusion
into the string and the rosin, which gives a *half-order* (`~1/√t`) memory kernel
— a long, slowly-decaying tail, not the single exponential pole used here. The
lumped one-pole `T` captures the essential lag (heat trails the slip) at O(1) per
sample; the faithful version would swap the pole for that fractional kernel —
heavier, a truer temperature history, and the route to a still-larger and more
accurate effect. As with torsion, this is the cheap, safe first cut the note
anticipated.

## The width of the hair

The hair on the string is 8 mm wide on a violin and 10 mm on a cello, a modern bow as in the picture (a baroque one has 6 or 7). Under a ribbon the string slides back at one edge
before it does at the other, so part of the hair can slip while the rest holds (Pitteroff and Woodhouse).

**The model** (`bowAcross` in `src/audio/dsp/StringSim.ts`). A row of bundles, one sample apart along the string, each a complete bow junction with its share of the weight, its own heat, twist and stretch.
As many as make a ribbon of the right width (rms) at 48 kHz: 5 on the cello's C, 3 on the violin's G and 2 on its D. On the cello's A and the violin's A and E, where the ribbon is under 1.8 samples wide, three of them half a sample apart (see "Too few hairs"). The string under the hair is taken from the segments on both sides, for plucks as well.
Lengthwise the hair gives a little above 540 Hz (58 kg/s for 10 mm: Matusiak et al. 2025), and the more the fewer bundles share the load. `bowHair` is how much of the hair is on the string: with less, the weight
goes to the bundles on the fingerboard side, as when the stick is tilted.

**What it replaces.** The first "Hair" control averaged the string's speed over the width. All of the hair then sticks or slides at once. It took a little off the very top and made no attack softer.

**What it does.**

- *Rounder, and gentler starts.* Against a point, with the hair used as below: starts of notes 3 to 5 dB less at 1.5 to 6 kHz on the cello and 1 to 4 on the violin, the middles 2 to 4 and 1 to 2. It is 0.5 to 2 dB quieter in all.
- *Tilted is brighter.* Schoonderwaldt, Guettler and Askenfelt (SMAC 2003) measured on a bowing machine: half the width, or a tilt of 45 degrees, gives 2 to 4 dB more from the 11th harmonic on at 20 to 30 cm/s and nothing at 10. Here the same
  strokes (violin D, a tenth of the way along) come out brighter in most cases, by 0 to 5 dB, but not in all, and at 10 cm/s as well. So it goes the right way, not more.
- *Not in the model:* that a bundle also twists the string for the others. Worked out a sample late, that made them chatter: 8 to 12 dB more noise between the harmonics above 1.5 kHz on the cello, which the violinist heard at once.

**How a player uses it** (`HAIR_ON` in `recording/bowing.ts`). "We should use full hair on most powerful music, something like 80% by default, and lighten to half when needed for light things": up bows in baroque music, a sarabande's third beat.
It follows the loudness and the weight of the beat, within a stroke too, and the hand takes 0.06 s to roll. In the pieces it is 0.77 to 0.85 in the middle, up to 1, and 0.57 to 0.6 on the third beats of both sarabandes. With more hair the bow goes nearer the bridge,
by up to 12%, but always by 7% in quick notes, and not in the strongest strokes, which are near it anyway, and with more weight (the power 1.5): without that weight there were 26 wrong notes a run in the 14 pieces. Played by hand, less of it is on the string right at the bridge and under a harmonic (`ON_EDGE` in `src/player/player.ts`).

- *Starting on the edge*, and laying the rest down once the note speaks, is what players say they do. It brought the brightness back at every start and hardly less noise.

**The knife and the tomato** (the cello's low strings). "In interactive mode, the bow pressure seems ok on most strings but a bit too heavy on the cello C", and in the pieces "the cello strings are not speaking very well on changing strings".

A first answer was wrong: less of the hair on the G (half) and the C (35%). Fewer notes started late, but the C got 4 dB louder and brighter, and the user heard "very heavy accents when changing to the C string" and "an overly acute attack" at every down bow.
Pitch alone did not show it: 44% of the down bows onto the C, and 21% onto the G, started in a motion with the right pitch and the 7th and 9th harmonics as strong as the first (counted as harsh: harmonics 5 to 14 against 1 to 4, 6 dB over a sawtooth, 30 to 110 ms in). With the whole hair it is 0 to 5%.

The user: "I can get any string of a violin or cello to speak with very light bow weight, and it's really about the hair, point of contact, and the attack. Sometimes there's weight in a tiny initial ictus on the string, or sometimes it comes in very gently and then accelerates"; it is "like cutting the skin of a fresh tomato with a sharp chef's knife", with the weight "available immediately when needed".
The model agrees. A string that swings goes on with next to no weight. Only the start needs it, and how much goes with the speed of the bow and falls with its distance from the bridge: for the open C at 25 cm/s 1.4 at 9% of the string, 0.7 at 12% and 0.5 at 16%, and at 9 cm/s half of that. The player did the opposite: it leaned in with up to three times the weight while the bow hardly moved, and let go over 0.25 s. So on the cello:

- *It is drawn in* (`DRAWN_IN` in `wrist.ts`). Onto a string that is still the bow moves a little as it touches, and the weight comes with the speed, with no bite. What the speed needs is there 20 ms before it does, until the string swings. From the air too.
- *The bow is further out*, by a quarter (`STANDS_OUT` in `plan.ts`), and *lighter* by a fifth.
- *The weight for each string* goes as its impedance to the power 1.3, not 1.5 (`CELLO_BOW_WEIGHT`): the C had three times the D's. By hand too: it now holds its note under a slow heavy bow with all of the hair.
- The light touch for blooming notes (`REIN`) hardly applies on the C and the G.

| the Suite (wrong notes over 4 takes, the rest in one) | before | now |
|---|---|---|
| harsh down bows onto the C, G | 44, 21% | 0, 8% |
| the Courante's C: louder than the note before by | 6.4 dB | 1.9 dB |
| ... and above 1.5 kHz | 8.9 dB | -0.3 dB |
| wrong notes a run, all six | 4.1 | 3.0 |

What did not work:

- *A lighter bow or less bite by themselves*, with the bow setting off as fast: 11 to 33 wrong notes a run. The weight has to be enough for the speed at every moment. Coming in on its own time, a little late, it had 21.5; following the speed 3.0.
- *The weight building up while the hair gives*, over 15 to 60 ms from nothing: late for the speed in the same way.
- *Smoother corners* in the weight at changes of string (a sine, and 0.14 s to let go): 6.5. The quick G's get too much of it.
- *Holding back a new bow on a louder note* by up to 3 dB: no less of an accent on average.
- *Getting up to speed sooner on a new string* (30 ms for 50, and less of a dip under a slur): sooner under a slur, 12 ms for 20, but not more reliable: 10.1.

**Too few hairs** (the cello's A, and the violin). A quarter of the new bows on the cello's A started harshly by that count, and 17% stayed so. In such a note the string slips several times a period: harmonics 5 to 8 are as much as 10 dB over the first.
That is what a bow with no width does, here at any sample rate. The hair on the A was two bundles a sample apart, and a tilted stick took nearly all of the weight off one of them. With the same strokes on a silent A and half of the hair, 28% started harshly at 48 kHz, 5% at 96 and none at 192.
So where the ribbon is under 1.8 samples wide the bundles are half a sample apart, and only the bow takes two steps a sample (`steps` in `StringSim.ts`).

| | before | now |
|---|---|---|
| harsh starts, new bows: the cello's A | 25% | 10% |
| all of the violin | 18% | 7% |
| the violin's E | 33 to 56% | 0 to 2% |
| wrong notes a run: the violin's 8 pieces, 3 takes | 8.7 | 11.7 |
| ... of those La Folia, Paganini | 3.0, 1.7 | 4.0, 2.7 |
| ... the Cello Suite, 4 takes | 3.0 | 4.0 |

The violin is darker for it, by 2 dB from 2.5 to 6 kHz and 4 to 5 above. The violinist: "The darker tone is nice". "Where the main version has squeaks, the finer version has a little scratchy bite as the bow changes."

**The violin's scratch.** Its player still leaned in as the cello's had (see "The knife and the tomato"), and the coarse hair had hidden that. Measured as what does not repeat from one period to the next, 0.7 to 8 kHz, against the note. Now:

- *It is drawn in too* (`DRAWN_IN`), and quick notes with it, down to strokes of 0.12 s. At 15 to 30 ms after a bow change onto a new string, in the Allemanda and the Corrente, 12 dB less than before.
- *A slur onto a new string is not pressed.* A quick note there had half as much weight again (`QUICK_ROLL`, now gone), and the open A 1.8 times (`CATCH`, now 1.2): with the bite, five times the weight all at once, at half the speed. The scratchiest quarter of them: 3 to 4 dB less.

What did not work:

- *Drawing two strings in at once.* Each has half of the weight, and La Folia had 26 wrong notes a run and the Caprice 14. On the cello too it lost the D of a rolled chord every time. Double stops are pressed as before.
- *Finer hair on the D strings*, where it is no narrower than two bundles: more notes an octave high (5.0 in La Folia for 2.5, and 14.5 in the Suite for 5.0).
- *Less bite at bow changes on the same string*: no less scratch.

The string's own report of when it slips counts all three bundles there, as two of them let go for a moment at every ripple while it sticks.

**Less to compute.** "The sound does drop out/crackle on the violin on my phone", after 20 to 30 s of the Allemanda. This was not why, as it did the same on a fast laptop: see below. But most of the cost was not the model. The two functions that run for every string and sample
passed numbers to and from small ones, more than the engine takes in line, and each number became an object on the heap: 42 MB for a second of sound before the finer hair, 31 with it, which the audio thread stops to clear away. Now `tickBridgeRead` and `tickComplete` take and return nothing
and do the usual case themselves: 0.6 MB. With a string that no bow is on spared the work of the hair, the violin takes 2.5% of real time on a server, for 3.4 before the finer hair and 3.7 with it. The sound is the same to the last bit in whole pieces
(Paganini, La Folia, Sarabanda, and the cello's Courante and Sarabande). `node --trace-gc`, or the heap sampler of the inspector, shows whether a change brings the objects back.

**The crackle was in the playing.** "In that first long slur of the Allemanda", bar 9: the open A that the slur brings in after beat 4. The string went silent for 20 ms, then slipped at random for 130. The bow slows to half as it rolls over (`ROLL`), was slowed again for the open A (`CATCH`),
and in the same instant got five times the weight. Part of that weight was for a place half as far from the bridge, as planned, which the slow bow had no time to drift to. Weight times distance over speed told the bad ones apart, on all 85 such slurs of the Allemanda, Corrente and Giga: 4 to 11 where
an open A crackled, 1.6 to 3 where it was clean. So now there is a ceiling (`CARRIES`, 2), by the bow's own speed and by where it is (`carried` in `wrist.ts`): the weight comes as the bow gathers speed. The part that does not repeat, at that A over 2 takes: 34 before, 0.6 now, and half
of what it was over all open strings so reached. They are as loud as before. The same ceiling by the planned place left the crackle as it was, and so did 4 for 2.
Wrong notes a run, 4 takes: 11.2 in the eight violin pieces and 4.0 in the suite, with and without it.
Slurs onto two strings had been left out. With no more for either than it would take alone, by its share of the weight, La Folia crackles in 1.3 notes a run and not 6.0, and bar 108's E5 no longer jumps an octave in every take (`npm run listen -- --against`).
With the weight for both together, whatever each had of it, 1.7, and the Paganini in 4.0 and not 2.0.
What did not work: the usual weight and no bite cured that A, but the lighter ones then swung late, 5 to 9 dB softer; and less slowing down (0.75) with a ceiling of 3 was no better.

**The E sounded pressed** (bar 10). "It sounds like a lot of pressure when changing onto the E string." The weight there is light. It was a hiss between the harmonics, through every note of the slur: 18 to 24 dB under the note from 2 to 14 kHz, and quieter with the old, coarse hair. Each bundle had a twist of the string to itself,
so that neighbours a third of a millimetre apart could roll it different ways and fought. On steady notes it is there with three bundles or more at 48, 96 and 192 kHz, and not with two at 96, so it is not the sample rate. Now 0.3 of the twist is one for all of the hair that touches, where the ribbon is narrow (`ROLLS_AS_ONE`), and some of what leaves the hair
between two samples counts too (`BETWEEN`), where it was thrown away and folded back as noise. The same slur: 25 to 37 dB under the note.
Harsh starts in 7 violin pieces: 5% of 2409 new bows, 6% before. Wrong notes, 4 takes: violin 13.0 and suite 4.0, for 11.2 and 4.0 before, within the error. The Giga has more of them (4.2 for 1.5) and La Folia fewer (3.5 for 4.0).

| Roll shared, narrow / wide ribbon | `BETWEEN` | Hiss at the A5 | Harsh starts | Wrong notes, violin | Suite |
|---|---|---|---|---|---|
| none | 0 | -19 | 6% | 11.2 | 4.0 |
| all | 0 | -32 | 12% | 74 | 4.2 |
| 0.6 / 0.3 | 0.25 | -41 | 5% | 12.8 | 6.8 |
| 0.45 / 0.45 | 0.25 | | 6% | 13.2 | 4.5 |
| 0.6 / 0 | 0.25 | -41 | 6% | 13.5 | 4.8 |
| 0.75 / 0 | 0.25 | -34 | 6% | 14.5 | 5.0 |
| **0.3 / 0** | 0.25 | -28 | 5% | 13.0 | 4.0 |

On single takes `BETWEEN` alone (0.5) got the A5 to -24, and the shared roll alone (0.6) made 13% of the starts harsh. With all of the roll shared soft notes with half of the hair did not speak on the lower strings: 45 wrong notes in the Giga. The hair's stretch, its spring, the tilt and the heat made next to no difference. What leaves the hair half a sample late is taken off the length of the string, or a high A would be 8 cents flat.

**The note alone after a slur** (`LIGHT` in `bowing.ts`). In the Allemanda 34 notes were marked "too loud", 28 of them the fourth semiquaver of a beat on its own bow. With three slurred and one alone it was 22 of 45; after a bow about as long, 6 of 55. Whether the line rises or falls to the note makes no difference (14 of 58, 14 of 45).
Violinists struggle there too. Their way is "a combination of extremely light up bows and also allowing the bow to travel during those 3+1 sequences, with another bowing that allows the bow to travel back afterwards". Here the up bow gives back 0.46 of what the slur took (median of the 45), but not in the passages that were marked: in bars 8 and 9 it goes back each time to where the plan likes a quick stroke best, and once gives back more than the slur took (0.24 for 0.21).
Nor is it light. It is 1.5 times as fast as the slur (0.51 for 0.33) with no less weight (1.39 for 1.24), and gains speed all through the note, 0.21 at 50 ms and 0.63 at 200. So the note swells 8 dB late. `npm run listen` finds the same after slurs in five more pieces.
Now, in a baroque piece for the violin, one note off the beat next to a longer slur is played as they say. It gets 0.6 of its bow, lies 6 dB under the slur by what the player expects of the string and the body, has no swell, and may be anywhere on the hair. The bow travels to the point over a few of these and comes back on other notes.
Three steps were made of bars 7 to 9 and the lightest was chosen: "The lightest one has them right". The first try, 3 dB heavier, was "still too much". Notes a run, 3 takes, with the levels of the 34 marked notes against those around them:

| Allemanda | Before | Now |
|---|---|---|
| Marked notes | +2.0 dB | -3.1 dB |
| Blurts after a slur, all | 16.5, 22.5 | 0, 15.3 |
| Bows that do not speak | 10 | 16.7 |
| Wrong notes | 1.0 | 0.7 |

What it took, one by one:
- *No swell*: a stroke that is to be faster than the one before leans into it (`leanInto`), and so did these. Without that they are as loud but not late.
- *Nor from the light note into the beat*: that started from next to nothing and swelled in turn. Without it 24 blurts became 17, and 1.7 wrong notes none.
- *Anywhere on the hair*: a quick stroke has a place where it is best, and the plan paid any speed to be back there. As long as it did, a lighter hand changed nothing where it was worst.
- *Under the slur*: a note with a bow of its own was not evened out, so A4 and C5, where the body rings, stood out by 4 to 7 dB still. The open A in bar 8 does by 6: only another fingering could help.

What did not work: more weight on the light notes, for those that do not speak (17, for 15). In a modern style (no piece here has that and such bowings, but a test does) a slur takes so much bow that the Allemanda needed 11 retakes for 5, and with more freedom to come back the blurts did too, so there it is as before.
On the cello, as light as this, the Prelude had 28 blurts for 11 and more bows did not speak in the Allemande (33 for 19) and Courante (33 for 22). With a bow that grips the string (below) it plays them too.

**Practising the start of a bow** (`grip.ts`). "There must be some curve of the initial bite speed/pressure which allows a bow of effectively any pressure and speed and dynamic to speak. … A violinist or cellist would practice this (obviously for thousands of hours) on scales or even plain open strings." So the player practised: separate bows on each string of both instruments, open and stopped, soft to loud, with some 40 to 480 ways to start, judged by ear in between. What each round was after, and what the user said:

| After | Found | Heard as |
|---|---|---|
| no harsh starts | speed and weight together within 30 ms | "mildly better - I wouldn't say sharp or clean yet" |
| soon regular | 10 ms, with 2.5 times the weight at first | "a pretty good martelé"; "a clean détaché stroke should not be this accented" |
| that, and no scratch | an even, light weight (0.25 of the measure below) | "distorted, like insufficient rosin" |
| no second slip | an even, firm weight (0.7) | "sounds cleaner on both" |

The measure is weight times distance from the bridge (as a share of the string that sounds) over speed: the three go together. With 0.25 to 0.45 the string slips a second time in every period; with 0.7 it does not. It is a law of the string and not a manner: varied by the beat, from 0.55 to 0.75, an F#3 of the Sarabande slipped twice all through. What may vary is how soon the bow is up to speed (`SPEEDS_UP`), and it has to: all alike they were "accented in a very similar way". Nor may the weight ease off after a firm start, which is an accent.
High notes take less. From C6 on 0.25 is enough and more only hisses, so it falls from 520 Hz on (`gripFor`). Flat hair matters as much as the weight on low notes, and hisses on high ones, where the bow stays tilted. Notes under 0.14 s are played as before, but for the hair, which is flat under each low note from its start.
More friction (rosin) does the same with less weight: static 1.3 times, sliding 1.1 times. The firmer bow was preferred, and the instrument stayed as it was.

**Less like a reed.** With the slips gone the user heard "a reed instrument like oboe/bassoon or accordion", most on the cello. Three causes, one at a time:
- *The body was too smooth.* How far a harmonic sticks out from its neighbours, dB, at 500 to 800 and 1300 to 2200 Hz: three recorded cellos 5.0 to 6.2 and 5.9 to 6.4; here 4.0 and 2.8. The plate modes were 17 Hz apart with a loss factor of 0.035, so they ran together. At 26 Hz and 0.03: 6.1 and 5.1. "Much less reedy". The violin's had no such gap and is as before.
- *The tone was too steady.* `WANDERS`: the arm and the finger move a little, slowly and at random. Vibrato was tried and is not needed: "A real cello can sound like a cello with zero vibrato."
- *Both bodies were too bright.* Their balance is what turns the model's bridge force into the recordings, and for that the model was bowed more lightly than in the pieces, and the cello nearer the bridge. That string is duller, and the bodies made up for it: the violin's by 2.6 dB at 2.5 kHz, 7 at 4 kHz and 9 to 10 above, the cello's by 3 dB at 1.3 kHz, 6 at 2.7 and 9 above 4. `scripts/body/bridge-notes.mjs` now bows as the pieces do (`asPlayed`), and both are fitted again. (The bodies here were made with a bow that gripped at 0.48, not the 0.7 of the pieces: its speed was taken for the setting. That is mended in the script, but these were approved by ear. Made with 0.7 they would be within 1 dB up to 2.5 kHz, and 2 to 4 dB darker above 4.) Before that was found, a cello darkened by ear (22 dB from 850 Hz) was "too muffled", and of milder ones the user chose 10 dB from 1.2 kHz: the new fit is within 3 dB of it.
- *The room had no first echoes* (`firstEchoes` in `reverb.ts`). They help "a tiny bit".

*Tried and left out,* after "still some reediness":
- *Notes that swell and fade*, speed and weight together. In recordings of the same pieces the level moves 7 to 11 dB within a note, here 3.5. "They breathe heavily... even more of an accordion". Most of that is the recordings' room: this cello in a modelled hall (1.5 s) moves nearly as much.
- *Uneven rosin*: the friction varies by 30% along the hair, in patches of 1 to 16 mm. That gives the upper harmonics the flicker of a real D string (8 to 60 Hz, 10 to 20 dB more than here on the cello). A bit less reedy, and the slight noise is liked on faster bows, but on slow or long slurred ones "unrealistic. String instruments sound a lot more even than that".
- *A small room* (7 by 5 m, 0.5 s): "more pleasant", but no less reedy. The room stays as it was.

*How much is ours?* Blind, four held notes, dry: a recorded string, the same held perfectly still, ours, and ours with the movement of the recorded one. "Surprised how reedy all of them are." The recorded cello was told from ours, still or not; on the violin ours was taken for the real one. Then whole phrases (Sarabande, Allemanda), with each note's tone taken from a recorded string: ours was preferred on both, though "hard to tell". So a held note without vibrato or room is reedy on a real string too, and what is left is not in the held tone.

A new body has to be known to the player: trial bodies laid over the old playing had C4 6 dB louder than B3, since `noteLevel` evened out for the other one.

All 14 pieces, notes a take, 2 takes, main and with all of this (`npm run listen -- --against`):

| | Before | Now |
|---|---|---|
| Do not speak | 314 | 87 |
| Second slip over 0.2; over 0.6 | 400; 48 | 228; 11 |
| Blurts | 165 | 144 (120 before the bodies were fitted again) |
| Accents | 4 | 0 |
| Hiss | 47 | 60 |
| Wrong | 19 | 21 |

The Menuets, worst before: 53.5 that did not speak and now 15.5, and 69 with a second slip and now 23. The Prelude has more blurts (11, 22).

Not solved: the Allegro assai has more small second slips than before, in quick notes (34.5, 42). The top notes of the cello's Sarabande are "not quite light enough", which is for a session on its musical structure.


**An even line** (`LINE`, `RUN`, `BASS` in `bowing.ts`). "I hear a lot of blurt", and later, of the Prelude's bar 17, "it sounds like the emphasis is on the second semiquaver of each beat, which makes it sound like unfamiliar music". Four causes:
- *Up bows that bring back the hair.* The notes marked as blurting were nearly all these, single or slurred in threes, 5 to 8 dB over the notes around them: with a bow that grips, a faster one is a louder one. The bow was planned stroke by stroke, against what each would be by itself. Now it is planned, listened to in the mind and planned again, three times, and a stroke that comes out louder than the line within a second or so costs dear. A slur that is drawn more slowly leaves less to win back. The marked ones are 0 to 4 dB over now, one or two up to 6. A slur of over 1 to 2 s keeps its claim to the hair.
- *The player misjudged its own instrument.* `noteLevel` weighed what it hears as the ear does faint sounds (A), in which a cello's low notes hardly count. With the curve of broadcast loudness (K), the app's own shelf, and a fall of 5.7 dB an octave above 850 Hz as measured, it is within 0.5 dB (rms) of each instrument played note by note, over more than two octaves of every string; it was 1.7 over the first one. Two notes held together are as loud as both, and were left out. High notes, though soft, get no more bow: that made them hiss (31 to 44 notes in the Caprice, for 20).
- *Two strings started slowly.* Chords and double stops had been left out of the start that grips, and swelled into their beat 0.1 s late. Now both strings are gripped until they sound (`PAIRED`), and then the weight is as before: kept up, it pulled the Allemanda's double D 4.5 cents apart.
- *Quick basses were too weak.* "Maybe the open Gs are just too quiet?" The first of a slur on a beat, if the line leaps up from it and it goes by in under 0.3 s, gets 2.5 dB more. On slower ones it added up with the stress of the beat.

A string also has a most that it bears: planned weights of up to 2.7 times speed over distance crackled in the Allemanda's longest slur (0.7 grips). It is 1.6 at most now (`GRIP.most`).

All 14 pieces, notes a take, 2 takes, main and with all of this: blurts 144 and 22, lines too loud 44 and 14, second slips 228 and 202, hiss 60 and 52, wrong 20.5 and 15.5, not speaking 87 and 81.

*Tried:* an earlier measure of blurts put the first of these fixes at half of them, and the user still heard "a lot": it counted from 11 dB of swell and excess, where 5 dB over the line is heard. Leaning by the metre as well: the double stops of the violin's Sarabanda came out too loud again.
*Timing habits.* In recordings players bend the time within the bar alike (they hold back before the bar line, lean on its first note, move on over the notes between), and hardly agree on which notes are louder. Built as a rule it was preferred in one piece of four, plain time in three, so it is not here.

*Phrases shaped as players shape them.* Two recordings of the cello suite and one of the violin partita, over a bar or so and measured only. The two cellists bend the time at the same places (r 0.56 to 0.86) and mostly again on the repeat, by 7 to 14%, where this player bends it by 2 to 6. They open each section broadly, move on and come to rest.
How loud they are they share less (0.12 to 0.56). Tempo and loudness change together only a little more than by chance (r 0.10 for how much each changes over a bar, chance 0 +- 0.04), and all four ways are about as common: faster and louder where the line climbs and the phrase builds, slower and softer where they fall,
slower and louder as both cellists open the phrases of the Sarabande. Of what was tried to foresee their tempo in a piece left out, the phrases alone reach r 0.46, what the hands do 0.45, sequences and repeats 0.34, the line 0.26, the harmony 0.17, and all of it 0.56: broader for chords and wide figures, moving on in running notes and sequences.
Built as a rule (closes twice as slow, a broad opening, faster where the music is tense), it lost in a blind test in all four pieces, the cello's Allemande, Courante and Sarabande and the violin's Allemanda. "I hear timing differences that seem arbitrary (not justified in the music)", as if copied from someone's performance; the plain one was "more lively". So the time stays as it is, by rule and with little bending.

**The violin's line by ear** (`EAR`, `PROMPT` in `bowing.ts`, `noteEnd` in `grip.ts`). After that: "The cello is great now but the violin still quite blurty". Measured in the sound (each note's K-weighted level against the notes within a second or so), the cello is the yardstick: 0 to 2 notes a dance lie 5 dB over the line, and a new bow swells by 1.7 dB from 50 ms on to its last third. The violin's dances had 4 to 15 (Allemanda 4, Corrente 15, Sarabanda 9, Giga 14), and swelled by 2.5 in the Allemanda and Sarabanda.
What level (K-weighted) a note comes out at follows from the bow *as drawn* and `noteLevel` to within 0.9 dB, uneven notes of the violin included. So the body is not at fault, and was left alone: what stood out was planned, or done by the player against the plan. Four faults:
- *The plan heard strokes by their hair and their time.* A quick stroke loses part of its time in turning round, so it has to be faster than that for the rest, and the quick downbeats of the Corrente came out 5 to 8 dB faster than the bows around them. Nor did it hear how far from the bridge the bow was. Now each round of planning draws the bow and hears each note of it: its speed, its distance, what is lost at the turn (3.6 dB in strokes under 0.13 s, which never get their speed) and where a slur rolls over to another string.
- *A long chord was held against itself.* It was most of the line within a second or so. Now each stroke is compared with the others only. The rolled chord in bar 21 of the Sarabanda was 9.6 dB over, and is 4.6. The exemption for chords is gone.
- *A light first note got the speed of the second.* The bow that grips looks 0.2 s ahead for the speed it is heading for. Under a slur the next note has begun by then: the A4 at 2:4 of the Allemanda, which rings and was meant to have little bow, was played 2.5 times as fast as planned. The speed is that of the first note now. The weight is still for both: with less, La Folia had 10.5 wrong notes a take for 6, and the Allemanda 21 small second slips for 6.
- *Each note swelled into itself.* The bow took up to 0.12 s to be up to speed off the beat. In 0.7 of that, with a little more weight ahead of it (1.1 for 0.85 of what the speed takes), new bows swell by 1.5 dB. A quicker start without the weight gave more small second slips (11.5 for 9 in the Allemanda, in 0.8 of the time), and with it fewer (6.5).

Of the stress of a beat 0.3 is allowed for in the line: with all of it, the chords and downbeats stood out again (in an early version, 94 notes of the Giga 5 dB over, and 64 with none). A pointless lift of the bow costs more than any uneven note, or the Allemanda had three.

Notes over the line by more than 3 and 5 dB, before and with this: Allemanda 50, 4 and 30, 4; Corrente 45, 16 and 23, 1; Sarabanda 29, 9 and 20, 2; Giga 95, 16 and 90, 16; Allegro assai 97, 5 and 89, 6. Fewer are 5 dB under it too in the Corrente and the Sarabanda, more in the Giga and the Allegro.
All 14 pieces, notes a take, 2 takes, before and with this: wrong 15.5 and 17.5, which is chance (all of it is in the Giga, where 8 takes give 2.5 and 2.4), small second slips 191.5 and 177.5, not speaking 79.5 and 76.5, small crackles 18.5 and 21 (the Allegro assai 1 and 3.5). The Giga hisses a little more (3.3 for 1.5, 8 takes). Not yet judged by ear.
The first measurements above were made with short strokes slow to start by mistake (`UP.most` 1.6 for 0.4). With that put right they swell by 2.3 dB in the Allemanda, and by 1.5 with all of this. Without `PROMPT` it is still 2.3, and there are more second slips.

Not solved: the Giga and the Allegro assai, whose quick notes are hardly more even. A slurred A4 or B5 that goes by in 0.13 s can still be 6 dB over (Allemanda 14:2.88 and 14:4.88): what the plan expects of a new bow or a quick note is off by some 2 dB. At first only baroque pieces for the violin had this; the cello has the plan too now, without `PROMPT` (see below). La Folia and the Caprice, whose line is less even still (93 and 67 notes 5 dB over), came later: "The line in any style".

**An ear for brightness** (`levelOf` in `loudness.ts`). One note still blurted in every version of the cello's Sarabande: the B3 that starts bar 6. Its fundamental is weak on this body and its partials from 500 Hz to 2 kHz some 10 dB stronger than the A3's before it. By its level the player took it for dull, and gave it 3 dB more bow.
So each note is now judged by its loudness to the ear: what its partials do to the ear's filters (after Moore and Glasberg, simplified), each of which answers with the power 0.2, added up. Against the notes a violinist had marked as blurting or too loud in four pieces, loudness in the clips they heard tells them from the others better than level does (area under the curve 0.95 for 0.89, and 0.97 for 0.79 in the violin's Allemanda).
- Seven tenths of the difference count (`BRIGHT`). In the pieces as rendered the player is then off by 0.5 dB rms on the cello (1.1 by level) and 1.2 on the violin (1.9); with all of it by 0.6 and 1.4, mostly for the open A. Note after note with the same bow it is 0.4 dB on both.
- To the ear the notes of these instruments differ far less than by level: the violin's A4 and B4 by 3 dB and not by 12. The player had been making up for differences that are hardly heard.
- What it comes to from low strings to high ones is left out, or the basses would be lightened. It tells the marked notes as well without (0.96).

**Into the beat** (`INTO_BEAT` in `bowing.ts`). The other half of that B: it is a downbeat after a slur on the weak third beat, which sank to 4 dB under the line. The user: "the sinking before the beat could be compensated by something else, like a gradual build over time, rather than banning the sinking". So where a new bow would be more than 2 dB over the end of the last one, the slur grows over its last second and the new bow gives some of it up. The jump onto the B is 1 to 2 dB by loudness, and was 7.6.
Marked by the user on passages of three pieces, notes too loud or blurting, before and with these two: cello's Sarabande 8 and 2, violin's Allemanda 6 and 4, violin's Sarabanda 3 (with the plan by ear alone) and 1. The cello now has the plan by ear as well. Those left in the Allemanda are the light up bows at the ends of bars 1 to 3.

**Line and background** (`background.ts`). "The app has the pedal loudest, but every player will bring out the scale", of the end of the cello's Prelude, and then of bars 25 to 35 of the Allegro assai. Nothing knew of it, and evening out the line made it worse. A note that comes back every other time, five times or more, while the others move is a pedal: it gets 2 dB less, and what moves 5 dB more.
- In F E F the E is an ornament of the pedal, and background too. At first it was taken for the line and brought out.
- Four times was too few: a run in the Allemanda that came by F4 four times had its triplets played at 0.32, 0.10 and 0.22 of the speed. The test with the marked notes found that.
- *With one bow to a note the bow goes as far back as it went*, so the line cannot go faster than the pedal for long. Asked to, both sank to what suited the pedal, and the climax of the Prelude with them (5 dB). So only 0.6 of the difference is asked of the speed (`ALTERNATE`) and the rest comes with the weight, which makes the line brighter more than louder; and the line as a whole is drawn towards the level of the first plan (`ANCHORED`), or a passage sinks in company, as each note is compared with its neighbours only. Without that the Allegro had 8 to 10 wrong notes a take, and with it 1.5.
- In the slurred bars of the Allegro the line is 2.5 dB over the figure, and was 0.6 under it. In the Prelude it is level with the pedal at the end and a little under it before. Two recordings of the Prelude have them level too, but the open string rings on under the line there and that measure cannot tell. "Nice improvements".
- It applies in four places: there, in the Prelude's bars 13 and 14, and in the cello's Courante at 14 and 36. Later in any style, with two limits: see "The line in any style".
- Where the line is written as a second voice and the first one rests, as in the Prelude's bars 33 to 36, it is not brought out: the bow takes the loudness of the rest. Put right, the line came up by 1 to 2 dB against the pedal there, but the plan changed in all of the piece: the bow was lifted in the middle of bar 14, a hole of 77 ms. With a higher price for that (`PLANNING.lifted`)
  the hole went, but there were 7.2 small crackles a take for 3.5, and the price itself cost the Allegro assai wrong notes (4.7 for 2.5, at ten times the price). Left as it was.

All 14 pieces, notes a take, 2 takes, main before any of the even line and with all of it: blurts 144 and 33 (21 of them in La Folia, which is not planned so), lines too loud 44 and 14, second slips 217 and 186, hiss 60 and 54, wrong 20.5 and 21, not speaking 87 and 82. The Caprice has 4.7 and 3.5 wrong notes over 6 takes, the Giga 1.0 and 2.0 (+- 0.4).
The price is in the Allegro assai: 15 notes hiss for 6.5, and 7.5 have small crackles for none, mostly soft notes of a pedal just after one that is brought out. With 3 dB for the line and not 5 it is 10 and 5, but the line is a third less clear.

*Tried:* a cost for strokes softer than the line (`LINE.softer` 0.1). It evened the line, but the B still blurted for the user, and it forbids what was fine.

**The line in any style.** All of this was for baroque pieces only, as "in a modern style slurs take too much of the bow". Tried rule by rule on La Folia (Corelli and Kreisler), the Caprice, the carol and the double stops. That reason no longer holds: light notes by themselves still cost the Allemanda 11 retakes for 5 if it is played in a modern style, but with the plan by ear it has 1 or 2.

| Rule | Beyond baroque | |
|---|---|---|
| The plan by ear (`EAR`) | yes | does most of it |
| Into the beat (`INTO_BEAT`) | yes | new bows over 6 dB louder than the slur before: La Folia 29 a take, 30 without the rule, 16 with it. Nothing either way in the others |
| A prompt start (`PROMPT`) | yes | notes that swell late: La Folia 8.5 without, 5.5 with it; the Caprice 6.0 and 4.3 |
| A line over a pedal (`background.ts`) | yes, in one place | La Folia's bar 135, a scale over the open G: 6 dB under the pedal before, 4 now |
| Light notes (`LIGHT`) | no | less even (La Folia 63 notes over the line for 53), and 13 notes of the carol fell 5 dB under it for 2 |
| The way back shared in runs (`RUN`), the leaned bass (`BASS`) | no | nothing gained |

Breaths, retakes, lifts, trills, the lever of the bow and the hand in first position were left as they are: that is style.

Other music found what the dances had not:
- *A tremolo is no melody.* In La Folia's variation 4 a slow melody is held over a tremolo, and the pedal rule took the tremolo for the line: 5 dB more. What goes by under a higher note that is held is now left alone. It was also led on over rests and from one phrase into the next (bars 24 to 27), so a rest ends it.
- *Evening alone makes a player timid.* Too loud costs far more than too soft, so all strokes sank together: La Folia by 2.5 dB, a test line to less than half its bow speed, and the long bows of variation 4 to a fifth. Each round now asks for part of it back (`KEPT`), and the median speed is what it was (0.37 for 0.36).
- *The beat went with the blurts.* With 0.3 of the stress allowed for, a `light` or `strong` stress could hardly be told from a `plain` one, as there are no light notes to set off the beats. So the stress counts in full.
- *A high D6, a sixteenth, was to be brought up to the line with five times the usual speed.* The arm now has a top speed (`FASTEST`).

The second and third are for other styles only, for the baroque pieces were approved without, and all 11 are planned exactly as before. They may want it too: the line of the Allegro assai sinks by up to 10 dB in bars 50 to 62.

Notes a take, 6 takes, before and with this. "Over" is by loudness to the ear, against the notes within a second or so:

| | La Folia | Caprice | God Rest You Merry |
|---|---|---|---|
| over the line by 5 dB | 125 and 69 | 164 and 123 | 0 and 0 |
| under it by 5 dB | 237 and 116 | 193 and 139 | 3 and 2 |
| swell late (small blurts) | 18.7 and 5.5 | 8.8 and 4.3 | 1.2 and 0 |
| lines too loud | 7.8 and 4.0 | 3.8 and 1.2 | 0 and 0 |
| hiss | 10.0 and 12.5 | 14.7 and 23.7 | 0 and 0 |
| wrong | 7.2 and 7.7 (+- 1.0, 0.7) | 4.0 and 3.0 (+- 0.4) | 0 and 0 |
| downbeats over what is off the beat (dB) | 2.9 and 2.1 | 1.5 and 1.2 | 2.0 and 1.3 |

(In the violin's dances that last is 2.4 to 2.5.) The character of a variation decides nothing so far: every one but the second (3 and 4 notes over) and the eleventh, which had none, is more even.

*Heard* (one violinist, clips of one take each, equally loud, and they knew which was which): better with this in La Folia's variations 1, 4 and 7 and the Caprice's 11, no difference in variation 3 and the carol, worse nowhere. One note was marked as too loud, the C5 at 28:1.5 in variation 1.

The price: the Caprice hisses more, mostly on B6 to F7, and its F7 in bar 78 crackles too (put right since: "Weight on very high notes"). Some faults come back: La Folia's A4 in bar 49 is an octave high in half of the takes or more; the long trill in La Folia's bar 199 starts without a clear pitch in all takes, as its slur now grows into the beat and begins with less bow; the A3 in the Caprice's bar 87, weak before, goes wrong in all 6; and its D6 on the downbeats of bars 91 to 95 jumps an octave in 4 of 18.

*Planning time.* The plan for La Folia took 10 s in Node with this and 3.5 before. Each stroke looked through all the marks and notes of the piece, and each move through all the others. Without that it was 4.4 s, and the plans are the same. With an expressive bow the piece is planned twice, the second time with room for its breaths, and then La Folia did not start within the 8 s that the smoke test gives it.
So the first time stops at the breaths, notes are looked up by when they sound (`during.ts`), and no way for the bow is made that cannot win: 4.8 s, for 3.6 on main, on a fresh start. Again no plan has changed.

*Tried:*
- The notes that are stopped very high compared with each other only, as they are soft by nature: wrong notes in La Folia's Finale went from 1 to 8, and the Caprice was less even.
- No more than 3 dB (or 6) over the first plan for any stroke: as much hiss, and a third of the gain lost.
- A floor under the line, 3 dB below the usual level: it brings nothing once the whole is kept as loud.

*La Folia in baroque style*, as the user is open to it. 2 takes, on top of this. "Bow": the breaths, light notes, lever and lighter up bows; "all": also the trills, first position and discreet shifts, which is `style: baroque`; "more": also `articulation: lifted` and `stress: strong`.

| | now | bow | all | more |
|---|---|---|---|---|
| over the line by 5 dB | 69 | 67 | 58.5 | 100.5 |
| hiss | 12.5 | 9.5 | 6.0 | 3.0 |
| wrong | 7.7 | 9.5 | 4.5 | 8.0 |
| retakes | 44 | 61 | 60 | 55 |

So nothing in the sound spoke against it. (Here the whole was kept as loud as in the other styles.)

**An expressive bow** (`bow: expressive`, `BOWS` in `bowing.ts`). Of those the user chose "bow" in all four passages (the theme, variations 2 and 6, the Finale): "seems to help everywhere", and named it. It is a choice of its own now, which baroque pieces have anyway, and La Folia has it. The trills, the fingering and the shifts stay as they were.
It is not for every piece as it is: with it the carol has 13 notes 5 dB under the line for 2, and the Caprice is a little less even (134 notes over the line for 123). Neither was heard.

**The Finale of La Folia** was "quite distorted" in every version, and long high notes were marked: D6, F6 and A6. Two faults:
- *Two octaves up the D string.* Kreisler's broken chords are written in small notes, {D4 F5}D6. Counted as a slur, each string that they crossed was dear, so all of the chord stayed on the D string, with a quarter of it left to sound, and the long notes after it high on the A. Small notes that leap by more than a fourth roll over neighbouring strings now (`CHORD_LEAP`), and the long notes are on the E.
  It was not for want of reach: with the first finger on F5 the D6 is 56 mm away. At rest a violinist's first and fourth fingers stand an octave apart on neighbouring strings from half position up (73 mm), a ninth is a stretch that everyone can do, and large hands have tenths with ease. The player's hand agrees, but for a major tenth in first position, which is 118 mm and out of its reach (112). No piece asks for one.
- *Weight on very high notes* (`VERY_HIGH` in `grip.ts`). Even on the E string the D6 and the A6 of bar 203 crackled, the A6 for 30 to 140 periods in any version. With a fifth less weight nothing did. What a string needs at least goes down with the pitch in `GRIP`, but the most that it bears did not. Now it does, by the same law, from 1050 Hz up.
  On two strings the higher note decides: small gains, crackles 0.8 to 0 a take in La Folia and 2.5 to 1.3 in the Caprice (6 takes).
  In the same go the Caprice hisses as little as before the evener lines: 14.5 notes a take, for 23.7, and 14.7 on main. In the baroque pieces it changes one note, the D6 in bar 41 of the Allegro assai, by 0.1 dB at most. From 520 Hz up, as in `GRIP`, it would lighten the violin's dances from D5 on.

The user preferred this, but: "cleaner, but still distorted throughout", and "possibly more boring". Three more causes, none of which the checks for slips and crackle could show:
- *Half the bow.* The long notes had 10 to 20% of the fastest bow where main had 20 to 30. Into the beat compares each new bow with the end of the last, and took the open D of the chord, 15 dB louder than the D6 before it, for the jump. Small notes on the way are not the line now (`passing`).
- *A long note starved for a short one.* They share one way and back of the bow, so if the short one is held back the long one has to slow down as well: nothing is more even, both are only less. A note too soft cost nothing down to 3.5 dB, and now from 0.9 (`LINE.notSofter`, not in baroque pieces). That helps everywhere: in La Folia 58 notes over the line for 67, and 88 under it for 111 (2 takes).
- *Chords that were none for the bow.* Those written in small notes start a fresh down bow from the heel now, as rolled ones do (`writtenOut` in `doublestops.ts`). The Finale comes out 5 dB louder.
- *Quick notes got more bow than they can use.* In the Caprice's variation 7 the first notes of its slurs, 0.08 s each, had twice the bow to come up to the line, and 2.7 a take jumped an octave there, for 0.2. A bow with any note under 0.1 s gets no more than it had (`GONE_S`). With 2 dB more the two pieces are a little more even, but the Caprice had 5 to 6 wrong notes.

La Folia, 6 takes, main and with all of it (also what follows): over the line 125 and 63, under it 237 and 149, late swells 18.7 and 2.5, lines too loud 7.8 and 1.0, hiss 10.0 and 8.0, wrong 7.2 and 5.8. The Caprice: 164 and 115, 193 and 146, 8.8 and 4.7, 3.8 and 2.0, 14.7 and 17.0, 4.0 and 4.0.
To find the breaths the plan is rehearsed twice, not six times (`EAR.sketched`): La Folia takes 4.3 s on a fresh start.

The end of the trill in bar 199 is slurred to it, as in bars 3, 11, 31, 47 and 147. In the source it is not.

*A hole in the violin's body.* At 1166 Hz, next to D6, the body gives 23 dB less than around it, where the measured resonances end and the random ones begin: these happen to cancel there. So a D6 is nearly all overtones, its second 16 dB over the first, whatever the bow does, and each D5 and D4 lacks a partial. The violin that was measured has a dip there too, but of 13 dB, at 1200 Hz.
With one resonance changed (1161.8 Hz, from 0.15 to -0.7, `FILLS` in `scripts/body/wood.py`) the D6 has 15 dB more, and little else moves by over 1 dB. It changes the sound of every piece for the violin, if slightly, and the user preferred it both in the Finale and in the violin's Sarabanda.
Wrong notes in the five violin pieces by Bach, 4 takes, before and with it: 0 and 0, 0.3 and 0.3, 0.5 and 0, 1.8 and 1.5, 2.0 and 3.0. They differ from before by this alone; the cello's do not at all.

*Baroque after all.* "It's possible that the Baroque version sounded more characterful?" Blind, the bow alone against the whole style, with the same full tone: the whole style in four passages of five (the theme, variations 5 and 6, the Finale), the bow alone in variation 9. So La Folia has `style: baroque` and `bow: expressive` now. The pieces by Bach have the `baroque` bow, which is lighter: what keeps a piece as loud and its long notes as broad is for the other (`lighter`).
In that style the hand pays for each note above first position, and the tremolo of variation 4 paid again with each note, until the melody over it was let go. To go on with a tremolo is to stay.

**The whole bow** (`SINGS` in `bowing.ts`). Of the Finale, again: "still a little bit distorted", "not enough bow. Does the player use the full bow or stop short of the heel/point?" It started at the heel, and stopped short: 41 to 50% for half notes of 1.7 s and more, at 11 to 18 cm/s. They were C#6 and E6, which ring out on this violin, and were kept in the line by a bow that crept.
"A very typical violin teacher nag is, 'Why not use the full bow? Bows are expensive.'" And: "we typically do use 90%+ of the bow a lot of the time". So a stroke of a second or more is to have 95% of the hair at f, less if softer, and goes further from the bridge instead. One that is cut short for a lift arrives all the same. In La Folia bows of over a second use 80% in the median, 61 before all this, and in the Finale mostly 80 to 96.
- It costs nothing: 59 notes over the line for 57, 5.2 wrong for 4.5 (6 takes, +- 0.7). The Finale and the theme are 1 to 2 dB louder.
- Not on two strings: the bow has no room to go out there. Variation 4, soft, with a tremolo, came out 5 dB louder, with 27 notes over the line for 7.
- "If the bow stroke is pure enough then it'll 'project' better than the more forced sound." A fifth less weight on these notes changed next to nothing: they were near the least that the string takes already.
- Also under a trill. Without the whole bow for slurs with a note under 0.1 s, trilled long notes lose up to half of theirs (bar 3: 0.62 to 0.46). Wrong notes 3.3 a take for 5.8, but nearly half of that is one A5, in bar 176, that changed by chance, and the Caprice had 4.5 for 4.0.
The user preferred it, "though it's a subtle difference".

**The violin from the air** (`CARRIES_AT_FIRST`). In a blind test two bow changes of the Corrente were heard as "harsh" and "an excessive accent": the B4 in bar 18 and the G4 in bar 45. Both start from the air, after a short lift. The bow landed with all of its weight and the bite (`KEY_ATTACK`) at a sixth of its speed:
3.5 times what goes with that, by weight times distance over speed, where 1.5 is the most now. That goes for each new stroke of the violin without the give of an elastic wrist, so for the quickest ones from the arm too. It is the ceiling of the slurs above, at a new bow. Notes a run, 2 or 3 takes, on main and with it:

| | Blemishes | Harsh starts | Wrong notes |
|---|---|---|---|
| Corrente | 14.5, 0 | 13, 2 | 0, 1.0 |
| Giga | 16.7, 0 | 57, 37 | 4.0, 2.7 |
| Allegro assai | 16.5, 0 | 33, 17 | 5.0, 1.0 |
| Caprice | 15.3, 8.0 | 6.3, 6.3 | 2.3, 2.3 |
| La Folia | 16.0, 6.3 | 17, 9 | 6.3, 3.0 |
| God Rest You Merry | 0, 0 | 11, 2.7 | 0.3, 0 |

The Allemanda and the Sarabanda, which hardly lift, are as they were. With 2 the harsh starts stay (Giga 50, Corrente 8.5), and the G4 with them; with 2.5 more so. The speed drawn finely, and not in the player's 30 frames a second, made the Giga harsher (66).
On the cello, which sinks in from the air (`SINKS_IN`), 2 and 3 brought nothing: Courante and Menuets had two or three more wrong notes at one or the other.

**Heard from a step back** (`HEARD` in `engine.ts`). "It is picking up a lot of hair noise, which is sometimes nice but sometimes too much." So 3.5 dB less treble, around 2.5 kHz, and 8 dB more of the room (`REVERB_WET` 0.275).

**Wrong notes a run**, all 14 pieces, 3 takes each, with a point and then with this: 18.3 and 15.0. La Folia 5.7 and 3.7, Menuets 3.3 and 1.0, Paganini 1.7 and 2.3 (+- 0.3 to 1.2 each). In the Caprice's arpeggios (bars 153 to 155) the open A creaked in most takes with 80% of the hair or all of it, and in none with half,
so quick single notes have down to half. Fast double stops need theirs: with half of it La Folia's thirds went up an octave (7.0 a run). One spot is left, bar 87, a quick note after a long one: the hand has not rolled over yet.
It all comes out 2 dB quieter, peaks 1 to 3 dB lower, so `OUTPUT_LEVEL` stayed. A string under the bow costs 20 to 40% more to compute: 0.04 s for 1 s of sound.

**Quick notes on a bow of their own** sound noisier at first than slurred ones, but most of that is the string before, which rings on. The bowed string by itself settles in some 20 ms on the violin and 28 on the cello.

- *Letting the weight sink in with the speed* on a new string. On a still string it is the thing to do: 5 ms to settle, not 10 to 25. In the pieces it brought the violin's crossings from 20 to 8 ms, but La Folia had 9.0 wrong notes a run for 3.3, and the Allemanda 4.5 for 1.0.
- *A ceiling on the weight*, by speed over distance (Schelleng). The catch of the open A (`CATCH`) reaches ten times what other notes have for their speed. Held to 2.2 to 4 times, nothing got better. (It was right after all, for slurs, with the place where the bow really is: "The crackle was in the playing".)

## Half-pressed finger: dry friction, not a damper (added later than the notes below)

Pressing half-way should buzz: open-string partials under a light finger, a
noisy band at intermediate force, then the stopped note (the target figure is in
https://www.virtu.is/p/simulated-violin, whose fingertip is two contact points
8 mm apart). The finger here was one linear damper, and a linear junction cannot
buzz at any setting: it only sets how much each partial leaks. The fix is in
`src/audio/dsp/StringSim.ts` (`fingerVelocity`, `updateHalfPress`, `HALF_*`).

**The physics.** The modelled motion runs *along* the board, across the
fingertip, so what holds a stopped string is dry friction. Pinched too weakly,
it sticks until the tangential force beats the grip, then slides against that
constant force. With `vh` the free velocity at the finger: below the grip, the
firm-stop damper; above it, `v = sign(vh)(|vh| − grip)`. The grip is exponential
in pressure. The force on the finger is `2(vh − v)`, so any `v` between 0 and
`vh` only removes energy; both branches stay there whatever the state, so it is
stable without tuning. It is memoryless apart from the grip draw.

**The two choices that matter.**

- *The grip is random, per re-grip.* With a constant grip the slips phase-lock
  to the bow and the result is a clean periodic tone, slightly brighter. Drawing
  it log-uniformly over 10^±1 at each re-grip gives the noise. It must also be
  re-drawn while it *holds* (every 3 ms, flesh creep): otherwise one strong draw
  that a soft bow cannot break holds for good and the buzz dies into a clean stop.
- *Only a held half-press buzzes.* The contact fades out while the pressure runs
  ahead of its own 40 ms average. The app's landing took ~50 ms to cross the
  zone when this was measured (it is now about twice as fast, see "Slurs that lock
  onto a harmonic"), and without this gate the attacks on it suffered: a 50 ms bow ramp on a
  finger landing at ⅓ of the E fell from 100% capture to 73% (30% with the final,
  wider zone). Gated, landings, lifts and Press/Touch changes are bit-identical to
  the linear model at 30, 60 and 120 fps on all four strings.

- *Only on the string being played.* The finger a crossing leaves behind relaxes
  from 0.6 to 0.1 over 0.35 s (see "The finger left behind by a crossing"), slowly
  enough to pass the gate above. Its job is to soak up the old note, so an unplayed
  string (`contact` false) keeps the linear damper.

**What it does, measured** (keyboard-style stroke, speed 0.32, force 0.45;
"aperiodic" = 1 − best normalised autocorrelation, mean over nodes 0.206, 0.28
and 0.41; the linear finger reads ≤ 0.005 throughout):

| pressure | 0.25 | 0.3 | 0.35 | 0.4 | 0.45 | 0.5 | 0.55 | 0.6 | 0.65 | 0.7 |
|----------|------|-----|------|-----|------|-----|------|-----|------|-----|
| G3 | 0.01 | 0.03 | 0.09 | 0.16 | 0.16 | 0.17 | 0.17 | 0.14 | 0.12 | 0.00 |
| D4 | 0.03 | 0.05 | 0.10 | 0.23 | 0.18 | 0.21 | 0.21 | 0.17 | 0.14 | 0.00 |
| A4 | 0.02 | 0.10 | 0.15 | 0.27 | 0.33 | 0.27 | 0.22 | 0.18 | 0.17 | 0.00 |
| E5 | 0.02 | 0.05 | 0.13 | 0.15 | 0.29 | 0.20 | 0.19 | 0.17 | 0.13 | 0.00 |

(Measured with the flesh loss of "Firm stops on open-string nodes" below in
place. It is only 3% per bounce at pressure 0.45 and takes a little off the
buzz from about 0.6 up.)

- *Firm stops and harmonic touches are untouched*: outside pressure 0.18–0.8 the
  contact is off and the junction is the old one, bit for bit.
- *It speaks within ~0.2 s of the finger starting to land*, once the pressure settles.
- *The grip follows the bow.* A player leans on a half-pressed finger as they
  lean on the bow. With a fixed grip, Pressure at its maximum (force 1.2, speed
  0.22) pulled the string free: 0 of 8 trials per string kept the stopped note,
  the rest sounding the open string or a harmonic at 0.05–0.11 aperiodic. The grip
  now scales as (force / 0.45)^1.2 while the bow is on. At force 0.8–2.1 and speed
  0.22 every string keeps its note in 12 of 12 trials, at 0.29–0.42. Exponent 1
  still let some fast strokes escape; 1.4 buzzed less. The scale stops falling
  below 0.6 of the default force, because a looser grip let light strokes slip
  free too. Fast, light strokes (force ≤ 0.45, speed 0.4) still barely buzz.
- *Slow and heavy is crunchy, not reliably subharmonic.* At force 1.2, contact
  0.94 and speed 0.07, Half reads 0.33–0.41 aperiodic where Press is a clean note
  (≤ 0.01). At contact 0.8 a pitch well below the note (under 0.62 of it) appears in
  3–5 of 12 trials, but Press does that more often there (4–9 of 12) and more
  purely: the rattle breaks up the regularity a subharmonic needs. On the E at
  contact 0.88, speed 0.02–0.04, it is mostly crunch (0.76–0.82).
- *On a low harmonic's node (¼, ⅓, ½) there is no buzz* (≤ 0.02): the harmonic
  leaves the string still under the finger, so there is nothing to slip. The
  article's figure does buzz near ⅓; ours does not.
- *A half-pressed pluck* rattles a little and dies between a stop and the old
  dull thud (−20 to −33 dB over 0.2 s; firm −6 to −24, linear −41 to −85).
- *Glissandi at half pressure* have no larger sample-to-sample kinks than the
  buzz held still (within ~40%); firm ones are the old code path.
- *Cost*: none measurable. The four-string instrument runs at ~2–3% of realtime in
  Node with or without it, run-to-run scatter being larger than the difference.
  Unfingered strings only pay for a smoother tick and a branch.

**Dead ends.**

- *A second contact point 8 mm nut-ward* (prototyped as its own short segment,
  removed). Alone, with linear dampers, it adds no buzz: ≤ 0.004 aperiodic from
  0.3 pressure up. With dry friction at both points the band only shifts, peaking
  higher on the D and lower on the A and E (at 0.4 pressure, one point vs two:
  G 0.11/0.15, D 0.14/0.20, A 0.27/0.16, E 0.18/0.14). It also hurts: a
  harmonic touch is on its node at one point only, so the G's octave flageolet
  decays 21 dB over ~0.35 s instead of 7. And 8 mm is 3.0 / 2.0 / 1.3 / 0.9
  samples at 48 kHz (G/D/A/E): under the one-sample minimum on the E, and a
  linear-interpolated read, i.e. an extra lowpass, on the A.
- *A one-sided board* (string pinned until the force beats a preload, then in
  flight against it until it lands): stable, and brighter, but it locked to the
  bow (≤ 0.01 aperiodic). With random preload it reached 0.06–0.08, about half
  of what dry friction gave in the same scan, for one more state. It is the right
  model for motion *towards* the board, i.e. for the second direction (below).
- *Keeping the old pressure-dependent damper as the hold* (instead of the firm
  one): less buzz at ordinary bow speed (A 0.15 vs 0.31).

- *Scaling the harmonic touch with the bow as well*: tried for the same reason,
  not adopted. A firmer touch turns into a stop. At force 0.8–2.1 the G's ¼
  flageolet went from 4 of 4 captures to 0 of 4 with 2.4× the damping, the A
  gained some ½ flageolets only by losing ⅓, and the E gained ½ only in the slowest,
  heaviest strokes. At speed 0.3 the present
  touch holds ½, ⅓ and ¼ on every string up to force 1.2; it is slow strokes at that
  force that break up, on the A and E most.

**Slurs.** Press and Touch notes are bit-identical to the model without a half-press
through every landing, lift and mode change, so the slur figures below still hold.
Lifting a *Half* finger to the open string under a moving bow is less reliable:
from a fifth up the open note spoke in 50 of 96 trials (4 strings, 30 and 60 fps),
from a fourth in 77 of 96. Before the quicker landing and lift it was 33 and 68.
On those nodes a half-pressed string is already sounding the open string's
harmonic, which carries on, as after a flageolet. Letting the contact fade at the
lift rate (`FINGER_LIFT_TAU_S`), as it now does, made no clear difference (53 and
69 without).

**Heard through the measured body.** That body (see "Measured body") left the
string's own motion bit-identical, but not what is heard of it. It has a strong
resonance at 439 Hz, and the rattle feeds it: on the A stopped at 0.28 at force 1.2
and speed 0.22, the stopped note is 3.5 times the open A at the bridge, 2.2 times
through the old body, and 0.55 times through this one. Over nodes 0.206, 0.28 and
0.41 the open A is the stronger of the two in 4 of 12 trials there, and 9 of 12 at
speed 0.06; on the G, D and E the stopped note comes through at least as often as
before. How much of the sound is aperiodic moves by 0.1 or less either way (the
table above was measured through the old body). So `test/fingercontact.test.ts`
listens at the bridge.

**The second direction keeps its linear damper.** `SecondPolarisation` has a
finger junction of its own, and a half-press does not grip and slip there. Only a
pluck starts that line and a bow damps it, while the buzz is mostly a bowed sound;
and the damper alone quiets it fast. After a half-pressed pluck at 45° its share of
the bridge force is 9–41 dB below the main direction's within 0.1–0.2 s and 26–40 dB
below by 0.2–0.3 s. What it should do there is hit the board, not rub along it, which
would be the one-sided contact above rather than this friction.

**Reaching it from the UI.** The *Half* finger mode (`B` on the keyboard) holds
pressure 0.45 (`LEFT_PRESSURE` in player/player.ts); Press and Touch still settle at 1
and 0.13. A half-pressed finger flattens less, so its node lies
nearer the centre. The guide lines, snapping and digit keys allow for that (0.55 of a
FINGER_RADIUS bridge-ward of the Press positions; without it Half read 14 cents flat
near the nut and ~28 at the octave), and switching between Press and Half under a held
finger rolls it by the same amount so the note stays put. Everything that asks "is the string stopped?" outside the audio model uses
`STOP_PRESSURE` (0.3), close to where the model itself starts treating it so.

## Measured body (added later than the notes below)

The output filter used to be eight hand-picked bandpasses (Q 6–11) plus a 49%
dry share. It is now 45 modes fitted to a real violin (`MEASURED_BODY` in
`src/audio/dsp/bodyModes.ts`, run by `ModalBank.ts`). It is still output-only:
nothing it does reaches the strings. The coupled version is a separate option,
off by default (last part of this section).

**Data.** CNSM Dataset v1.0.0, Hugo Pauget Ballesteros (2026), CC BY 4.0,
<https://doi.org/10.5281/zenodo.18696785>: bridge admittances of three violins,
21 takes in all, and recordings of the same violins being played. The zip is
650 MB and is not in the repo. `scripts/body/fit_body.py` regenerates the tables
from it in under 20 s; `scripts/body/measure.mjs` produces the tables below.

- **The published phase carries ~1.2 ms of latency.** As delivered, Re Y > 0 in
  only about half the bins, which no driving-point admittance can do. Removing
  one constant delay (1204–1212 µs across all takes, chosen by that criterion
  alone) makes it ≥ 99% from 190 to 5000 Hz in all 21. So the data really is
  driving-point, and the correction is not a guess.
- **Modes.** Vector fitting finds the poles; they are then refined as
  Σ a_k/(1 + jQ_k(f/f_k − f_k/f)) with every a_k > 0 (passive by construction)
  and pruned. Take used: "Klimke", phase 2, no. 4. With 48 modes the median error
  is 0.65 dB (90th percentile 2.9 dB) over 190–8000 Hz. Against the four other
  takes of the same violin it is 0.9–1.6 dB. Fewer are
  hardly worse (40: 0.61 dB, 32: 0.72 dB), so there is room to cut on slow
  devices. The article's "well over 100" is not needed to match this data.
- **A0 has a Q of about 24, not 35.** The estimate read off the article's plot
  (Q ≈ 35 near 275 Hz) is at the very top of what these violins show. Pole fits
  of the 21 takes put the main mode at 262–277 Hz with a median Q of 24: 20–32
  in 19 takes, one outlier at 11 and one at 36. The take used has 23.6. The raw
  half-power width gives less, 8–22, because A0 is a small bump on the skirt of
  its neighbours; read that as a lower bound. B1−/B1+ (≈440 and ≈540 Hz) come out
  mostly around 20–30. Q 35–50 does occur, but mostly above 700 Hz.

**Where the output gains come from.** Admittance says how far the bridge moves,
not what is heard, so gain = measured peak mobility × a radiation correction:

- *It comes from 236 recordings* of the three violins in three sessions each. A
  Helmholtz bridge force has 1/n harmonics, so the overlap of many notes separates
  one shared response from the per-frame loudness. The same estimator run on this
  model's own dry bridge force is subtracted, so our source's darkness (−19 dB re
  1/n by 8 kHz) is not counted twice. The nine violin/session sets differ by
  0.5–1.6 dB (sd), 2.4 at 196 Hz. The microphones and room are in there: a stereo
  pair of DPA 4010 omnis above the player in a large dry room, distance not found
  (setup from search excerpts of Pauget Ballesteros et al., Acta Acustica 10, 37,
  2026; the paper itself was not read). Omnis have no close-up bass boost, so the
  weak bottom is not a microphone effect. The listening position is thus fixed at
  "above the player"; nothing here models another one.
- *It leans warm on purpose* (`WARMTH = 2` in fit_body.py): two standard deviations
  of those nine sets up below ~1.1 kHz and down above. The first version followed
  one violin in one session, which turned out to be the leanest set of the nine
  from 276 to 614 Hz, and was judged "weedy" next to the old body on headphones.
  At `WARMTH = 1` it still sounded less warm than the old body on a Bach recording.
  Now it is mostly 0.5–1.5 dB past the warmest set, which is taste, not data. An
  extra low mode (205 Hz, 7 dB more around 200 Hz) was offered too and not chosen.
- *It is smooth*, 14 nodes over 330–5200 Hz plus one level for A0, with a penalised
  deviation per mode (sd 2.6 dB, at most 10). A purely smooth curve left dips of
  3–4 dB near 650 and 1220 Hz that the recordings do not show, one of them on the
  open E. With the deviations the chain follows its target within 1.1 dB from
  390 Hz up (4 dB below).
- *Mode-to-mode ratios are mostly mobility*, not radiation. A mode that moves the
  bridge but radiates badly may be too loud here, and the reverse. The dataset
  cannot settle that; it would take a measured force-to-pressure response.
- *Signs.* All modes are positive except A0. That one matters: below the air
  resonance the flow through the f-holes cancels the plates' volume change
  (Weinreich), so A0 radiates against them. With +A0 the fit was 11 dB too loud
  at 196 Hz and 4 dB too weak at 310–350 Hz, and it answered by switching A0 off.
  With −A0 the low end follows the recordings within ~4 dB and A0 gets a real
  level. The other signs are unknown. Choosing them to fit the recordings gained
  only 0.1 dB rms, so they stay positive.
- *Above ~5 kHz single modes are not resolved.* Lifting the few narrow ones the
  fit finds there to the target level would whistle, so one broad bandpass
  (6.2 kHz, Q 1.5) stands for all of them.

**Before/after** (44-note scale over all strings, same seeded strokes, dB(A)):

| | bowed | plucked | loudest peak |
|---|---|---|---|
| level, before → after | 62.8 → 62.3 | 42.0 → 41.6 | 0.87 → 1.37 |
| per string, change | G −0.6, D +1.9, A −0.5, E −1.5 | G +0.4, D +2.0, A −0.2, E −1.9 | |
| note-to-note spread (sd), A string | 1.8 → 4.4 | 3.1 → 6.1 | |

The wet gain is trimmed by 0.7 dB (`gain` 0.92) to match levels (plucks at 45
degrees). Change in 1/3-octave
balance, bowed, for the first version and the current one:

| Hz | 200 | 252 | 318 | 400 | 504 | 635 | 800 | 1008 | 1270 | 1600 | 2016 | 2540 | 3200 | 4032 | 5080 | 6400 | 8064 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| first | −16 | −7 | −2 | +1 | −1 | −7 | +2 | +5 | 0 | −2 | +2 | −2 | +1 | +3 | +4 | +6 | +6 |
| now | −13 | −7 | +1 | +5 | −2 | −3 | +1 | +2 | −6 | −8 | 0 | −6 | −2 | +1 | −1 | +1 | 0 |

What to listen for: the lowest G-string notes still lose most of their fundamental.
That part is real: all nine sets put 196 Hz 20–27 dB below the middle, and the old
filter's dry share hid it. Notes are also less even, since single resonances now
stick out. For more or less warmth change `WARMTH` and refit.

**The output saturator was distorting.** `BodyOutput` ended in a tanh with a 0.72
ceiling, meant as a safety net, but any loud note reached it. It bent the old body
too (distortion on hard strokes: median −18 dB re the note, worst −11), and the new
one more often, because its resonances raise the peaks: in eight bars of Bach at
the app's default bow, 7.7% of samples were within 10% of the ceiling, against 1.7%.
The ceiling is now 2.88 with the same gain, and the limiter behind the worklet
holds the level. The limiter takes 2 ms to act, so attacks overshoot it: a single
hard pluck reached 1.06 of full scale and four at once 1.32, at 44.1 and 48 kHz
alike. `peakCatcher.ts` therefore sits last: linear to 0.8, never above 0.89, with
1 dB of gain that makes up for what the tanh used to add (since removed, see below). Heard signal, median and
worst distortion over 12 notes:

| stroke | old tanh | now | loudness, old body and tanh → now |
|---|---|---|---|
| soft | −33 / −25 dB | −50 / −44 dB | −12.5 → −10.9 dB |
| medium | −25 / −16 dB | −42 / −36 dB | −8.7 → −8.3 dB |
| hard | −17 / −11 dB | −34 / −27 dB | −6.5 → −6.8 dB |

The before/after table above is measured before the limiter, so it no longer hides
level differences behind the tanh.

**The limiter was flattening the dynamics (later fix).** With its threshold at -9 dB
and the violin's peaks at 1 to 2, the limiter above worked all the time: it turned
quiet notes up 5 dB (1 dB of ours and the 4 that browsers add by themselves) and
loud ones down by as much. Now the signal is lowered 5 dB first, the limiter starts
at -2 dB with a hard knee, and the browser's make-up gain is taken out, so everything
below a dry peak of 1.4 passes unchanged. Chromium's own nodes, 48 kHz, LUFS;
speed and pressure scaled together from half the default to 2.2 times (pressure at most 1.2):

| | dry | before | now |
|---|---|---|---|
| A string, soft / default / hardest | -9.8 / -3.9 / 1.8 | -5.1 / -2.8 / -2.5 | -14.6 / -8.8 / -3.8 |
| D string | -11.7 / -5.9 / 0.1 | -7.8 / -6.3 / -5.2 | -16.7 / -10.8 / -6.6 |
| keyboard pizz, open G / D / A / E | -16.5 / -19.0 / -13.9 / -25.7 | -11.8 / -14.2 / -9.8 / -21.4 | -21.4 / -23.9 / -18.9 / -31.2 |
| whole Allemanda | -1.7 | -4.5 | -7.7 |
| Allemanda, spread of 0.4 s levels (10-90%) | 9.3 dB | 3.5 dB | 7.9 dB |
| Giga, bar 10 (f) to bar 11 (p) | 6.4 dB | 2.3 dB | 6.4 dB |

The waveform error against a plain gain, worst 5% of 20 ms windows, fell from -23 to
-34 dB in the Allemanda. The cost is level: 3 dB on a whole piece, 5 to 6 on a single
default note, 9 to 10 on a pizz. Plucks lose most because the old limiter turned them
up; they now sit where the model puts them, 3 to 5 dB further below the bow than
before. If that is too quiet, change the pluck, not the limiter. An `OUTPUT_LEVEL`
of 0.5 loses 0.6 LU more on the Allemanda and gains 0.5 dB of range at the loud end.
Double stops (`claude/double-stops`) peak no higher than single notes, and the
limiter takes at most 1.8 dB off all but the loudest 5% of them.

**The tuner had to follow.** G♯3 and A3 have their odd harmonics in dips of the
body, so the output nearly repeats twice per period and the pitch detector's fixed
threshold read them an octave high (44 of 312 plucked G-string readings, none with
the old body). `pitch.ts` now takes the first dip unless the one at twice its period
is clearly deeper, with depths interpolated between samples. Wrong readings over all
strings, bowed and plucked, of 4368: old body and old detector 53; first new body
163; now 32, of which 12 are there without any body filter too. Comparing with the
deepest dip of all, not just the one an octave down, was worse (56, some of them an
octave or more low). So was smoothing the input first.

**Cost.** All sections share the numerator x[n] − x[n−2], so a mode is three
multiplies on flat typed arrays. In Node on the cloud machine used here, whole
violin, % of real time, medians of 5 processes, old body → new: bowed 2.5 → 3.1,
all four strings ringing from a pluck (the worst case, with every second
polarisation awake) 2.6 → 4.3. Single runs scatter from 2.1 to 5.3, so trust the
direction more than the digits. **Not measured on a phone.** At 5–10× slower the
worst case would take 20–45% of the audio thread; if that is too much, fit fewer
modes (32 cost little accuracy, see above). Silence costs less, not more:
the modes are flushed like all other state (see "Silence is exactly zero").

**Dead ends.** Weighting the fit per linear bin starves the low modes, and A0
came out at Q 9–15; per octave fixes it. Keeping the 0.25 dry share of the old
`bodyMix` put a floor under the low end and again drove A0 to zero, so the
default mix is now 1 and the model has no dry path (`bodyMix = 0` is still the
raw string). Free vector fitting reaches 0.2 dB, but with residues of any phase,
which is neither passive nor meaningful as mode shapes.

### Coupling the strings to it (`ViolinSim.bodyCoupling`, off)

The step the coupled-bridge section below asks for: replace γ by one shared
admittance. String k arrives with the lossy, dispersed wave u_k and pushes with
Z_k(2u_k − v); the bridge answers v = Y·F. The bank's instantaneous part is
solved for exactly, so there is no added delay in the loop. With a_k > 0 and the
bilinear transform the junction is passive at any strength. The stiffness
allpasses had to move in front of the junction for that; behind it the energy
balance no longer holds. The uncoupled path is unchanged by the move.

Only the main direction meets the junction. The second polarisation keeps its own
passive termination and still reaches the ear through the body, but in this mode
the other strings do not feel it: its one-way share would be energy that its own
line never gives up, and the junction would no longer be passive.

The body is driven by the net force that moves the bridge, Σ Z_k(2u_k − v), so
opposite string forces cancel for the ear too (at first it heard the plain sum of
the incoming waves, as the uncoupled path does). That weights the strings by
impedance: against coupling off, a bowed G is about 1–2 dB louder and the A and
E 1–2 dB quieter. The treble differs for another reason: this force is made of the
waves after the bridge loss filter, the uncoupled path's of the raw ones, so the
coupled sound is a little darker by up to ~3 dB at 8 kHz.

String impedances (0.34/0.23/0.19/0.18 kg/s) are textbook-range values, not
measured. Results against a scale `c` on the measured mobility, 37 notes, plucks
in the bowing plane (angle 0):

| c | 0 (γ model) | 0.25 | 0.5 | 1 |
|---|---|---|---|---|
| bowed notes on pitch | 111/111 | 111/111 | 111/111 | 108/111 |
| largest bowed error | 4.7 c | 5.5 c | 6.7 c | 6.6 c |
| largest pluck shift | 3.4 c | 6.6 c | 9.7 c | 17 c (one note unreadable) |
| open A decay | 35 dB/s | 97 | 213 | 205 |
| open A captured, force 0.4 (of 80; 20 at c = 0) | 20 | 80 | 72 | 53 |
| open A captured, force 0.8 (same) | 20 | 80 | 80 | 80 |
| E5-on-A sympathy re played note | −25 dB | −27 dB | −21 dB | −15 dB |

It works and it is stable: heavy bowing stays bounded, and after bow-off the
strings only lose energy, also at c = 4. It even finds a **wolf note** by itself.
This violin's B1− sits at 439 Hz, right on the open A, and at c = 1 a light bow
loses the fundamental to a higher regime, while a heavier bow holds it, as on a
real instrument. The sympathetic ring gets less selective than with γ: a unison
rings the E 8.4× louder than a semitone off, against 15× (an earlier 2.9× for γ
was the bow's DC offset, since taken out of `amplitude()`). It costs roughly one
to three points of real time more.

At the default 45 degrees a pluck hides most of this: the body cannot damp the
second direction, so the open A fades at 17–32 dB/s at every c, and no plucked
note is more than 4.3 c off.

Why it stays off: at full strength the open A is a wolf, its main direction dies
far too fast, and level plucks near strong modes go audibly out of tune. Two known causes. Each string's own loss
filter was tuned with the body's share already in it, so that loss is counted
twice; and the admittance was taken at one point on the bridge, not at the string
notches. c ≈ 0.25 costs almost nothing in tuning and is the place to continue
from, after re-tuning `loss`/`darkness` per string to the *intrinsic* losses.
Which c is right cannot be read off this dataset.

## Room reverb (added later than the notes below)

The room (`src/audio/reverb.ts`) is still synthesized noise, one independent
channel per ear, mixed in beside the dry signal. It used to be white noise with
a single 1.6 s decay, so its treble rang as long as its lows, and the measured
body sends more into it above 5 kHz. Now the noise is split into three bands
that decay at their own rates: the lows and mids keep about the old length and
the treble goes first. The body does not replace the room: its resonances are
gone in 0.05-0.15 s, and the reverb is the only source of stereo width.

The settings are choices, not measurements of a room: 1.65 s below 900 Hz, 1.1 s
to 2200 Hz, 0.35 s above. The band filters overlap, so what comes out is
smoother (s to fall 60 dB, from the -5 to -25 dB stretch; same at 44.1 and
48 kHz):

| Hz | 250 | 500 | 1000 | 2000 | 4000 | 8000 | 12000 |
|---|---|---|---|---|---|---|---|
| before | 1.60 | 1.61 | 1.60 | 1.60 | 1.61 | 1.60 | 1.60 |
| after | 1.62 | 1.59 | 1.46 | 1.31 | 1.04 | 0.51 | 0.40 |

**Level.** The convolver normalises by the response's energy and length, so a
new response changes the gain: this one came out 4.5-5 dB(A) louder, 5 dB between
200 and 1000 Hz. `REVERB_WET` went from 0.18 to 0.11, set by that band so the
warmth of the room is kept. Wet level at 48 kHz, from Chromium's own
ConvolverNode, mean of 12 notes from the model (1.2 s each) and 12 noise draws:

| | before | after |
|---|---|---|
| bowed, whole note, 200-1000 Hz, re dry in that band | -25.7 | -24.9 |
| plucked, the same | -24.9 | -24.2 |
| bowed, whole note, dB(A) re dry | -25.6 | -25.4 |
| plucked, the same | -24.9 | -24.7 |
| bowed, 5-16 kHz while sounding, re dry in that band | -24.7 | -29.9 |
| 0.1 s after a bowed note is cut, dB(A) re the note | -27.9 | -28.2 |
| 0.45 s after | -40.8 | -41.3 |

At 44.1 kHz these are up to 1.3 dB higher, before and after. Making both channels
takes about 10 ms (2.5 before; Node on a cloud machine, not a phone).

The reverb does not push the output stage harder: out of the limiter, hard bowed
scales peak at 0.98 with it, 0.98 with the old one and 0.97 dry, and
`peakCatcher.ts` keeps all of them at or below 0.89.

**Dead end: a shorter room.** 0.9 s in the lows and mids, at the same overall
dB(A), made the instrument sound thinner on headphones. The version above has
not been judged by ear yet.

## Firm stops on open-string nodes (added later than the notes below)

The finger junction is a damper at a single point. A firm stop at a simple ratio
(5/4, 4/3, 3/2) lands on a node of some open-string mode; that mode never moves
the finger, so it escaped the finger's damping and rang on after a pluck. On the
G stopped a fifth up, the 2nd partial at 2 s was -35 dB (relative to the
fundamental at 0.2 s) while the fundamental itself was at -44; 20 cents flat of
the fifth it was at -82.

A real fingertip also covers string behind the node, so the wave the junction
sends back to the nut now loses `FLESH_LOSS` (0.3) at a full press. It only
removes energy, and only from the nut side. Partial levels at 2 s after a pluck
(contact 0.85, contact width 0.16), before -> after:

| stop | partial | G3 | D4 | A4 |
|------|---------|----|----|----|
| 5/4 | 4th | -73 -> -102 | -146 -> -183 | below -200 |
| 4/3 | 3rd | -58 -> -94 | -99 -> -116 | -195 -> -195 |
| 3/2 | 2nd | -35 -> -72 | -73 -> -154 | -140 -> -217 |

Partials with no node under the finger move by about 1 dB at most down to
-150 dB. The amount is not critical: 0.1 and 0.6 give nearly the same result.
Below pressure ~0.3 the loss is exactly zero, so harmonic touches are unchanged.
Bowed attacks onto these stops (landing finger, ringing string) still capture the
fundamental every time, with levels within 0.04 dB.

The loss skips everything below 20 Hz (`FLESH_DC_HZ`). A steady bow leaves a DC
offset in the velocity waves of all four strings; damping it too raised the
offset by about half. That is inaudible (the output blocks DC), and
`amplitude()` now ignores it too (see the coupled-bridge section), so the loss
simply leaves it alone.

## Slurs that lock onto a harmonic (added later than the notes below)

When the finger or string changed under a moving bow, the new note sometimes
settled on its octave or a higher partial. Playing Bach's D minor Allemanda
(541 judged notes, 24 noise seeds), 9.2 notes a run failed, 7.8 of them slurred.
There were three causes, with one fix each.

**Method.** The player drives `ViolinSim` in Node at 30 or 60 fps: 0.4 s on
one note, the change, 0.4 s on the next, with the pitch judged from 0.12 s on.
Default stroke unless stated. `test/slur.test.ts` is the small version kept in
the suite. The same method replays the whole piece and matches the browser.

| change under the bow | failed before | cause |
|----------------------|---------------|-------|
| fifth -> open string | 100% on D, A, E; 10% on G | slow finger release |
| other stop -> open | 3%, and 14% late to speak | the same |
| open -> stopped | 8-15% on E, ~1% elsewhere | slow finger landing |
| stopped -> stopped | under 1% | - |
| to another string | 9-19% | a still string met at full bow speed |

- **Lifting.** The finger's damping died away over 3 ms, so for some 15 ms the
  finger was a light touch. A third of the way along the string, that is how a
  player sounds the 3rd harmonic, which the stopped fifth already contained. The
  release is now 0.5 ms (`FINGER_LIFT_TAU_S`). Lifts from the fifth fail 0% up
  to 1 ms, 33% at 1.5 ms, 67% at 2 ms and 100% at 3 ms.
- **Landing.** Finger pressure took about five frames to become firm, with the
  same effect. The rate is now 30 per second instead of 14: firm in one frame at
  30 fps, two or three at 60. Landings on the E went from 15% to 0%.
- **Crossing.** The new string gets no speed ramp, so it is outside the attack
  wedge. The player now leans in: three times the bow weight, fading over 0.25 s
  (`CROSS_BITE_AMP`). It scales with speed / force and never drops below the
  ordinary bite. Unscaled, it choked a slow heavy bow (speed 0.07, force 0.8:
  69% of crossings late to speak, against 2%). Crossing by letter key, with no
  finger event, used to get no bite at all.

Failures, before -> after (112-144 trials a row):

| | before | after |
|---|---|---|
| same string, 30 / 60 fps | 11 / 16% | 0 / 0% |
| crossing, 30 / 60 fps | 19 / 17% | 6 / 4% |
| crossing by letter key | 28% | 3% |
| auto-bow, same string / crossing | 9 / 13% | 0 / 3% |
| new bow; glides | 0% | 0% |
| light-touch harmonics, slurred (560 trials) | 35% | 35% |
| whole piece, slurred notes a run | 7.8 | 3.0 |
| whole piece, new-bow notes a run | 1.3 | 1.3 |

(The harmonic failures are lifts from a flageolet to the open string, where the
flageolet carries on.) New bows at force 0.25, speed x1.6 and contact 0.92 also
improve, because the finger lands sooner.

These figures predate the finger that relaxes after a crossing. With it, over 24
seeds, slurred failures go from 8.1 to 3.4 a run and new-bow ones from 0.9 to 0.6.
Most of what is left is a B flat on the A string after a G stopped on the D. Two
of those, bars 18 and 29, fail more than before the fix: 11 and 13 of 24 seeds,
from 5 and 1. The attack maps below were measured with the old finger-landing
rate; `test/attackHarness.ts` now uses the new one.

**What else changes.** Slurs that already worked used to sag after a lift (by
4-5 dB) or a crossing (about 3 dB). The first dip is gone, the second about
halved. There is no accent
and no added click. After a pluck, hammer-ons and pull-offs ring on longer: 7-8
dB more on the G and 7-13 dB on the D, 0.2-0.3 s after the finger moves (pull-offs
from the fifth gain less).

**The player's share.** The default contact point, 0.88, is at the edge of what
an open or low-stopped string accepts at full speed. At 0.82-0.84 same-string
slurs nearly all work without any fix, and crossings to an open string fail less often. Nearer the bridge is worse (landings on the E: 31% at 0.90). What
matters is the distance as a share of the speaking length, as the attack maps
found, which is why stopped-to-stopped slurs are safe.

**Dead ends.**

- *The quick release on a string the bow has left.* It then rings on 6 dB louder
  at its open pitch. No longer an issue: the finger left behind by a crossing
  now stays on and relaxes (see "The finger left behind by a crossing").
- *Faster or slower gliding of the segment lengths* (1 or 15 ms): no effect on
  the fifth.
- *No bite, or +120%, for all slurs*: no cure for the lift (100%, 81%), and
  crossings to an open string stay at 15-28%.
- *Force easing in at full bow speed*, as when the bow rolls onto a string: worse
  (crossing to open 39%). So is letting the new string see the bow already at
  full speed instead of over the 6 ms smoothing (58%).
- *A 150 ms speed ramp on crossings*: 0% at the default stroke, but it is a new
  attack in the middle of a slur, and fails 33% at contact 0.92.
- *A brief move of the contact point toward the fingerboard* helped, but less
  evenly. Tied to the speaking length it works, and is now done (next section).
- *Heavier crossings.* x4 cures most of those B flats (whole piece 4.0 -> 2.4 a
  run) but is not better in general: crossings fail 17% against 26% at force
  0.25, but 5% against 2% at force 0.8, and 6% against 1% with auto-bow.

**Still weak** (before the next section). About one slurred crossing in fourteen still fails, most often
from a string stopped a fourth up. The ringing neighbour is not to blame:
switching the bridge coupling off changes nothing. Light (force 0.25) or fast
(speed x1.6) crossings fail 20-26% of the time.

## Double stops (added later than the notes below)

One bow on two neighbouring strings, each with its own finger
(`ViolinSim.selectString(idx, second)`, the `secondFinger*` controls and `bowShare`).
Both strings see the same bow speed and contact point; the weight is divided. The
strings meet at the bridge as before, and nothing else changes: with one string under
the bow the controls and audio of the whole Allemanda are identical to those before.

**The split.** It follows from the bow's angle. A string gives way under the hair like
a spring of stiffness T / (L b (1 - b)), about 1.2 to 2.2 N/mm at the default contact point
(b = 0.12, tensions as in `STRING_IMPEDANCE`). So between lifting off one string and off
the other, a bow of 1 N tilts by only 3 to 5 degrees (less the give of the hair, which is not
counted), and the share is linear in the angle. Stopping a string lowers it at the bow by a
fraction of a millimetre, about as much as the string gives, so a real player tilts for that
too. `bowShare` is the result, not the angle: the player is trusted to find it. Not
modelled: the hair itself joins the two strings along its length.

**Measured** (`node scripts/double-stops.mjs`): the three pairs, stops 0 to 7 semitones on
each string (192 combinations), the player's steady stroke from rest, 0.6 s, pitch of each
string judged from 0.2 s. A double stop fails if either string is wrong for most of that;
the failures are nearly all octaves.

| total weight, split evenly | x1 | x1.3 | x1.6 | x2 | x2.5 | one string |
|---|---|---|---|---|---|---|
| fail | 28.6% | 19.8% | 0.8% | 0.3% | 0% | 0% |

| upper string's share of x2 | 0.2 | 0.3 | 0.4 | 0.5 | 0.6 | 0.7 | 0.8 |
|---|---|---|---|---|---|---|---|
| fail | 47% | 22% | 0.5% | 0.3% | 1.3% | 18% | 30% |

- Each string wants the weight it takes alone, so the bow needs twice as much. Then a string in
  a double stop is about as reliable, and as loud (within 0.3 dB), as by itself, and
  the pair is 3 dB louder. The even split need only be right to a tenth.
- Speed and pressure have the same limits as on one string, counted twice: at pressure
  0.25 and speed 0.32, 32% of double stops fail against 20% of single notes; at the default
  pressure, speeds from 0.1 to 0.32 fail 0.5% at most. The one new weakness is a slow
  heavy bow (speed 0.1, pressure 0.8): the E string chokes in 11% of double stops.
- No pair or interval stands out, unisons and octaves included: the coupling at the bridge is
  far too weak for one string to pull the other.
- CPU: no measurable difference. All four strings were always running.

**The player** (`Player.doubleStop`) works out the weight each string wants, its own plus
its own bite, and gives the bow the sum and the share. So a note held on one string is left
alone while the other changes. The recording uses it, and so does the app: see UI_STATUS.md for
the gestures and keys.
Changes under the bow, over every pair (`node scripts/double-stops.mjs moves`, 240 of each,
random stops, 0.4 s a note at the default stroke), wrong notes:

| | slurred | new bow |
|---|---|---|
| one string: the finger moves / to the next string | 0 / 0% | 0 / 0.4% |
| a string is added / dropped | 0.2 / 0.4% | 0.2 / 0% |
| one finger of two moves / both | 0 / 0% | 0.2 / 0.2% |
| to the next pair | 0% | 0.4% |

*Chords* are rolled: the lower pair first, then the upper pair with its fingers already down.
The upper strings are met while the stroke is still gathering speed. The bite of a crossing,
scaled to the speed at that instant as for single notes, was soon too light, and 13% of the
upper notes of four-note chords went to an octave or the third harmonic. A double stop
now leans in for the speed it is heading for: 3%. What helps further is the contact point, not more weight.
At three quarters of the default speed, with 0.12 s on the lower pair:

| contact point | 0.88 (default) | 0.86 | 0.84 |
|---|---|---|---|
| 3 / 4-note chords, upper notes wrong | 1.9 / 2.5% | 1.0 / 1.3% | 0.8 / 0.6% |

That table is from before crossings met the string further from the bridge. With that, at the
default speed and contact point, and 0.09 to 0.16 s on the lower pair, 0.2 to 0.8% are wrong.

Less than 0.09 s on the lower pair is too short: 7 to 13% of the lower notes never speak.

*(This and "By ear" are from before the strings were tuned to the keyboard's stroke: "What makes one string unlike another".)*

**In tune.** A string in a double stop has the pitch it has alone, within 0.1 cents once settled.
But alone, at the default arrow-key stroke (0.32), a long note is 9 cents sharp on the G string,
6 on the D, 2 on the A and -1 on the E. The amplitude at which a string is in tune
(`nlAmp2Ref`) was measured with the auto-bow, at 0.22. In short notes it hardly shows; in
double stops it would be heard as beating.

*By ear.* The planner puts a finger beside another note where the two sound right under the bow (`placeByEar` in
`recording/doublestops.ts`). With the old strings, up to 10 cents sharp when bowed hard, that mattered: the user heard the octave
that ends the Allemanda 7 cents narrow. The new ones ("What makes one string unlike another") are sharp only when open or low
under a loud bow, and the string's own formula says by how much. With and without it, 95% of consonant double stops are within: the Caprice 4.1
and 5.5 cents, La Folia 4.5 and 4.6. The Allemanda, Sarabanda and cello Menuets are the same.

**What the recording uses** for held music is speed 0.28 at the default contact point. The whole
Sarabanda, 265 judged notes, seeds 1 to 20, wrong notes a run and (seed 1) interval error.
The first three rows are in fixed places, the others tuned together:

| speed, contact | wrong notes | on a new bow | slurred | interval, typical / 95% |
|---|---|---|---|---|
| 0.24, 0.88 | 2.8 +- 0.4 | 0.3 | 2.5 | 0.9 / 4.0 cents |
| 0.24, 0.84 | 2.1 +- 0.3 | 1.4 | 0.8 | 0.6 / 1.9 |
| 0.28, 0.84 | 0.8 +- 0.2 | 0.6 | 0.3 | 0.7 / 2.1 |
| *with light stress and a weak third beat, and crossings that meet the string further from the bridge* | | | | |
| 0.28, 0.84 | 1.3 +- 0.2 | 0.7 | 0.7 | 0.8 / 2.2 |
| 0.28, 0.86 | 1.0 +- 0.3 | 0.3 | 0.7 | 0.8 / 3.7 |
| 0.28, 0.88 | 0.4 +- 0.2 | 0.2 | 0.2 | 1.0 / 4.0 |

*Trills* over a held note (the Sarabanda's four) are slurred notes of about 70 ms on one
string. Only the string whose finger moves gets a new bite, every 70 ms, so its bite never
dies away: the bow is about 30% heavier in all. Measured with even trills, before they had the
shape in recording/README.md "Trills"; the shape only makes the changes fewer. On seed 1:

- The held string is left alone: its level is within 0.1 dB of what it is under a plain note,
  and as steady.
- The trilled string varies by 0.2 to 0.5 dB (standard deviation, 10 ms steps) where the bow is
  steady. The larger differences between its two notes in the output, up to 3.5 dB, are the body's.
- Without the repeated bites it would be 0.2 to 0.4 dB softer and 6 to 11% duller (RMS frequency
  of the output). They stay, as they are what makes slurs speak.
- The soft new bow at bar 17, beat 3, on one string, is the weak spot, with or without a trill.
  Runs with a wrong note there, of 300 (from the slur before it): plain 33, trill from the
  written note 11, from the note above 7. A bad start then lasts for much of the trill.
  Waiting 80 ms longer on the first note gives 4, which chance can explain, so it is not done.

Chords wanted the bow at 0.84 and new strokes from rest at 0.88. Moving it at crossings only
(see "Crossings: where the bow meets the string") gives both. At 0.84 that move is always zero.
Each string keeps its own shift, and as one bow has one contact point, the larger one counts.

## Crossings: where the bow meets the string (added later than the notes below)

After the fixes above, crossings were still the main source of wrong notes: 5-8% of
slurred ones, against under 1% for slurs on one string.

**Why.** A string at rest that meets a bow at full speed does not start with one slip a
period but with about four: each slip sends a wave to the bridge, and its echo
shakes the string loose again. The extra slips have to merge into one. Counted at the
bow (open and +2, crossing up, 36 trials a row, keyboard stroke):

| contact | slips a period at first | down to one after (median) | clean by 0.28 s |
|---|---|---|---|
| 0.92 | 4.8 | not in 0.28 s | 0% |
| 0.90 | 4.3 | not in 0.28 s | 0% |
| 0.88 (default) | 3.9 | not in 0.28 s | 17% |
| 0.87 | 3.8 | 261 ms | 28% |
| 0.86 | 3.8 | 181 ms | 67% |
| 0.84 | 3.7 | 106 ms | 81% |
| 0.80 | 3.3 | 119 ms | 67% |

Near the bridge the merging stalls at two. Two uneven slips still give the right pitch,
which is why most crossings passed; when they even out, the note is an octave up. (A
stall at three is the whistle.) This is the bow being too light for where it plays: the
least force that sustains one slip grows with speed and with 1 / (distance from the
bridge)^2. So the note mattered only through the distance as a share of the
speaking length: failures sit below about 0.145 of it, whichever string, stop or contact point
gives that. The default contact point is 0.12 for an open string, 0.135 a tone
up and 0.16 from a fourth up, where crossings hardly fail.

**The fix** is in the Player, in two parts. Under a moving bow, the new string is met at least 0.16 of the
speaking length from the bridge (`CROSS_BRIDGE_DISTANCE`). The bow stays there 0.1 s and
eases back over 0.15 s, as long as the extra weight lasts. At the default contact point
that is 0.04 of the string (13 mm) for an open string and nothing from a fourth up. The
bow's speed is untouched. A new bow starts from rest and is played as before.

The second part is for crossings while a steady stroke is still gathering speed (its first
0.15 s; in fast slurs, the second note). The extra weight was set for the speed at
that instant, which is soon too little. It is now set for the speed the stroke is heading
for. On 27 bars with such notes (12 seeds) slurred failures went 44, 24 with the first part
alone, 9 with both. The auto-bow, whose profile differs, still leans in for its speed so far.

Notes failed a run, slurred / new bow, 20 seeds not used for tuning:

| | before | after |
|---|---|---|
| Allemanda | 2.8 / 1.0 | 0.8 / 1.1 |
| Allegro assai | 8.9 / 1.3 | 1.0 / 1.0 |
| Corrente | 2.8 / 0.3 | 0.5 / 0.2 |
| Giga | 2.9 / 1.2 | 1.0 / 1.6 |
| all four | 17.3 / 3.8 | 3.2 / 3.8 |

That was with every score held and plain. With the baroque style, lifts and stress they have
since been given (20 more seeds), all four go from 14.6 / 5.2 to 2.9 / 5.1.

Isolated crossings, all neighbouring strings, onto 0-5 and 7 semitones, 0.25-0.4 s into
an arrow-key stroke unless marked, 252 a row:

| | before | after |
|---|---|---|
| arrow keys, 60 fps | 1.6% | 0% |
| auto-bow, default speed / 0.4 | 3.6 / 4.8% | 0 / 2.8% |
| pointer, unhurried / fast | 3.6 / 15.9% | 0 / 6.3% |
| force 0.25 / 0.8 | 12.3 / 5.6% | 8.3 / 0.4% |
| speed x0.45 / x1.6 | 1.6 / 12.7% | 0 / 6.0% |
| contact 0.92 / 0.80 | 8.3 / 6.0% | 0.8 / 6.0% |
| 0.06-0.14 s into the stroke, 30 / 60 fps (378 each) | 5.8 / 2.6% | 0 / 0% |
| finger 0.03 / 0.07 / 0.14 s after the string key (378 each) | 3.4 / 4.5 / 4.5% | 1.9 / 0.5 / 0.3% |

Crossings onto a light-touch harmonic are unchanged (1 of 144 fails).
There is no accent: 0.15-0.28 s after a crossing the level is the same (-6.5 dB) whether it
came 0.1 or 0.35 s into the stroke. It was 2-6 dB weaker before, and less even.

**Tried** (contact point only; whole pieces, 5-6 seeds, slurred failures a run against 3.5
for the one kept):

- 0.15 or 0.17 instead of 0.16: the same (3.8, 3.3). In isolation 0.14 does nothing.
- Staying there until the next bow: no better (5.7).
- x4 weight as well: no better (4.0). x2.5 or less: some failures return in isolation.
- Weight alone, held longer or heavier without moving the bow: 2-7% in isolation, against 0.
- Limiting the move to 0.04, to keep a bow near the bridge near it: at contact 0.95,
  7.5% fail against 0.4% without the limit, and 5.2% with no move at all.

**Not shown** in live playing: the drawn bow stays where the hand holds it.

**Still weak.** A light or fast bow. Bowing at 0.80, where the bow is already further
out than the crossing asks for.

## The bow drifts along the string (added later than the notes below)

Three rules place the bow: it follows the finger (`contactFor`), moves with the dynamics (`bowFor`) and meets a new string further out
(`CROSS_BRIDGE_DISTANCE`). Only the second took any time. The user heard the bow switch between places for almost every note of some
variations in La Folia, which no bow can do. `node scripts/contact-point.mjs PIECE --list` lists every jump. Before:

| | note starts with a jump | median / 95% / most | along the string |
|---|---|---|---|
| La Folia | 49% | 2.8 / 12 / 23 mm | 14 mm/s |
| Allemanda | 82% | 2.7 / 8 / 21 | 18 |
| Caprice | 81% | 3.4 / 16 / 30 | 34 |
| cello Prelude | 77% | 5.5 / 28 / 41 | 49 |
| cello Allemande | 76% | 6.0 / 17 / 44 | 37 |
| cello Courante | 68% | 5.8 / 17 / 41 | 44 |

Examples: the trill in bar 3 of La Folia, 3.7 mm there and back with each beat; bar 55 (Var. 2), 10 jumps in 12 notes of 136 ms; bar 97 (Var. 6),
33 to 52 mm for a note of 111 ms. Bar 1 of the cello's Prelude: 83 to 110 mm on the second note, back to 90, and out to 99 on the third.

**What a bow can do.** On the string, the hair does not slide sideways. Drawn aslant, the bow drifts by its own travel times the slant (its tangent).
So it hardly moves when slow, and not at all while it turns. Off the string it is free.

**The compromises** (`src/player/contact.ts`). The rules above now only say where the bow would best be. For pieces, the player looks ahead and finds the path of
least cost: being off the best place, as a share of the distance from the bridge, squared, against 3 times the slant squared (`SLANT`).

- *Long notes get their place, quick ones share one.* The bow sets off before the change and arrives after it. In a trill it keeps still.
- *It errs towards the bridge.* Too near is mended with weight; too far out, a stopped note jumps an octave whatever the weight.
  So too far costs 12 times more (`STRICT`). With both alike, the Giga had 62% of the time in one slip a period on the same string, and has 68 now (70 when it jumped).
- *On two strings it keeps close to its place*, and errs neither way: too near, the lower note jumps, as too far the higher. Erring towards the bridge there
  too, the slurred octaves of the Caprice's Var. 3 made 7.3 wrong notes a run.
- *No more than some 11 degrees* (`MOST_SLANT`), whatever that costs. Around a turn, where hardly any hair passes, the 10 ms steps let it go over
  by some 0.2 mm at most: up to 18 degrees, in 20 samples of 20 ms in all of La Folia and 125 in the Caprice.
- *Weight makes up for place.* Where the bow is nearer the bridge than is best, it leans in, in proportion (`LEAN`). In theory it is the square, but
  that gave more accent (above 2 kHz in the first 125 ms: 2.2 dB, not 1.7) and no fewer wrong notes. Without any, crossings under a slur were
  clean 64% of the time in La Folia's bars 17-48, and with it 80.

Now nothing jumps, the bow goes 2 to 6 mm/s along the string, and the slant is within 6 degrees for 95% of the time (Caprice 11). The scene draws the bow where it is.

**What it costs.** Wrong notes a run, and % of the time in one slip a period, by how a note is reached, before and after (4 to 12 seeds; the first bars of each piece):

| bars | wrong | same string, new bow | new string, new bow | same, slur | new, slur |
|---|---|---|---|---|---|
| La Folia 1-48 | 0.3 +- 0.3, 0.5 +- 0.3 | 91, 93 | 86, 89 | 98, 98 | 73, 81 |
| La Folia 65-112 | 2.2 +- 0.3, 3.5 +- 0.4 | 73, 72 | 87, 86 | 80, 80 | 75, 76 |
| La Folia 113-216 | 1.8 +- 0.5, 5.5 +- 1.0 | 83, 82 | 75, 73 | 91, 92 | 75, 80 |
| Caprice 1-60 | 0.5 +- 0.2, 3.8 +- 0.7 | 72, 75 | 80, 78 | 95, 94 | 67, 63 |
| Giga 1-20 * | 0.5 +- 0.3, 0.7 +- 0.2 | 70, 68 | 66, 62 | 90, 90 | 28, 34 |
| Allemanda 1-16 * | 0.5 +- 0.3, 0.8 +- 0.5 | 83, 78 | 72, 68 | 94, 94 | 68, 71 |
| Corrente 1-24 * | 0, 0.5 +- 0.3 | 75, 73 | 76, 71 | 90, 92 | 45, 53 |
| cello Prelude 1-20 * | 1.0 +- 0.7, 0.5 +- 0.2 | 55, 49 | 48, 45 | 86, 89 | 60, 55 |
| cello Allemande 1-16 | 0.2 +- 0.2, 0.7 +- 0.3 | 61, 55 | 52, 52 | 86, 85 | 64, 60 |
| cello Courante 1-18 * | 0, 0 | 50, 49 | 46, 45 | 82, 79 | 49, 48 |

(* before the rule for two strings and the limit on the slant. The Allegro assai and the other cello movements were not run.)

So it is not free: some wrong notes come back, all octaves, scattered over quick stopped notes, and quick new bows are a few % less clean. Part of the old
cleanness came from the jump itself: in the cello's Allemande a new bow in the same place, as a share of the string, was cleaner when the bow had just jumped.
A freer slant (`SLANT` 1) was no better in the Giga or La Folia.

**A roll of the hair.** The user, a violinist: at a bow change the wrist can roll the hair and so move the contact a few mm at once, with up bows usually further
from the bridge, mostly in Baroque playing; a cellist's wrist is the other way round, so perhaps not there. Tried as a cheaper move within 30 ms of each
turn (median 1.1 mm, at most 6): no difference on the violin. In the cello's Allemande new bows on the same string went from 50 to 53% clean (4 seeds, before `STRICT`). Left out.

**Is it the violin's fault?** (The user's question.) In part it may be. The bow here is a given speed and a given force: neither the hair nor the stick gives, and the rosin forgets its heat in 0.4 ms, so a
fast passage never warms it. Tried with what there is, in the Giga and La Folia from bar 113 (before `STRICT`): thermal softening x1.6, about 1% more of the time clean
in every kind of note, wrong notes the same within the scatter; hair 0.03 wide, 1 to 2% more, and wrong notes no fewer; a looser contact along the hair (`torsional` + 0.06), nothing clear.
Hair is stiff along its length and should give little (some 40 kg/s against a string's 0.2 to 1, an estimate). A stick that gives under a change of weight,
and rosin that stays warm over several notes, were tested later: "The notes that still slipped".

**Not done.** Live playing: there crossings still jump, as the player cannot know what is coming. `evenOut` still reckons how loud a note is
from its best place.

## More give at quick bow changes

Would a more elastic wrist win back what the drifting bow costs? A little, in how cleanly the string slips; not in wrong notes. Measured
with the drifting bow, and with the shape of long bows from the same time.

*Which turns give.* On one string the wrist was stiff up to 0.1 s and gave fully from 0.12. With 0.08 s (fully from 0.096 when measured), % of the
time in one slip a period on new bows on the same string, and wrong notes a run (8 seeds, La Folia 24):

| | 0.1 s | 0.08 s | wrong, 0.1 s | wrong, 0.08 s |
|---|---|---|---|---|
| Allegro assai 1-40 | 52.7 ± 1.4 | 59.8 ± 1.1 | 2.3 ± 0.3 | 2.3 ± 0.5 |
| Caprice 1-60 | 74.0 ± 0.9 | 76.6 ± 0.9 | 1.8 ± 0.4 | 1.5 ± 0.5 |
| Giga 1-20 | 68.2 ± 0.8 | 70.3 ± 0.4 | 0.6 ± 0.2 | 1.0 ± 0.3 |
| La Folia 113-216 | 82.0 ± 0.2 | 82.9 ± 0.3 | 4.3 ± 0.3 | 3.7 ± 0.3 |
| Corrente 1-24 | 71.8 ± 1.2 | 71.8 ± 1.2 | 0.9 ± 0.4 | 1.4 ± 0.5 |

So the limit is now 0.08 s, with full give from 0.1 (La Folia then 82.7 ± 0.4% and 3.3 ± 0.5 wrong, Caprice 75.2 ± 1.0% and 1.5 ± 0.4). 0.06 is no better. The cello Prélude, Courante and Gigue have no stroke so short: the same. Onto another string a limit of
0.12 or 0.09 s instead of 0.16 did nothing for the notes, and at 0.09 s perhaps made them worse, so that stays. Elastic at every turn, La Folia
113-216 had 5.1 ± 0.9 wrong; stiff at every turn, 4.4 ± 0.8 (8 seeds).

*How far it gives* (La Folia 113-216, 8 seeds, with 0.08 s: 3.0 ± 0.5 wrong, 82.7% clean). The turn half as slow again: 83.5%, but 5.0 ± 1.1 wrong. A
third quicker: 82.5%, 4.3 ± 0.7. The weight back after 6 periods, not 4: 82.4%, 3.1 ± 0.4; after 2.5: 81.4%, 4.8 ± 0.6. Nothing beats what is there.

*What is left.* A third of the wrong notes in La Folia are slurred, where the bow does not turn. Two notes have a fifth of them, whatever the
wrist does: the G5 of bar 126, two new strings at once under a slur, and the open D of bar 207, after a soft C#4. Those are for the player to solve in other ways: see the next section.

## The notes that still slipped, and whether heat would help

**Why they slip.** Counted slip by slip, a wrong note does not jump on the way. The string slips twice a period from the start and never gets out of
it. That is a bow too fast for its weight, so near the bridge, on a string that was silent (see "Crossings"). The two worst in La Folia:

- *G5 in bar 126*: the wrist does nothing here. The rule for rolling over to a new string (`loosenWrist`) left out every change to or from two strings,
  so two silent strings met the bow at full speed with half the weight each.
- *Open D in bar 207*: after a soft note on the G the bow is 34 mm from the bridge, a tenth of the open string, and got up to speed in 80 ms, as
  anywhere else. In 23 of 24 runs it then slipped twice a period; often the pitch still counted as right.

**What the player does now** (`src/player/wrist.ts`)

- *The bow rolls over to two strings as well*, slowing more and for longer than to one, with half as much weight again at first (`ROLL_ONTO_TWO`). That is about the weight it had: it
  is the speed that gives. Time in one slip a period on such notes, bars 118-130, 8 seeds: 77% before, 84 now (80 with a quarter more, 87 with twice, but that has more accent). The weight it settles on is for both
  strings. At first it was for one, which sank to half and doubled in one step after 0.3 s: no worse in wrong notes, but a bump. Not in a rolled chord, whose bow is still setting off (`CHORD_S`): slowed there as well,
  a cello's Sarabande had its new bows on a new string clean 67% of the time, not 71 (40 seeds).
- *A long stroke onto a new string gathers speed more slowly near the bridge*: up to twice as slowly, by (0.2 / share of the string)^2 (`nearness`). In 24 to 32 runs of bar 207, in one slip a period 0.2 to 0.3 s in:
  9% before, 59% with 0.16 for the 0.2, 69 with 0.18, 78 with 0.2, 63 with 0.25. More weight instead: 22 to 47%. Only on the violin: a cello's bow is twice as heavy
  for its speed, and slower it chokes the string (such notes 70 to 66% clean in the Sarabande, 61 to 53 in the Allemande).

Wrong in 108 runs of each passage, before and after: the G5 38 and 1, the D 18 and 3, all notes of bars 124-127 and 205-208 101 and 17.

Wrong notes a run, and % of the time in one slip a period, on the whole and by how a note is reached:

| | seeds | wrong | new string, new bow | new string, slur |
|---|---|---|---|---|
| La Folia 113-216 | 16 | 3.6 +- 0.3, 2.6 +- 0.4 | 72.5, 74.5 | 80.3, 83.7 |
| La Folia 1-112 | 8 | 3.9 +- 0.7, 3.1 +- 0.6 | 83.6, 84.7 | |
| Caprice | 6 | 9.5 +- 1.7, 6.2 +- 1.5 | 69.9, 70.1 | |
| Sarabanda | 12 | 1.3 +- 0.3, 0.7 +- 0.3 | 84.3, 87.7 | 87.0, 86.9 |
| Allemanda | 8 | 1.5 +- 0.3, 0.9 +- 0.2 | 72.1, 72.7 | |
| Allegro assai | 6 | 5.3 +- 1.4, 5.3 +- 1.2 | 56.4, 57.1 | |
| God rest you merry | 8 | 0.1 +- 0.1, 0 | 73.6, 72.8 | |
| cello Sarabande | 40 | 0.3 +- 0.1, 0.3 +- 0.1 | 70.9, 71.0 | 79.1, 78.4 |

The Giga and the cello's Allemande and Prelude are played exactly as before. No one piece's fall in wrong notes is beyond doubt, but none has more. The accent is no greater (La Folia 1.9 and 1.8 dB). What is left
is scattered over quick new bows of some 0.1 s. Live playing is unchanged: this needs to know what is coming.

**Leaning in more.** With the phrasing, the swells and the evening of the line (recording/README.md) the drifting bow cost more than it had without them: 11.5 wrong notes a run in the Caprice,
where there were 4.5 before the two met. Without the evening it was 8.6, without the swells 9.9, without the gentler attack 11.0, without any of them 8.3 (+- 1.2, 8 seeds). More slant helped little (8.9 +- 2.0), and minding more about being too far out not at all (12.0).
More weight where the bow is too near the bridge did: `LEAN`, wrong notes a run, 6 to 12 seeds:
| | 1 | 1.5 | 2 |
|---|---|---|---|
| Caprice | 11.5 +- 1.0 | 5.1 +- 1.2 | 5.3 +- 0.8 |
| Allemanda | 1.8 +- 0.5 | 0.6 +- 0.2 | 0.3 +- 0.2 |
| Sarabanda | 0.9 +- 0.3 | 0.4 +- 0.2 | 0.1 +- 0.1 |
| La Folia | 6.2 +- 0.6 | 5.2 +- 0.5 | 4.8 +- 0.6 |
| Giga | 1.9 +- 0.3 | 2.4 +- 0.4 | 2.8 +- 0.6 |
| Allegro assai (not yet phrased) | 5.7 +- 0.8 | 4.8 +- 0.9 | |
| Corrente | 1.0 +- 0.3 | 1.0 +- 0.3 | |
| cello Allemande | 1.2 +- 0.4 | 0.9 +- 0.3 | 0.7 +- 0.3 |

The accent (new bows of 0.2 s or more, one run) is about the same: median 3.0, 2.9 and 2.5 dB in the Sarabanda, 2.4, 2.3 and 2.2 in the Allemanda, 2.8, 3.1 and 2.9 in the Caprice, where the sharpest tenth went from 6.4 to 7.4.
So it is 1.5: nearly all of the gain, with less extra weight than 2.

**Would a warmer rosin help?** (The user's question.) No, in this model. Tried in La Folia 113-216, 12 seeds each, with the player as before; accent is the most above 2 kHz in the first 125 ms, against the end of the note:

| | wrong notes a run | one slip a period: same string, new bow | new string, new bow | new string, slur | accent |
|---|---|---|---|---|---|
| as it is | 3.6 +- 0.4 | 82.6% | 72.6% | 80.4% | 1.9 dB |
| softening x1.6 | 4.3 +- 0.6 | 83.5 | 73.9 | 80.6 | 1.9 |
| heat that stays 0.1 s as well, sliding friction | 5.0 +- 0.6 | 82.2 | 71.8 | 79.9 | 1.8 |
| three times as much of it | 6.6 +- 0.5 | 80.2 | 71.1 | 78.0 | 1.9 |
| the same, staying 1 s | 4.1 +- 0.6 | 81.4 | 71.2 | 78.1 | 1.9 |
| heat that loosens the grip (static friction) by some 10 to 15% | 3.4 +- 0.5 | 83.4 | 72.0 | 80.2 | 1.9 |
| cold rosin grips 17% more, warm as now | 3.1 +- 0.3 | 84.4 | 75.1 | 84.0 | 2.3 |
| 17% more grip, no heat | 2.7 +- 0.5 | 84.3 | 74.8 | 82.9 | 2.3 |
| 8% more grip, no heat | 4.3 +- 0.6 | 84.1 | 74.2 | 81.1 | 2.1 |
| 40% more grip cold, loosened more by heat | 2.2 +- 0.3 | 84.1 | 76.1 | 83.5 | 2.6 |
| hair that gives along its length, 2.3 g | 2.8 +- 0.5 | 83.7 | 72.8 | 80.2 | 1.9 |
| 0.8 g | 5.0 +- 0.5 | 83.0 | 71.2 | 80.1 | 2.0 |
| a stick that gives: the weight lags the hand, 14 Hz | 7.3 +- 0.8 | 68.8 | 66.6 | 75.0 | 2.1 |

- *Heat that stays makes it worse.* The softer the sliding friction, the less hold a light bow has. Mansour et al. (2016) found the same direction in their
  simulations: with a thermal friction the least force that works goes up "considerably", and so does the most.
- *What helps is grip, and it need not be cold rosin*: the static friction 17% higher without any heat did as well. It costs 0.4 dB of accent, and
  would change every stroke, live ones too. Not adopted; open.
- *The hair*: a spring and mass at 1950 Hz, Q 10. The two rows differ in opposite directions and the slips hardly change, so nothing is shown. Mansour et al.: hair that gives lowers both the least and
  the most force "by a small amount", and a flexible stick adds little to that.
- *The stick* is crude, a lag of the whole weight, with the player not adapted to it. It blurs the wrist's quick unweighting, which is why it does so badly.

What is known of the real thing, and what is not:

- J. Woodhouse, euphonics.org 9.6.2 and 9.6.3: in a simulated transient the contact warms to some 70 degrees C, and goes up and down by some 30 within each period. Glass transition of a violin rosin: 49 degrees (measured).
  His model starts each note at room temperature. So most of the warmth is a steady background, which ours leaves out. How long it lasts between notes was not found: 0.1 s and 1 s are guesses.
- H. Mansour, J. Woodhouse, G. Scavone, "Enhanced wave-based modelling of musical strings", part 2 (Acta Acustica 102, 2016): cello hair, some 10 kg/s along its length (estimated, 50 hairs active), first resonance near
  1950 Hz; Q 10 is Gough's estimate. K. Guettler, "Some physical properties of the modern violin bow": 4.2 to 6 g of hair; a bouncing rate of about 13 to 14 Hz a third of the way up from the frog.

## Dynamics (added later than the notes below)

A p in a score halved speed and pressure together. In the string pressure brightens and speed darkens, so
they cancelled: soft and loud differed in loudness and hardly in tone, where every
recorded violin and cello differs in both (reference/README.md). The player now
chooses speed, pressure and contact point together (`bowFor` in `src/player/dynamics.ts`), from how loud a
note is and how long it lasts. The violin model is unchanged.

**The clean range.** `node scripts/bow-range.mjs grid`: the app's player on every string of both instruments, open and 2, 5 and 9
semitones up; speeds 0.35 to 2 and pressures 0.25 to 2.5 times the usual, five contact points; from rest, with a new bow
from another note, and slurred from the next string; 2 noise seeds, 34 560 notes. Notes of 0.9 s that were mostly not the
note asked for, %, by pressure ÷ speed (as shares of the usual) and contact point:

| violin | under 0.3 | 0.3-0.5 | 0.5-0.75 | 0.75-1.1 | 1.1-1.8 | 1.8-3 | over 3 |
|---|---|---|---|---|---|---|---|
| 0.80 | 30 | 8 | 2 | 2 | 2 | 2 | 4 |
| 0.84 | 34 | 16 | 2 | 0 | 0 | 0 | 0 |
| 0.88 (default) | 41 | 31 | 9 | 2 | 0 | 0 | 0 |
| 0.91 | 34 | 31 | 17 | 7 | 1 | 0 | 0 |
| 0.94 | 30 | 33 | 28 | 14 | 4 | 1 | 0 |

- *Too light for its speed and place* is what catches the wrong note, and less so further from the bridge: the least force of
  "Crossings" again. The cello is the same with about half the failures. Higher strings want more: the violin's E fails
  about twice as often as its G. (Far left, near the bridge, the figures flatter: a bow that only skates can still give the pitch.)
- *Too heavy* matters only in a short note. At 0.15 s, over 1.8, 8% of a cello's notes have not spoken, and over 3, 25%
  (its C string 29 and 65%); on the violin 2% at most, but for 20% at 0.80. By 0.9 s they are right.
- So soft can be light if it is also further out, and loud can be heavy and near if it has time. Out to
  0.84 only: at 0.80 a note stopped a sixth up is bowed at a third of its length.

**The player.** For half and twice the usual loudness, in shares of the usual:

| | speed | pressure | distance from the bridge |
|---|---|---|---|
| half, in a long note | 0.6 | 0.38 | 4/3 (contact 0.84 on an open string) |
| twice, in a long note | 1.25 | 3.2 | 2/3 (contact 0.92) |
| either, in a short one | the same | the same | 1 |

Between those, everything is a power of the loudness. A note is short up to 0.15 s and long from 0.4 s; the shortest note
under a bow decides, in any voice, but for graces and the lower notes of a rolled chord. A soft slur that crosses
to another string is played as if it were short. A loud slur, whatever changes under it, gets the speed and pressure of a long note
but stays at the usual distance. The bow moves along the string over 0.2 s: out before a
soft note, while it is still heavy, and in after a loud one has begun. High up, the limit
on its distance from the bridge (`contactFor`) still holds.

*Chosen again for the new strings.* It was 0.55 and 0.4, and 1.3 and 2.5, and all the measurements below are of that, on the old strings. On the new ones, with the bow
following the finger, a violin then brightened by only 2.5 dB from p to ff at 2-4 kHz. Pitch is about as safe: of strokes of 0.2 to 0.5 s, 1 wrong of 768 at p with the old bow and 1 with the new, and of 768 at ff none and 1. A violin's ff reaches one slip a period sooner. The price is a cello's p from rest or on a new bow: after 0.9 s 23
of 160 were still not in one slip a period, against 12, though at pitch. A p at 0.6 and 0.35 would brighten by 1 dB more, but 4 of the 768 went wrong.

*Tried on seeds not used to choose it* (`bow-range.mjs try`, 640 notes a cell), % wrong:

| | violin 0.15 / 0.3 / 0.9 s | cello | violin, slurred crossing | cello |
|---|---|---|---|---|
| half, alike | 0.8 / 0.7 / 0.5 | 0.7 / 1.0 / 1.3 | 0.3 / 0.5 / 0.2 | 0.2 / 0.5 / 0.5 |
| half, as now | 0.4 / 0.4 / 0.1 | 0.5 / 0.5 / 0.4 | 3.1 / 1.6 / 1.4 | 0.3 / 0 / 0 |
| twice, alike | 0.4 / 0.5 / 0.6 | 1.1 / 0.6 / 0.6 | 3.6 / 2.5 / 0.8 | 0.2 / 0.3 / 0.3 |
| twice, as now | 0.2 / 0.1 / 0 | 8.9 / 0.4 / 0.3 | 0 / 0 / 0 | 0 / 0 / 0 |

(The first two columns are from rest and new bows together.) *A loud slur near the bridge* was found last, by the attack maps (`compare --speed=0.373 --force=0.769 --pos=0.905`, an ff), after the
player had been playing so: slurs on one string kept their pitch but reached one slip a period in 82% of cases, against 99 with speed
and pressure alike. Open strings and low stops did worst (a tone up 50%, and 14 at contact 0.92 and 2.5 times the pressure). With the same speed and
pressure at 0.88, 100%: it is the place, not the weight. (Six stops on every string, 40 trials each.) A soft slur on one string is 100% clean too.

*Double stops* (`node scripts/double-stops.mjs moves --bow=...`), notes wrong: at ff no more than 0.8% for any change or rolled chord, where
alike has up to 2.1. At p up to 1% for changes, as alike, but 1.7 to 3.1% for the upper notes of a chord whose lower pair has 0.12 s or more, against
0.2 to 0.4. A rolled chord crosses strings, so a soft one is played alike.

So it costs nothing where it is used, and the places where it would are left alone: soft crossings, short
heavy notes, loud slurs near the bridge.

**In the scores.** An f often only ends a p, so it stays the usual bow, and what a score does not mark is played
as before: of 14 scores only La Folia and the Caprice changed. (The Giga's p is all in short notes.) A score can
now say mp, mf and ff too (`LOUDNESS` in `recording/bowing.ts`: 0.7, 0.85 and 1.5), and La Folia has its source's marks back.
Failed notes a run in La Folia (2696, 32 seeds): 6.5 +- 0.5 before, 6.0 +- 0.4 after. In the Caprice
(1605, 32 seeds): 6.2 +- 0.4 and 6.6 +- 0.5.

*Staccato.* How long a note is goes by its sound, not its writing: a loud eighth at 120 with a dot sounds for 0.125 s, which is short. With that and
a limit on the tuning correction of the time, failed notes a run (12 seeds, before and after): La Folia 6.7 +- 0.6 and 7.4 +- 0.7, the Caprice 5.6 +- 0.6 and 4.6 +- 0.6.

**Against the recordings**: reference/README.md. From p to ff a violin now brightens by 4.3 dB at 2-4 kHz, within
the range of the real ones; a cello by 4.6, as the least of them.

**Dead ends.**

- *Speed 0.6 for soft, with 0.4* (old strings): 1 dB darker on the violin, but the cello then misses 3.4% of long notes from rest, not 0.5.
- *Contact 0.82 for soft*: 5 to 14% of a violin's slurred crossings fail, and new bows more often as well.
- *ff at twice the usual*: closer to the recordings (cello 4.2 dB), but in La Folia the level went up 6 dB, so far into the
  limiter that little of it would be heard. (New bows also failed 4.6 times a run, against 3.8 +- 0.3 before: 16 seeds, so perhaps
  chance.)
- *Stress* (the weight of each beat) still changes speed and pressure alike. It moves from
  note to note, faster than a hand moves the bow along the string, and light without
  moving out is the one thing that fails.

**Not done.** Hairpins in a score. Dynamics in the app's own controls, where speed, pressure and contact point stay the user's.

### Within long bows

`bowFor` takes any loudness, so a long bow has a shape of its own (`shapeAt` in `recording/bowing.ts`; `--shape 0` for none, or `shape: 0` in a score). What it
means in the music is in recording/README.md. A bow opens out by up to 0.75 of the step from f to p, 4.5 dB. How far the level moves
within bows of 1.2 s or more, median of the first 32 s, and wrong notes a run (24 seeds, 8 for the last):

| | without | as now | first version | the same, 2.3 times as much |
|---|---|---|---|---|
| Sarabanda, dB | 5.9 | 7.4 | 8.6 | 10.9 |
| La Folia, dB | 6.2 | 8.8 | 9.1 | 12.7 |
| cello Sarabande, dB | 4.2 | 6.5 | 6.1 | 6.6 |
| Sarabanda, wrong of 299 | 0.08 +- 0.06 | 0.17 +- 0.08 | 0.25 +- 0.12 | 0.25 +- 0.16 |
| La Folia, bars 1 to 32, of 137 | 0.13 +- 0.07 | 0.08 +- 0.06 | 0.13 +- 0.07 | 0 |
| cello Sarabande, of 182 | 0.17 +- 0.08 | 0.08 +- 0.06 | 0.08 +- 0.06 | 0.38 +- 0.18 |

*Smoother* (the user, of the first version, in La Folia: "it seems it should be smoother"). It was half a sine, steepest at its ends, so that two bows met in a corner; the lighter third
beat came as a drop to half the bow within 0.3 s, just as the shape was at its fullest; and it moved in steps of 0.1 s, up to 1 dB each, on another grid than
that drop. Now it is level at its ends and its fullest, the lighter beat is spread as far to each side of it as the bow reaches, and all of it
moves together every 0.05 s, from 0.1 s after a note starts. A bow without a shape gives way as before.

The other pieces, 4 seeds each, wrong notes a run without and with it: Allemanda 0.8 and 0.5, Corrente 0.5 and 0, Giga 0.5 and 0.8, cello Prélude 1.5 and 0.5, Allemande 0 and 0.5,
Menuets 1.0 and 0.3, La Folia 3.5 and 3.0 (0.3 to 1.0 either way), and none in the cello's Courante and Gigue and the carol; the bowed notes of the Caprice are as they were. Allegro assai, 18 seeds: 2.7 and 3.3 (0.5 either way).

Much of the movement without it is the lightened third beat. Double stops stay as they were (0.3 cents from the plan), and so does the share of
the time in one slip a period, on average: single notes change in both directions. With 2.3 times as much the bow all but stops in some notes
that also fade into a weak beat, such as the C#5 on the third of the Sarabanda's bar 8.

*A step too many* (found on the strings before #121, with an arc of loudness over whole phrases, tried first and taken out again; phrasing is being done another way). The bow at first moved
along the string in five small steps for each change of level, 50 to 12 ms apart. The slurred D5 in bar 23
then went from 99% one slip to 32, and jumped an octave in 6 of 32 runs. It was not the movement, 0.1 mm in that note:
steps that changed nothing did it as well (90 to 51%). Every action of a plan is a frame of the
player's, and a frame just after a finger lands changes how the finger comes down. So a bow that changes on its way now does so as
notes start, and again only from 0.1 s after, and a small move along the string is one step. (Then 90%, as without.) The pitch checks
saw this one, but the slips showed it sooner. Whatever else adds actions to a plan should keep away from the landings too.

## Smoother bow changes: a trial, not in the player

Every steady stroke starts from rest over 0.15 s (`KEY_ATTACK`), so the level dips by
about 10 dB at each connected bow change, and strokes under 150 ms never reach full
speed. A trial copy of the player turned the bow round faster. The user, by ear,
preferred it for the Allemanda, and the present one for the Corrente and Giga, so it
should be a setting the caller chooses. It is written down here to be built later.

**What it changes.** Only `steadyStroke`, and only when the direction flips while the bow
is already moving (`prevBowDir !== 0`). A stroke from a lift keeps today's attack.

- `rampS` 0.035 if the string is the same as in the last stroke, 0.06 if it changed.
- `bite` 2.6 instead of 0.8, with the same 0.25 s decay. Contact, speed and force
  settings are the recording's (0.88, 0.22, 0.45).

**Measured.** Player and `ViolinSim` in Node, 30 fps plus a frame on every note, noise
seeds 1 to 12. The dip is from the loudest 12 ms of the note before to the quietest in
the first 50 ms of the new one, at connected bow changes, seed 1.

| | median dip, today -> trial | failed notes a run |
|---|---|---|
| Allemanda | 10 -> 5.5 dB | 4.5 -> 1.7 |
| Corrente | 10.9 -> 4.9 dB | 2.8 -> 1.9 |
| Giga | 10.0 -> 5 dB | 5.4 -> 6.0 |

(The Allemanda, and the Giga's trial, are two halves played separately and summed.)

**Dead ends.** Ramp / bite, failed notes a run, 12 seeds of the Giga's bars 1-8 (today
0.3) unless marked:

- *A quick ramp with a light bite*: 0.035 / 0.8 fails 5.3, 0.06 / 0.8 4.3, and less bite
  is worse (0.06 / 0.4: 7.5). More bite cures it: 0.035 / 1.4 2.1, / 2.0 1.2, / 2.6 0.5.
- *0.035 / 2.6 at string crossings too*: 8.2 in the whole Allemanda against 3.4 today,
  nearly all at crossings (8 seeds: 5% of those downward).
- *0.06 / 2.6 everywhere* is as safe (Allemanda 3.0, 8 seeds) but smooths less (dip 7.3 dB).

**Not tested.** 60 fps, the Allegro assai, other speeds, forces and contact points, the
auto-bow and the attack maps. `strokeTravel` in `recording/plan.ts` must follow the ramp.

**The rasp at bow changes: the bow does not slow down first.** (Measured with a string that
rolls under the bow, which hardly helps here.) A steady stroke runs at full speed until the
frame in which it turns, then starts the other way: the string is wrenched round. In the
Allemanda's bars 1-8, over 3 seeds, the part of 1 to 8 kHz that does not repeat from period
to period is at -20 dB against the settled note in the first 20 ms (-19 before the roll),
and takes some 50 ms to fall to -35. The change of note itself is part of that. The bow
noise, the bite (0, 0.4), a faster ramp, the bow-speed gate, more roll and the thermal
softening all leave it within 1 to 2 dB. Slowing down before the turn does not:

| bow slows to rest over | first 20 ms | level dip, median |
|---|---|---|
| nothing (now) | -20 dB | 10 dB |
| the last 30 ms | -27 | 16 |
| the last 60 ms | -30 | 19 |
| 30 ms, then ramp 0.1 s, bite 1.4 | -27 | 14 |

Less weight around the turn, at full speed, gains 1 dB. The trial above (0.035 / 2.6)
loses 1.

*An elastic wrist does both* (the user's suggestion, as a violinist). The hair swings through
zero without stopping, and the give of the hand takes the weight off for a moment, so the
string rings through the turn instead of being damped by a slow, pressing bow. Speed: a
quarter sine down to 0 over the last `a`, up to full over the next `b`. Weight: 97% off at the
turn, a squared cosine from `c` before it to `d` after. Bite as a share of the setting, over
0.25 s. Same bars, 4 seeds; the rasp is the first 20 ms, and a wrong note is one whose period
0.12 s after the turn is not that of today's stroke:

| a / b, c / d, bite | rasp, same string | dip | wrong | rasp, crossing | dip | wrong |
|---|---|---|---|---|---|---|
| today | -20 dB | 13.0 dB | 2.5% | -19 dB | 6.9 dB | 2.1% |
| 30 / 50, 30 / 15 ms, 2 | -24 | 10.3 | 2.5 | -24 | 7.8 | 2.8 |
| 20 / 40, 20 / 15 ms, 2 | -23 | 8.8 | 0.5 | -21 | 6.7 | 6.2 |
| 30 / 50 ms, no unweighting, 2 | -26 | 14.7 | 5.5 | -25 | 13.1 | 1.4 |

- The weight must be back soon after the turn. Taken off for 30 to 60 ms more, crossings go
  wrong up to 11% of the time: the new string has no motion of its own to ring on.
- A hand modelled as a lag alone (two-pole smoothing, 10 or 20 ms, of a 35 or 50 ms ramp)
  does not help: it blurs the start as much as the turn, and the rasp stays.

From the user, as a violinist: the wrist stiffens for fast music (much of the Caprice and the
Corrente), and the Allemanda is the model of legato, so how elastic it is belongs to the piece.
Two more of their points, tried:

- *More arm weight at a crossing*, above all onto the E: these eight bars have only 3 of those and
  showed nothing, but the whole piece needs it (below).
- *Waking the cello's C with the left hand first*, a soft pluck before a stroke from silence
  (open, 2 and 5 semitones up; speeds 0.22 and 0.32; 144 strokes without, 72 of each kind
  with). One clean slip per period within 150 ms: 4% without. A pluck of 0.25, 100 ms ahead,
  gives 22% if it pulls the string the one way and 3% the other. Softer ones (0.03, 0.1), or
  30 ms ahead, do nothing. It does not cure the C: only about 45% are clean by 800 ms either way.

The turn starts before the stroke ends, so the player has to know it is coming: a piece does, a
key press does not.

**Built** in `src/player/wrist.ts`, for the pieces alone. How far the wrist gives follows from the length
of the strokes (`recording/README.md`); the numbers here are for one that gives fully. The user
preferred the quicker version (20 / 40, 20 / 15 ms) by ear. As tried, it failed 2.5 E-string notes
in each run of the whole Allemanda, where a stiff wrist failed none: taking the weight off as the bow
goes onto a silent string starts it an octave high. So at a crossing it stays on, with half as
much again at first, gone after 60 ms. A string added to one that plays on counts as a crossing too:
La Folia, full of double stops, fails 5.0 ± 1.2 notes a run with that and 6.1 ± 1.0 without (8 seeds; 4.4 ± 0.7 in a second version). Notes that do not repeat at their period in the middle, or do
at a simple fraction of it, per run in Node (a looser test than the recordings' report):

| | stiff | elastic |
|---|---|---|
| Allemanda, violin (545 notes, 16 seeds) | 1.1 ± 0.3 | 0.7 ± 0.2 |
| Prélude, cello (655, 8 seeds) | 0.5 ± 0.3 | 0.9 ± 0.4 |
| Allemande, cello (475, 8 seeds) | 0.8 ± 0.3 | 0.0 |

In bars 1-8 as built: rasp -24 dB on the same string and -23 at crossings (stiff -20 and -19), dip 8.7
and 9.7 dB (13.0 and 6.9). So crossings rasp less, but their gap is wider. Keeping the weight on without
adding any is nearly as safe once the bow takes 50 ms to get up to speed (0.8 ± 0.2). The bow travels some
0.03 further in each stroke than `strokeTravel` in `recording/bowing.ts` allows for: strokes
alternate and each starts where the plan has it, so it is not made up for.

**A lower note needs longer.** The user heard many sixteenths of the cello's Allemande as noisy and not fully speaking. They were:
with a new bow on the same string, only a third of the time went in one slip a period, most of the rest in two or more
(violin Allemanda: three quarters). The pitch was right, so no failed note showed it. The weight came back 15 ms after
every turn, which is too soon for a long period. Best of 8, 15, 22, 30, 42 and 60 ms, new bows on the same string, bite 1.5, by the
time in one slip a period (Allemandes and cello Prélude, 2 seeds):

| | mean period | best | there | at 15 ms |
|---|---|---|---|---|
| violin E | 1.3 ms | 22 ms | 89% | 81% |
| A | 1.9 | 22 (30: 85) | 87 | 82 |
| D | 2.9 | 22 (30: 67) | 69 | 63 |
| G (18 notes) | 4.2 | 22 | 83 | 69 |
| cello A | 3.9 | 30 | 62 | 30 |
| D | 5.8 | 42 | 54 | 35 |
| G | 8.8 | 42 | 41 | 30 |

At one pitch (300 Hz) the violin's D and the cello's A want about the same. So it goes by the period of the note, not by instrument (the user's
suggestion: by the string, which with the finger sets that period): 15 ms and four periods (`LEAN_S`, `LEAN_PERIODS`), and a bite of 1.5, not 2.
That is a fit. The best time grows more slowly than the period, and why is not known.

Against 15 ms and a bite of 2 for the violin, and a fixed 30 ms and 1.5 for the cello, which was tried first, % of the time in one slip a period (new
bows on the same string): violin Allemanda 77 to 83, Corrente 71 to 75 (1 seed); the cello's Allemande 58 and 56 (3 seeds), its Courante 30 and 30. So on
the cello the rule replaces a number of its own and is no better than it. Failed notes a run (5 seeds): Allemanda 0 and 0, Corrente 0 and
0.6 +- 0.6 (all in one seed), Allemande 1.4 +- 0.9 and 1.6 +- 0.8, Courante 0 and 0.

Before the limit for quick notes moved (below), `npm run recording` of the Corrente with seed 1 said that the browser and Node renders differ. They
parted within a few ms at 26.0 s and agreed again later, and with seed 2 and the same controls they agreed to 1e-7: probably a slip on the edge,
tipped by rounding, not the timing of the controls. With the new limit both seeds agree.

- *It is not the new strings*: the version before them did the same.
- *A stiff wrist* is no better on the cello (31%). *Weight* up to twice, *speed* and *contact point* alone did little.
- *Crossings* are as they were, about 48% on the cello, and nothing tried here helped: more or longer extra weight, a quicker or slower start. What did is below.

**What keeps a note from speaking cleanly** (added later). Three things in the model, found by changing one at a time and measuring how much of
each note has one slip a period:

- *The cello's strings were too little damped.* `bendLoss` came from strings on a granite base. On real cellos Percival measured 1.4 to 3 times that
  (see "What makes one string unlike another"), so it is doubled. Every kind of note gains; three times as much gains little more.
- *All its strings had the same weight*, 2. The C and G wanted more, the A less. The least force that holds a note grows as the square of the
  impedance and the most as the impedance, so the middle goes as its square root in these units: 3.0, 2.4, 2 and 1.8. The violin gains
  nothing clear by the same rule, and keeps its own.
- *The noise in the bow's force* was +-4%, new at every sample. It upset string changes above all (two pieces each, 0.12 to 0.3 s a note):

| noise, times what it was | 2 | 1 | 1/2 | 1/4 | 0 |
|---|---|---|---|---|---|
| violin, crossing | 55 | 63 | 72 | 79 | 86 |
| cello, crossing | 38 | 51 | 54 | 56 | 68 |

  Slower noise of the same size (below 1 or 5 kHz) is no better; below 100 Hz, as good as 1/4 on the violin only. It was there for breath, but lifts
  what lies between the harmonics by 1 to 5 dB at most, at some -55, where recordings have -30 to -45. It is now 1/4. Not 0: then every take is the
  same, wrong notes too (Sarabanda 2, Corrente 1, La Folia 5, every time). Breath that can be heard would have to be added to the sound, not to the force.

With so little noise a quick note that a slur brings in on a silent string was left an octave high where it used to be shaken loose: in the Allegro assai, notes of
0.115 s with the bow 1/7 of the string from the bridge, 10.5 +- 0.7 wrong a run for 5.1 +- 0.9. So the wrist now gives at slurred string changes down to 0.05 s (`GIVES.slurred`), not 0.16, and up
to 0.16 s the bow leans in by half as it gets there (`QUICK_ROLL` in `wrist.ts`; none from 0.2 s on, where it would be an accent). Allegro assai, 8 takes, with the limit at 0.1 s: giving alone 7.0 +- 1.0, with a lean of half 2.8 +- 1.1, of all 1.6 +- 0.6;
twice the noise instead 6.8 +- 0.9. Then, with 0.05 for the limit instead of 0.1 and a lean of half (16 takes): Allegro assai 2.8 to 1.1, Caprice 4.9 to 2.4, La Folia 5.8 to 5.4 (each +- 0.2 to 0.6).

All of it against before, with the phrasing, on two takes not used for choosing (notes of 0.09 to 0.4 s), % of the time in one slip a period:

| | same string | crossing | slurred |
|---|---|---|---|
| cello Prelude | 43 to 56 | 40 to 57 | 62 to 79 |
| cello Allemande | 50 to 60 | 39 to 54 | 69 to 84 |
| cello Courante | 39 to 54 | 30 to 49 | 69 to 81 |
| violin Allemanda | 77 to 78 | 68 to 79 | 90 to 92 |
| violin Corrente | 74 to 73 | 60 to 73 | 86 to 89 |
| violin Allegro assai | 63 to 64 | 52 to 69 | 81 to 85 |

Wrong notes a run, 8 takes, also not used for choosing (for the Giga, the Allegro assai, La Folia and the Caprice with the limit of 0.05 s, the takes that decided on it; the other pieces have hardly a note that it changes):

| | before | after | | before | after |
|---|---|---|---|---|---|
| Allemanda | 0.5 +- 0.2 | 0 | cello Prelude | 1.5 +- 0.6 | 1.0 +- 0.3 |
| Corrente | 0.6 +- 0.3 | 0.3 +- 0.2 | Allemande | 1.0 +- 0.3 | 0.4 +- 0.3 |
| Sarabanda | 0.5 +- 0.2 | 0.5 +- 0.3 | Courante | 0.9 +- 0.4 | 1.1 +- 0.6 |
| Giga | 2.3 +- 0.7 | 1.6 +- 0.4 | Sarabande | 0.1 +- 0.1 | 0.3 +- 0.2 |
| Allegro assai | 5.4 +- 0.7 | 0.9 +- 0.3 | Menuets | 0.8 +- 0.4 | 0.6 +- 0.3 |
| La Folia | 6.9 +- 1.1 | 6.8 +- 0.9 | Gigue | 0.6 +- 0.3 | 0 |
| Caprice | 7.6 +- 1.3 | 2.3 +- 0.5 | | | |

*Evenness.* The same 13 pieces, A-weighted level of each note, means over the pieces:

| | new bow, same string | new bow, crossing | slurred, same string | slurred crossing |
|---|---|---|---|---|
| from take to take, dB (sd) | 0.51 to 0.37 | 0.60 to 0.39 | 0.38 to 0.20 | 0.79 to 0.49 |
| step to the next note, dB (median) | 2.0 to 2.0 | 2.1 to 2.0 | 1.5 to 1.5 | 2.3 to 2.0 |
| steps over 6 dB | 7 to 5% | 6 to 6% | 3 to 3% | 8 to 5% |

At a slurred crossing the level dips 0.8 dB further than it did, as the bow now slows there in quick notes too. `noteLevel` foresees a note's level better on the damped strings: without expression, for notes over 0.15 s, it is off by 0.9 dB (sd) on the
cello, was 1.4, and by 0.7 on the violin, was 0.8 (5 pieces). So `even` was not refitted. At 1 instead of 0.8 the steps are 0.05 dB smaller in the mean. What it does not know: a cello's notes of 0.11 to 0.15 s on a new bow or string come out 2 to 3 dB louder than foreseen.

*The timing of bow changes* was tried again on these strings: time and periods for the weight to return, both bites, the weight at crossings and how long it lasts, the time to get up to speed. None of 13 changes is clearly better on
both instruments, so it stays. Attack maps, with the noise alone changed: 79 to 80% clean.

*No help*: torsion, thermal friction, loss at the bridge, stiffness, the pitch drift, the second polarisation, a nearer or farther contact point,
a faster or slower bow. A flat hair (0.05, as first modelled) gains a little on new bows and loses as much under slurs.

**How fast can it go?** Both Allemandes, bars 1-16, at tempos that give sixteenths of each length; % of the time in one slip a period, stiff and elastic
(2 seeds). 80 ms is 12 notes a second, about the limit of a player's separate bows:

| | 80 ms | 100 | 120 | 140 | 160 | 200 | 300 |
|---|---|---|---|---|---|---|---|
| violin, same string | 40, 54 | 48, 61 | 50, 63 | 51, 70 | 58, 71 | 65, 76 | 75, 84 |
| violin, crossing | 44, 32 | 51, 44 | 53, 46 | 56, 54 | 64, 54 | 67, 55 | 74, 74 |
| cello, same string | 15, 21 | 18, 19 | 20, 29 | 23, 38 | 23, 45 | 23, 49 | 37, 66 |
| cello, crossing | 15, 13 | 19, 21 | 24, 24 | 37, 29 | 31, 36 | 36, 44 | 45, 58 |

In units of the time for the weight to come back, the cello gains clearly from 3 up and little at 2; the violin gains at every length tried.
So the string does not ask for a stiff wrist in fast notes on one string, and there it was made stiff only up to 0.1 s (`GIVES` in
`recording/bowing.ts`), a choice about how players play, and since then up to 0.08 ("More give at quick bow changes"). At crossings on the violin a stiff one is as good or better up to 0.23 s, so those
kept their limit.

**Drawing a note out instead of accenting it** (the user's suggestion). On the new strings the accents
where the bow comes to a string stood out in the Sarabanda, above all onto the G: the C#4 at the end of bar 5, crossed to
under a slur, and the G3 after it, a bow change on the same string. The G is some 4 dB louder than it was. A string caught at full
speed needs up to three times the weight, and a quick turn nearly that. If the bow starts slower it needs far less:

- *Under a slur* (`giveAtRolls`): the bow slows to half its speed as it rolls over and is back after 0.1 s, with only the bite of any
  new note. Not for notes under 0.16 s at first (now 0.05: "What keeps a note from speaking cleanly"), nor then to or from two strings at once (that came later: "The notes that still slipped"). The app's keys and mouse still catch the string.
- *At a turn* into a stroke of 0.5 s or more, 80 ms to get up to speed instead of 40, bite 1.2 instead of 2, and half the
  extra weight on a new string. Up to 0.3 s nothing changes.

The most above 2 kHz in the first 125 ms, against the end of the note (up to 0.32 s in), median, Sarabanda:

| | before | after |
|---|---|---|
| bow change, same string | 4.5 dB | 3.6 |
| bow change, new string | 5.4 | 4.0 |
| slur, new string | 6.4 | 4.1 |
| slur, same string, for comparison | 2.3 | 2.3 |

Wrong notes a run, before and after (8 seeds, Prélude 30): Allemanda 0.6 +- 0.4 and 0.6 +- 0.3, Sarabanda 0.1 +- 0.1 and 0, La Folia
4.3 +- 0.6 and 3.8 +- 0.4, Caprice 2.5 +- 0.7 and 2.0 +- 0.3, cello Prélude 0.8 +- 0.2 and 1.1 +- 0.2, cello Sarabande 0.4 +- 0.2 and 0.6 +- 0.3.

- *Less weight without the slower start* (0.8 under a slur; at turns 100 ms and 0.4): 22 wrong notes a run in the Allemanda, mostly at turns.
- *The slower turn onto a new string in quick strokes too*: no clear gain or harm (cello Prélude 1.6 +- 0.3 wrong notes a run, 8 seeds),
  but it would change the Allemanda's turns, which the user has approved.
- *Slowing to 0.3 or 0.4 under a slur*: as safe, but the level dips 5 to 8 dB.

**Which notes bloom.** What was left of the accent on that C#4 was not the string change, nor the G string: with the bow in one place, D4 is as loud
on the G as on the D. It is the body, whose air resonance is at 263 to 278 Hz (some 4 dB), and the bow, which is nearer the bridge for a stopped note
(1.5 to 2 dB). `noteLevel` in `recording/loudness.ts` works that out: a sawtooth at the bridge, through the body's modes and the
ear's A-weighting. Against the steps between neighbouring notes in the pieces it has r = 0.93 to 0.96 on the violin (rms error 1.5 to 1.9 dB), but 0.35 to 0.7 on the
cello, where the steps are small and its slow strings matter more; on long notes it is right there too. Rolling off the treble, alike or by the string's damping, was no better.

Peak of a note that a slur brings in on a new string, against the end of the one before: over 3 dB in 4 of 31 in the Allemanda (now 2), 10 of 36 in the Corrente (7), 7 of 21 in the
Sarabanda (1), 6 of 10 in God rest you merry (0). Correcting short notes in full made holes of 3 to 5 dB.
Wrong notes a run, before all this and after: cello Allemande 1.1 +- 0.3 and 0.8 +- 0.2 (24 seeds), La Folia 3.6 and 4.5 (18 seeds, some 0.6 either way: perhaps a little worse), Sarabanda
0.1 and 0, Allemanda 0.6 and 0.8, Corrente 0.3 and 0.5, Caprice 2.5 and 1.9 (8 seeds, 0.3 to 0.7 either way).

## Too pure: bow speed, weight and bow noise (exploration, not in the player)

A violinist's remark: quick notes (Corrente, cello Courante) and high ones (Caprice, Var. 10) sound stifled and too much like a pure tone, and the bow is
drawn far slower than a real one. Both are true, but the speed by itself is not what is heard. Nothing below is in the app yet.

**Units.** Speed 1 is 570 mm/s of hair (`HAIR_MM`). The pieces go at some 12 cm/s whatever the length of the note. Three violinists measured by Schoonderwaldt
(thesis, KTH 2009, fig. 2.14, <https://www.speech.kth.se/publications/pdfs/schoonderwaldt_e.pdf>), f, read off the figure:

| | speed, cm/s | force, N | distance from the bridge | force, of Schelleng's most |
|---|---|---|---|---|
| notes of 0.2 s | 80 to 140 | 1.3 to 1.7 | 0.14 to 0.155 | 0.18 to 0.2 |
| notes of 2 s | 30 | 0.9 to 1.3 | 0.075 to 0.11 | 0.26 |
| Corrente here | 12 | | 0.13 | 0.10 |
| Caprice, Var. 10 | 17 | | 0.13 | 0.08, the least of all the variations |

(The most is 2 Z v / (0.5 beta).) So quick strokes are 7 to 10 times slower than real ones, and the violin's bow is about half as heavy as a real one for its speed.

**Speed alone is not heard.** Speed and force both doubled: the spectrum changes by under 0.5 dB up to 5 kHz, wrong notes and clean slips hardly at all. The
string only knows force over speed. Twice the speed with the same weight: 15 wrong notes in the Corrente for none, and a duller tone. What a broad stroke does change is how loud a quick
note is against the others. Separate notes of 0.1 to 0.25 s against slurred ones, dB(A), pitch taken out, with the same notes found in two recordings
(violin: Sergey Dolgunov, archive.org jamendo-129496; cello: Matthieu Fontana, archive.org; only measured, not kept):

| | recording | here | speed as below |
|---|---|---|---|
| Corrente | -0.2 +- 0.4 | -1.7 +- 0.3 | +0.9 +- 0.6 (bars 1-12) |
| Courante | +0.5 +- 0.2 | -1.1 +- 0.2 | -0.1 +- 0.4 (bars 1-12) |

They are weak because a short stroke barely gets up to speed. `even` is not the reason: without it -1.0 and -1.1.

- *Tried:* speed and force times (0.8 s / length of the stroke) ** 0.25, for strokes shorter than that.
- *Farther from the bridge as well*, as real players are: stopped notes jump an octave (Corrente 1.6 +- 0.5 wrong for 0.3 +- 0.3). Left out.

**Weight.** On the violin 1.5 to 1.6 times as much adds 2 to 4 dB from 2 to 8 kHz, where the recordings have more, and costs little (table below); 3 times fails. The cello is at its limit: at 1.5
times the Courante has 5.5 wrong notes for none.

**Noise.** Between the harmonics the model has 18 to 21 dB less at mf, up to 5 kHz, than the anechoic violins in `reference/`. A rustle made only while the hair slips, white up to 4 kHz (one
pole), as strong as 0.2 sqrt(force x slip speed), so with the power lost in rubbing, puts it in the range of the three recordings, or within 1 dB of it, in every
band, at pp, mf and ff, on both instruments, with the one constant. It is added to what the bridge passes to the body and not to the string, so no note can fail for it.

**Also:** the pieces have no vibrato at all (Var. 10 holds A6 for 0.9 s with a pitch spread of 0.3 cents). The violin has 5 to 8 dB less than the recordings around 1.6 kHz: the measured body and the warm lean
chosen by ear (`WARMTH`). The room is 25 dB below the violin, so it is heard nearly dry. The tone of a note hardly moves from start to end in the recordings either.

**Quick strokes and weight together** (weight 1.5 on the violin, 1 on the cello), wrong notes a run in whole pieces, 8 seeds not used for choosing:

| | before | after | | before | after |
|---|---|---|---|---|---|
| Corrente | 0.3 +- 0.3 | 0 | cello Prelude | 0.8 +- 0.3 | 0.4 +- 0.2 |
| Allemanda | 0.1 +- 0.1 | 0.4 +- 0.2 | cello Allemande | 0.3 +- 0.2 | 0.4 +- 0.2 |
| Giga | 0.8 +- 0.3 | 2.1 +- 0.3 | cello Courante | 0.3 +- 0.2 | 0.3 +- 0.2 |
| Allegro assai | 0.9 +- 0.3 | 1.1 +- 0.4 | Caprice | 3.1 +- 0.7 | 3.3 +- 0.2 |
| La Folia | 4.4 +- 0.7 | 3.1 +- 0.5 | | | |

Clean slips change by 2% at most. Only the Giga is worse, scattered octaves on quick notes: open. A stroke of the Corrente's sixteenths (0.12 s) takes 0.9 cm of hair, and 1.4 with this:
to look like a player it would need ten times that, which the sound does not ask for.

**What the user heard, and the body.** Bow noise and vibrato did not help. A note that starts with energy and rings off was the right direction, but still electronic. With a real
player's timing and loudness put on our sound it was still "a synthesiser or a trumpet", so the sound itself is at fault, worst going up the E string. With the string sent through a
response measured from the recording the user judged that it is the body, with a little from the reverb and the playing.

Median level of harmonics 1 to 8, mf, dB re the note (the anechoic Iowa sets and TinySOL in `reference/recorded.json`; first octave of each string):

| | A string | E string | notes with over 80% in the fundamental, A and E |
|---|---|---|---|
| iowa-violin | -7 -10 -8 -10 -14 -16 -21 -26 | -7 -7 -8 -13 -14 -21 -20 -28 | 8%, 8% |
| iowa-violin-2012 | -6 -9 -7 -8 -13 -17 -25 -29 | -5 -7 -11 -11 -13 -17 -24 -26 | 0, 0 |
| tinysol-violin | -6 -10 -10 -10 -9 -15 -17 -18 | -9 -10 -6 -7 -13 -16 -21 -28 | 8%, 0 |
| here | -1 -12 -15 -19 -17 -20 -31 -28 | -1 -12 -12 -17 -15 -21 -25 -32 | 54%, 54% |
| here, at the bridge | -2 -8 -12 -15 -17 -20 -26 -25 | -2 -8 -12 -14 -17 -20 -23 -25 | |

The string alone is close to an ideal sawtooth. The body holds back 8 to 10 dB from 1.6 to 5 kHz against the three (note levels fitted out, by third octaves), where a violin has its bridge hill. The
`WARMTH` lean is a part of that. Trial bodies, offline only: the same modes with the balance of the three (their median) bring the share of such notes on the D, A and E from 54% to 5%; 232 modes,
random plate modes some 45 Hz apart above 1.1 kHz with a loss factor of 0.02 to 0.04 and random signs, to 10%. Being judged by ear.

## A wooden body

The body is now `woodenBody.ts`, made by `scripts/body/wood.py`: 232 resonances for the violin, 341 for the cello, not 45. The user, on trials with everything else alike
(Corrente, bars 5-9): the 45 are "a trumpet"; the same 45 with the balance of real violins are still a trumpet; dense random plate modes sound like wood. So it is the
many uneven resonances, not the average.

- *Balance*, by third octaves: what turns the model's own bridge force into the long mf notes of the three recordings in `reference/`, each note's level fitted out; the median of the three. It replaces
  the warm lean (`WARMTH`) of `MEASURED_BODY`, which gives only the modes below 1.1 kHz now (cello: 440 Hz), and the bridge admittance.
- *Above*, plate modes some 45 Hz apart (cello: 17 Hz, and wider above 2.5 kHz), loss factor 0.035 to 0.053, strengths and signs at random. Nobody has measured those one by one, so this is a violin, not any
  one violin; `SEED` makes another. How far a harmonic sticks out from its two neighbours, dB, at 1.1 to 2.5 and 2.5 to 5.5 kHz: recordings 4.6 to 6.0 and 4.3 to 5.5; the 45 modes 4.7 and 3.9; these 5.4 and 5.8. With a loss factor of
  0.022, as the first trial had, 5.9 and 7.3: too spiky.
- *Each ear gets its own.* A violin's sound depends on the direction above some 1 kHz. Left is mid + side, right mid - side, with the side up to half the mid on average (a single resonance may go mostly to one side). Added up by a phone, that is just the mid.
- *It runs in the browser's `ConvolverNode`* (`dsp/body.ts`). The worklet sends the force on the bridge, at an output for each instrument, as they have different bodies and one can fade out under the other. The body's answer to a tap takes
  3 to 12 ms to work out (Node, cloud machine). No saturator any more: the limiter and `peakCatcher` do that. In Node, `BODY_OF` is the mid, resonance by resonance; the convolved mid is within -40 dB of it.
- *The tuner* listens to the strings, not the body, so a missing fundamental cannot mislead it.
- *`noteLevel`* knows the new body, so the planner evens out for it. There is less to even out: spread (sd) of the notes of the first octave of each string 3.5 to 1.9 dB on the violin, 2.2 to 1.8 on the cello. The
  highest notes no longer vanish: Var. 10 of the Caprice was 8 to 9 LU below the other pieces, and is now 1 to 2 below.
- *Against the recordings* (`npm run reference`, mf): violin 5.0 to 6.1 dB from each before, 2.8 to 3.8 now; they are 3.3 to 3.7 from each other. The cello 3.0 to 4.2 before, 2.5 to 5.2 now.

*Wrong notes* a run, before and after, 8 takes (Allegro assai and cello Allemande 16). The strings do the same as before; only the bow is planned differently:

| | before | after | | before | after |
|---|---|---|---|---|---|
| Corrente | 0.3 +- 0.3 | 0.5 +- 0.4 | cello Prelude | 0.8 +- 0.3 | 0.5 +- 0.3 |
| Allemanda | 0.1 +- 0.1 | 0 | cello Allemande | 0.3 +- 0.2 | 1.1 +- 0.2 |
| Giga | 0.8 +- 0.3 | 1.3 +- 0.3 | cello Courante | 0.3 +- 0.2 | 0 |
| Allegro assai | 1.1 +- 0.2 | 2.2 +- 0.4 | Caprice | 3.1 +- 0.7 | 2.6 +- 0.5 |
| La Folia | 4.4 +- 0.7 | 4.6 +- 0.5 | | | |

Open: the Allegro assai, scattered octaves in quick notes, and in the cello's Allemande the D4 that starts bar 2, 9 times in 16. Plucks on the open strings came out softer against the bow: some 3 dB on the three
lower strings of both, under 1 on the top one.

Not done: another room, on purpose, for now. The user still hears something of a trumpet, most in Var. 10; next are the bow's speed and distribution, and noise from the hair.

**A D that was always an accent.** The user heard one in bar 3 of the cello's Sarabande, whatever the bow did there: "It might be a particular difficulty with this D". It was. The fit corrected the strength
of each mode by itself until the third octave around it was right, and so could take one away altogether: the measured mode at 293.3 Hz, on D4's fundamental, went from 1.25 to 0.07. What was left of the note was
its 5th to 7th harmonics. On the cello neighbours are now corrected together (`TOGETHER` in `scripts/body/wood.py`, 0.2 octaves), which leaves that mode 0.97. The balance is as close to the recordings
(within 0.8 dB from 100 Hz to 4 kHz, 0.9 before), and the notes are as even (sd 2.2 dB from A2 to A4, 2.1 before). Wider (0.35, 0.6) it is up to 4 and 6 dB off near 1 kHz. The violin has the same flaw at 752 Hz (F#5), not
changed, as the user likes its sound.

## How the bow is drawn

What a violinist asked for after the wooden body: more bow, distributed as a player does; no accents that the music does not ask for. All of it is `draw` (`DRAW` in `recording/bowing.ts`), 1 by default,
and the elastic wrist (`wrist.ts`), which the user suggested as the one place for legato. Chosen by ear, step by step, mostly in both Allemandes.

- *Quick strokes get more speed and weight*, by (0.8 s / length) ** 0.4, but not those under 0.08 s, which never get up to speed. Separate quick notes were 1 to 2 dB weaker than slurred ones, and
  in recordings are level with them ("Too pure").
- *A single note after a slur wins its hair back* faster than the slur, with no weight for that speed and somewhat further from the bridge. Not on a cello, where the weight has to go with the speed: too light there, just such notes jumped an octave (Prélude 7.5 wrong a run for 0.8). Not more than some 1.3 times: a faster bow is a louder one, whatever its weight. At 1.9 times
  it was an accent (3.8 dB over the bow before in its first 0.1 s).
- *The hand holds one end of the bow* (`leverAt`; the user's idea). The same effort presses in proportion to 1 / the distance from the hand. So a down bow starts firm and fades and an up bow starts light and gathers,
  more the more bow it takes, without any rule for either. A player makes up for 0.7 of it (on a log scale), a baroque one for 0.35; those two are the only choices. It replaced hand-made numbers for up bows (lighter, slower to start, `gathers`),
  which gave 2 to 6 wrong notes a run on the cello.
- *Every turn left a hole in the sound*, and a bright rise out of it is what is heard as an attack, however soft the note. The hole, dB below the notes around it, 12 ms windows, median, and the steepest rise:

| | before | with the gentle start of an earlier try | now |
|---|---|---|---|
| Allemanda, up bows | 9.4 dB, 0.53 dB/ms | 13.2, 0.51 | 5.2, 0.34 |
| down bows | 8.8, 0.48 | | 4.4, 0.33 |
| cello Allemande, both | 4.9, 0.37 | | 2.5 to 2.9, 0.24 to 0.34 |

  So the bow slows for only 8 ms before it turns, is back at speed after 50 to 60, and bites less (`SAME_BITE` 1.3, `BITE` 1.5, `GENTLE` 0.8). A gentle start is still gentler in its bite, but no longer slow: it was the slowness that made the hole.
  (It was 12 ms when it was chosen by ear, but the shaping of strokes then read the speed only every 5 ms and hid most of it. Read exactly, 12 ms made the hole up to 0.5 dB deeper and the Allemanda 1.3 wrong notes a run for 0.4; 8 ms makes it 0.7 shallower, for 0.5.)
- *A beat is leant into* (`leanInto`). Its emphasis was a step in weight of up to 5.5 dB at the turn. Now a joined stroke starts with the speed and weight of the last one and has its own after 0.18 s. An accent in the score, a chord or a lifted stroke does not. On
  a cello, and on a string that is still, the weight leans in only as far as the speed does: with less they did not speak (cello Allemande 7 wrong notes a run for 0.3, Allemanda 5 for 1.3).
- *A lifted bow draws on while its weight comes off*, over 20 ms. The first try slowed the bow to let the note go; it stopped on the string and choked it ("too detached"). Over 70 ms the string slips to its octave (Giga 3.5 wrong notes a run for 1.5).

- *Pieces are turned down before the limiter* (`PIECE_LEVEL` in `engine.ts`). With this bow they are 3.5 dB louder, and the limiter flattened them: Allemanda, bars 1-8, loudness range 2.3 LU, for 2.7 before all this and 4.1 now, at
  the same -9 LUFS as before. The keys are as they were.

*Wrong notes* a run, 6 takes not used for choosing (Giga 18), before all this and now:

| | before | now | | before | now |
|---|---|---|---|---|---|
| Allemanda | 0.0 +- 0.0 | 0.3 +- 0.2 | cello Prélude | 0.8 +- 0.4 | 1.2 +- 0.2 |
| Corrente | 0.7 +- 0.3 | 0.2 +- 0.2 | Allemande | 0.5 +- 0.2 | 0.7 +- 0.2 |
| Sarabanda | 0.0 +- 0.0 | 0.8 +- 0.2 | Courante | 0.2 +- 0.2 | 0.3 +- 0.3 |
| Giga (18) | 1.6 +- 0.3 | 1.6 +- 0.3 | Sarabande | 0.2 +- 0.2 | 0.3 +- 0.2 |
| Allegro assai | 2.2 +- 0.7 | 1.3 +- 0.3 | Menuets | 0.5 +- 0.2 | 0.2 +- 0.2 |
| La Folia | 5.0 +- 0.4 | 5.3 +- 0.7 | Gigue | 0.0 +- 0.0 | 0.0 +- 0.0 |
| Caprice | 4.3 +- 0.8 | 2.5 +- 0.4 | God rest you merry | 0.0 +- 0.0 | 0.0 +- 0.0 |

In all that is 14.8 for 16.0. The Sarabanda is a little worse (A5 at bar 17 beat 1.75, 3 takes of 6), and so, by chance or not, are the cello Prélude (D3 at bar 28 beat 3.25, 4 of 6) and the Allemanda (D4 at bar 16 beat 2.75; over 12 other takes 0.5 +- 0.2 for 0.2 +- 0.1).
Loud music has its place on the bow (`place`), so the bow is lifted a few times more in La Folia and the Caprice, always in a rest or between variations.

### Where on the bow, and how much of it

The violinist looked at the Allemanda in the browser: "at the beginning we are still using a tiny amount of bow". The first four bars were all in the quarter nearest the heel, and the double D took 16% of the hair. They then described the bow
(`PLACES` in `recording/bowing.ts`): it balances at 1/3, for ordinary playing and what bounces; around 2/3 it is easily led and does not bounce, for legato sixteenths; near the point it is hard to keep up weight; at the heel it is for heavy attacks.
A stroke has its best place by its length, its loudness and its accent, a broad one hardly minds, and the plan finds the way. That alone gives the opening that they described, with no rule for it: the double D from 36 to 67%, sixteenths around 62%, and the slur back to 27%.

How much bow is in `FULL`. What was learnt, mostly from the violinist:

- *Slurs and separate notes at about one speed.* With the extra bow by length alone, slurs of three in the Allemanda went at 17 cm/s and separate notes at 27, and were 2.4 dB quieter; at one speed they are within 0.5 dB, on the cello too.
  So the power of a quick stroke is 0.1 now, not 0.4.
- *One speed for notes that are to be equally loud*, that is. With the same cap for all, p to f shrank from 7 dB to 3, and the stress of the beats and the evening out of the line were gone. In proportion to what is asked, it is 6 dB.
- *Weight does not simply follow speed.* It was tried: "I think we should often be lightening at higher speed, and moving away from the bridge". The least weight goes with speed / distance squared, the loudness with speed / distance. So the bow goes out by speed ** 0.8, up to 1.35 times, and the
  weight is what that asks for, as far as the bow does get out: two strings, a short string and a cello's quick notes keep it in (`placeContact`). While that was overlooked, the cello seemed to need 1.3 times the violin's weight; now both have the same `press`. With less than that, the notes whose weight * distance ** 2 / speed was in the lowest 7% jumped an octave. How fast it can go out is still up to `contact.ts`.
- *Not in loud strokes.* La Folia's fast variations had 7 wrong notes for 3 when they went out as well.
- *Hair is spared before the bow is lifted.* With a fixed amount, La Folia had ten lifts outside rests for two.
- *In tune.* The violinist heard the unison Ds that open the Allemanda go out: 7 cents apart, 7 and 13 sharp, for 0 before. Three things:
  - `ORDINARY_AMP2` (`instrument.ts`), the swing at which a string sounds its written pitch, was that of the keys' stroke, 0.32. Just above it a string goes sharp steeply, each by its own amount, and all the pieces were now there. It is the bow of the pieces' double stops now, 0.55.
  - Two strings leave the bow no room to go out, so it stayed heavy, at 3 to 4.5 for 1 to 2, and pressed that hard a string swings two or three times as widely as `helmholtzAmp2` says. A double stop has 0.65 of the weight now (`paired`). At full weight that first D was 9 dB louder than the notes after it, now 5.4, and 0.1 on main; "strong, musically speaking", is what the violinist wants there.
  - `placeByEar` went by the speed at the start of a stroke. It listens to the whole note now, with the speed as `letGo` shapes it.
  Pairs over 5 cents from pure, main, before this and now: Sarabanda 0, 13 and 0%, cello Sarabande 0, 17 and 4%. Single notes on the cello, 6 cents sharp for a while, are at 2.6 for 0.5 on main. The keys bend a string less than they did.
- The ten notes under one bow in bar 5 of the Sarabanda have no hair to spare, and the downbeat after them is 7 dB louder, for 5 before. "Rare for violinists to actually do that."

Pieces are 3 to 6 dB louder with it, so `PIECE_LEVEL` is 0.3. (Clips made in Node went through the safety saturation of `BodyOutput`, which the app does not use for its sound; louder playing was heard there as "a raspy distortion on about 1/3 of the notes".)

*Wrong notes* a run, 6 takes (the Giga had 18 before), before this and now:

| | before | now | | before | now |
|---|---|---|---|---|---|
| Allemanda | 0.3 | 0.5 | cello Prélude | 1.2 | 1.0 |
| Corrente | 0.2 | 0.2 | Allemande | 0.7 | 1.0 |
| Sarabanda | 0.8 | 0.3 | Courante | 0.3 | 3.5 |
| Giga | 1.6 | 1.8 | Sarabande | 0.3 | 0.0 |
| Allegro assai | 1.3 | 1.5 | Menuets | 0.2 | 0.8 |
| La Folia | 5.3 | 7.8 | Gigue | 0.0 | 0.2 |
| Caprice | 2.5 | 2.8 | God rest you merry | 0.0 | 0.0 |

In all 21.5 for 14.8: without La Folia and the cello Courante 10.2 for 9.1, which is within the scatter. In the Courante the A2 at bar 11 beat 3 (6 takes of 6) and the G2s of bar 37 scratch: 0.12 s long, under a heavy bow that has hardly begun to move. A lighter cello (`press` 1.05) had 1.0 there,
but more in the Menuets, and notes that spoke less cleanly. La Folia lifts the bow 52 times for 19, 9 of them outside rests.

### How a cello's notes start

"I think the cello needs better bow control (attack + decay, or acceleration)." On the Sarabande's first D4 four things came together at once: the heel (`LEVER`), the bite of a stroke from the air, a bow that
lands already moving, and the weight of a downbeat. It was at 1.8 times the weight of its neighbours within 20 ms. On the cello the hand now evens out more of the lever (0.85), the bow lands at half the speed
(`LANDING`), a note from the air has no bite, and a long one gathers speed once it speaks (`SINKS_IN` in `recording/bowing.ts`, `GATHERS` in `wrist.ts`). Accents, chords and double stops keep theirs. The violin is as it was.

Wrong notes a run in the Suite, 4 takes, before and after (with the corrected body): Prélude 1.8 and 1.0, Allemande 0.8 and 0.3, Courante 4.8 and 0.5, Sarabande none, Menuets 1.8 and 1.5, Gigue 0.3 and 1.3 (+- 0.3 to 0.9
each); together 9.5 and 4.6.

**Blurting downbeats.** The D was still 4 dB above the piece's typical note, and others up to 10. A cellist: they play that D very lightly and are careful with it. The planner did know that it blooms, and took 1 dB off, but the swell put 4 on: 2.4 times the weight, a third
nearer the bridge. And at bars 7 and 11 the swell and the strong beat multiplied. So on the cello (`REIN`) a blooming note is also played further out, with less weight and hair, and of what is more than a downbeat at mf a fifth is left (in doublings).
Against the typical note: bar 3 from 3.9 to 1.4 dB, bar 7 from 8.4 and 8.6 to 4.2 and 6.0, bar 11 from 9.6 to 3.2; third beats -3.1 and -3.3. "They're much better." *Louder with more speed and less weight* (1.5 and 2.2 for twice, not 1.25 and 3.2) made hardly any difference.

- *More of it* does not help. With 0.6 to 0.75 of gathering and less weight than usual at first the D became "a sudden swell", and in the Menuets 4 notes a run were wrong. The rest was the body: see "A D that was always an accent".
- *Flatter hair*, asked for next, needed a better model of it: see "The width of the hair".

## Sympathetic strings: the coupled bridge (added later than the notes below)

All four strings now run continuously as full waveguides terminated on ONE
bridge junction (`src/audio/dsp/ViolinSim.ts`); the worklet hosts the whole
instrument and `selectString` just moves the bow/finger. Design notes:

- **Two-way, physically derived coupling.** With velocity waves and Z = 1
  per string, a bridge of admittance Y_B gives v_B = Γ·Σv_k⁺ and reflections
  v_k⁻ = v_B − v_k⁺. Each string keeps its own termination filter (the
  (1−H_k) shortfall per bounce IS the energy the bridge takes), and the
  junction adds the cross-transmission γ·Σ_{j≠k} H_j(v_j⁺). γ = 0.0015:
  the receiving string's Q amplifies an on-coincidence drive by
  1/(1−ρ) ≈ 130–160, so the unison halo lands ~13% of the played note
  (−17.5 dB) — and the coupled loop-gain penalty, (N−1)·γ, keeps the system
  comfortably passive.
- **Pure-fifth tuning** (instrument.ts): open strings at exact 3:2 fifths from
  A440. In 12-EDO every cross-string coincidence is ~2 cents off — outside
  the receiving mode's half-power bandwidth (≈1/Q ≈ 7–10 cents), so
  coincidences beat instead of blooming. Pure fifths make them exact.
- **Tension-modulation reference = ordinario** (StringSim.delayTargets). The
  geometric (stretching) nonlinearity raises pitch with vibration amplitude,
  but a real string is ALWAYS vibrating when its pitch is heard: a violinist
  tunes the open string while bowing it ordinario, so the string's nominal f0
  is BY DEFINITION the pitch it sounds under an ordinary bow, not its (never-
  heard) zero-amplitude rest pitch. The detune must therefore be referenced to
  the ordinary-playing amplitude. Measured bridge-wave amp² (StringSim
  .amplitude()², app default speed/force) is ~0.20–0.25 across the four strings
  at ordinario, reaching ~0.4–1.0 driven hard. The knee was previously 0.1 —
  below every string's ordinary level — so every bowed note carried detune: a
  few cents to ~+9c sharp of nominal, worst on the low strings (an open A tuned
  to 440 sounded ~441 under an ordinary bow). The reference is now PER STRING
  (`StringSpec.nlAmp2Ref` in instrument.ts, each set to its measured ordinario amp²:
  G 0.21, D 0.25, A 0.23, E 0.23; span NL_AMP2_SPAN 0.2, gain NL_AMP2_GAIN 0.165
  — same window width/scale as before, just re-anchored). So an ordinary bow
  reads exactly f0 and only louder-than-ordinario amplitude sharpens — a hard
  sul-tasto stroke, whose amp² exceeds the string's ordinario reference, still
  pulls sharp to the ceiling (nl × 0.033), the real effect this models, and
  audibly chokes the sympathy as it detunes. Per-string (not one global knee) is
  what lets the fix hold both ends: a single knee high enough to neutralise
  ordinario on the A/D/E (~0.23–0.25) also sat at the low G's louder strokes
  (~0.24), cancelling the sul-tasto sharpening there; referencing each string to
  its OWN ordinario separates the two. The reference defaults to the historical
  knee (NL_AMP2_REF_DEFAULT = 0.1) when a spec omits it, so the bare-spec unit
  tests keep the original curve byte-for-byte — only the four real strings move.
  (An intrinsic ~1–2c flat baseline remains at all amplitudes from the bridge/
  stiffness dispersion — present with the nonlinearity disabled entirely — and
  is unrelated to this amplitude-referencing; it is consistent across strings so
  the pure-fifth partial coincidences stay aligned.)
- **Relative string tension** (`StringSpec.tension`, one global `STRING_TENSION`
  in instrument.ts). The geometric drift coefficient is ~EA/T₀ (axial stiffness over
  rest tension), so a tighter string drifts less: the effective nonlinearity is
  `nonlinearity / tension`, and since the cents of drift are ~linear in that
  coefficient, tension scales the whole drift as 1/tension (tension = 2 halves
  it). It does NOT touch f0 — the string stays tuned; physically a higher-
  tension string at the same pitch is a heavier one — only the amplitude-
  dependent sharpening. The set ships at tension 2 because modern strings hold
  pitch well: measured open-string drift under an ordinary bow stays at the
  dispersion baseline (~−2 to +0.5c) and even a hard, fast détaché drifts little
  (A +1.6c, D +3.1c), while the low G — keeping the largest base nonlinearity —
  still bends audibly under an intense, fast sul-tasto stroke (~+9–10c at pos
  0.72, where the bridge-wave amp² driving the detune actually runs high). One
  global knob, not per-string: raise it for a stabler modern set, lower toward 1
  for a gutty, floppier one. tension defaults to 1 (the reference) when a spec
  omits it, so the bare-spec unit tests are unchanged. NB the effect keys off
  bridge-wave amp², which is high at normal/ponticello and hard/fast strokes but
  LOW at gentle extreme sul tasto — so the residual bend concentrates in loud,
  fast playing rather than tracking bow position per se (whether a displacement/
  elongation drive would change that was investigated — see the next bullet).
- **Tension also sets how loudly a pluck speaks** (`PLUCK_TENSION_TILT` in
  StringSim). A pluck is a *displacement*-controlled gesture — the player hooks
  the string, carries it aside, lets go — and the bridge force that results is
  the tension resolved through the bend angle, F ~ T·y₀/(L·β(1−β)): amplitude ∝
  tension, exponent 1, the physical law. Bowing takes no such term; its force
  comes from bow weight and the friction curve, not from how far the string is
  displaced. This is why raising the set to tension 2 first left the plucks
  sounding thin — the strings got tighter while their plucks kept delivering
  the slack-string force. Since the pluck became a proper displacement release
  (below) this is no longer an assertion bolted onto the excitation: the
  velocity waves loaded into the delay lines are pure kinematics, and the model
  turns them into bridge force through the string's impedance, which is where
  the tension lives. The term states explicitly what the waveguide would say
  anyway if Z were not normalised to 1.
- **Plucks are a released initial condition, not an injected signal**
  (`StringSim.pluck`). A plucked string starts as a triangle — straight from
  each termination to the fingertip — held at rest and let go. d'Alembert
  splits that shape into two half-amplitude travelling waves, and in the
  velocity variables the waveguide carries, v± = ∓(c/2)·∂y/∂x — so each
  straight leg becomes a *constant block* of velocity wave: −g on the nut side
  and +g on the bridge side going one way, the exact negative going the other.
  The two cancel everywhere at t = 0 (displaced but stationary, which is what
  "held" means) and the note grows as they separate. `pluck()` writes those
  blocks into the six delay lines through `DelayLine.addAt` and returns;
  nothing is injected afterwards. It also snaps the segment delays to their
  targets first — they normally glide over 4 ms so the bow doesn't zipper, but
  a pluck happens at a definite place, and loading a shape into lines still
  travelling toward their lengths would stretch it out from under itself.

  What this buys, all of it falling out rather than being modelled: the
  contact-point comb is exact (plucked dead centre the whole even series
  vanishes; at a quarter, every fourth partial — mode n goes as sin(nπβ), and
  the unit tests assert it), the 1/(β(1−β)) loudness law is emergent, and the
  spectrum is the real 1/n² plucked series instead of whatever an injected
  pulse shape happened to have.

  It replaced a raised-cosine *force* pulse whose duration stood in for the
  implement's hardness — which was the bug behind a pizz that sounded, in the
  end, like a sine with reverb on it. Duration is bandwidth: a Hann pulse
  spanning k periods is a lowpass with its first null at (2/k)·f₀, so the soft
  setting (k = 1.5) put the first null at 1.33·f₀ — *below the second
  harmonic*. It nulled the entire even series exactly, left the odd partials
  33 dB down, and threw away 15 dB of fundamental drive as well. Measured: the
  pizz's spectral centroid was 245 Hz on the G against the pick's 816 and a
  bowed note's 1085, i.e. four times darker than a bowed note when a real pizz
  should be *brighter* at the attack. Neither the body filter nor the decay was
  implicated — sweeping `bodyMix` 0.75 → 0 moved the centroid only 245 → 219 Hz.
  The "wet" quality was simply what a note with no onset transient and no upper
  partials sounds like.

  The implement is now a LENGTH: `contactWidth`, the span over which the string
  leaves it, as a fraction of the vibrating length, rounding the corner of the
  released triangle. That is the physically right knob — and a safe one, since
  its first null lies at harmonic 2/width and a width cannot exceed the whole
  string, so the fundamental is structurally out of reach where the old pulse's
  null walked straight past it. `PICK_CONTACT`/`PIZZ_CONTACT` and
  `PICK_HOOK`/`PIZZ_HOOK` in player/player.ts set the pair. Honest caveat:
  0.16 for the fingertip is well above a real fingertip's ~8 mm contact patch,
  which on its own would leave pizz and pick nearly indistinguishable — the
  truthful reading of the physics being that a real pizzicato is a bright
  sound. It is a lumped effective width standing in for the flesh deforming as
  the string peels off it *and* for the finger damping the string as it leaves;
  modelling that damping separately would let the width drop back toward the
  geometric one.

  Net at default Pressure, A-weighted, against the force-pulse build: pizz
  +2.3 to +6.7 dB and its centroid 599–911 Hz where it had been 245–708, with
  pick held at the level it already had (−0.4 to −2.5 dB) — pizz now sits
  ~2.5 dB under pick instead of ~12. Plucked pitch stays within 1.6 c at every
  Pressure and string bar the hardest possible plectrum stroke on the open G
  (+5.5 c, the tension-modulation drift doing its job). Peaks run 0.40–0.68
  against a 0.72 saturation ceiling; a released triangle plucked near the
  bridge has a genuinely high crest factor (a short steep kick), so the attack
  compresses a little more than the old pulse did.
- **Why the drive stays bridge-wave amp² (elongation drive investigated, not
  adopted).** The geometric tension increase is ∝ the string elongation
  ∫½(∂y/∂x)² dx, so it is tempting to drive the detune from a slope/elongation
  proxy rather than the bridge-wave amplitude — the hope being that intense sul
  tasto (large excursion) would then sharpen more than a loud near-bridge
  détaché, tracking bow position. It does not, and the reason is measurable. The
  exact elongation was computed straight from the waveguide state: at any cross-
  section the transverse slope is carried by the force wave (v⁺−v⁻), and v⁺, v⁻
  at one physical point share the same delay index, so Σ(v⁺−v⁻)² over the integer
  taps of all three segments is the true instantaneous ∫(∂y/∂x)² dx (its kinetic
  partner is Σ(v⁺+v⁻)²). Two findings killed the swap:
  (1) *amp² already IS an elongation drive.* Over a 30 ms envelope, bridge-wave
  amp² is proportional to the exact spatial elongation with a per-string constant
  that barely moves across bow position, speed and force — measured amp²/energy
  ≈ 0.025 (G), 0.037 (D), 0.056 (A), 0.083 (E) at every stroke tested (ordinario,
  hard/fast détaché, intense and gentle sul tasto, sul pont). In steady state a
  linearly-lossy waveguide stores energy ∝ the power it radiates at the bridge ∝
  bridge-wave², so this is expected, not a coincidence. Swapping the drive for a
  slope/energy proxy therefore rescales it by a per-string constant and changes
  nothing about the position dependence.
  (2) *Sul tasto genuinely elongates LESS, so the premise is wrong for this (and
  the real) model.* Elongation is an energy-like quantity, dominated by how much
  the stroke drives the string, not by where. On the G at matched speed/force a
  near-bridge stroke stores more energy (hence more elongation) than a sul-tasto
  one; an *intense* fast sul-tasto stroke reaches only ~2.6× the ordinario
  elongation (exact ∫ 9.4 vs 3.7) while a hard/fast détaché reaches ~8.7× (31.9)
  and a loud sul pont ~4.5× (16.6). amp² tracks all of these faithfully. So the
  model already sharpens intense sul tasto — modestly, in proportion to its
  genuinely modest elongation — and correctly sharpens a loud détaché more. The
  one quantity that *does* carry independent position information, the elongation
  fraction of the energy (PE vs KE partition), is dominated by which capture
  regime each stroke lands in — it scatters non-monotonically with position and
  is not a robust, cheap drive. A leaky-integrator displacement estimate was also
  tried and was too DC-drifty/poorly-scaled. Conclusion: the bridge-wave amp²
  drive is kept; there is no cheap slope/elongation proxy that makes the bend
  track bow position without being fragile, because in this model the bend
  *should* track loudness, which amp² already does.
- **Measurement method** (mirrors the attack-tuning method below): drive
  ViolinSim in Node, ramped attack, read each string's 30 ms bridge-wave
  envelope (`StringSim.amplitude()`) during the stroke and again ~0.3 s after
  bow-off. Levels at γ=0.0015: stopped-E5-on-A unison rings the open E at
  ~20× the semitone-detuned control (both during and after); a plucked open A
  rings the D (shared 880 Hz partial) at ~17× the G's level.
  `test/violinsim.test.ts` pins these (loosely). Earlier versions of these notes
  gave 4.5–5× for the unison and blamed a broadband bow-noise floor on the idle
  strings; that floor was a steady offset — see the next bullet.
- **The amplitude tracker ignores the steady bend.** A bow pulls the string to
  one side as well as shaking it, and that static bend is a DC offset in the
  velocity waves. DC is just another resonance of the loop (two inverting ends,
  gain ~0.993 per round trip), so it builds up, crosses the bridge through γ
  into the idle strings, and takes 0.25 s (E) to 0.77 s (G) to fade after
  bow-off. It flips sign with the bow, grows with force (idle E: 0.0028, 0.0047,
  0.0081 at force 0.2, 0.4, 0.8, while the vibration stays at 0.0009), and is
  zero on the idle strings if the cross-string path alone is DC-blocked. The
  output blocks it, but `amplitude()` used to count it. Bridge wave beside a
  bowed D#5 on the A (pos 0.88, force 0.4, speed 0.15):

  | string | DC | vibration (RMS) | `amplitude()` before -> after |
  |--------|----|-----------------|-------------------------------|
  | G | -0.0036 | 0.0003 | 0.0036 -> 0.0003 |
  | D | -0.0042 | 0.0004 | 0.0043 -> 0.0004 |
  | A (played) | 0.026 | 0.241 | 0.242 -> 0.241 |
  | E | -0.0047 | 0.0009 | 0.0048 -> 0.0009 |

  The tracker now measures variance about its own 30 ms running mean. The
  waveguide is untouched: on the played string the bend is real, and removing it
  there would change what the friction curve sees. Tension modulation barely
  notices (at ordinario amp² drops by 0.0005–0.0012 and the detune by at most
  0.04 c; at most 0.13 c on any stroke tried), so `nlAmp2Ref` stands. Across 864
  attacks the same regime was captured in all but one. The visible change is the
  idle-string shimmer (SYMP_* in scene.ts): hard strokes no longer light
  neighbours that are not ringing (up to 27% of full bloom before, 0 now), and
  true resonances keep most of theirs (E5 unison 56% -> 53%; the largest drop is
  69% -> 51%, on the open A beside the hardest open E stroke).
- **The finger left behind by a crossing.** `selectString` used to whisk the
  finger off the string being left, which put the stopped note's energy into the
  open string: it rang on, at the wrong pitch, under the next note. A violinist
  leaves the finger down but stops pressing, so it now relaxes from pressure 0.6
  to 0.1 over 0.35 s (`FINGER_RELAX_*`), then is gone. A slack finger soaks up
  the string's motion (most at rf of about 1/tan(pi x) for a stop at fraction x,
  so ~3-6 low on the string), so the old note fades under it. The second
  polarisation needs nothing of its own, as it uses the same finger. Open pitch
  on the string left, relative to the stopped note (0.4 s keyboard stroke, 0.2 s
  window starting 0.15 s / 0.45 s after the crossing):

  | string | stop | before | after |
  |---|---|---|---|
  | G | 1 semitone | -6 / -10 | -41 / -63 |
  | G | 2 semitones | -10 / -14 | -73 / -121 |
  | D | 2 semitones | -14 / -20 | -95 / -137 |
  | A | 2 semitones | -23 / -33 | -124 / -147 |
  | E | 2 semitones | -38 / -53 | -162 / -163 |

  - *Alternatives tried.* A: firmly down for 0.2 s, then eased off over 0.15 s.
    B: eased off at once over 0.15 s. A rang on beside the new note and B cut the
    old one short. All of the string's vibration 50 / 100 / 150 / 250 ms after a
    crossing from a G stopped 2 semitones up: A -3 / -4 / -6 / -27 dB, B -21 /
    -43 / -52 / -64, this one -8 / -16 / -28 / -66.
  - *When it lifts.* Only by itself, or when the hand returns to that string,
    whose finger controls then apply at once. Lifting on the played string (Esc,
    0, a flick) is unchanged and still lets it sound open. Changing string and
    lifting in one go (the G/D/A/E buttons, a tap above the nut) plays the new
    string open while the finger on the old one relaxes, as in any crossing. 0.35 s
    is too short to need a control, or to be drawn. A pluck swipe that starts on
    another string while a stop is held touches that string in passing, so it is
    damped for that long too.
  - *Sympathy.* While it is down that string cannot answer at its open pitch.
    Playing E5 on the A after leaving a stopped E, the open E is down to 3 dB
    under its usual bloom at 0.5 s and level with it by 0.7 s.
  - *Attacks.* The recording test's Allemanda (branch claude/bach-recording, 541
    judged notes, seeds 1-4) has 36 wrong notes in all before, 32 with this, 33
    with A and 48 with B. The cost is in slurring back to a string within 0.6 s
    at full bow speed: 280 of 576 such returns caught before, 297 with A, 223
    with this. A full-speed bow arriving on a quiet string is unreliable anyway
    (34 of 96 on a string never played), and any ring left on it helps.
- **Not modelled yet:** fingers held down on the unplayed strings (beyond the
  moment above, a latched finger only stops the played string), and the bridge
  junction still reflects each string through its own filter rather than one true bridge
  admittance — a shared Y_B(ω) with the body's input impedance would be the
  next step toward wolf-note territory. (Tried since, behind an option that is
  off by default: see "Coupling the strings to it" under "Measured body".)

## Two-stage pluck decay: the second polarisation (added later than the notes below)

A string moves two ways: along the bow, and toward the instrument. The bridge
rocks easily the first way (that is how it drives the body) and hardly yields
the second, so the two die at different rates, and a pluck at an angle sounds
as a prompt note plus a quieter, longer aftersound. `SecondPolarisation.ts` adds
the second direction; `PLUCK_POLARISATION` in instrument.ts sets the amount (ships at
1; 0 restores the single-direction string exactly).

- **What was missing.** Each partial used to have one rate: open-G fundamental
  1.37/s at 0.15-0.8 s and 1.39/s at 2.5-4 s. The reference plot (virtu.is,
  "Simulated violin", read off by eye) has pairs, ~0.5 and ~1.2/s there. So our
  existing direction already matched the FAST member; the slow one was absent.
  That article shows the pairs but not how its two directions are modelled, so
  the design below is ours, not a port. The papers it cites (Mansour, Woodhouse
  & Scavone; Desvages & Bilbao) were not read for this.
- **Design.** In the bridge's principal axes its two-direction reflection
  matrix is diagonal, so the "coupled" pair is two independent lines and all
  the coupling is in how the pluck resolves onto them (cos/sin of its angle). Taking the bowing direction as one axis means a bow cannot
  start the other. The second line shares length, dispersion, finger and
  tension modulation, but takes 0.1 of the broadband bridge loss and half the
  lowpass coefficient, and drives the body at 0.3 (~sqrt(0.1)). It is passive by
  construction: every reflection <= 1, and no wave passes between the lines
  (they share only the tension modulation, which sums both amplitudes).
- **Rates now** (slow/fast per partial, 1/s, from the two lines' own bridge
  waves; the fast column is the old model):

  | open string | n=1 | n=2 | n=3 | n=4 |
  |---|---|---|---|---|
  | G | 0.71/1.39 | 0.87/1.69 | 1.13/2.15 | 1.50/2.90 |
  | D | 1.17/2.07 | 1.76/2.65 | 2.75/3.77 | 4.12/5.31 |
  | A | 2.01/3.37 | 3.65/5.07 | 6.39/8.04 | 10.2/12.2 |
  | E | 3.97/5.99 | 9.36/12.0 | 18.3/22.1 | 30.8/36.2 |

  The slow G cannot reach 0.5: the nut (0.997) alone costs 0.59/s, and it is
  shared with bowing, so it was left alone.
- **What it does to the note** (pizz at 45 degrees, whole instrument, A-weighted level re the
  peak, before -> after):

  | note | to -20 dB | to -40 dB | to -60 dB | level at 2 s |
  |---|---|---|---|---|
  | open G | 1.18 -> 1.43 s | 2.60 -> 3.50 s | 4.13 -> >6 s | -32 -> -26 dB |
  | open D | 0.88 -> 1.00 s | 1.93 -> 2.40 s | 3.03 -> 4.15 s | -42 -> -35 dB |
  | open A | 0.63 -> 0.70 s | 1.30 -> 1.60 s | 1.98 -> 2.63 s | -61 -> -48 dB |
  | open E | 0.35 -> 0.40 s | 0.73 -> 0.85 s | 1.13 -> 1.38 s | inaudible |
  | G stopped at 5/4 | 0.60 -> 0.68 s | 1.23 -> 1.40 s | 1.88 -> 2.20 s | -64 -> -55 dB |
  | A stopped at 3/2 | 0.23 -> 0.23 s | 0.35 -> 0.38 s | 0.80 -> 0.78 s | inaudible |

  A real change on the open low strings, small on the E, and nil on high
  stopped notes, where the finger's own loss is the same in both directions.
  Peak level drops ~0.6 dB. These are measurements; nobody has judged it by ear.
- **Bowing.** From silence, output is sample-for-sample identical at amounts 0
  and 1 (same noise seed). Bowing into a string still ringing from a pluck is
  NOT identical: the main direction holds 3 dB less, because the pull is split.
  120 strokes at random ring phases, correct capture off -> on: G 91 -> 117 and
  D/A/E 119 -> 119 with a 150 ms ramp; G 86 -> 77, D 97 -> 97, A 109 -> 99,
  E 110 -> 107 with a 60 ms one. The "on" counts equal, exactly, those of the
  old model plucked 3 dB softer, so the second line itself never reaches the
  bow. A bow landing clamps the aftersound (0.85 per bounce).
- **Cost.** The second line sleeps until plucked and again ~90 dB down (awake
  11.5 s on the open G, 1.9 s on the E), so bowing pays nothing measurable.
  Node on a cloud machine, % of realtime, whole ViolinSim, medians of 5 runs
  with ~+-15% scatter: four strings ringing 1.6 before; 1.9 with one string
  plucked, 3.5 (range 2.8-3.8) with all four, i.e. about double at worst.
  Not measured on a phone.
- **Dead end: detuning the pair.** Real pairs are split slightly, but here any
  useful split is heard as beating: 0.5 cents buys nothing, 1.5 cents makes the
  G's third partial dip and refill by 26 dB and SHORTENS the first 20 dB of
  decay, 4 cents beats on every partial. The pair is therefore tuned to unison.
- **Dead end: a gain-only difference.** Keeping the bridge filter identical
  splits every partial by the same few tenths per second: less aftersound, and
  almost none on stopped notes. Halving the lowpass coefficient helps, provided
  its shorter phase delay is given back to the line; what mismatch remains is
  far slower than the decay (0.0 dB envelope rise on every partial measured).
  Quartering it gains little more. Body gain 0.5 gave a longer tail but a pluck
  1 dB hotter.
- **Stops on open-string nodes** (see "Firm stops on open-string nodes"). The
  lower-loss line made that lingering partial worse: on G stopped at 5/4 the 4th
  partial at 2 s was -46 dB, level with the fundamental. The second line
  therefore takes the same `FLESH_LOSS` behind a firm finger: now -70, 24 dB
  below the fundamental, in line with the neighbouring partials.
- **The other strings** hear the second direction through the same 0.3 as the
  body. Without that a 45 degree pluck woke them exactly 3 dB less, which was the
  model overstating it: the split is real, a bridge deaf to one direction is
  not. It is one-way (they never drive the second line), so it adds no feedback
  loop. (The bowing counts and CPU figures here predate it.)
- **The angle is the player's** (`src/player/pluck.ts`). The contact point is set
  where the grab lands; the pull from there gives the bend (its length) and the
  angle (its slope), 15 degrees for a level pull to 65 for one straight along
  the string, linear and with no dead zone. Not 0, because a real pluck is
  rarely level; not 90, where the note would all but vanish. The two ends and
  the keyboard's fixed angles (pick 15, pizz 45) are choices, not measurements.
  Pizz, fundamental against the old single-direction model, dB:

  | string, angle | peak | 0.2 s | 1 s | 2 s | 3 s | other strings at 0.5 s |
  |---|---|---|---|---|---|---|
  | G, 15 | +0.3 | +0.4 | +1.0 | +2.1 | +3.9 | D +0.6, A +0.6 |
  | G, 30 | +0.1 | +0.3 | +1.3 | +3.2 | +6.1 | D +0.6, A +0.6 |
  | G, 45 | -0.5 | -0.5 | +1.0 | +3.7 | +7.4 | D -0.1, A -0.1 |
  | G, 65 | -2.4 | -2.7 | -0.4 | +3.4 | +8.0 | D -2.1, A -2.0 |
  | A, 15 | +0.3 | +0.6 | +2.0 | +6.6 | +14.8 | D +0.7, E +0.9 |
  | A, 45 | -0.6 | -0.1 | +3.7 | +11.8 | +22.3 | D +0.3, E +0.8 |
  | A, 65 | -2.7 | -2.2 | +3.4 | +13.1 | +24.2 | D -1.5, E -0.6 |

  Pitch moves by at most 0.02 cents on partials 1-3. The ringing of the others
  also lasts longer, being fed by the aftersound.
- **Not modelled:** the other strings do not drive the second direction.

Working notes from tuning the keyboard-stroke attack (PR #12), kept here
because the measurements and the option space outlive that PR. The core
question: why does this model need a slower, more choreographed attack than
a real violin, and what would make it as responsive as the real thing?

## Cello (added later than the notes below)

The cello is the same model with other data: `CELLO_STRINGS` in `src/instrument.ts`,
`CELLO_BODY` in `bodyModes.ts`. `ViolinSim` and the player do not know which they have. All
numbers here are at 48 kHz, keyboard strokes unless noted, on open strings and stops 2, 5, 7
and 12 semitones up.

- *Body.* No open measurement of a cello's bridge was found (searched December 2026), so the
  measured violin's modes are all lowered by one factor, 2.57. That puts the air mode at
  104 Hz, where Bynum & Rossing found it by holography ("Holographic studies of cello
  vibrations", Institute of Acoustics; read as a search excerpt only). The violin's main wood
  modes land at 171 and 212 Hz. It is a guess in the details: a real cello is not a scaled
  violin, its ribs are deeper and its bridge taller. A fitted admittance should replace it.
  The gain is 1.4 times the violin's.
- *Loss and darkness act once per period.* A cello's periods are three times as long, so the
  violin's values would ring three times as long and too brightly. With 1–1.6 for `loss`,
  open plucks fall 40 dB in 3.4 (A) to 7.9 s (C), the violin's in 1.0 to 3.4 s.
- *A heavier bow* (`bowWeight` 1.3; now 1.8 to 3, see "What makes one string unlike another"). With the violin's, the open C had a bad patch exactly at
  the default pressure: over 12 noise seeds it caught the fundamental 3 times at 0.45, but
  12 times at 0.35 and at 0.55. More darkness, loss, torsion or thermal softening
  helped only partly. At 1.3 it is 12 of 12, and all strings and stops lock at the
  default setting (140 of 140 readings). A cello bow does weigh about 80 g to a violin's 60.
  The bad patch has moved, not gone: with a bow a third faster than the default, the open C
  catches 6 times in 12.
- *Crossings and double stops* needed nothing: at the default speed 189 of 192 crossings
  catch the new note (violin 192), and all double stops.
- *Tuner.* The open C is 65.2 Hz, so `detectPitch` now looks down to 60 Hz, not 70.
- *Not done.* `bodyCoupling` (experimental, off) still has the violin's admittance and string
  impedances. `FINGER_RADIUS` is the violin's share of the string, on a cello about
  twice a real fingertip; it is not heard, as every aim allows for it. The pieces and their
  planner are for the violin alone.

## The curve of the bridge: drawn, not played

The bow used to be drawn level on every string. A violinist expected it to "move a few degrees", and nothing
in the code knew that the bridge is curved. `src/bridge.ts` does now, for the picture only: plans and sound are as they were.

**The geometry.** Evenly spaced strings on an arc. Violin: radius 42 mm, makers' usual template (41 to 42 in various tables), 34 mm from G to E.
Cello: 70 and 47 mm. The spreads and the cello's radius, which is its fingerboard's, are from
[Hans Jóhannsson's tables](https://www.hansjohannsson.com/resources/mescello.html). So the bow rolls 15.9 degrees from one string to the next on a
violin and 13.1 on a cello. Motion capture of a violinist has 18 from G-D to D-A and 17 on to A-E
([Schoonderwaldt 2010](https://viennatalk.mdw.ac.at/papers/Pap_01_11_Schoonderwaldt.pdf), figs 2 and 3). A double stop is halfway between its
strings. Left out: a real bridge is some 4 degrees lower on the side of the highest string.

**The picture** (`TILT` in `src/scene/scene.ts`). A violin is seen by its player, whose eye is over the bridge, 15 degrees from straight above the strings. A cello is seen by a listener straight in front: held, it leans back to some 75 degrees to the
ground, which is the same 15. So the bridge stands up with its curve showing, and the bow slants on screen as it rolls, by 8 degrees on the violin's outer strings at the usual contact point and 6 on the cello's, though it stays square to them. The violin's stick leans 30 degrees over to the fingerboard, by eye: upright it would nearly hide the hair. (The cello's: see below.)
The pointer is mapped to the plane of the strings by the camera's own projection. In a piece the bow is halfway as the new string takes over, in 0.12 s in all; in quick notes it does not go all the way, as in the motion capture. By hand it can only follow.
The strings themselves are still in one plane.

*On the way there.* (1) The violin from straight above, its bridge from above and behind, as before, and the bow slanting like the bridge: "it looks a bit like the angle is changing with respect to the string". (2) All from straight above, the
roll only as perspective, the nearer end larger: but the bow is drawn from the side, with its frog and head. (3) 45 degrees, which makes the fingerboard a quarter shorter; 15 was the violinist's choice. With the eye over the middle of the violin the
bridge is then seen edge-on; over the bridge it is not.

**What the sound leaves out.** Geometry and plans only, and isolated slurred crossings by the real player at the keyboard's stroke (violin and cello, neighbours 72 each, skips 48 each, stops 0 to 7). Nothing here is built in.

- *A crossing is instant.* On its way a real bow is on both strings for a while, 5 to 8 degrees of it at 1 N. With the weight passing over evenly in 15, 30 or 50 ms, and nothing else changed, 9, 14 and 10 of 72 came out wrong on the violin and
  11, 12 and 14 on the cello, for none now, and the new pitch came 20 to 50 ms later. The dip in level, 2 to 3 dB, hardly changed. So it is heard, mostly as harm: the attack would need tuning again.
- *How far the hand goes depends on where the bow is.* One string is 1 to 2 cm at the heel and about 19 at the point of a violin bow. `BOW.crossing` and `COST.crossing` are the same everywhere. In the plans the median is 7 to 16 cm. In quick alternation the hand would need
  over 50 m/s2 at times (the top twentieth in the Allegro assai, the Giga, La Folia and the Caprice); that motion capture, 1 to 1.5 m/s back and forth 3.75 times a second, comes to about 25 to 35. It turned out not to decide where crossings are played: see "Where many crossings are played".
- *A skipped string is jumped over.* 56 times the plans skip one without a new stroke, 47 of them in La Folia and the Caprice. Brushed for 8 to 20 ms, an open string between is left ringing 25 to 31 dB below the new note on the violin, but 12 to 15 on the cello. No note went wrong.
- *Three strings at once.* The middle one is 1.6 mm above the line of its neighbours (cello 1.8). To press it down that far takes 2.1 N on the D and 2.6 on the A at the usual contact point, 1.4 and 1.7 at 0.8, and on a cello 3.4 and 2.2. So short loud three-note
  chords could sound together, further from the bridge. All are rolled now.
- *How loud a middle string can be.* The same force is the most it takes alone. Its free range is 12 degrees at 0.5 N, 8 at 1 N and 1 at 2 N; the outer ones are open on one side. The model's force has no scale in newtons, so how often a plan is over it is not known.
- *High stops under two strings.* Halfway up, a finger lowers its string by 0.5 to 0.8 mm under the bow: 2.5 to 4 degrees of tilt, half of all there is between one string and the other at 1 N. The player is taken to find it ("The split"). A miss of 1.5 degrees would be a share of 0.3 or 0.7, where a fifth fail.
- *Hardly matters*: the height of the strings over the fingerboard otherwise, as intonation is planned by ear, and the level of the arm, which the left and right hand make up for.

*The violinist on these.* Crossings at the point are more effort. Three strings at once are possible, though usually very brief, as the middle one gets far more pressure and the sound is distorted. Crossings are usually not instant, so the new finger has to be
down in advance, where that is possible and practical; in some changes of chord it is not. (In the trial above it was down already.) To skip a string, the bow is lifted, so there is nothing to brush.

"The split" above gives 3 to 5 degrees at 1 N, as does `ViolinSim.bowShare`. Its own formula, 2F / (k d), gives 5 to 8 with today's strings. Nothing uses the number.

### Where many crossings are played

At first the plan of the bow charged each crossing for how hard the hand has to be thrown over, which goes with its distance from the string. That sent quick crossings towards the heel. The violinist: "we actually do passages of many string crossings somewhere around 2/3 along the bow, it feels easier there",
though the arm travels further: perhaps as the hair gives more there, and the bow bounces less by accident. So that rule is gone, and `PLACES.crossings` says two thirds, in proportion to how many of the notes within a second come by a quick crossing (`crossingsAround` in `recording/bowing.ts`), loud or soft. `crossings: 0` turns it off.

**It did nothing at first.** In the Allegro assai the bow still went from the heel to the point over bars 47 to 62: a slur of eight down and one of four up, then twelve single notes, leave it a tenth further out every time. Cheaper lifts did not help, as sixteenths leave no time for one. Nor did turning the
pattern round, with two of the twelve slurred: the bow then stayed where it was, but at 0.9. The reason was the evening out by ear. Some strokes cannot be had as loud as the line, each round asks more of them, and by the fourth power they cost tens of thousands, where the place on the hair costs a stroke one
or two and a lift 3000. So accidents decided where the bow was, in every passage like it. From three units on that cost now only grows in proportion (`STANDS_OUT`). With two, the player won back the hair with a whoosh, 60% of it in four quick notes.

Allegro assai: crossings at 0.67 on average for 0.51, half as far from two thirds (0.24 to 0.125), 2 lifts for 4, and the bowing as written. Other pieces change little. Flaws a take (`npm run listen`, 3 takes), before and now:

| | wrong notes | hiss | loud | blemishes |
|---|---|---|---|---|
| Allegro assai | 2.3, 1.3 | 17.0, 9.7 | 5.0, 4.0 | 22.7, 25.3 |
| Caprice | 5.7, 5.0 | 20.3, 18.0 | 2.0, 2.0 | 19.7, 17.4 |
| Giga | 1.3, 1.3 | 2.3, 2.0 | 0, 0 | 21.0, 12.1 |
| cello Prélude | 0.7, 1.0 | 2.3, 3.0 | 1.0, 1.0 | 58.3, 45.3 |

La Folia is level (wrong notes 5.7, 3.7). The violinist on bars 47 to 62 of the Allegro assai, before and now: "very similar, the second may be better (mildly more consistent)".

The cello Prélude still starts at the heel and is at 0.34 on average: its slurs need the room. Whether a cellist would want two thirds there too has not been asked.

### Crossings that take time

"String crossings are usually not instant", and the new finger is down in advance where it can be. Under a slur the bow now stays on the old string for some 50 ms (`rollsOver` in `recording/ringing.ts`, `rollOff` in `src/pieces/perform.ts`; `rolls: 0` turns it off). Earlier, with the weight *passed on* from one string to the other, 13 to 19% of crossings
went wrong. Now the new string starts just as it would by itself, and what is left on the old one comes on top: half of what it had, and then less and less. On isolated crossings (1728 with an overlap of 15 to 80 ms) none goes wrong, and the hole in the level is up to 1.6 dB less deep. In the pieces, from 20 ms before to 80 ms after: 4.7 to 3.0 dB in the Corrente, and no less than before in the cello Prélude (3.1). With all of its weight rather than half, a few notes in the pieces did jump an octave.

- Only where both fingers can be down at once (`strainOf`), or a string is open: nine in ten slurred crossings in Bach, one in four in the Caprice and La Folia.
- Not further than to the next string: "when skipping strings we need to lift the bow". Lifting takes no time yet.
- Not from an octave or a twelfth above, which pulls the new string up there (Caprice, bar 69, every take).

Wrong notes at those crossings, before and now: 6 and 5 in 22 takes each (Allegro assai, Giga, Corrente, Menuets).

### The same from beat to beat

On the Corrente with these crossings: "the articulation may be a little bit inconsistent between beats ... the player would compensate for that by making the articulation of everything else match". Two causes, neither of them the crossings themselves:

- *Dotted figures were lifted or joined by the melody.* A baroque line is joined by step and lifted at leaps, note by note, so in bars 3, 4 and 10 the third beat had no lift before its short note and the others 131 ms. An uneven rhythm that keeps coming back is now articulated as most of it is (`matchFigures` in `recording/bowing.ts`).
  Notes of even length are still left to the line. It changes 13 notes of the Corrente and one of the cello's Gigue.
- *The same lift is heard as less where the bow changes strings*, as the old string rings on through it: after medium notes the sound is 4 dB down for 33 ms, for 65 on the same string. So the lift is a fifth longer there and a seventh shorter on the same string (`MATCHED` in `recording/doublestops.ts`). Recorded, with the room: 57 and 57 ms after medium notes, 73 and 89 after long ones (for 84 and 122).
  Not more than 0.14 s: at 0.15 the gap is a rest to the plan of the bow, which then set it down elsewhere, too slow for the C5 in bar 10.

A bow that rolls off a string under a slur no longer does so onto notes under 0.11 s: A4 to E4 in bar 26 jumped an octave in 5 takes of 8.

The violinist: it sounds even now, but "rather 'pressed' or not enough bow", as on main. The bow goes at 15 cm/s there for 31 in La Folia, with nearly the same weight (1.75 for 2.33), and a stroke takes 3.4 cm of hair.

*More bow.* Each round of evening out by ear takes some of the bow away. `KEPT` gives it back, but not to the lighter bow of the baroque pieces, as they were approved without. Three versions of bars 1 to 11, matched in loudness: as it was (15 cm/s in the slurs, weight 1.75), with `KEPT` (23, 2.03) and with `bow: expressive` (27, 2.20).
"Version 2 sounds a bit better and version 3 is a bit better still ... we are playing with a modern bow, and Bach sounds fine with a modern bow but things should be kept sounding light." So the Corrente had `bow: expressive`, and then all the pieces (next).
Less weight for the same speed is no way to a lighter sound: most notes have the least that a string needs already (`GRIP.weight`), and a lower ceiling for the others (`GRIP.most` 1.1 or 0.9 for 1.6) changed neither brightness nor level.

Not tried: what the violinist said of time that cannot be matched, to blend it in with phrasing, dynamics or rubato.

### One bow

"It would be simpler to have just one bow." So the lighter bow of the baroque pieces (`bow: baroque`) is gone, and a `style: baroque` has the one that La Folia had. `plain` is left for the scores without the style: a way of bowing, and not another bow.
It is 2 to 4 dB louder in the pieces by Bach. Two things came out, which averages over a piece had hidden:

- *A downbeat after a long slur.* A stroke of a second or more is to have nearly all the hair (`SINGS`), also a slur of four notes, and the one after the ten notes of the Sarabanda's bar 5 came in at nearly three times their speed. Now none is faster for that than the slur before it could be with all the hair, and 2 dB more (`sungHairs`). Only after a slur: with the one that follows as well, La Folia's first notes lost a quarter of their bow.
- *Long chords.* Two strings have hardly any of `SINGS`, and what little they had was taken for what to use, and not for the least: 5 cm/s for 12 in bar 21 of the Sarabanda, and next to nothing for the cello's last chord in the Prélude.

La Folia is the same as before. The gap before a new section can be 80 ms now, as the bow has all of its length to come back.
`npm run listen`, 3 takes of all fourteen scores: hiss 48.7 to 42.0 notes a take, wrong notes 18.7 to 20.3, slips 4.3 to 9.0. Most of that is chance, but not two slurs from D5 up the E string in bar 37 of the Allegro assai: Bb5 jumps an octave in each take, and D6 slips, as the bow goes 1.7 times as fast. Whether the crossing takes time or not makes no difference. Not solved.
The limiter is at work for 0 to 4% of the time in the openings of eleven pieces, so `PIECE_LEVEL` is as it was.

### Nearer the bridge

The pieces sounded "pressed" with either bow, also where they are to be f, and "in general it seems the player is too far from the bridge". So it was: 0.135 to 0.16 of the string in long notes, where violinists measured at f have 0.075 to 0.11 (Schoonderwaldt, in "Too pure"), and only quick strokes go out to 0.15.
Blind but for the labels, matched in loudness, all 30% nearer: with the same speed and more weight; with a slower bow and the same weight, which is as loud; and where it was with a quarter less weight. The violinist chose the slower bow, and of the result "yes less pressed". Further out and lighter, which was tried first, is the wrong way.

- *`CLOSER`.* Notes of 0.3 s or more are played at 0.7 of the distance and the speed, those of 0.1 s as before. All alike, quick notes on the E string hissed, and so did long ones from A5 up, which are only a few mm from the bridge there: it fades out from E5 to A5. A long note that sings keeps the whole bow (`SINGS`), and is nearer all the same.
- *The cello's grip is 0.95* (`GRIP.weight`), and not 0.7. With 0.7 it slipped or was slow to speak in 6% of its notes, in the middle of them, and with 0.95 in 2% (the openings of four dances, two takes). 1.1 crackles. The violinist preferred the heavier too.
- *Unmarked is mf* in a baroque score (`UNMARKED`): most of Bach's have no mark, and were played at f. In the sarabandes that made nothing softer, as full bows nearer the bridge are louder.
- *Tried in vain:* more weight for the start alone, as a string at rest takes more near the bridge (the violin crackled, and the cello did not care); all of the hair for longer; a quicker or a slower start of the bow.

*Chords were too light.* "In the cello, the chords are way lighter than the other notes." They were 4 dB under the line around them, and 3 before all this. The player took two strings to be as loud as the sum of both, and gave them less bow for it. But they share the weight of one bow, and came out some 3 dB softer than that (four scores). Now they count as the mean of the two.
A cello's double stops also had 0.65 of the weight (`FULL.paired`), for their tuning: with all of it they stay within 2 cents, and are level with the line. A violin's keep it: with more they are no louder, and go 3 cents sharp.

"They are still too light, the notes afterwards sound really abruptly louder." Means over a note had hidden it. Measured at the start and the end of each, through the body:

- *They died away*, by 6 dB: a chord closed like a sung note, gave way to weaker beats as well, and had no least weight once it sounded. Now it is not let go below `HELD_OUT` of its fullest, and two strings have together what one takes to grip, on the violin 0.65 of it (`PAIRED.then`).
- *What came next was forced.* "A long note sings with nearly the whole bow" (`SINGS`) was a floor under every long *stroke*: eighths of 0.7 s next to chords that had none of it, and three slurred sixteenths in bar 4 of the cello's Sarabande at 52 cm/s, where the player's ear asked for 12.
  "Rules should not 'force' anything above the player's ear." So it counts notes and not strokes, from 0.8 s on, and is a wish: no note is more than `OVER` dB over the line for it. The rule about a downbeat after a long slur ("One bow") went, as it is not needed. The downbeats of La Folia's theme, which had stood 5 to 7 dB over the rest, come closer too.

"They sound good", but for "a touch of overpressure in the middle of the long notes in the La Folia theme". They keep the whole bow, and so, nearer the bridge, had more weight for the same speed, and in the middle, where the bow goes faster, a third more again (1.9 to 2.5). That was the least that a string takes to *start* (`GRIP.weight`). One that swings holds with 0.75 of it (`SWINGS`): as loud, and no slip in the theme.
What did not help: to have the bow go outwards as a note opens. It is as far out as it is let go already.

`npm run listen` before that, 3 takes of all scores, main and now: wrong notes 20.3 to 14.0, too loud 8.7 to 4.0, hiss 42.0 to 33.3; small slips 169 to 99, in the cello's pieces 117 to 23. F4 in bar 61 and E4 in bar 135 of the Caprice start an octave high now.

The violinist's bowing for bars 1 and 2 of the Sarabanda is down, up, up.

*A crackle at the end of La Folia* (the C#6 of bar 204, in every take). The bow comes straight from a high A6, so it lands nearer the bridge than is best and leans in for that, with a bite as well, and goes at 12 cm/s. That is three times the weight the note settles to, and the C#6, a tenth of a second later, still gets it. It was under the ceiling (`GRIP.most` 1.6).
So the ceiling is 1.1 on the violin, and what lets a very high note bear less (`VERY_HIGH`) is all there from C#6 on, not from D6: 3 periods of crackle for 10, no longer a flaw. `npm run listen`, 3 takes of La Folia and the Caprice, before and after: crackles 1.0 to 0.3, hiss 22.4 to 12.6, wrong notes 9.7 to 9.6. F4 in bar 61 of the Caprice no longer jumps an octave each time, and D4 in bar 56 of La Folia now does.
Bars 199 to 204 by themselves, where the plan is another, still have 12 periods for 24: the C#6 has to speak just as the finger lands. A ceiling that looks 0.1 s ahead, to what the next note bears, made that 9, but took the weight from notes that need it: twice the wrong notes.
Not the cause, though it looked like it: the grip for two strings, and the firm catch of the open A. The cello keeps 1.6.

### An octave up the D string

The violinist heard "some distortion" in bars 61 to 70 of the Caprice, "might be 'not enough bow'". Two things:

- *The fingering.* A slurred crossing costs the left hand 3 (`COST.slurredCrossing`) and being high up a low string hardly anything, so the slurred octaves D#6 D#5 and E6 E5 were all on the D string, 14 semitones up, with first position before and after and a tenth of a second to get there. So high a note wants the bow
  right at the bridge. It could not get away in time for the low G# after it, and pressed that six times as hard as usual (force 7.4). Each semitone beyond the octave now costs 0.25 on any string but the highest (`HAND_COST.overOctave`): the octaves lie over two strings in fifth position. That G# has 4.2.
  In the other pieces this moves one note (La Folia), and only the Caprice sounds different: crackles 1.3 to 0 a take, hiss 18.0 to 15.3, wrong notes 5.0 to 7.3. Those are slurs from one string to the next an octave lower.
- *The limiter* is at work in a fifth of that passage and in none of the others measured: it is 7 dB louder than the theme. Not changed.

## The bows: drawn as thick as real ones

A violinist found the cello's bow "a bit thinner than I would expect", and said that cellists play with more tension, with the hair further from the stick. In mm, with the
full-size cello bows of around 1800 in [Birmingham's collection](https://www.bcu.ac.uk/conservatoire/research/hic/the-collection/string-bow/10-5) (items 10.1, 10.3 to 10.6 and 10.8):

| | real | drawn before | now |
| --- | --- | --- | --- |
| stick at the frog | 9.5 to 11 | 7.7 | 10.3 |
| stick at the head | 6 to 7.5 | 5.2 | 6.7 |
| height of the head | 25 to 28.5 | 27 | 29 |
| height of the frog | 21 to 26 | 26 | 26 |
| hair to stick at rest, where nearest | about 10 by one cellist, a pencil by teachers | 11.6 | 11.6 |
| the same at full pressure | | 2.9 | 7.3 |

So the stick was a quarter too thin. The view took more: a flat drawing seen at 45 degrees (`TILT` and `STICK_LEANS`) loses 30% of its height, which a round stick does not. So it is drawn thicker by as much as the angle takes away (`seenAt` in `makeBow`).
In a photograph of a cellist from the front the middle of the stick is some 16 mm from the hair, measured by the bow's length, and the hair looks 3 to 4 mm wide. That is the real bow seen nearly from
its side, so the cello's stick now leans 60 degrees, and is seen at 75. (With the usual 0.8 of its hair on the string: see the next section.) A ribbon 10 mm wide and 1.5 thick looks 4.2 mm wide from there, and it is drawn 4.1. How far the cellist leaned
the stick is not known, only how the bow looked.

The stick gives half as much as before (`give`). No measurement of a cello bow's tension was found, so that is by eye.

The violin's stick had the same error: 6.2 mm at the frog and 4.2 at the head, for 8 to 9.5 and 4 to 6 in that collection, and 8.1 and 5.4 in a maker's drawing that the violinist found. It is now as in the drawing.
It is still seen at 45 degrees, where that matters most: it looked 4.4 and 3 mm thick. It is thickened upwards, so its distance from the hair is as it was, and it gives as much.

## The hair: drawn as it is played

The bow was a flat side view, its hair always 2 to 4 mm high on screen and its stick always leaning the same, so `bowHair` changed nothing that could be seen. Now the ribbon is as wide
as in the model, 8 and 10 mm, and the stick leans over towards the fingerboard as less of it is on the string (`LEANS` and `shape` in `src/scene/tools.ts`). Picture only: the sound, the plans and the player are as they were.

**What players do.** Motion capture of violinists ([Schoonderwaldt's thesis](https://www.speech.kth.se/publications/pdfs/schoonderwaldt_e.pdf)): -10 to 45 degrees of tilt, and up to 60 on the viola, more the softer and the nearer the frog.
Strong attacks have 5 to 15 degrees and soft ones 20 to 25. No measurement of cellists was found.

**What `bowHair` stands for.** The model has no angle, only the weight on each bundle. Less hair can only come from a tilt, so which one? Take each hair as a string of its own, stretched at 50 N over 650 mm
(Ablitzer et al. have 45 N): the string pushes up those it touches, and they carry weight by how far. In mid-bow, 3 bundles on a violin, the tilt with the same middle of the weight:

| `bowHair` | at 0.3 N | 0.6 N | 1 N |
| --- | --- | --- | --- |
| 1 | 0 | 0 | 0 |
| 0.8 | 10 | 20 | 35 |
| 0.57 | 24 | 54 | none does |
| 0.3 and less | none does | none does | none does |

So from about 0.6 up the model is like a tilt that players use, its weights within 7% of that ribbon's on a violin and 12% on a cello. Below 0.5 it goes further onto the edge than a real bow does in mid-bow, unless it is very light; near the heel and the point, where the hair gives less, it takes half the tilt or less.
The force in newtons is a guess, as the model's has no scale. The same amount needs more tilt under more weight, and less near the ends, but the picture goes by the amount alone: else the stick would roll to and fro in every stroke.

**The picture.** The violin's stick leans 12 degrees with all of the hair, 25 with 0.8, 40 with 0.57 and up to 55. The cello's was seen from where it matched a photograph (60 degrees, see above), so it rolls about as far from there: 47, 60, 67 and 74.

- *Each hair bends by itself* where it meets the string: those that touch are level, the others stay up on the slope. The middle of what touches is on the contact line, whatever the hair and the pressure.
- *Pressure* bends the hair by up to 3.5 mm (cello 3) in mid-bow, less at the ends. That is straight away from the eye, so from 15 degrees only a quarter of it shows, under 1 mm. Bent towards the stick instead it looked nearly the same. What shows most is the gap closing. The hair
  does part of what the stick did alone, and the stick stays 0.5 mm off the highest hair (`CLEARS`), which the slope of a tilted ribbon puts nearer to it. So on screen the gap closes by 2 to 3 mm on the violin where the stick alone would take 4: any more and it would be in the hair.
- *The bow has a width*: the top of the frog, the ferrule and the cheek of the head, as a flat bow is seen from above.
- *At the bridge* the ribbon stops with its edge against the crown, while the pointer goes on by up to half its width, some 4 mm on the violin: the edge stays under the pointer. In the sound the middle of the hair can
  go nearer than half its width (`BOW_MAX`), so right at the end the picture is up to some 2 mm behind it on a violin.
- On a phone the violin's hair is some 20 px wide, the cello's half that. So the cello's changes are small: it is drawn at half the size.

**In the pieces** the picture has the track's hair, which is not what the plan asks for. Since "Too pure" all of it is down at the start of each low note, and then no less than 0.92 (`HAIR` in `src/player/grip.ts`). So the cello's Sarabande has 0.92 to 1 all but throughout, where the plan has 0.67 on its
light beats, and its stick rolls by only 5 degrees. The violin's Caprice and Allegro assai go down to 0.5 and 0.57 on high notes.

## The bridges and bodies: drawn as solids

A violinist found the bridge "not very convincing", and asked for the bodies to be "a little bit more three-dimensional", as both are seen 15 degrees from straight above. This is the picture only.

**What was wrong with the bridge.** One flat shape, drawn by hand, served for both instruments. In mm, with a violin blank (Aubert, 41 mm feet) and a cello one of the Belgian pattern (Aubert No. 18, 94 mm), each measured on a dealer's photograph from
straight in front by the width of its feet, and with [Jóhannsson's tables](https://www.hansjohannsson.com/resources/mescello.html) for the height:

| | real violin | before | now | real cello | before | now |
| --- | --- | --- | --- | --- | --- | --- |
| across the feet | 41 | 53 | 41 | 90 to 94 | 111 | 118 |
| across the top or ears | 47 to 50 | 47 | 47 | 66 | 100 | 83 |
| height | 33 | 28 | 33 | 92 | 75 | 92 |
| thickness, feet to top | 4.5 to 1.4 | none, 1.4 | 4.5 to 1.35 | 11 at the feet | none, 3 | 11 to 2.6 |

So the violin's was widest at the feet, where a real one is widest at the top, and the cello's had no legs to speak of. The cello's is 1.25 times as wide as it should be, as the app's cello strings are half as far apart again as real ones (`lanes.ts`) and have to fit on it.
The thickness of the cello's top is by eye. A Belgian bridge was chosen over a French one, which is lower in the leg, for its plainer difference from the violin's.

More important, at this angle the height of the front is seen at a quarter (the sine of 15 degrees) but whatever faces up at nearly its full depth. A ledge 3 mm deep looks as tall as 11 mm of the front. So a real bridge shows its crown, shoulders, feet and the floors of its heart and
kidneys, and one cannot see the belly through those. Drawn flat, it showed orange through them. Now the outline is taken back to the real thickness, each ledge coloured once by the way it faces (`bridgeShape.ts`).

**What shows of the body at 15 degrees** (`relief.ts`), per mm of height, and in CSS pixels on a desktop of 800 high:

- *The sides*: 30 mm on a violin and 120 on a cello, seen at a quarter, under the edge that faces the viewer: the upper corners. Some 15 and 30 pixels. This is what most makes it a solid.
- *The arch*: 15.5 and 29 mm. The edge is so much further below the strings than the middle, which puts the body some 8 pixels lower. The rest is light: a film blown up on the outline gives the arch, and its slopes the shade.
- *Shadows* of the bridge and the fingerboard, soft. The violinist thought the first ones "slightly too much", so they are about half as dark, as is the shaded side of the arch. Shadows of the strings were tried and left out: they look like more strings.

All of it is worked out once, when an instrument is first drawn. The pointer is still mapped by the camera's own projection, so it stays exact.

**Where the bow stops.** The bridge used to be drawn 7 mm up the string, where the bow's travel ends (`BOW_MAX`), so that the hair met its top. The violinist saw that as playing on the bridge, which would hiss, and the model does not. So the bridge is now drawn where the model's string ends.

Then they asked for the bow to come nearer than that, for sul ponticello by hand. `BOW_MAX` is now 0.99, 3.3 mm from the violin's bridge to the middle of the hair and 7 on the cello. It was 0.978. The hair is drawn up to where its edge meets the crown. With a steady bow at forces of 0.5 and 0.9, all eight strings stay
stable there and keep their note. What it sounds like there: see "Sul ponticello". Pieces never go so near, and a finger stops where it did.
On a phone, which is framed down to the bridge's feet, the strings are about 2% shorter for it.

*Also asked for*: the lit line inside the edge less bright, and the corners of the sides less hard. Real sides are straight from plate to plate, but drawn so they looked cut from card; they now curve in a little.

Birmingham's collection, which had the bows, has no violins, cellos or bridges. Photographs were measured, not copied.

## Sul ponticello

By hand the bow goes up to 0.99 of the string (`BOW_MAX`). A violinist: "it's pretty good on D and G and I'd like it to be properly consistent on A and E".

**Why it was not.** The string between bow and bridge cannot be shorter than some 3 samples at 48 kHz. That is 3% of the violin's G and 4% of its D, but 9% of the E, and more of a stopped one. So on the E nothing changed from 0.92 on, and with the edge of the hair, as by hand there, it was a full note. The first harmonic's
share of the sound, dB, with a bow of 0.25 and a weight of 0.45 at 0.975 of the string: G -29, D -15, A -13, E -32 but -2 a little further out at 0.96, and -2 on the E a third or a sixth up. All four strings of the cello are long enough: -16 to -32.

**What it does now** (`GLASS` in `StringSim.ts`). A string sounds glassy near the bridge as the bow has not the weight for a full note there: the least that it takes goes as 1 / distance squared, and the most that it bears as 1 / distance. A bow that the model holds too far away by some factor therefore has less weight, by that factor to the power 1.5.
It is heard louder by the power 0.6, as a bow so much nearer would be. Nothing is taken to be nearer than 4% of the string that sounds, which is about where the D is, so the G and D and the cello are hardly changed.

| | first harmonic before | now |
| --- | --- | --- |
| G, D, open | -29, -15 | -29, -17 |
| A, and a third up | -13, -13 | -16, -21 |
| E, and a third up | -32, -2 | -11, -12 |
| E, a sixth up | -2 | -7 |

Level against the usual place: -7 to +2 dB on all four strings with that weight. Full notes among 200 at 0.975 and 0.99 (five weights, notes up to 17 semitones up, bow of 0.25): 75 before, 22 now, mostly very high or very heavy. `least` keeps some weight for the speed: without it light high notes were silent. A fast bow
with next to no weight (0.15 at 0.5) is silent there on all of the strings, as it was on the G.

**Not in it**: the hiss of hair on the bridge. Pieces are as they were, but for a few bars of the Caprice, as only it goes nearer than 7% of what sounds.

## High harmonics

A violinist: taking the touching finger close to the bridge or the nut should go on giving new harmonics, but they "seem to stop at maybe around the 10th". On a violin it is hard to make one speak beyond the 12th or 13th, on a cello's C about the 16th.

**Why they stopped.**

- *The snap* knew the nodes up to the 8th harmonic, and pulled from well beyond the last: a tap on the 12th's node landed between the 9th's and the 10th's. Now it pulls no wider beyond the last node than within it, so from the 9th on the finger stays where it is put: those nodes are too close together for a snap to matter. They have dots up to the 12th, the same from both ends (`harmonics.ts`).
- *The finger* stopped at 0.918 of the string, the 12th's last node. A light touch goes to 15/16.
- *A light touch acted 0.002 past its middle*, where the 15th and 16th are 0.004 apart (`fleshReach`).
- *The tuner* heard nothing above 2200 Hz, the 5th on the A. Under a light touch it reads to 11 kHz.
- *The E* never passed the 6th or 7th with the bow near the bridge, and the A, from the bridge, the 9th. At 192 kHz the same E gave all from the 6th to the 16th: it has 36 samples from nut to bridge, and the shortest segments held finger and bow away.

**What the short strings do now**, under a light touch that stays (`brushes` in `StringSim.ts`):

- Within 8 samples of the bridge the touch is worked out at the same distance from the nut (all strings). Every harmonic is as strong at the one place as at the other. It goes over and back with the finger off the string for some 12 ms, as it would otherwise brush all the nodes on the way.
- The bow has its full weight near the bridge: `GLASS` took it for far too near, but what sounds is a short part of the string.
- On the A, the E and the cello's A the hair is one bundle and the two samples of the unused dispersion filters are left out, so the bow gets to some 6% of the E instead of 10%. On the D and the cello's C these two made no clear difference.

With the bow at 0.93 to 0.98 and a weight of 0.3 to 0.9, the harmonic aimed at among the 6th to 14th, from either end: G 75 of 93, A 65, E 64. To the 9th they are nearly all right; from the 10th a neighbour may speak, and beyond the 12th often the open string. With the bow at its usual 0.88 the 7th and 8th often fail, as it is then on their node, or close.

**A sweep**, 3 s from 0.3 of the string to 1/16 under a moving bow, or back, from either end, goes through the harmonics one or two at a time. It hangs on to the last one for a moment, by up to two or three when it goes up to the 14th. Further from the ends, with the bow near the bridge, high ones with a node there speak as well (the 10th at 3/10, the 11th at 3/11).

*Not adopted*: a firmer touch (0.16) gave A 74 and E 70, but firmer ones turn into a stop under a heavy bow (see "Half-pressed finger").

## The problem

A bow attack does not automatically produce Helmholtz motion (the fundamental
stick–slip regime). Depending on how force and speed evolve over the first
tens of milliseconds, the string can instead capture:

- the **double-slip regime** — sounds an octave above;
- a **surface/whistle regime** — dominated by a higher partial (often the
  3rd), the bow skating over the string;
- **raucous** aperiodicity — force too high for the speed.

On a real instrument this is Guettler's territory: plotting bow force against
bow acceleration gives a wedge of "perfect attacks" that start Helmholtz
motion within a couple of string periods (5–20 ms). Players learn to land in
the wedge; attacks outside it scratch or whistle, on real strings just as
here. The difference is that **this model's wedge is much narrower** than a
real violin's — see "Why the model is more capture-prone" below.

## Measurements

Method: drive `StringSim` directly in Node (the same harness as `npm test`),
replicating the app's envelope exactly — including the 30 fps quantisation of
parameter updates — and classify the settled pitch 0.5–0.85 s into a stroke
by autocorrelation. 32–96 trials per configuration (the friction model has
force noise, so capture is stochastic). Three scenarios, in increasing order
of difficulty:

- **cold**: open-string attack from silence;
- **ring**: open-string attack while the string still rings from a previous
  stopped note;
- **land**: attack while the finger is still landing (pressure ramping in)
  on a ringing string.

Findings for a stroke reaching model speed 0.32 at force 0.45, contact 0.88
(A string), with a linear velocity ramp and a "bite" (extra force decaying
over 0.25 s from stroke start):

| ramp   | bite  | cold | ring | land | note |
|--------|-------|------|------|------|------|
| instant| none  | ~4%  |      |      | almost always wrong |
| 90 ms  | +40%  | ~80% | ~90% | ~30% | the original tuning |
| 200 ms | +40%  | ~98% | 100% | 100% | first fix: reliable but légato-soft |
| 80 ms  | +80%  | ~99% | ~93% | 100% | fast, occasional whistle |
| 50 ms  | +80%  | 100% | ~88% | ~30% | too fast for a landing finger |
| **150 ms** | **+80%** | **100%** | **~99%** | **100%** | **current keyboard tuning** |

The shape matters more than any single number: reliability depends on
*coordinating* force with acceleration (heavier bite ⇒ a faster ramp works),
which is exactly the Guettler wedge. Slower bow speed and higher steady
force were both tried and made capture *worse* — steady-state Schelleng
intuition does not describe attacks.

Related discovery: with a finger stopped a third of the way up the string and
the bow parked far from the bridge (contact ~0.75), attacks flip persistently
to the octave — that contact point is a third of the *speaking* length from
the bridge, genuine flautando territory. Real behaviour, worth knowing when
playing: if a stopped note whistles, bring the bow toward the bridge (`↓`).

Current tuning lives in `src/player/keyAttack.ts` for keyboard strokes; pointer
gestures keep the original +40% bite. The auto-bow has its own speed profile and
shares the keyboard's bite; see "Stroke speed profiles" below. A later attempt to
improve on the keyboard attack is under "Attack maps" at the end.

## The player, and what could move into it next

The technique lives in `src/player`, apart from the violin model
(`src/audio/dsp`), the input devices and the scene. `Player` takes intentions and
drives a `Violin`: the engine in the app (`src/audio/engineViolin.ts`), or
`ViolinSim` itself in a test. `test/imports.test.ts` keeps the two free of
everything else. The move changed no sound: the control log and audio of the whole
Allemanda, and the engine calls of `test/playing.test.ts`, were identical before
and after. Two steps were left out because they would change it:

- **A finer clock.** The player still advances once per drawn frame, about 30
  times a second, so a 0.15 s attack is five steps, smoothed inside the model, and
  timing shifts with the frame rate. Nothing in `Player.update(dt)` depends on the
  frame loop now, so it could run at a fixed rate of a few hundred steps a second,
  in the worklet or ahead of the audio. The smoothing rates written as
  `Math.min(1, dt * rate)` would settle a little differently, so the bites and
  ramps need measuring again (`npm run attack-maps`, `npm run recording`).
- **The finger left behind by a crossing** (`FINGER_RELAX_*` in `ViolinSim`) is
  technique too. Moving it means the violin taking a finger per string rather than
  one for the played string. It now eases in every audio block; the player can only
  match that exactly from inside the worklet, so it belongs after the finer clock.
  Which fingers stay down at all is the player's by now ("Fingers left down").

The HUD still sets the shared `state` directly, and its string buttons call the
engine themselves.

### To do: what a player cannot ask of the violin yet

**Heel and point are the same.** How far along the bow the string is only moves the drawn bow (`bowX`); only the score
planner prefers the heel, for chords. In reality the hand holds the bow at the heel, so its weight falls off toward the point: a
bite is easy in the lower half, and down bows fall on strong beats. A baroque player lets an up bow be
lighter: faster, a little further from the bridge, with less hair. With the modern bow players aim for equality, and so do most fiddlers,
but by compensating. So the bow should be unequal, and evening it out a choice of the player's.

The violin model has no modes: Press, Half and Touch are only finger pressures (1, 0.45
and 0.13), and each bowed string has its own finger position and pressure. A player with no
screen, such as the recording, should be able to ask for anything a violinist can do. Known
gaps, to be filled when a piece needs them. None needs a new gesture in the app.

- [ ] **A pressure for each finger, in the player.** `Player` presses both fingers of a double
  stop as `leftMode` says, so it cannot stop one string and touch a harmonic on the other. The
  model can. Bowed from rest with twice the weight, a harmonic on either string of
  each pair, the other open or stopped up to a fifth, both notes are right 99% of the time for the 2nd
  and 4th harmonics and 94% for the 3rd (192 trials each). Slurs into one, and higher
  stops, are untested. `doubleStop` could take a pressure with each `Stop`.
- [ ] **Two fingers on one string, in the model.** Artificial harmonics need a firm stop and a
  light touch above it. `StringSim` has one finger junction.
- [ ] **A finger on a string that is not bowed or plucked, in the model.** Half done: a finger the bow leaves behind
  can stay down (`keptFingers`, see "Fingers left down"). One cannot yet land on a string without the bow, to
  damp it or to be ready.
- [ ] **Plucked chords, in the model.** `ViolinSim.pluck` acts on the first selected string. Plucking the
  strings one after another in the same instant is possible, but each finger then starts to
  relax as the selection moves on, so stopped notes would not ring as they should. This
  follows from the point before.

## Fingers left down

The user, a violinist: a player leaves the old finger down at a string change, so that the note rings on, most of all in chords and
broken chords; "lifting the finger damps the string and the chord sounds dead". Here every finger went slack as the bow left
(`FINGER_RELAX_S`). Now `ViolinSim.keptFingers` keeps the ones the player names firmly down, and `recording/ringing.ts` chooses them from the plan's fingers
and hand positions: `ring: chord` (the default; the user compared the clips and likes it), `all`, or `off`, which plays as before. A finger lifts when it is needed elsewhere, when the hand shifts
or would have to stretch, when the bow comes back to its string, and with `chord` when its note is not in the harmony
the score names, or without one, when it is a second or a seventh from a new note. It then relaxes as before.

No clock finer than the player's was needed: a finger per string is one bit a string, and the violin does the relaxing.

Nor does it stay longer than it is worth: it lifts once its string has died away, 25 dB down by the rates below (`DECAY`), which is after 0.65 s low on the G, 0.5 on the D and
0.3 on the E, unless its next note is the same one, soon. The user saw the G5 in bar 16 of the Sarabanda stay down for 1.7 s, into the third beat: on the A and E it is hardly worth it, though a finger may stay where that is less work.
To lift when a new melodic idea starts was dropped: too much complication.

*Is the ringing real?* A stopped string dies, after the first 0.1 s, at some 30 dB a second low on the G, 40 on the D, 60 on the A and 85 on the E; on the cello 20 to 45. Open strings, 12 to 38.
The only figures found for real ones are from someone's fit to the pizzicato notes of the University of Iowa violin: the fundamental falls 56 dB a second stopped (91 in the first 80 ms), 15 to 17 open.
So stopped notes are about right, and the open A and E perhaps too short. Not a published measurement.

*Measured*, 8 new takes a piece. "Rings": the median level of a string at its stopped pitch in the 0.4 s after the bow leaves it, against the bowed string. Wrong notes are per run:

| | rings, off | chord | all | wrong, off | chord | all |
|---|---|---|---|---|---|---|
| Sarabanda | -41 | -17 | -17 | 0.1 | 0.3 | 0.1 |
| Allemanda | -48 | -29 | -23 | 0.1 | 0.4 | 0.1 |
| Corrente | -40 | -21 | -14 | 0.4 | 0 | 0 |
| Giga | -43 | -22 | -19 | 1.3 | 1.3 | 1.0 |
| Allegro assai | -43 | -24 | -18 | 1.0 | 0.5 | 1.5 |
| La Folia | -37 | -18 | -15 | 6.0 | 4.9 | 7.1 |
| Caprice | -33 | -18 | -15 | 4.1 | 3.1 | 2.9 |
| cello Prelude | -20 | -12 | -9 | 0.4 | 0.8 | 0.9 |
| cello Allemande | -25 | -11 | -10 | 1.0 | 1.8 | 1.5 |
| cello Courante | -18 | -7 | -6 | 0.3 | 0.3 | 0.3 |

No piece differs by more than chance, but the cello's Allemande, and there it is the first 70 ms note of a mordent (bar 8), whose pitch is the same with and without and is
at the edge of what the detector can read. In the Caprice 1.9 stopped strings a run break out at their open pitch, and not 3.9.

*Not done.* Live playing keeps no fingers down, as it cannot know what comes next: it sounds as before. The scene draws the fingers that stay down
as long as the player keeps them, not the 0.35 s in which they go slack, and the early ones (below).

### Do fingers behind the stopping one help?

Real players keep the lower fingers down behind it, and the user wondered if that makes octaves less likely. In quick music up the neck it seems to. Not built yet.

A firm stop lets 1% of the motion through (-42 dB), so there is little behind it to act on, and a finger that lifts to a lower note finds that one firmly down here already.
Tried as a best case, in a test script only: a second firm finger always a tone behind the first. Octaves in all the takes, without and with it:

| | takes | octaves | all wrong notes |
|---|---|---|---|
| Caprice | 8 | 38 -> 15 | 40 -> 24 |
| Caprice, new takes | 24 | 68 -> 36 | 77 -> 64 |
| Giga | 8 | 11 -> 6 | 12 -> 6 |
| Giga, new takes | 24 | 26 -> 18 | 27 -> 21 |
| La Folia | 8 | 30 -> 27 | 40 -> 36 |
| cello Allemande | 8 | 7 -> 6 | 7 -> 6 |

Of the Caprice's 68, 21 are one note (E6 in bar 81), then 5. What it made worse is nearly all two notes of the Caprice: the shift down from A6 to A5 in bar 132, which stays on the old
note (0 -> 11 in 24), perhaps because the finger behind leaps along with the other; and 74 ms of G#3 in bar 134. So over all notes the gain is not certain: 0.8 +- 0.5 a run in the 24 new takes. A finger that
swallows all that leaks past helped less (Caprice 38 -> 21, La Folia 30 -> 35 octaves). A real hand has a finger behind only some of the time, and the plan knows when.

### Fingers down early

Real players have the next finger down before the bow comes to its string, and before they lift one off for a lower note. The user asked whether that is smoother here. It is not, for nothing was rough: this
finger is firm the moment the bow comes, which a real one is only if it is early. So it is seen (`landEarly`, up to 0.1 s ahead), and not heard. Tried, and taken out:

- *Descending*: today the firm finger slides down in some 4 ms. Lifting it at once off another that is firmly down gave a level dip of 1.4 dB, not 0.3, and 2.5 dB more hiss at the change (violin; 144 slurs, none wrong either way).
- *Onto the next string*, in 78 slurred crossings a row: on the violin the slowest tenth spoke after 20 ms with the finger 30 ms or more early, 20 to 40 without, by how the landing falls between the player's steps. No difference on the
  cello or with a new bow. In nine pieces, 8 takes each, no difference either: 14.4 wrong notes a run in all, and 14.1 without; notes on a new string speak after the same time. In the Caprice 6.1 stopped strings a run
  sounded their open pitch, and not 2.0, as the finger lands on strings that still ring.

## Intonation

`src/intonation.ts` maps a spelled note, the string it is on and the key to a
frequency. It needs only `instrument.ts`. The recording uses it (`--tuning`); the
app does not yet, apart from sharing the size of the meantone fifth with
`guides.ts`. The recording's default is anchored-key, which the user chose by
ear. Pythagorean, the default before, still gives the same controls and audio, byte for
byte.

Cents from Pythagorean (pure fifths, like the open strings), in D minor:

| tuning | G D A E | F# on D | C# on A | B on A | F on D | Bb on A | C#5 to D5 |
|---|---|---|---|---|---|---|---|
| pythagorean | 0 | 0 | 0 | 0 | 0 | 0 | 90 |
| equal | -2 to +4 | -6 | -8 | -4 | +8 | +10 | 100 |
| string-meantone | -11 to +16 | -22 | -22 | -11 | +16 | +27 | 117 |
| key-meantone | -11 to +5 | -22 | -27 | -16 | +16 | +22 | 117 |
| anchored-meantone | 0 | -11 | -16 | -5 | +11 | +16 | 106 |
| anchored-pure | 0 | -22 | -22 | -22 | +22 | +22 | 112 |
| anchored-key | 0 | -22 | -22 | -22 | +11 | +11 | 112 |

(G D A E are stopped notes; open strings always sound as tuned.)

- *string-meantone* is the app's guide scales taken literally, as a reference. They
  disagree with the open strings: the A on the D string is 5.4 cents flat of the open
  A, the G on it 5.4 sharp of the open G's octave, and B is 10.8 cents higher on the
  A string than on the G string.
- *The anchored rules.* G, D, A and E match the open strings in every octave. The
  notes sharpwards of E (B F# C# G#) come down and those flatwards of G (C F Bb Eb)
  go up. In *anchored-pure* it is by one comma, 21.5 cents, which makes each a pure
  major third from exactly one open string; that settles ambiguous notes. In
  *anchored-meantone* it is a quarter comma per fifth, so B and C stay close to the
  fifth that ties them to E and G, and G# and Eb reach the pure third. No B
  suits both neighbours: a pure sixth above D and a pure fourth below E are a comma
  apart. anchored-pure takes the first, anchored-meantone is 5.4 cents from the second.

- *anchored-key* came from listening. The user preferred anchored tunings to equal,
  wanted low leading notes, and minor thirds "a little tighter than pure" (C over A, F
  over D), with every F and C in tune with each other. So flats and sharps move as two
  groups, each in pure fifths, and the key says how far. Major keys: a comma, for pure
  major thirds with the strings. Minor keys: half a comma, for minor thirds of 305
  cents, but the raised notes (leading note, raised sixth) are a pure major third above
  their root. In D minor, D-F is then 305 and F-A 397.
  C major was heard next, in the Allegro assai of BWV 1005. Raising C to suit open E
  left C-G at 680 cents and B-C at 133. The user: "normally we go with low C and avoid
  open E and A". So there C goes with G, and E and A come down a comma to be pure
  above C and F; the fingering stops them on the string below. G major keeps C low
  too, but its open E. Only D minor and C major have been listened to; the rest
  follow from the rule. Known costs: in F major C is a comma from a pure fourth above
  open G, and in E and B minor B is half a comma from one below open E. It follows the `key:` line of the score, not modulations.

### Measured

`node scripts/intonation.mjs ring` bows long notes (1.4 s, last 0.8 s measured) and
compares the other three strings with the bowed one. In dB, by cents from the
Pythagorean pitch:

| note | -22 | -11 | -5 | 0 | +5 | +11 | +22 |
|---|---|---|---|---|---|---|---|
| D5 on A | -40 | -35 | -31 | -22 | -26 | -32 | -39 |
| G4 on D | -41 | -36 | -31 | -20 | -28 | -35 | -40 |
| A4 on D | -36 | -31 | -27 | -19 | -21 | -28 | -35 |
| B4 on A | -34 | -47 | -45 | -44 | -48 | -51 | -53 |
| F#5 on E | -38 | -48 | -50 | -52 | -53 | -53 | -53 |
| C4 on G | -52 | -50 | -50 | -50 | -49 | -46 | -36 |
| C5 on A | -52 | -52 | -50 | -42 | -50 | -52 | -52 |
| C#5 on A | -50 | -51 | -50 | -50 | -50 | -49 | -49 |

- Anchoring is real on held notes. Stopped G, D and A ring the others at -19 to -26 dB;
  the best any other letter but E manages is -34, and most sit near -50. 5 cents flat
  costs 8 to 12 dB, 5 cents sharp 2 to 8: the played string sounds a cent or two flat.
  E4 on the D string is the exception, ringing best (-24 dB) about 5 cents flat.
- For the other notes resonance hardly decides. B4 and F#5 have a peak at the
  pure third and C4 at the pure third below E, C5 at the pure fourth above G, but these
  are weaker and only a few cents wide. C#, Bb, F and Eb have next to none.
- It takes time. For the first half second the D string answers a D5 within 1 dB
  whether it is exact or 5 cents sharp, and then they part by 4 dB. 5 cents flat
  is 3 dB down in the first quarter second, 8 in the second, 9 to 11 after.

The Allemanda, 541 notes, seeds 1 to 20 (`--seeds 20`, then `scripts/intonation.mjs
compare`):

| tuning | wrong notes a run | typical error | 95% within | ringing against Pythagorean |
|---|---|---|---|---|
| pythagorean | 4.1 +- 0.4 | 2.0 | 5.9 | |
| equal | 4.1 +- 0.6 | 1.8 | 4.7 | -0.2 dB |
| string-meantone | 4.2 +- 0.4 | 1.7 | 4.4 | -0.8 dB |
| key-meantone | 4.5 +- 0.5 | 1.8 | 4.3 | -0.7 dB |
| anchored-meantone | 5.1 +- 0.4 | 1.9 | 4.4 | -0.3 dB |
| anchored-pure | 4.3 +- 0.5 | 1.9 | 4.5 | -0.2 dB |
| anchored-key | 3.1 +- 0.5 | 1.8 | 4.5 | -0.2 dB |

- Wrong notes do not depend on the tuning, as far as this can tell. anchored-meantone's
  extra one was chance: over 40 more seeds it had 4.7 +- 0.3 against Pythagorean's
  5.0 +- 0.4.
- Differences are played as asked. The error belongs to the note, not to chance: 0.3
  cents from seed to seed. Between two tunings the difference achieved is within
  about 1.7 cents (one standard deviation) of the one aimed at, so 5 cents is
  reproduced even on single notes. Whether it is heard on a quarter-second note is
  another matter.
- Ringing differs by under 1 dB. Most of these notes last a quarter of a second, too
  short for the other strings to answer, and what rings is mostly left over from the
  notes before (median -24 dB). The tunings that miss the open strings do ring least.
- None of this says what sounds better. The measurements only rule things out:
  no tuning is unplayable here, and none is favoured by the violin except in
  matching G, D, A and E.

### Two notes together

In a double stop the recording moves the note that enters until it is pure with the one it
joins (`tuneTogether` in `recording/doublestops.ts`). The user chose this by ear, on the opening
of the Sarabanda, over keeping each note in its own place (`--together fixed`). Open strings and what
already sounds stay; so do G, D, A and E when both start at once. Notes alone are not touched.
The Sarabanda, seed 1, its 42 consonant pairs as played:

| | from pure, typical / 95% | beats a second, typical / 95% |
|---|---|---|
| fixed | 1.8 / 19.6 cents | 2.9 / 21.6 |
| pure | 0.9 / 2.5 | 0.8 / 4.5 |

Wrong notes, over 20 seeds: 1.2 +- 0.3 a run pure, 0.8 +- 0.2 fixed, which chance can explain.
24 of 287 notes move: mostly F, C, Bb and Eb by 11 cents, the half comma that anchored-key
leaves minor thirds tighter than pure. The cost is that a note differs from itself nearby, and
that chains can carry a string note along: in bar 11 the C goes up to suit E, and the G above it
follows by a comma, away from the open G. That bar was not in what the user heard. Single notes
keep their places either way.

### What is known

Read as search extracts of abstracts only, except where marked; the papers were out
of reach (publisher browser checks, and a refusal from tau.ac.il).

- Greene 1937, violin soloists: minor thirds 296 cents on average (289 to 301), major
  thirds 406 (400 to 417), fifths 708 (692 to 731), as reported on a
  [lecture slide](https://uw.physics.wisc.edu/~haeberli/371/03-14/tsld008.htm) (read).
  Pythagorean is 294, 408 and 702.
- [Loosen 1993](https://doi.org/10.1121/1.405632), eight professionals playing slow
  C major scales: Pythagorean and equal describe them equally well, just intonation
  significantly less well.
- [Geringer 2018](https://journals.sagepub.com/doi/10.1177/1948499218769657), two
  unaccompanied Bach pieces (D minor and E major) recorded by Heifetz, Grumiaux,
  Milstein, Perlman, Hahn, Midori, Barton Pine and Shaham: nobody keeps to one system.
  Thirds and sixths lean Pythagorean, less so in the minor.
- [Ornoy](https://www.tau.ac.il/arts/music/hebrew/Publications/download/Ornoy.pdf),
  recordings of Bach's Sarabandes: no match with two published rule sets for
  expressive intonation ("melodic charge" and "melodic intonation").
- Leopold Mozart 1756, pp. 67-68 note b: by the correct ratios flats are "a comma
  higher" than the sharps beside them, so Db is above C#, and the ear must judge; he
  also has the strings tuned to the keyboard (read in a
  [mailing-list translation](https://yahootuninggroupsultimatebackup.github.io/tuning/topicId_20165.html),
  not the original).
- [Duffin](https://casfaculty.case.edu/ross-duffin/baroque-ensemble-tuning/) (read)
  puts that with Quantz and Tosi (five commas in a major semitone, four in a minor):
  55 commas to the octave, or sixth-comma meantone. "Sharp notes are always low and
  flat notes are always high", which he calls counter-intuitive for modern string
  players, taught high leading notes. That is his argument, not a consensus.
- Tartini: nothing found on where he put sharps and flats, only that his third tone
  is in tune when a double-stopped third is pure.

So modern and baroque practice point opposite ways. C# to D is 90 cents in
Pythagorean and 106 to 117 in the meantone and anchored tunings. Mozart's comma
is 21.8 cents. The anchored tunings put flats 25 and 20 cents above their sharps,
close to it; quarter-comma meantone puts them 41 above; Pythagorean 23 below. Which
way to go is a matter of taste: the user chose the low leading notes of anchored-key.

### Later

- *Context.* Each note is now placed on its own, and with one place per note name,
  which keeps the notes in tune with each other; choosing by context gives that up, so it
  can wait for double stops. `candidates()` already lists every
  place that is pure with an open string, and anchored-pure takes the first; what is
  missing is a step that picks by the notes around it. C# F# G# F Bb and Eb have only
  one place (so C# is always low), and G D A E have their open string's octave. That
  leaves B and C, with two places 21.5 cents apart: 81 of the Allemanda's 545 notes.
  Counting G, D, A and E nearby as votes (`scripts/intonation.mjs ambiguous`):

  | nearby means | want the default | the other | pulled both ways | neither |
  |---|---|---|---|---|
  | same beat | 40 | 10 | 19 | 12 |
  | same half bar | 19 | 1 | 60 | 1 |
  | the last 0.5 s | 40 | 6 | 10 | 25 |

  So a first version is small: a cost for disagreeing with the notes of the same beat
  and with what still rings, another for moving a note that comes back soon, minimised
  over the phrase as `planVoices` does for fingering. It would change about 10
  notes for certain and have to weigh about 20 more. The window matters: over half a
  bar nearly everything is pulled both ways. The count is a lower bound, as it only asks
  about open strings: a chord can also want a stopped note to agree with another
  stopped note (the G of a C chord whose C has gone up to meet E). Settling those, and
  the harmony a line implies, needs a chord analysis, which is the large part. The
  broken chords are the place to test it.
- *Chords* were broken in the Allemanda here, so nothing had to agree; all pieces now hold them. For double stops see "Two
  notes together".
- *A player who listens.* Land where aimed, hear the neighbour string or the beat, and
  slide to it. It needs the half second measured above, so only for longer notes.
- *Human error and vibrato.* The hand is exact now. A few cents of scatter per
  landing, and vibrato, would blur the smaller differences between tunings.
- *Other scores.* Any piece in the text format works. key-meantone and
  anchored-key read its `key:` line, and do not follow modulations.
- *The app's guides and snapping.* The measurements support matching G, D, A and E to
  the open strings: a guide 5 cents flat of the neighbour costs 8 dB or more of ring on
  a held note. The guides then depend on the string, not only on the scale. Which
  colour the other notes get depends on listening.

## Stroke speed profiles (the automatic détaché)

Held `Space` used to draw every stroke at a level speed with 90 ms ramps. It now
follows the shapes motion capture finds in violinists (the bow-speed figure in
<https://www.virtu.is/p/simulated-violin>), read off the plot into
`src/player/strokeProfile.ts` and blended by stroke duration: a single swell
peaking two thirds through for the shortest, a level middle and a surge into the
bow change for longer ones. The profile averages 1, so a stroke covers the same
distance as before.

What the app reaches: a full stroke lasts 0.57 s / speed, so 0.95 s at the top
speed and 2.6 s at the default. Only the first stroke after pressing `Space`,
which has half to all of the hair left, can be shorter (down to ~0.48 s). So the
medium and long shapes are what you hear; the short one is only blended in.
Beyond 2.5 s, where the data stops, the opening and the surge keep their length
in seconds and the level middle stretches.

Four choices around the raw curves:

- **Acceleration is capped** at the old ramp's (90 ms to the mean speed), since
  the measured opening of a short stroke is steeper than that. The end of the
  stroke is not capped: capping it clipped the surge and captured slightly worse.
- **Every stroke starts from rest.** A fresh `Space` with the bow mid-hair used
  to start at full speed. It is now a stroke in its own right, over the hair
  that is left.
- **The bite is the keyboard's +80%**, not +40%. Starting from rest with the
  lighter bite cost first strokes at light pressure (speed 0.4: 90% -> 85%); the
  heavier one more than recovers it. Same trade as in the table above.
- **Force follows speed, upward only**: weight is multiplied by speed / mean
  while that exceeds 1. The maximum force a string takes in Helmholtz motion
  grows with bow speed, so this keeps the surge at a similar place in the
  Schelleng diagram. Below the mean it stays at the setting; easing off there
  would thin out the attack.

Measured with `test/autoBowDriver.ts` (the real input class at 30 fps into
`ViolinSim`). A stroke counts as captured when over 70% of its windows 0.5-0.85 s
in (40-70% through, if shorter) are locked on the intended pitch, not an overtone
or noise. Open, +4 and +7 semitones on each string:

| captured, before -> after | G | D | A | E |
|---|---|---|---|---|
| default settings, first stroke (180 each) | 99 -> 100% | 100 -> 100% | 99 -> 100% | 97 -> 100% |
| default settings, bow change (84 each) | 100 -> 100% | 100 -> 100% | 100 -> 100% | 100 -> 100% |
| stress grid, first stroke (384 each) | 99 -> 98% | 98 -> 98% | 91 -> 96% | 88 -> 90% |
| stress grid, bow change (384 each) | 93 -> 97% | 91 -> 94% | 92 -> 93% | 82 -> 89% |

The stress grid is speeds 0.1 (first strokes only), 0.22, 0.4 and 0.6 against
pressures 0.25, 0.45, 0.8 and 1.2. Its averages hide some corners that got worse
(first strokes, 27 each, so roughly +-10 points): at speed 0.4 and pressure 0.25
the D (89 -> 74%) and the E (78 -> 26%); at speed 0.6 and pressure 0.45 the G
(100 -> 78%). Others gained more, e.g. at speed 0.6 and pressure 0.25 the A
(19 -> 96%) and the E (0 -> 93%).

**With slurs.** A string crossing has its own heavier bite, already scaled by the
bow's speed (see "Slurs that lock onto a harmonic"). The auto-bow applies
whichever is larger, that bite or its lean, not their product. The product did
no better and raised the peak from 2.2 to 3.5. Slurring at six points through a
stroke (speeds 0.22 and 0.4, pressures 0.45 and 0.8), notes off pitch 0.2-0.45 s
later: crossings 3.9 -> 2.5% (432 each), finger changes 0.8 -> 1.5% (864 each).
Nearly all are at speed 0.4 and pressure 0.45; at the default speed there were
none.

At default settings the surge raises the level by 2.5-3 dB over mid-stroke and
sharpens the pitch (tension modulation) by 8 cents on the G, 5 on the D, 3 on
the A and under 1 on the E, with no loss of capture. It was therefore left at
its measured height; halving it did not improve capture.

Held arrows keep their level speed: the shape depends on how long the stroke
will last, and a held key does not say. Pointer strokes are the player's own.

## Why the model is more capture-prone than a real violin

Real strings have stabilisers this waveguide deliberately omits (see
"Notes & known limits" in the README). In rough order of impact on attack
reliability:

1. **Torsional waves.** The bow excites twist as well as transverse motion,
   and torsion is heavily damped — it acts as a loss channel *at the bow
   point* that absorbs the aperiodic junk during an attack. **Done** (see
   "Torsional loss at the bow" above): a simplified lossy torsional impedance,
   gated to the slip phase, closes the octave-flips at the hardest attack
   corner while leaving the stick-dominated extremes intact. It widens the
   wedge at the edge rather than "substantially" everywhere — a broadband
   resistive lump is cruder than real travelling torsional waves — but it was
   the highest-value upgrade and it landed cleanly.
2. **Thermal (plastic) friction.** The classic velocity-dependent
   hyperbolic friction curve is known to exaggerate spurious regimes;
   rosin actually behaves thermally (Smith & Woodhouse), with a
   hysteresis that stabilises attacks. **Done** (see "Thermal (plastic)
   friction" above): the contact temperature is a lumped first-order
   state that softens the dynamic friction coefficient, gated — like the
   torsional loss — to the slip branch. It widens the attack wedge
   monotonically at the hardest low-string corners, closing octave-flips
   the velocity curve locks in, and tamed a
   pressure whistle of the first model of flat hair.
3. **Finite bow-hair width.** **Done** (see "The width of the hair"). It rounds the tone and softens the starts rather than suppress the octave.

## Cheaper options, short of new physics

- **Pitch-scaled attack**: make the ramp a fixed number of *periods*
  (~40) rather than milliseconds. High stops then attack in tens of
  milliseconds automatically, and the slowness concentrates on the low G
  where it is least audible. **Tried, and it is worse**: it breaks the open E.
  The wedge follows the bow's place in the speaking length more than the
  period, and scaling by that did not earn its place either — see "Attack maps"
  below.
- **Regime assist**: the worklet knows the expected period and the slip
  cadence, so a wrong capture is detectable within a couple of periods; a
  brief force nudge then knocks the string back to the fundamental. An
  invisible "autocorrect" — unphysical, very effective, best as a toggle so
  purists can turn it off.
- **Articulation control**: expose the trade to the player instead of hiding
  it — e.g. a double-tap arrow for a martelé attack (short ramp, heavy bite,
  real whistle risk), keeping the safe envelope for ordinary strokes.

## Attack maps: how many periods to a clean note (added later than the notes above)

Prompted by the bow-weight × acceleration plot in
<https://www.virtu.is/p/simulated-violin> (a Guettler diagram; that page gives
no numbers or criterion, so everything below is this model's own).

**Reproduce**: `npm run attack-maps` (the maps), and `-- beta`, `-- envelope`,
`-- compare` for the tables below. The measurement is `test/attackHarness.ts`;
`test/keyAttack.test.ts` is the small guard in the normal suite. Trials are
seeded; `--seed` and `--trials` vary any run, and `--force`, `--speed`, `--pos`
and `--coupled` the two that play the keyboard stroke (`envelope`, `compare`).
The figures were taken again after the fingertip loss, the amplitude tracker
fix and the second polarisation landed; they moved only slightly. (The dead
ends at the end, bar the harmonics, were measured just before.)

### A stricter criterion than pitch

The earlier measurements classified the settled pitch. The simulator also
knows when the bow is slipping, so the maps ask for actual Helmholtz motion:
exactly ONE slip per period of the intended pitch, sustained to the end of the
stroke. The two disagree in an audible way. With the old 150 ms / +80% attack
the pitch is right ~100% of the time (confirming the table above), but a
smaller second slip per period can linger — on the open G for a median of
about half a second, with ~30% of strokes still not clean at 0.8 s. "Right
pitch" was hiding how slowly the low strings clean up.

A clean start under a barely moving bow is still a quiet one, so the harness
also records when the bridge wave comes within 6 dB of its settled level. (That
figure means nothing in the land, change and slur scenarios, where the string
is already loud.)

### The maps

Constant force, constant acceleration up to speed 0.32, from silence, contact
0.88. Clean % / median periods to clean (failures count as infinite; – = under
half were clean), 32 trials per cell, force 0.45, by acceleration ÷ force:

| note | 0.5 | 1 | 2 | 4 | 8 | 16 | 32 |
|------|-----|---|---|---|---|----|----|
| open G | 91 / 35 | 81 / 21 | 53 / 146 | 0 | 0 | 0 | 0 |
| open D | 88 / 38 | 94 / 26 | 91 / 33 | 38 | 6 | 0 | 0 |
| open A | 100 / 50 | 100 / 29 | 97 / 28 | 78 / 121 | 19 | 0 | 0 |
| open E | 100 / 67 | 100 / 39 | 100 / 26 | 94 / 21 | 41 | 0 | 0 |
| G+5 | 47 | 69 / 92 | 100 / 15 | 100 / 10 | 84 / 123 | 0 | 0 |
| A+5 | 100 / 85 | 100 / 79 | 100 / 36 | 100 / 14 | 100 / 11 | 81 / 78 | 0 |
| G+12 | 100 / 232 | 81 / 126 | 88 / 65 | 94 / 55 | 100 / 12 | 100 / 5 | 100 / 27 |
| A+12 | 100 / 187 | 100 / 120 | 100 / 62 | 100 / 46 | 100 / 27 | 100 / 16 | 100 / 6 |

It is a proper Guettler wedge: too fast never cleans up, too slow takes
proportionally longer, and the best cells speak in 5–25 periods. More force
widens the fast side (hence the bite). Two readings matter for the attack:

- **The open strings share nearly one wedge** (best around 1–4) although their
  periods span 3.4×. A ramp of a fixed number of periods is therefore wrong
  for them: 40 periods is 61 ms on the open E, well outside.
- **Stopping the string moves the wedge a long way**, and mostly not because
  the period shortens. Stopping also raises β, the bow–bridge distance as a
  fraction of the speaking length. Separating the two (`-- beta`, force 0.45,
  fastest acceleration ÷ force that is still ≥90% clean): doubling β on an
  open string, same period, raises the edge at least 8× (D 2 → 32, A 2 → 32,
  E 4 → 32; G from below 1 to 16). An octave at the same β raises it far less
  on the low three strings (D 2 → 2, A 2 → 4), though 8× on the E.

### An attack that follows β, not adopted

**The keyboard attack is unchanged**: 150 ms, +80%, for every note. What follows
is the best alternative found (`betaAttack()` in `test/attackHarness.ts`), and
why it stayed out: it helps only strokes that start from rest, does nothing for
continuous playing, and is worse for some notes.

For a stroke from rest (the bow was off the string, if only for a frame), ramp =
150 ms × (0.12/β)², between 67 and 150 ms, with a bite of +120%. The open strings at the default contact keep
their 150 ms; a whole tone up gets 119 ms, a fourth 84, a fifth and above 67. A
fast or light stroke is a higher acceleration per unit force, so the ramp
stretches back by (speed ÷ force) relative to the defaults. It is never slower
than the shipped 150 ms. Bow changes and light touches keep 150 ms, +80%.

All strings; open, +2, +4, +5, +7 and +12 semitones; 40 trials per cell on
seeds not used for tuning. Clean % (worst cell) · median / p90 ms to clean,
averaged over cells with failures counted as 800:

|        | β, from rest | shipped (150 ms, +80%) | 40 periods | 66 periods |
|--------|---------|--------------------|------------|------------|
| cold   | 98 (73) · 66 / 201 | 95 (68) · 102 / 252 | 77 (8) · 276 / 520 | 92 (40) · 120 / 352 |
| ring   | 98 (75) · 74 / 176 | 97 (73) · 113 / 229 | 93 (20) · 148 / 255 | 96 (73) · 105 / 293 |
| land   | 99 (90) · 45 / 153 | 97 (83) · 101 / 271 | 81 (5) · 250 / 380 | 94 (68) · 122 / 308 |
| repeat | 99 (95) · 61 / 180 | 98 (85) · 94 / 267 | 94 (70) · 92 / 356 | 96 (80) · 86 / 277 |
| slur   | 99 (98) · 14 / 70 | 98 (73) · 23 / 96 | (as shipped) | (as shipped) |
| change | (as shipped) | 97 (73) · 98 / 264 | 92 (50) · 142 / 354 | 95 (70) · 108 / 359 |
| moved  | (as shipped) | 97 (80) · 98 / 274 | 92 (5) · 123 / 411 | 93 (63) · 126 / 383 |
| cross  | (as shipped) | 96 (75) · 89 / 257 | 73 (5) · 298 / 595 | 88 (13) · 172 / 425 |

(Period ramps used the +80% bite. New scenarios: *repeat* is the same note
again after a brief lift; *slur* a finger change under a moving bow, which
restarts only the bite, here the bite of a stroke that began from rest;
*change* a reversed arrow, *moved* the same with a new finger position, *cross*
the same onto a silent neighbouring string. In ring, land and repeat the stroke
runs opposite to the one before the lift; repeating in the same direction was not
measured.)

A second run of the four from-rest scenarios, 120 trials per cell: clean 97.1% →
98.2%, median 96 → 63 ms, and the level comes up in 39 ms instead of 59 from
silence. That is an average, not a gain everywhere: of 92 cells, 8 are
significantly more reliable and 4 less (at 2σ, where chance alone gives about 2
each way). The losses are A+2/land 100 → 91%, open D 99 → 92% in ring and
100 → 94% in repeat, and open A 100 → 95% in repeat. Nine have a noticeably
slower median (worst: G+7 cold, 43 → 136 ms). Through the coupled bridge
(`--coupled`; open, +5 and +12, 16 trials, with change and slur) 96 → 97%,
112 → 78 ms. At other settings the average clean rate rose too — force 0.25:
73 → 81%, force 0.8: 96 → 97%, speed ×1.6: 77 → 84%, contact 0.80: 93 → 95%,
contact 0.93: 40 → 50% — and at speed ×0.6 it is level at 98%.

### Why not on bow changes

The first version shortened the ramp on bow changes as well. The scenarios
liked it: *change* went from 96.8 to 98.4% clean. A real piece did not. The
recording test (`npm run recording`, on the branch `claude/bach-recording` at the
time of writing) plays the D minor Allemanda through the app's input layer: 337
strokes, 335 of them bow changes, 333 of those with a new string or finger position at the
same instant. Notes settling on an octave or higher partial, per run, mean of
24 noise seeds (standard error about 0.7), measured before a finger left behind by
a string crossing began to relax. The extra seeds and the gapped runs below
replayed that test's control log through ViolinSim with throwaway scripts:

| attack | wrong notes |
|--------|-------------|
| **150 ms, +80% throughout (shipped)** | **9.2** |
| β ramp everywhere | 13.0 |
| the same with the bite at +80% | 12.8 |
| the same, bow changes no shorter than 100 ms | 13.2 |
| β ramp from rest only | 8.6 |

So it is the ramp, not the bite. Part of it shows in *cross*, which was missing
then: a short ramp with the light bite on a silent string takes a median of 138
ms to come clean against 95. *moved* shows nothing, so the scenarios still do
not explain all of it, and most of the extra wrong notes come later under the
slur, not on the new bow itself. Judge attack changes on the piece as well.

A player often leaves a gap between two arrow keys, which makes every bow
change a stroke from rest. With 40 ms gaps throughout the piece the β attack
gives 7.3 wrong notes a run against 7.1 for the shipped one (14 seeds; no
measurable difference), and a typical note is at pitch in 20 ms instead of 25.
Without gaps the piece is played as before: there is nothing to gain in
continuous legato playing, only in strokes that start from rest.

### Dead ends and remaining weak spots

- **Per-string ramps**: 200 or 250 ms on the open strings gave no consistent
  gain, even on the G, and cost loudness. β alone was enough.
- **+120% bite on bow changes** (with the short ramp): 94.2% clean against 96.6%
  with +80%. A string already in Helmholtz motion wants less force, not more.
- **Light-touch harmonics** (`--harmonic=N`, 60 trials per cell): the heavier
  bite helps the third harmonic (91 → 95% clean, 114 → 89 ms) but hurts the
  octave one (97 → 94%, 74 → 105 ms). The fourth harmonic never meets the one-slip criterion with either
  attack, though it sounds at the right pitch.
- **No speed ÷ force correction** (measured at +80% bite): shorter ramps then fall out of the wedge at
  force 0.25 (72 → 60% clean) and speed ×1.6 (77 → 68%).
- **Smoothing the 30 fps parameter steps** (the same envelope evaluated every
  audio block) is worse, 94.5% against 97.6%. The stepped version starts the
  bow one frame in rather than from exactly zero, and that seems to help.
- The success rate is **not monotone** in ramp or bite; neighbouring settings
  can differ by 20 points in one cell. Trust averages over many cells.
- A finger landing a fourth up with the bow at 0.80 is still poor (down to
  ~20% clean in the worst cell; the pitch is right), and a bow at 0.93 is
  unreliable with any of these envelopes.
- The open G remains the slowest note. The maps say it wants force ≥0.8 at a
  modest acceleration (22 periods at force 1.2), i.e. more bow weight, not a
  different ramp.

## The bow that shook on a phone (the picture's clock)

Reported right after the bow's hair got its width: during a piece, right at the beginning of the cello Sarabande, the drawn
bow shook or jumped on a phone. Measured in desktop Chromium on a server, with a dummy sound card and extra work added to the audio
thread for a slower device, at a phone's window size. On the phone itself the user found the bow steady
with the fix.

- **Not the planned bow.** With a perfect clock the drawn bow is as smooth as before the hair, in all 14 pieces.
- **Not late frames.** With the page slowed 6 times there were still 29-30 a second, 99% within 52 ms.
- **The clock.** `getOutputTimestamp()` is right only when the audio thread is done with a buffer. While it works on one, it pairs
  the time it has got to with a moment up to a second ahead. The 100 ms buffer that pieces have makes this
  stretch long, and the longer it is the worse the report. `HeardClock` smoothed small errors and went at once
  to one of over 0.3 s, so the bow trembled, then leapt back and forth. There was no dropout to hear.

| extra load on the audio thread | main: error of the clock's step, median / 95% (ms) | fixed |
| --- | --- | --- |
| none | 0.1 / 0.4 | 0.0 / 0.1 |
| 30% | 2.6 / 8.6 | 0.0 / 0.1 |
| 50% | 399 / 629 | 0.0 / 0.3 |
| 80% | 2.1 / 582 | 0.0 / 0.4 |

(The Sarabande, but for main at none, 30% and 80%: the Prélude.)

- **Why then.** The build before the hair does the same at the same load. But the hair raised the cost of the strings in the
  Sarabande's opening from 2.5 to 3.0% of real time here, which on a slow enough phone could reach the point where it shows.
- **The fix**, in `heardClock.ts`: ignore a report about a moment further off than the output's latency (where the browser does not give
  that, use one about a moment still to come only for want of a better), and of the last second's
  others believe nearly the latest position (the errors all go the other way). The last good reports count until others come, but never beyond what has been rendered: else the picture ran on when the sound stood still. The sound is untouched. With 0.45 s dropouts every few
  seconds the clock stays steady too, where main's wandered by up to 0.15 s.
