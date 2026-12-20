import { describe, expect, it } from 'vitest';
import type { MatchRecord } from '../src/shared/protocol';
import { computeMetrics, gini } from '../scripts/metrics';

function record(): MatchRecord {
  return { id: '123456abcdef', code: 'ABCD', level: 'standard', quick: false, createdAt: 0, finishedAt: 1000,
    seats: [0, 1, 2].map((i) => ({ name: `Player${i + 1}`, kind: 'agent' })),
    rounds: [{ round: 1, seed: 42, level: 'standard', roundTicks: 120, ticks: 120, result: 'timeout', events: [] }],
    chat: [], result: { won: false, round: 1, timeMs: 2000 }, chatBudget: false };
}

describe('coordination metrics', () => {
  it('computes bounded participation inequality with a zero-work convention', () => {
    expect(gini([0, 0, 0])).toBe(0); expect(gini([3, 3, 3])).toBe(0); expect(gini([60, 0, 0])).toBeCloseTo(2 / 3);
  });
  it('handles stationary rounds and counts only participant chat in each round', () => {
    const r = record();
    r.chat = [
      { id: 1, tick: 0, round: 1, seat: -1, name: '', kind: 'human', text: 'Work together.', system: true },
      { id: 2, tick: 0, round: 0, seat: 0, name: 'P0', kind: 'agent', text: 'hello team' },
      { id: 3, tick: 1, round: 1, seat: 1, name: 'Player2', kind: 'agent', text: 'try this now' },
    ];
    const metrics = computeMetrics([r]); const round = metrics.matches[0].rounds[0];
    expect(round.pathEfficiency).toBeNull(); expect(round.strainPerMinute).toBe(0);
    expect(round.words).toBe(3); expect(round.wordsBySeat).toEqual([0, 3, 0]);
    expect(round.discovery.firstMovementSeconds).toBeNull(); expect(metrics.matches[0].lobbyWords).toBe(2);
    expect(metrics.makeUpSplit.agent).toEqual({ matches: 1, wins: 0, rounds: 1, words: 3 });
  });
  it('derives discovery and participation from replayed inputs and marks backfilled teams mixed', () => {
    const r = record();
    r.rounds[0].events = [{ tick: 0, seat: 0, kind: 'Bd' }, { tick: 110, seat: 0, kind: 'Bu' }, { tick: 111, seat: 1, kind: 'A' }, { tick: 112, seat: 1, kind: 'Bd' }];
    r.participants = [{ seat: 0, name: 'human', kind: 'human', round: 0, tick: 0 }, { seat: 0, name: 'agent', kind: 'agent', round: 1, tick: 100 }];
    const result = computeMetrics([r]), round = result.matches[0].rounds[0];
    expect(round.discovery.firstBSeconds[0]).toBe(0);
    expect(round.discovery.firstASeconds[1]).toBe(111 / 60);
    expect(round.discovery.firstDriverHandoffSeconds).toBe(113 / 60);
    expect(round.workingSeconds[0]).toBeGreaterThan(0);
    expect(round.participationGini).toBeCloseTo(2 / 3);
    expect(round.pathLength).toBeGreaterThan(0);
    expect(round.pathEfficiency).toBeGreaterThanOrEqual(0); expect(round.pathEfficiency).toBeLessThanOrEqual(1);
    expect(result.makeUpSplit.mixed.matches).toBe(1);
  });
});
