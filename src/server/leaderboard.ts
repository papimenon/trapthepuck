import type { MatchRecord, ParticipantKind } from '../shared/protocol';
import type { Level } from '../sim';

export type TeamKind = 'human' | 'agent' | 'mixed';
export interface LeaderboardEntry {
  team: string; seats: { name: string; kind: ParticipantKind }[]; kind: TeamKind;
  matches: number; wins: number; winRate: number; avgCaptureMs: number | null;
}
export function roster(record: MatchRecord): { name: string; kind: ParticipantKind }[] {
  if (!record.participants?.length) return record.seats;
  // Include replaced players as well as their AI replacements, once per identity per seat.
  const members = new Map<string, { name: string; kind: ParticipantKind }>();
  for (const p of record.participants) members.set(JSON.stringify([p.seat, p.name, p.kind]), { name: p.name, kind: p.kind });
  return [...members.values()];
}
export function teamKind(record: MatchRecord): TeamKind {
  const members = roster(record);
  const humans = members.filter((s) => s.kind === 'human').length;
  return humans === members.length ? 'human' : humans === 0 ? 'agent' : 'mixed';
}
export function leaderboard(records: Iterable<MatchRecord>, kind: TeamKind | 'all' = 'all', difficulty: Level | 'all' = 'all'): LeaderboardEntry[] {
  const groups = new Map<string, LeaderboardEntry & { captureTotal: number }>();
  for (const match of records) {
    if (match.aborted || match.rounds.length === 0 || match.rounds.some((r) => r.result === 'aborted')) continue;
    const makeup = teamKind(match);
    if ((kind !== 'all' && makeup !== kind) || (difficulty !== 'all' && match.level !== difficulty)) continue;
    const seats = roster(match).slice().sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));
    const team = JSON.stringify(seats.map((s) => [s.kind, s.name]));
    const entry = groups.get(team) ?? { team, seats, kind: makeup, matches: 0, wins: 0, winRate: 0, avgCaptureMs: null, captureTotal: 0 };
    entry.matches++;
    if (match.result.won) { entry.wins++; entry.captureTotal += match.result.timeMs; }
    entry.winRate = entry.wins / entry.matches;
    entry.avgCaptureMs = entry.wins ? entry.captureTotal / entry.wins : null;
    groups.set(team, entry);
  }
  return [...groups.values()].filter((e) => e.matches >= 3)
    .sort((a, b) => b.winRate - a.winRate || (a.avgCaptureMs ?? Number.MAX_SAFE_INTEGER) - (b.avgCaptureMs ?? Number.MAX_SAFE_INTEGER) || a.team.localeCompare(b.team))
    .slice(0, 100).map(({ captureTotal: _, ...entry }) => entry);
}
