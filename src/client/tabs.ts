/**
 * Per-tab seat ownership.
 *
 * sessionStorage is copied into duplicated / window.open'd tabs, so "I have a stored token" does not mean "I own the seat".
 * Each tab lineage has a tab id kept in window.name + sessionStorage (both survive reload and same-URL navigation).
 * Ownership of a tab id is an exclusive Web Lock held for the page's lifetime (BroadcastChannel nonce arbitration where
 * Web Locks is unavailable, e.g. plain-http LAN origins). A page that cannot obtain the lock within a short wait is a copy:
 * it takes a new tab id and discards the inherited seat tokens, joining fresh. Waiting (instead of ifAvailable) lets a
 * reloaded original outlast its predecessor's lock release, and makes concurrent claimers end with exactly one owner.
 * The lock/channel is released on pagehide (so the page stays bfcache-eligible) and re-validated on pageshow(persisted).
 */
export const TAB_KEY = 'ttp-tab';
export const TOKEN_PREFIX = 'ttp-token-';
export const TOKEN_TTL_MS = 6 * 3600_000;
const CHANNEL = 'ttp-tabs';
const WAIT_MS = 300;

type Msg = { t: 'who'; tab: string; from: string; nonce: number } | { t: 'held'; tab: string; to: string };
const rid = (): string => Math.random().toString(36).slice(2) + Date.now().toString(36);

export interface TokenStore { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void; readonly length: number; key(i: number): string | null }

// Storage can be blocked or exhausted: token bookkeeping must never throw into the caller.
export function saveToken(s: TokenStore, code: string, token: string, now = Date.now()): void {
  if (!token) return;
  try { s.setItem(TOKEN_PREFIX + code, JSON.stringify({ token, at: now })); } catch { /* quota/blocked: play on without resume */ }
}
export function loadToken(s: TokenStore, code: string, now = Date.now()): string | undefined {
  try {
    const raw = s.getItem(TOKEN_PREFIX + code);
    if (!raw) return undefined;
    try {
      const v = JSON.parse(raw) as { token?: string; at?: number };
      if (typeof v.token === 'string' && typeof v.at === 'number' && now - v.at < TOKEN_TTL_MS) return v.token;
    } catch { /* legacy plain-string value: treat as expired */ }
    s.removeItem(TOKEN_PREFIX + code);
  } catch { /* storage blocked */ }
  return undefined;
}
export function clearToken(s: TokenStore, code: string): void { try { s.removeItem(TOKEN_PREFIX + code); } catch { /* ignore */ } }
export function purgeTokens(s: TokenStore, all = false, now = Date.now()): void {
  const keys: string[] = [];
  try { for (let i = 0; i < s.length; i++) { const k = s.key(i); if (k?.startsWith(TOKEN_PREFIX)) keys.push(k); } } catch { return; }
  for (const k of keys) { if (all) clearToken(s, k.slice(TOKEN_PREFIX.length)); else loadToken(s, k.slice(TOKEN_PREFIX.length), now); }
}

const instance = rid();
let myTab = '';
let releaseLock: (() => void) | undefined;
let channel: BroadcastChannel | null = null;

function acquireLock(tab: string, waitMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), waitMs);
    navigator.locks.request('ttp-tab:' + tab, { signal: ac.signal }, () => {
      clearTimeout(timer); resolve(true);
      return new Promise<void>((rel) => { releaseLock = rel; }); // held until pagehide / unload
    }).catch(() => { clearTimeout(timer); resolve(false); });
  });
}
/** Fallback when Web Locks is unavailable: holders answer probes at all times; concurrent claimers defer to the lowest nonce. */
function acquireChannel(tab: string, waitMs: number): Promise<boolean> {
  if (typeof BroadcastChannel === 'undefined') return Promise.resolve(true);
  const ch = new BroadcastChannel(CHANNEL);
  const nonce = Math.random();
  let lost = false, owned = false;
  ch.onmessage = (e: MessageEvent<Msg>) => {
    const d = e.data;
    if (d.tab !== tab) return;
    if (d.t === 'who' && d.from !== instance) {
      if (owned || (!lost && nonce < d.nonce)) ch.postMessage({ t: 'held', tab, to: d.from } satisfies Msg);
      else if (d.nonce < nonce) lost = true;
    } else if (d.t === 'held' && d.to === instance && !owned) lost = true;
  };
  ch.postMessage({ t: 'who', tab, from: instance, nonce } satisfies Msg);
  return new Promise((resolve) => setTimeout(() => {
    if (lost) { ch.close(); resolve(false); return; }
    owned = true; channel = ch; resolve(true);
  }, waitMs));
}
const acquire = (tab: string, waitMs: number): Promise<boolean> =>
  typeof navigator !== 'undefined' && (navigator as { locks?: LockManager }).locks ? acquireLock(tab, waitMs) : acquireChannel(tab, waitMs);

/** Give up ownership (pagehide). Keeps the page bfcache-eligible and lets a same-tab successor take over at once. */
export function releaseTab(): void {
  releaseLock?.(); releaseLock = undefined;
  channel?.close(); channel = null;
}

async function claim(tab: string): Promise<{ tab: string; copied: boolean }> {
  let copied = false;
  if (tab) copied = !(await acquire(tab, WAIT_MS));
  if (!tab || copied) { tab = rid(); await acquire(tab, WAIT_MS); }
  myTab = tab;
  try { sessionStorage.setItem(TAB_KEY, tab); } catch { /* blocked */ }
  window.name = 'ttp:' + tab;
  return { tab, copied };
}

/** Resolve this page's tab id and whether it is a copy of a tab that is still alive. Call once at boot. */
export function claimTab(): Promise<{ tab: string; copied: boolean }> {
  let tab = '';
  try { tab = sessionStorage.getItem(TAB_KEY) || ''; } catch { /* blocked */ }
  if (!tab && /^ttp:/.test(window.name)) tab = window.name.slice(4);
  return claim(tab);
}
/** After a bfcache restore: re-acquire the lease and report whether this page lost its tab id meanwhile. */
export function revalidateTab(): Promise<{ tab: string; copied: boolean }> { return claim(myTab); }
