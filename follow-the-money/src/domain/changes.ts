import type { Participation } from '../types';

export interface ChangeSet {
  newStartups: Set<string>;
  newInvestors: Set<string>;
  /** Pair keys `${investorId}|${startupId}` of edges that did not exist in the previous run. */
  newEdges: Set<string>;
  /** Participation keys (round|investor) that are new. */
  newParticipations: Set<string>;
}

/** "What changed": diff of promoted participations between a previous run and the current one. */
export function diffParticipations(prev: Participation[], cur: Participation[]): ChangeSet {
  const prevStartups = new Set(prev.map((p) => p.startupId));
  const prevInvestors = new Set(prev.map((p) => p.investorId));
  const prevEdges = new Set(prev.map((p) => `${p.investorId}|${p.startupId}`));
  const prevParts = new Set(prev.map((p) => p.key));
  const out: ChangeSet = { newStartups: new Set(), newInvestors: new Set(), newEdges: new Set(), newParticipations: new Set() };
  for (const p of cur) {
    if (!prevStartups.has(p.startupId)) out.newStartups.add(p.startupId);
    if (!prevInvestors.has(p.investorId)) out.newInvestors.add(p.investorId);
    const e = `${p.investorId}|${p.startupId}`;
    if (!prevEdges.has(e)) out.newEdges.add(e);
    if (!prevParts.has(p.key)) out.newParticipations.add(p.key);
  }
  return out;
}
