import type { Dataset, Domain, FilterState, Participation, Tier } from '../types';
import { STAGES } from '../types';
import { applyFilters, investorUnknowns, startupUnknowns, type FilterResult } from './filters';
import type { Knowledge } from './knowledge';
import { computeInvestorMetrics, computeTiers, yearsBetween, type InvestorMetrics, type StartupMetrics, type TierResult } from './metrics';
import type { Positions } from './layout';

export interface ViewNode {
  id: string;
  kind: 'investor' | 'startup';
  label: string;
  x: number;
  y: number;
  size: number;
  color: string;
  /** Underlying value used for sizing (capital deployed or total raised, USD). */
  value: number;
  unknown: boolean;
  unknownFields: string[];
  subSegmentId?: string;
  tier?: Tier;
  /** Number of sources backing the node's edges. */
  sourceCount: number;
}

export interface ViewEdge {
  id: string;
  investorId: string;
  startupId: string;
  size: number;
  role: 'lead' | 'participant';
  /** 0..1, decreasing with the age of the most recent round. */
  alpha: number;
  disputed: boolean;
  totalUsd: number | null;
  lastDate: string;
  parts: Participation[];
}

export interface View {
  nodes: ViewNode[];
  edges: ViewEdge[];
  result: FilterResult;
  tiers: Map<string, TierResult>;
  globalInvestorMetrics: Map<string, InvestorMetrics>;
  startupMetrics: Map<string, StartupMetrics>;
  investorMetrics: Map<string, InvestorMetrics>;
}

export const INVESTOR_NEUTRAL = '#b8c4d4';
export const INVESTOR_TYPE_SHADE: Record<string, string> = {
  vc: '#c3cddb', cvc: '#a9b6c8', growth_pe: '#d9e0ea', accelerator: '#8d9bb0', angel: '#7f8da3', sovereign: '#e8edf4',
};
const MAX_INVESTOR_RADIUS = 22;
const MAX_STARTUP_HALF = 19;
const MIN_NODE = 5;

export function areaSize(value: number, max: number, maxSize: number): number {
  if (!(value > 0) || !(max > 0)) return MIN_NODE;
  return Math.max(MIN_NODE, maxSize * Math.sqrt(value / max));
}

export function edgeThickness(totalUsd: number | null): number {
  if (totalUsd === null || totalUsd <= 0) return 0.8;
  return Math.min(5.5, 0.9 + 1.25 * Math.log10(1 + totalUsd / 1e6));
}

export function edgeAlpha(lastDate: string, asOf: string): number {
  const yrs = Math.max(0, yearsBetween(lastDate, asOf));
  return Math.max(0.22, 1 - yrs / 7);
}

/** Global tiers (across every domain) from the full merged knowledge. */
export function globalTiers(dataset: Pick<Dataset, 'investors' | 'referenceDate'>, k: Knowledge) {
  const metrics = computeInvestorMetrics(k.participations, dataset.referenceDate);
  return { metrics, tiers: computeTiers(dataset.investors, metrics) };
}

export interface BuildViewArgs {
  dataset: Dataset;
  domain: Domain;
  knowledge: Knowledge;
  filters: FilterState;
  asOf: string;
  positions: Positions;
  tiers: Map<string, TierResult>;
  globalInvestorMetrics: Map<string, InvestorMetrics>;
}

export function buildView(a: BuildViewArgs): View {
  const { dataset, domain, knowledge, filters, asOf, positions, tiers } = a;
  const startups = dataset.startups.filter((s) => s.domainId === domain.id);
  const startupIds = new Set(startups.map((s) => s.id));
  const scopedAll = knowledge.participations.filter((p) => startupIds.has(p.startupId));
  const scoped = scopedAll.filter((p) => p.date <= asOf);

  const result = applyFilters({ startups, investors: dataset.investors, participations: scoped, tiers, asOf }, filters);

  // Stable size scale: maxima over the whole (unscrubbed, unfiltered) domain.
  const fullInv = computeInvestorMetrics(scopedAll, asOf);
  let maxCap = 0;
  for (const m of fullInv.values()) maxCap = Math.max(maxCap, m.capitalDeployedUsd);
  const roundTotals = new Map<string, Map<string, number>>();
  for (const p of scopedAll) {
    if (p.amountUsd === null) continue;
    let m = roundTotals.get(p.startupId);
    if (!m) roundTotals.set(p.startupId, (m = new Map()));
    m.set(p.roundId, p.amountUsd);
  }
  let maxRaised = 0;
  for (const m of roundTotals.values()) maxRaised = Math.max(maxRaised, [...m.values()].reduce((x, y) => x + y, 0));

  const seg = new Map(domain.subSegments.map((s) => [s.id, s.color]));
  const sourcesBy = new Map<string, number>();
  for (const p of result.participations) {
    sourcesBy.set(p.startupId, (sourcesBy.get(p.startupId) ?? 0) + p.sourceCount);
    sourcesBy.set(p.investorId, (sourcesBy.get(p.investorId) ?? 0) + p.sourceCount);
  }

  const pos = (id: string) => positions[id] ?? { x: 0, y: 0 };
  const nodes: ViewNode[] = [];
  for (const s of result.startups) {
    const m = result.startupMetrics.get(s.id);
    const u = startupUnknowns(s, m);
    nodes.push({
      id: s.id, kind: 'startup', label: s.name, ...pos(s.id),
      size: areaSize(m?.totalRaisedUsd ?? 0, maxRaised, MAX_STARTUP_HALF), color: seg.get(s.subSegmentId) ?? '#888', value: m?.totalRaisedUsd ?? 0,
      unknown: u.length > 0, unknownFields: u, subSegmentId: s.subSegmentId, sourceCount: sourcesBy.get(s.id) ?? 0,
    });
  }
  for (const i of result.investors) {
    const m = result.investorMetrics.get(i.id);
    const u = investorUnknowns(i);
    nodes.push({
      id: i.id, kind: 'investor', label: i.name, ...pos(i.id),
      size: areaSize(m?.capitalDeployedUsd ?? 0, maxCap, MAX_INVESTOR_RADIUS), color: INVESTOR_TYPE_SHADE[i.type] ?? INVESTOR_NEUTRAL,
      value: m?.capitalDeployedUsd ?? 0, unknown: u.length > 0, unknownFields: u, tier: tiers.get(i.id)?.tier ?? 'micro', sourceCount: sourcesBy.get(i.id) ?? 0,
    });
  }

  // Aggregate participations per (investor, startup).
  const byPair = new Map<string, Participation[]>();
  for (const p of result.participations) {
    const k = `${p.investorId}|${p.startupId}`;
    const g = byPair.get(k);
    if (g) g.push(p); else byPair.set(k, [p]);
  }
  const edges: ViewEdge[] = [...byPair.entries()].sort(([x], [y]) => (x < y ? -1 : 1)).map(([k, parts]) => {
    const rounds = new Map(parts.map((p) => [p.roundId, p.amountUsd]));
    const known = [...rounds.values()].filter((v): v is number => v !== null);
    const total = known.length ? known.reduce((x, y) => x + y, 0) : null;
    const last = parts.reduce((m, p) => (p.date > m ? p.date : m), parts[0]!.date);
    return {
      id: k, investorId: parts[0]!.investorId, startupId: parts[0]!.startupId, size: edgeThickness(total),
      role: parts.some((p) => p.role === 'lead') ? 'lead' as const : 'participant' as const,
      alpha: edgeAlpha(last, asOf), disputed: parts.some((p) => p.amountDisputed), totalUsd: total, lastDate: last, parts,
    };
  });

  return {
    nodes, edges, result, tiers, globalInvestorMetrics: a.globalInvestorMetrics,
    startupMetrics: result.startupMetrics, investorMetrics: result.investorMetrics,
  };
}

export function stageIndex(stage: string): number {
  return STAGES.indexOf(stage as (typeof STAGES)[number]);
}

