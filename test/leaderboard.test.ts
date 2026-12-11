import { describe, expect, it } from 'vitest';
import type { MatchRecord, ParticipantKind } from '../src/shared/protocol';
import { leaderboard, teamKind } from '../src/server/leaderboard';

function match(team: string, won = true, timeMs = 1000, kind: ParticipantKind = 'human'): MatchRecord {
  return { id: 'abcdefabcdef', code: 'ABCD', level: 'standard', quick: false, createdAt: 0, finishedAt: 1000,
    seats: [0, 1, 2].map((seat) => ({ name: `${team}${seat}`, kind })),
    rounds: [{ round: 1, seed: 42, level: 'standard', ticks: 60, events: [], result: won ? 'won' : 'timeout' }],
    chat: [], result: { won, round: 1, timeMs }, chatBudget: false };
}

describe('leaderboard', () => {
  it('requires three completed matches and ignores aborted matches', () => {
    const records = [match('A'), match('A'), { ...match('A'), aborted: true }];
    expect(leaderboard(records)).toEqual([]);
    records.push(match('A'));
    expect(leaderboard(records)[0]).toMatchObject({ matches: 3, wins: 3, winRate: 1, avgCaptureMs: 1000 });
  });
  it('ranks by win rate, then mean capture time; losses do not enter the capture mean', () => {
    const records = [match('A', true, 1000), match('A', true, 3000), match('A', false, 180000),
      match('B', true, 500), match('B', true, 500), match('B', false),
      match('C', true, 4000), match('C', true, 4000), match('C', true, 4000)];
    const result = leaderboard(records);
    expect(result.map((e) => e.seats[0].name)).toEqual(['C0', 'B0', 'A0']);
    expect(result[2].avgCaptureMs).toBe(2000);
    expect(result[2].winRate).toBe(2 / 3);
  });
  it('filters difficulty and make-up before applying the minimum match count', () => {
    const records = [match('A'), match('A'), { ...match('A'), level: 'easy' as const },
      ...Array.from({ length: 3 }, () => match('B', true, 1000, 'agent'))];
    expect(leaderboard(records, 'human')).toHaveLength(1);
    expect(leaderboard(records, 'human', 'standard')).toHaveLength(0);
    expect(leaderboard(records, 'agent', 'standard')).toHaveLength(1);
    expect(leaderboard(records, 'mixed')).toHaveLength(0);
  });
  it('counts AI backfills in the make-up, and treats declared and automated agents as agents', () => {
    const record = match('A');
    record.participants = record.seats.map((s, seat) => ({ ...s, seat, round: 0, tick: 0 }));
    record.participants.push({ name: 'House AI', kind: 'ai', seat: 0, round: 1, tick: 600 });
    expect(teamKind(record)).toBe('mixed');
    expect(teamKind(match('B', true, 1000, 'auto'))).toBe('agent');
    expect(leaderboard([record, record, record], 'mixed')[0].seats).toHaveLength(4);
  });
  it('groups the same team across seat order, and returns null capture time for no wins', () => {
    const record = match('A', false), reordered = { ...record, seats: [...record.seats].reverse() };
    expect(leaderboard([record, record, reordered])[0]).toMatchObject({ matches: 3, winRate: 0, avgCaptureMs: null });
  });
});
