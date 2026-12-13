import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ChatMsg, MatchRecord } from '../src/shared/protocol';
import { scoreConversation, snippet } from '../src/server/conversation';
import { FEATURED_SIZE, FeaturedStore } from '../src/server/featured';
import { createGameServer } from '../src/server/index';

let n = 0;
const msg = (seat: number, text: string, extra: Partial<ChatMsg> = {}): ChatMsg =>
  ({ id: ++n, tick: n, round: 1, seat, kind: 'human', name: `P${seat + 1}`, text, ...extra });
const talk = (k: number, mk: (i: number) => string = (i) => `message number ${i} about strategy`): ChatMsg[] =>
  Array.from({ length: k }, (_, i) => msg(i % 2, mk(i)));
const rec = (id: string, chat: ChatMsg[], extra: Partial<MatchRecord> = {}): MatchRecord => ({
  levelScheme: 2, id, code: 'ABCD', level: 'standard', quick: false, createdAt: 0, finishedAt: 1000,
  seats: [{ name: 'A', kind: 'human' }, { name: 'B', kind: 'agent' }, { name: 'C', kind: 'human' }],
  rounds: [], chat, result: { won: true, round: 1, timeMs: 5000 }, chatBudget: false, ...extra });
const id = (i: number) => i.toString(16).padStart(12, '0');

describe('scoreConversation', () => {
  it('is zero for empty, system-only, whitespace-only, one-sided and tiny chats', () => {
    expect(scoreConversation([]).score).toBe(0);
    expect(scoreConversation([msg(-1, 'hello', { system: true }), msg(0, '   ')]).score).toBe(0);
    expect(scoreConversation(Array.from({ length: 10 }, (_, i) => msg(0, `solo thought ${i}`))).score).toBe(0);
    expect(scoreConversation(talk(2)).score).toBe(0);
  });
  it('is deterministic and rises with volume and back-and-forth', () => {
    const a = talk(6), b = talk(14);
    expect(scoreConversation(a)).toEqual(scoreConversation(a));
    expect(scoreConversation(b).score).toBeGreaterThan(scoreConversation(a).score);
    const lopsided = [msg(0, 'one two three'), msg(0, 'four five six'), msg(0, 'seven eight nine'), msg(1, 'ten eleven twelve')];
    const alternating = [msg(0, 'one two three'), msg(1, 'four five six'), msg(0, 'seven eight nine'), msg(1, 'ten eleven twelve')];
    const l = scoreConversation(lopsided), s = scoreConversation(alternating);
    expect(s.turns).toBe(3); expect(l.turns).toBe(1);
    expect(s.score).toBeGreaterThan(l.score);
  });
  it('rewards vocabulary diversity and penalizes repeated-message spam', () => {
    const varied = scoreConversation(talk(10, (i) => `unique phrase ${i * 7} alpha${i} beta${i}`));
    const dull = scoreConversation(talk(10, () => 'go go go go go go'));
    expect(varied.score).toBeGreaterThan(dull.score);
    const spam = [...talk(6), ...Array.from({ length: 30 }, () => msg(0, 'spam spam'))];
    const clean = scoreConversation(talk(6));
    const s = scoreConversation(spam);
    expect(s.messages).toBe(clean.messages + 1); // repeats collapse
    expect(s.spamRatio).toBeGreaterThan(0.5);
    expect(s.score).toBeLessThan(clean.score);
  });
  it('caps volume so flooding cannot dominate', () => {
    const big = scoreConversation(talk(300, (i) => `distinct ${i} words here`));
    expect(Number.isFinite(big.score)).toBe(true);
    expect(big.score).toBeLessThan(300);
  });
  it('snippet picks longest messages in order and truncates', () => {
    const chat = [msg(0, 'hi'), msg(1, 'x'.repeat(500)), msg(0, 'a medium sized message'), msg(1, 'short'), msg(-1, 'sys', { system: true })];
    const s = snippet(chat, 2, 20);
    expect(s).toHaveLength(2);
    expect(s[0].text).toBe('x'.repeat(19) + '…');
    expect(s[1].text).toBe('a medium sized messa'.slice(0, 19) + '…');
  });
});

describe('FeaturedStore', () => {
  let dir: string;
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'puck-feat-')); });
  let stores: FeaturedStore[] = [];
  afterEach(async () => { await Promise.all(stores.map((x) => x.flush())); stores = []; await rm(dir, { recursive: true, force: true }); });
  const game = (i: number, k: number) => rec(id(i), talk(k, (j) => `game ${i} line ${j} word${j * i}`), { finishedAt: i });

  it('fills first, ignores chatless games, keeps ranked order', async () => {
    const s = new FeaturedStore(dir); stores.push(s); await s.load([]);
    expect(s.consider(rec(id(99), []))).toBe(false);
    expect(s.consider(game(1, 4))).toBe(true);
    expect(s.consider(game(2, 12))).toBe(true);
    expect(s.consider(game(3, 8))).toBe(true);
    expect(s.entries.map((e) => e.id)).toEqual([id(2), id(3), id(1)]);
  });
  it('evicts the lowest when full, rejects worse, and does not duplicate', async () => {
    const s = new FeaturedStore(dir); stores.push(s); await s.load([]);
    for (let i = 1; i <= 5; i++) s.consider(game(i, 4 + i * 2)); // 5 is best, 1 is worst
    expect(s.entries).toHaveLength(FEATURED_SIZE);
    expect(s.consider(game(1, 4))).toBe(false);          // duplicate id
    expect(s.consider(game(6, 4))).toBe(false);          // worse than the 5th
    expect(s.consider(game(7, 20))).toBe(true);          // beats everyone
    expect(s.entries.map((e) => e.id)).toEqual([id(7), id(5), id(4), id(3), id(2)]);
    expect(s.entries.some((e) => e.id === id(1))).toBe(false);
    expect(s.consider(game(8, 11))).toBe(true);          // middle: re-ranked, lowest (2) evicted
    expect(s.entries.map((e) => e.id)).toEqual([id(7), id(5), id(4), id(8), id(3)]);
  });
  it('persists across restarts, survives concurrent considers, and backfills when no file exists', async () => {
    const s = new FeaturedStore(dir); stores.push(s); await s.load([]);
    await Promise.all(Array.from({ length: 12 }, async (_, i) => { s.consider(game(i + 1, 4 + i)); }));
    await s.flush();
    const onDisk = JSON.parse(await readFile(join(dir, 'featured', 'top.json'), 'utf8')).entries.map((e: { id: string }) => e.id);
    expect(onDisk).toEqual(s.entries.map((e) => e.id));
    expect(onDisk).toHaveLength(5);
    const again = new FeaturedStore(dir); stores.push(again); await again.load([]);
    expect(again.entries.map((e) => e.id)).toEqual(onDisk);
    const dir2 = await mkdtemp(join(tmpdir(), 'puck-feat-'));
    try {
      const b = new FeaturedStore(dir2); await b.load([game(1, 5), game(2, 9), rec(id(3), [])]);
      expect(b.entries.map((e) => e.id)).toEqual([id(2), id(1)]);
    } finally { await rm(dir2, { recursive: true, force: true }); }
  });
  it('rebuilds from a corrupt file and skips aborted matches', async () => {
    await mkdir(join(dir, 'featured')); await writeFile(join(dir, 'featured', 'top.json'), '{nope');
    const s = new FeaturedStore(dir); stores.push(s); await s.load([{ ...game(1, 8), aborted: true }, game(2, 8)]);
    expect(s.entries.map((e) => e.id)).toEqual([id(2)]);
  });
});

describe('GET /api/featured-replays', () => {
  let root: string, app: Awaited<ReturnType<typeof createGameServer>>, base: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'puck-feat-srv-'));
    app = await createGameServer({ dataDir: join(root, 'data'), staticDir: join(root, 's'), autoTick: false });
    base = `http://127.0.0.1:${(await app.listen(0)).port}`;
  });
  afterEach(async () => { await app.close(); await rm(root, { recursive: true, force: true }); });

  it('returns an empty list at first', async () => {
    const r = await fetch(base + '/api/featured-replays');
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ entries: [] });
  });
  it('features a finished game, with ranks, raw text as JSON, and survives restart', async () => {
    const evil = '<img src=x onerror=alert(1)> hello there friend';
    const room = app.rooms.create('standard');
    room.onFinish(rec(id(1), [msg(0, evil), msg(1, 'second reply here'), msg(0, 'third line of banter'), msg(1, 'fourth line of banter')]));
    app.rooms.create('standard').onFinish(rec(id(2), []));
    const body = await (await fetch(base + '/api/featured-replays')).json() as { entries: { rank: number; id: string; snippet: { text: string }[]; players: unknown[] }[] };
    expect(body.entries).toHaveLength(1);
    expect(body.entries[0]).toMatchObject({ rank: 1, id: id(1) });
    expect(body.entries[0].snippet.some((s) => s.text.includes('<img'))).toBe(true);
    await app.close();
    app = await createGameServer({ dataDir: join(root, 'data'), staticDir: join(root, 's'), autoTick: false });
    base = `http://127.0.0.1:${(await app.listen(0)).port}`;
    expect(app.featured.entries.map((e) => e.id)).toEqual([id(1)]);
  });
});

describe('showcase page', () => {
  it('never uses innerHTML for server text, and is linked from the lobby', () => {
    expect(readFileSync('src/client/showcase.ts', 'utf8')).not.toMatch(/innerHTML|insertAdjacentHTML|outerHTML/);
    expect(readFileSync('public/index.html', 'utf8')).toContain('href="/showcase.html"');
    expect(readFileSync('public/showcase.html', 'utf8')).toContain('/showcase.js');
  });
});
