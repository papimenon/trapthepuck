import type { Claim, Participation, ParticipationClaim, AmountClaim } from '../types';

/** User correction: "this edge is wrong". Outranks every other source in the merge step. */
export function flagWrongEdge(p: Participation, today: string, note = 'Flagged as wrong by user'): ParticipationClaim {
  return {
    id: `u-rej-${p.roundId}-${p.investorId}`,
    subject: p.roundId,
    relation: 'round_participation',
    value: { investorId: p.investorId, role: p.role },
    sourceUrl: 'local://user-correction',
    sourceType: 'user_correction',
    publisher: 'You',
    retrievedAt: today,
    evidence: note,
    agent: 'user',
    confidence: 1,
    status: 'proposed',
    runId: 'user',
    userAction: 'reject',
  };
}

export function correctAmount(roundId: string, amountUsd: number, today: string): AmountClaim {
  return {
    id: `u-amt-${roundId}`, subject: roundId, relation: 'round_amount', value: amountUsd, sourceUrl: 'local://user-correction',
    sourceType: 'user_correction', publisher: 'You', retrievedAt: today, evidence: 'Amount corrected by user', agent: 'user', confidence: 1,
    status: 'proposed', runId: 'user', userAction: 'assert',
  };
}

export function isUserClaim(c: Claim): boolean {
  return c.sourceType === 'user_correction';
}

/** Merge-duplicate stub: only records the intent; nothing is rewritten in this MVP. */
export interface MergeIntent { id: string; keepId: string; mergeId: string; createdAt: string }
