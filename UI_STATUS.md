# UI feature status

A quick reference for which on-screen controls actually do something, kept
separate from the README so it's easy to check (and update) as the HUD grows
a settings drawer and keyboard shortcuts. Update this file whenever a control
is added, removed, or hidden.

## Layout

All four strings are drawn down the centre of the viewport (nut at the top,
bridge near the bottom), fanning apart slightly toward the bridge as on a
real setup and back in again below it, running off-screen toward the
out-of-view tailpiece — G, D, A, E left to right, i.e. IV..I in classical
numbering (`src/scene/lanes.ts`). One string is *played* at a time, or two
neighbours in a double stop, both lit but swinging less widely — a played string draws at full contrast and
vibrates over the faint unselected ones — though in the audio model all four sound continuously,
coupled at a shared bridge (sympathetic resonance, ring-over on switches).
That coupling shows, subtly: an unselected string that is ringing — driven
sympathetically, or still decaying after the player left it — draws slightly
whiter and more opaque than the idle gray, the contrast in proportion to its
live amplitude (`updateStringLevels` in
`src/scene/scene.ts`, fed per-string envelopes from the audio model), while
the played string keeps the wave rendering and blue glow to itself.
The left hand moves between strings directly: a touch on the board catches
the nearest lane (the current string wins near-ties), switching the sounding
string and bringing the bow with it. The HUD picker and the G/D/A/E keys still
switch strings too.

The controls are stationed by hand, mirroring the instrument (nut at the
top, bridge at the bottom): the **left hand's** controls — string picker and
Press/Touch/Lift — sit **top-left**, beside where the left hand plays, and
the **right hand's** — Bow/Pizz/Pick and bow pressure — sit **bottom-right**,
by the bridge. The tuner (feedback, not a control) and the ☰ menu (meta:
help, display toggles, repo link) take the top-right. On narrow portrait
screens (`max-width: 600px`, see `src/style.css`) the stations dock into the
gutters and onto the **upper bouts**, keeping the centre column clear: the
left-hand string/technique controls run down the top-left edge; the ☰ button
sits top-right with the **tuner tucked just beneath it**; and the right-hand
controls — **Pressure over Bow/Pizz/Pick** — sit lower over the **upper-right
bout**, near the bowing/plucking position. So neither the fingerboard (left
hand, up the centre) nor the bridge (right hand, bottom centre) is covered.
The narrow tuner is a slimmed, display-only pill (`pointer-events: none`, Hz
readout dropped, matched to the pressure panel's width) so a bow stroke begun
over it still reaches the string. On those same small screens the camera
zooms in on the playable string — the nut-to-bridge stretch fills the height,
cropping the body flanks and the belly below the bridge (`applyZoom` in
`src/scene/scene.ts`); the screen↔string mapping follows the camera as it
resizes. A 740 mm bow and 328 mm speaking string share one scale (on the cello, 716 and
690 mm, so its bow looks half the size). The violin's bow has its heel on the right, so a
down bow goes right. The cello faces the viewer, so its heel is on the left and a down bow
goes left (`DOWN_BOW` in `src/instrument.ts`); a drag or an arrow key still moves either bow
the way it points. The controls and strings do not change sides. Both are seen from 15
degrees towards the bridge's end: the violin as by its player, the cello, leaning back, as by a listener.
So the bridges are solids, a violin's and a cello's (`src/scene/bridgeShape.ts`), the tops are shaded by their arch and the sides show under the corners (`src/scene/relief.ts`).
So the bow slants as it rolls over the curve of the bridge from string to string (`src/bridge.ts`),
and meets the string at the pointer's contact point. Its stick leans over towards the fingerboard as
less of the hair is on the string (the Hair slider), and the ribbon is as wide as that leaves it in sight. The bow
can run past either screen edge, especially in portrait. Pointer travel is
scaled separately so a phone swipe can still cover the playing hair.

The HUD and the WebGL scene both follow the system colour scheme
(`prefers-color-scheme`, applied live — there is no in-app toggle): the CSS
variables live in `src/style.css` and the scene palette in
`src/scene/theme.ts`, whose `--bg` and `bg` values must stay in sync.
`node e2e/screenshot.mjs` captures a screenshot of the built app in each
scheme for design review.

## Operable now

All HUD buttons act on `pointerdown` rather than `click` (see `tap()` in
`src/ui/hud.ts`), so they respond to *any* finger — including a second finger
tapped mid-stroke while the first holds a bow gesture on the canvas. Browsers
only fire `click` for the primary pointer, which used to make string switching
impossible until the bowing finger lifted.

- **Listen** — beside ☰. Lists the pieces (`src/ui/listen.ts`), which load on first use.
  The build has planned them all (`scripts/plans.mjs`), so their lengths show at once, and only the plan of a
  piece that is chosen is fetched. If it cannot be had, a worker makes it (`src/pieces/planners.ts`). On the
  development server they are all planned that way: each shows a spinner until its length is known, a piece chosen
  before that has the device to itself, and while one plays the rest are planned one at a time. The chosen row lights up and says
  "Preparing…" until it plays; a piece already playing goes on until then. Closing the list, or choosing another piece, cancels it.
  While one plays, a bar at the bottom has pause, stop, the time, and a slider to
  move to another place (on release, or with the arrow keys), and the
  user's own controls are hidden. On a phone the bar would cover the bow, so after 3 s it
  folds away to a thin progress line along the bottom edge. A tap on the line or the violin brings it
  back, or folds it at once; paused, it stays until tapped away. The violin cannot be played by touch
  during a piece. A playing key stops the piece and
  acts at once on the piece's instrument, with all the user's own settings; Esc only stops.
  After a pause or a move it goes on from the start of the note there, with a
  new bow stroke even if the note was under a slur. A pause while the strings only ring on after the
  last note ends the piece, as going on would play its last chord again. It plays on while the tab is
  hidden, with the system's media notification and lock screen controls
  (`src/pieces/nowPlaying.ts`). If the device gives it too little time there, it goes on
  from the note where it broke off; if that soon happens again, it waits in silence for the
  user to return, or pauses if they are there. From the last chord on it just ends instead. While nothing plays, the
  audio rests in the background. The screen is kept awake while it plays, where the browser allows.
- **Sound hint** — "Sound loading…" until the audio is built, then "Tap for sound" until a tap lets it run. If loading
  hangs or fails, as when a phone wakes, it is tried again: after 8 s, when the page comes back into view, or at a tap.
  If the site was deployed since the page was loaded, and its audio script is gone, the page reloads once (`src/replaced.ts`).
  So it does if the list of pieces is gone when Listen is first opened; it then has to be opened again.
- **A link to a piece** — `/violin/god-rest-you-merry`: the instrument, then the score's file name (`src/route.ts`).
  A card offers to play it, as browsers allow no sound before a tap; the help stays away. When the
  piece ends or is stopped, a second card says how to play, once; if the user took over, only
  when they let go. Closing the first card, or a link to no such piece, opens the app as usual.
  The address stays until another piece or instrument is chosen. The build writes a page for each
  piece with its own preview for Facebook, X and chats (`vite.config.ts`); the pictures are in `public/share`.
- **Stars** — behind the instrument while a Christmas tune is offered or plays (`src/scene/stars.ts`), in the dark
  colour scheme only. They twinkle, unless the system asks for reduced motion.
- **String picker** — G / D / A / E, or C / G / D / A on the cello (top-left, with the left-hand controls);
  switches to the *open* string, lifting any latched finger (moving the
  finger between strings with the stop kept is the left-hand touch on the
  board instead). Shift-click, two buttons held together, or a button tapped
  while a finger holds a note on the board, plays the open string *as well as*
  the neighbour held; both buttons then light up.
- **Double stops** (Bow only) — a second string joins the one held:
  - *Touch*: hold a note and put down a second finger. Left of the first is the
    next lower string, right the next higher, whichever lane it lands on, as a
    fingertip is wider than two lanes on a phone. It must be no more than a quarter
    of the string nearer the bridge than the first finger; further is the bow, sul
    tasto. Each finger slides on its own, and either can lift and land again
    while the other holds.
  - *Mouse*: Shift-click the next string (above the nut for the open string).
    Shift-drag slides that finger.
  - *Keys*: Shift + G/D/A/E adds that string, open. The digits, and `0`, then
    finger the string named last; Shift + the other letter goes back to the first.
  - An ordinary tap, click, letter or string button goes back to one string, as do
    Lift and `Esc` (open) and choosing Pizz or Pick, which play one string.
- **Finger mode** — Press / Half (buzz) / Touch (harmonic) / Lift (top-left).
  `S`, `B` and `H` pick the first three on desktop. Half snaps to the guides
  like Press; the lines shift slightly so its notes are in tune too.
- **Tool picker** — Bow / Pizz / Pick (bottom-right with the right-hand
  controls, over the upper-right bout on narrow screens). On desktop the three
  buttons share one fixed width; on narrow screens they take the same modest
  padding as Press/Touch/Lift and stretch to a uniform label-width, so the
  panel stays clearly narrower than the tuner/pressure pills.
- **Bow pressure slider** — in its own panel (bottom-right, or over the
  upper-right bout *above* the tool picker on narrow screens); sets
  `state.bowForce`.
- **Tuner** — note, cents needle, frequency, stick–slip/pressed/surface
  readout, and the note-under-the-finger / hover-note guide (top-right, below
  the ☰ button; the guide lives here rather than in a picker panel so no
  picker's width tracks the text). With no pitch the note line is left blank
  (an em-dash there read as a drag handle on the panel). The panel itself is
  fixed-width, sized for the worst-case readout, and the readout row holds its
  height while silent — the box must not breathe as digits come and go or sound
  starts and stops. In a double stop it names the two held notes ("G4 + B4"),
  or the harmonics in Touch mode, with no cents or Hz: two notes have no one pitch to detect. On narrow screens it slims to a display-only pill
  (`pointer-events: none`, no Hz) tucked into the top-right corner just beneath
  the ☰ button.
- **☰ menu** (top-right) — a floating sidebar drawer (over a dimming scrim;
  press the ✕, the scrim, `Esc`, or outside it to close). *How to play…* opens
  the help overlay (also auto-opens on first visit, and `?` reopens it),
  *Instrument* is a select (Violin / Cello) setting `state.instrument`. The address
  follows it (`/violin`, `/cello`; `src/route.ts`), so back and forward undo and redo it. `/` becomes
  the address of the one last chosen here (`localStorage`), or the violin's; opening `/cello` is not a choice. Changing it keeps the finger, the tool and the string's place
  (A on the violin is D on the cello), renames the string buttons and keys (C/G/D/A),
  and changes the sound and the picture. The strings are drawn to the same length and
  spacing, so both play alike under the finger. A piece is played on the instrument
  its score is for, as if chosen here: the address follows, and it stays when the piece ends.
  Going back or forward stops the piece.
  *Node markers* is a select (Off / Touch mode / Always; Touch mode is the
  default) setting `state.markers`, controlling when the harmonic-node dots
  drawn by `src/scene/scene.ts` show — never, only in Touch mode, or always —
  over the whole vibrating length — nut (or firm stop) to bridge, past the
  fingerboard's end, from the shared node set in `src/harmonics.ts` — *Guides*
  is a select (Off / Chromatic / Major / Minor; chromatic is the default)
  ruling subtle fret-like lines across the fingerboard only, one per degree of
  a scale rooted on the open string (major/minor in quarter-comma meantone,
  chromatic in 12-EDO — the shared scale set in `src/guides.ts`; lines on notes
  that would be black keys on a piano are drawn lighter, and the guides hide
  altogether in Touch mode where the nodes take over; otherwise they fade in
  while a finger is stopped or the pointer hovers over the fingerboard, and out
  again after, so that they are not taken for frets), *Snap to guides* is a
  checkbox (on by default) lightly magnetising a pressed finger onto that same
  scale (see `src/input/snap.ts`; a tap snaps more firmly than a glissando, and
  the snap alone carries on past the board's end),
  *Snap to nodes* is a checkbox (also on by default) doing the same for a
  Touch-mode finger and the natural-harmonic nodes up to the 8th harmonic (the dots go on
  to the 12th, near the two ends), and *GitHub repo* (with
  the GitHub mark) links out to the source. The Guides select is always
  live; the two snap rows swap roles with the finger mode — *Snap to guides*
  grays out in Touch mode (and whenever Guides is Off), the node toggle in
  Press mode. A future About entry belongs here too.
- **Left-hand touch gestures** (`src/input/interactions.ts`) — a tap on the
  board stops the nearest string lane (touching another string moves the
  finger, and the bow, there); a drag glissandos; a tap on the latched finger
  re-places it, just like a tap on the empty string in that region (so it may
  shift slightly onto the snap target), while flicking it sideways off its
  string lifts it; a tap
  in the top-left corner of the play area lifts the hand, and a tap at the nut
  lifts it *and* selects the tapped lane — that string, open. In the pluck
  tools (pizz / pick) a left/right swipe over the board belongs to the **right**
  hand instead — plucking is a gesture across the string, so the swipe grabs
  and plucks, and the stop the touch laid down on landing is taken back
  (the sideways lift flick therefore only exists under the bow; the nut tap,
  the corner tap and `Esc` still lift in the pluck tools).
- **Pluck pull** (`src/player/pluck.ts`, pizz / pick) — where the grab lands is
  the contact point and stays put; the pull's length is the strength and its
  slope is the pluck angle, from level (15°) to straight along the string
  (65°). Steeper pulls start softer and linger longer. Keyboard plucks use a
  fixed angle per tool.
- **Keyboard shortcuts** (`src/input/keyboard.ts`) — arrows bow (`→` down
  bow and `←` up bow on the violin, the reverse on the cello, `↑`/`↓` contact point), `Space` (held) auto-bows,
  `[`/`]` (held) ramp the bow pressure, digits (held) add their semitones
  above the open string, `Shift` makes pitch changes glide (portamento),
  `0` open string, `Esc` lifts the finger. All combine mid-stroke.

## Implemented but hidden (no HUD control right now)

These work end-to-end in the audio/visual model but currently have nothing
in the HUD to switch them on — they're candidates for the ☰ menu or
keyboard shortcuts:

- **Auto-bow speed** (`state.autoBowSpeed` in `src/state.ts`) — auto-bow
  itself is operable now (hold `Space`), and its stroke length now tracks this
  speed (faster = shorter, visibly quicker strokes), but the speed value still
  has no on-screen control. The setting is each stroke's *average* speed: within
  the stroke the bow speeds up and slows down as a player's does
  (`src/player/strokeProfile.ts`).
- **Slow-mo rate** (`state.slowMo`) — the visual vibration's caricature
  speed, consumed by `src/scene/visualString.ts`.

## Removed entirely (did not work)

- **Vibrato** — used to wobble the stopped-finger position, but had no
  audible effect. Removed along with its engine support (the former
  `vibratoOn`/`tick()` machinery in `src/audio/engine.ts`).
