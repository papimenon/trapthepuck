import type { AmountClaim, Claim, ClaimStatus, ParticipationClaim, Role } from '../types';
import { isCountableSecondary, isPrimary, normalizePublisher, SOURCE_RELIABILITY } from './sources';

/** Amounts differing by more than this fraction of the larger value are marked disputed. */
export const DISPUTE_THRESHOLD = 0.2;
/** Independent secondary sources needed to promote when no primary source exists. */
export const SECONDARY_QUORUM = 2;

export interface MergedParticipationFact {
  kind: 'participation';
  key: string;
  roundId: string;
  investorId: string;
  role: Role;
  status: ClaimStatus;
  claimIds: string[];
  userOverride: boolean;
  reason: string;
}
export interface MergedAmountFact {
  kind: 'amount';
  key: string;
  roundId: string;
  /** Resolved value: most reliable claim (or the user's). null when undisclosed / unknown. */
  value: number | null;
  status: ClaimStatus;
  claimIds: string[];
  /** Distinct competing values (length > 1 when disputed). */
  candidates: { claimId: string; value: number; sourceType: Claim['sourceType']; publisher: string; sourceUrl: string }[];
  userOverride: boolean;
  reason: string;
}
export type MergedFact = MergedParticipationFact | MergedAmountFact;

export interface MergeResult {
  facts: MergedFact[];
  /** Effective status of every input claim after merging. */
  claimStatus: Record<string, ClaimStatus>;
}

function compareReliability(a: Claim, b: Claim): number {
  // Higher reliability first; then more recent retrieval; then higher confidence; then id for determinism.
  const r = SOURCE_RELIABILITY[b.sourceType] - SOURCE_RELIABILITY[a.sourceType];
  if (r !== 0) return r;
  if (a.retrievedAt !== b.retrievedAt) return a.retrievedAt < b.retrievedAt ? 1 : -1;
  if (a.confidence !== b.confidence) return b.confidence - a.confidence;
  return a.id < b.id ? -1 : 1;
}

/** Canonical (sorted) claim ids so merge output never depends on input order. */
function ids(cs: Claim[]): string[] {
  return cs.map((c) => c.id).sort();
}

function latestUser<T extends Claim>(claims: T[]): T | undefined {
  return [...claims].sort((a, b) =>
    a.retrievedAt !== b.retrievedAt ? (a.retrievedAt < b.retrievedAt ? 1 : -1) : a.id < b.id ? 1 : -1,
  )[0];
}

/** Support rule: 1 primary source, or >= 2 independent countable secondary sources → promoted. */
export function supportStatus(claims: Claim[]): { status: ClaimStatus; reason: string } {
  if (claims.some((c) => isPrimary(c.sourceType))) {
    return { status: 'promoted', reason: 'Promoted: backed by a primary source (regulatory filing / licensed DB).' };
  }
  const publishers = new Set(
    claims.filter((c) => isCountableSecondary(c.sourceType)).map((c) => normalizePublisher(c.publisher)),
  );
  if (publishers.size >= SECONDARY_QUORUM) {
    return { status: 'promoted', reason: `Promoted: ${publishers.size} independent secondary sources.` };
  }
  if (claims.length >= 2) {
    return {
      status: 'corroborated',
      reason: 'Corroborated but not promoted: multiple claims, yet fewer than two independent secondary sources and no primary source.',
    };
  }
  return { status: 'proposed', reason: 'Proposed: single non-primary source.' };
}

/** Relative spread between the smallest and largest value, as a fraction of the largest. */
export function relativeSpread(values: number[]): number {
  if (values.length < 2) return 0;
  const max = Math.max(...values);
  const min = Math.min(...values);
  return max === 0 ? 0 : (max - min) / max;
}

function isParticipation(c: Claim): c is ParticipationClaim {
  return c.relation === 'round_participation';
}

/**
 * Deterministic merge step. Pure: same claims in → same facts out, regardless of order.
 * Rules (see README "Merge rules"):
 *  1. Claims pre-marked `rejected` are ignored.
 *  2. A user correction outranks everything (latest user claim wins; others agree → promoted, disagree → rejected).
 *  3. Participation: promoted on 1 primary source or 2 independent secondary sources.
 *  4. Amounts: if values differ by > 20 % → disputed (both values kept); otherwise rule 3.
 */
export function mergeClaims(claims: Claim[]): MergeResult {
  const claimStatus: Record<string, ClaimStatus> = {};
  const groups = new Map<string, Claim[]>();
  for (const c of claims) {
    if (c.status === 'rejected') {
      claimStatus[c.id] = 'rejected';
      continue;
    }
    const key = isParticipation(c) ? `${c.subject}|part|${c.value.investorId}` : `${c.subject}|amount`;
    const g = groups.get(key);
    if (g) g.push(c);
    else groups.set(key, [c]);
  }

  const facts: MergedFact[] = [];
  for (const key of [...groups.keys()].sort()) {
    const group = groups.get(key)!;
    const users = group.filter((c) => c.sourceType === 'user_correction');
    const others = group.filter((c) => c.sourceType !== 'user_correction').sort(compareReliability);
    const first = group[0]!;
    if (first.relation === 'round_participation') {
      facts.push(mergeParticipation(key, group as ParticipationClaim[], users as ParticipationClaim[], others as ParticipationClaim[], claimStatus));
    } else {
      facts.push(mergeAmount(key, first.subject, group as AmountClaim[], users as AmountClaim[], others as AmountClaim[], claimStatus));
    }
  }
  return { facts, claimStatus };
}

function mergeParticipation(
  key: string, group: ParticipationClaim[], users: ParticipationClaim[], others: ParticipationClaim[],
  claimStatus: Record<string, ClaimStatus>,
): MergedParticipationFact {
  const first = group[0]!;
  const base = { kind: 'participation' as const, key, roundId: first.subject, investorId: first.value.investorId };
  const user = latestUser(users);
  if (user) {
    const rejected = user.userAction === 'reject';
    for (const u of users) claimStatus[u.id] = u === user ? (rejected ? 'rejected' : 'promoted') : 'rejected';
    for (const o of others) claimStatus[o.id] = rejected ? 'rejected' : 'promoted';
    return {
      ...base,
      role: user.value.role,
      status: rejected ? 'rejected' : 'promoted',
      claimIds: ids(group),
      userOverride: true,
      reason: rejected ? 'Rejected by user correction (outranks all sources).' : 'Promoted by user correction (outranks all sources).',
    };
  }
  const { status, reason } = supportStatus(others);
  for (const o of others) claimStatus[o.id] = status;
  return {
    ...base,
    role: others[0]!.value.role, // most reliable claim decides the role
    status,
    claimIds: ids(others),
    userOverride: false,
    reason,
  };
}

function mergeAmount(
  key: string, roundId: string, group: AmountClaim[], users: AmountClaim[], others: AmountClaim[],
  claimStatus: Record<string, ClaimStatus>,
): MergedAmountFact {
  const toCandidate = (c: AmountClaim & { value: number }) => ({
    claimId: c.id, value: c.value, sourceType: c.sourceType, publisher: c.publisher, sourceUrl: c.sourceUrl,
  });
  const user = latestUser(users);
  if (user) {
    for (const u of users) claimStatus[u.id] = u === user ? 'promoted' : 'rejected';
    for (const o of others) {
      claimStatus[o.id] = o.value !== null && user.value !== null && relativeSpread([o.value, user.value]) === 0 ? 'promoted' : 'rejected';
    }
    return {
      kind: 'amount', key, roundId, value: user.value, status: 'promoted', claimIds: ids(group),
      candidates: user.value === null ? [] : [toCandidate(user as AmountClaim & { value: number })],
      userOverride: true, reason: 'Promoted by user correction (outranks all sources).',
    };
  }
  const withValue = others.filter((c): c is AmountClaim & { value: number } => c.value !== null && c.value > 0);
  if (withValue.length === 0) {
    // Only "undisclosed" claims: nothing to resolve; the amount stays unknown.
    const { status } = supportStatus(others);
    for (const o of others) claimStatus[o.id] = status;
    return {
      kind: 'amount', key, roundId, value: null, status, claimIds: ids(others), candidates: [],
      userOverride: false, reason: 'Amount undisclosed in all sources.',
    };
  }
  const spread = relativeSpread(withValue.map((c) => c.value));
  if (spread > DISPUTE_THRESHOLD) {
    for (const o of others) claimStatus[o.id] = 'disputed';
    // Keep one candidate per distinct value, in reliability order.
    const seen = new Set<number>();
    const candidates = withValue.filter((c) => (seen.has(c.value) ? false : (seen.add(c.value), true))).map(toCandidate);
    return {
      kind: 'amount', key, roundId, value: withValue[0]!.value, status: 'disputed', claimIds: ids(others), candidates,
      userOverride: false,
      reason: `Disputed: amounts differ by ${(spread * 100).toFixed(0)}% (> ${DISPUTE_THRESHOLD * 100}%). Showing the most reliable source's value.`,
    };
  }
  const { status, reason } = supportStatus(withValue);
  for (const o of others) claimStatus[o.id] = status;
  return {
    kind: 'amount', key, roundId, value: withValue[0]!.value, status, claimIds: ids(others),
    candidates: [toCandidate(withValue[0]!)], userOverride: false, reason,
  };
}
