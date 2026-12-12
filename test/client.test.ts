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
    expect(closeAction(1008, '').act).toBe('reconnect');
    expect(closeAction(1006, '').reason).toMatch(/1006/);
  });
});
