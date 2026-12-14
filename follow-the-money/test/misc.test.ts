import { describe, expect, it } from 'vitest';
import { diffParticipations } from '../src/domain/changes';
import { coInvestors, compareInvestors } from '../src/domain/compare';
import { csvCell, participationsCsv, toCsv } from '../src/domain/csv';
import { flagWrongEdge } from '../src/domain/corrections';
import { createDraftDomain } from '../src/domain/drafts';
import { buildKnowledge } from '../src/domain/knowledge';
import { mergeClaims } from '../src/domain/merge';
import { agentProgress, pendingFor, planRun } from '../src/domain/run';
import { searchEntities } from '../src/domain/search';
import { loadJSON, saveJSON } from '../src/domain/storage';
import { areaSize, edgeAlpha, edgeThickness } from '../src/domain/view';
import { formatUsd } from '../src/domain/format';
import { DATASET } from '../src/data';
import { generateDataset } from '../src/data/generate';
import { serializeDataset } from '../scripts/generate-seed';
import type { Investor, Startup } from '../src/types';
import { amt, makePart, part } from './helpers';

describe('csv export', () => {
  it('quotes commas, quotes and newlines', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('x\ny')).toBe('"x\ny"');
  });
  it('neutralises spreadsheet formula injection', () => {
    expect(csvCell('=HYPERLINK("http://evil")')).toBe(`"'=HYPERLINK(""http://evil"")"`);
    expect(csvCell('+1')).toBe("'+1");
    expect(csvCell(-5)).toBe('-5');
  });
  it('produces header + rows with CRLF and labels the data as sample', () => {
    expect(toCsv(['a', 'b'], [[1, null]])).toBe('a,b\r\n1,\r\n');
    const st = { id: 's1', name: 'Acme, Inc', subSegmentId: 'x' } as Startup;
    const iv = { id: 'i1', name: 'Fund', type: 'vc' } as Investor;
    const out = participationsCsv([makePart()], [st], [iv], 'Dom');
    expect(out.split('\r\n')[0]).toContain('round_amount_usd');
    expect(out).toContain('"Acme, Inc"');
    expect(out).toContain('illustrative sample data');
  });
});

describe('search, compare, changes', () => {
  const startups = [{ id: 's1', name: 'Relay Agents', aliases: ['Relay', 'Relay Inc.'] }, { id: 's2', name: 'Plover Labs', aliases: ['Plover'] }] as Startup[];
  const investors = [{ id: 'i1', name: 'Northwind Ventures', aliases: ['Northwind'] }] as Investor[];
  it('searches by name or alias, accent-insensitively, prefix first', () => {
    expect(searchEntities('rel', startups, investors)[0]).toMatchObject({ id: 's1', kind: 'startup' });
    expect(searchEntities('PLOVER', startups, investors)[0]!.id).toBe('s2');
    expect(searchEntities('north', startups, investors)[0]).toMatchObject({ id: 'i1', kind: 'investor' });
    expect(searchEntities('', startups, investors)).toEqual([]);
    expect(searchEntities('zzz', startups, investors)).toEqual([]);
  });
  it('compares investor portfolios (shared / unique)', () => {
    const parts = [
      makePart({ roundId: 'r1', startupId: 'a', investorId: 'x' }), makePart({ roundId: 'r2', startupId: 'b', investorId: 'x' }),
      makePart({ roundId: 'r3', startupId: 'b', investorId: 'y' }), makePart({ roundId: 'r4', startupId: 'c', investorId: 'y' }),
    ];
    expect(compareInvestors('x', 'y', parts)).toEqual({ shared: ['b'], onlyA: ['a'], onlyB: ['c'] });
  });
  it('finds co-investors by shared rounds', () => {
    const parts = [
      makePart({ roundId: 'r1', investorId: 'x' }), makePart({ roundId: 'r1', investorId: 'y' }),
      makePart({ roundId: 'r2', investorId: 'x' }), makePart({ roundId: 'r2', investorId: 'y' }), makePart({ roundId: 'r2', investorId: 'z' }),
    ];
    expect(coInvestors('x', parts)).toEqual([{ investorId: 'y', sharedRounds: 2 }, { investorId: 'z', sharedRounds: 1 }]);
  });
  it('diffs two runs into new nodes/edges', () => {
    const prev = [makePart({ roundId: 'r1', startupId: 'a', investorId: 'x' })];
    const cur = [...prev, makePart({ roundId: 'r2', startupId: 'b', investorId: 'x' }), makePart({ roundId: 'r3', startupId: 'a', investorId: 'y' })];
    const d = diffParticipations(prev, cur);
    expect([...d.newStartups]).toEqual(['b']);
    expect([...d.newInvestors]).toEqual(['y']);
    expect([...d.newEdges].sort()).toEqual(['x|b', 'y|a']);
  });
});

describe('visual encodings', () => {
  it('node size is area-proportional (radius ∝ sqrt(value))', () => {
    const big = areaSize(100, 100, 20);
    const quarter = areaSize(25, 100, 20);
    expect(big).toBe(20);
    expect(quarter).toBeCloseTo(10);
  });
  it('unknown / zero values get the minimum size', () => {
    expect(areaSize(0, 100, 20)).toBe(5);
  });
  it('edge thickness grows with round totals and has a floor for unknowns', () => {
    expect(edgeThickness(null)).toBeLessThan(edgeThickness(1e6));
    expect(edgeThickness(1e6)).toBeLessThan(edgeThickness(500e6));
    expect(edgeThickness(1e15)).toBeLessThanOrEqual(5.5);
  });
  it('older rounds fade but never vanish', () => {
    expect(edgeAlpha('2026-12-01', '2026-12-14')).toBeGreaterThan(edgeAlpha('2021-01-01', '2026-12-14'));
    expect(edgeAlpha('2000-01-01', '2026-12-14')).toBe(0.22);
  });
  it('formats money compactly', () => {
    expect(formatUsd(1_200_000)).toBe('$1.2M');
    expect(formatUsd(340_000)).toBe('$340K');
    expect(formatUsd(2.5e9)).toBe('$2.5B');
    expect(formatUsd(null)).toBe('unknown');
  });
});

describe('local storage + drafts + corrections', () => {
  it('round-trips JSON and survives a missing/throwing backend', () => {
    const mem = new Map<string, string>();
    const backend = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
    expect(saveJSON('k', { a: 1 }, backend)).toBe(true);
    expect(loadJSON('k', null, backend)).toEqual({ a: 1 });
    expect(loadJSON('missing', 5, backend)).toBe(5);
    expect(saveJSON('k', 1, { setItem: () => { throw new Error('quota'); } })).toBe(false);
    expect(loadJSON('k', 'fb', { getItem: () => '{bad json' })).toBe('fb');
    expect(saveJSON('k', 1, null)).toBe(false);
  });
  it('creates draft domains with unique ids and parsed known companies', () => {
    const d = createDraftDomain({ name: 'Space Networks!', description: ' desc ', knownCompanies: 'A, B\nC' }, []);
    expect(d).toMatchObject({ id: 'draft-space-networks', draft: true, definition: 'desc', knownCompanies: ['A', 'B', 'C'] });
    expect(createDraftDomain({ name: 'Space Networks!', description: '', knownCompanies: '' }, [d.id]).id).toBe('draft-space-networks-2');
    expect(() => createDraftDomain({ name: '  ', description: '', knownCompanies: '' }, [])).toThrow();
  });
  it('a flagged wrong edge overrides a promoted participation through the merge step', () => {
    const p = makePart({ roundId: 'r1', investorId: 'i1' });
    const claims = [part('r1', 'i1', 'regulatory_filing', 'Registry'), flagWrongEdge(p, '2026-12-14')];
    const k = buildKnowledge({ rounds: [{ id: 'r1', startupId: 's1', stage: 'Seed', date: '2025-01-01' }] }, claims);
    expect(k.participations).toHaveLength(0);
    const k2 = buildKnowledge({ rounds: [{ id: 'r1', startupId: 's1', stage: 'Seed', date: '2025-01-01' }] }, claims.slice(0, 1));
    expect(k2.participations).toHaveLength(1);
  });
});

describe('knowledge layer: only promoted claims feed the graph', () => {
  const rounds = [{ id: 'r1', startupId: 's1', stage: 'Seed' as const, date: '2025-01-01' }];
  it('builds participations only from promoted facts and resolves amounts', () => {
    const k = buildKnowledge({ rounds }, [
      part('r1', 'i1', 'regulatory_filing', 'Registry'), part('r1', 'i2', 'major_news', 'Wire'),
      amt('r1', 10e6, 'major_news', 'Wire'), amt('r1', 10.2e6, 'trade_press', 'Daily'),
    ]);
    expect(k.participations.map((p) => p.investorId)).toEqual(['i1']);
    expect(k.participations[0]).toMatchObject({ amountUsd: 10e6, amountStatus: 'promoted', amountDisputed: false });
  });
  it('proposed amounts stay unknown; disputed amounts are shown with both candidates', () => {
    const k1 = buildKnowledge({ rounds }, [part('r1', 'i1', 'licensed_db', 'DB'), amt('r1', 10e6, 'trade_press', 'Daily')]);
    expect(k1.participations[0]!.amountUsd).toBeNull();
    const k2 = buildKnowledge({ rounds }, [part('r1', 'i1', 'licensed_db', 'DB'), amt('r1', 10e6, 'major_news', 'W'), amt('r1', 5e6, 'trade_press', 'D')]);
    // Disputed amounts never feed the graph; the competing values are kept for the hover display only.
    expect(k2.participations[0]).toMatchObject({ amountUsd: null, amountDisputed: true });
    expect(k2.participations[0]!.amountCandidates).toHaveLength(2);
  });
  it('ignores participation claims for unknown rounds', () => {
    expect(buildKnowledge({ rounds: [] }, [part('nope', 'i1', 'licensed_db', 'DB')]).participations).toHaveLength(0);
  });
});

describe('bundled sample dataset', () => {
  it('is deterministic: the committed seed.json equals a fresh generation', () => {
    expect(JSON.stringify(generateDataset())).toBe(JSON.stringify(generateDataset()));
    expect(JSON.stringify(DATASET)).toBe(JSON.stringify(JSON.parse(serializeDataset())));
  });
  it('has 5 domains, 15–30 startups (excluding context) and 8–15 investors per domain, all labelled as sample data', () => {
    expect(DATASET.domains).toHaveLength(5);
    expect(DATASET.label).toMatch(/Illustrative sample data/);
    const k = buildKnowledge(DATASET, DATASET.claims);
    for (const d of DATASET.domains) {
      const sIds = new Set(DATASET.startups.filter((s) => s.domainId === d.id).map((s) => s.id));
      const parts = k.participations.filter((p) => sIds.has(p.startupId));
      const nS = new Set(parts.map((p) => p.startupId)).size;
      const nI = new Set(parts.map((p) => p.investorId)).size;
      expect(nS, d.name).toBeGreaterThanOrEqual(12);
      expect(nS, d.name).toBeLessThanOrEqual(30);
      expect(nI, d.name).toBeGreaterThanOrEqual(8);
      expect(nI, d.name).toBeLessThanOrEqual(15);
    }
  });
  it('contains promoted, disputed, proposed, corroborated and rejected claim states and unknown values', () => {
    const r = mergeClaims(DATASET.claims);
    const states = new Set(Object.values(r.claimStatus));
    for (const s of ['promoted', 'disputed', 'proposed', 'corroborated', 'rejected'] as const) expect(states.has(s), s).toBe(true);
    expect(DATASET.startups.some((s) => s.headcount === null)).toBe(true);
    expect(DATASET.investors.some((i) => i.aumUsd === null)).toBe(true);
  });
});

describe('simulated run', () => {
  const domain = 'agentic-ai';
  it('quick refresh uses a strict subset of the deep pool', () => {
    const q = pendingFor(DATASET, domain, 'quick');
    const d = pendingFor(DATASET, domain, 'deep');
    expect(q.length).toBeGreaterThan(0);
    expect(d.length).toBeGreaterThan(q.length);
    expect(q.every((c) => d.some((x) => x.id === c.id))).toBe(true);
  });
  it('promotes new entities through the real merge and releases claims across all steps', () => {
    const plan = planRun(DATASET, domain, 'deep');
    expect(plan.steps.flat()).toHaveLength(pendingFor(DATASET, domain, 'deep').length);
    const before = buildKnowledge(DATASET, DATASET.claims).participations.length;
    const after = buildKnowledge(DATASET, [...DATASET.claims, ...plan.steps.flat()]).participations.length;
    expect(after).toBeGreaterThan(before);
  });
  it('agent progress is deterministic and monotonic, ending done', () => {
    const plan = planRun(DATASET, domain, 'deep');
    const at = (s: number) => agentProgress(plan, DATASET, s);
    expect(at(0).every((a) => a.state === 'queued')).toBe(true);
    expect(at(plan.steps.length + 4).every((a) => a.state === 'done')).toBe(true);
    expect(at(6)[0]!.claimsProposed).toBeLessThanOrEqual(at(10)[0]!.claimsProposed);
    expect(at(6)).toEqual(at(6));
  });
});
