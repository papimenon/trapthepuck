import type { MatchRecord, ParticipantKind } from '../shared/protocol';
import { LEVELS, type Level } from '../sim';

export type TeamKind = 'human' | 'agent' | 'mixed';
export interface LeaderboardEntry {
  team: string; seats: { name: string; kind: ParticipantKind }[]; kind: TeamKind;
  matches: number; wins: number; winRate: number; avgCaptureMs: number | null; bestCaptureMs: number | null;
}
export const MIN_GAMES = 3;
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
type Group = LeaderboardEntry & { captureTotal: number };
function counted(match: MatchRecord): boolean {
  return !match.aborted && match.rounds.length > 0 && !match.rounds.some((r) => r.result === 'aborted');
}
function aggregate(records: Iterable<MatchRecord>, kind: TeamKind | 'all', difficulty: Level | 'all'): { groups: Group[]; total: number } {
  const groups = new Map<string, Group>();
  let total = 0;
  for (const match of records) {
    if (!counted(match)) continue;
    const makeup = teamKind(match);
    if ((kind !== 'all' && makeup !== kind) || (difficulty !== 'all' && match.level !== difficulty)) continue;
    total++;
    const seats = roster(match).slice().sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));
    const team = JSON.stringify(seats.map((s) => [s.kind, s.name]));
    const entry = groups.get(team) ?? { team, seats, kind: makeup, matches: 0, wins: 0, winRate: 0, avgCaptureMs: null, bestCaptureMs: null, captureTotal: 0 };
    entry.matches++;
    if (match.result.won) {
      entry.wins++; entry.captureTotal += match.result.timeMs;
      entry.bestCaptureMs = entry.bestCaptureMs === null ? match.result.timeMs : Math.min(entry.bestCaptureMs, match.result.timeMs);
    }
    entry.winRate = entry.wins / entry.matches;
    entry.avgCaptureMs = entry.wins ? entry.captureTotal / entry.wins : null;
    groups.set(team, entry);
  }
  return { groups: [...groups.values()], total };
}
const MAX = Number.MAX_SAFE_INTEGER;
function compare(a: LeaderboardEntry, b: LeaderboardEntry): number {
  return b.winRate - a.winRate || (a.avgCaptureMs ?? MAX) - (b.avgCaptureMs ?? MAX) || a.team.localeCompare(b.team);
}
const strip = ({ captureTotal: _, ...entry }: Group): LeaderboardEntry => entry;

/** Ranked teams only (>= MIN_GAMES matches), best first. */
export function leaderboard(records: Iterable<MatchRecord>, kind: TeamKind | 'all' = 'all', difficulty: Level | 'all' = 'all'): LeaderboardEntry[] {
  return aggregate(records, kind, difficulty).groups.filter((e) => e.matches >= MIN_GAMES).sort(compare).slice(0, 100).map(strip);
}

export interface RankedEntry extends LeaderboardEntry { rank: number | null; provisional: boolean }
/** `total` counts every completed game, regardless of filters; `shown` counts those matching the filters. */
export interface Board { total: number; shown: number; minGames: number; rows: RankedEntry[] }
/**
 * Full board: ranked teams first (ties on win rate and mean capture time share a rank), then
 * provisional teams (fewer than MIN_GAMES matches) with rank null.
 */
export function rankedBoard(records: Iterable<MatchRecord>, kind: TeamKind | 'all' = 'all', difficulty: Level | 'all' = 'all', limit = 100): Board {
  const all = [...records];
  const { groups, total: shown } = aggregate(all, kind, difficulty);
  const total = all.filter(counted).length;
  const sorted = groups.sort(compare);
  const ranked = sorted.filter((e) => e.matches >= MIN_GAMES), provisional = sorted.filter((e) => e.matches < MIN_GAMES);
  const rows: RankedEntry[] = [];
  ranked.forEach((e, i) => {
    const prev = rows[i - 1];
    const tied = prev && prev.winRate === e.winRate && prev.avgCaptureMs === e.avgCaptureMs;
    rows.push({ ...strip(e), rank: tied ? prev.rank : i + 1, provisional: false });
  });
  for (const e of provisional) rows.push({ ...strip(e), rank: null, provisional: true });
  return { total, shown, minGames: MIN_GAMES, rows: rows.slice(0, limit) };
}
/** The board for the selected filter plus the leaders at every difficulty level. Leaders are capped at `leaders` rows (default 3): ties at the boundary are cut, in the usual sort order, not expanded. */
export function leaderboardOverview(records: Iterable<MatchRecord>, kind: TeamKind | 'all', difficulty: Level | 'all', leaders = 3) {
  const all = [...records];
  const board = rankedBoard(all, kind, difficulty);
  const levels = Object.fromEntries(LEVELS.map((level) => {
    const b = rankedBoard(all, kind, level);
    return [level, { total: b.shown, leaders: b.rows.filter((r) => !r.provisional).slice(0, leaders) }];
  })) as Record<Level, { total: number; leaders: RankedEntry[] }>;
  return { entries: board.rows.filter((r) => !r.provisional), ...board, levels };
}
