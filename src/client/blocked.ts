/** Refused move attempts between two snapshots of a seat's monotonic `blockedAttempts` counter (never negative). */
export function blockedAttemptDelta(prev: number | undefined, cur: number | undefined): number {
  if (!Number.isFinite(prev) || !Number.isFinite(cur)) return 0;
  return Math.max(0, (cur as number) - (prev as number));
}

/**
 * Throttle for the "blocked" sound. The sim bumps a per-seat `blockedAttempts` counter at the moment a
 * move is refused (no slack, bar blocked, or length clamp; taps included). Fire on the first
 * refusal, then at most once per `intervalMs` while attempts keep arriving.
 */
export const BLOCKED_INTERVAL_MS = 350;
export class BlockedGate {
  private last = -Infinity;
  constructor(private readonly intervalMs = BLOCKED_INTERVAL_MS) {}
  /** Feed whether an attempt was just refused; returns true when a sound should play now. */
  hit(refused: boolean, now: number): boolean {
    if (!refused || now - this.last < this.intervalMs) return false;
    this.last = now;
    return true;
  }
}
