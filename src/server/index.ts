import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile, realpath, stat } from 'node:fs/promises';
import { extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isIP, type AddressInfo } from 'node:net';
import { WebSocketServer, type WebSocket } from 'ws';
import { TICK_HZ, type Level } from '../sim';
import { FeaturedStore } from './featured';
import { exportCsv, exportMarkdown } from './exports';
import { leaderboardOverview, type TeamKind } from './leaderboard';
import { Room, closeCause, send } from './room';
import { Rooms } from './rooms';
import { MatchStore, MATCH_ID } from './store';
import { clientMessage, isLevel, isObject, RateLimit } from './validation';
import { NAME_MAX, NAME_REQUIRED, cleanText } from '../shared/protocol';

const BODY_LIMIT = 8192;
class HttpError extends Error { constructor(readonly status: number, message: string) { super(message); } }
export interface ServerOptions {
  dataDir?: string; staticDir?: string; publicDir?: string; publicOrigin?: string;
  trustProxy?: boolean; log?: (line: string) => void;
  now?: () => number; autoTick?: boolean; roundTicks?: number;
}
function json(res: ServerResponse, status: number, value: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}
async function body(req: IncomingMessage): Promise<unknown> {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') throw new HttpError(415, 'Expected application/json');
  if (Number(req.headers['content-length']) > BODY_LIMIT) { req.resume(); throw new HttpError(413, 'Request too large'); }
  let bytes = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > BODY_LIMIT) throw new HttpError(413, 'Request too large');
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new HttpError(400, 'Invalid JSON'); }
}
function originAllowed(req: IncomingMessage, publicOrigin?: string): boolean {
  const origin = req.headers.origin;
  if (!origin) return req.headers['sec-fetch-site'] !== 'cross-site';
  try {
    const parsed = new URL(origin);
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.origin !== origin) return false;
    return publicOrigin ? origin === publicOrigin : parsed.host === req.headers.host;
  } catch { return false; }
}
function clientIp(req: IncomingMessage, trustProxy: boolean): string {
  if (trustProxy) {
    // Trust one proxy: its appended address cannot be overridden by a client prefix.
    const forwarded = req.headers['x-forwarded-for'];
    const address = typeof forwarded === 'string' ? forwarded.split(',').at(-1)!.trim() : '';
    if (isIP(address)) return address;
  }
  return req.socket.remoteAddress ?? '';
}
function websocketSources(req: IncomingMessage, publicOrigin?: string): string {
  const host = publicOrigin ? new URL(publicOrigin).host : req.headers.host;
  // A Host header must not inject CSP directives or broaden the destination list.
  if (!host || !/^(?:\[[0-9a-f:]+\]|[a-z0-9.-]+)(?::\d{1,5})?$/i.test(host)) return '';
  return ` ws://${host} wss://${host}`;
}
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webp': 'image/webp', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
};
async function staticFile(res: ServerResponse, root: string, pathname: string, head: boolean): Promise<void> {
  if (pathname.includes('\0') || pathname.includes('\\') || pathname.split('/').some((p) => p.startsWith('.'))) throw new HttpError(404, 'Not found');
  try {
    const base = await realpath(root);
    let file = resolve(base, '.' + pathname);
    if ((await stat(file)).isDirectory()) file = resolve(file, 'index.html');
    file = await realpath(file);
    const rel = relative(base, file);
    if (rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) throw new HttpError(404, 'Not found');
    const mime = MIME[extname(file)];
    if (!mime || !(await stat(file)).isFile()) throw new HttpError(404, 'Not found');
    const content = await readFile(file);
    res.writeHead(200, { 'Content-Type': mime, 'Content-Length': content.length, 'Cache-Control': 'no-cache' });
    res.end(head ? undefined : content);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    if (['ENOENT', 'ENOTDIR', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '')) throw new HttpError(404, 'Not found');
    throw error;
  }
}

export async function createGameServer(options: ServerOptions = {}) {
  const now = options.now ?? Date.now;
  const store = new MatchStore(resolve(options.dataDir ?? 'data'));
  await store.load();
  const featured = new FeaturedStore(store.directory);
  await featured.load(store.records.values());
  const rooms = new Rooms(store, now, options.roundTicks, (record) => { featured.consider(record); });
  const staticDir = resolve(options.staticDir ?? 'dist/public'), publicDir = resolve(options.publicDir ?? 'public');
  const requests = new RateLimit(120, 60_000), creates = new RateLimit(20, 60_000), connections = new RateLimit(60, 60_000);
  // Reconnects (client adds ?resume=1) get their own, larger budget so flaky-network retries never fail as 'connection lost'.
  // The flag is client-asserted (the seat token only arrives after the upgrade), so it is bounded, not trusted.
  const resumes = new RateLimit(300, 60_000), upgradesTotal = new RateLimit(300, 60_000);
  const log = options.log ?? ((line: string) => console.log(line));
  const publicOrigin = options.publicOrigin ? new URL(options.publicOrigin).origin : undefined;
  const trustProxy = options.trustProxy ?? ['1', 'true'].includes(process.env.TRUST_PROXY ?? '');

  async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'${websocketSources(req, publicOrigin)}; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`);
    const ip = clientIp(req, trustProxy);
    if (!requests.allow(ip, Date.now())) throw new HttpError(429, 'Too many requests');
    let url: URL, path: string;
    try { url = new URL(req.url ?? '/', 'http://localhost'); path = decodeURIComponent(url.pathname); }
    catch { throw new HttpError(400, 'Invalid URL'); }
    if (req.method === 'POST' && ['/api/matches', '/api/create', '/api/rematch'].includes(path)) {
      if (!originAllowed(req, publicOrigin)) throw new HttpError(403, 'Origin not allowed');
      if (!creates.allow(ip, Date.now())) throw new HttpError(429, 'Too many matches');
      const input = await body(req);
      if (path === '/api/rematch') {
        if (!isObject(input) || Object.keys(input).some((k) => k !== 'code') ||
            typeof input.code !== 'string' || !/^[a-z]{4}$/i.test(input.code)) throw new HttpError(400, 'Invalid match code');
        const previous = rooms.get(input.code);
        if (!previous || (previous.phase === 'lobby' && now() >= previous.expiresAt)) throw new HttpError(404, 'Match code expired or unknown');
        if (rooms.rooms.size >= 1000) throw new HttpError(503, 'Room capacity reached');
        const room = rooms.create(previous.opts.level, previous.opts.chatBudget);
        json(res, 201, { code: room.code }); return;
      }
      if (!isObject(input) || Object.keys(input).some((k) => k !== 'level' && k !== 'chatBudget') ||
          (input.level !== undefined && !isLevel(input.level)) || (input.chatBudget !== undefined && typeof input.chatBudget !== 'boolean')) throw new HttpError(400, 'Invalid match options');
      if (rooms.rooms.size >= 1000) throw new HttpError(503, 'Room capacity reached');
      const room = rooms.create(isLevel(input.level) ? input.level : 'standard', input.chatBudget === true);
      json(res, 201, { id: room.id, code: room.code, hostToken: room.hostToken, level: room.opts.level, expiresAt: room.expiresAt,
        inviteUrl: `/?code=${room.code}`, spectatorUrl: `/?code=${room.code}&kind=spectator` });
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.setHeader('Allow', 'GET, HEAD'); throw new HttpError(405, 'Method not allowed'); }
    if (path === '/health') { json(res, 200, { ok: true }); return; }
    if (path === '/api/leaderboard') {
      const rawKind = url.searchParams.get('kind') || 'all';
      const kind = ({ humans: 'human', agents: 'agent', ai: 'agent' } as Record<string, string>)[rawKind] ?? rawKind;
      const difficulty = url.searchParams.get('difficulty') || 'all';
      if (!['all', 'human', 'agent', 'mixed'].includes(kind) || (difficulty !== 'all' && !isLevel(difficulty))) throw new HttpError(400, 'Invalid leaderboard filter');
      await store.flush();
      json(res, 200, leaderboardOverview(store.records.values(), kind as TeamKind | 'all', difficulty as Level | 'all')); return;
    }
    if (path === '/api/featured-replays') { json(res, 200, { entries: featured.entries.map((e, i) => ({ rank: i + 1, ...e })) }); return; }
    const lobby = /^\/api\/rooms\/([a-z]{4})$/i.exec(path);
    if (lobby) {
      const room = rooms.get(lobby[1]);
      if (!room || (room.phase === 'lobby' && now() >= room.expiresAt)) throw new HttpError(404, 'Match code expired or unknown');
      json(res, 200, room.info()); return;
    }
    const match = /^\/api\/(?:matches|replay|export)\/([a-f0-9]+)(?:\/(replay|export))?$/.exec(path);
    if (match && MATCH_ID.test(match[1])) {
      const record = await store.get(match[1]);
      if (!record) throw new HttpError(404, 'Match not found');
      if (match[2] === 'export' || path.startsWith('/api/export/')) {
        const format = url.searchParams.get('format') ?? 'json';
        if (!['json', 'markdown', 'md', 'csv'].includes(format)) throw new HttpError(400, 'Invalid export format');
        const extension = format === 'markdown' ? 'md' : format;
        const content = format === 'json' ? JSON.stringify(record, null, 2) + '\n' : format === 'csv' ? exportCsv(record) : exportMarkdown(record);
        res.writeHead(200, { 'Content-Type': format === 'csv' ? 'text/csv; charset=utf-8' : MIME['.' + extension],
          'Content-Disposition': `attachment; filename="match-${record.id}.${extension}"`, 'Cache-Control': 'no-store' });
        res.end(content);
      } else json(res, 200, record);
      return;
    }
    if (path.startsWith('/api/')) throw new HttpError(404, 'Not found');
    if (path === '/agents.md') { await staticFile(res, publicDir, path, req.method === 'HEAD'); return; }
    if (path === '/agents' || path.startsWith('/agents/')) { await staticFile(res, publicDir, path, req.method === 'HEAD'); return; }
    await staticFile(res, staticDir, path, req.method === 'HEAD');
  }

  const server = createServer((req, res) => {
    void route(req, res).catch((error: unknown) => {
      if (res.headersSent) { res.destroy(); return; }
      if (error instanceof HttpError) json(res, error.status, { error: error.message });
      else { console.error('HTTP request failed'); json(res, 500, { error: 'Internal server error' }); }
    });
  });
  server.requestTimeout = 10_000; server.headersTimeout = 10_000; server.keepAliveTimeout = 5000;
  const wss = new WebSocketServer({ noServer: true, maxPayload: BODY_LIMIT, perMessageDeflate: false });
  const alive = new Set<WebSocket>();
  server.on('upgrade', (req, socket, head) => {
    let path: string, resume = false;
    try { const u = new URL(req.url ?? '/', 'http://localhost'); path = u.pathname; resume = u.searchParams.get('resume') === '1'; } catch { socket.destroy(); return; }
    const reject = (status: string, why: string): void => {
      log(`ws reject ${why} ip=${clientIp(req, trustProxy)}`);
      socket.end(`HTTP/1.1 ${status}\r\nX-Reject-Reason: ${why}\r\nConnection: close\r\n\r\n`);
    };
    if (!['/', '/ws'].includes(path) || !originAllowed(req, publicOrigin)) { reject('403 Forbidden', 'forbidden'); return; }
    const ipKey = clientIp(req, trustProxy), at = Date.now();
    if (!(resume ? resumes : connections).allow(ipKey, at) || !upgradesTotal.allow(ipKey, at)) { reject('429 Too Many Requests', 'rate-limit'); return; }
    if (wss.clients.size >= 3000) { reject('503 Service Unavailable', 'capacity'); return; }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });
  wss.on('connection', (ws: WebSocket) => {
    let room: Room | undefined, seat = -1;
    alive.add(ws);
    ws.on('pong', () => alive.add(ws));
    ws.on('error', () => {}); // close handles failed transports; do not log frame contents/tokens.
    ws.on('close', (code) => {
      alive.delete(ws); room?.leave(ws);
      const by = closeCause.get(ws) ?? (code === 4001 ? 'server:seat-reconnected' : 'client-or-network');
      // Close reasons are peer-controlled (could carry a seat token): never log them.
      log(`ws close code=${code} by=${by} room=${room?.code ?? '-'} seat=${seat}`);
    });
    ws.on('message', (data, binary) => {
      let decoded: unknown;
      try { if (binary) throw new Error(); decoded = JSON.parse(data.toString()); }
      catch { send(ws, { t: 'err', msg: 'Invalid JSON text message' }); return; }
      try { handle(decoded); } catch (e) { log(`ws handler error room=${room?.code ?? '-'}: ${e instanceof Error ? e.name : 'error'}`); send(ws, { t: 'err', msg: 'Server error' }); }
    });
    const handle = (decoded: unknown): void => {
      const message = clientMessage(decoded);
      if (!message) { send(ws, { t: 'err', msg: 'Invalid message' }); return; }
      if (message.t === 'ping') { send(ws, { t: 'pong', c: message.c }); return; }
      if (message.t === 'join' || message.t === 'quick') {
        if (room) { send(ws, { t: 'err', msg: 'Already joined' }); return; }
        // A name is required for every new identity (host, play, join, watch). Only a player's seat-token resume is exempt: the seat already has its name.
        const resume = message.t === 'join' && message.kind !== 'spectator' && !!message.token;
        if (!resume && !cleanText(message.name, NAME_MAX)) { send(ws, { t: 'err', msg: NAME_REQUIRED }); return; }
        let target: Room | undefined;
        try { target = message.t === 'quick' ? rooms.quick(message.level) : rooms.get(message.code); }
        catch { send(ws, { t: 'err', msg: 'Room capacity reached' }); return; }
        if (!target) { send(ws, { t: 'err', msg: 'Match code expired or unknown' }); return; }
        const joined = target.join(ws, message);
        if (joined) { room = target; seat = joined.seat; }
        return;
      }
      if (!room || !room.owns(ws, seat)) { send(ws, { t: 'err', msg: 'Player seat required' }); return; }
      switch (message.t) {
        case 'in': room.input(seat, message.k); break;
        case 'chat': room.chatFrom(seat, message.text); break;
        case 'typing': room.setTyping(seat, message.on); break;
      }
    };
  });
  const timer = options.autoTick === false ? undefined : setInterval(() => rooms.update(now()), 1000 / TICK_HZ);
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!alive.has(ws)) { closeCause.set(ws, 'server:heartbeat-timeout'); ws.terminate(); continue; }
      alive.delete(ws); ws.ping();
    }
  }, 30_000);
  timer?.unref(); heartbeat.unref();
  let closed = false;
  return {
    server, wss, rooms, store, featured,
    async listen(port = 3000, host = '127.0.0.1'): Promise<AddressInfo> {
      await new Promise<void>((done, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => { server.off('error', reject); done(); });
      });
      return server.address() as AddressInfo;
    },
    async close(): Promise<void> {
      if (closed) return; closed = true;
      clearInterval(timer); clearInterval(heartbeat);
      rooms.shutdown();
      for (const ws of wss.clients) ws.terminate();
      await new Promise<void>((done) => wss.close(() => done()));
      if (server.listening) await new Promise<void>((done, reject) => server.close((error) => error ? reject(error) : done()));
      await store.flush(); await featured.flush();
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const port = Number(process.env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid PORT');
  const app = await createGameServer({ dataDir: process.env.DATA_DIR, publicOrigin: process.env.PUBLIC_ORIGIN });
  const address = await app.listen(port, process.env.HOST ?? '0.0.0.0');
  console.log(`Trap the Puck listening on http://localhost:${address.port}`);
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => {
    void app.close().then(() => process.exit(0), () => process.exit(1));
  });
}
