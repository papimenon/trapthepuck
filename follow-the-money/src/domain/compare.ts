import type { Participation } from '../types';

export interface Comparison { shared: string[]; onlyA: string[]; onlyB: string[] }

/** Portfolio comparison of two investors over the given (filtered) participations. Returns startup ids. */
export function compareInvestors(a: string, b: string, parts: Participation[]): Comparison {
  const sa = new Set(parts.filter((p) => p.investorId === a).map((p) => p.startupId));
  const sb = new Set(parts.filter((p) => p.investorId === b).map((p) => p.startupId));
  const shared = [...sa].filter((x) => sb.has(x)).sort();
  return {
    shared,
    onlyA: [...sa].filter((x) => !sb.has(x)).sort(),
    onlyB: [...sb].filter((x) => !sa.has(x)).sort(),
  };
}

/** Co-investors of an investor: other investors sharing at least one round, with the number of shared rounds. */
export function coInvestors(investorId: string, parts: Participation[]): { investorId: string; sharedRounds: number }[] {
  const mine = new Set(parts.filter((p) => p.investorId === investorId).map((p) => p.roundId));
  const counts = new Map<string, number>();
  for (const p of parts) {
    if (p.investorId !== investorId && mine.has(p.roundId)) counts.set(p.investorId, (counts.get(p.investorId) ?? 0) + 1);
  }
  return [...counts.entries()].map(([id, n]) => ({ investorId: id, sharedRounds: n })).sort((x, y) => y.sharedRounds - x.sharedRounds || (x.investorId < y.investorId ? -1 : 1));
}
