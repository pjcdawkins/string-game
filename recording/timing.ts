/**
 * How the player makes room for what the body finds hard: a skill, not a limit. The time
 * a move needs is given (from body.ts); here the music around it gives way, so that the
 * player broadens into the move and picks the tempo up again, rather than stumbling.
 * Nothing is random, and music that asks nothing of the body stays in strict time.
 */

/** Between `ticks[index]` and the next, the music needs at least this many seconds. */
export interface Need {
  index: number;
  seconds: number;
}

/** The time a move lacks is given again to the music around it, spread out over
 * these times (seconds): longer before than after. */
const BROADEN = { before: 0.4, after: 0.15 };
/** The most the notes around one are slowed. */
const MOST = 0.15;

/** `seconds`, slowed where the needs are not met. */
export function makeRoom(ticks: number[], seconds: (tick: number) => number, needs: Need[]): (tick: number) => number {
  const at = ticks.map(seconds);
  const slower = ticks.map(() => 0); // from each tick to the next, as a share
  const span = BROADEN.before + BROADEN.after;
  for (const { index, seconds: needed } of needs) {
    const has = at[index + 1] - at[index];
    const lacks = needed - has;
    if (!(lacks > 1e-9)) continue;
    slower[index] = Math.max(slower[index], lacks / has);
    const most = Math.min(MOST, lacks / span);
    const around = (i: number, away: number, over: number): boolean => {
      const share = most * Math.exp(-away / over);
      slower[i] = Math.max(slower[i], share);
      return share > 0.002;
    };
    for (let i = index - 1; i >= 0 && around(i, at[index] - at[i + 1], BROADEN.before); i--);
    for (let i = index + 1; i < ticks.length - 1 && around(i, at[i] - at[index + 1], BROADEN.after); i++);
  }
  if (!slower.some((s) => s > 0)) return seconds;
  const later: number[] = [0];
  for (let i = 1; i < ticks.length; i++) later.push(later[i - 1] + slower[i - 1] * (at[i] - at[i - 1]));
  return (tick) => {
    let [low, high] = [0, ticks.length - 1];
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (ticks[mid] <= tick) low = mid;
      else high = mid - 1;
    }
    const time = seconds(tick);
    return time + later[low] + slower[low] * Math.max(0, time - at[low]);
  };
}
