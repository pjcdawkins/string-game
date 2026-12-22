#!/usr/bin/env python3
"""Fit the body filter of src/audio/dsp/bodyModes.ts to measured violin data.

Data: CNSM Dataset v1.0.0, Hugo Pauget Ballesteros (2026), CC BY 4.0,
https://doi.org/10.5281/zenodo.18696785
(unpack dataset.zip; 650 MB, not committed).

    node scripts/body/measure.mjs --dry dry.f32
    python3 scripts/body/fit_body.py DATASET_DIR dry.f32 src/audio/dsp/bodyModes.ts

Needs numpy + scipy. See MODEL_NOTES.md, "Measured body".

1. Modes (frequency, Q, peak mobility): one driving-point admittance of one real
   violin (admittance.py). The other takes of the same violin are the check.
2. Output gains: peak mobility x a smooth radiation correction, fitted so the
   1/3-octave response of the whole output chain follows the bridge-force ->
   microphone response of the same violin (radiation.py). Mode-to-mode ratios
   are measured mobility; only the slow envelope comes from recordings.
"""
import glob
import sys
from concurrent.futures import ProcessPoolExecutor

import numpy as np
from scipy.optimize import least_squares

from admittance import F_HI, F_LO, bandpass, db_error, half_power_q, load, modal_fit, passive_delay
from radiation import GRID, harmonic_frames, solve_response

VIOLIN, PHASE, TAKE, SESSION = "Klimke", 2, 4, 3  # session 3 was recorded in phase 2
N_MODES = 48
F_RESOLVED = 5200.0  # above this single modes are not resolved: a broad term instead
BROAD = [(6200.0, 1.5)]
ENVELOPE = np.geomspace(330, F_RESOLVED, 10)  # correction nodes, ~0.44 octave apart
F_AIR = 300.0  # modes below are the A0 group: own level, and negative sign


def corrected(path):
    f, Y = load(path)
    tau, passive = passive_delay(f, Y)
    return f, Y * np.exp(2j * np.pi * f * tau), tau, passive


def third_octave(f, H, centres):
    return np.array([10 * np.log10(np.mean(abs(H[(f > c / 2 ** (1 / 6)) & (f < c * 2 ** (1 / 6))]) ** 2)) for c in centres])


def output_gains(f0, Q, a, target):
    """Gains whose smoothed response follows `target` (dB on GRID).

    Signs are the one thing neither admittance (always > 0) nor a smoothed level
    can supply. All modes are taken positive except A0: below the air resonance
    the flow through the f-holes cancels the volume change of the plates
    (Weinreich's sum rule), so A0 must radiate against the plate modes. With +A0
    the low end cannot follow the recordings: too loud below A0, too weak above.
    """
    f = np.geomspace(150, 10500, 6000)
    fb, qb = np.array(BROAD).T
    B, BB = bandpass(f, f0, Q), bandpass(f, fb, qb)
    n = len(ENVELOPE)

    def gains(x):
        env = np.interp(np.log(f0), np.log(ENVELOPE), x[:n])
        env = np.where(f0 < F_AIR, x[n], env)
        return np.where(f0 < F_AIR, -1, 1) * a * np.exp(env), np.exp(x[n + 1 :])

    def level(x):
        g, gb = gains(x)
        return third_octave(f, B @ g + BB @ gb, GRID)

    goal = target - np.mean(target[(GRID > 300) & (GRID < 5000)])
    # absolute level: 0 dB = the dry bridge force; loudness is matched afterwards
    x0 = np.r_[np.full(n + 1, 2.0), np.full(len(BROAD), -1.0)]
    fit = least_squares(lambda x: np.r_[level(x) - goal, 0.8 * np.diff(x[:n], 2)], x0)
    g, gb = gains(fit.x)
    return np.r_[f0, fb], np.r_[Q, qb], np.r_[g, gb], level(fit.x) - goal


def main(root, dry, out_ts):
    path = lambda p, k: f"{root}/admittances/Phase {p}/{VIOLIN}/measurement_{k}.csv"
    wavs = sorted(glob.glob(f"{root}/recordings/Session {SESSION}/{VIOLIN}/*/*.wav"))
    with ProcessPoolExecutor() as pool:
        rec = pool.map(harmonic_frames, wavs + [dry])
        f, Y, tau, passive = corrected(path(PHASE, TAKE))
        m = (f > F_LO) & (f < F_HI)
        print(f"{VIOLIN} phase {PHASE} take {TAKE}: latency {tau * 1e6:.0f} us, Re Y > 0 in {100 * passive:.1f}% of bins")
        f0, Q, a = modal_fit(f[m], Y[m], [N_MODES])[N_MODES]
        rec = list(rec)
    H = bandpass(f[m], f0, Q) @ a
    for k in range(1, 6):
        e = db_error(H, corrected(path(PHASE, k))[1][m])
        print(f"  vs take {k}: median {np.median(e):.2f} dB, 90th pct {np.percentile(e, 90):.2f} dB")
    for name, lo, hi in (("A0", 255, 285), ("B1-", 415, 470), ("B1+", 505, 560)):
        print(f"  {name}: %.0f Hz, half-power Q %.1f" % half_power_q(f, Y, lo, hi))

    frames = sum(rec[:-1], [])
    R, Rm = solve_response(frames), solve_response(rec[-1])
    print(f"radiation: {len(wavs)} recordings, {len(frames)} frames")
    k = (f0 > F_LO - 10) & (f0 < F_RESOLVED)
    fo, qo, go, err = output_gains(f0[k], Q[k], a[k], R - Rm)
    for row in zip(GRID, R, Rm, err):
        print("  %5.0f Hz  recorded %6.1f  model source %6.1f  chain - target %5.1f dB" % row)
    print(f"{len(fo)} output modes, |gain| {abs(go).min():.4f}..{abs(go).max():.3f}")

    rows = "\n".join(f"  [{x:.1f}, {y:.1f}, {z:.4f}]," for x, y, z in zip(fo, qo, go))
    coup = "\n".join(f"  [{x:.1f}, {y:.1f}, {z:.5f}]," for x, y, z in zip(f0, Q, a))
    src = open(out_ts).read()
    for tag, body in (("MODES", rows), ("ADMITTANCE", coup)):
        lo, hi = f"  // <fit:{tag}>\n", f"  // </fit:{tag}>"
        if lo in src:
            src = src[: src.index(lo) + len(lo)] + body + "\n" + src[src.index(hi) :]
    open(out_ts, "w").write(src)


if __name__ == "__main__":
    main(*sys.argv[1:4])
