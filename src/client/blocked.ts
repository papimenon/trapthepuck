/**
 * Throttle for the "blocked" sound. The sim raises a link's `strain` flag on every tick an input is
 * refused (rope out of slack, bar blocked) and holds it for 300 ms, so while the key stays down
 * strain stays true. Fire on the first blocked attempt, then at most once per `intervalMs`.
 */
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
