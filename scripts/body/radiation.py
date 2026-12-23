"""Smooth bridge-force -> microphone response, from recordings of the violin.

Bridge admittance says how the bridge moves, not what is heard. The dataset also
has the same violin played, so estimate the missing part from that. A Helmholtz
bridge force has harmonic amplitudes ~1/n, so for each steady frame

    level(n) = frame_gain - 20 log10(n) + R(n f0)

and the overlap of many notes separates R(f) (shared) from the frame gains. The
same estimator run on the MODEL's own dry bridge force gives R_model, i.e. how
far our source departs from 1/n; R - R_model is then the response the body
filter has to supply. It includes room and microphone, and is only meaningful
smoothed (about 1/3 octave): it sets levels, not resonances.
"""
import numpy as np
import scipy.io.wavfile as wavfile

FS, N = 48000, 8192
GRID = np.geomspace(196, 8500, 34)


def _pitch(x):
    X = np.fft.rfft(x * np.hanning(len(x)), 2 * len(x))
    r = np.fft.irfft(abs(X) ** 2)[: len(x) // 2]
    r = r / r[0] / (1 - np.arange(len(r)) / len(x))
    lo, hi = FS // 2500, FS // 183
    k = lo + int(np.argmax(r[lo:hi]))
    first = [i for i in range(lo + 1, hi) if r[i] > r[i - 1] and r[i] >= r[i + 1] and r[i] > 0.95 * r[k]]
    return FS / (first[0] if first else k), r[k]


def harmonic_frames(path):
    """-> [(f0, n[], dB[])] for every steady, clearly pitched frame of a file."""
    if path.endswith(".f32"):
        x = np.fromfile(path, "<f4").astype(float)
    else:
        rate, x = wavfile.read(path)
        assert rate == FS and x.ndim == 1
        x = x / 32768.0
    starts = range(0, len(x) - N, N // 2)
    level = np.array([np.mean(x[i : i + N] ** 2) for i in starts])
    win, g, out = np.blackman(N), FS / N, []
    for j, i in enumerate(starts):
        if level[j] < np.percentile(level, 75) / 30:
            continue
        (a, ca), (b, cb) = _pitch(x[i : i + N // 2]), _pitch(x[i + N // 2 : i + N])
        if min(ca, cb) < 0.9 or abs(np.log2(a / b)) > 0.02:
            continue
        X = abs(np.fft.rfft(x[i : i + N] * win)) ** 2
        cand = (a + b) / 2 * np.linspace(0.985, 1.015, 61)
        f0 = cand[np.argmax([sum(np.log(X[int(round(n * c / g))] + 1e-20) for n in range(1, 9) if n * c < 9000) for c in cand])]
        ns, db = [], []
        for n in range(1, int(9000 / f0) + 1):
            c, W = n * f0 / g, max(4, int(0.25 * f0 / g))
            peak = X[int(c) - 3 : int(c) + 5].sum()
            floor = 8 * np.median(X[int(c - W) : int(c + W) + 1])
            if peak > 6 * floor:
                ns.append(n)
                db.append(10 * np.log10(peak))
        if len(ns) >= 5:
            out.append((f0, np.array(ns), np.array(db)))
    return out


def solve_response(frames, smooth=0.3):
    """Robust least squares for R on GRID (dB, zero mean); frame gains removed."""
    G, lg = len(GRID), np.log2(GRID)
    A, b = [], []
    for f0, n, db in frames:
        x = np.interp(np.log2(n * f0), lg, np.arange(G))
        k = np.minimum(x.astype(int), G - 2)
        M = np.zeros((len(n), G))
        M[np.arange(len(n)), k] = 1 - (x - k)
        M[np.arange(len(n)), k + 1] = x - k
        y = db + 20 * np.log10(n)
        A.append(M - M.mean(0))
        b.append(y - y.mean())
    b = np.concatenate(b)
    reg = np.diff(np.eye(G), 2, axis=0) * smooth * np.sqrt(len(b) / G)
    A = np.vstack(A + [reg, np.ones((1, G))])
    b = np.r_[b, np.zeros(G - 1)]
    v = np.ones(len(b))
    for _ in range(6):
        r = np.linalg.lstsq(A * v[:, None], b * v, rcond=None)[0]
        v[: -(G - 1)] = 3 / np.maximum(abs(A @ r - b)[: -(G - 1)], 3)
    return r - r.mean()
