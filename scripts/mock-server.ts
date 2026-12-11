/**
 * Tiny mock server for client development: static files from dist/public, /ws speaking the shared protocol,
 * POST /api/create, /api/rematch, GET /api/match/:id[/export]. One sim per room, no AI, no persistence.
 * Run: npm run build:client && npm run mock   (PORT=8080)
 */
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import { createSim, snapshot, stepSim, TICK_HZ, type InputEvent, type Level, type RoundLog, type SimState } from '../src/sim';
import type { ChatMsg, ClientMsg, LobbyInfo, MatchRecord, ServerMsg } from '../src/shared/protocol';

const ROOT = resolve('dist/public');
const MIME: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.map': 'application/json' };

interface Room {
  code: string; level: Level; budget: boolean; seats: ({ ws: WebSocket; name: string } | null)[]; specs: Set<WebSocket>;
  sim: SimState | null; events: InputEvent[]; round: number; typing: boolean[]; chat: ChatMsg[]; logs: RoundLog[]; phase: LobbyInfo['phase']; timer?: NodeJS.Timeout;
}
const rooms = new Map<string, Room>();
const matches = new Map<string, MatchRecord>();
const send = (ws: WebSocket, m: ServerMsg): void => { if (ws.readyState === 1) ws.send(JSON.stringify(m)); };
const all = (r: Room, m: ServerMsg): void => { for (const s of r.seats) if (s) send(s.ws, m); for (const w of r.specs) send(w, m); };
const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const newCode = (): string => Array.from({ length: 4 }, () => letters[Math.floor(Math.random() * letters.length)]).join('');
function mk(level: Level, budget: boolean, code = newCode()): Room {
  const r: Room = { code, level, budget, seats: [null, null, null], specs: new Set(), sim: null, events: [], round: 0, typing: [false, false, false], chat: [], logs: [], phase: 'lobby' };
  rooms.set(code, r); return r;
}
const info = (r: Room): LobbyInfo => ({ code: r.code, level: r.level, quick: false, phase: r.phase, host: 0, expiresAt: Date.now() + 9e5, fillAt: 0, chatBudget: r.budget, round: r.round, rounds: 3,
  seats: r.seats.map((s) => (s ? { filled: true, name: s.name, kind: 'human' as const, connected: true } : { filled: false, name: '', kind: 'human' as const, connected: false })) });
function say(r: Room, seat: number, text: string, system = false): void {
  const m: ChatMsg = { id: r.chat.length, tick: r.sim?.tick ?? 0, round: r.round, seat, name: r.seats[seat]?.name ?? '', kind: 'human', text, system };
  r.chat.push(m); all(r, { t: 'chat', m, left: r.budget ? 12 : undefined });
}
function startRound(r: Room): void {
  r.round++; r.events = [];
  r.sim = createSim({ seed: (Math.random() * 2 ** 32) >>> 0, level: r.level, roundTicks: 60 * TICK_HZ });
  r.phase = 'playing';
  all(r, { t: 'lobby', info: info(r) });
  all(r, { t: 'round', round: r.round, rounds: 3, level: r.level, roundTicks: r.sim.roundTicks });
  let tick = 0;
  r.timer = setInterval(() => {
    const s = r.sim!; const ev = r.events.filter((e) => e.tick === s.tick);
    stepSim(s, ev); tick++;
    if (tick % 3 === 0 || s.status !== 'playing') all(r, { t: 'snap', s: snapshot(s), round: r.round, typing: r.typing });
    if (s.status !== 'playing') {
      clearInterval(r.timer);
      r.logs.push({ round: r.round, seed: s.seed, level: s.level, roundTicks: s.roundTicks, events: r.events, ticks: s.tick, result: s.status });
      all(r, { t: 'roundend', round: r.round, result: s.status === 'won' ? 'won' : 'timeout', timeMs: (s.tick * 1000) / TICK_HZ });
      if (s.status === 'won' || r.round >= 3) {
        const id = `m${matches.size + 1}`;
        const result = { won: s.status === 'won', round: r.round, timeMs: (s.tick * 1000) / TICK_HZ };
        matches.set(id, { id, code: r.code, level: r.level, quick: false, createdAt: Date.now(), finishedAt: Date.now(), seats: r.seats.map((x) => ({ name: x?.name ?? '', kind: 'human' as const })), rounds: r.logs, chat: r.chat, result, chatBudget: r.budget });
        r.phase = 'over'; all(r, { t: 'matchend', id, result, level: r.level, code: r.code });
      } else setTimeout(() => startRound(r), 3000);
    }
  }, 1000 / TICK_HZ);
}
function countdown(r: Room): void {
  r.phase = 'countdown'; all(r, { t: 'lobby', info: info(r) });
  let n = 3; const iv = setInterval(() => { all(r, { t: 'countdown', n }); if (n-- <= 0) { clearInterval(iv); startRound(r); } }, 700);
}

const http = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  const json = (o: unknown, code = 200): void => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (req.method === 'POST' && (url.pathname === '/api/create' || url.pathname === '/api/rematch')) {
    let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
      const j = JSON.parse(b || '{}') as { level?: Level; chatBudget?: boolean; code?: string };
      const old = j.code ? rooms.get(j.code) : undefined;
      const r = mk(j.level ?? old?.level ?? 'standard', !!(j.chatBudget ?? old?.budget)); json({ code: r.code });
    }); return;
  }
  const m = /^\/api\/match\/([^/]+)(\/export)?$/.exec(url.pathname);
  if (m) {
    const rec = matches.get(m[1]); if (!rec) return json({ err: 'nf' }, 404);
    if (!m[2]) return json(rec);
    res.writeHead(200, { 'content-type': 'text/plain' }); res.end(JSON.stringify(rec, null, 2)); return;
  }
  let p = normalize(url.pathname).replace(/^(\.\.[/\\])+/, '');
  if (p.endsWith('/')) p += 'index.html';
  const f = join(ROOT, p);
  if (!f.startsWith(ROOT) || !existsSync(f) || !statSync(f).isFile()) { res.writeHead(404); res.end('nf'); return; }
  res.writeHead(200, { 'content-type': MIME[extname(f)] ?? 'application/octet-stream' }); res.end(readFileSync(f));
});
const wss = new WebSocketServer({ server: http, path: '/ws' });
wss.on('connection', (ws) => {
  let room: Room | null = null; let seat = -1;
  ws.on('message', (d) => {
    let m: ClientMsg; try { m = JSON.parse(String(d)) as ClientMsg; } catch { return; }
    if (m.t === 'join' || m.t === 'quick') {
      room = m.t === 'join' ? rooms.get(m.code.toUpperCase()) ?? mk('standard', false, m.code.toUpperCase()) : mk(m.level, false);
      if (m.t === 'join' && m.kind === 'spectator') { room.specs.add(ws); send(ws, { t: 'joined', code: room.code, seat: -1, token: 'x', spectator: true }); send(ws, { t: 'lobby', info: info(room) }); return; }
      seat = room.seats.findIndex((s) => !s);
      if (seat < 0) { send(ws, { t: 'err', msg: 'full' }); return; }
      room.seats[seat] = { ws, name: m.name || `p${seat + 1}` };
      send(ws, { t: 'joined', code: room.code, seat, token: 't' + seat, spectator: false });
      say(room, -1, 'Work together.', true);
      all(room, { t: 'lobby', info: info(room) });
      if (room.seats.every(Boolean)) countdown(room);
    } else if (!room) return;
    else if (m.t === 'fillai') { for (let i = 0; i < 3; i++) if (!room.seats[i]) room.seats[i] = { ws, name: 'AI' }; countdown(room); }
    else if (m.t === 'in' && room.sim && seat >= 0) room.events.push({ tick: room.sim.tick, seat, kind: m.k });
    else if (m.t === 'chat' && seat >= 0) say(room, seat, m.text.slice(0, 280));
    else if (m.t === 'typing' && seat >= 0) room.typing[seat] = m.on;
    else if (m.t === 'ping') send(ws, { t: 'pong', c: m.c });
  });
  ws.on('close', () => { room?.specs.delete(ws); if (room && seat >= 0 && room.seats[seat]?.ws === ws && room.phase === 'lobby') room.seats[seat] = null; });
});
const port = Number(process.env.PORT ?? 8080);
http.listen(port, () => console.log(`mock server on http://localhost:${port}`));
