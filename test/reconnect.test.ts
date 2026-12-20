import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Reconnector, HEALTHY_MS, MAX_RETRIES, retryDelay } from '../src/client/reconnect';
import { loadToken, saveToken, purgeTokens, TOKEN_TTL_MS, type TokenStore } from '../src/client/tabs';

/** A fake socket owner standing in for Net: each connect() creates a socket the test closes by hand. */
function harness() {
  const sockets: { id: number; open: boolean }[] = [];
  const rc: Reconnector = new Reconnector({ connect: () => { sockets.push({ id: sockets.length, open: true }); } });
  return { rc, sockets };
}
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('Reconnector', () => {
  it('a successful join cancels a still-pending retry so it cannot close the healthy socket', () => {
    const { rc, sockets } = harness();
    rc.onClosed(1006, '', true); expect(rc.pending).toBe(true);
    rc.onJoined(); expect(rc.pending).toBe(false);
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(0);
  });
  it('counts watchdog-style 1006 closes against the cap, flags a scheduled retry, and never retries terminal codes', () => {
    const { rc, sockets } = harness();
    for (let i = 0; i < 8; i++) { expect(rc.onClosed(1006, '', true).retrying).toBe(true); expect(rc.pending).toBe(true); vi.runOnlyPendingTimers(); expect(rc.pending).toBe(false); }
    expect(rc.onClosed(1006, '', true)).toMatchObject({ retrying: false, gaveUp: true }); expect(sockets).toHaveLength(8);
    expect(rc.onClosed(4001, '', true).retrying).toBe(false);
    expect(rc.onClosed(1000, 'Match closed', true).retrying).toBe(false);
  });
  it('retries with exponential backoff and gives up after the cap even when every retry rejoins', () => {
    const { rc, sockets } = harness();
    let gaveUp = false;
    for (let i = 0; i < 20 && !gaveUp; i++) {
      const d = rc.onClosed(1006, '', true);
      if (!d.retrying) { gaveUp = true; expect(d.reason).toMatch(/gave up/); break; }
      vi.advanceTimersByTime(retryDelay(i));
      rc.onJoined(); // server accepts the join, then drops us again within the healthy window
      vi.advanceTimersByTime(1000);
    }
    expect(gaveUp).toBe(true);
    expect(sockets.length).toBe(MAX_RETRIES);
  });
  it('waits 500ms, 1s, 2s... up to 8s between attempts', () => {
    const { rc, sockets } = harness();
    rc.onClosed(1006, '', true);
    vi.advanceTimersByTime(499); expect(sockets.length).toBe(0);
    vi.advanceTimersByTime(1); expect(sockets.length).toBe(1);
    rc.onClosed(1006, '', true); vi.advanceTimersByTime(999); expect(sockets.length).toBe(1);
    vi.advanceTimersByTime(1); expect(sockets.length).toBe(2);
    expect(retryDelay(10)).toBe(8000);
  });
  it('keeps retrying when the socket never reaches joined (counter is independent of joined)', () => {
    const { rc, sockets } = harness();
    for (let i = 0; i < 3; i++) { expect(rc.onClosed(1006, '', true).retrying).toBe(true); vi.advanceTimersByTime(8000); }
    expect(sockets.length).toBe(3);
  });
  it('resets the budget only after a sustained healthy period', () => {
    const { rc } = harness();
    rc.onClosed(1006, '', true); vi.advanceTimersByTime(500); rc.onJoined();
    vi.advanceTimersByTime(HEALTHY_MS - 1); expect(rc.attempts).toBe(1);
    vi.advanceTimersByTime(1); expect(rc.attempts).toBe(0);
  });
  it('a drop before the healthy period ends does not reset the counter', () => {
    const { rc } = harness();
    rc.onClosed(1006, '', true); vi.advanceTimersByTime(500); rc.onJoined();
    vi.advanceTimersByTime(HEALTHY_MS - 1000); rc.onClosed(1006, '', true);
    vi.advanceTimersByTime(5000); expect(rc.attempts).toBe(2);
  });
  it('does not retry 4001, 1000, or non-resumable joins', () => {
    for (const code of [4001, 1000]) {
      const { rc, sockets } = harness();
      expect(rc.onClosed(code, '', true).retrying).toBe(false);
      vi.advanceTimersByTime(60_000); expect(sockets.length).toBe(0);
    }
    const { rc, sockets } = harness();
    expect(rc.onClosed(1006, '', false).retrying).toBe(false);
    vi.advanceTimersByTime(60_000); expect(sockets.length).toBe(0);
  });
  it('retryNow connects immediately and cancels the pending timer', () => {
    const { rc, sockets } = harness();
    rc.onClosed(1006, '', true); rc.retryNow(); expect(sockets.length).toBe(1);
    vi.advanceTimersByTime(10_000); expect(sockets.length).toBe(1);
  });
});

function memStore(): TokenStore & { m: Map<string, string> } {
  const m = new Map<string, string>();
  return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k), get length() { return m.size; }, key: (i) => [...m.keys()][i] ?? null };
}
describe('seat token storage', () => {
  it('round-trips and expires tokens, removing expired entries', () => {
    const s = memStore();
    saveToken(s, 'ABCD', 'tok', 1000);
    expect(loadToken(s, 'ABCD', 2000)).toBe('tok');
    expect(loadToken(s, 'ABCD', 1000 + TOKEN_TTL_MS + 1)).toBeUndefined();
    expect(s.m.has('ttp-token-ABCD')).toBe(false);
  });
  it('purge removes expired (or, for copied tabs, all) tokens but keeps other keys', () => {
    const s = memStore();
    saveToken(s, 'AAAA', 'a', 0); saveToken(s, 'BBBB', 'b', TOKEN_TTL_MS); s.setItem('ttp-name', 'x');
    purgeTokens(s, false, TOKEN_TTL_MS + 5);
    expect([...s.m.keys()].sort()).toEqual(['ttp-name', 'ttp-token-BBBB']);
    purgeTokens(s, true);
    expect([...s.m.keys()]).toEqual(['ttp-name']);
  });
  it('treats a legacy plain-string token as expired', () => {
    const s = memStore(); s.setItem('ttp-token-ZZZZ', 'rawtoken');
    expect(loadToken(s, 'ZZZZ')).toBeUndefined(); expect(s.m.size).toBe(0);
  });
});

describe('storage failure guard', () => {
  const broken = (): TokenStore => ({ getItem: () => { throw new Error('denied'); }, setItem: () => { throw new DOMException('quota', 'QuotaExceededError'); }, removeItem: () => { throw new Error('denied'); }, get length(): number { throw new Error('denied'); }, key: () => { throw new Error('denied'); } });
  it('never throws when sessionStorage is exhausted or blocked', () => {
    const s = broken();
    expect(() => saveToken(s, 'ABCD', 'tok')).not.toThrow();
    expect(loadToken(s, 'ABCD')).toBeUndefined();
    expect(() => purgeTokens(s, true)).not.toThrow();
    expect(() => purgeTokens(s)).not.toThrow();
  });
});
