import type { Investor, Startup } from '../types';

export interface SearchHit { id: string; kind: 'startup' | 'investor'; name: string; matched: string }

export function norm(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

/** Search entities by name or alias. Prefix matches rank first, then substring matches; ties by name. */
export function searchEntities(query: string, startups: Startup[], investors: Investor[], limit = 8): SearchHit[] {
  const q = norm(query);
  if (!q) return [];
  const hits: (SearchHit & { rank: number })[] = [];
  const consider = (id: string, kind: SearchHit['kind'], name: string, aliases: string[]) => {
    let best: { rank: number; matched: string } | null = null;
    for (const cand of [name, ...aliases]) {
      const n = norm(cand);
      const idx = n.indexOf(q);
      if (idx === -1) continue;
      const rank = n === q ? 0 : idx === 0 ? 1 : n.split(/[\s&-]+/).some((w) => w.startsWith(q)) ? 2 : 3;
      if (!best || rank < best.rank) best = { rank, matched: cand };
    }
    if (best) hits.push({ id, kind, name, matched: best.matched, rank: best.rank });
  };
  for (const s of startups) consider(s.id, 'startup', s.name, s.aliases);
  for (const i of investors) consider(i.id, 'investor', i.name, i.aliases);
  hits.sort((a, b) => a.rank - b.rank || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return hits.slice(0, limit).map(({ rank: _rank, ...h }) => h);
}
