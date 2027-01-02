/** The moments at which curves change. A long piece has hundreds of thousands, and as plain numbers they are sorted many times faster. */
import type { Curve } from "./wrist";

/** Those of all these curves and some `more`, in order. */
export function timesOf(curves: Curve[], more: number[] = []): Float64Array {
  const times = new Float64Array(curves.reduce((sum, curve) => sum + curve.length, more.length));
  let n = 0;
  for (const curve of curves) for (let i = 0; i < curve.length; i++) times[n++] = curve[i].time;
  times.set(more, n);
  return times.sort();
}

/** Each of them once. */
export const distinct = (times: Float64Array): Float64Array => times.filter((time, i) => time !== times[i - 1]);
