import { TIMED_OUT_MS, NEXT_ROUND_COUNT_S } from '../shared/protocol';

export interface TimeoutUi { timedOut(): void; count(n: number): void }
export interface Timers { setTimeout(fn: () => void, ms: number): unknown; clearTimeout(h: unknown): void }

/**
 * Round-timeout sequence: "Timed out" alone for TIMED_OUT_MS, then NEXT_ROUND_COUNT_S..1 one second apart
 * (only when another round follows; the final round just keeps "Timed out" until matchend).
 * Returns a cancel function; the server's `round`/`matchend` message should call it.
 */
export function runTimeoutSequence(next: boolean, ui: TimeoutUi, timers: Timers = globalThis): () => void {
  const handles: unknown[] = [];
  ui.timedOut();
  if (next) for (let i = 0; i < NEXT_ROUND_COUNT_S; i++) {
    const n = NEXT_ROUND_COUNT_S - i;
    handles.push(timers.setTimeout(() => ui.count(n), TIMED_OUT_MS + i * 1000));
  }
  return () => { for (const h of handles) timers.clearTimeout(h); handles.length = 0; };
}
