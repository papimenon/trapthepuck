import Graph from 'graphology';
import forceAtlas2 from 'graphology-layout-forceatlas2';
import type { Claim, Dataset } from '../types';
import { hashString, Rng } from '../data/rng';

export type Positions = Record<string, { x: number; y: number }>;

/**
 * Deterministic ForceAtlas2 layout over the *potential* graph of a domain (every non-rejected participation claim,
 * including the simulated-run pool) so node positions stay stable as entities are promoted or filtered.
 */
export function computeLayout(
  dataset: Pick<Dataset, 'rounds'>, claims: Claim[], startupIds: Set<string>, iterations = 260,
): Positions {
  const roundToStartup = new Map(dataset.rounds.map((r) => [r.id, r.startupId]));
  const g = new Graph({ type: 'undirected', multi: false });
  const addNode = (id: string) => {
    if (g.hasNode(id)) return;
    const r = new Rng(hashString(id));
    const ang = r.next() * Math.PI * 2;
    const rad = 10 + r.next() * 40;
    g.addNode(id, { x: Math.cos(ang) * rad, y: Math.sin(ang) * rad });
  };
  const sorted = [...claims].filter((c) => c.relation === 'round_participation' && c.status !== 'rejected').sort((a, b) => (a.id < b.id ? -1 : 1));
  for (const c of sorted) {
    if (c.relation !== 'round_participation') continue;
    const st = roundToStartup.get(c.subject);
    if (!st || !startupIds.has(st)) continue;
    addNode(st);
    addNode(c.value.investorId);
    if (!g.hasEdge(st, c.value.investorId)) g.addEdge(st, c.value.investorId);
  }
  if (g.order === 0) return {};
  if (g.order > 1) {
    forceAtlas2.assign(g, {
      iterations,
      settings: { ...forceAtlas2.inferSettings(g), gravity: 1.2, scalingRatio: 14, slowDown: 3, barnesHutOptimize: g.order > 400 },
    });
  }
  const out: Positions = {};
  g.forEachNode((id, a) => { out[id] = { x: a.x as number, y: a.y as number }; });
  return out;
}
