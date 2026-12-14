import { describe, expect, it } from 'vitest';
import { DATASET } from '../src/data';
import { domainDefaultFilters } from '../src/domain/filters';
import { sliderToUsd, usdToSlider } from '../src/domain/format';
import { buildKnowledge } from '../src/domain/knowledge';
import { computeLayout } from '../src/domain/layout';
import { buildView, globalTiers } from '../src/domain/view';
import { buildWiki } from '../src/domain/wiki';
import { amt, part } from './helpers';

const domain = DATASET.domains[0]!;
const startupIds = new Set(DATASET.startups.filter((s) => s.domainId === domain.id).map((s) => s.id));
const knowledge = buildKnowledge(DATASET, DATASET.claims);
const { metrics, tiers } = globalTiers(DATASET, knowledge);
const positions = computeLayout(DATASET, [...DATASET.claims, ...DATASET.pendingClaims], startupIds, 60);
const args = { dataset: DATASET, domain, knowledge, filters: domainDefaultFilters(domain), asOf: DATASET.referenceDate, positions, tiers, globalInvestorMetrics: metrics };

describe('log slider for "total raised"', () => {
  it('round-trips the $1M default and treats 0 as "any"', () => {
    expect(sliderToUsd(0)).toBe(0);
    expect(sliderToUsd(usdToSlider(1_000_000))).toBe(1_000_000);
    expect(usdToSlider(0)).toBe(0);
  });
  it('is monotonic', () => {
    expect(sliderToUsd(60)).toBeGreaterThan(sliderToUsd(20));
    expect(sliderToUsd(100)).toBe(10_000_000_000);
  });
});

describe('layout', () => {
  it('is deterministic and finite for every node', () => {
    const again = computeLayout(DATASET, [...DATASET.claims, ...DATASET.pendingClaims], startupIds, 60);
    expect(again).toEqual(positions);
    for (const p of Object.values(positions)) {
      expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
    }
  });
  it('lays out only the requested domain (plus its investors)', () => {
    for (const id of Object.keys(positions)) {
      const isStartup = DATASET.startups.some((s) => s.id === id);
      if (isStartup) expect(startupIds.has(id)).toBe(true);
    }
  });
});

describe('buildView', () => {
  const view = buildView(args);
  it('draws investors as circles sized by capital and startups by total raised', () => {
    const investors = view.nodes.filter((n) => n.kind === 'investor');
    const startups = view.nodes.filter((n) => n.kind === 'startup');
    expect(investors.length).toBeGreaterThan(5);
    expect(startups.length).toBeGreaterThan(8);
    const big = [...investors].sort((a, b) => b.value - a.value)[0]!;
    const small = [...investors].sort((a, b) => a.value - b.value)[0]!;
    expect(big.size).toBeGreaterThan(small.size);
    expect(new Set(investors.map((n) => n.color)).size).toBeLessThanOrEqual(6); // neutral tones only
    expect(startups.every((n) => domain.subSegments.some((s) => s.color === n.color))).toBe(true);
  });
  it('marks unknown-valued nodes and disputed edges', () => {
    expect(view.nodes.some((n) => n.unknown)).toBe(true);
    expect(view.edges.some((e) => e.disputed)).toBe(true);
  });
  it('only draws edges between visible nodes', () => {
    const ids = new Set(view.nodes.map((n) => n.id));
    expect(view.edges.every((e) => ids.has(e.investorId) && ids.has(e.startupId))).toBe(true);
  });
  it('the timeline (as-of date) hides later rounds', () => {
    const early = buildView({ ...args, asOf: '2022-01-01', filters: { ...args.filters, startups: { ...args.filters.startups, lastRoundWithinYears: null } } });
    expect(early.edges.every((e) => e.parts.every((p) => p.date <= '2022-01-01'))).toBe(true);
    expect(early.edges.length).toBeGreaterThan(0);
  });
  it('node sizes are stable while filtering (same scale)', () => {
    const loose = buildView({ ...args, filters: { ...args.filters, startups: { ...args.filters.startups, domainFitMin: 0 } } });
    const a = view.nodes.find((n) => n.kind === 'investor')!;
    const b = loose.nodes.find((n) => n.id === a.id)!;
    expect(b.size).toBe(a.size);
  });
});

describe('wiki generation from claims', () => {
  const pages = buildWiki(DATASET, domain, knowledge, tiers, DATASET.referenceDate);
  it('writes a labelled state-of-knowledge page with claim counts and merge rules', () => {
    const state = pages.find((p) => p.id === 'state')!;
    expect(state.markdown).toMatch(/Illustrative sample data/);
    expect(state.markdown).toMatch(/promoted: \*\*\d+\*\*/);
    expect(state.markdown).toMatch(/20%/);
  });
  it('writes per-entity pages for startups and investors', () => {
    expect(pages.filter((p) => p.group === 'Startups').length).toBeGreaterThan(8);
    expect(pages.filter((p) => p.group === 'Investors').length).toBeGreaterThan(5);
  });
});

describe('end-to-end: claims → merge → graph', () => {
  it('a round only appears once its participation is promoted', () => {
    const rounds = [{ id: 'r1', startupId: 's1', stage: 'Seed' as const, date: '2025-01-01' }];
    const one = buildKnowledge({ rounds }, [part('r1', 'i1', 'trade_press', 'Daily'), amt('r1', 5e6, 'trade_press', 'Daily')]);
    expect(one.participations).toHaveLength(0);
    const two = buildKnowledge({ rounds }, [part('r1', 'i1', 'trade_press', 'Daily'), part('r1', 'i1', 'major_news', 'Wire')]);
    expect(two.participations).toHaveLength(1);
  });
});
