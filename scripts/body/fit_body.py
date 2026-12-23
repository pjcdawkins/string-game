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
2. Output gains: peak mobility x a radiation correction, fitted so the
   1/3-octave response of the output chain follows the bridge-force -> microphone
   response of ALL THREE violins (radiation.py): their mean, leaned one standard
   deviation towards the warm side (WARMTH). The correction is a smooth curve plus
   a small, penalised deviation per mode.
"""
import glob
import sys
from concurrent.futures import ProcessPoolExecutor

import numpy as np
from scipy.optimize import least_squares

from admittance import F_HI, F_LO, bandpass, db_error, half_power_q, load, modal_fit, passive_delay
from radiation import GRID, harmonic_frames, solve_response

VIOLIN, PHASE, TAKE = "Klimke", 2, 4  # the admittance the modes come from
VIOLINS, SESSIONS = ("Klimke", "Levaggi", "Stoppani"), (1, 2, 3)  # radiation
# Tone, in standard deviations over those nine violin/session sets: + lifts what
# lies below ~1.1 kHz and lowers what lies above. 0 is their mean.
WARMTH = 2.0
N_MODES = 48
F_RESOLVED = 5200.0  # above this single modes are not resolved: a broad term instead
BROAD = [(6200.0, 1.5)]
ENVELOPE = np.geomspace(330, F_RESOLVED, 14)  # correction nodes, ~0.3 octave apart
DEVIATION = 1.5  # cost of a mode leaving the smooth curve, dB of misfit per neper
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

    dev = slice(n + 1 + len(BROAD), None)

    def gains(x):
        env = np.interp(np.log(f0), np.log(ENVELOPE), x[:n])
        env = np.where(f0 < F_AIR, x[n], env + x[dev])
        return np.where(f0 < F_AIR, -1, 1) * a * np.exp(env), np.exp(x[n + 1 : dev.start])

    def level(x):
        g, gb = gains(x)
        return third_octave(f, B @ g + BB @ gb, GRID)

    # absolute level: 0 dB = the dry bridge force; loudness is matched afterwards
    x0 = np.r_[np.full(n + 1, 2.0), np.full(len(BROAD), -1.0), np.zeros(len(f0))]
    fit = least_squares(lambda x: np.r_[level(x) - target, 0.35 * np.diff(x[:n], 2), DEVIATION * x[dev]], x0)
    g, gb = gains(fit.x)
    print(f"per-mode deviation: sd {8.686 * np.std(fit.x[dev]):.1f} dB, max {8.686 * abs(fit.x[dev]).max():.1f} dB")
    return np.r_[f0, fb], np.r_[Q, qb], np.r_[g, gb], level(fit.x) - target


def main(root, dry, out_ts):
    path = lambda p, k: f"{root}/admittances/Phase {p}/{VIOLIN}/measurement_{k}.csv"
    sets = [sorted(glob.glob(f"{root}/recordings/Session {s}/{v}/*/*.wav")) for v in VIOLINS for s in SESSIONS]
    wavs = sum(sets, [])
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

    by_file = dict(zip(wavs, rec))
    Rm = solve_response(rec[-1])
    T = np.array([solve_response(sum((by_file[w] for w in s), [])) - Rm for s in sets])
    T -= T[:, (GRID > 300) & (GRID < 5000)].mean(axis=1, keepdims=True)
    mean, sd = T.mean(axis=0), T.std(axis=0, ddof=1)
    target = mean - WARMTH * sd * np.tanh(1.5 * np.log2(GRID / 1100))
    print(f"radiation: {len(wavs)} recordings, {sum(map(len, rec[:-1]))} frames")
    k = (f0 > F_LO - 10) & (f0 < F_RESOLVED)
    fo, qo, go, err = output_gains(f0[k], Q[k], a[k], target)
    for row in zip(GRID, mean, sd, target, err):
        print("  %5.0f Hz  violins %6.1f +- %3.1f  target %6.1f  chain - target %5.1f dB" % row)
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
