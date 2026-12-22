import type { Snapshot, Level } from '../sim';
import { CORNERS } from '../sim';
import { runTimeoutSequence } from './timeout';
import { NAME_MAX, NAME_REQUIRED, cleanText, SEAT_COLORS, SEAT_GLYPHS, ROUNDS, type ChatMsg, type LobbyInfo, type ParticipantKind, type Phase, type ServerMsg } from '../shared/protocol';
import { stateJson, stateText } from '../shared/text';
import { Net, api } from './net';
import { exportApi, lobbyPage, parseBoot, replayPage } from './urls';
import { Reconnector } from './reconnect';
import { claimTab, clearToken, loadToken, purgeTokens, releaseTab, revalidateTab, saveToken } from './tabs';
import { DrawView, drawArena, interpSnap, newFx, resizeCanvas } from './render';
import * as snd from './audio';
import { BlockedGate, blockedAttemptDelta } from './blocked';
import { createCelebration } from './confetti';
import { bounceDelta, playBounces } from './bounce';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const boot = parseBoot(location.search);
const viewText = boot.view === 'text';
const wantSpectator = boot.kind === 'spectator';
const wantKind: 'human' | 'agent' = boot.kind === 'agent' ? 'agent' : 'human';
const auto = !!navigator.webdriver;
const INTERP_MS = 100;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text; // user text only ever goes through textContent
  return e;
}

// ---------- state ----------
const net = new Net();
let joinArgs: { code: string; kind: 'human' | 'agent' | 'spectator'; token?: string } | null = null;
let lastChatId = 0, tabChecked = false;
const inputTimes: number[] = [];
const INPUT_PACE = 15; // client cap per second, well under the server's 20 inputs/s gameplay cap and 60 msg/s transport cap
const store = (): Storage | null => { try { return sessionStorage; } catch { return null; } };
let seat = -1, spectator = false, code = '', joined = false, hosting = false;
let phase: Phase = 'lobby';
const celebration = createCelebration();
let level: Level = 'standard';
let round = 1, rounds = ROUNDS;
let info: LobbyInfo | null = null;
let typing = [false, false, false];
let countdown = 0;
let lastSnap: Snapshot | null = null;
const buf: { s: Snapshot; at: number }[] = [];
const fx = newFx();
let lastMatch: { id: string; won: boolean; round: number; timeMs: number } | null = null;
let myHeld = false;
let lastTick = 0;

document.body.dataset.view = viewText ? 'text' : '';
if (auto) $('badge').textContent = 'auto';
else if (wantKind === 'agent') $('badge').textContent = 'agent';

// ---------- lobby ----------
const nameEl = $<HTMLInputElement>('name');
// Identity is per-tab: ?name= wins, else sessionStorage (never localStorage, which every tab of a browser profile shares).
let storedName = '';
try { storedName = sessionStorage.getItem('ttp-name') || ''; } catch { /* storage blocked */ }
nameEl.value = boot.name ?? storedName;
const lobbyErr = (m: string): void => { $('lobby-err').textContent = m; $('code-err').textContent = m; };
const myName = (): string => { const n = cleanText(nameEl.value, NAME_MAX); try { sessionStorage.setItem('ttp-name', n); } catch { /* ignore */ } return n; };
/** The trimmed name, or null (with an inline error and focus on the field) when it is empty: every host/play/join/watch needs one. */
function requireName(): string | null {
  const n = myName();
  nameEl.setAttribute('aria-invalid', n ? 'false' : 'true');
  if (n) return n;
  $('start-screen').classList.remove('hidden'); $('code-screen').classList.add('hidden');
  lobbyErr(NAME_REQUIRED); nameEl.focus();
  return null;
}
nameEl.addEventListener('input', () => { if (cleanText(nameEl.value, NAME_MAX)) { nameEl.setAttribute('aria-invalid', 'false'); if ($('lobby-err').textContent === NAME_REQUIRED) lobbyErr(''); } });
const lvl = (): Level => $<HTMLSelectElement>('level').value as Level;

const storedSeatToken = (c: string): string | undefined => { const st = store(); return tabChecked && st ? loadToken(st, c) : undefined; };
let quickPending = false; // quick-match socket opened but not yet joined (joinArgs is unset or stale until then)
function connectAndJoin(c: string, kind: 'human' | 'agent' | 'spectator' = wantSpectator ? 'spectator' : wantKind, hostToken?: string): void {
  if (!tabChecked) { void tabReady.then(() => connectAndJoin(c, kind, hostToken)); return; } // never join before ownership is (re)validated
  // A player resuming a stored seat keeps its seat's name: the name is only needed for a new identity (matches the server exemption).
  const resuming = kind !== 'spectator' && !hostToken && !!storedSeatToken(c.toUpperCase());
  const name = resuming ? (myName() || undefined) : (requireName() ?? undefined); if (!resuming && !name) return;
  hosting = !!hostToken;
  code = c.toUpperCase();
  joined = false;
  net.open();
  lastChatId = 0; chatLog.replaceChildren(); // a fresh join replays history: drop what a previous identity left behind
  // A stored seat token is only honoured once tab ownership is verified (see tabs.ts): copied tabs have discarded theirs.
  const st = store();
  const token = tabChecked && st ? loadToken(st, code) : undefined;
  joinArgs = { code, kind, token: hostToken ?? token };
  net.send({ t: 'join', code, name, kind, auto: auto || undefined, token: joinArgs.token });
  showGame();
}
$('host').onclick = async () => {
  if (!requireName()) return;
  try {
    const r = await api<{ code: string; hostToken: string }>('/api/create', { level: lvl() });
    // Host: the creator does not take a seat; they only watch the lobby and share the code with three other agents.
    connectAndJoin(r.code, 'spectator', r.hostToken);
  } catch { lobbyErr('could not host'); }
};
$('quick').onclick = () => { if (!tabChecked) { void tabReady.then(() => $('quick').click()); return; } const name = requireName(); if (!name) return; lastChatId = 0; chatLog.replaceChildren(); joined = false; hosting = false; quickPending = true; net.open(); net.send({ t: 'quick', level: lvl(), name, kind: wantKind === 'agent' ? 'agent' : 'human', auto: auto || undefined }); showGame(); };
let codeMode: 'join' | 'watch' = 'join';
/** Swap between the start screen and the code-entry screen (Join / Watch). */
function showCodeScreen(mode: 'join' | 'watch' | null): void {
  lobbyErr('');
  $('start-screen').classList.toggle('hidden', mode !== null);
  $('code-screen').classList.toggle('hidden', mode === null);
  if (mode === null) { $('host').focus(); return; }
  codeMode = mode;
  $('code-title').textContent = mode === 'join' ? 'Join with a code' : 'Watch with a code';
  $('code-go').textContent = mode === 'join' ? 'Join' : 'Watch';
  $<HTMLInputElement>('code').focus();
}
// Join may open without a name: a stored seat token for the typed code resumes nameless, which is only known after the code is entered (connectAndJoin enforces it).
$('goto-join').onclick = () => showCodeScreen('join');
$('goto-watch').onclick = () => { if (requireName()) showCodeScreen('watch'); };
$('code-back').onclick = () => showCodeScreen(null);
$('code-go').onclick = () => { const c = $<HTMLInputElement>('code').value.trim(); if (c.length < 4) lobbyErr('code?'); else connectAndJoin(c, codeMode === 'watch' ? 'spectator' : undefined); };
$<HTMLInputElement>('name').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('host').click(); });
$<HTMLInputElement>('code').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('code-go').click(); else if (e.key === 'Escape') $('code-back').click(); });

/** A join that the server rejected: drop the socket and bring the join controls back. */
function restoreLobby(msg: string): void {
  cancelDisconnect(); quickPending = false;
  net.close();
  net.onclose = () => {};
  overlay(null);
  $('game').classList.add('hidden'); $('lobby').classList.remove('hidden');
  lobbyErr(msg);
}
function showGame(): void {
  $('lobby').classList.add('hidden'); $('game').classList.remove('hidden');
  net.onclose = onClosed;
}

function showDisconnect(reason: string, retrying: boolean): void {
  overlay((o) => {
    o.append(el('div', 'glyph', '⚡'));
    o.append(el('div', '', reason));
    if (retrying) o.append(el('div', 'small', 'Reconnecting…'));
    const b = el('button', '', retrying ? 'Retry now' : 'Reload'); b.onclick = () => { if (retrying) rc.retryNow(); else location.reload(); }; o.append(b);
  });
}
const rc = new Reconnector({ connect: () => reconnect() });
const OVERLAY_DELAY_MS = 1200;
let disconnectTimer = 0, terminal = false, closedByServer = false;
const cancelDisconnect = (): void => { clearTimeout(disconnectTimer); disconnectTimer = 0; };
function onClosed(c: number, reason: string): void {
  if (closedByServer) return; // the server told us why (e.g. lobby timeout): keep that message, never retry
  if (c === 4001 && joinArgs) { const st = store(); if (st) clearToken(st, joinArgs.code); joinArgs = { ...joinArgs, token: undefined }; } // taken over: never reclaim on retry/Reload
  const resumable = !!joinArgs && (joinArgs.kind === 'spectator' || !!joinArgs.token);
  const d = rc.onClosed(c, reason, resumable);
  cancelDisconnect(); terminal = !d.retrying; if (terminal) rc.dispose();
  // Transient drops usually heal on the first retry: hold the ⚡ overlay back so they don't flash. Terminal closes show at once.
  if (d.retrying) disconnectTimer = window.setTimeout(() => { disconnectTimer = 0; showDisconnect(d.reason, true); }, OVERLAY_DELAY_MS);
  else showDisconnect(d.reason, false);
}
// ---------- liveness ----------
const PING_MS = 5000, STALE_MS = 20_000, CONNECT_MS = 10_000;
/** Reconnect now if the socket is gone or silent too long (backgrounded tabs and sleeping laptops stall timers). */
function checkLive(): void {
  // A quick-match has no room to resume, so a connect stuck past the timeout fails back to the lobby instead of re-joining anything.
  if (quickPending && !joined && net.ws?.readyState === 0 && Date.now() - net.lastMsgAt > CONNECT_MS) { restoreLobby('connection failed'); return; }
  if (quickPending) return;
  if (!joinArgs || terminal || !net.ws || rc.pending) return; // a retry is already scheduled; no ws: back at the lobby, nothing to resume
  // Watchdog reconnects go through the same counted policy as real closes, so MAX_RETRIES applies and terminal states stay terminal.
  // A CLOSING socket is about to report its real close code (maybe terminal): wait for it rather than guess.
  if (net.ws.readyState === 2) return;
  if (net.ws.readyState === 0) { if (Date.now() - net.lastMsgAt > CONNECT_MS) onClosed(1006, 'Connection lost'); return; } // CONNECTING stuck too long
  if (net.ws.readyState !== 1 || Date.now() - net.lastMsgAt > STALE_MS) onClosed(1006, 'Connection lost');
}
window.setInterval(() => { checkLive(); if (!terminal && net.ws?.readyState === 1 && joined) net.send({ t: 'ping', c: Date.now() }); }, PING_MS);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkLive(); });
window.addEventListener('online', checkLive);
function reconnect(): void {
  if (!joinArgs || closedByServer) return;
  // Resume with the token the server issued, not the one we first joined with.
  const st = store();
  const token = (st && loadToken(st, joinArgs.code)) || joinArgs.token;
  joined = false; terminal = false;
  net.close(); net.open(true); net.onclose = onClosed;
  net.send({ t: 'join', code: joinArgs.code, name: myName() || undefined, kind: joinArgs.kind, auto: auto || undefined, token });
}
let cancelTimeout: () => void = () => {};
function timedOut(next: boolean): void {
  cancelTimeout();
  const msg = el('div', 'big', 'Timed out'); msg.style.fontSize = '48px';
  const n = el('div', 'big', '');
  cancelTimeout = runTimeoutSequence(next, {
    timedOut: () => overlay((o) => { o.append(msg, n); }),
    count: (k) => { n.textContent = String(k); },
  }, { setTimeout: (f, ms) => window.setTimeout(f, ms), clearTimeout: (h) => window.clearTimeout(h as number) });
}

// ---------- overlay ----------
const ov = $('overlay');
function overlay(fill: ((o: HTMLElement) => void) | null): void {
  ov.replaceChildren();
  if (!fill) { ov.classList.add('hidden'); return; }
  ov.classList.remove('hidden'); fill(ov);
}
function renderWaiting(): void {
  if (phase !== 'lobby' || !info) return;
  const i = info;
  overlay((o) => {
    if (hosting) o.append(el('div', 'small', 'Share this code with three players'));
    o.append(el('div', 'code', i.code));
    const link = `${location.origin}/?code=${i.code}`;
    const a = el('button', '', link); a.onclick = () => { void navigator.clipboard?.writeText(link).catch(() => {}); };
    o.append(a);
    const seats = el('div', 'seats');
    i.seats.forEach((s, k) => { const x = el('span', 'seat' + (s.filled ? ' on' : ''), SEAT_GLYPHS[k]); x.style.color = SEAT_COLORS[k]; seats.append(x); });
    o.append(seats);
    const sp = el('a', 'small', 'spectate'); (sp as HTMLAnchorElement).href = `/?code=${i.code}&kind=spectator`; o.append(sp);
  });
}
function renderEnd(): void {
  const m = lastMatch; if (!m) return;
  overlay((o) => {
    o.append(el('div', 'glyph', m.won ? '✓' : '✗'));
    o.append(el('div', '', m.won ? `${m.round}/${rounds} · ${(m.timeMs / 1000).toFixed(1)}s` : `${rounds}/${rounds}`));
    const row = el('div');
    const link = (t: string, href: string, dl?: boolean): void => { const a = el('a', '', t); a.href = href; if (dl) a.setAttribute('download', ''); else a.target = '_blank'; row.append(a); };
    link('replay', replayPage(m.id));
    link('json', exportApi(m.id, 'json'), true);
    link('md', exportApi(m.id, 'md'), true);
    link('csv', exportApi(m.id, 'csv'), true);
    const share = el('button', '', '⇪');
    share.onclick = () => { const t = `Trap the Puck · ${m.won ? 'caught in round ' + m.round + ' (' + (m.timeMs / 1000).toFixed(1) + 's)' : 'not this time'} · ${location.origin}${replayPage(m.id)}`; void navigator.clipboard?.writeText(t).catch(() => {}); share.textContent = '✓'; };
    row.append(share);
    o.append(row);
    // Same-tab navigation to the lobby (what the rematch fallback already does); the match socket is finished, and spectators get it too.
    const lobby = el('a', 'lobby-link', '← lobby'); (lobby as HTMLAnchorElement).href = lobbyPage; o.append(lobby);
    if (!spectator) {
      const again = el('button', 'primary', '↻');
      again.onclick = async () => {
        try { const r = await api<{ code: string }>('/api/rematch', { code }); location.href = `/?code=${r.code}${wantKind === 'agent' ? '&kind=agent' : ''}`; }
        catch { location.href = '/'; }
      };
      o.append(again);
    }
  });
}

// ---------- messages ----------
net.onmsg = (m: ServerMsg): void => {
  switch (m.t) {
    case 'joined':
      joined = true; quickPending = false; rc.onJoined(); cancelDisconnect(); overlay(null);
      joinArgs = { code: m.code, kind: m.spectator ? 'spectator' : (joinArgs?.kind === 'agent' || wantKind === 'agent' ? 'agent' : 'human'), token: m.token || joinArgs?.token };
      seat = m.spectator ? -1 : m.seat; spectator = m.spectator; code = m.code;
      { const st = store(); if (st) saveToken(st, m.code, m.token); }
      document.body.dataset.joins = String(Number(document.body.dataset.joins || 0) + 1);
      document.body.dataset.seat = String(seat); document.body.dataset.spectator = spectator ? '1' : '0';
      break;
    case 'lobby':
      info = m.info; phase = m.info.phase; level = m.info.level; rounds = m.info.rounds; round = Math.max(1, m.info.round);
      if (phase === 'lobby') renderWaiting();
      else if (phase === 'between' || phase === 'playing') { if (phase === 'playing') overlay(null); }
      break;
    case 'countdown':
      phase = 'countdown'; countdown = m.n; buf.length = 0;
      overlay((o) => o.append(el('div', 'big', String(m.n)))); snd.sCount(m.n <= 0);
      if (m.n <= 0) overlay(null);
      break;
    case 'round': {
      cancelTimeout();
      round = m.round; rounds = m.rounds; level = m.level; phase = 'playing'; buf.length = 0; lastSnap = null;
      fx.winAt = 0; fx.ghost = fx.ripple = null;
      if (myHeld) padB.classList.remove('down');
      myHeld = false; fx.localHeld = [false, false, false]; // the server starts every round with B released
      overlay(null); break; }
    case 'snap': onSnap(m.s, m.typing); break;
    case 'chat':
      if (m.m.id > 0) { if (m.m.id <= lastChatId) break; lastChatId = m.m.id; } // reconnect replays history
      addChat(m.m); break;
    case 'roundend':
      if (m.result === 'won') { snd.stopLoops(); fx.winAt = performance.now(); if (celebration.won(m.round)) snd.sSnap(); }
      phase = m.result === 'won' ? 'celebrating' : 'between';
      if (m.result === 'won') overlay((o) => o.append(el('div', 'glyph', '✓')));
      else timedOut(m.round < rounds);
      break;
    case 'matchend':
      cancelTimeout(); celebration.end();
      phase = 'over'; lastMatch = { id: m.id, won: m.result.won, round: m.result.round, timeMs: m.result.timeMs };
      setTimeout(renderEnd, 900); snd.stopLoops(); break;
    case 'err':
      if (!joined && joinArgs?.token && m.msg === 'Seat token expired' && !joinArgs.kind.startsWith('s')) { const st = store(); if (st) clearToken(st, joinArgs.code); joinArgs = { ...joinArgs, token: undefined };
        if (!myName()) { $<HTMLInputElement>('code').value = joinArgs.code; codeMode = 'join'; restoreLobby(NAME_REQUIRED); requireName(); break; } // expired seat and no name: ask for one, keep the code
        net.send({ t: 'join', code: joinArgs.code, name: myName() || undefined, kind: joinArgs.kind, auto: auto || undefined }); break; }
      if (!joined) restoreLobby(m.msg); else if ($('lobby').classList.contains('hidden')) addChat({ id: -1, tick: 0, round: 0, seat: -1, name: '', kind: 'human', text: m.msg, system: true }); else lobbyErr(m.msg); break;
    case 'closed':
      closedByServer = true; terminal = true; rc.dispose(); cancelDisconnect(); cancelTimeout(); snd.stopLoops();
      overlay((o) => {
        o.append(el('div', '', m.msg));
        const b = el('button', '', 'Back to menu'); b.onclick = () => location.assign('/'); o.append(b);
      }); break;
    case 'pong': break;
  }
};

const blockedGate = new BlockedGate();
function onSnap(s: Snapshot, ty: boolean[]): void {
  const now = performance.now();
  const prev = lastSnap;
  typing = ty && ty.length === 3 ? ty : [false, false, false];
  if (phase !== 'playing' && s.status === 'playing') { phase = 'playing'; overlay(null); }
  if (prev) {
    playBounces(bounceDelta(prev.bounces, s.bounces), snd.sBounce);
    if (s.jumps > prev.jumps) {
      fx.ghost = { x: prev.puck.x, y: prev.puck.y, t: now }; fx.ripple = { x: s.puck.x, y: s.puck.y, t: now + 350 }; snd.sJump();
    }
    for (let i = 0; i < 3; i++) {
      if (s.ageA[i] >= 0 && (prev.ageA[i] < 0 || s.ageA[i] < prev.ageA[i])) { fx.flashA[i] = now - s.ageA[i]; if (i !== seat) snd.sClick(); }
      if (i === seat && blockedAttemptDelta(prev.blockedAttempts?.[i], s.blockedAttempts?.[i]) > 0 && blockedGate.hit(true, now)) snd.sBlocked();
    }
  }
  const w = s.links[seat]?.working;
  snd.sWhir(!!w && s.links[seat].mode === 'bar');
  snd.sHold(s.capture);
  if (s.links.some((l) => l.working && l.mode === 'rope') && now - lastTick > 90) { lastTick = now; snd.sTick(); }
  lastSnap = s;
  buf.push({ s, at: now });
  if (buf.length > 40) buf.shift();
}

// ---------- chat ----------
const chatLog = $('chat-log');
function addChat(m: ChatMsg): void {
  if (m.system && m.text === 'Work together.') return; // shown permanently above the input
  const row = el('div', m.system || m.seat < 0 ? 'm sys' : 'm');
  if (!m.system && m.seat >= 0) {
    const who = el('span', 'who', `${SEAT_GLYPHS[m.seat] ?? '?'} ${m.name}`);
    who.style.color = SEAT_COLORS[m.seat] ?? '#fff';
    const tag = kindTag(m.kind); if (tag) row.append(tag);
    row.append(who);
  }
  row.append(document.createTextNode(m.text)); // text node: never HTML
  chatLog.append(row);
  while (chatLog.childElementCount > 300) chatLog.firstElementChild?.remove();
  chatLog.scrollTop = chatLog.scrollHeight;
}
function kindTag(k: ParticipantKind): HTMLElement | null {
  const t = k === 'agent' ? 'agent' : k === 'auto' ? 'auto' : '';
  return t ? el('span', 'tag', t) : null;
}
const chatInput = $<HTMLInputElement>('chat-input');
let typingOn = false, typingTimer = 0;
const setTyping = (on: boolean): void => { if (on !== typingOn) { typingOn = on; net.send({ t: 'typing', on }); } };
chatInput.addEventListener('input', () => { setTyping(chatInput.value.length > 0); clearTimeout(typingTimer); typingTimer = window.setTimeout(() => setTyping(false), 2000); });
chatInput.addEventListener('blur', () => setTyping(false));
chatInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    const t = chatInput.value.trim();
    if (t) net.send({ t: 'chat', text: t });
    chatInput.value = ''; setTyping(false); e.preventDefault();
  }
  e.stopPropagation();
});
const chatBox = $('chat');
const phoneLayout = (): boolean => getComputedStyle($('chat-toggle')).display !== 'none';
chatBox.addEventListener('click', (e) => {
  if (!phoneLayout()) return;
  const open = document.body.classList.contains('chat-open');
  if (!open) { document.body.classList.add('chat-open'); setTimeout(() => { if (seat >= 0) chatInput.focus(); }, 50); }
  else if ((e.target as HTMLElement).closest('#chat-toggle')) { document.body.classList.remove('chat-open'); chatInput.blur(); }
});

// ---------- pads ----------
const padA = $('pad-A'), padB = $('pad-B');
const locked = (): boolean => !!lastSnap && lastSnap.driver >= 0 && lastSnap.driver !== seat;
const canPlay = (): boolean => seat >= 0 && !spectator && phase === 'playing';
/** Sliding 1s window; releases (Bu) always pass so B can never stick, but still count. */
function pace(release = false): boolean {
  const t = performance.now();
  while (inputTimes.length && t - inputTimes[0] >= 1000) inputTimes.shift();
  if (!release && inputTimes.length >= INPUT_PACE) return false;
  inputTimes.push(t); return true;
}
function pressA(): void {
  if (!canPlay() || !pace()) return;
  net.send({ t: 'in', k: 'A' }); fx.flashA[seat] = performance.now(); snd.sClick();
}
function downB(): void {
  if (!canPlay() || myHeld || locked() || !pace()) return;
  myHeld = true; fx.localHeld[seat] = true; padB.classList.add('down'); net.send({ t: 'in', k: 'Bd' }); snd.sClick();
}
function upB(): void {
  if (!myHeld) return;
  myHeld = false; fx.localHeld[seat] = false; padB.classList.remove('down'); pace(true); net.send({ t: 'in', k: 'Bu' });
}
let lastPtrA = 0;
padA.addEventListener('pointerdown', (e) => { e.preventDefault(); lastPtrA = performance.now(); padA.classList.add('down'); pressA(); });
const clrA = (): void => padA.classList.remove('down');
padA.addEventListener('pointerup', clrA); padA.addEventListener('pointercancel', clrA); padA.addEventListener('pointerleave', clrA);
padA.addEventListener('click', () => { if (performance.now() - lastPtrA > 500) pressA(); }); // synthetic clicks (agents)
padB.addEventListener('pointerdown', (e) => { e.preventDefault(); try { padB.setPointerCapture(e.pointerId); } catch { /* ignore */ } downB(); });
padB.addEventListener('pointerup', upB); padB.addEventListener('pointercancel', upB); padB.addEventListener('lostpointercapture', upB);
padB.addEventListener('contextmenu', (e) => e.preventDefault()); padA.addEventListener('contextmenu', (e) => e.preventDefault());
window.addEventListener('blur', upB);
window.addEventListener('keydown', (e) => {
  if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
  const t = e.target as HTMLElement | null;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return;
  const k = e.key.toLowerCase();
  if (k === 'a') { padA.classList.add('down'); pressA(); } else if (k === 'b') downB();
});
window.addEventListener('keyup', (e) => { const k = e.key.toLowerCase(); if (k === 'a') clrA(); else if (k === 'b') upB(); });
$('mute').onclick = () => { snd.setMuted(!snd.isMuted()); $('mute').style.opacity = snd.isMuted() ? '.4' : '1'; };

// ---------- render loop ----------
const canvas = $<HTMLCanvasElement>('arena');
const ctx = canvas.getContext('2d')!;
const idleSnap: Snapshot | null = null;
function current(now: number): Snapshot | null {
  if (!buf.length) return idleSnap;
  const t = now - INTERP_MS;
  if (t <= buf[0].at) return buf[0].s;
  for (let i = buf.length - 1; i > 0; i--) {
    if (buf[i - 1].at <= t) {
      const a = buf[i - 1], b = buf[i];
      if (t >= b.at) return b.s;
      return interpSnap(a.s, b.s, (t - a.at) / Math.max(1, b.at - a.at));
    }
  }
  return buf[buf.length - 1].s;
}
const mmss = (ms: number): string => { const t = Math.ceil(ms / 1000); return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; };
function frame(now: number): void {
  const { w, h } = resizeCanvas(canvas);
  const s = current(now);
  const v: DrawView = { snap: s ?? emptyView(), typing, level, now, fx };
  drawArena(ctx, w, h, v);
  if (lastSnap) $('clock').textContent = mmss(lastSnap.clockMs);
  requestAnimationFrame(frame);
}
function emptyView(): Snapshot {
  // pre-game: bare triangle with idle links so the arena is not empty
  const d = (i: number): number => Math.hypot(CORNERS[i].x, CORNERS[i].y);
  return { tick: 0, status: 'playing', trap: { x: 0, y: 0 }, puck: { x: 9999, y: 9999 }, driver: -1, held: [false, false, false], ageA: [-1, -1, -1], ageB: [-1, -1, -1], capture: 0, clockMs: 0, jumpInMs: -1, jumps: 0, bounces: 0, blockedAttempts: [0, 0, 0],
    links: [0, 1, 2].map((i) => ({ mode: 'rope' as const, L: d(i) + 20, dist: d(i), slack: 20, contact: false, strain: false, blockers: [], working: false })) };
}
requestAnimationFrame(frame);

// round dots + pad B lock glyph (cheap DOM updates at 10 Hz) + text mirror
function status(): string { return phase === 'between' ? 'between' : phase; }
setInterval(() => {
  const typers = typing.map((t, k) => (t && k !== seat ? SEAT_GLYPHS[k] : '')).filter(Boolean).join(' ');
  $('chat-typing').textContent = typers ? typers + ' …' : '';
  $('rounds').textContent = '●'.repeat(Math.min(round, rounds)) + '○'.repeat(Math.max(0, rounds - round));
  const lk = locked();
  padB.dataset.locked = lk ? '1' : '0';
  $('pad-B-label').textContent = lk && lastSnap ? SEAT_GLYPHS[lastSnap.driver] : 'B';
  (padB as HTMLButtonElement).setAttribute('aria-disabled', lk ? 'true' : 'false');
  const st = { status: status(), level, round, rounds, you: seat, snap: current(performance.now()) ?? lastSnap }; // same rendered state as the canvas
  const mirror = $('arena-state');
  mirror.textContent = stateText(st);
  mirror.dataset.state = JSON.stringify(stateJson(st));
}, 100);

// ---------- boot ----------
// bfcache: drop the lease and sockets on pagehide (keeps the page eligible); on a restore, re-validate ownership before rejoining.
window.addEventListener('pagehide', () => { rc.dispose(); net.close(); releaseTab(); });
/** Ownership gate: every join waits for it, so no page ever uses a token before its lease is (re)validated. */
let tabReady: Promise<void> = Promise.resolve();
function validateTab(check: Promise<{ copied: boolean }>): Promise<{ copied: boolean }> {
  tabChecked = false;
  const r = check.then((v) => {
    const st = store();
    if (st) purgeTokens(st, v.copied); // copied tab: drop inherited seats; otherwise just expire old tokens
    if (v.copied && joinArgs && joinArgs.kind !== 'spectator') joinArgs = { ...joinArgs, token: undefined };
    tabChecked = true;
    return v;
  });
  tabReady = r.then(() => {});
  return r;
}
window.addEventListener('pageshow', (e) => {
  if (!e.persisted) return;
  // EVERY restored page re-acquires its lease, whether or not it had joined (an idle lobby may join later with a stale identity).
  void validateTab(revalidateTab()).then(({ copied }) => {
    if (!joinArgs || $('game').classList.contains('hidden')) return;
    if (copied && joinArgs.kind !== 'spectator') connectAndJoin(joinArgs.code, joinArgs.kind); else reconnect();
  });
});
void validateTab(claimTab()).then(() => { if (!boot.code) return;
  // A shared link without a name: keep the start screen, prefill the code, and ask for the name (Join/Watch then opens the code screen).
  $<HTMLInputElement>('code').value = boot.code; // keep the invite code prefilled even if the resume falls through to the name prompt
  const resumable = !wantSpectator && !!storedSeatToken(boot.code.toUpperCase());
  if (!myName() && !resumable) { codeMode = wantSpectator ? 'watch' : 'join'; requireName(); return; }
  connectAndJoin(boot.code);
});
