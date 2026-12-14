import { describe, expect, it } from 'vitest';
import { applyFilters, cloneFilters, domainDefaultFilters, GLOBAL_DEFAULT_FILTERS, sanitizeFilters, type ViewInput } from '../src/domain/filters';
import type { Investor, Participation, Startup } from '../src/types';
import { STAGES } from '../src/types';
import { makePart } from './helpers';

const src = { url: 'u', publisher: 'p', type: 'licensed_db' as const, retrievedAt: '2026-01-01', confidence: 0.8 };
const st = (id: string, o: Partial<Startup> = {}): Startup => ({
  id, name: id, aliases: [], domainId: 'd', subSegmentId: 'x', hq: 'North America', founded: 2020, headcount: 50, status: 'active', domainFit: 0.9,
  context: false, maturity: 'Series A', technology: { approach: '', maturity: 'pilot', competitors: [] }, profileSource: src, ...o,
});
const inv = (id: string, o: Partial<Investor> = {}): Investor => ({
  id, name: id, aliases: [], type: 'vc', hq: 'Europe', stageFocus: ['Series A–B'], aumUsd: 1e9, exitsOver500M: 1, profileSource: src, ...o,
});

const ASOF = '2026-12-14';
function run(startups: Startup[], investors: Investor[], parts: Participation[], mutate: (f: ReturnType<typeof cloneFilters>) => void = () => {}) {
  const f = cloneFilters(GLOBAL_DEFAULT_FILTERS);
  mutate(f);
  const input: ViewInput = { startups, investors, participations: parts, tiers: new Map(), asOf: ASOF };
  return applyFilters(input, f);
}
const ids = (xs: { id: string }[]) => xs.map((x) => x.id).sort();

describe('default filters', () => {
  it('match the spec: Seed–Series D, >= $1M, last 5y, active, fit >= 0.6, includes unknown', () => {
    const s = GLOBAL_DEFAULT_FILTERS.startups;
    expect(STAGES[s.maturityMin]).toBe('Seed');
    expect(STAGES[s.maturityMax]).toBe('Series D');
    expect(s.totalRaisedMinUsd).toBe(1_000_000);
    expect(s.lastRoundWithinYears).toBe(5);
    expect(s.statuses).toEqual(['active']);
    expect(s.domainFitMin).toBe(0.6);
    expect(s.showContext).toBe(false);
    expect([s.totalRaisedUnknown, s.headcountUnknown, s.lastRoundUnknown, s.regionUnknown]).toEqual([true, true, true, true]);
    expect(GLOBAL_DEFAULT_FILTERS.investors.types).toEqual(['vc', 'cvc', 'growth_pe', 'accelerator']);
  });
  it('domain defaults override globals without mutating them', () => {
    const f = domainDefaultFilters({ defaultFilters: { startups: { totalRaisedMinUsd: 5 } } });
    expect(f.startups.totalRaisedMinUsd).toBe(5);
    expect(f.startups.domainFitMin).toBe(0.6);
    expect(GLOBAL_DEFAULT_FILTERS.startups.totalRaisedMinUsd).toBe(1_000_000);
  });
  it('sanitizeFilters falls back on garbage input and fills missing fields', () => {
    const fb = cloneFilters(GLOBAL_DEFAULT_FILTERS);
    expect(sanitizeFilters(null, fb)).toBe(fb);
    const s = sanitizeFilters({ startups: { domainFitMin: 0.9, statuses: 'nope' } }, fb);
    expect(s.startups.domainFitMin).toBe(0.9);
    expect(s.startups.statuses).toEqual(['active']);
  });
});

describe('startup filters', () => {
  const startups = [
    st('seed', { maturity: 'Seed' }), st('late', { maturity: 'Series G+' }), st('tiny', {}), st('low-fit', { domainFit: 0.4 }),
    st('acq', { status: 'acquired' }), st('ctx', { context: true }), st('nohc', { headcount: null }),
  ];
  const investors = [inv('i1')];
  const parts = [
    makePart({ roundId: 'r-seed', startupId: 'seed', stage: 'Seed', amountUsd: 5e6 }),
    makePart({ roundId: 'r-late', startupId: 'late', stage: 'Series G+', amountUsd: 500e6 }),
    makePart({ roundId: 'r-tiny', startupId: 'tiny', stage: 'Series A', amountUsd: 200_000 }),
    makePart({ roundId: 'r-lf', startupId: 'low-fit', stage: 'Series A', amountUsd: 9e6 }),
    makePart({ roundId: 'r-acq', startupId: 'acq', stage: 'Series A', amountUsd: 9e6 }),
    makePart({ roundId: 'r-ctx', startupId: 'ctx', stage: 'Series A', amountUsd: 9e6 }),
    makePart({ roundId: 'r-nohc', startupId: 'nohc', stage: 'Series A', amountUsd: 9e6 }),
  ];
  it('applies maturity, raised, fit, status and context defaults together', () => {
    const r = run(startups, investors, parts);
    expect(ids(r.startups)).toEqual(['nohc', 'seed']);
  });
  it('explains what each filter hides ("hiding N startups above Series D")', () => {
    const r = run(startups, investors, parts);
    const m = r.hidden.startups.find((n) => n.key === 'maturity')!;
    expect(m.count).toBe(1);
    expect(m.text).toBe('hiding 1 startup above Series D');
    expect(r.hidden.startups.find((n) => n.key === 'raised')!.text).toMatch(/raised under \$1M/);
    expect(r.hidden.startups.find((n) => n.key === 'context')!.count).toBe(1);
  });
  it('showContext reveals context companies', () => {
    expect(ids(run(startups, investors, parts, (f) => { f.startups.showContext = true; }).startups)).toContain('ctx');
  });
  it('"include unknown" switch controls startups with unknown headcount', () => {
    const f = (inc: boolean) => run(startups, investors, parts, (x) => { x.startups.headcountMin = 10; x.startups.headcountUnknown = inc; });
    expect(ids(f(true).startups)).toContain('nohc');
    expect(ids(f(false).startups)).not.toContain('nohc');
  });
  it('treats startups with no known round amounts as unknown for the raised filter', () => {
    const p = [...parts, makePart({ roundId: 'r-x', startupId: 'tiny', investorId: 'i1', amountUsd: null, stage: 'Series A' })];
    const s2 = [st('unk')];
    const p2 = [makePart({ roundId: 'r-u', startupId: 'unk', amountUsd: null, stage: 'Series A' })];
    expect(ids(run(s2, investors, p2).startups)).toEqual(['unk']);
    expect(ids(run(s2, investors, p2, (f) => { f.startups.totalRaisedUnknown = false; }).startups)).toEqual([]);
    expect(p.length).toBeGreaterThan(0);
  });
  it('filters by last-round recency relative to the as-of date', () => {
    const s = [st('old'), st('new')];
    const p = [makePart({ roundId: 'a', startupId: 'old', date: '2018-01-01', stage: 'Series A' }), makePart({ roundId: 'b', startupId: 'new', date: '2026-01-01', stage: 'Series A' })];
    expect(ids(run(s, investors, p).startups)).toEqual(['new']);
    expect(ids(run(s, investors, p, (f) => { f.startups.lastRoundWithinYears = null; }).startups)).toEqual(['new', 'old']);
  });
  it('filters by HQ region and respects unknown-region switch', () => {
    const s = [st('na'), st('eu', { hq: 'Europe' }), st('unk', { hq: null })];
    const p = s.map((x) => makePart({ roundId: `r-${x.id}`, startupId: x.id, stage: 'Series A' }));
    expect(ids(run(s, investors, p, (f) => { f.startups.regions = ['Europe']; }).startups)).toEqual(['eu', 'unk']);
    expect(ids(run(s, investors, p, (f) => { f.startups.regions = ['Europe']; f.startups.regionUnknown = false; }).startups)).toEqual(['eu']);
  });
});

describe('investor filters and cascading', () => {
  const startups = [st('s1'), st('s2')];
  const investors = [inv('vc1'), inv('angel1', { type: 'angel' }), inv('pe1', { type: 'growth_pe', stageFocus: ['Series E+'] })];
  const parts = [
    makePart({ roundId: 'r1', startupId: 's1', investorId: 'vc1', role: 'lead', stage: 'Series A' }),
    makePart({ roundId: 'r1', startupId: 's1', investorId: 'angel1', stage: 'Series A' }),
    makePart({ roundId: 'r2', startupId: 's2', investorId: 'pe1', stage: 'Series A' }),
  ];
  it('hides non-default investor types (angels) and cascades: startups left without edges disappear', () => {
    const r = run(startups, investors, parts);
    expect(ids(r.investors)).toEqual(['pe1', 'vc1']);
    expect(r.participations.map((p) => p.investorId).sort()).toEqual(['pe1', 'vc1']);
    const r2 = run(startups, investors, parts, (f) => { f.investors.types = ['angel']; });
    expect(ids(r2.startups)).toEqual(['s1']);
  });
  it('role filter keeps only matching deals and hides now-orphaned nodes', () => {
    const r = run(startups, investors, parts, (f) => { f.investors.roles = ['lead']; });
    expect(r.participations).toHaveLength(1);
    expect(ids(r.investors)).toEqual(['vc1']);
    expect(ids(r.startups)).toEqual(['s1']);
    expect(r.hidden.investors.find((n) => n.key === 'roles')!.count).toBe(2);
  });
  it('minDeals counts deals in the domain', () => {
    const p = [...parts, makePart({ roundId: 'r3', startupId: 's2', investorId: 'vc1', stage: 'Series A' })];
    const r = run(startups, investors, p, (f) => { f.investors.minDeals = 2; });
    expect(ids(r.investors)).toEqual(['vc1']);
  });
  it('stage-focus filter matches any selected band', () => {
    const r = run(startups, investors, parts, (f) => { f.investors.stageFocus = ['Series E+']; });
    expect(ids(r.investors)).toEqual(['pe1']);
  });
  it('tier filter uses computed tiers', () => {
    const tiers = new Map([['vc1', { investorId: 'vc1', score: 1, rank: 1, tier: 'top' as const, components: { aum: 1, led3y: 1, exits: 1 } }]]);
    const f = cloneFilters(GLOBAL_DEFAULT_FILTERS);
    f.investors.tiers = ['top'];
    const r = applyFilters({ startups, investors, participations: parts, tiers, asOf: ASOF }, f);
    expect(ids(r.investors)).toEqual(['vc1']);
  });
});
