import type { AmountClaim, ParticipationClaim, Participation, SourceType, Role } from '../src/types';

let n = 0;
export function resetIds() { n = 0; }

export function part(
  roundId: string, investorId: string, sourceType: SourceType, publisher: string,
  o: Partial<ParticipationClaim> & { role?: Role } = {},
): ParticipationClaim {
  const { role, ...rest } = o;
  return {
    id: `p${++n}`, subject: roundId, relation: 'round_participation', value: { investorId, role: role ?? 'participant' },
    sourceUrl: `https://${publisher.replace(/\W+/g, '-')}.example/${n}`, sourceType, publisher, retrievedAt: '2026-10-01', evidence: 'q',
    agent: 'funding', confidence: 0.7, status: 'proposed', runId: 'run-0', ...rest,
  };
}

export function amt(
  roundId: string, value: number | null, sourceType: SourceType, publisher: string, o: Partial<AmountClaim> = {},
): AmountClaim {
  return {
    id: `a${++n}`, subject: roundId, relation: 'round_amount', value, sourceUrl: `https://${publisher.replace(/\W+/g, '-')}.example/${n}`,
    sourceType, publisher, retrievedAt: '2026-10-01', evidence: 'q', agent: 'funding', confidence: 0.7, status: 'proposed', runId: 'run-0', ...o,
  };
}

export function makePart(o: Partial<Participation> = {}): Participation {
  return {
    key: `${o.roundId ?? 'r1'}|${o.investorId ?? 'i1'}`, roundId: 'r1', startupId: 's1', investorId: 'i1', role: 'participant', stage: 'Seed',
    date: '2025-01-01', amountUsd: 10_000_000, amountStatus: 'promoted', amountDisputed: false, amountCandidates: [], roundParticipants: 1,
    claimIds: [], sourceCount: 2, userOverride: false, ...o,
  };
}
