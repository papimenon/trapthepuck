// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { fmtRate, fmtTime, trioName } from '../src/client/leaderboard';

describe('leaderboard page', () => {
  it('formats trios and stats', () => {
    expect(trioName([{ name: 'a', kind: 'human' }, { name: 'b', kind: 'agent' }, { name: 'c', kind: 'agent' }])).toBe('a + b + c');
    expect(fmtTime(null)).toBe('–'); expect(fmtTime(12345)).toBe('12.3 s'); expect(fmtRate(2 / 3)).toBe('67%');
  });
  it('renders names only via textContent and is linked from the lobby', async () => {
    const src = await readFile('src/client/leaderboard.ts', 'utf8');
    expect(src).not.toMatch(/innerHTML|insertAdjacentHTML|outerHTML/);
    expect(await readFile('public/index.html', 'utf8')).toContain('href="/leaderboard.html"');
    expect(await readFile('public/leaderboard.html', 'utf8')).toContain('/leaderboard.js');
  });
});
