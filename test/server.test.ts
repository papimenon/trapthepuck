import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { createGameServer } from '../src/server/index';
import { MatchStore } from '../src/server/store';
import type { MatchRecord, ServerMsg } from '../src/shared/protocol';

type App = Awaited<ReturnType<typeof createGameServer>>;
let app: App, root: string, base: string, now: number;
let sockets: WebSocket[];
async function client() {
  const ws = new WebSocket(base.replace('http', 'ws') + '/ws');
  sockets.push(ws);
  const messages: ServerMsg[] = [];
  ws.on('message', (data) => {
    const message: ServerMsg = JSON.parse(data.toString());
    if (message.t !== 'pong' || (message.c ?? 0) >= 0) messages.push(message);
  });
  let barrier = 0;
  await once(ws, 'open');
  return { ws, messages, async send(message: unknown) {
    const c = --barrier;
    const response = new Promise<void>((done) => {
      const listener = (data: Buffer) => {
        const m = JSON.parse(data.toString());
        if (m.t === 'pong' && m.c === c) { ws.off('message', listener); done(); }
      };
      ws.on('message', listener);
    });
    ws.send(JSON.stringify(message)); ws.send(JSON.stringify({ t: 'ping', c })); await response;
  } };
}
const post = (payload: unknown = {}) => fetch(base + '/api/matches', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
const record = (): MatchRecord => ({ id: 'abcdef123456abcdef123456', code: 'ABCD', seed: 1234, level: 'standard', quick: false, createdAt: 0, finishedAt: 1000,
  seats: [0, 1, 2].map((i) => ({ name: i === 0 ? '=SUM(1,2)' : 'Player', kind: 'human' })),
  rounds: [{ round: 1, seed: 42, level: 'standard', ticks: 60, roundTicks: 60, events: [{ tick: 0, seat: 0, kind: 'A' }], result: 'timeout' }],
  chat: [{ id: 1, tick: 12, round: 1, seat: 0, kind: 'human', name: '<b>x</b>', text: '<script>alert(1)</script> [go](javascript:evil)' }],
  result: { won: false, round: 3, timeMs: 1000 }, chatBudget: false });

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'puck-server-')); now = 100_000; sockets = [];
  await mkdir(join(root, 'static')); await writeFile(join(root, 'static', 'index.html'), '<!doctype html><title>test</title>');
  app = await createGameServer({ dataDir: join(root, 'data'), staticDir: join(root, 'static'), autoTick: false, now: () => now });
  const address = await app.listen(0); base = `http://127.0.0.1:${address.port}`;
});
afterEach(async () => {
  sockets.forEach((ws) => ws.terminate()); await app.close(); await rm(root, { recursive: true, force: true });
});

describe('HTTP and WebSocket integration', () => {
  it('creates expiring codes and links, and separates quick matches by level', async () => {
    const response = await post({ level: 'hard', chatBudget: true });
    expect(response.status).toBe(201);
    const created = await response.json();
    expect(created.code).toMatch(/^[A-Z]{4}$/); expect(created.expiresAt).toBe(now + 900000);
    expect(created.spectatorUrl).toBe(`/?code=${created.code}&kind=spectator`);
    expect((await (await fetch(base + '/api/rooms/' + created.code)).json()).chatBudget).toBe(true);
    const clients = await Promise.all([client(), client(), client()]);
    await clients[0].send({ t: 'quick', level: 'easy' });
    await clients[1].send({ t: 'quick', level: 'standard' });
    await clients[2].send({ t: 'quick', level: 'easy' });
    const joined = clients.map((c) => c.messages.find((m) => m.t === 'joined'));
    expect(joined[0]?.code).toBe(joined[2]?.code); expect(joined[0]?.code).not.toBe(joined[1]?.code);
    expect(joined[2]?.seat).toBe(1);
    now = created.expiresAt;
    expect((await fetch(base + '/api/rooms/' + created.code)).status).toBe(404);
  });

  it('enforces host-only fills and read-only spectators over the socket', async () => {
    const { code } = await (await post()).json();
    const host = await client(), spectator = await client();
    await host.send({ t: 'join', code }); await spectator.send({ t: 'join', code, kind: 'spectator' });
    for (const message of [{ t: 'fillai' }, { t: 'chat', text: 'bad' }, { t: 'typing', on: true }, { t: 'in', k: 'A' }]) {
      await spectator.send(message); expect(spectator.messages.at(-1)).toEqual({ t: 'err', msg: 'Player seat required' });
    }
    expect(app.rooms.get(code)?.filled()).toBe(1);
    await host.send({ t: 'fillai' }); expect(app.rooms.get(code)?.filled()).toBe(3);
    await host.send({ t: 'ping', c: 123 }); expect(host.messages.at(-1)).toEqual({ t: 'pong', c: 123 });
  });

  it('replaces a socket on reconnect and rejects repeated membership messages', async () => {
    const { code } = await (await post()).json(); const first = await client(), second = await client();
    await first.send({ t: 'join', code });
    const joined = first.messages.find((m) => m.t === 'joined')!;
    await first.send({ t: 'quick', level: 'easy' }); expect(first.messages.at(-1)?.t).toBe('err');
    const closed = once(first.ws, 'close');
    await second.send({ t: 'join', code, token: joined.token }); await closed;
    expect(app.rooms.get(code)?.info().seats[0].connected).toBe(true);
    await second.send({ t: 'chat', text: 'resumed' });
    expect(app.rooms.get(code)?.chat.at(-1)?.text).toBe('resumed');
  });

  it('rejects malformed/binary input, invalid options, and cross-origin requests', async () => {
    expect((await post({ level: 'impossible' })).status).toBe(400);
    expect((await post({ roundTicks: 1 })).status).toBe(400);
    expect((await fetch(base + '/api/matches', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://evil.example' }, body: '{}' })).status).toBe(403);
    expect((await fetch(base + '/api/matches', { method: 'POST', headers: { 'content-type': 'application/json' }, body: 'x'.repeat(8193) })).status).toBe(413);
    const c = await client();
    await c.send({ t: 'in', k: 'not-a-button' }); expect(c.messages.at(-1)?.t).toBe('err');
    let reply = once(c.ws, 'message'); c.ws.send('{'); await reply;
    expect(c.messages.at(-1)?.t).toBe('err');
    reply = once(c.ws, 'message'); c.ws.send(Buffer.from('{}')); await reply;
    expect(c.messages.at(-1)?.t).toBe('err');
    const denied = new WebSocket(base.replace('http', 'ws') + '/ws', { origin: 'https://evil.example' });
    denied.on('error', () => {});
    const [error] = await once(denied, 'error'); expect(String(error)).toContain('403');
  });

  it('caps input events independently of the transport flood limit', async () => {
    const { code } = await (await post()).json(); const c = await client();
    await c.send({ t: 'join', code }); await c.send({ t: 'fillai' });
    app.rooms.update(now); now += 3000; app.rooms.update(now);
    for (let i = 0; i < 25; i++) c.ws.send(JSON.stringify({ t: 'in', k: 'A' }));
    await c.send({ t: 'ping', c: 1 });
    expect(app.rooms.get(code)?.queue.filter((e) => e.seat === 0)).toHaveLength(20);
    const closed = once(c.ws, 'close');
    for (let i = 0; i < 65; i++) c.ws.send(JSON.stringify({ t: 'ping' }));
    const [closeCode] = await closed; expect(closeCode).toBe(1008);
  });

  it('rejects oversized frames and serves only files inside the public roots', async () => {
    const c = await client(); const closed = once(c.ws, 'close'); c.ws.send('x'.repeat(9000));
    expect((await closed)[0]).toBe(1009);
    expect(await (await fetch(base + '/')).text()).toContain('<title>test</title>');
    await writeFile(join(root, 'private.txt'), 'secret');
    await symlink(join(root, 'private.txt'), join(root, 'static', 'escape.txt'));
    for (const path of ['/escape.txt', '/%2e%2e%2fprivate.txt', '/%00', '/src/server/index.ts', '/data/whatever.json']) {
      expect((await fetch(base + path)).status).toBe(404);
    }
    const health = await fetch(base + '/health'); expect(health.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await health.json()).toEqual({ ok: true });
  });

  it('serves interface-only guides from both public routes', async () => {
    const markdown = await fetch(base + '/agents.md'), html = await fetch(base + '/agents/');
    expect(markdown.status).toBe(200); expect(html.status).toBe(200);
    for (const text of [await markdown.text(), await html.text()]) {
      expect(text).toContain('#pad-A'); expect(text).toContain('#arena-state');
      expect(text).not.toMatch(/rope|reel|solver|capture distance|drive lock|r18/i);
    }
  });
});

describe('persistence, exports and leaderboard endpoints', () => {
  it('writes seed and input logs atomically, and reloads them on restart without tokens', async () => {
    const saved = record(); app.store.save(saved); await app.store.flush();
    saved.chat[0].text = 'mutated after save';
    const persisted = JSON.parse(await readFile(join(root, 'data', saved.id + '.json'), 'utf8'));
    expect(persisted.seed).toBe(1234); expect(persisted.rounds[0].events).toHaveLength(1);
    expect(persisted.chat[0].text).not.toContain('mutated'); expect(JSON.stringify(persisted)).not.toContain('token');
    const reloaded = new MatchStore(join(root, 'data')); await reloaded.load();
    expect(await reloaded.get(saved.id)).toEqual(persisted);
    expect(await reloaded.get('../private')).toBeUndefined();
  });

  it('returns replay JSON, Markdown and CSV with safely encoded user content', async () => {
    const saved = record(); app.store.save(saved);
    expect(await (await fetch(base + '/api/replay/' + saved.id)).json()).toEqual(saved);
    expect(await (await fetch(base + '/api/matches/' + saved.id + '/export?format=json')).json()).toEqual(saved);
    const markdown = await fetch(base + '/api/matches/' + saved.id + '/export?format=markdown');
    expect(markdown.headers.get('content-disposition')).toContain('.md');
    const text = await markdown.text(); expect(text).toContain('&lt;script&gt;'); expect(text).not.toContain('<script>');
    const csv = await (await fetch(base + '/api/export/' + saved.id + '?format=csv')).text();
    expect(csv).toContain('"input","1","0","0","A"');
    expect(csv).toContain('"chat","1","12"');
    // Add user text that starts a formula, which must be neutralized as a standalone CSV cell.
    saved.id = '111111111111'; saved.chat[0].text = '=1+1'; app.store.save(saved);
    expect(await (await fetch(base + '/api/export/' + saved.id + '?format=csv')).text()).toContain('"\'=1+1"');
    expect((await fetch(base + '/api/export/' + saved.id + '?format=html')).status).toBe(400);
    expect((await fetch(base + '/api/replay/000000000000')).status).toBe(404);
  });

  it('filters the leaderboard and reloads completed results', async () => {
    for (let i = 0; i < 3; i++) app.store.save({ ...record(), id: String(i).repeat(24) });
    const result = await (await fetch(base + '/api/leaderboard?kind=human&difficulty=standard')).json();
    expect(result.entries).toHaveLength(1); expect(result.entries[0].matches).toBe(3);
    expect((await (await fetch(base + '/api/leaderboard?kind=agent')).json()).entries).toEqual([]);
    expect((await fetch(base + '/api/leaderboard?difficulty=bad')).status).toBe(400);
    expect((await fetch(base + '/api/leaderboard?kind=bad')).status).toBe(400);
  });
});
