import { beforeEach, describe, expect, it } from 'vitest';
import { DISPUTE_THRESHOLD, mergeClaims, relativeSpread, supportStatus, type MergedAmountFact, type MergedParticipationFact } from '../src/domain/merge';
import { isCountableSecondary, isPrimary, SOURCE_RELIABILITY } from '../src/domain/sources';
import { amt, part, resetIds } from './helpers';

const pfact = (r: ReturnType<typeof mergeClaims>, round: string, inv: string) =>
  r.facts.find((f): f is MergedParticipationFact => f.kind === 'participation' && f.roundId === round && f.investorId === inv)!;
const afact = (r: ReturnType<typeof mergeClaims>, round: string) =>
  r.facts.find((f): f is MergedAmountFact => f.kind === 'amount' && f.roundId === round)!;

beforeEach(resetIds);

describe('source reliability ranking', () => {
  it('ranks user corrections > primary > licensed DB > secondary > blogs', () => {
    const r = SOURCE_RELIABILITY;
    expect(r.user_correction).toBeGreaterThan(r.regulatory_filing);
    expect(r.regulatory_filing).toBeGreaterThan(r.licensed_db);
    expect(r.licensed_db).toBeGreaterThan(r.company_press);
    expect(r.major_news).toBeGreaterThan(r.trade_press);
    expect(r.trade_press).toBeGreaterThan(r.blog_social);
  });
  it('classifies primary vs countable secondary sources', () => {
    expect(isPrimary('regulatory_filing')).toBe(true);
    expect(isPrimary('licensed_db')).toBe(true);
    expect(isPrimary('major_news')).toBe(false);
    expect(isCountableSecondary('trade_press')).toBe(true);
    expect(isCountableSecondary('blog_social')).toBe(false);
  });
});

describe('merge: promotion rules for participation claims', () => {
  it('promotes on one primary source', () => {
    const r = mergeClaims([part('r1', 'i1', 'regulatory_filing', 'Registry')]);
    expect(pfact(r, 'r1', 'i1').status).toBe('promoted');
  });
  it('promotes on one licensed database', () => {
    expect(pfact(mergeClaims([part('r1', 'i1', 'licensed_db', 'DB')]), 'r1', 'i1').status).toBe('promoted');
  });
  it('promotes on two independent secondary sources', () => {
    const r = mergeClaims([part('r1', 'i1', 'major_news', 'Wire'), part('r1', 'i1', 'trade_press', 'Daily')]);
    expect(pfact(r, 'r1', 'i1').status).toBe('promoted');
  });
  it('does not promote a single secondary source (stays proposed)', () => {
    const r = mergeClaims([part('r1', 'i1', 'major_news', 'Wire')]);
    expect(pfact(r, 'r1', 'i1').status).toBe('proposed');
  });
  it('treats two claims from the same publisher as NOT independent (corroborated only)', () => {
    const r = mergeClaims([part('r1', 'i1', 'major_news', 'Wire'), part('r1', 'i1', 'major_news', '  wire ')]);
    expect(pfact(r, 'r1', 'i1').status).toBe('corroborated');
  });
  it('does not count blog/social posts toward the secondary quorum', () => {
    const r = mergeClaims([part('r1', 'i1', 'major_news', 'Wire'), part('r1', 'i1', 'blog_social', 'Some blog')]);
    expect(pfact(r, 'r1', 'i1').status).toBe('corroborated');
  });
  it('ignores claims already rejected by a reviewer', () => {
    const rejected = part('r1', 'i1', 'regulatory_filing', 'Registry', { status: 'rejected' });
    const r = mergeClaims([rejected]);
    expect(r.facts).toHaveLength(0);
    expect(r.claimStatus[rejected.id]).toBe('rejected');
  });
  it('resolves the role from the most reliable claim', () => {
    const r = mergeClaims([
      part('r1', 'i1', 'trade_press', 'Daily', { role: 'participant' }),
      part('r1', 'i1', 'regulatory_filing', 'Registry', { role: 'lead' }),
    ]);
    expect(pfact(r, 'r1', 'i1').role).toBe('lead');
  });
  it('is order-independent (deterministic)', () => {
    const cs = [part('r1', 'i1', 'major_news', 'Wire'), amt('r1', 10e6, 'trade_press', 'Daily'), amt('r1', 11e6, 'major_news', 'Wire'), part('r1', 'i1', 'trade_press', 'Daily')];
    const a = mergeClaims(cs);
    const b = mergeClaims([...cs].reverse());
    expect(b.facts).toEqual(a.facts);
    expect(b.claimStatus).toEqual(a.claimStatus);
  });
  it('writes the effective status back onto every input claim', () => {
    const c1 = part('r1', 'i1', 'major_news', 'Wire');
    const c2 = part('r1', 'i1', 'trade_press', 'Daily');
    const r = mergeClaims([c1, c2]);
    expect(r.claimStatus).toEqual({ [c1.id]: 'promoted', [c2.id]: 'promoted' });
  });
});

describe('merge: amount disputes', () => {
  it('relativeSpread is measured against the larger value', () => {
    expect(relativeSpread([80, 100])).toBeCloseTo(0.2);
    expect(relativeSpread([100])).toBe(0);
  });
  it('marks disputed when amounts differ by more than 20% and keeps both values', () => {
    const r = mergeClaims([amt('r1', 10e6, 'major_news', 'Wire'), amt('r1', 6e6, 'trade_press', 'Daily')]);
    const f = afact(r, 'r1');
    expect(f.status).toBe('disputed');
    expect(f.candidates.map((c) => c.value).sort((x, y) => x - y)).toEqual([6e6, 10e6]);
    expect(Object.values(r.claimStatus)).toEqual(['disputed', 'disputed']);
  });
  it('exactly 20% is NOT disputed (threshold is strict)', () => {
    expect(DISPUTE_THRESHOLD).toBe(0.2);
    const r = mergeClaims([amt('r1', 100, 'major_news', 'Wire'), amt('r1', 80, 'trade_press', 'Daily')]);
    expect(afact(r, 'r1').status).toBe('promoted');
  });
  it('promotes agreeing amounts from two independent secondary sources', () => {
    const r = mergeClaims([amt('r1', 10e6, 'major_news', 'Wire'), amt('r1', 10.4e6, 'trade_press', 'Daily')]);
    expect(afact(r, 'r1').status).toBe('promoted');
  });
  it('keeps a single-source amount as proposed', () => {
    expect(afact(mergeClaims([amt('r1', 10e6, 'trade_press', 'Daily')]), 'r1').status).toBe('proposed');
  });
  it('a primary source conflicting with a secondary one is disputed but resolves to the primary value', () => {
    const r = mergeClaims([amt('r1', 30e6, 'licensed_db', 'DB'), amt('r1', 15e6, 'major_news', 'Wire')]);
    const f = afact(r, 'r1');
    expect(f.status).toBe('disputed');
    expect(f.value).toBe(30e6);
  });
  it('treats "undisclosed" (null) amounts as unknown, not as a dispute', () => {
    const r = mergeClaims([amt('r1', null, 'trade_press', 'Daily'), amt('r1', 10e6, 'major_news', 'Wire')]);
    const f = afact(r, 'r1');
    expect(f.status).toBe('proposed');
    expect(f.value).toBe(10e6);
  });
});

describe('merge: user corrections outrank everything', () => {
  it('a user rejection removes an edge even when a primary source supports it', () => {
    const filing = part('r1', 'i1', 'regulatory_filing', 'Registry');
    const user = part('r1', 'i1', 'user_correction', 'You', { userAction: 'reject', retrievedAt: '2026-12-01' });
    const r = mergeClaims([filing, user]);
    expect(pfact(r, 'r1', 'i1').status).toBe('rejected');
    expect(pfact(r, 'r1', 'i1').userOverride).toBe(true);
    expect(r.claimStatus[filing.id]).toBe('rejected');
  });
  it('a user assertion promotes an edge with no other support', () => {
    const user = part('r1', 'i1', 'user_correction', 'You', { userAction: 'assert', role: 'lead' });
    const f = pfact(mergeClaims([user]), 'r1', 'i1');
    expect(f.status).toBe('promoted');
    expect(f.role).toBe('lead');
  });
  it('a user amount overrides a dispute; non-matching claims are rejected', () => {
    const a = amt('r1', 10e6, 'major_news', 'Wire');
    const b = amt('r1', 6e6, 'trade_press', 'Daily');
    const u = amt('r1', 8e6, 'user_correction', 'You', { userAction: 'assert' });
    const r = mergeClaims([a, b, u]);
    expect(afact(r, 'r1')).toMatchObject({ status: 'promoted', value: 8e6, userOverride: true });
    expect(r.claimStatus[a.id]).toBe('rejected');
    expect(r.claimStatus[u.id]).toBe('promoted');
  });
  it('the latest user claim wins over earlier ones', () => {
    const early = part('r1', 'i1', 'user_correction', 'You', { userAction: 'reject', retrievedAt: '2026-11-01' });
    const late = part('r1', 'i1', 'user_correction', 'You', { userAction: 'assert', retrievedAt: '2026-12-01' });
    expect(pfact(mergeClaims([early, late]), 'r1', 'i1').status).toBe('promoted');
  });
});

describe('supportStatus', () => {
  it('returns a human-readable reason', () => {
    expect(supportStatus([part('r', 'i', 'licensed_db', 'DB')]).reason).toMatch(/primary/);
    expect(supportStatus([part('r', 'i', 'trade_press', 'T')]).status).toBe('proposed');
  });
});
