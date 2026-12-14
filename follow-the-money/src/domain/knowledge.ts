import type { Claim, Dataset, Participation, Round } from '../types';
import { mergeClaims, type MergedAmountFact, type MergedParticipationFact, type MergeResult } from './merge';

export interface Knowledge {
  merge: MergeResult;
  /** Only promoted participation facts become edges ("only promoted claims feed the graph"). */
  participations: Participation[];
  /** Merged amount fact per round id. */
  amountFacts: Map<string, MergedAmountFact>;
  /** All participation facts (any status) by round id — used for "pending / unpromoted" views. */
  participationFacts: MergedParticipationFact[];
  claimsById: Map<string, Claim>;
}

/**
 * Build the graph-feeding knowledge layer from claims. This is the seam a backend could replace:
 * (dataset registry + claims) → merge → promoted participations.
 */
export function buildKnowledge(dataset: Pick<Dataset, 'rounds'>, claims: Claim[]): Knowledge {
  const merge = mergeClaims(claims);
  const roundById = new Map<string, Round>(dataset.rounds.map((r) => [r.id, r]));
  const claimsById = new Map(claims.map((c) => [c.id, c]));
  const amountFacts = new Map<string, MergedAmountFact>();
  const participationFacts: MergedParticipationFact[] = [];
  for (const f of merge.facts) {
    if (f.kind === 'amount') amountFacts.set(f.roundId, f);
    else participationFacts.push(f);
  }

  const promoted = participationFacts.filter((f) => f.status === 'promoted' && roundById.has(f.roundId));
  const participantsPerRound = new Map<string, number>();
  for (const f of promoted) participantsPerRound.set(f.roundId, (participantsPerRound.get(f.roundId) ?? 0) + 1);

  const participations: Participation[] = promoted.map((f) => {
    const round = roundById.get(f.roundId)!;
    const amt = amountFacts.get(f.roundId);
    // Only a PROMOTED amount may feed the graph (sizing, totals, filters). Disputed / proposed amounts stay unknown
    // in the graph; the competing values are kept separately (amountCandidates) for the hover display.
    const known = amt !== undefined && amt.value !== null && amt.status === 'promoted';
    const claimIds = [...f.claimIds, ...(amt?.claimIds ?? [])];
    const sourceIds = new Set<string>();
    for (const id of claimIds) {
      const c = claimsById.get(id);
      if (c) sourceIds.add(`${c.publisher}|${c.sourceUrl}`);
    }
    return {
      key: `${f.roundId}|${f.investorId}`,
      roundId: f.roundId,
      startupId: round.startupId,
      investorId: f.investorId,
      role: f.role,
      stage: round.stage,
      date: round.date,
      amountUsd: known ? amt!.value : null,
      amountStatus: amt ? amt.status : null,
      amountDisputed: amt?.status === 'disputed',
      amountCandidates: amt?.candidates ?? [],
      roundParticipants: participantsPerRound.get(f.roundId) ?? 1,
      claimIds,
      sourceCount: sourceIds.size,
      userOverride: f.userOverride || (amt?.userOverride ?? false),
    };
  });
  participations.sort((a, b) => (a.date === b.date ? (a.key < b.key ? -1 : 1) : a.date < b.date ? -1 : 1));
  return { merge, participations, amountFacts, participationFacts, claimsById };
}
