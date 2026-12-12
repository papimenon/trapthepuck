import { describe, expect, it } from 'vitest';
import {
  CORNERS, EPS, InputEvent, JUMP_TICKS, ROUND_TICKS, SimState, TAP_TICKS, TRAP_R, Vec, createSim, dist,
  edgeClearance, freeDirections, replayRound, rngNext, snapshot, stepSim,
} from '../src/sim';

const ev = (seat: number, kind: InputEvent['kind'], tick = 0): InputEvent => ({ tick, seat, kind });
const run = (s: SimState, n: number, events: InputEvent[] = []): void => { for (let i = 0; i < n; i++) stepSim(s, events); };
/** Put the trap somewhere and make every link a taut rope/bar (slack given) at that position. */
function setup(s: SimState, trap: Vec, modes: ('rope' | 'bar')[], slack = [0, 0, 0]): void {
  s.trap = { ...trap };
  s.links.forEach((l, i) => { l.mode = modes[i]; l.L = dist(trap, CORNERS[i]) + (modes[i] === 'rope' ? slack[i] : -slack[i]); });
}
const holdTicks = TAP_TICKS + 30;

describe('init', () => {
  it('starts at centroid with rope links and 20u slack', () => {
    const s = createSim({ seed: 1, level: 'standard' });
    expect(s.trap).toEqual({ x: 0, y: 0 });
    for (let i = 0; i < 3; i++) {
      expect(s.links[i].mode).toBe('rope');
      expect(s.links[i].L - dist(s.trap, CORNERS[i])).toBeCloseTo(20, 9);
    }
  });
  it('places the puck >=60u from edges and >=100u from the trap for many seeds', () => {
    for (let seed = 1; seed < 300; seed++) {
      const s = createSim({ seed, level: 'easy' });
      expect(edgeClearance(s.puck)).toBeGreaterThanOrEqual(60);
      expect(dist(s.puck, s.trap)).toBeGreaterThanOrEqual(100);
    }
  });
  it('triangle has side 600 with seats top, bottom-right, bottom-left', () => {
    expect(dist(CORNERS[0], CORNERS[1])).toBeCloseTo(600, 6);
    expect(dist(CORNERS[1], CORNERS[2])).toBeCloseTo(600, 6);
    expect(CORNERS[0].y).toBeLessThan(0);
    expect(CORNERS[1].x).toBeGreaterThan(0);
    expect(CORNERS[2].x).toBeLessThan(0);
  });
});

describe('rope behaviour', () => {
  it('reeling slack does not move the trap until taut, then pulls it', () => {
    const s = createSim({ seed: 3, level: 'standard' });
    stepSim(s, [ev(1, 'Bd')]);
    run(s, TAP_TICKS + 5); // 20u slack at 40u/s needs 30 ticks
    expect(s.trap).toEqual({ x: 0, y: 0 });
    run(s, 120);
    expect(s.trap.x).toBeGreaterThan(5);
    expect(dist(s.trap, CORNERS[1])).toBeLessThanOrEqual(s.links[1].L + EPS);
  });
  it('caps distance: |T-P| <= L whenever a rope is pulled by another link', () => {
    const s = createSim({ seed: 3, level: 'easy' });
    setup(s, { x: 0, y: 0 }, ['rope', 'bar', 'rope'], [0, 0, 30]);
    stepSim(s, [ev(1, 'Bd')]);
    run(s, 400);
    for (const i of [0, 2]) expect(dist(s.trap, CORNERS[i])).toBeLessThanOrEqual(s.links[i].L + EPS);
  });
  it('reel speed is 40u/s', () => {
    const s = createSim({ seed: 3, level: 'standard' });
    s.links[0].L = 500; // lots of slack
    stepSim(s, [ev(0, 'Bd')]);
    run(s, 59);
    expect(500 - s.links[0].L).toBeCloseTo(40, 3); // a 1 s hold is 40u: the first 9 ticks are applied retroactively
  });
  it('a hold shorter than the tap threshold is only a 3u nudge', () => {
    const s = createSim({ seed: 3, level: 'standard' });
    s.links[0].L = 500;
    stepSim(s, [ev(0, 'Bd')]);
    run(s, 3);
    stepSim(s, [ev(0, 'Bu')]);
    expect(500 - s.links[0].L).toBeCloseTo(3, 6);
  });
});

describe('bar behaviour', () => {
  it('extending a bar pushes the trap away from the corner and keeps contact', () => {
    const s = createSim({ seed: 4, level: 'standard' });
    stepSim(s, [ev(2, 'A')]); // Player3 -> bar at current distance
    expect(s.links[2].mode).toBe('bar');
    expect(s.trap).toEqual({ x: 0, y: 0 });
    stepSim(s, [ev(2, 'Bd')]);
    const d0 = dist(s.trap, CORNERS[2]);
    run(s, 90);
    expect(dist(s.trap, CORNERS[2])).toBeGreaterThan(d0 + 10);
    expect(dist(s.trap, CORNERS[2])).toBeGreaterThanOrEqual(s.links[2].L - EPS);
  });
  it('is a floor: trap cannot be pulled closer than L, and bars slide out when pulled away', () => {
    const s = createSim({ seed: 4, level: 'easy' });
    setup(s, { x: 0, y: 0 }, ['rope', 'bar', 'rope'], [0, 0, 0]);
    const L1 = s.links[1].L;
    stepSim(s, [ev(0, 'Bd')]); // reel Player1 rope: trap wants to go up, away from the bar's corner -> bar slides out
    run(s, 120);
    expect(s.trap.y).toBeLessThan(0);
    expect(s.links[1].L).toBeGreaterThan(L1);
    expect(dist(s.trap, CORNERS[1])).toBeGreaterThanOrEqual(s.links[1].L - EPS);
    expect(s.links[1].L).toBeCloseTo(dist(s.trap, CORNERS[1]), 6);
  });
  it('toggle A keeps the trap fixed and L equals current distance in either direction', () => {
    const s = createSim({ seed: 5, level: 'hard' });
    stepSim(s, [ev(0, 'A')]);
    expect(s.links[0].L).toBeCloseTo(dist(s.trap, CORNERS[0]), 9);
    stepSim(s, [ev(0, 'A')]);
    expect(s.links[0].mode).toBe('rope');
    expect(s.links[0].L).toBeCloseTo(dist(s.trap, CORNERS[0]), 9);
    expect(s.trap).toEqual({ x: 0, y: 0 });
  });
  it('A is never locked by the drive lock', () => {
    const s = createSim({ seed: 5, level: 'standard' });
    stepSim(s, [ev(0, 'Bd')]);
    stepSim(s, [ev(1, 'A')]);
    expect(s.links[1].mode).toBe('bar');
  });
});

describe('walls', () => {
  it('keeps the trap >=18u inside every edge under pushes', () => {
    const s = createSim({ seed: 6, level: 'easy' });
    for (const i of [0, 1, 2]) stepSim(s, [ev(i, 'A')]);
    for (const i of [0, 1, 2]) stepSim(s, [ev(i, 'Bd')]);
    run(s, 1200);
    expect(edgeClearance(s.trap)).toBeGreaterThanOrEqual(TRAP_R - EPS);
  });
});

describe('six-wedge lock', () => {
  const dirsAt = (modes: ('rope' | 'bar')[]) => {
    const s = createSim({ seed: 1, level: 'easy' });
    setup(s, { x: 20, y: -10 }, modes);
    return { s, free: freeDirections(s, 720) };
  };
  it('three taut ropes (or three bars) around the trap lock it in every direction', () => {
    expect(dirsAt(['rope', 'rope', 'rope']).free).toHaveLength(0);
    expect(dirsAt(['bar', 'bar', 'bar']).free).toHaveLength(0);
  });
  it('the three constraint lines cut the plane into six wedges; mixed sets leave exactly some wedges free', () => {
    // Each taut link contributes one line through the trap; 3 lines -> 6 wedges.
    const T = { x: 20, y: -10 };
    const angles = CORNERS.map((c) => Math.atan2(T.y - c.y, T.x - c.x) + Math.PI / 2).flatMap((a) => [a, a + Math.PI]);
    const norm = angles.map((a) => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)).sort((a, b) => a - b);
    expect(norm).toHaveLength(6);
    const mids = norm.map((a, i) => { const b = i === 5 ? norm[0] + 2 * Math.PI : norm[i + 1]; return (a + b) / 2; });
    const modesList: ('rope' | 'bar')[][] = [];
    for (let m = 0; m < 8; m++) modesList.push([0, 1, 2].map((i) => ((m >> i) & 1 ? 'bar' : 'rope')));
    for (const modes of modesList) {
      const s = createSim({ seed: 1, level: 'easy' });
      setup(s, T, modes);
      const freeWedges = mids.filter((a) => {
        const v = { x: Math.cos(a), y: Math.sin(a) };
        return freeDirections(s, 1).length >= 0 && [0, 1, 2].every((i) => {
          const d = dist(T, CORNERS[i]);
          const dot = (v.x * (T.x - CORNERS[i].x) + v.y * (T.y - CORNERS[i].y)) / d;
          return modes[i] === 'rope' ? dot <= 0 : dot >= 0;
        });
      }).length;
      const free = freeDirections(s, 720).length;
      if (modes.every((m) => m === 'rope') || modes.every((m) => m === 'bar')) { expect(freeWedges).toBe(0); expect(free).toBe(0); }
      else { expect(freeWedges).toBeGreaterThan(0); expect(free).toBeGreaterThan(0); }
    }
  });
  it('a locked trap does not move when any link is worked', () => {
    for (const modes of [['rope', 'rope', 'rope'], ['bar', 'bar', 'bar']] as ('rope' | 'bar')[][]) {
      for (const seat of [0, 1, 2]) {
        const s = createSim({ seed: 1, level: 'easy' });
        setup(s, { x: 20, y: -10 }, modes);
        const before = { ...s.trap }, L = s.links.map((l) => l.L);
        stepSim(s, [ev(seat, 'Bd')]);
        run(s, 60);
        expect(s.trap.x).toBeCloseTo(before.x, 6);
        expect(s.trap.y).toBeCloseTo(before.y, 6);
        expect(s.links.map((l) => l.L)).toEqual(L);
      }
    }
  });
});

describe('strain undo', () => {
  it('undoes the blocked B change, marks strain 300ms, reports blockers', () => {
    const s = createSim({ seed: 7, level: 'standard' });
    setup(s, { x: 0, y: 0 }, ['rope', 'rope', 'rope']);
    const L0 = s.links[0].L;
    stepSim(s, [ev(0, 'Bd')]);
    run(s, TAP_TICKS + 2);
    expect(s.links[0].L).toBe(L0);
    expect(s.trap).toEqual({ x: 0, y: 0 });
    const snap = snapshot(s);
    expect(snap.links[0].strain).toBe(true);
    expect(snap.links[0].blockers.sort()).toEqual([1, 2]);
    expect(snap.links[1].strain).toBe(false);
    run(s, 0);
    s.working = [false, false, false];
    // release; strain expires after 18 ticks
    stepSim(s, [ev(0, 'Bu')]);
    run(s, 20);
    expect(snapshot(s).links[0].strain).toBe(false);
  });
  it('rotates which seat is undone when two simultaneous changes conflict', () => {
    // two bars pushing in opposite directions toward each other's room with one rope almost taut
    const applied = new Set<string>();
    for (let t = 0; t < 3; t++) {
      const s = createSim({ seed: 8, level: 'easy' });
      setup(s, { x: 0, y: 0 }, ['rope', 'rope', 'rope'], [0.5, 0.35, 0.35]);
      s.tick = 600 + t; // tick%3 decides who is undone first
      for (const i of [1, 2]) { s.bHeld[i] = true; s.bSince[i] = s.tick - 1000; } // already past the tap threshold
      const L = s.links.map((l) => l.L);
      run(s, 1); // one ordinary continuous tick
      const changed = [1, 2].filter((i) => s.links[i].L < L[i] - 1e-9);
      applied.add(changed.join(','));
    }
    expect(applied.size).toBeGreaterThan(1);
  });
  it('never leaves a limit broken by more than 0.02u (fuzz)', () => {
    for (const level of ['easy', 'standard', 'hard'] as const) {
      const s = createSim({ seed: 99, level });
      const r = { rng: 12345 };
      for (let t = 0; t < 6000 && s.status === 'playing'; t++) {
        const evs: InputEvent[] = [];
        if (rngNext(r) < 0.06) evs.push(ev(Math.floor(rngNext(r) * 3), 'A'));
        if (rngNext(r) < 0.05) evs.push(ev(Math.floor(rngNext(r) * 3), 'Bd'));
        if (rngNext(r) < 0.05) evs.push(ev(Math.floor(rngNext(r) * 3), 'Bu'));
        stepSim(s, evs);
        for (let i = 0; i < 3; i++) {
          const d = dist(s.trap, CORNERS[i]);
          if (s.links[i].mode === 'rope') expect(d).toBeLessThanOrEqual(s.links[i].L + EPS);
          else expect(d).toBeGreaterThanOrEqual(s.links[i].L - EPS);
        }
        expect(edgeClearance(s.trap)).toBeGreaterThanOrEqual(TRAP_R - EPS);
      }
    }
  });
});

describe('drive lock', () => {
  it('first to press B takes the lock; others cannot work their link until it is freed', () => {
    const s = createSim({ seed: 9, level: 'standard' });
    s.links[0].L = 400; s.links[1].L = 400;
    stepSim(s, [ev(0, 'Bd')]);
    stepSim(s, [ev(1, 'Bd')]);
    expect(s.driver).toBe(0);
    run(s, holdTicks);
    expect(s.links[0].L).toBeLessThan(400);
    expect(s.links[1].L).toBe(400);
    stepSim(s, [ev(0, 'Bu')]);
    expect(s.driver).toBe(-1);
    run(s, holdTicks);
    expect(s.links[1].L).toBe(400); // seat 1 kept holding but never got the lock: must re-press
    stepSim(s, [ev(1, 'Bu')]);
    stepSim(s, [ev(1, 'Bd')]);
    expect(s.driver).toBe(1);
  });
  it('same-tick tie goes to the seat that drove least recently', () => {
    const s = createSim({ seed: 9, level: 'standard' });
    // seat 0 drives, then seat 1; seat 2 never has -> seat 2 should win a 3-way tie, then seat 0 vs 1 -> 0
    stepSim(s, [ev(0, 'Bd')]); run(s, 3); stepSim(s, [ev(0, 'Bu')]);
    stepSim(s, [ev(1, 'Bd')]); run(s, 3); stepSim(s, [ev(1, 'Bu')]);
    stepSim(s, [ev(0, 'Bd'), ev(1, 'Bd'), ev(2, 'Bd')]);
    expect(s.driver).toBe(2);
    stepSim(s, [ev(2, 'Bu')]);
    stepSim(s, [ev(0, 'Bu'), ev(1, 'Bu')]);
    stepSim(s, [ev(1, 'Bd'), ev(0, 'Bd')]);
    expect(s.driver).toBe(0);
  });
  it('a tap holds the lock only for the tap and nudges 3u', () => {
    const s = createSim({ seed: 9, level: 'standard' });
    s.links[2].L = 400;
    stepSim(s, [ev(2, 'Bd')]);
    run(s, 3);
    expect(s.driver).toBe(2);
    stepSim(s, [ev(2, 'Bu')]);
    expect(s.driver).toBe(-1);
    expect(s.links[2].L).toBeCloseTo(397, 9);
    run(s, 30);
    expect(s.links[2].L).toBeCloseTo(397, 9);
  });
  it('a non-driver tap does nothing', () => {
    const s = createSim({ seed: 9, level: 'hard' });
    s.links[1].L = 400;
    stepSim(s, [ev(0, 'Bd')]);
    stepSim(s, [ev(1, 'Bd')]); run(s, 2); stepSim(s, [ev(1, 'Bu')]);
    expect(s.links[1].L).toBe(400);
  });
  it('easy: everybody can drive at once', () => {
    const s = createSim({ seed: 9, level: 'easy' });
    s.links.forEach((l) => (l.L = 400));
    stepSim(s, [ev(0, 'Bd'), ev(1, 'Bd'), ev(2, 'Bd')]);
    run(s, holdTicks);
    s.links.forEach((l) => expect(l.L).toBeLessThan(400));
    expect(s.driver).toBe(-1);
  });
});

describe('capture and puck', () => {
  it('holds 1.0s within 6u to win; slipping out resets', () => {
    const s = createSim({ seed: 10, level: 'standard' });
    s.puck = { x: 3, y: 0 };
    run(s, 59);
    expect(s.status).toBe('playing');
    expect(snapshot(s).capture).toBeCloseTo(59 / 60, 6);
    stepSim(s, []);
    expect(s.status).toBe('won');
    expect(s.endTick).toBe(60);

    const t = createSim({ seed: 10, level: 'standard' });
    t.puck = { x: 3, y: 0 };
    run(t, 40);
    t.puck = { x: 30, y: 0 };
    stepSim(t, []);
    expect(t.capture).toBe(0);
    t.puck = { x: 6, y: 0 };
    run(t, 59);
    expect(t.status).toBe('playing');
    stepSim(t, []);
    expect(t.status).toBe('won');
  });
  it('7u away never captures', () => {
    const s = createSim({ seed: 10, level: 'easy' });
    s.puck = { x: 7, y: 0 };
    run(s, 200);
    expect(s.capture).toBe(0);
  });
  it('times out after 3 minutes', () => {
    const s = createSim({ seed: 11, level: 'easy' });
    run(s, ROUND_TICKS - 1);
    expect(s.status).toBe('playing');
    stepSim(s, []);
    expect(s.status).toBe('timeout');
  });
  it('standard/easy puck never moves', () => {
    const s = createSim({ seed: 12, level: 'standard' });
    const p = { ...s.puck };
    run(s, JUMP_TICKS * 2);
    expect(s.puck).toEqual(p);
  });
  it('hard: puck jumps every 30s to >=100u from the trap, and waits during a capture hold', () => {
    const s = createSim({ seed: 12, level: 'hard' });
    const p = { ...s.puck };
    run(s, JUMP_TICKS - 1);
    expect(s.puck).toEqual(p);
    stepSim(s, []);
    expect(s.puck).not.toEqual(p);
    expect(dist(s.puck, s.trap)).toBeGreaterThanOrEqual(100);
    expect(edgeClearance(s.puck)).toBeGreaterThanOrEqual(60);
    expect(snapshot(s).jumpInMs).toBe(30000);

    const h = createSim({ seed: 13, level: 'hard' });
    run(h, JUMP_TICKS - 20);
    h.puck = { x: 0, y: 0 };
    run(h, 19); // capture 19 ticks
    stepSim(h, []); // tick == jumpAt but holding -> waits
    expect(h.puck).toEqual({ x: 0, y: 0 });
    expect(h.capture).toBeGreaterThan(0);
    run(h, 45); // finishes the hold
    expect(h.status).toBe('won');
  });
});

describe('determinism and replay', () => {
  function randomLog(seed: number, level: 'easy' | 'standard' | 'hard', ticks: number): InputEvent[] {
    const r = { rng: seed };
    const log: InputEvent[] = [];
    for (let t = 0; t < ticks; t++) {
      if (rngNext(r) < 0.03) log.push(ev(Math.floor(rngNext(r) * 3), 'A', t));
      if (rngNext(r) < 0.03) log.push(ev(Math.floor(rngNext(r) * 3), 'Bd', t));
      if (rngNext(r) < 0.03) log.push(ev(Math.floor(rngNext(r) * 3), 'Bu', t));
    }
    return log;
  }
  it('same seed + inputs => identical state; replay (through JSON) matches the live run', () => {
    for (const level of ['easy', 'standard', 'hard'] as const) {
      const ticks = 4000;
      const log = randomLog(777, level, ticks);
      const live = createSim({ seed: 4242, level });
      for (let t = 0; t < ticks && live.status === 'playing'; t++) stepSim(live, log.filter((e) => e.tick === t));
      const rl = JSON.parse(JSON.stringify({ round: 1, seed: 4242, level, events: log, ticks: live.tick, result: 'timeout' }));
      const re = replayRound(rl);
      expect(re).toEqual(live);
    }
  });
  it('different seeds give different pucks', () => {
    expect(createSim({ seed: 1, level: 'easy' }).puck).not.toEqual(createSim({ seed: 2, level: 'easy' }).puck);
  });
});

describe('A and bar limits near corners', () => {
  it('bars keep contact when pinned near a corner (distance beyond MAX_L)', () => {
    const s = createSim({ seed: 5, level: 'easy' });
    // Player2 and Player3 are bars at the centroid; seat 1 reels Player1 in to the 40 floor.
    const base = dist(s.trap, CORNERS[0]);
    s.links[1].mode = 'bar'; s.links[1].L = dist(s.trap, CORNERS[1]);
    s.links[2].mode = 'bar'; s.links[2].L = dist(s.trap, CORNERS[2]);
    s.links[0].L = base;
    s.bHeld[0] = true; s.bSince[0] = -1000;
    for (let i = 0; i < 60 * 20; i++) stepSim(s, []);
    for (const i of [1, 2]) {
      const d = dist(s.trap, CORNERS[i]);
      expect(snapshot(s).links[i].contact).toBe(true);
      expect(Math.abs(d - s.links[i].L)).toBeLessThanOrEqual(0.05);
    }
  });
  it('A toggles at any distance, including beyond MAX_L or inside MIN_L, and never moves the trap', () => {
    const s = createSim({ seed: 5, level: 'easy' });
    for (const pos of [{ x: 0, y: -CORNERS[0].y * 0.99 + 0 }, { x: 0, y: CORNERS[0].y + 36 }]) {
      s.trap = { ...pos };
      const before = { ...s.trap };
      for (let i = 0; i < 3; i++) {
        const mode = s.links[i].mode;
        stepSim(s, [ev(i, 'A')]);
        expect(s.links[i].mode).not.toBe(mode);
        expect(s.links[i].L).toBeCloseTo(dist(s.trap, CORNERS[i]), 9);
      }
      expect(s.trap).toEqual(before);
    }
  });
  it('B never yanks a link that A left outside [40, 560]', () => {
    const s = createSim({ seed: 5, level: 'easy' });
    s.trap = { x: 0, y: CORNERS[0].y + 36 }; // 36u from Player1
    stepSim(s, [ev(0, 'A')]); // bar, L = 36
    const L0 = s.links[0].L;
    expect(L0).toBeLessThan(40);
    run(s, 1, [ev(0, 'Bd')]);
    run(s, 30);
    expect(s.links[0].L).toBeGreaterThanOrEqual(L0 - 1e-9);
  });
});

describe('B transitions are sequential within a tick', () => {
  it('(Bu, Bd, Bu) in one tick ends released and frees the lock', () => {
    const s = createSim({ seed: 2, level: 'standard' });
    stepSim(s, [ev(0, 'Bd')]);
    expect(s.driver).toBe(0);
    stepSim(s, [ev(0, 'Bu'), ev(0, 'Bd'), ev(0, 'Bu')]);
    expect(s.bHeld[0]).toBe(false);
    expect(s.driver).toBe(-1);
    stepSim(s, [ev(1, 'Bd')]);
    expect(s.driver).toBe(1);
  });
  it('(Bd, Bu) from released is a tap nudge for the free-lock seat', () => {
    const s = createSim({ seed: 2, level: 'standard' });
    s.links[0].L = 500;
    stepSim(s, [ev(0, 'Bd'), ev(0, 'Bu')]);
    expect(s.bHeld[0]).toBe(false);
    expect(s.driver).toBe(-1);
    expect(500 - s.links[0].L).toBeCloseTo(3, 6);
  });
});
