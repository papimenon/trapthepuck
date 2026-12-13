import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ChatMsg, MatchRecord } from '../src/shared/protocol';
import { scoreConversation, snippet } from '../src/server/conversation';
import { FEATURED_SIZE, FeaturedStore, isWatchable } from '../src/server/featured';
import { createGameServer } from '../src/server/index';

let n = 0;
const msg = (seat: number, text: string, extra: Partial<ChatMsg> = {}): ChatMsg =>
  ({ id: ++n, tick: n, round: 1, seat, kind: 'human', name: `P${seat + 1}`, text, ...extra });
const talk = (k: number, mk: (i: number) => string = (i) => `message number ${i} about strategy`): ChatMsg[] =>
  Array.from({ length: k }, (_, i) => msg(i % 2, mk(i)));
const rec = (id: string, chat: ChatMsg[], extra: Partial<MatchRecord> = {}): MatchRecord => ({
  levelScheme: 3, id, code: 'ABCD', level: 'standard', quick: false, createdAt: 0, finishedAt: 1000,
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

  it('fills open slots with the first games even without chat, and keeps ranked order', async () => {
    const s = new FeaturedStore(dir); stores.push(s); await s.load([]);
    expect(s.consider(rec(id(99), []))).toBe(true);
    expect(s.consider({ ...game(98, 12), aborted: true })).toBe(false);
    expect(s.consider(game(1, 4))).toBe(true);
    expect(s.consider(game(2, 12))).toBe(true);
    expect(s.consider(game(3, 8))).toBe(true);
    expect(s.entries.map((e) => e.id)).toEqual([id(2), id(3), id(1), id(99)]);
    expect(s.entries[3].score).toBe(0);
  });
  it('zero-score games fill 5 slots, then better games evict the lowest and ties keep the earlier game', async () => {
    const s = new FeaturedStore(dir); stores.push(s); await s.load([]);
    for (let i = 1; i <= 6; i++) s.consider(rec(id(i), [], { finishedAt: i }));
    expect(s.entries.map((e) => e.id)).toEqual([1, 2, 3, 4, 5].map(id)); // 6th zero-score tie loses to earlier games
    expect(s.consider(game(7, 6))).toBe(true);
    expect(s.entries.map((e) => e.id)).toEqual([id(7), id(1), id(2), id(3), id(4)]);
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
    const games = Array.from({ length: 12 }, (_, i) => game(i + 1, 4 + i));
    await Promise.all(games.map(async (g) => { s.consider(g); }));
    await s.flush();
    const onDisk = JSON.parse(await readFile(join(dir, 'featured', 'top.json'), 'utf8')).entries.map((e: { id: string }) => e.id);
    expect(onDisk).toEqual(s.entries.map((e) => e.id));
    expect(onDisk).toHaveLength(5);
    const again = new FeaturedStore(dir); stores.push(again); await again.load(games);
    expect(again.entries.map((e) => e.id)).toEqual(onDisk);
    const dir2 = await mkdtemp(join(tmpdir(), 'puck-feat-'));
    try {
      const b = new FeaturedStore(dir2); await b.load([game(1, 5), game(2, 9), rec(id(3), [])]);
      expect(b.entries.map((e) => e.id)).toEqual([id(2), id(1), id(3)]);
    } finally { await rm(dir2, { recursive: true, force: true }); }
  });
  const ids = (st: FeaturedStore) => st.entries.map((e) => e.id);
  const diskIds = async () => (JSON.parse(await readFile(join(dir, 'featured', 'top.json'), 'utf8')).entries as { id: string }[]).map((e) => e.id);
  it('restart reconciliation: clean restart is unchanged', async () => {
    const records = [game(1, 5), game(2, 9), game(3, 7)];
    const a = new FeaturedStore(dir); stores.push(a); await a.load(records); await a.flush();
    const b = new FeaturedStore(dir); stores.push(b); await b.load(records);
    expect(ids(b)).toEqual(ids(a)); expect(await diskIds()).toEqual(ids(a));
  });
  it('restart reconciliation: replay saved but index write lost -> entry restored', async () => {
    const early = [game(1, 5), game(2, 9)], late = game(3, 20);
    const a = new FeaturedStore(dir); stores.push(a); await a.load(early); await a.flush();
    const b = new FeaturedStore(dir); stores.push(b); await b.load([...early, late]);
    expect(ids(b)).toEqual([id(3), id(2), id(1)]); expect(await diskIds()).toEqual(ids(b));
  });
  it('restart reconciliation: index entry whose replay is missing is dropped (and the slot refilled)', async () => {
    const all = [game(1, 5), game(2, 9), game(3, 7)];
    const a = new FeaturedStore(dir); stores.push(a); await a.load(all); await a.flush();
    const b = new FeaturedStore(dir); stores.push(b); await b.load([all[0], all[2]]); // match 2's file never made it
    expect(ids(b)).toEqual([id(3), id(1)]); expect(await diskIds()).toEqual(ids(b));
  });
  it('restart reconciliation respects top-5 when many matches are missing from the index', async () => {
    const all = Array.from({ length: 8 }, (_, i) => game(i + 1, 4 + i));
    const a = new FeaturedStore(dir); stores.push(a); await a.load(all.slice(0, 3)); await a.flush();
    const b = new FeaturedStore(dir); stores.push(b); await b.load(all);
    expect(ids(b)).toEqual([8, 7, 6, 5, 4].map(id));
  });
  it('rebuilds from a corrupt file and skips aborted matches', async () => {
    await mkdir(join(dir, 'featured')); await writeFile(join(dir, 'featured', 'top.json'), '{nope');
    const s = new FeaturedStore(dir); stores.push(s); await s.load([{ ...game(1, 8), aborted: true }, game(2, 8)]);
    expect(s.entries.map((e) => e.id)).toEqual([id(2)]);
  });
});

describe('malformed saved matches', () => {
  let root: string;
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'puck-feat-bad-')); });
  afterEach(() => rm(root, { recursive: true, force: true }));
  const bad = (i: number, patch: Record<string, unknown>) => ({ ...rec(id(i), []), ...patch }) as unknown as MatchRecord;

  it('FeaturedStore.load / consider skip malformed records and keep healthy ones', async () => {
    const healthy = [rec(id(1), talk(6), { finishedAt: 1 }), rec(id(2), talk(8), { finishedAt: 2 })];
    const malformed = [bad(10, { chat: [null] }), bad(11, { chat: [msg(0, 12345 as unknown as string), msg(1, 'x')] }),
      bad(12, { participants: [null] }), bad(13, { chat: [undefined, 'str', 7] })];
    const s = new FeaturedStore(root);
    await s.load([...healthy, ...malformed]);
    await s.flush();
    expect(s.entries.map((e) => e.id)).toEqual(expect.arrayContaining([id(1), id(2)]));
    expect(s.entries.map((e) => e.id)).toEqual([id(2), id(1)]); // malformed matches are not featured at all
    expect(s.entries.every((e) => isWatchable(healthy.find((h) => h.id === e.id)!))).toBe(true);
    expect(s.consider(bad(14, { chat: [null] }))).toBe(false);
    expect(() => s.consider(bad(14, { chat: [null] }))).not.toThrow();
  });
  it('createGameServer starts with a valid index plus malformed matches; healthy matches stay featured', async () => {
    const data = join(root, 'data');
    const seed = new FeaturedStore(data);
    const healthy = [rec(id(1), talk(6), { finishedAt: 1 }), rec(id(2), talk(8), { finishedAt: 2 })];
    await seed.load(healthy); await seed.flush();
    const files: MatchRecord[] = [...healthy, bad(10, { chat: [null] }), bad(11, { chat: [msg(0, 12345 as unknown as string)] }), bad(12, { participants: [null] })];
    await Promise.all(files.map((r) => writeFile(join(data, `${r.id}.json`), JSON.stringify(r))));
    const app = await createGameServer({ dataDir: data, staticDir: join(root, 's'), autoTick: false });
    try {
      expect(app.featured.entries.map((e) => e.id)).toEqual([id(2), id(1)]);
      const base = `http://127.0.0.1:${(await app.listen(0)).port}`;
      expect((await fetch(base + '/api/featured-replays')).status).toBe(200);
    } finally { await app.close(); }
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
    app.rooms.create('standard').onFinish(rec(id(2), [])); // no chat: still fills an open slot
    const body = await (await fetch(base + '/api/featured-replays')).json() as { entries: { rank: number; id: string; snippet: { text: string }[]; players: unknown[] }[] };
    expect(body.entries.map((e) => e.id)).toEqual([id(1), id(2)]);
    expect(body.entries[0]).toMatchObject({ rank: 1, id: id(1) });
    expect(body.entries[0].snippet.some((s) => s.text.includes('<img'))).toBe(true);
    await app.close();
    app = await createGameServer({ dataDir: join(root, 'data'), staticDir: join(root, 's'), autoTick: false });
    base = `http://127.0.0.1:${(await app.listen(0)).port}`;
    expect(app.featured.entries.map((e) => e.id)).toEqual([id(1)].concat([id(2)]));
  });
});

describe('showcase page', () => {
  it('never uses innerHTML for server text, and is linked from the lobby', () => {
    expect(readFileSync('src/client/showcase.ts', 'utf8')).not.toMatch(/innerHTML|insertAdjacentHTML|outerHTML/);
    expect(readFileSync('public/index.html', 'utf8')).toContain('href="/showcase.html"');
    expect(readFileSync('public/showcase.html', 'utf8')).toContain('/showcase.js');
  });
});

/** Minimal DOM stand-in: text is only ever a text node, so anything parsed as HTML would show up as an element. */
class FakeNode {
  tagName = ''; className = ''; href = ''; text: string | null = null; children: FakeNode[] = [];
  constructor(tag = '') { this.tagName = tag.toUpperCase(); }
  set textContent(v: string) { this.text = v; this.children = []; }
  get textContent(): string { return (this.text ?? '') + this.children.map((c) => c.textContent).join(''); }
  append(...n: FakeNode[]) { this.children.push(...n); }
  replaceChildren(...n: FakeNode[]) { this.text = null; this.children = n; }
  walk(): FakeNode[] { return [this, ...this.children.flatMap((c) => c.walk())]; }
}
describe('showcase DOM rendering', () => {
  it('renders hostile names/chat as inert text, links to the replay viewer, and shows empty + no-chat states', async () => {
    vi.stubGlobal('document', { getElementById: () => null, createElement: (t: string) => new FakeNode(t), createTextNode: (t: string) => { const x = new FakeNode(); x.text = t; return x; } });
    try {
      const { renderList } = await import('../src/client/showcase');
      const evil = '<img src=x onerror=alert(1)><script>alert(2)</script>';
      const root = new FakeNode('div');
      const entry = (rank: number, snip: { name: string; text: string }[], score = 12.5) => ({ rank, id: id(rank), score, level: 'standard', won: true, round: 1,
        players: [{ name: evil, kind: 'human' }, { name: 'B', kind: 'agent' }], stats: { messages: snip.length, turns: 1 }, snippet: snip });
      renderList(root as unknown as HTMLElement, [entry(1, [{ name: evil, text: evil }]), entry(2, [], 0)]);
      const nodes = root.walk();
      expect(nodes.map((n) => n.tagName).filter((t) => ['IMG', 'SCRIPT'].includes(t))).toEqual([]);
      expect(root.textContent).toContain(evil);
      const links = nodes.filter((n) => n.tagName === 'A').map((n) => n.href);
      expect(links).toEqual([`/replay/?id=${id(1)}`, `/replay/?id=${id(2)}`]);
      expect(root.textContent).toContain('No chat in this game.');
      renderList(root as unknown as HTMLElement, []);
      expect(root.textContent).toContain('No featured replays yet');
      expect(root.walk().some((n) => n.tagName === 'A')).toBe(false);
    } finally { vi.unstubAllGlobals(); }
  });
});
