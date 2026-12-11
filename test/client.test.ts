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
