import { closeAction } from './urls';

export const MAX_RETRIES = 8;
export const HEALTHY_MS = 10_000;
export const retryDelay = (attempt: number): number => Math.min(500 * 2 ** attempt, 8000);

export interface ReconnectDeps {
  /** Open a fresh socket and re-send the join. */
  connect: () => void;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (h: unknown) => void;
  max?: number;
  healthyMs?: number;
}
export type CloseDecision = { retrying: boolean; reason: string; gaveUp: boolean };

/**
 * Reconnect policy. The attempt counter is independent of the `joined` flag and is only reset after the
 * connection has stayed healthy for `healthyMs`, so a server that accepts the join and then drops us
 * immediately (1006 loops) still exhausts the budget. Terminal closes never retry.
 */
export class Reconnector {
  attempts = 0;
  /** A retry is scheduled but has not fired yet. */
  pending = false;
  private retryTimer: unknown; private healthyTimer: unknown;
  private readonly setT: (fn: () => void, ms: number) => unknown;
  private readonly clearT: (h: unknown) => void;
  constructor(private d: ReconnectDeps) {
    this.setT = d.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearT = d.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  }
  private get max(): number { return this.d.max ?? MAX_RETRIES; }
  /** The server accepted the join: start the healthy-period clock (does not reset attempts yet). */
  onJoined(): void {
    // A successful join supersedes any retry still waiting to fire (it would close this healthy socket).
    this.clearT(this.retryTimer); this.pending = false;
    this.clearT(this.healthyTimer);
    this.healthyTimer = this.setT(() => { this.attempts = 0; }, this.d.healthyMs ?? HEALTHY_MS);
  }
  onClosed(code: number, reason: string, resumable: boolean): CloseDecision {
    this.clearT(this.healthyTimer); this.clearT(this.retryTimer); this.pending = false;
    const a = closeAction(code, reason);
    if (a.act === 'reconnect' && resumable && this.attempts < this.max) {
      const delay = retryDelay(this.attempts++);
      this.pending = true;
      this.retryTimer = this.setT(() => { this.pending = false; this.d.connect(); }, delay);
      return { retrying: true, reason: a.reason, gaveUp: false };
    }
    const gaveUp = a.act === 'reconnect' && resumable;
    return { retrying: false, reason: a.reason + (gaveUp ? ' (gave up reconnecting)' : ''), gaveUp };
  }
  /** Manual "Retry now". */
  retryNow(): void { this.pending = false; this.clearT(this.retryTimer); this.clearT(this.healthyTimer); this.d.connect(); }
  dispose(): void { this.pending = false; this.clearT(this.retryTimer); this.clearT(this.healthyTimer); }
}
