/**
 * Per-tab seat ownership.
 *
 * sessionStorage is copied into duplicated / window.open'd tabs, so "I have a stored token" does not mean "I own the seat".
 * Each tab lineage has a tab id kept in window.name + sessionStorage (both survive reload and same-URL navigation).
 * A live page answers BroadcastChannel queries for its tab id; a page that finds another live holder of its tab id is a
 * copy: it takes a new tab id and discards the inherited seat tokens, joining fresh. A page with no live holder
 * (reload, back/forward, page.goto(sameUrl)) is the legitimate continuation and resumes its seat.
 */
export const TAB_KEY = 'ttp-tab';
export const TOKEN_PREFIX = 'ttp-token-';
export const TOKEN_TTL_MS = 6 * 3600_000;
const CHANNEL = 'ttp-tabs';
const PROBE_MS = 250;

type Msg = { t: 'who'; tab: string; from: string } | { t: 'held'; tab: string; to: string };
const rid = (): string => Math.random().toString(36).slice(2) + Date.now().toString(36);

export interface TokenStore { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void; readonly length: number; key(i: number): string | null }

export function saveToken(s: TokenStore, code: string, token: string, now = Date.now()): void {
  if (token) s.setItem(TOKEN_PREFIX + code, JSON.stringify({ token, at: now }));
}
export function loadToken(s: TokenStore, code: string, now = Date.now()): string | undefined {
  const raw = s.getItem(TOKEN_PREFIX + code);
  if (!raw) return undefined;
  try {
    const v = JSON.parse(raw) as { token?: string; at?: number };
    if (typeof v.token === 'string' && typeof v.at === 'number' && now - v.at < TOKEN_TTL_MS) return v.token;
  } catch { /* legacy plain-string value: treat as expired */ }
  s.removeItem(TOKEN_PREFIX + code);
  return undefined;
}
export function clearToken(s: TokenStore, code: string): void { s.removeItem(TOKEN_PREFIX + code); }
export function purgeTokens(s: TokenStore, all = false, now = Date.now()): void {
  const keys: string[] = [];
  for (let i = 0; i < s.length; i++) { const k = s.key(i); if (k?.startsWith(TOKEN_PREFIX)) keys.push(k); }
  for (const k of keys) { if (all) s.removeItem(k); else loadToken(s, k.slice(TOKEN_PREFIX.length), now); }
}

let channel: BroadcastChannel | null = null;
let myTab = '';
const instance = rid();

/** Resolve this page's tab id and whether it is a copy of a tab that is still alive. Call once at boot. */
export async function claimTab(probeMs = PROBE_MS): Promise<{ tab: string; copied: boolean }> {
  let tab = '';
  try { tab = sessionStorage.getItem(TAB_KEY) || ''; } catch { /* blocked */ }
  if (!tab && /^ttp:/.test(window.name)) tab = window.name.slice(4);
  let copied = false;
  if (tab && typeof BroadcastChannel !== 'undefined') {
    const probe = new BroadcastChannel(CHANNEL);
    copied = await new Promise<boolean>((done) => {
      const t = setTimeout(() => done(false), probeMs);
      probe.onmessage = (e: MessageEvent<Msg>) => { if (e.data.t === 'held' && e.data.tab === tab && e.data.to === instance) { clearTimeout(t); done(true); } };
      probe.postMessage({ t: 'who', tab, from: instance } satisfies Msg);
    });
    probe.close();
  }
  if (!tab || copied) tab = rid();
  myTab = tab;
  try { sessionStorage.setItem(TAB_KEY, tab); } catch { /* blocked */ }
  window.name = 'ttp:' + tab;
  if (typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = (e: MessageEvent<Msg>) => { if (e.data.t === 'who' && e.data.tab === myTab && e.data.from !== instance) channel?.postMessage({ t: 'held', tab: myTab, to: e.data.from } satisfies Msg); };
    // A departing page stops claiming the id immediately so a same-tab successor never mistakes it for a live holder.
    window.addEventListener('pagehide', () => { channel?.close(); channel = null; });
  }
  return { tab, copied };
}
