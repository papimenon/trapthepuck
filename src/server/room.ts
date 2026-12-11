import type { WebSocket } from 'ws';
import { randomBytes } from 'node:crypto';
import {
  InputKind, Level, RoundLog, SimState, TICK_HZ, createSim, snapshot, stepSim, InputEvent, ROUND_TICKS,
} from '../sim';
import { roundSeed } from '../sim/rng';
import {
  CHAT_BUDGET, CHAT_MAX, ChatMsg, INSTRUCTION, LobbyInfo, MatchRecord, NAME_MAX, ParticipantKind, Phase,
  ROUNDS, SeatInfo, ServerMsg, cleanText,
} from '../shared/protocol';
import { AiApi, Bot, stubBot, viewFor } from './bot';

export const LOBBY_TTL = 15 * 60_000;
export const QUICK_FILL_MS = 30_000;
export const LEAVE_FILL_MS = 10_000;
export const INPUT_CAP = 20; // events / s / player
export const CHAT_GAP_MS = 1000;
const COUNTDOWN_S = 3;
const BETWEEN_MS = 3000;
const ABANDON_MS = 20_000;

export interface RoomOpts { level: Level; quick: boolean; chatBudget: boolean; roundTicks: number; fast?: boolean }

interface Player {
  name: string; kind: ParticipantKind; ws: WebSocket | null; token: string; bot: Bot | null;
  emptySince: number; chatTimes: number; lastChat: number; roundChats: number; inputWin: number[];
  typingUntil: number; pending: { at: number; kind: InputKind }[]; botNext?: number;
}
interface Spectator { ws: WebSocket }

const send = (ws: WebSocket | null, m: ServerMsg): void => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); };

export class Room {
  code: string; opts: RoomOpts; createdAt = Date.now();
  seats: (Player | null)[] = [null, null, null];
  specs = new Set<Spectator>();
  phase: Phase = 'lobby';
  round = 0; sim: SimState | null = null; events: InputEvent[] = []; queue: InputEvent[] = [];
  logs: RoundLog[] = []; chat: ChatMsg[] = []; chatId = 0; matchSeed: number;
  fillAt = 0; phaseAt = 0; simClock = 0; lastSnapAt = 0; countN = 0; host = -1;
  roundTimeouts = 0; onFinish: (m: MatchRecord) => void = () => {}; finished = false; noHumanSince = 0; id = randomBytes(6).toString('hex');
  constructor(code: string, opts: RoomOpts) {
    this.code = code; this.opts = opts; this.matchSeed = randomBytes(4).readUInt32LE(0);
    this.sys(INSTRUCTION);
  }

  get expiresAt(): number { return this.createdAt + LOBBY_TTL; }
  humans(): number { return this.seats.filter((p) => p && !p.bot).length; }
  filled(): number { return this.seats.filter(Boolean).length; }
  tickNow(): number { return this.sim ? this.sim.tick : 0; }

  // ---------- messaging
  bcast(m: ServerMsg): void {
    const data = JSON.stringify(m);
    for (const p of this.seats) if (p?.ws && p.ws.readyState === 1) p.ws.send(data);
    for (const s of this.specs) if (s.ws.readyState === 1) s.ws.send(data);
  }
  sys(text: string): void {
    const m: ChatMsg = { id: ++this.chatId, tick: this.tickNow(), round: this.round, seat: -1, name: '', kind: 'human', text, system: true };
    this.chat.push(m); this.bcast({ t: 'chat', m });
  }
  info(): LobbyInfo {
    const seats: SeatInfo[] = this.seats.map((p) => (p ? { filled: true, name: p.name, kind: p.kind, connected: !!p.ws || !!p.bot } : { filled: false, name: '', kind: 'human', connected: false }));
    return { code: this.code, level: this.opts.level, quick: this.opts.quick, phase: this.phase, seats, host: this.host, expiresAt: this.expiresAt, fillAt: this.fillAt, chatBudget: this.opts.chatBudget, round: this.round, rounds: ROUNDS };
  }
  pushLobby(): void { this.bcast({ t: 'lobby', info: this.info() }); }

  // ---------- membership
  join(ws: WebSocket, o: { name?: string; kind?: string; auto?: boolean; token?: string }): { seat: number; token: string; spectator: boolean } | null {
    if (o.token) {
      const i = this.seats.findIndex((p) => p && p.token === o.token && !p.bot);
      if (i >= 0) {
        const p = this.seats[i]!; p.ws = ws; p.emptySince = 0;
        this.sys(`P${i + 1} is back`); this.welcome(ws, i); return { seat: i, token: p.token, spectator: false };
      }
    }
    const name = cleanText(o.name, NAME_MAX) || 'Player';
    if (o.kind === 'spectator' || this.phase === 'over' || (this.phase !== 'lobby' && this.filled() === 3 && !this.seats.some((p, i) => p && !p.bot && !p.ws && i >= 0 && false))) {
      this.specs.add({ ws }); this.welcome(ws, -1); return { seat: -1, token: '', spectator: true };
    }
    const seat = this.seats.findIndex((p) => !p);
    if (seat < 0) { this.specs.add({ ws }); this.welcome(ws, -1); return { seat: -1, token: '', spectator: true }; }
    const kind: ParticipantKind = o.auto ? 'auto' : o.kind === 'agent' ? 'agent' : 'human';
    const p: Player = { name, kind, ws, token: randomBytes(8).toString('hex'), bot: null, emptySince: 0, chatTimes: 0, lastChat: 0, roundChats: 0, inputWin: [], typingUntil: 0, pending: [] };
    this.seats[seat] = p;
    if (this.host < 0) this.host = seat;
    if (this.opts.quick && this.fillAt === 0) this.fillAt = Date.now() + (this.opts.fast ? 1500 : QUICK_FILL_MS);
    this.sys(`P${seat + 1} joined`);
    this.welcome(ws, seat); this.pushLobby();
    return { seat, token: p.token, spectator: false };
  }
  private welcome(ws: WebSocket, seat: number): void {
    const p = seat >= 0 ? this.seats[seat] : null;
    send(ws, { t: 'joined', code: this.code, seat, token: p?.token ?? '', spectator: seat < 0 });
    send(ws, { t: 'lobby', info: this.info() });
    for (const m of this.chat.slice(-60)) send(ws, { t: 'chat', m });
    if (this.sim) { send(ws, { t: 'round', round: this.round, rounds: ROUNDS, level: this.opts.level, roundTicks: this.sim.roundTicks }); send(ws, { t: 'snap', s: snapshot(this.sim), round: this.round, typing: this.typing() }); }
  }
  leave(ws: WebSocket): void {
    for (const s of this.specs) if (s.ws === ws) this.specs.delete(s);
    const i = this.seats.findIndex((p) => p && p.ws === ws);
    if (i < 0) return;
    const p = this.seats[i]!;
    p.ws = null;
    if (this.phase === 'lobby') {
      this.seats[i] = null; this.sys(`P${i + 1} left`);
      if (this.host === i) this.host = this.seats.findIndex(Boolean);
      if (!this.seats.some(Boolean)) this.fillAt = 0;
      this.pushLobby();
    } else if (this.phase !== 'over') { p.emptySince = Date.now(); this.sys(`P${i + 1} left`); this.pushLobby(); }
  }
  fillWithAi(): void {
    for (let i = 0; i < 3; i++) if (!this.seats[i]) this.seatAi(i);
    this.pushLobby();
  }
  private seatAi(i: number): void {
    const prev = this.seats[i];
    this.seats[i] = { name: 'House AI', kind: 'ai', ws: null, token: '', bot: stubBot(), emptySince: 0, chatTimes: 0, lastChat: 0, roundChats: 0, inputWin: [], typingUntil: 0, pending: [] };
    this.sys(prev ? `P${i + 1} replaced` : `P${i + 1} joined`);
  }

  // ---------- inputs & chat
  input(seat: number, k: InputKind): void {
    const p = this.seats[seat];
    if (!p || this.phase !== 'playing' || !this.sim || this.sim.status !== 'playing') return;
    const now = Date.now();
    p.inputWin = p.inputWin.filter((t) => now - t < 1000);
    if (p.inputWin.length >= INPUT_CAP) return;
    p.inputWin.push(now);
    this.queue.push({ tick: 0, seat, kind: k });
  }
  chatFrom(seat: number, raw: string): void {
    const p = this.seats[seat];
    if (!p) return;
    const text = cleanText(raw, CHAT_MAX);
    if (!text) return;
    const now = Date.now();
    if (now - p.lastChat < CHAT_GAP_MS) return;
    if (this.opts.chatBudget && p.roundChats >= CHAT_BUDGET) return;
    p.lastChat = now; p.roundChats++; p.typingUntil = 0;
    const m: ChatMsg = { id: ++this.chatId, tick: this.tickNow(), round: this.round, seat, name: p.name, kind: p.kind, text };
    this.chat.push(m);
    this.bcast({ t: 'chat', m, left: this.opts.chatBudget ? CHAT_BUDGET - p.roundChats : undefined });
  }
  typing(): boolean[] { const n = Date.now(); return this.seats.map((p) => !!p && p.typingUntil > n); }
  setTyping(seat: number, on: boolean): void { const p = this.seats[seat]; if (p) p.typingUntil = on ? Date.now() + 3000 : 0; }

  aiApi(seat: number): AiApi {
    return {
      get_state: () => viewFor(this.phase === 'playing' ? 'playing' : this.phase, this.opts.level, this.round, ROUNDS, seat, this.sim ? snapshot(this.sim) : null),
      press: (b, ms = 0) => {
        const p = this.seats[seat]; if (!p) return;
        if (b === 'A') { this.input(seat, 'A'); return; }
        this.input(seat, 'Bd');
        p.pending.push({ at: Date.now() + Math.max(0, Math.min(5000, ms)), kind: 'Bu' });
      },
      say: (text) => this.chatFrom(seat, text),
    };
  }

  // ---------- lifecycle
  private startCountdown(): void { this.phase = 'countdown'; this.countN = COUNTDOWN_S; this.phaseAt = Date.now(); this.bcast({ t: 'countdown', n: this.countN }); this.pushLobby(); }
  private startRound(): void {
    this.round++;
    const seed = roundSeed(this.matchSeed, this.round);
    this.sim = createSim({ seed, level: this.opts.level, roundTicks: this.opts.roundTicks });
    this.events = []; this.queue = []; this.phase = 'playing'; this.simClock = Date.now(); this.lastSnapAt = 0;
    for (const p of this.seats) if (p) { p.roundChats = 0; p.pending = []; p.inputWin = []; }
    this.sys(`Round ${this.round}`);
    this.bcast({ t: 'round', round: this.round, rounds: ROUNDS, level: this.opts.level, roundTicks: this.sim.roundTicks });
    this.pushLobby();
  }
  private endRound(): void {
    const s = this.sim!;
    const result = s.status === 'won' ? 'won' : 'timeout';
    this.logs.push({ round: this.round, seed: s.seed, level: s.level, roundTicks: s.roundTicks, events: this.events, ticks: s.tick, result });
    const timeMs = Math.round((s.endTick * 1000) / TICK_HZ);
    this.bcast({ t: 'snap', s: snapshot(s), round: this.round, typing: this.typing() });
    this.bcast({ t: 'roundend', round: this.round, result, timeMs });
    this.sys(result === 'won' ? 'Done' : 'Time');
    if (result === 'won') this.finish(true, timeMs);
    else if (++this.roundTimeouts >= ROUNDS) this.finish(false, timeMs);
    else { this.phase = 'between'; this.phaseAt = Date.now(); this.pushLobby(); }
  }
  finish(won: boolean, timeMs: number, aborted = false): void {
    if (this.finished) return;
    this.finished = true; this.phase = 'over';
    const rec: MatchRecord = {
      id: this.id, code: this.code, level: this.opts.level, quick: this.opts.quick, createdAt: this.createdAt, finishedAt: Date.now(),
      seats: this.seats.map((p) => ({ name: p?.name ?? '', kind: p?.kind ?? 'ai' })), rounds: this.logs, chat: this.chat,
      result: { won, round: this.round, timeMs }, chatBudget: this.opts.chatBudget,
    };
    this.bcast({ t: 'matchend', id: this.id, result: rec.result, level: this.opts.level, code: this.code });
    this.pushLobby();
    if (!aborted) this.onFinish(rec);
  }
  abort(): void {
    if (this.finished) return;
    if (this.sim && this.sim.status === 'playing') this.logs.push({ round: this.round, seed: this.sim.seed, level: this.sim.level, roundTicks: this.sim.roundTicks, events: this.events, ticks: this.sim.tick, result: 'aborted' });
    this.finish(false, 0, true);
  }

  /** Driven by the global timer. Returns false when the room can be dropped. */
  update(now: number): boolean {
    if (this.phase === 'over') return this.specs.size > 0 || this.seats.some((p) => p?.ws) ;
    if (this.phase === 'lobby') {
      if (this.filled() === 3) { this.startCountdown(); return true; }
      if (this.opts.quick && this.fillAt && now >= this.fillAt) { this.fillWithAi(); return true; }
      if (now > this.expiresAt && this.humans() === 0) return false;
      if (now > this.expiresAt + LOBBY_TTL) return false;
      return true;
    }
    // seat leavers -> AI after 10s
    for (let i = 0; i < 3; i++) {
      const p = this.seats[i];
      if (p && !p.bot && !p.ws && p.emptySince && now - p.emptySince >= (this.opts.fast ? 1000 : LEAVE_FILL_MS)) { this.seatAi(i); this.pushLobby(); }
    }
    const anyHuman = this.seats.some((p) => p && !p.bot && p.ws) || this.specs.size > 0 ;
    if (!anyHuman) { if (!this.noHumanSince) this.noHumanSince = now; else if (now - this.noHumanSince > (this.opts.fast ? 3000 : ABANDON_MS)) { this.abort(); return false; } } else this.noHumanSince = 0;

    if (this.phase === 'countdown') {
      const left = COUNTDOWN_S - Math.floor((now - this.phaseAt) / 1000);
      if (left <= 0) this.startRound();
      else if (left !== this.countN) { this.countN = left; this.bcast({ t: 'countdown', n: left }); }
      return true;
    }
    if (this.phase === 'between') { if (now - this.phaseAt >= BETWEEN_MS) this.startRound(); return true; }

    // playing
    const s = this.sim!;
    for (let i = 0; i < 3; i++) {
      const p = this.seats[i]; if (!p) continue;
      if (p.pending.length) { const keep: typeof p.pending = []; for (const q of p.pending) { if (q.at <= now) this.queue.push({ tick: 0, seat: i, kind: q.kind }); else keep.push(q); } p.pending = keep; }
      if (p.bot) p.bot.tick(this.aiApi(i), now);
    }
    const step = 1000 / TICK_HZ;
    let guard = 0;
    while (this.simClock + step <= now && s.status === 'playing' && guard++ < 30) {
      const batch = this.queue; this.queue = [];
      for (const e of batch) { e.tick = s.tick; this.events.push(e); }
      stepSim(s, batch);
      this.simClock += step;
    }
    if (guard >= 30) this.simClock = now;
    if (now - this.lastSnapAt >= 50 || s.status !== 'playing') { this.lastSnapAt = now; this.bcast({ t: 'snap', s: snapshot(s), round: this.round, typing: this.typing() }); }
    if (s.status !== 'playing') this.endRound();
    return true;
  }
}

export const DEFAULT_ROUND_TICKS = ROUND_TICKS;
export type { Level };
