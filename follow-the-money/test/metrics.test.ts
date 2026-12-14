import { describe, expect, it } from 'vitest';
import {
  computeInvestorMetrics, computeStartupMetrics, computeTiers, momentumLabel, tierForRank, TIER_FORMULA, type InvestorMetrics,
} from '../src/domain/metrics';
import type { Investor } from '../src/types';
import { makePart } from './helpers';

const REF = '2026-12-14';
const inv = (id: string, aumUsd: number | null, exitsOver500M: number | null): Investor => ({
  id, name: id, aliases: [], type: 'vc', hq: 'North America', stageFocus: ['Series A–B'], aumUsd, exitsOver500M,
  profileSource: { url: 'x', publisher: 'p', type: 'licensed_db', retrievedAt: '2026-01-01', confidence: 0.8 },
});

describe('investor metrics', () => {
  it('splits round capital equally among participants and counts deals', () => {
    const parts = [
      makePart({ roundId: 'r1', investorId: 'a', amountUsd: 10e6, roundParticipants: 2, role: 'lead' }),
      makePart({ roundId: 'r1', investorId: 'b', amountUsd: 10e6, roundParticipants: 2 }),
      makePart({ roundId: 'r2', investorId: 'a', amountUsd: 6e6, roundParticipants: 1, role: 'lead', date: '2026-06-01' }),
    ];
    const m = computeInvestorMetrics(parts, REF);
    expect(m.get('a')).toMatchObject({ capitalDeployedUsd: 11e6, dealCount: 2, ledCount: 2 });
    expect(m.get('b')).toMatchObject({ capitalDeployedUsd: 5e6, dealCount: 1, ledCount: 0 });
  });
  it('tracks unknown-amount deals without adding capital', () => {
    const m = computeInvestorMetrics([makePart({ investorId: 'a', amountUsd: null })], REF);
    expect(m.get('a')).toMatchObject({ capitalDeployedUsd: 0, dealCount: 1, unknownAmountDeals: 1 });
  });
  it('counts only rounds led in the last 3 years', () => {
    const parts = [
      makePart({ roundId: 'r1', investorId: 'a', role: 'lead', date: '2026-01-01' }),
      makePart({ roundId: 'r2', investorId: 'a', role: 'lead', date: '2022-01-01' }),
    ];
    expect(computeInvestorMetrics(parts, REF).get('a')).toMatchObject({ ledCount: 2, ledLast3y: 1, lastDealDate: '2026-01-01' });
  });
});

describe('startup metrics', () => {
  it('sums each round once even with several participants', () => {
    const parts = [
      makePart({ roundId: 'r1', investorId: 'a', amountUsd: 10e6, date: '2023-01-01' }),
      makePart({ roundId: 'r1', investorId: 'b', amountUsd: 10e6, date: '2023-01-01' }),
      makePart({ roundId: 'r2', investorId: 'a', amountUsd: 30e6, date: '2026-05-01', stage: 'Series A' }),
    ];
    const m = computeStartupMetrics(parts, REF).get('s1')!;
    expect(m.totalRaisedUsd).toBe(40e6);
    expect(m.roundCount).toBe(2);
    expect(m.investorCount).toBe(2);
    expect(m.lastRoundDate).toBe('2026-05-01');
    expect(m.lastRoundStage).toBe('Series A');
  });
  it('computes momentum as the share raised in the last 24 months', () => {
    const parts = [
      makePart({ roundId: 'r1', amountUsd: 10e6, date: '2020-01-01' }),
      makePart({ roundId: 'r2', amountUsd: 30e6, date: '2026-05-01' }),
    ];
    expect(computeStartupMetrics(parts, REF).get('s1')!.momentum).toBeCloseTo(0.75);
  });
  it('flags unknown round amounts without inflating the total', () => {
    const m = computeStartupMetrics([makePart({ roundId: 'r1', amountUsd: null })], REF).get('s1')!;
    expect(m).toMatchObject({ totalRaisedUsd: 0, unknownAmountRounds: 1 });
  });
  it('labels momentum', () => {
    expect(momentumLabel(0.9)).toBe('hot');
    expect(momentumLabel(0.3)).toBe('steady');
    expect(momentumLabel(0.05)).toBe('cooling');
  });
});

describe('computed investor tier', () => {
  it('uses the 5% / 20% / 50% / rest cutoffs on rank', () => {
    const tiers = Array.from({ length: 20 }, (_, r) => tierForRank(r, 20));
    expect(tiers.filter((t) => t === 'top')).toHaveLength(1);
    expect(tiers.filter((t) => t === 'established')).toHaveLength(4);
    expect(tiers.filter((t) => t === 'emerging')).toHaveLength(10);
    expect(tiers.filter((t) => t === 'micro')).toHaveLength(5);
  });
  it('ranks by the composite of AUM, deals led in 3y and large exits', () => {
    const investors = [inv('big', 50e9, 20), inv('mid', 5e9, 3), inv('small', 0.1e9, 0)];
    const metrics = new Map<string, InvestorMetrics>([
      ['big', { investorId: 'big', capitalDeployedUsd: 1, dealCount: 9, ledCount: 9, ledLast3y: 8, unknownAmountDeals: 0, lastDealDate: null }],
      ['mid', { investorId: 'mid', capitalDeployedUsd: 1, dealCount: 5, ledCount: 5, ledLast3y: 3, unknownAmountDeals: 0, lastDealDate: null }],
      ['small', { investorId: 'small', capitalDeployedUsd: 1, dealCount: 1, ledCount: 0, ledLast3y: 0, unknownAmountDeals: 0, lastDealDate: null }],
    ]);
    const t = computeTiers(investors, metrics);
    expect(t.get('big')).toMatchObject({ rank: 1, tier: 'top' });
    expect(t.get('mid')!.rank).toBe(2);
    expect(t.get('small')!.rank).toBe(3);
    expect(t.get('big')!.score).toBeGreaterThan(t.get('mid')!.score);
  });
  it('drops unknown inputs and renormalises weights instead of penalising them', () => {
    const investors = [inv('a', null, null), inv('b', 1e9, 1)];
    const metrics = new Map<string, InvestorMetrics>(
      investors.map((i) => [i.id, { investorId: i.id, capitalDeployedUsd: 1, dealCount: 1, ledCount: 1, ledLast3y: 2, unknownAmountDeals: 0, lastDealDate: null }]),
    );
    const t = computeTiers(investors, metrics);
    expect(t.get('a')!.components.aum).toBeNull();
    expect(t.get('a')!.score).toBeGreaterThan(0);
  });
  it('ignores investors without deals and breaks ties by name', () => {
    const investors = [inv('zed', 1e9, 1), inv('amy', 1e9, 1), inv('none', 9e9, 9)];
    const metrics = new Map<string, InvestorMetrics>(
      ['zed', 'amy'].map((id) => [id, { investorId: id, capitalDeployedUsd: 1, dealCount: 1, ledCount: 1, ledLast3y: 1, unknownAmountDeals: 0, lastDealDate: null }]),
    );
    const t = computeTiers(investors, metrics);
    expect(t.has('none')).toBe(false);
    expect(t.get('amy')!.rank).toBe(1);
  });
  it('exposes the formula for the UI', () => {
    expect(TIER_FORMULA).toMatch(/top 5%/);
    expect(TIER_FORMULA).toMatch(/AUM/);
  });
});
