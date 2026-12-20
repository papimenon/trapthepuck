import type { WebSocket } from 'ws';
import { randomBytes } from 'node:crypto';
import {
  type InputKind, type Level, type RoundLog, type SimState, TICK_HZ, createSim, snapshot,
  stepSim, type InputEvent, ROUND_TICKS,
} from '../sim';
import { roundSeed } from '../sim/rng';
import {
  CELEBRATION_MS, CHAT_BUDGET, CHAT_MAX, LEVEL_SCHEME, TIMEOUT_BETWEEN_MS, type ChatMsg, INSTRUCTION, type LobbyInfo, type MatchRecord, NAME_MAX,
  type ParticipantKind, type ParticipantChange, type Phase, ROUNDS, type SeatInfo, type ServerMsg, cleanText,
} from '../shared/protocol';

/** How long a lobby may wait for all three seats to fill before the room is shut down. */
export const LOBBY_TIMEOUT_MS = 5 * 60_000;
/** How long a finished match stays viewable after it ends. */
export const LOBBY_TTL = 15 * 60_000;
/** Empty rooms survive this long so a dropped single human can reconnect (client retries start at 500ms). */
export const EMPTY_GRACE_MS = 15_000;
/** A dropped seat is only announced as left (and the lobby re-pushed) after this long, so quick reconnects are invisible. */
export const LEFT_GRACE_MS = 5000;
export const LOBBY_CLOSED_MSG = 'This lobby was closed because not all players joined within 5 minutes.';
export const INPUT_CAP = 20;
export const CHAT_GAP_MS = 1000;
const COUNTDOWN_MS = 3000;

export interface RoomOpts { level: Level; quick: boolean; chatBudget: boolean; roundTicks: number; fast?: boolean }
interface Player {
  name: string; kind: ParticipantKind; ws: WebSocket | null; token: string;
  emptySince: number | null; leftAt: number | null; lastChat: number; roundChats: number; inputWin: number[];
  typingUntil: number; bHeld: boolean;
}
interface Spectator { ws: WebSocket }

/** Why the server itself tore a socket down (terminate() gives no close code); read by the close logger. */
export const closeCause = new WeakMap<WebSocket, string>();

export function send(ws: WebSocket | null, message: ServerMsg): void {
  if (!ws || ws.readyState !== 1) return;
  // Bound memory for a peer that stops reading snapshots.
  if (ws.bufferedAmount > 1024 * 1024) { closeCause.set(ws, 'server:backpressure'); ws.terminate(); return; }
  ws.send(JSON.stringify(message));
}

export class Room {
  createdAt: number;
  seats: (Player | null)[] = [null, null, null];
  specs = new Set<Spectator>();
  phase: Phase = 'lobby';
  round = 0; sim: SimState | null = null; events: InputEvent[] = []; queue: InputEvent[] = [];
  logs: RoundLog[] = []; chat: ChatMsg[] = []; chatId = 0; matchSeed: number;
  participants: ParticipantChange[] = [];
  winTimeMs = 0;
  phaseAt = 0; simClock = 0; lastSnapAt = 0; countN = 0; host = -1;
  onFinish: (m: MatchRecord) => void = () => {};
  finished = false; record: MatchRecord | null = null; id = randomBytes(12).toString('hex');
  private hadConnectedPlayer = false;
  private lobbyClosed = false;
  /** Secret handed to the match creator (who is a spectator, not a seat) so they can still be recognised as the host. */
  readonly hostToken = randomBytes(16).toString('hex');

  constructor(public code: string, public opts: RoomOpts, private now = Date.now) {
    this.createdAt = now();
    this.matchSeed = randomBytes(4).readUInt32LE(0);
    this.sys(INSTRUCTION);
  }

  get expiresAt(): number { return this.createdAt + LOBBY_TIMEOUT_MS; }
  /** Seated players (humans and remote agents) with a live connection. */
  humans(): number { return this.seats.filter((p) => p?.ws?.readyState === 1).length; }
  filled(): number { return this.seats.filter(Boolean).length; }
  tickNow(): number { return this.sim?.tick ?? 0; }
  owns(ws: WebSocket, seat: number): boolean { return seat >= 0 && this.seats[seat]?.ws === ws; }
  canResume(token?: string): boolean { return !!token && this.seats.some((p) => p?.token === token); }

  bcast(m: ServerMsg, except?: WebSocket): void {
    for (const p of this.seats) if (p?.ws !== except) send(p?.ws ?? null, m);
    for (const s of this.specs) if (s.ws !== except) send(s.ws, m);
  }
  sys(text: string, except?: WebSocket): void {
    const m: ChatMsg = { id: ++this.chatId, tick: this.tickNow(), round: this.round, seat: -1, name: '', kind: 'human', text, system: true };
    this.chat.push(m); this.bcast({ t: 'chat', m }, except);
  }
  info(): LobbyInfo {
    const seats: SeatInfo[] = this.seats.map((p) => p
      ? { filled: true, name: p.name, kind: p.kind, connected: !!p.ws }
      : { filled: false, name: '', kind: 'human', connected: false });
    return { code: this.code, level: this.opts.level, quick: this.opts.quick, phase: this.phase, seats, host: this.host, expiresAt: this.expiresAt, chatBudget: this.opts.chatBudget, round: this.round, rounds: ROUNDS };
  }
  pushLobby(): void { this.bcast({ t: 'lobby', info: this.info() }); }
  private player(name: string, kind: ParticipantKind, ws: WebSocket | null): Player {
    return { name, kind, ws, token: randomBytes(24).toString('hex'), emptySince: null, leftAt: null,
      lastChat: -Infinity, roundChats: 0, inputWin: [], typingUntil: 0, bHeld: false };
  }
  private remember(seat: number): void {
    const p = this.seats[seat]!;
    this.participants.push({ seat, name: p.name, kind: p.kind, round: this.round, tick: this.tickNow() });
  }
  join(ws: WebSocket, o: { name?: string; kind?: string; auto?: boolean; token?: string }): { seat: number; token: string; spectator: boolean; host?: boolean } | null {
    const now = this.now();
    if (this.finished && !this.record) { send(ws, { t: 'err', msg: 'Match closed' }); return null; }
    if (o.kind !== 'spectator' && o.token) {
      // Flush an expired pending 'left' first (it may free the seat in the lobby), then resolve the seat, so the
      // decision below sees the true announced state. A rejoin inside the grace period is invisible: neither 'left' nor 'back'.
      this.flushLeft(now);
      const i = this.seats.findIndex((p) => !!p && p.token === o.token);
      if (i < 0) { send(ws, { t: 'err', msg: 'Seat token expired' }); return null; }
      const p = this.seats[i]!;
      const previous = p.ws;
      // Silent if the old socket was never seen to leave (replacement beat its close event) or its 'left' is still pending.
      const silent = !!previous || p.leftAt !== null;
      p.ws = ws; p.emptySince = null; p.leftAt = null;
      if (ws.readyState === 1) this.hadConnectedPlayer = true;
      if (previous && previous !== ws) previous.close(4001, 'Seat reconnected');
      if (this.host < 0) this.host = i;
      if (!silent && this.phase !== 'over') this.sys(`Player${i + 1} is back`, ws);
      this.welcome(ws, i); this.pushLobby();
      return { seat: i, token: p.token, spectator: false };
    }
    if (this.phase === 'lobby' && now >= this.expiresAt) { send(ws, { t: 'err', msg: 'Match code expired' }); return null; }
    const seat = this.phase === 'lobby' && o.kind !== 'spectator' ? this.seats.findIndex((p) => !p) : -1;
    if (seat < 0) {
      if (this.specs.size >= 100) { send(ws, { t: 'err', msg: 'Spectator limit reached' }); return null; }
      this.specs.add({ ws }); this.welcome(ws, -1);
      return { seat: -1, token: '', spectator: true, host: !!o.token && o.token === this.hostToken };
    }
    const kind: ParticipantKind = o.auto ? 'auto' : o.kind === 'agent' ? 'agent' : 'human';
    const p = this.player(cleanText(o.name, NAME_MAX) || 'Player', kind, ws);
    this.seats[seat] = p; this.remember(seat);
    if (ws.readyState === 1) this.hadConnectedPlayer = true;
    if (this.host < 0) this.host = seat;
    this.sys(`Player${seat + 1} joined`, ws);
    this.welcome(ws, seat); this.pushLobby();
    return { seat, token: p.token, spectator: false };
  }
  private welcome(ws: WebSocket, seat: number): void {
    send(ws, { t: 'joined', code: this.code, seat, token: seat >= 0 ? this.seats[seat]!.token : '', spectator: seat < 0 });
    send(ws, { t: 'lobby', info: this.info() });
    for (const m of this.chat.slice(-60)) send(ws, { t: 'chat', m });
    if (this.phase === 'countdown') send(ws, { t: 'countdown', n: this.countN });
    if (this.sim) {
      send(ws, { t: 'round', round: this.round, rounds: ROUNDS, level: this.opts.level, roundTicks: this.sim.roundTicks });
      send(ws, { t: 'snap', s: snapshot(this.sim), round: this.round, typing: this.typing() });
    }
    if (this.phase === 'celebrating') send(ws, { t: 'roundend', round: this.round, result: 'won', timeMs: this.winTimeMs });
    if (this.record) send(ws, { t: 'matchend', id: this.id, result: this.record.result, level: this.opts.level, code: this.code });
  }
  leave(ws: WebSocket): void {
    for (const s of this.specs) if (s.ws === ws) this.specs.delete(s);
    const i = this.seats.findIndex((p) => p?.ws === ws);
    if (i < 0) return;
    const p = this.seats[i]!;
    p.ws = null; p.emptySince = this.now(); p.leftAt = p.emptySince; p.typingUntil = 0; p.bHeld = false;
    // This server-generated release is logged even when the player exhausted the input cap.
    if (this.phase === 'playing') this.queue.push({ tick: 0, seat: i, kind: 'Bu' });
    if (this.host === i) this.host = this.seats.findIndex((p) => !!p?.ws);
    // The 'left' message and lobby push are deferred to flushLeft() after LEFT_GRACE_MS.
  }
  private flushLeft(now: number, force = false): void {
    let changed = false;
    this.seats.forEach((p, i) => {
      if (!p || p.leftAt === null || p.ws || (!force && now - p.leftAt < LEFT_GRACE_MS)) return;
      p.leftAt = null;
      if (this.phase !== 'over') { this.sys(`Player${i + 1} left`); changed = true; }
      // Before the game starts a leaver's seat is freed so someone else can take it and the lobby can still fill.
      if (this.phase === 'lobby') { this.seats[i] = null; if (this.host === i || this.host < 0) this.host = this.seats.findIndex((q) => !!q?.ws); }
    });
    if (changed) this.pushLobby();
  }
  input(seat: number, k: InputKind): boolean {
    const p = this.seats[seat];
    if (!p || this.phase !== 'playing' || this.sim?.status !== 'playing' || !['A', 'Bd', 'Bu'].includes(k)) return false;
    const now = this.now();
    p.inputWin = p.inputWin.filter((t) => now - t < 1000);
    // A release paired with an accepted press must never leave B stuck down.
    if (p.inputWin.length >= INPUT_CAP && !(k === 'Bu' && p.bHeld)) return false;
    if (k === 'Bd') p.bHeld = true;
    if (k === 'Bu') p.bHeld = false;
    p.inputWin.push(now); this.queue.push({ tick: 0, seat, kind: k });
    return true;
  }
  chatFrom(seat: number, raw: string): boolean {
    const p = this.seats[seat];
    if (!p || this.phase === 'over' || this.celebrationEnded()) return false;
    const text = cleanText(raw, CHAT_MAX), now = this.now();
    if (!text || now - p.lastChat < CHAT_GAP_MS || (this.opts.chatBudget && p.roundChats >= CHAT_BUDGET)) return false;
    p.lastChat = now; p.roundChats++; p.typingUntil = 0;
    const m: ChatMsg = { id: ++this.chatId, tick: this.tickNow(), round: this.round, seat, name: p.name, kind: p.kind, text };
    this.chat.push(m);
    this.bcast({ t: 'chat', m, left: this.opts.chatBudget ? CHAT_BUDGET - p.roundChats : undefined });
    return true;
  }
  /** True once the celebration deadline has passed, even before update() has finished the match. */
  private celebrationEnded(): boolean { return this.phase === 'celebrating' && this.now() - this.phaseAt >= CELEBRATION_MS; }
  typing(): boolean[] { const now = this.now(); return this.seats.map((p) => !!p && p.typingUntil > now); }
  setTyping(seat: number, on: boolean): void {
    const p = this.seats[seat];
    if (p && this.phase !== 'over' && !this.celebrationEnded()) p.typingUntil = on ? this.now() + 3000 : 0;
  }
  private startCountdown(now: number): void {
    this.phase = 'countdown'; this.countN = 3; this.phaseAt = now;
    this.bcast({ t: 'countdown', n: 3 }); this.pushLobby();
  }
  /** Someone left during the countdown: never start short-handed. Free the vacated seats and go back to the lobby. */
  private abortCountdown(): void {
    this.seats.forEach((p, i) => { if (p && p.ws?.readyState !== 1) this.seats[i] = null; });
    this.host = this.seats.findIndex((p) => !!p?.ws);
    this.phase = 'lobby'; this.countN = 0;
    this.sys('A player left: waiting for three players');
    this.pushLobby();
  }
  private startRound(now: number): void {
    this.round++;
    this.sim = createSim({ seed: roundSeed(this.matchSeed, this.round), level: this.opts.level, roundTicks: this.opts.roundTicks });
    this.events = []; this.queue = []; this.phase = 'playing'; this.simClock = now; this.lastSnapAt = now;
    for (const p of this.seats) if (p) { p.roundChats = 0; p.inputWin = []; p.typingUntil = 0; p.bHeld = false; }
    this.sys(`Round ${this.round}`);
    this.bcast({ t: 'round', round: this.round, rounds: ROUNDS, level: this.opts.level, roundTicks: this.sim.roundTicks });
    this.pushLobby();
  }
  private endRound(now: number): void {
    const s = this.sim!;
    const result = s.status === 'won' ? 'won' : 'timeout';
    this.logs.push({ round: this.round, seed: s.seed, level: s.level, roundTicks: s.roundTicks, events: this.events, ticks: s.tick, result });
    const timeMs = Math.round(s.endTick * 1000 / TICK_HZ);
    this.bcast({ t: 'roundend', round: this.round, result, timeMs });
    this.sys(result === 'won' ? 'Done' : 'Time');
    if (result === 'won') this.startCelebration(now, timeMs);
    else if (this.round >= ROUNDS) this.finish(false, timeMs);
    else { this.phase = 'between'; this.phaseAt = now; this.pushLobby(); }
  }
  /** Success only: keep the match open for CELEBRATION_MS (chat allowed), then finish() as before. Runs once per match. */
  private startCelebration(now: number, timeMs: number): void {
    if (this.phase === 'celebrating' || this.finished) return;
    this.phase = 'celebrating'; this.phaseAt = now; this.winTimeMs = timeMs;
    for (const p of this.seats) if (p) { p.roundChats = 0; p.lastChat = -Infinity; }
    this.sys(`You trapped the puck! For the next ${CELEBRATION_MS / 1000} seconds you may optionally send a short celebratory message to your teammates, or just enjoy it.`);
    this.pushLobby();
  }
  finish(won: boolean, timeMs: number, aborted = false): void {
    if (this.finished) return;
    this.finished = true; this.phase = 'over'; this.phaseAt = this.now();
    // Empty rooms and abandoned pre-game lobbies are not matches.
    if (!this.hadConnectedPlayer || this.round === 0) { this.pushLobby(); return; }
    const record: MatchRecord = {
      levelScheme: LEVEL_SCHEME, id: this.id, code: this.code, seed: this.matchSeed, level: this.opts.level, quick: this.opts.quick,
      createdAt: this.createdAt, finishedAt: this.now(), aborted,
      seats: this.seats.map((p) => ({ name: p?.name ?? '', kind: p?.kind ?? 'human' })),
      participants: this.participants.slice(), rounds: this.logs.slice(), chat: this.chat.slice(),
      result: { won, round: this.round, timeMs }, chatBudget: this.opts.chatBudget,
    };
    this.record = record;
    this.onFinish(record);
    this.bcast({ t: 'matchend', id: this.id, result: record.result, level: this.opts.level, code: this.code });
    this.pushLobby();
  }
  abort(): void {
    if (this.finished) return;
    this.flushLeft(this.now(), true);
    if (this.phase === 'celebrating') { this.finish(true, this.winTimeMs); return; } // the win already happened
    if (this.sim?.status === 'playing') this.logs.push({ round: this.round, seed: this.sim.seed, level: this.sim.level, roundTicks: this.sim.roundTicks, events: this.events, ticks: this.sim.tick, result: 'aborted' });
    this.finish(false, 0, true);
  }
  /** Lobby never filled in time: tell everyone why. The caller (Rooms.update) then closes the sockets and drops the room. */
  private closeLobby(): void {
    if (this.finished) return;
    this.lobbyClosed = true; this.finished = true; this.phase = 'over'; this.phaseAt = this.now();
    this.bcast({ t: 'closed', reason: 'lobby-timeout', msg: LOBBY_CLOSED_MSG });
  }
  /** Global timer; false means memberships should be closed and the room removed. */
  update(now: number): boolean {
    if (this.lobbyClosed) return false;
    this.flushLeft(now);
    // A won match keeps its room through the celebration deadline (then update() records the win once).
    // A lobby is never abandoned early: it lives its full LOBBY_TIMEOUT_MS and then announces `closed`.
    if (this.phase !== 'celebrating' && this.phase !== 'lobby' && !this.humans()) {
      // Grace is measured from the most recent disconnect (a still-closing socket counts as disconnected from first sight),
      // so a long-idle tick removes the room at once.
      let lastLeft = -Infinity;
      for (const p of this.seats) {
        if (!p || p.ws?.readyState === 1) continue;
        if (p.emptySince === null) p.emptySince = now;
        lastLeft = Math.max(lastLeft, p.emptySince);
      }
      if (now - lastLeft >= EMPTY_GRACE_MS) { this.abort(); return false; }
    }
    if (this.phase === 'over') return now - this.phaseAt < LOBBY_TTL && (this.specs.size > 0 || this.seats.some((p) => !!p?.ws));
    if (this.phase === 'lobby') {
      // Start check first: a lobby that filled before the deadline must never be closed by it.
      if (this.humans() === 3) { this.startCountdown(now); return true; }
      if (now >= this.expiresAt) { this.closeLobby(); return false; }
      return true;
    }
    if (this.phase === 'countdown') {
      const left = Math.ceil((COUNTDOWN_MS - (now - this.phaseAt)) / 1000);
      if (left <= 0) {
        if (this.humans() === 3) this.startRound(now); else this.abortCountdown();
      } else if (left !== this.countN) { this.countN = left; this.bcast({ t: 'countdown', n: left }); }
      return true;
    }
    if (this.phase === 'celebrating') { if (now - this.phaseAt >= CELEBRATION_MS) this.finish(true, this.winTimeMs); return true; }
    if (this.phase === 'between') { if (now - this.phaseAt >= TIMEOUT_BETWEEN_MS) this.startRound(now); return true; }
    const s = this.sim!;
    for (let i = 0; i < 3; i++) {
      const p = this.seats[i];
      if (!p) continue;
    }
    const step = 1000 / TICK_HZ;
    let steps = 0;
    while (this.simClock + step <= now + 1e-6 && s.status === 'playing' && steps++ < 30) {
      const batch = this.queue; this.queue = [];
      for (const e of batch) { e.tick = s.tick; this.events.push(e); }
      stepSim(s, batch); this.simClock += step;
    }
    if (now - this.lastSnapAt >= 50 - 1e-6 || s.status !== 'playing') {
      this.lastSnapAt += Math.floor((now - this.lastSnapAt + 1e-6) / 50) * 50;
      this.bcast({ t: 'snap', s: snapshot(s), round: this.round, typing: this.typing() });
    }
    if (s.status !== 'playing') this.endRound(now);
    return true;
  }
}

export const DEFAULT_ROUND_TICKS = ROUND_TICKS;
export type { Level };
