import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
async function client(headers: Record<string, string> = {}) {
  const ws = new WebSocket(base.replace('http', 'ws') + '/ws', { headers });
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
/** Seat two more agents so the room fills (there is no house AI to do it). */
async function fillRoom(code: string) {
  for (const name of ['B', 'C']) { const c = await client(); await c.send({ t: 'join', code, name, kind: 'agent' }); }
}
const post = (payload: unknown = {}, path = '/api/matches', headers: Record<string, string> = {}) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(payload) });
const record = (): MatchRecord => ({ levelScheme: 3, id: 'abcdef123456abcdef123456', code: 'ABCD', seed: 1234, level: 'standard', quick: false, createdAt: 0, finishedAt: 1000,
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
  vi.restoreAllMocks(); vi.unstubAllEnvs();
});

async function restart(options: Parameters<typeof createGameServer>[0] = {}) {
  await app.close();
  app = await createGameServer({ dataDir: join(root, 'data'), autoTick: false, now: () => now, ...options });
  const address = await app.listen(0); base = `http://127.0.0.1:${address.port}`;
}

describe('HTTP and WebSocket integration', () => {
  it('creates a fresh rematch lobby with the original level and budget', async () => {
    const original = app.rooms.create('hard', true, true), c = await client();
    await c.send({ name: 'Tester', t: 'join', code: original.code }); await fillRoom(original.code);
    app.rooms.update(now); now += 3000; app.rooms.update(now); original.finish(false, 0);
    now = original.expiresAt;
    const response = await post({ code: original.code.toLowerCase() }, '/api/rematch');
    expect(response.status).toBe(201);
    const result = await response.json();
    expect(Object.keys(result)).toEqual(['code']); expect(result.code).not.toBe(original.code);
    const next = app.rooms.get(result.code)!;
    expect(next.opts).toMatchObject({ level: 'hard', chatBudget: true, quick: false });
    expect(next.phase).toBe('lobby'); expect(next.filled()).toBe(0);
    expect(next.createdAt).toBe(now); expect(next.id).not.toBe(original.id);
    expect(original.phase).toBe('over');
  });

  it('validates rematches and applies origin, expiry and room capacity guards', async () => {
    for (const input of [{}, null, { code: 1 }, { code: '../bad' }, { code: 'ABCD', level: 'easy' }]) {
      expect((await post(input, '/api/rematch')).status).toBe(400);
    }
    expect((await post({ code: 'ZZZZ' }, '/api/rematch')).status).toBe(404);
    const room = app.rooms.create('easy');
    expect((await post({ code: room.code }, '/api/rematch', { origin: 'https://evil.example' })).status).toBe(403);
    vi.spyOn(app.rooms.rooms, 'size', 'get').mockReturnValue(1000);
    expect((await post({ code: room.code }, '/api/rematch')).status).toBe(503);
    vi.restoreAllMocks(); now = room.expiresAt;
    expect((await post({ code: room.code }, '/api/rematch')).status).toBe(404);
  });

  it('shares the room creation rate limit with rematches', async () => {
    const { code } = await (await post()).json();
    for (let i = 1; i < 20; i++) expect((await post({ code }, '/api/rematch')).status).toBe(201);
    expect((await post({ code }, '/api/rematch')).status).toBe(429);
    expect((await post()).status).toBe(429);
  });

  it.each(['countdown', 'playing', 'between', 'over'] as const)('serves rooms and spectator joins after the lobby deadline in %s', async (phase) => {
    const room = app.rooms.create('standard'), host = await client();
    await host.send({ name: 'Tester', t: 'join', code: room.code }); await fillRoom(room.code);
    app.rooms.update(now); now += 3000; app.rooms.update(now);
    if (phase === 'over') room.finish(false, 0); else room.phase = phase;
    now = room.expiresAt;
    const response = await fetch(base + '/api/rooms/' + room.code);
    expect(response.status).toBe(200); expect((await response.json()).phase).toBe(phase);
    const spectator = await client(); await spectator.send({ name: 'Tester', t: 'join', code: room.code, kind: 'spectator' });
    expect(spectator.messages.find((m) => m.t === 'joined')?.spectator).toBe(true);
  });

  it('keeps an abandoned quick lobby until the 5-minute timeout, then notifies and closes spectators and never persists a match', async () => {
    const host = await client(), spectator = await client();
    await host.send({ name: 'Tester', t: 'quick', level: 'easy' });
    const { code } = host.messages.find((m) => m.t === 'joined')!;
    const room = app.rooms.get(code)!;
    await spectator.send({ name: 'Tester', t: 'join', code, kind: 'spectator' });
    const serverPeer = room.seats[0]!.ws!;
    const disconnected = once(serverPeer, 'close'); host.ws.close(); await disconnected;
    now += 30_000; app.rooms.update(now);
    expect(app.rooms.get(code)).toBe(room); // abandonment does not close a lobby early
    const closed = once(spectator.ws, 'close'); now = room.expiresAt; app.rooms.update(now);
    expect((await closed)[0]).toBe(1000);
    expect(spectator.messages.some((m) => m.t === 'closed')).toBe(true);
    expect(app.rooms.get(code)).toBeUndefined(); expect(room.round).toBe(0);
    expect(app.store.records.size).toBe(0);
  });

  it('creates expiring codes and links, and separates quick matches by level', async () => {
    const response = await post({ level: 'hard', chatBudget: true });
    expect(response.status).toBe(201);
    const created = await response.json();
    expect(created.code).toMatch(/^[A-Z]{4}$/); expect(created.expiresAt).toBe(now + 300000);
    expect(created.spectatorUrl).toBe(`/?code=${created.code}&kind=spectator`);
    expect((await (await fetch(base + '/api/rooms/' + created.code)).json()).chatBudget).toBe(true);
    const clients = await Promise.all([client(), client(), client()]);
    await clients[0].send({ name: 'Tester', t: 'quick', level: 'easy' });
    await clients[1].send({ name: 'Tester', t: 'quick', level: 'standard' });
    await clients[2].send({ name: 'Tester', t: 'quick', level: 'easy' });
    const joined = clients.map((c) => c.messages.find((m) => m.t === 'joined'));
    expect(joined[0]?.code).toBe(joined[2]?.code); expect(joined[0]?.code).not.toBe(joined[1]?.code);
    expect(joined[2]?.seat).toBe(1);
    now = created.expiresAt;
    expect((await fetch(base + '/api/rooms/' + created.code)).status).toBe(404);
  });

  it('closes an unfilled lobby after 5 minutes: notifies clients, closes sockets, removes the room', async () => {
    const created = await (await post()).json();
    const player = await client(), watcher = await client();
    await player.send({ name: 'Tester', t: 'join', code: created.code }); await watcher.send({ name: 'Tester', t: 'join', code: created.code, kind: 'spectator' });
    const room = app.rooms.get(created.code)!;
    now = created.expiresAt - 1; app.rooms.update(now);
    expect(app.rooms.get(created.code)).toBe(room); // still open one ms before the deadline
    const closes = [once(player.ws, 'close'), once(watcher.ws, 'close')];
    now = created.expiresAt; app.rooms.update(now);
    for (const [code] of await Promise.all(closes)) expect(code).toBe(1000);
    for (const c of [player, watcher]) expect(c.messages.filter((m) => m.t === 'closed')).toEqual([{ t: 'closed', reason: 'lobby-timeout', msg: expect.stringContaining('5 minutes') }]);
    expect(app.rooms.get(created.code)).toBeUndefined();
    expect(app.store.records.size).toBe(0);
    expect((await fetch(base + '/api/rooms/' + created.code)).status).toBe(404);
  });

  it('cancels the lobby timeout when the room fills in time', async () => {
    const created = await (await post()).json();
    const first = await client(); await first.send({ name: 'Tester', t: 'join', code: created.code }); await fillRoom(created.code);
    now = created.expiresAt - 1000; app.rooms.update(now); now += 3000; app.rooms.update(now); // countdown, then play
    now = created.expiresAt + 60_000; app.rooms.update(now);
    expect(app.rooms.get(created.code)).toBeDefined();
    expect(first.messages.some((m) => m.t === 'closed')).toBe(false);
  });

  it('lets a Host watch the lobby without a seat while three agents fill all seats', async () => {
    const { code } = await (await post()).json();
    const host = await client(); await host.send({ name: 'Tester', t: 'join', code, kind: 'spectator' });
    expect(app.rooms.get(code)?.filled()).toBe(0);
    for (const n of ['A', 'B', 'C']) { const c = await client(); await c.send({ t: 'join', code, name: n, kind: 'agent' }); }
    expect(app.rooms.get(code)?.filled()).toBe(3);
    expect(host.messages.some((x) => x.t === 'chat' && x.m.text === 'Player3 joined')).toBe(true);
  });

  describe('required player name', () => {
    const lastErr = (c: Awaited<ReturnType<typeof client>>) => c.messages.filter((m) => m.t === 'err').at(-1);
    const joined = (c: Awaited<ReturnType<typeof client>>) => c.messages.some((m) => m.t === 'joined');
    const bad: [string, unknown][] = [['missing', undefined], ['empty', ''], ['whitespace', '   \t '], ['control chars', '\u0000\n'], ['non-string', 5]];
    const flows: [string, (code: string, name: unknown) => unknown][] = [
      ['play (quick)', (_c, name) => ({ t: 'quick', level: 'easy', name })],
      ['play (join code)', (code, name) => ({ t: 'join', code, name, kind: 'agent' })],
      ['watch', (code, name) => ({ t: 'join', code, name, kind: 'spectator' })],
    ];
    for (const [flow, build] of flows) {
      for (const [label, name] of bad) {
        it(`${flow} rejects a ${label} name`, async () => {
          const created = await (await post()).json();
          const c = await client(); await c.send(build(created.code, name));
          if (label === 'non-string') expect(lastErr(c)).toMatchObject({ msg: 'Invalid message' });
          else expect(lastErr(c)).toMatchObject({ t: 'err', msg: 'Name required' });
          expect(joined(c)).toBe(false);
          expect(app.rooms.get(created.code)!.seats.every((s) => !s)).toBe(true);
        });
      }
      it(`${flow} accepts a valid name (trimmed)`, async () => {
        const created = await (await post()).json();
        const c = await client(); await c.send(build(created.code, '  Ada  '));
        expect(joined(c)).toBe(true);
        expect(lastErr(c)).toBeUndefined();
      });
    }
    it('host (hostToken spectator join) requires a name', async () => {
      const a = await (await post()).json();
      const none = await client(); await none.send({ t: 'join', code: a.code, kind: 'spectator', token: a.hostToken });
      expect(lastErr(none)).toMatchObject({ msg: 'Name required' }); expect(joined(none)).toBe(false);
      const ok = await client(); await ok.send({ t: 'join', code: a.code, kind: 'spectator', token: a.hostToken, name: ' Hosty ' });
      expect(ok.messages.find((m) => m.t === 'joined')).toMatchObject({ spectator: true });
    });
    it('a player seat-token resume does not need a name', async () => {
      const created = await (await post()).json();
      const p = await client(); await p.send({ t: 'join', code: created.code, kind: 'agent', name: 'Ada' });
      const token = p.messages.find((m) => m.t === 'joined')!.token as string;
      const again = await client(); await again.send({ t: 'join', code: created.code, token });
      expect(again.messages.find((m) => m.t === 'joined')).toMatchObject({ spectator: false });
    });
  });

  it('keeps hostToken private, per-room and distinct from seat tokens', async () => {
    const a = await (await post()).json();
    expect(a.hostToken).toMatch(/^[a-f0-9]{32}$/);
    expect(JSON.stringify(await (await fetch(base + '/api/rooms/' + a.code)).json())).not.toContain(a.hostToken);
    const watcher = await client(); await watcher.send({ name: 'Tester', t: 'join', code: a.code, kind: 'spectator' });
    const player = await client(); await player.send({ name: 'Tester', t: 'join', code: a.code, kind: 'agent' });
    const seatToken = player.messages.find((m) => m.t === 'joined')!.token as string;
    expect(seatToken).not.toBe(a.hostToken);
    expect(JSON.stringify([...watcher.messages, ...player.messages])).not.toContain(a.hostToken);
    const host = await client(); await host.send({ name: 'Host', t: 'join', code: a.code, kind: 'spectator', token: a.hostToken });
    expect(host.messages.find((m) => m.t === 'joined')?.spectator).toBe(true);
  });

  it('keeps spectators read-only and rejects the removed fillai message', async () => {
    const { code } = await (await post()).json();
    const host = await client(), spectator = await client();
    await host.send({ name: 'Tester', t: 'join', code }); await spectator.send({ name: 'Tester', t: 'join', code, kind: 'spectator' });
    for (const message of [{ t: 'chat', text: 'bad' }, { t: 'typing', on: true }, { t: 'in', k: 'A' }]) {
      await spectator.send(message); expect(spectator.messages.at(-1)).toEqual({ t: 'err', msg: 'Player seat required' });
    }
    expect(app.rooms.get(code)?.filled()).toBe(1);
    await host.send({ t: 'fillai' }); expect(host.messages.at(-1)).toEqual({ t: 'err', msg: 'Invalid message' });
    expect(app.rooms.get(code)?.filled()).toBe(1); // nothing ever fills the other seats on its own
    await host.send({ t: 'ping', c: 123 }); expect(host.messages.at(-1)).toEqual({ t: 'pong', c: 123 });
  });

  it('replaces a socket on reconnect and rejects repeated membership messages', async () => {
    const { code } = await (await post()).json(); const first = await client(), second = await client();
    await first.send({ name: 'Tester', t: 'join', code });
    const joined = first.messages.find((m) => m.t === 'joined')!;
    await first.send({ name: 'Tester', t: 'quick', level: 'easy' }); expect(first.messages.at(-1)?.t).toBe('err');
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

  it('caps input events and never closes the socket for message volume', async () => {
    const { code } = await (await post()).json(); const c = await client();
    await c.send({ name: 'Tester', t: 'join', code }); await fillRoom(code);
    app.rooms.update(now); now += 3000; app.rooms.update(now);
    for (let i = 0; i < 25; i++) c.ws.send(JSON.stringify({ t: 'in', k: 'A' }));
    await c.send({ t: 'ping', c: 1 });
    expect(app.rooms.get(code)?.queue.filter((e) => e.seat === 0)).toHaveLength(20);
    for (let i = 0; i < 65; i++) c.ws.send(JSON.stringify({ t: 'ping' }));
    await c.send({ t: 'ping', c: 2 });
    expect(c.ws.readyState).toBe(WebSocket.OPEN);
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
    const host = new URL(base).host;
    expect(health.headers.get('content-security-policy')).toContain(`connect-src 'self' ws://${host} wss://${host};`);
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

describe('proxy configuration', () => {
  it.each([false, true])('keys HTTP request limits by the forwarded address only with TRUST_PROXY=%s', async (trust) => {
    vi.stubEnv('TRUST_PROXY', String(trust)); await restart();
    const statuses = await Promise.all(Array.from({ length: 120 }, async () => (await fetch(base + '/health', { headers: { 'x-forwarded-for': '192.0.2.1' } })).status));
    expect(statuses.every((status) => status === 200)).toBe(true);
    expect((await fetch(base + '/health', { headers: { 'x-forwarded-for': '192.0.2.1' } })).status).toBe(429);
    expect((await fetch(base + '/health', { headers: { 'x-forwarded-for': '192.0.2.2' } })).status).toBe(trust ? 200 : 429);
  });

  it.each([false, true])('keys room creation limits by the forwarded address only with TRUST_PROXY=%s', async (trust) => {
    vi.stubEnv('TRUST_PROXY', String(trust)); await restart();
    for (let i = 0; i < 20; i++) expect((await post({}, '/api/create', { 'x-forwarded-for': '192.0.2.1' })).status).toBe(201);
    expect((await post({}, '/api/create', { 'x-forwarded-for': '192.0.2.1' })).status).toBe(429);
    expect((await post({}, '/api/create', { 'x-forwarded-for': '192.0.2.2' })).status).toBe(trust ? 201 : 429);
  });

  it.each([false, true])('keys WebSocket limits by the forwarded address only with TRUST_PROXY=%s', async (trust) => {
    vi.stubEnv('TRUST_PROXY', String(trust)); await restart();
    for (let i = 0; i < 60; i++) await client({ 'x-forwarded-for': '192.0.2.1' });
    await expect(client({ 'x-forwarded-for': '192.0.2.1' })).rejects.toThrow('429');
    if (trust) await expect(client({ 'x-forwarded-for': '192.0.2.2' })).resolves.toBeDefined();
    else await expect(client({ 'x-forwarded-for': '192.0.2.2' })).rejects.toThrow('429');
  });

  it('gives reconnects (?resume=1) their own larger budget than fresh connections', async () => {
    await restart();
    for (let i = 0; i < 60; i++) await client();
    await expect(client()).rejects.toThrow('429');
    const resume = async () => { const ws = new WebSocket(base.replace('http', 'ws') + '/ws?resume=1'); sockets.push(ws); await once(ws, 'open'); };
    await expect(resume()).resolves.toBeUndefined();
  });

  it('caps total upgrades per IP across normal and resume pools, with a reject-reason header', async () => {
    const lines: string[] = [];
    await restart({ log: (l) => lines.push(l) });
    const open = (q: string) => new Promise<{ status?: number; reason?: string }>((res) => {
      const ws = new WebSocket(base.replace('http', 'ws') + '/ws' + q); sockets.push(ws);
      ws.on('open', () => res({})); ws.on('unexpected-response', (_r, resp) => res({ status: resp.statusCode, reason: String(resp.headers['x-reject-reason']) }));
      ws.on('error', () => {});
    });
    for (let i = 0; i < 60; i++) expect(await open('')).toEqual({});
    for (let i = 0; i < 240; i++) expect(await open('?resume=1')).toEqual({}); // 300 total used
    expect(await open('?resume=1')).toEqual({ status: 429, reason: 'rate-limit' });
    expect(await open('')).toEqual({ status: 429, reason: 'rate-limit' });
    expect(lines.some((l) => l.includes('ws reject rate-limit'))).toBe(true);
  });

  it('never logs peer-controlled close reasons', async () => {
    const lines: string[] = [];
    await restart({ log: (l) => lines.push(l) });
    const c = await client(); const closed = once(c.ws, 'close');
    c.ws.close(4000, 'SECRET-SEAT-TOKEN'); await closed;
    await vi.waitFor(() => expect(lines.some((l) => l.includes('ws close code=4000'))).toBe(true));
    expect(lines.join('\n')).not.toContain('SECRET-SEAT-TOKEN');
  });

  it.each(['prefix', 'invalid'])('does not allow %s forwarded addresses to bypass limits', async (kind) => {
    await restart({ trustProxy: true });
    for (let i = 0; i <= 20; i++) {
      const forwarded = kind === 'prefix' ? `192.0.2.${i + 1}, 198.51.100.1` : `invalid-${i}`;
      expect((await post({}, '/api/create', { 'x-forwarded-for': forwarded })).status).toBe(i < 20 ? 201 : 429);
    }
  });

  it('uses the configured public host and port for WebSocket CSP sources', async () => {
    await restart({ publicOrigin: 'https://puck.example:8443' });
    const response = await fetch(base + '/health');
    expect(response.headers.get('content-security-policy')).toContain("connect-src 'self' ws://puck.example:8443 wss://puck.example:8443;");
  });
});

describe('persistence, exports and leaderboard endpoints', () => {
  it('prunes settled writes and keeps the leaderboard and replay available after a failed write', async () => {
    // Inspect the queue as well as behavior to catch retention of settled promises.
    const pending = (app.store as unknown as { pending: Map<string, Promise<void>> }).pending;
    app.store.save(record()); expect(pending.size).toBe(1);
    await app.store.flush(); expect(pending.size).toBe(0);
    const failed = { ...record(), id: '111111111111' };
    await mkdir(join(root, 'data', failed.id + '.json.tmp'));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    app.store.save(failed); expect(pending.size).toBe(1);
    await Promise.all([
      expect(app.store.get(failed.id)).resolves.toEqual(failed),
      expect(app.store.flush()).resolves.toBeUndefined(),
    ]);
    expect(pending.size).toBe(0); expect(logged).toHaveBeenCalledTimes(1);
    app.store.save({ ...record(), id: '222222222222' });
    const response = await fetch(base + '/api/leaderboard');
    expect(response.status).toBe(200); expect((await response.json()).entries[0].matches).toBe(3);
    expect((await fetch(base + '/api/replay/' + failed.id)).status).toBe(200);
    expect(pending.size).toBe(0);
  });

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

  it('migrates legacy-scheme records on load: old standard -> easy (replay-exact), old easy/hard skipped', async () => {
    const dir = join(root, 'legacy'); await mkdir(dir, { recursive: true });
    const legacy = (id: string, level: string) => { const { levelScheme: _drop, ...r } = record(); return { ...r, id, level, rounds: r.rounds.map((x) => ({ ...x, level })) }; };
    await writeFile(join(dir, 'aaaaaaaaaaaa.json'), JSON.stringify(legacy('aaaaaaaaaaaa', 'standard')));
    await writeFile(join(dir, 'bbbbbbbbbbbb.json'), JSON.stringify(legacy('bbbbbbbbbbbb', 'easy')));
    await writeFile(join(dir, 'cccccccccccc.json'), JSON.stringify(legacy('cccccccccccc', 'hard')));
    await writeFile(join(dir, 'dddddddddddd.json'), JSON.stringify({ ...record(), id: 'dddddddddddd', level: 'standard' })); // current scheme keeps 'standard'
    const store = new MatchStore(dir); await store.load();
    expect(store.records.get('aaaaaaaaaaaa')).toMatchObject({ level: 'easy', levelScheme: 3, rounds: [{ level: 'easy' }] });
    expect(store.records.has('bbbbbbbbbbbb')).toBe(false); expect(store.records.has('cccccccccccc')).toBe(false);
    expect(store.records.get('dddddddddddd')).toMatchObject({ level: 'standard', levelScheme: 3 });
  });

  it('returns replay JSON, Markdown and CSV with safely encoded user content', async () => {
    const saved = record(); app.store.save(saved);
    expect(await (await fetch(base + '/api/replay/' + saved.id)).json()).toEqual(saved);
    expect(await (await fetch(base + '/api/matches/' + saved.id + '/export?format=json')).json()).toEqual(saved);
    const markdown = await fetch(base + '/api/matches/' + saved.id + '/export?format=markdown');
    expect(markdown.headers.get('content-disposition')).toContain('.md');
    const text = await markdown.text(); expect(text).toContain('&lt;script&gt;'); expect(text).not.toContain('<script>');
    expect(text).toMatch(/- Player1: /); expect(text).toMatch(/\| Player\d \|/); expect(text).not.toMatch(/\bP[123]\b/);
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
    const overview = await (await fetch(base + '/api/leaderboard')).json();
    expect(overview).toMatchObject({ total: 3, minGames: 3 });
    expect(overview.rows[0]).toMatchObject({ rank: 1, provisional: false, matches: 3 });
    expect((await fetch(base + '/api/leaderboard?difficulty=bad')).status).toBe(400);
    expect((await fetch(base + '/api/leaderboard?kind=bad')).status).toBe(400);
  });

  it('shows games completed through the real room -> store path, under the page default filters', async () => {
    const finishGame = async (kind: 'human' | 'agent') => {
      const room = app.rooms.create('standard'), clients = [await client(), await client(), await client()];
      for (const [i, c] of clients.entries()) await c.send({ t: 'join', code: room.code, name: `P${i}`, kind });
      app.rooms.update(now); now += 3000; app.rooms.update(now);
      expect(room.phase).toBe('playing');
      // Let the real clock run: rounds time out (3 rounds), then the match is recorded by endRound -> finish.
      for (let i = 0; i < 4000 && !room.finished; i++) { now += 250; app.rooms.update(now); }
      expect(room.finished).toBe(true); expect(room.record?.rounds.length).toBeGreaterThan(0);
      await app.store.flush();
    };
    await finishGame('human');
    const asPage = async (kind?: string) => (await fetch(`${base}/api/leaderboard?${kind ? `kind=${kind}&` : ''}difficulty=all`)).json();
    // The page sends no kind at all; the server defaults to every trio.
    const noKind = () => asPage();
    // One human game: a kind=agent filter hides it, but the default (what the page sends) shows it.
    expect(await noKind()).toMatchObject({ total: 1, shown: 1 });
    const agentView = await asPage('agent');
    expect(agentView).toMatchObject({ total: 1, shown: 0 }); expect(agentView.rows).toEqual([]);
    const all = await noKind();
    expect(all.total).toBe(1); expect(all.rows).toHaveLength(1);
    expect(all.rows[0]).toMatchObject({ matches: 1, wins: 0, provisional: true, rank: null, kind: 'human' });
    await finishGame('human'); await finishGame('human');
    expect((await noKind()).rows[0]).toMatchObject({ matches: 3, wins: 0, provisional: false, rank: 1 });
    await restart(); // persists across restarts
    expect((await noKind()).total).toBe(3);
  });
});
