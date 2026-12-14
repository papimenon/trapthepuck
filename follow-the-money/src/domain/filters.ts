import type {
  DeepPartialFilters, Domain, FilterState, Investor, InvestorFilters, Participation, Startup, StartupFilters,
} from '../types';
import { INVESTOR_TYPES, STAGES } from '../types';
import { formatUsd } from './format';
import {
  computeInvestorMetrics, computeStartupMetrics, yearsBetween, type InvestorMetrics, type StartupMetrics, type TierResult,
} from './metrics';

const stageIdx = (s: (typeof STAGES)[number]) => STAGES.indexOf(s);

export const GLOBAL_DEFAULT_FILTERS: FilterState = {
  startups: {
    maturityMin: stageIdx('Seed'),
    maturityMax: stageIdx('Series D'),
    showContext: false,
    totalRaisedMinUsd: 1_000_000,
    totalRaisedUnknown: true,
    headcountMin: 0,
    headcountMax: null,
    headcountUnknown: true,
    lastRoundWithinYears: 5,
    lastRoundUnknown: true,
    statuses: ['active'],
    regions: [],
    regionUnknown: true,
    domainFitMin: 0.6,
  },
  investors: {
    stageFocus: [],
    stageFocusUnknown: true,
    tiers: ['top', 'established', 'emerging', 'micro'],
    types: ['vc', 'cvc', 'growth_pe', 'accelerator'],
    roles: ['lead', 'participant'],
    minDeals: 1,
    regions: [],
    regionUnknown: true,
  },
};

export function cloneFilters(f: FilterState): FilterState {
  return JSON.parse(JSON.stringify(f)) as FilterState;
}

/** Global defaults overlaid with the domain's own defaults. */
export function domainDefaultFilters(domain: Pick<Domain, 'defaultFilters'> | undefined): FilterState {
  const base = cloneFilters(GLOBAL_DEFAULT_FILTERS);
  const o: DeepPartialFilters = domain?.defaultFilters ?? {};
  return { startups: { ...base.startups, ...o.startups }, investors: { ...base.investors, ...o.investors } };
}

/** Defensive parse of a (possibly stale) stored filter state. */
export function sanitizeFilters(raw: unknown, fallback: FilterState): FilterState {
  if (typeof raw !== 'object' || raw === null) return fallback;
  const r = raw as DeepPartialFilters;
  const s = { ...fallback.startups, ...(r.startups ?? {}) } as StartupFilters;
  const i = { ...fallback.investors, ...(r.investors ?? {}) } as InvestorFilters;
  const arr = <T,>(v: unknown, d: T[]): T[] => (Array.isArray(v) ? (v as T[]) : d);
  s.statuses = arr(s.statuses, fallback.startups.statuses);
  s.regions = arr(s.regions, []);
  i.tiers = arr(i.tiers, fallback.investors.tiers);
  i.types = arr(i.types, fallback.investors.types).filter((t) => INVESTOR_TYPES.includes(t));
  i.roles = arr(i.roles, fallback.investors.roles);
  i.regions = arr(i.regions, []);
  i.stageFocus = arr(i.stageFocus, []);
  return { startups: s, investors: i };
}

// ---------- Applying filters ----------
export interface ViewInput {
  startups: Startup[]; // startups of the current domain
  investors: Investor[];
  /** Participations already scoped to the domain and the as-of date. */
  participations: Participation[];
  tiers: Map<string, TierResult>;
  /** Reference date for "last round within N years" (the scrubber's date). */
  asOf: string;
}
export interface HiddenNote { key: string; count: number; text: string }
export interface FilterResult {
  startups: Startup[];
  investors: Investor[];
  participations: Participation[];
  /** Metrics over the *unfiltered* scoped data, so node sizes stay stable while filtering. */
  startupMetrics: Map<string, StartupMetrics>;
  investorMetrics: Map<string, InvestorMetrics>;
  hidden: { startups: HiddenNote[]; investors: HiddenNote[] };
}

type Test<T> = { key: string; pass: (x: T) => boolean };

export function totalRaisedUnknown(m: StartupMetrics | undefined): boolean {
  return !m || (m.totalRaisedUsd === 0 && m.unknownAmountRounds > 0);
}

export function applyFilters(input: ViewInput, f: FilterState): FilterResult {
  const { participations, asOf } = input;
  const startupMetrics = computeStartupMetrics(participations, asOf);
  const investorMetrics = computeInvestorMetrics(participations, asOf);
  const sf = f.startups;
  const inf = f.investors;

  const withEdges = new Set(participations.map((p) => p.startupId));
  const baseStartups = input.startups.filter((s) => withEdges.has(s.id));
  const invWithEdges = new Set(participations.map((p) => p.investorId));
  const baseInvestors = input.investors.filter((i) => invWithEdges.has(i.id));

  const effectiveStage = (s: Startup) => {
    const last = startupMetrics.get(s.id)?.lastRoundStage;
    const stage = (last ?? s.maturity) as (typeof STAGES)[number];
    return STAGES.indexOf(stage);
  };

  const startupTests: Test<Startup>[] = [
    { key: 'maturity', pass: (s) => { const i = effectiveStage(s); return i >= sf.maturityMin && i <= sf.maturityMax; } },
    { key: 'context', pass: (s) => sf.showContext || !s.context },
    {
      key: 'raised',
      pass: (s) => {
        const m = startupMetrics.get(s.id);
        return totalRaisedUnknown(m) ? sf.totalRaisedUnknown : (m?.totalRaisedUsd ?? 0) >= sf.totalRaisedMinUsd;
      },
    },
    {
      key: 'headcount',
      pass: (s) => s.headcount === null ? sf.headcountUnknown : s.headcount >= sf.headcountMin && (sf.headcountMax === null || s.headcount <= sf.headcountMax),
    },
    {
      key: 'lastRound',
      pass: (s) => {
        if (sf.lastRoundWithinYears === null) return true;
        const d = startupMetrics.get(s.id)?.lastRoundDate;
        return d ? yearsBetween(d, asOf) <= sf.lastRoundWithinYears : sf.lastRoundUnknown;
      },
    },
    { key: 'status', pass: (s) => sf.statuses.includes(s.status) },
    { key: 'region', pass: (s) => sf.regions.length === 0 || (s.hq === null ? sf.regionUnknown : sf.regions.includes(s.hq)) },
    { key: 'fit', pass: (s) => s.domainFit >= sf.domainFitMin },
  ];

  const tierOf = (i: Investor) => input.tiers.get(i.id)?.tier ?? 'micro';
  const investorTests: Test<Investor>[] = [
    { key: 'types', pass: (i) => inf.types.includes(i.type) },
    { key: 'tiers', pass: (i) => inf.tiers.includes(tierOf(i)) },
    {
      key: 'stage',
      pass: (i) => inf.stageFocus.length === 0 || (i.stageFocus.length === 0 ? inf.stageFocusUnknown : i.stageFocus.some((b) => inf.stageFocus.includes(b))),
    },
    { key: 'minDeals', pass: (i) => (investorMetrics.get(i.id)?.dealCount ?? 0) >= inf.minDeals },
    { key: 'region', pass: (i) => inf.regions.length === 0 || (i.hq === null ? inf.regionUnknown : inf.regions.includes(i.hq)) },
  ];

  const failCounts = <T,>(items: T[], tests: Test<T>[]) => {
    const c: Record<string, number> = {};
    for (const t of tests) c[t.key] = items.filter((x) => !t.pass(x)).length;
    return c;
  };
  const sFail = failCounts(baseStartups, startupTests);
  const iFail = failCounts(baseInvestors, investorTests);

  const okStartups = new Set(baseStartups.filter((s) => startupTests.every((t) => t.pass(s))).map((s) => s.id));
  const okInvestors = new Set(baseInvestors.filter((i) => investorTests.every((t) => t.pass(i))).map((i) => i.id));
  const roleSet = new Set(inf.roles);
  const roleFail = participations.filter((p) => !roleSet.has(p.role)).length;
  const parts = participations.filter((p) => okStartups.has(p.startupId) && okInvestors.has(p.investorId) && roleSet.has(p.role));
  const visibleS = new Set(parts.map((p) => p.startupId));
  const visibleI = new Set(parts.map((p) => p.investorId));

  // Descriptions
  const maxName = STAGES[sf.maturityMax];
  const minName = STAGES[sf.maturityMin];
  const above = baseStartups.filter((s) => effectiveStage(s) > sf.maturityMax).length;
  const below = baseStartups.filter((s) => effectiveStage(s) < sf.maturityMin).length;
  const n = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
  const maturityText = [above ? `${n(above, 'startup')} above ${maxName}` : '', below ? `${n(below, 'startup')} below ${minName}` : '']
    .filter(Boolean).join(' and ');
  const startups: HiddenNote[] = [
    { key: 'maturity', count: sFail.maturity ?? 0, text: maturityText ? `hiding ${maturityText}` : `hiding 0 startups outside ${minName}–${maxName}` },
    { key: 'context', count: sFail.context ?? 0, text: `hiding ${n(sFail.context ?? 0, 'context company', 'context companies')}` },
    { key: 'raised', count: sFail.raised ?? 0, text: `hiding ${n(sFail.raised ?? 0, 'startup')} that raised under ${formatUsd(sf.totalRaisedMinUsd)}${sf.totalRaisedUnknown ? '' : ' or unknown'}` },
    { key: 'headcount', count: sFail.headcount ?? 0, text: `hiding ${n(sFail.headcount ?? 0, 'startup')} outside the headcount range${sf.headcountUnknown ? '' : ' or unknown'}` },
    { key: 'lastRound', count: sFail.lastRound ?? 0, text: `hiding ${n(sFail.lastRound ?? 0, 'startup')} with no round in the last ${sf.lastRoundWithinYears ?? '∞'} years` },
    { key: 'status', count: sFail.status ?? 0, text: `hiding ${n(sFail.status ?? 0, 'startup')} that are not ${sf.statuses.join('/') || 'any status'}` },
    { key: 'region', count: sFail.region ?? 0, text: `hiding ${n(sFail.region ?? 0, 'startup')} outside the selected HQ regions` },
    { key: 'fit', count: sFail.fit ?? 0, text: `hiding ${n(sFail.fit ?? 0, 'startup')} with domain fit below ${sf.domainFitMin.toFixed(2)}` },
  ];
  const investors: HiddenNote[] = [
    { key: 'types', count: iFail.types ?? 0, text: `hiding ${n(iFail.types ?? 0, 'investor')} of other types` },
    { key: 'tiers', count: iFail.tiers ?? 0, text: `hiding ${n(iFail.tiers ?? 0, 'investor')} in unselected tiers` },
    { key: 'stage', count: iFail.stage ?? 0, text: `hiding ${n(iFail.stage ?? 0, 'investor')} outside the selected stage focus` },
    { key: 'roles', count: roleFail, text: `hiding ${n(roleFail, 'deal')} in other roles` },
    { key: 'minDeals', count: iFail.minDeals ?? 0, text: `hiding ${n(iFail.minDeals ?? 0, 'investor')} with fewer than ${inf.minDeals} deals in this domain` },
    { key: 'region', count: iFail.region ?? 0, text: `hiding ${n(iFail.region ?? 0, 'investor')} outside the selected HQ regions` },
  ];

  return {
    startups: baseStartups.filter((s) => visibleS.has(s.id)),
    investors: baseInvestors.filter((i) => visibleI.has(i.id)),
    participations: parts,
    startupMetrics,
    investorMetrics,
    hidden: { startups, investors },
  };
}

/** Unknown-valued fields of a startup (drawn with a dashed outline). */
export function startupUnknowns(s: Startup, m: StartupMetrics | undefined): string[] {
  const u: string[] = [];
  if (s.headcount === null) u.push('headcount');
  if (s.hq === null) u.push('HQ region');
  if (!m || m.unknownAmountRounds > 0) u.push(m && m.totalRaisedUsd > 0 ? 'some round amounts' : 'total raised');
  return u;
}
export function investorUnknowns(i: Investor): string[] {
  const u: string[] = [];
  if (i.aumUsd === null) u.push('AUM');
  if (i.exitsOver500M === null) u.push('exits');
  if (i.hq === null) u.push('HQ region');
  if (i.stageFocus.length === 0) u.push('stage focus');
  return u;
}
