import { describe, expect, it } from 'vitest';
import { activeComparison, nextCompareId } from '../src/domain/compare';
import { applyFilters, cloneFilters, domainDefaultFilters, GLOBAL_DEFAULT_FILTERS, sanitizeFilters, type ViewInput } from '../src/domain/filters';
import { buildKnowledge } from '../src/domain/knowledge';
import { mergeClaims } from '../src/domain/merge';
import { computeStartupMetrics } from '../src/domain/metrics';
import { loadValidated } from '../src/domain/storage';
import { isDraftDomain, isMergeIntent, isUserClaim, sanitizePresets, validList } from '../src/domain/validate';
import { flagWrongEdge, correctAmount } from '../src/domain/corrections';
import { nextFocusIndex } from '../src/ui/focusTrap';
import type { Investor, Startup } from '../src/types';
import { amt, makePart, part } from './helpers';

const rounds = [{ id: 'r1', startupId: 's1', stage: 'Seed' as const, date: '2025-01-01' }];

describe('review #2: only promoted amounts feed the graph', () => {
  it('conflicting blog/social amounts => disputed => no amount in graph, but candidates kept for hover', () => {
    const k = buildKnowledge({ rounds }, [
      part('r1', 'i1', 'regulatory_filing', 'Registry'),
      amt('r1', 20e6, 'blog_social', 'Blog A'), amt('r1', 8e6, 'blog_social', 'Blog B'),
    ]);
    const p = k.participations[0]!;
    expect(p.amountUsd).toBeNull();
    expect(p.amountDisputed).toBe(true);
    expect(p.amountStatus).toBe('disputed');
    expect(p.amountCandidates.map((c) => c.value).sort((a, b) => a - b)).toEqual([8e6, 20e6]);
  });
  it('disputed amounts contribute nothing to startup totals (counted as unknown)', () => {
    const k = buildKnowledge({ rounds }, [part('r1', 'i1', 'licensed_db', 'DB'), amt('r1', 30e6, 'major_news', 'W'), amt('r1', 10e6, 'trade_press', 'D')]);
    const m = computeStartupMetrics(k.participations, '2026-12-14').get('s1')!;
    expect(m).toMatchObject({ totalRaisedUsd: 0, unknownAmountRounds: 1 });
  });
  it('a primary-source dispute is also excluded; a promoted amount still feeds the graph', () => {
    const disputed = buildKnowledge({ rounds }, [part('r1', 'i1', 'licensed_db', 'DB'), amt('r1', 30e6, 'licensed_db', 'DB'), amt('r1', 10e6, 'major_news', 'W')]);
    expect(disputed.participations[0]!.amountUsd).toBeNull();
    const ok = buildKnowledge({ rounds }, [part('r1', 'i1', 'licensed_db', 'DB'), amt('r1', 30e6, 'regulatory_filing', 'Registry')]);
    expect(ok.participations[0]!.amountUsd).toBe(30e6);
  });
  it('a user amount correction resolves the dispute and feeds the graph', () => {
    const k = buildKnowledge({ rounds }, [part('r1', 'i1', 'licensed_db', 'DB'), amt('r1', 30e6, 'major_news', 'W'), amt('r1', 10e6, 'trade_press', 'D'), correctAmount('r1', 12e6, '2026-12-01')]);
    expect(k.participations[0]).toMatchObject({ amountUsd: 12e6, amountDisputed: false });
  });
});

const src = { url: 'u', publisher: 'p', type: 'licensed_db' as const, retrievedAt: '2026-01-01', confidence: 0.8 };
const st = (id: string, o: Partial<Startup> = {}): Startup => ({
  id, name: id, aliases: [], domainId: 'd', subSegmentId: 'x', hq: 'North America', founded: 2020, headcount: 50, status: 'active', domainFit: 0.9,
  context: false, maturity: 'Series A', technology: { approach: '', maturity: 'pilot', competitors: [] }, profileSource: src, ...o,
});
const inv = (id: string, o: Partial<Investor> = {}): Investor => ({
  id, name: id, aliases: [], type: 'vc', hq: 'Europe', stageFocus: ['Series A–B'], aumUsd: 1e9, exitsOver500M: 1, profileSource: src, ...o,
});
const run = (startups: Startup[], investors: Investor[], parts = startups.flatMap((s) => investors.map((i) => makePart({ roundId: `${s.id}-${i.id}`, startupId: s.id, investorId: i.id, stage: 'Series A' }))), f = cloneFilters(GLOBAL_DEFAULT_FILTERS)) => {
  const input: ViewInput = { startups, investors, participations: parts, tiers: new Map(), asOf: '2026-12-14' };
  return applyFilters(input, f);
};

describe('review #3: "include unknown" off hides unknowns even with unrestricted selections', () => {
  it('startup HQ unknown is hidden when include-unknown is off and no region is selected; the count reflects it', () => {
    const f = cloneFilters(GLOBAL_DEFAULT_FILTERS);
    f.startups.regionUnknown = false;
    const r = run([st('known'), st('unk', { hq: null })], [inv('i1')], undefined, f);
    expect(r.startups.map((s) => s.id)).toEqual(['known']);
    expect(r.hidden.startups.find((n) => n.key === 'region')!.count).toBe(1);
  });
  it('is unchanged (unknown shown) with the default switch on', () => {
    expect(run([st('known'), st('unk', { hq: null })], [inv('i1')]).startups).toHaveLength(2);
  });
  it('investor HQ and stage focus unknown are hidden when their switches are off', () => {
    const f = cloneFilters(GLOBAL_DEFAULT_FILTERS);
    f.investors.regionUnknown = false;
    f.investors.stageFocusUnknown = false;
    const r = run([st('s1')], [inv('ok'), inv('nohq', { hq: null }), inv('nofocus', { stageFocus: [] })], undefined, f);
    expect(r.investors.map((i) => i.id)).toEqual(['ok']);
    expect(r.hidden.investors.find((n) => n.key === 'region')!.count).toBe(1);
    expect(r.hidden.investors.find((n) => n.key === 'stage')!.count).toBe(1);
  });
});

describe('review #4: stored data is validated; bad data falls back to defaults', () => {
  const defaults = domainDefaultFilters(undefined);
  it('rejects a non-numeric domainFitMin and other wrongly typed fields field by field', () => {
    const s = sanitizeFilters({ startups: { domainFitMin: 'high', totalRaisedMinUsd: NaN, showContext: 'yes', statuses: 'active', regions: ['Mars', 'Europe'], maturityMin: 99 }, investors: { minDeals: -4, roles: 5 } }, defaults);
    expect(s.startups.domainFitMin).toBe(defaults.startups.domainFitMin);
    expect(s.startups.totalRaisedMinUsd).toBe(defaults.startups.totalRaisedMinUsd);
    expect(s.startups.showContext).toBe(false);
    expect(s.startups.statuses).toEqual(['active']);
    expect(s.startups.regions).toEqual(['Europe']);
    expect(s.startups.maturityMin).toBeLessThanOrEqual(s.startups.maturityMax);
    expect(s.investors.minDeals).toBe(0);
    expect(s.investors.roles).toEqual(defaults.investors.roles);
  });
  it('keeps valid values and clamps out-of-range numbers', () => {
    const s = sanitizeFilters({ startups: { domainFitMin: 7, headcountMax: null, lastRoundWithinYears: null } }, defaults);
    expect(s.startups).toMatchObject({ domainFitMin: 1, headcountMax: null, lastRoundWithinYears: null });
  });
  it('non-object input returns the fallback', () => {
    for (const bad of [null, undefined, 3, 'x', [], true]) expect(sanitizeFilters(bad, defaults)).toBe(defaults);
  });
  it('sanitised garbage never breaks the filter pipeline', () => {
    const f = sanitizeFilters({ startups: { domainFitMin: {}, statuses: null, maturityMin: 'a' }, investors: { tiers: 'x', types: [1, 2] } }, defaults);
    expect(() => run([st('s1')], [inv('i1')], undefined, f)).not.toThrow();
  });
  it('presets: non-objects become {}, bad entries are dropped, good ones sanitised', () => {
    expect(sanitizePresets('nope', defaults)).toEqual({});
    expect(sanitizePresets([1, 2], defaults)).toEqual({});
    const p = sanitizePresets({ a: 5, b: { startups: { domainFitMin: 0.9 } }, '': {}, c: null }, defaults);
    expect(Object.keys(p)).toEqual(['b']);
    expect(p['b']!.startups.domainFitMin).toBe(0.9);
  });
  it('loadValidated feeds parse(undefined) on corrupt JSON and missing keys, and recovers if parse throws', () => {
    const parse = (r: unknown) => validList<string>(r, (x) => typeof x === 'string');
    expect(loadValidated('k', parse, { getItem: () => '{not json' })).toEqual([]);
    expect(loadValidated('k', parse, { getItem: () => null })).toEqual([]);
    expect(loadValidated('k', parse, { getItem: () => '["a",1,"b"]' })).toEqual(['a', 'b']);
    expect(loadValidated('k', (r) => { if (r !== undefined) throw new Error('boom'); return 'fallback'; }, { getItem: () => '1' })).toBe('fallback');
    expect(loadValidated('k', parse, { getItem: () => { throw new Error('denied'); } })).toEqual([]);
    expect(loadValidated('k', parse, null)).toEqual([]);
  });
  it('validators accept real stored objects and reject malformed ones', () => {
    const good = flagWrongEdge(makePart(), '2026-12-14');
    expect(isUserClaim(good)).toBe(true);
    expect(isUserClaim(correctAmount('r1', 5, '2026-12-14'))).toBe(true);
    expect(isUserClaim({ ...good, value: 'x' })).toBe(false);
    expect(isUserClaim({ ...good, sourceType: 'major_news' })).toBe(false); // only user corrections come from storage
    expect(isUserClaim(null)).toBe(false);
    expect(isMergeIntent({ id: 'a', keepId: 'b', mergeId: 'c', createdAt: 'd' })).toBe(true);
    expect(isMergeIntent({ id: 'a' })).toBe(false);
    expect(isDraftDomain({ id: 'draft-x', name: 'X', definition: '', draft: true, subSegments: [{ id: 'u', name: 'U', color: '#aabbcc', description: '' }] })).toBe(true);
    expect(isDraftDomain({ id: 'draft-x', name: 'X', definition: '', draft: true, subSegments: 'no' })).toBe(false);
    expect(isDraftDomain({ id: 'x', name: 'X', definition: '', draft: true, subSegments: [{ id: 'u', name: 'U', color: 'red', description: '' }] })).toBe(false);
  });
});

describe('review #5: comparison is cleared when selecting a non-investor (or anything else)', () => {
  it('nextCompareId clears on any selection change and keeps it only for the same selection', () => {
    expect(nextCompareId('inv-a', 'st-1', 'inv-b')).toBeNull();
    expect(nextCompareId('inv-a', 'inv-c', 'inv-b')).toBeNull();
    expect(nextCompareId('inv-a', null, 'inv-b')).toBeNull();
    expect(nextCompareId('inv-a', 'inv-a', 'inv-b')).toBe('inv-b');
  });
  it('activeComparison requires two distinct investors', () => {
    const invs = new Set(['i1', 'i2']);
    expect(activeComparison('i1', 'i2', invs)).toEqual({ a: 'i1', b: 'i2' });
    expect(activeComparison('s1', 'i2', invs)).toBeNull();
    expect(activeComparison('i1', 's1', invs)).toBeNull();
    expect(activeComparison('i1', 'i1', invs)).toBeNull();
    expect(activeComparison('i1', null, invs)).toBeNull();
  });
});

describe('review #6: dialog focus trap index', () => {
  it('Tab wraps forward, Shift+Tab wraps backward', () => {
    expect(nextFocusIndex(4, 3, false)).toBe(0);
    expect(nextFocusIndex(4, 0, true)).toBe(3);
    expect(nextFocusIndex(4, 1, false)).toBe(2);
    expect(nextFocusIndex(4, 2, true)).toBe(1);
  });
  it('focus outside the dialog is pulled to the first / last element; empty dialogs return -1', () => {
    expect(nextFocusIndex(4, -1, false)).toBe(0);
    expect(nextFocusIndex(4, -1, true)).toBe(3);
    expect(nextFocusIndex(0, -1, false)).toBe(-1);
  });
});

describe('review #7: merge output is independent of input order', () => {
  const claims = () => [
    part('r1', 'i1', 'regulatory_filing', 'Registry'), part('r1', 'i1', 'major_news', 'Wire'),
    part('r1', 'i2', 'trade_press', 'Daily'), part('r1', 'i2', 'major_news', 'Wire2'),
    flagWrongEdge(makePart({ roundId: 'r1', investorId: 'i3' }), '2026-12-01'),
    part('r1', 'i3', 'regulatory_filing', 'Registry'),
    amt('r1', 10e6, 'major_news', 'Wire'), amt('r1', 5e6, 'trade_press', 'Daily'), amt('r1', 5e6, 'blog_social', 'Blog'),
    correctAmount('r2', 3e6, '2026-12-01'), amt('r2', 9e6, 'licensed_db', 'DB'),
  ];
  it('reversed and shuffled inputs give identical facts, including claimIds', () => {
    const input = claims(); // same claim objects (same ids) in every ordering
    const base = mergeClaims(input);
    const rev = mergeClaims([...input].reverse());
    const shuffled = mergeClaims([...input].sort((a, b) => (a.id.charCodeAt(1) * 7 % 5) - (b.id.charCodeAt(1) * 7 % 5)));
    expect(rev.facts).toEqual(base.facts);
    expect(shuffled.facts).toEqual(base.facts);
    expect(rev.claimStatus).toEqual(base.claimStatus);
  });
  it('claimIds are sorted in every fact', () => {
    for (const f of mergeClaims([...claims()].reverse()).facts) expect(f.claimIds).toEqual([...f.claimIds].sort());
  });
});
