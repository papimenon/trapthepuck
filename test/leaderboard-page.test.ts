// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { fmtRate, fmtTime, mount, render, trioName } from '../src/client/leaderboard';

const EVIL = '<img src=x onerror=alert(1)>';
const row = (name: string, extra: object = {}) => ({ seats: [{ name, kind: 'human' }, { name: 'b', kind: 'agent' }, { name: 'c', kind: 'agent' }],
  matches: 3, wins: 2, winRate: 2 / 3, bestCaptureMs: 1500, avgCaptureMs: 2500, rank: 1, provisional: false, ...extra });
const data = (total: number, name: string) => ({ total, minGames: 3, rows: [row(name), row('prov', { rank: null, provisional: true, matches: 1 })],
  levels: { easy: { total: 1, leaders: [row(name)] }, standard: { total: 0, leaders: [] }, hard: { total: 2, leaders: [row('H')] } } });

beforeEach(() => {
  const html = readFileSync('public/leaderboard.html', 'utf8');
  document.documentElement.innerHTML = html.replace(/<script[\s\S]*?<\/script>|<link[^>]*>/g, "");
});

describe('leaderboard page', () => {
  it('formats trios and stats', () => {
    expect(trioName(row('a').seats)).toBe('a + b + c');
    expect(fmtTime(null)).toBe('–'); expect(fmtTime(12345)).toBe('12.3 s'); expect(fmtRate(2 / 3)).toBe('67%');
  });
  it('renders hostile names literally in both tables, with total, provisional rows and per-difficulty leaders', () => {
    render(data(7, EVIL));
    expect(document.getElementById('lb-total')!.textContent).toBe('7');
    expect(document.querySelector('img[src="x"]')).toBeNull();
    const main = [...document.querySelectorAll('#lb-body tr')];
    expect(main).toHaveLength(2);
    expect(main[0].querySelector('th')!.textContent).toBe(`${EVIL} + b + c`);
    expect(main[1].classList.contains('prov')).toBe(true);
    expect(main[1].textContent).toContain('provisional'); expect(main[1].querySelector('td')!.textContent).toBe('–');
    const sections = [...document.querySelectorAll('#lb-levels section')];
    expect(sections.map((s) => s.querySelector('h3')!.textContent)).toEqual(['easy · 1 game', 'standard · 0 games', 'hard · 2 games']);
    expect(sections[0].querySelector('th.trio')!.textContent).toBe(`${EVIL} + b + c`);
    expect(sections[1].textContent).toContain('No trio has 3+ games at standard');
    expect(sections[2].querySelector('th.trio')!.textContent).toBe('H + b + c');
  });
  it('has no Show/kind selector and never sends a kind filter', async () => {
    expect(document.getElementById('lb-kind')).toBeNull();
    expect(document.body.textContent).not.toMatch(/Agent trios|All trios/);
    const urls: string[] = [];
    const fetchFn = (async (url: string) => { urls.push(url); return { ok: true, json: async () => data(1, 'x') }; }) as unknown as typeof fetch;
    await mount(document, fetchFn)();
    expect(urls).toEqual(['/api/leaderboard?difficulty=all']);
  });
  it('only the latest filter selection renders, whatever order responses arrive in', async () => {
    const pending: { url: string; resolve: (d: unknown) => void; reject: (e: unknown) => void }[] = [];
    const fetchFn = ((url: string) => new Promise((resolve, reject) => pending.push({ url, resolve: (d) => resolve({ ok: true, json: async () => d }), reject })) ) as unknown as typeof fetch;
    mount(document, fetchFn);
    const diff = document.getElementById('lb-diff') as HTMLSelectElement;
    diff.value = 'easy'; diff.dispatchEvent(new Event('change'));
    diff.value = 'hard'; diff.dispatchEvent(new Event('change'));
    expect(pending.map((p) => p.url.split('difficulty=')[1])).toEqual(['easy', 'hard']);
    pending[1].resolve(data(20, 'HARD'));
    await new Promise((r) => setTimeout(r, 0));
    pending[0].resolve(data(10, 'EASY'));
    await new Promise((r) => setTimeout(r, 0));
    expect(document.getElementById('lb-total')!.textContent).toBe('20');
    expect(document.querySelector('#lb-body th')!.textContent).toContain('HARD');
  });
  it('a stale failure does not clobber a newer success, and a current failure clears old data', async () => {
    const calls: { resolve: (d: unknown) => void; reject: (e: unknown) => void }[] = [];
    const fetchFn = (() => new Promise((resolve, reject) => calls.push({ resolve: (d) => resolve({ ok: true, json: async () => d }), reject }))) as unknown as typeof fetch;
    const load = mount(document, fetchFn);
    const tick = () => new Promise((r) => setTimeout(r, 0));
    void load(); void load();
    calls[1].resolve(data(5, 'OK')); await tick();
    calls[0].reject(new DOMException('aborted', 'AbortError')); await tick();
    expect(document.getElementById('lb-total')!.textContent).toBe('5');
    expect(document.getElementById('lb-status')!.classList.contains('hidden')).toBe(true);
    void load();
    calls[2].reject(new Error('down')); await tick();
    expect(document.getElementById('lb-total')!.textContent).toBe('–');
    expect(document.querySelectorAll('#lb-body tr')).toHaveLength(0);
    expect(document.querySelectorAll('#lb-levels section')).toHaveLength(0);
    expect(document.getElementById('lb-status')!.textContent).toBe('Could not load the leaderboard.');
  });
  it('is linked from the lobby and never uses innerHTML in the client', () => {
    expect(readFileSync('public/index.html', 'utf8')).toContain('href="/leaderboard.html"');
    expect(readFileSync('src/client/leaderboard.ts', 'utf8')).not.toMatch(/innerHTML|insertAdjacentHTML|outerHTML/);
  });
});
