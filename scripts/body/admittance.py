"""Modal fit of a measured violin bridge admittance (CNSM dataset, CC BY 4.0).

Y(f) = sum_k a_k / (1 + j Q_k (f/f_k - f_k/f)),  a_k > 0

i.e. every mode is a unit-peak bandpass scaled by its peak mobility. a_k > 0 is
what a DRIVING-POINT admittance requires (a_k is proportional to the squared
mode shape at the bridge), and it makes the fitted sum positive real, hence
passive, by construction.
"""
import numpy as np
from scipy.optimize import least_squares, nnls

F_LO, F_HI = 190.0, 8000.0  # below: strings/support resonances; above: noise


def load(path):
    """-> (frequency, Y). Columns: f, H_real, H_imag, then force and velocity."""
    d = np.loadtxt(path, delimiter=",", skiprows=1)
    return d[:, 0], d[:, 1] + 1j * d[:, 2]


def passive_delay(f, Y):
    """Latency (s) of the measurement chain, found from passivity.

    As published the phase winds as if velocity lagged force by ~1.2 ms. A
    driving-point admittance has Re Y >= 0, so pick the delay whose removal
    comes closest to that. Returns (delay, fraction of bins with Re Y > 0)."""
    m = (f > F_LO) & (f < 5000)
    f, Y = f[m], Y[m] / abs(Y[m])
    taus = np.arange(1.0e-3, 1.4e-3, 2e-6)
    score = [np.mean(np.minimum((Y * np.exp(2j * np.pi * f * t)).real, 0.05)) for t in taus]
    t = taus[int(np.argmax(score))]
    return t, float(np.mean((Y * np.exp(2j * np.pi * f * t)).real > 0))


def _pole_basis(s, p):
    cols = []
    for q in p:
        a, b = 1 / (s - q), 1 / (s - np.conj(q))
        cols += [a + b, 1j * (a - b)]
    return np.array(cols).T


def vector_fit(f, Y, n, iters=12):
    """Plain vector fitting (Gustavsen & Semlyen 1999): n complex pole pairs."""
    s = 2j * np.pi * f / 1000
    w = 1 / np.sqrt(abs(Y))
    f0 = np.r_[np.geomspace(F_LO, 1500, n // 3, endpoint=False), np.linspace(1500, F_HI, n - n // 3)]
    p = 2 * np.pi * f0 / 1000 * (-0.01 + 1j)
    for _ in range(iters):
        B = _pole_basis(s, p)
        A = np.hstack([B, np.ones((len(s), 1)), s[:, None], -Y[:, None] * B]) * w[:, None]
        A = np.vstack([A.real, A.imag])
        b = np.r_[(Y * w).real, (Y * w).imag]
        scale = np.linalg.norm(A, axis=0)
        c = (np.linalg.lstsq(A / scale, b, rcond=1e-10)[0] / scale)[-2 * n :]
        M, u = np.zeros((2 * n, 2 * n)), np.zeros(2 * n)
        for i, q in enumerate(p):
            M[2 * i : 2 * i + 2, 2 * i : 2 * i + 2] = [[q.real, q.imag], [-q.imag, q.real]]
            u[2 * i] = 2
        e = np.linalg.eigvals(M - np.outer(u, c))
        e = np.where(e.real > 0, -e.conj(), e)
        up = e[e.imag > 1e-6]
        real = e[abs(e.imag) <= 1e-6]
        if len(up) < n:  # stray real poles: turn back into pairs, keep the order
            up = np.r_[up, [real.real.mean() * (1 + 0.5j * (j + 1)) for j in range(n - len(up))]]
        p = up[np.argsort(abs(up))]
    p = p * 1000
    return abs(p) / (2 * np.pi), abs(p) / (-2 * p.real)


def bandpass(f, f0, Q):
    """Columns: unit-peak mode responses."""
    return 1 / (1 + 1j * Q * (f[:, None] / f0 - f0 / f[:, None]))


def db_error(H, Y):
    return abs(20 * np.log10(abs(H) / abs(Y)))


def _refine(f, Y, w, f0, Q, a, nfev):
    """Joint nonlinear refinement of (f0, Q, a), all in log so they stay > 0."""
    n = len(f0)

    def unpack(x):
        return np.exp(x[:n]), np.exp(x[n : 2 * n]), np.exp(x[2 * n :])

    def res(x):
        f0, Q, a = unpack(x)
        r = (bandpass(f, f0, Q) @ a - Y) * w
        return np.r_[r.real, r.imag]

    def jac(x):
        f0, Q, a = unpack(x)
        T = bandpass(f, f0, Q)
        up, dn = f[:, None] / f0, f0 / f[:, None]
        J = np.hstack([T * T * a * 1j * Q * (up + dn), -T * T * a * 1j * Q * (up - dn), T * a]) * w[:, None]
        return np.vstack([J.real, J.imag])

    x0 = np.log(np.r_[f0, Q, a])
    lo = np.r_[np.log(f0) - 0.08, np.full(n, np.log(2.0)), np.full(n, np.log(1e-7))]
    # modes below the range only supply their skirt: keep them broad and small
    q_max = np.where(f0 < 150, 10.0, 120.0)
    hi = np.r_[np.log(f0) + 0.08, np.log(q_max), np.full(n, np.log(3.0))]
    x = least_squares(res, np.clip(x0, lo + 1e-9, hi - 1e-9), jac, (lo, hi), x_scale=1.0, max_nfev=nfev).x
    return unpack(x)


def modal_fit(f, Y, counts, order=70, log=print):
    """Fit, then prune to each size in `counts` (descending). -> {n: (f0, Q, a)}"""
    # |Y|^-0.75 sits between absolute and relative error (peaks lead, dips count);
    # f^-0.5 makes it per octave: linear bins would starve A0 and the B1 modes
    w = abs(Y) ** -0.75 * f**-0.5
    f0, Q = vector_fit(f, Y, order)
    k = (f0 > 80) & (f0 < 14000) & (Q > 1.5)
    # broad candidates carry the residual skirts of modes outside the fit range
    f0 = np.r_[f0[k], 100, 150, 5500, 6500, 7500, 9500, 12000]
    Q = np.r_[np.clip(Q[k], 3, 110), 8, 8, 8, 8, 8, 5, 3]
    B = bandpass(f, f0, Q) * w[:, None]
    a, _ = nnls(np.vstack([B.real, B.imag]), np.r_[(Y * w).real, (Y * w).imag])
    k = a > 1e-6
    f0, Q, a = _refine(f, Y, w, f0[k], Q[k], a[k], 30)
    out = {}
    for n in sorted(counts, reverse=True):
        while len(f0) > n:
            T = bandpass(f, f0, Q) * a * w[:, None]
            cost = np.sum(abs(T) ** 2, axis=0)
            keep = np.sort(np.argsort(cost)[max(1, (len(f0) - n) // 3) :])
            f0, Q, a = _refine(f, Y, w, f0[keep], Q[keep], a[keep], 8)
        f0, Q, a = _refine(f, Y, w, f0, Q, a, 30)
        o = np.argsort(f0)
        f0, Q, a = f0[o], Q[o], a[o]
        e = db_error(bandpass(f, f0, Q) @ a, Y)
        log(f"  {len(f0):3d} modes: error median {np.median(e):.2f} dB, 90th pct {np.percentile(e, 90):.2f} dB")
        out[n] = (f0, Q, a)
    return out


def half_power_q(f, Y, lo, hi):
    """Model-free (peak, Q) from the half-power width of the tallest peak in a band."""
    m = np.where((f > lo) & (f < hi))[0]
    P = abs(Y) ** 2
    i = m[np.argmax(P[m])]
    l = r = i
    while P[l] > P[i] / 2:
        l -= 1
    while P[r] > P[i] / 2:
        r += 1
    x = lambda a, b: f[a] + (P[i] / 2 - P[a]) / (P[b] - P[a]) * (f[b] - f[a])
    return f[i], f[i] / (x(r - 1, r) - x(l, l + 1))
