import { describe, it, expect } from 'vitest';
import { createSim, snapshot, stepSim } from '../src/sim';
import { interpSnap } from '../src/client/render';

describe('client interpolation', () => {
  it('lerps trap and clock between snapshots', () => {
    const s = createSim({ seed: 7, level: 'standard' });
    const a = snapshot(s);
    for (let i = 0; i < 6; i++) stepSim(s, i === 0 ? [{ tick: 0, seat: 0, kind: 'Bd' }] : []);
    const b = snapshot(s);
    const m = interpSnap(a, b, 0.5);
    expect(m.clockMs).toBeCloseTo((a.clockMs + b.clockMs) / 2, 3);
    expect(m.links[0].L).toBeCloseTo((a.links[0].L + b.links[0].L) / 2, 6);
    expect(interpSnap(a, b, 0).trap).toEqual(a.trap);
  });
  it('does not lerp a puck jump', () => {
    const s = createSim({ seed: 7, level: 'hard' });
    const a = snapshot(s); const b = { ...a, puck: { x: a.puck.x + 200, y: a.puck.y } };
    expect(interpSnap(a, b, 0.25).puck).toEqual(a.puck);
  });
});

import { closeAction, exportApi, parseBoot, replayApi, replayPage } from '../src/client/urls';

describe('client URLs', () => {
  it('uses the server routes for replay and export', () => {
    expect(replayApi('ab12')).toBe('/api/replay/ab12');
    expect(exportApi('ab12', 'md')).toBe('/api/export/ab12?format=md');
    expect(exportApi('ab12', 'csv')).toBe('/api/export/ab12?format=csv');
    expect(exportApi('ab12', 'json')).toBe('/api/export/ab12?format=json');
    expect(replayPage('ab12')).toBe('/replay/?id=ab12');
  });
  it('?kind=spectator joins as a spectator, never a seat', () => {
    expect(parseBoot('?kind=spectator&code=ABCD')).toMatchObject({ code: 'ABCD', kind: 'spectator' });
    expect(parseBoot('?code=ABCD&spectate=1').kind).toBe('spectator');
    expect(parseBoot('?kind=agent&code=ABCD').kind).toBe('agent');
    expect(parseBoot('?code=ABCD').kind).toBe('human');
    expect(parseBoot('?code=abc').code).toBeNull();
    expect(parseBoot('?view=text').view).toBe('text');
  });
  it('?name= is parsed and trimmed to 16 chars', () => {
    expect(parseBoot('?name=claude2').name).toBe('claude2');
    expect(parseBoot('?name=' + 'x'.repeat(40)).name).toHaveLength(16);
    expect(parseBoot('?code=ABCD').name).toBeNull();
  });
  it('close codes: 4001/1000 never auto-reconnect, others do, all carry a reason', () => {
    expect(closeAction(4001, 'Seat reconnected')).toMatchObject({ act: 'stop' });
    expect(closeAction(4001, '').reason).toMatch(/another tab/);
    expect(closeAction(1000, 'Match closed')).toEqual({ act: 'stop', reason: 'Match closed' });
    expect(closeAction(1008, '').act).toBe('stop');
    expect(closeAction(1006, '').reason).toMatch(/1006/);
  });
});

import { bounceDelta, playBounces, MAX_BOUNCE_SOUNDS } from '../src/client/bounce';
import { prepareReplayRecord, ReplayRecordError, type MatchRecord } from '../src/shared/protocol';
import { replayRound } from '../src/sim';

describe('bounce sound scheduling', () => {
  it('owes one sound per bounce in the counter delta, capped, never negative', () => {
    expect(bounceDelta(3, 3)).toBe(0);
    expect(bounceDelta(3, 4)).toBe(1);
    expect(bounceDelta(3, 5)).toBe(2); // two bounces inside one snapshot interval
    expect(bounceDelta(0, 50)).toBe(MAX_BOUNCE_SOUNDS);
    expect(bounceDelta(9, 2)).toBe(0); // scrubbed backwards
    expect(bounceDelta(undefined, 2)).toBe(0); expect(bounceDelta(1, undefined)).toBe(0);
  });
  it('plays the first now and staggers the rest', () => {
    let played = 0; const queued: number[] = [];
    playBounces(3, () => played++, 70, (fn, ms) => { queued.push(ms); fn(); });
    expect(played).toBe(3); expect(queued).toEqual([70, 140]);
    played = 0; playBounces(0, () => played++); expect(played).toBe(0);
  });
  it('a high-speed jump across many frames still yields every bounce (up to the cap)', () => {
    const s = createSim({ seed: 4, level: 'hard', roundTicks: 600 * 60 });
    const frames: number[] = [];
    replayRound({ round: 1, seed: 4, level: 'hard', roundTicks: 600 * 60, events: [], ticks: 40 * 60, result: 'timeout' }, (x) => frames.push(x.bounces));
    expect(s.bounces).toBe(0);
    const total = frames[frames.length - 1];
    expect(total).toBeGreaterThan(0);
    expect(bounceDelta(frames[0], frames[frames.length - 1], 1000)).toBe(total);
  });
});

describe('replay file migration', () => {
  const base = (level: string): MatchRecord => ({ id: 'abcdef123456', code: 'ABCD', level: level as 'easy', quick: false, createdAt: 0, finishedAt: 1,
    seats: [0, 1, 2].map(() => ({ name: 'p', kind: 'human' as const })), chat: [], chatBudget: false, result: { won: false, round: 1, timeMs: 1 },
    rounds: [{ round: 1, seed: 42, level: level as 'easy', ticks: 60, events: [], result: 'timeout' }] });
  it('migrates a legacy standard file to easy', () => {
    const r = prepareReplayRecord(base('standard'));
    expect(r).toMatchObject({ level: 'easy', levelScheme: 2, rounds: [{ level: 'easy' }] });
  });
  it('rejects legacy easy/hard with a clear message', () => {
    for (const level of ['easy', 'hard']) expect(() => prepareReplayRecord(base(level))).toThrow(/retired "(easy|hard)" difficulty/);
    try { prepareReplayRecord(base('hard')); } catch (e) { expect(e).toBeInstanceOf(ReplayRecordError); }
  });
  it('keeps current-scheme records untouched and rejects junk', () => {
    const cur = { ...base('standard'), levelScheme: 2 };
    expect(prepareReplayRecord(cur)).toBe(cur);
    expect(() => prepareReplayRecord(null)).toThrow(ReplayRecordError);
    expect(() => prepareReplayRecord({ level: 'easy' })).toThrow(ReplayRecordError);
  });
});
