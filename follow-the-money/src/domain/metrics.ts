import type { Investor, Participation, Tier } from '../types';

export const MS_PER_DAY = 86_400_000;
export function yearsBetween(fromIso: string, toIso: string): number {
  return (Date.parse(toIso) - Date.parse(fromIso)) / (365.25 * MS_PER_DAY);
}
export function monthsBetween(fromIso: string, toIso: string): number {
  return yearsBetween(fromIso, toIso) * 12;
}

export interface InvestorMetrics {
  investorId: string;
  /** Sum of each round's amount split equally among its promoted participants (illustrative allocation rule). */
  capitalDeployedUsd: number;
  dealCount: number;
  ledCount: number;
  ledLast3y: number;
  unknownAmountDeals: number;
  lastDealDate: string | null;
}

export interface StartupMetrics {
  startupId: string;
  /** Sum of known round amounts (a lower bound when some rounds are undisclosed). */
  totalRaisedUsd: number;
  /** Number of rounds whose amount is unknown. */
  unknownAmountRounds: number;
  roundCount: number;
  lastRoundDate: string | null;
  lastRoundStage: string | null;
  investorCount: number;
  /** Share of total raised that was raised in the last 24 months (0..1). */
  momentum: number;
}

export function computeInvestorMetrics(parts: Participation[], refDate: string): Map<string, InvestorMetrics> {
  const out = new Map<string, InvestorMetrics>();
  for (const p of parts) {
    let m = out.get(p.investorId);
    if (!m) {
      m = { investorId: p.investorId, capitalDeployedUsd: 0, dealCount: 0, ledCount: 0, ledLast3y: 0, unknownAmountDeals: 0, lastDealDate: null };
      out.set(p.investorId, m);
    }
    m.dealCount += 1;
    if (p.amountUsd === null) m.unknownAmountDeals += 1;
    else m.capitalDeployedUsd += p.amountUsd / Math.max(1, p.roundParticipants);
    if (p.role === 'lead') {
      m.ledCount += 1;
      if (yearsBetween(p.date, refDate) <= 3 && p.date <= refDate) m.ledLast3y += 1;
    }
    if (m.lastDealDate === null || p.date > m.lastDealDate) m.lastDealDate = p.date;
  }
  return out;
}

export function computeStartupMetrics(parts: Participation[], refDate: string): Map<string, StartupMetrics> {
  // Rounds are counted once even if several investors participated.
  const rounds = new Map<string, { startupId: string; stage: string; date: string; amount: number | null }>();
  const investors = new Map<string, Set<string>>();
  for (const p of parts) {
    if (!rounds.has(p.roundId)) rounds.set(p.roundId, { startupId: p.startupId, stage: p.stage, date: p.date, amount: p.amountUsd });
    let s = investors.get(p.startupId);
    if (!s) investors.set(p.startupId, (s = new Set()));
    s.add(p.investorId);
  }
  const out = new Map<string, StartupMetrics>();
  for (const r of rounds.values()) {
    let m = out.get(r.startupId);
    if (!m) {
      m = { startupId: r.startupId, totalRaisedUsd: 0, unknownAmountRounds: 0, roundCount: 0, lastRoundDate: null, lastRoundStage: null, investorCount: 0, momentum: 0 };
      out.set(r.startupId, m);
    }
    m.roundCount += 1;
    if (r.amount === null) m.unknownAmountRounds += 1;
    else m.totalRaisedUsd += r.amount;
    if (m.lastRoundDate === null || r.date > m.lastRoundDate) {
      m.lastRoundDate = r.date;
      m.lastRoundStage = r.stage;
    }
  }
  for (const m of out.values()) {
    m.investorCount = investors.get(m.startupId)?.size ?? 0;
    let recent = 0;
    for (const r of rounds.values()) {
      if (r.startupId === m.startupId && r.amount !== null && monthsBetween(r.date, refDate) <= 24) recent += r.amount;
    }
    m.momentum = m.totalRaisedUsd > 0 ? recent / m.totalRaisedUsd : 0;
  }
  return out;
}

export function momentumLabel(m: number): 'hot' | 'steady' | 'cooling' {
  return m >= 0.6 ? 'hot' : m >= 0.25 ? 'steady' : 'cooling';
}

// ---------- Computed investor tier ----------
export const TIER_WEIGHTS = { aum: 0.4, led3y: 0.4, exits: 0.2 } as const;
export const TIER_CUTOFFS = { top: 0.05, established: 0.25, emerging: 0.75 } as const; // cumulative shares
export const TIER_FORMULA =
  'score = 0.4·pct(AUM) + 0.4·pct(deals led, last 3y) + 0.2·pct(exits ≥ $500M); pct = percentile rank among all investors with deals (unknown inputs are dropped and weights renormalised). ' +
  'Ranked by score: top 5% = Top tier, next 20% = Established, next 50% = Emerging, rest = Micro.';

export interface TierResult {
  investorId: string;
  score: number;
  rank: number; // 1-based
  tier: Tier;
  components: { aum: number | null; led3y: number; exits: number | null };
}

function percentile(value: number, all: number[]): number {
  if (all.length === 0) return 0;
  let below = 0;
  let equal = 0;
  for (const v of all) {
    if (v < value) below += 1;
    else if (v === value) equal += 1;
  }
  return (below + 0.5 * equal) / all.length;
}

export function tierForRank(rank0: number, n: number): Tier {
  if (rank0 < Math.ceil(n * TIER_CUTOFFS.top)) return 'top';
  if (rank0 < Math.ceil(n * TIER_CUTOFFS.established)) return 'established';
  if (rank0 < Math.ceil(n * TIER_CUTOFFS.emerging)) return 'emerging';
  return 'micro';
}

export function computeTiers(investors: Investor[], metrics: Map<string, InvestorMetrics>): Map<string, TierResult> {
  const pool = investors.filter((i) => (metrics.get(i.id)?.dealCount ?? 0) > 0);
  const aums = pool.map((i) => i.aumUsd).filter((v): v is number => v !== null);
  const led = pool.map((i) => metrics.get(i.id)!.ledLast3y);
  const exits = pool.map((i) => i.exitsOver500M).filter((v): v is number => v !== null);
  const scored = pool.map((i) => {
    const m = metrics.get(i.id)!;
    const aumP = i.aumUsd === null ? null : percentile(i.aumUsd, aums);
    const exitP = i.exitsOver500M === null ? null : percentile(i.exitsOver500M, exits);
    const ledP = percentile(m.ledLast3y, led);
    let num = TIER_WEIGHTS.led3y * ledP;
    let den = TIER_WEIGHTS.led3y;
    if (aumP !== null) { num += TIER_WEIGHTS.aum * aumP; den += TIER_WEIGHTS.aum; }
    if (exitP !== null) { num += TIER_WEIGHTS.exits * exitP; den += TIER_WEIGHTS.exits; }
    return { investor: i, score: num / den, components: { aum: aumP, led3y: ledP, exits: exitP } };
  });
  scored.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.investor.name < b.investor.name ? -1 : 1));
  const out = new Map<string, TierResult>();
  scored.forEach((s, idx) => {
    out.set(s.investor.id, {
      investorId: s.investor.id, score: s.score, rank: idx + 1, tier: tierForRank(idx, scored.length), components: s.components,
    });
  });
  return out;
}
