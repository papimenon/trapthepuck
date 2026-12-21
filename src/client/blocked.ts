/**
 * Throttle for the "blocked" sound. The sim raises a link's `strain` flag on every tick an input is
 * refused (rope out of slack, bar blocked) and holds it for 300 ms, so while the key stays down
 * strain stays true. Fire on the first blocked attempt, then at most once per `intervalMs`.
 */
import { MAX_L, MIN_L, type Snapshot } from '../sim/sim';

/**
 * True while `seat` is trying to move its link and cannot: either the sim undid the move (`strain`:
 * no slack left / bar blocked by geometry) or the length clamp refused it silently (rope already at
 * MIN_L, bar already at MAX_L), which the sim does not flag. Computed from the snapshot alone.
 */
export function isBlocked(s: Snapshot, seat: number): boolean {
  const l = s.links[seat];
  if (!l) return false;
  if (l.strain) return true;
  if (s.status !== 'playing' || s.driver !== seat || !s.held[seat]) return false;
  return l.mode === 'rope' ? l.L <= MIN_L : l.L >= MAX_L;
}

export const BLOCKED_INTERVAL_MS = 350;
export class BlockedGate {
  private last = -Infinity;
  constructor(private readonly intervalMs = BLOCKED_INTERVAL_MS) {}
  /** Feed the current strain flag; returns true when a sound should play now. */
  hit(strain: boolean, now: number): boolean {
    if (!strain || now - this.last < this.intervalMs) return false;
    this.last = now;
    return true;
  }
}
