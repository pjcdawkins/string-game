#!/usr/bin/env python3
"""Make the wooden bodies in src/audio/dsp/woodenBody.ts.

    node scripts/body/bridge-notes.mjs > bridge.json
    python3 scripts/body/wood.py bridge.json         # or: bridge.json cello, for that one alone

Needs numpy. See MODEL_NOTES.md, "A wooden body".

- *Balance:* the response, in third octaves, that turns the model's own bridge force into the long mf notes of the three
  recordings in reference/recorded.json (median of the three).
- *Below about 1.1 kHz* (a cello's: 440 Hz) the measured modes of bodyModes.ts.
- *Above*, where a violin has hundreds that nobody has measured one by one: plate modes at random, as far apart and as well
  damped as those of spruce and maple plates, with random signs. That gives the peaks and dips of a real one, not those of one violin.
- *Sides:* the higher, the more the sound depends on the direction, so the left ear gets mid + side and the right mid - side.
"""
import json
import re
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
RATE, SIZE = 48000, 2**15
F = np.fft.rfftfreq(SIZE, 1 / RATE)
F[0] = 1e-3
CELLO_SCALE = 266.8 / 104  # as in bodyModes.ts
FROM, TO = 1130.0, 11000.0  # Hz, for the violin's plate modes
SPACING = {"violin": 45.0, "cello": 26.0}  # Hz, on average
LOSS, LOSS_TOP = {"violin": 0.035, "cello": 0.03}, 0.018  # loss factor at 1 kHz, and how much more there is three octaves up
SIDE = 0.5  # of the mid on average (rms) at high frequencies; one mode may well go mostly to one side
SEED, SIDE_SEED = 100, 1  # another seed is another violin
LOWEST_CORRECTED = 1125.0
TOGETHER = 0.2  # octaves
# A dark cello, not the median of the three: chosen by ear, see MODEL_NOTES.md, "Less like a reed". A shelf of so many dB
# from about so many Hz up, and a broad hill: (Hz, octaves, dB).
DARK = {"cello": (850.0, -22.0, (170.0, 0.75, 5.0))}

source = (ROOT / "src/audio/dsp/bodyModes.ts").read_text()
table = source[source.index("<fit:MODES>") : source.index("</fit:MODES>")]
MEASURED = np.array([[float(x) for x in m] for m in re.findall(r"\[([\d.]+), ([\d.]+), (-?[\d.]+)\]", table)])
RECORDED = json.loads((ROOT / "reference/recorded.json").read_text())


def response(modes):
    return sum(g / (1 + 1j * q * (F / f - f / F)) for f, q, g in modes)


def thirds(h):
    """Level around every frequency, a third octave wide (dB)."""
    power = np.r_[0, np.cumsum(abs(h) ** 2)]
    lo = np.searchsorted(F, F * 2 ** (-1 / 6)).clip(max=len(F) - 1)
    hi = np.maximum(lo + 1, np.searchsorted(F, F * 2 ** (1 / 6)))
    return 10 * np.log10((power[hi] - power[lo]) / (hi - lo) + 1e-12)


def balance(instrument, bridge):
    """The body that turns bridge force into the recordings: log2 Hz, dB. Each note's own level is fitted out."""
    violin = instrument == "violin"
    knots = np.log2(200 if violin else 200 / 3) + np.arange(17 if violin else 21) / 3
    ours = {(n["string"], n["semitone"]): n for n in bridge}
    found = []
    for src in (s for s in RECORDED if s["instrument"] == instrument):
        notes = [n for n in src["notes"] if n["dynamic"] == "mf" and (n["string"], n["semitone"]) in ours]
        rows, levels = [], []
        for i, n in enumerate(notes):
            for k, (real, model) in enumerate(zip(n["harmonics"], ours[n["string"], n["semitone"]]["harmonics"]), 1):
                f = np.log2(k * n["f0"])
                if f > knots[-1] or real < -55:
                    continue
                at = np.clip((f - knots[0]) * 3, 0, len(knots) - 1.001)
                row = np.zeros(len(knots) + len(notes))
                row[int(at)], row[int(at) + 1], row[len(knots) + i] = 1 - at % 1, at % 1, 1
                rows.append(row)
                levels.append(real - model)
        unknowns = len(knots) + len(notes)
        a = np.vstack([rows, 0.05 * np.eye(unknowns)])
        r = np.linalg.lstsq(a, np.r_[levels, np.zeros(unknowns)], rcond=None)[0][: len(knots)]
        found.append(r - r[2:11].mean())
    r = np.convolve(np.pad(np.median(found, 0), 1, "edge"), [0.25, 0.5, 0.25], "valid")
    if violin:
        r[0] = min(r[0], r[1] - 8)  # few notes reach this low
    return np.r_[knots[0] - 1, knots, knots[-1] + 1.2], np.r_[r[0] - (16 if violin else 10), r, r[-1] - 22]


def tone(instrument, f):
    if instrument not in DARK:
        return 0.0
    top, shelf, (at, wide, hill) = DARK[instrument]
    s = (f / top) ** 2
    return 20 * np.log10((1 + 10 ** (shelf / 20) * s) / (1 + s)) + hill * np.exp(-0.5 * (np.log2(f / at) / wide) ** 2)


def wood(instrument, bridge):
    scale = 1 if instrument == "violin" else CELLO_SCALE
    low = MEASURED[MEASURED[:, 0] < LOWEST_CORRECTED] / [scale, 1, 1]
    r = np.random.default_rng(3)
    plates, f = [], FROM / scale
    while f < TO:
        loss = LOSS[instrument] + LOSS_TOP * np.clip(np.log2(f * scale / 1000) / 3, 0, 1)
        plates.append([f, r.uniform(0.8, 1.25) / loss])
        # a cello's are closer together, but above 2.5 kHz no closer than can be told apart
        f += SPACING[instrument] * r.rayleigh(0.8) * (1 if scale == 1 else max(1, f / 2500))
    plates = np.array(plates)
    gains = np.random.default_rng(SEED).normal(size=len(plates))
    gains = np.sign(gains) * np.maximum(abs(gains), 0.15)
    modes = np.vstack([low, np.c_[plates, gains]])
    start = modes[:, 2].copy()
    at, level = balance(instrument, bridge)
    want = np.interp(np.log2(modes[:, 0]), at, level) + tone(instrument, modes[:, 0])
    for _ in range(25):
        off = np.clip(want - np.interp(modes[:, 0], F, thirds(response(modes))), -6, 6)
        if instrument == "cello":  # neighbours together: one by one, the measured mode at D4's 293 Hz was corrected away
            octaves = np.log2(modes[:, 0])
            near = np.exp(-0.5 * (np.subtract.outer(octaves, octaves) / TOGETHER) ** 2)
            off = near @ off / near.sum(1)
        modes[:, 2] *= 10 ** (off / 40)
    depends = SIDE * np.clip(np.log2(plates[:, 0] / 900) / 1.3, 0, 1)
    # as strong as the mids around it: one alone can have been corrected a lot
    fitted = (modes[:, 2] / start)[len(low) :]
    around = np.array([np.median(fitted[max(0, i - 7) : i + 8]) for i in range(len(fitted))])
    side = np.random.default_rng(SIDE_SEED).normal(size=len(plates)).clip(-2, 2) * depends * around
    return np.c_[modes, np.r_[np.zeros(len(low)), side]]


def main():
    bridge = json.loads(Path(sys.argv[1]).read_text())
    target = ROOT / "src/audio/dsp/woodenBody.ts"
    text = target.read_text()
    for instrument in sys.argv[2:] or ("violin", "cello"):
        modes = wood(instrument, bridge[instrument])
        rows = "\n".join(f"  [{f:.1f}, {q:.1f}, {g:.4f}, {s:.4f}]," for f, q, g, s in modes)
        text = re.sub(rf"(export const {instrument.upper()}_WOOD: readonly WoodenMode\[\] = \[\n).*?(\n\];)", lambda m: m[1] + rows + m[2], text, flags=re.S)
        print(instrument, len(modes), "modes")
    target.write_text(text)


main()
