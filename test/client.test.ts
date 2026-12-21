import { describe, it, expect, vi } from 'vitest';
import { createSim, snapshot, stepSim } from '../src/sim';
import { createCelebration, launchConfetti, CONFETTI_PIECES, CONFETTI_MAX_MS } from '../src/client/confetti';
import { runTimeoutSequence } from '../src/client/timeout';
import { borderColor, interpSnap } from '../src/client/render';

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

import { closeAction, exportApi, lobbyPage, parseBoot, replayApi, replayPage } from '../src/client/urls';

describe('client URLs', () => {
  it('uses the server routes for replay and export', () => {
    expect(replayApi('ab12')).toBe('/api/replay/ab12');
    expect(exportApi('ab12', 'md')).toBe('/api/export/ab12?format=md');
    expect(exportApi('ab12', 'csv')).toBe('/api/export/ab12?format=csv');
    expect(exportApi('ab12', 'json')).toBe('/api/export/ab12?format=json');
    expect(replayPage('ab12')).toBe('/replay/?id=ab12');
    expect(lobbyPage).toBe('/');
    expect(parseBoot(lobbyPage.slice(1)).code).toBeNull();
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
    expect(r).toMatchObject({ level: 'easy', levelScheme: 3, rounds: [{ level: 'easy' }] });
  });
  it('opens scheme-2 standard files by pinning their 10 s interval', () => {
    const r = prepareReplayRecord({ ...base('standard'), levelScheme: 2 });
    expect(r).toMatchObject({ level: 'standard', levelScheme: 3, rounds: [{ jumpTicks: 600 }] });
  });
  it('rejects legacy easy/hard with a clear message', () => {
    for (const level of ['easy', 'hard']) expect(() => prepareReplayRecord(base(level))).toThrow(/retired "(easy|hard)" difficulty/);
    try { prepareReplayRecord(base('hard')); } catch (e) { expect(e).toBeInstanceOf(ReplayRecordError); }
  });
  it('keeps current-scheme records untouched and rejects junk', () => {
    const cur = { ...base('standard'), levelScheme: 3 };
    expect(prepareReplayRecord(cur)).toBe(cur);
    expect(() => prepareReplayRecord(null)).toThrow(ReplayRecordError);
    expect(() => prepareReplayRecord({ level: 'easy' })).toThrow(ReplayRecordError);
  });
});

describe('triangle border by time left', () => {
  const base = { ...snapshot(createSim({ seed: 1, level: 'standard' })), tick: 10, status: 'playing' as const };
  it('is dim, then orange at 30s, then pulsing red at 10s', () => {
    expect(borderColor({ ...base, clockMs: 31_000 }, 0)).toBe('#2A3140');
    expect(borderColor({ ...base, clockMs: 30_000 }, 0)).toBe('#FF8A3D');
    expect(borderColor({ ...base, clockMs: 10_500 }, 0)).toBe('#FF8A3D');
    const reds = new Set([0, 125, 250, 375].map((ms) => borderColor({ ...base, clockMs: 10_000 }, ms)));
    expect(reds.size).toBeGreaterThan(1);
    for (const c of reds) expect(c).toMatch(/^rgba\(255,59,59,/);
  });
  it('stays dim before the round starts or after it ends', () => {
    expect(borderColor(null, 0)).toBe('#2A3140');
    expect(borderColor({ ...base, tick: 0, clockMs: 0 }, 0)).toBe('#2A3140');
    expect(borderColor({ ...base, status: 'timeout', clockMs: 0 }, 0)).toBe('#2A3140');
  });
});

describe('timeout sequence', () => {
  const setup = (next: boolean) => {
    vi.useFakeTimers(); const log: string[] = [];
    const cancel = runTimeoutSequence(next, { timedOut: () => log.push('timed'), count: (n) => log.push(String(n)) });
    return { log, cancel };
  };
  it('shows Timed out alone for 2s, then 3-2-1', () => {
    const { log } = setup(true);
    expect(log).toEqual(['timed']);
    vi.advanceTimersByTime(1999); expect(log).toEqual(['timed']);
    vi.advanceTimersByTime(1); expect(log).toEqual(['timed', '3']);
    vi.advanceTimersByTime(1000); vi.advanceTimersByTime(1000);
    expect(log).toEqual(['timed', '3', '2', '1']);
    vi.useRealTimers();
  });
  it('final round shows only Timed out', () => {
    const { log } = setup(false);
    vi.advanceTimersByTime(10_000); expect(log).toEqual(['timed']);
    vi.useRealTimers();
  });
  it('cancel (round/matchend dismissal) stops pending countdown steps', () => {
    const { log, cancel } = setup(true);
    vi.advanceTimersByTime(2500); cancel(); vi.advanceTimersByTime(10_000);
    expect(log).toEqual(['timed', '3']);
    vi.useRealTimers();
  });
});

import { readFileSync } from 'node:fs';
describe('start screen markup', () => {
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const start = html.slice(html.indexOf('id="start-screen"'), html.indexOf('id="code-screen"'));
  const code = html.slice(html.indexOf('id="code-screen"'), html.indexOf('id="game"'));
  it('has one row of Host, Play, Join, Watch with Host primary', () => {
    const row = start.slice(start.indexOf('id="start-buttons"'));
    const buttons = [...row.slice(0, row.indexOf('</div>')).matchAll(/<button id="([\w-]+)"([^>]*)>([^<]*)<\/button>/g)];
    expect(buttons.map((b) => b[3])).toEqual(['Host', 'Play', 'Join', 'Watch']);
    expect(buttons.filter((b) => b[2].includes('primary')).map((b) => b[3])).toEqual(['Host']);
  });
  it('keeps the code input off the start screen, on the code screen with back + submit', () => {
    expect(start).not.toContain('id="code"');
    expect(code).toContain('id="code"');
    expect(code).toContain('id="code-back"');
    expect(code).toContain('id="code-go"');
  });
});

describe('confetti', () => {
  const fake = (reduced: boolean) => {
    const timers: { fn: () => void; ms: number; live: boolean }[] = [];
    const mk = () => ({ className: '', style: { setProperty: () => {} }, kids: [] as unknown[], removed: false,
      setAttribute() {}, append(...n: unknown[]) { this.kids.push(...n); }, remove() { this.removed = true; } });
    const mounted: ReturnType<typeof mk>[] = [];
    const deps = { create: mk, mount: (l: any) => mounted.push(l), reducedMotion: () => reduced, random: () => 0.5,
      setTimeout: (fn: () => void, ms: number) => { const t = { fn, ms, live: true }; timers.push(t); return t; },
      clearTimeout: (h: any) => { h.live = false; } };
    return { deps: deps as unknown as Parameters<typeof launchConfetti>[0], timers, mounted };
  };
  it('mounts a layer of pieces and removes it after the animation', () => {
    const f = fake(false); const stop = launchConfetti(f.deps);
    expect(stop).not.toBeNull(); expect(f.mounted).toHaveLength(1);
    expect(f.mounted[0].className).toBe('confetti'); expect(f.mounted[0].kids).toHaveLength(CONFETTI_PIECES);
    expect(f.timers[0].ms).toBe(CONFETTI_MAX_MS); f.timers[0].fn(); expect(f.mounted[0].removed).toBe(true);
  });
  it('skips entirely under prefers-reduced-motion', () => {
    const f = fake(true); expect(launchConfetti(f.deps)).toBeNull(); expect(f.mounted).toHaveLength(0);
  });
  it('cancel removes the layer immediately and only once', () => {
    const f = fake(false); const clears = vi.spyOn(f.deps, 'clearTimeout'); const stop = launchConfetti(f.deps)!;
    const remove = vi.spyOn(f.mounted[0], 'remove');
    stop(); stop(); f.timers[0].fn();
    expect(remove).toHaveBeenCalledTimes(1); expect(clears).toHaveBeenCalledTimes(1); expect(f.timers[0].live).toBe(false);
  });
  it('celebration fires once per won round despite repeated roundend (reconnect) and ends on matchend', () => {
    const stops: ReturnType<typeof vi.fn>[] = []; const launch = vi.fn(() => { const s = vi.fn(); stops.push(s); return s; });
    const c = createCelebration(launch);
    expect(c.won(1)).toBe(true); expect(c.won(1)).toBe(false); expect(launch).toHaveBeenCalledTimes(1);
    c.end(); c.end(); expect(stops[0]).toHaveBeenCalledTimes(1);
    expect(c.won(1)).toBe(false); // a replayed roundend after matchend must not restart effects
    expect(launch).toHaveBeenCalledTimes(1);
  });
  it('celebration tolerates a skipped (reduced-motion) launch', () => {
    const c = createCelebration(() => null); expect(c.won(2)).toBe(true); expect(() => c.end()).not.toThrow();
  });
});

import { warnPulse } from '../src/client/render';
import { BlockedGate } from '../src/client/blocked';
describe('orange warning pulse', () => {
  const base = { ...snapshot(createSim({ seed: 1, level: 'standard' })), tick: 10, status: 'playing' as const };
  it('pulses smoothly only in the 30s..10s window', () => {
    const vals = [0, 300, 625, 900].map((t) => warnPulse({ ...base, clockMs: 20_000 }, t, false));
    for (const v of vals) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
    expect(Math.max(...vals) - Math.min(...vals)).toBeGreaterThan(0.5);
    expect(warnPulse({ ...base, clockMs: 31_000 }, 625, false)).toBe(0);
    expect(warnPulse({ ...base, clockMs: 10_000 }, 625, false)).toBe(0);
    expect(warnPulse({ ...base, clockMs: 20_000, status: 'timeout' }, 625, false)).toBe(0);
    expect(warnPulse(null, 625, false)).toBe(0);
  });
  it('is off under reduced motion', () => { expect(warnPulse({ ...base, clockMs: 20_000 }, 625, true)).toBe(0); });
});
describe('blocked sound gate', () => {
  it('fires on the first blocked attempt, throttles while held, re-arms after release', () => {
    const g = new BlockedGate(350);
    expect(g.hit(false, 0)).toBe(false);
    expect(g.hit(true, 100)).toBe(true);
    for (let t = 116; t < 450; t += 16) expect(g.hit(true, t)).toBe(false);
    expect(g.hit(true, 460)).toBe(true);
    expect(g.hit(false, 470)).toBe(false);
    expect(g.hit(true, 500)).toBe(false); // new press inside the interval is still throttled
    expect(g.hit(true, 900)).toBe(true);
  });
});

import { CORNERS } from '../src/sim/geometry';
import { blockedAttemptDelta } from '../src/client/blocked';
import { MIN_L, MAX_L, TAP_TICKS, type InputEvent, type SimState } from '../src/sim/sim';
describe('blocked attempts from real sim runs', () => {
  const ev = (s: SimState, seat: number, kind: 'Bd' | 'Bu'): InputEvent => ({ tick: s.tick, seat, kind });
  const mk = (L: number | null, mode: 'rope' | 'bar') => { const s = createSim({ seed: 7, level: 'standard' }); if (L !== null) s.links[0].L = L; s.links[0].mode = mode; return s; };
  const run = (s: SimState, n: number) => { for (let i = 0; i < n; i++) stepSim(s, []); };
  /** Sound plays for seat 0, sampling snapshots every 3 ticks (20 Hz) like the server does. */
  const sounds = (script: (step: (evs: InputEvent[]) => void) => void, s: SimState, seat = 0): number => {
    const g = new BlockedGate(350); let prev = snapshot(s), n = 0, t = 0;
    const step = (evs: InputEvent[]): void => {
      stepSim(s, evs); t++;
      if (t % 3 === 0) { const cur = snapshot(s); if (blockedAttemptDelta(prev.blockedAttempts[seat], cur.blockedAttempts[seat]) > 0 && g.hit(true, t * (1000 / 60))) n++; prev = cur; }
    };
    script(step); return n;
  };

  it('held rope at MIN_L: counter rises, strain stays false, throttled to 1 per interval', () => {
    const s = mk(MIN_L, 'rope');
    const n = sounds((step) => { step([ev(s, 0, 'Bd')]); for (let i = 0; i < 59; i++) step([]); }, s);
    expect(snapshot(s).links[0].strain).toBe(false);
    expect(snapshot(s).blockedAttempts[0]).toBeGreaterThan(40);
    expect(n).toBe(3); // ~0, 350, 700 ms
  });
  it('held bar at MAX_L is blocked', () => {
    const s = mk(MAX_L, 'bar');
    expect(sounds((step) => { step([ev(s, 0, 'Bd')]); for (let i = 0; i < 29; i++) step([]); }, s)).toBeGreaterThanOrEqual(1);
  });
  it('a quick tap at a clamp (press + release inside one 50 ms snapshot) still sounds', () => {
    for (const [L, mode] of [[MIN_L, 'rope'], [MAX_L, 'bar']] as const) {
      const s = mk(L, mode);
      expect(sounds((step) => { step([ev(s, 0, 'Bd')]); step([ev(s, 0, 'Bu')]); step([]); }, s)).toBe(1);
      expect(s.links[0].L).toBe(L);
    }
  });
  it('no replay after release or handoff', () => {
    const s = mk(MIN_L, 'rope');
    let after = 0;
    sounds((step) => {
      step([ev(s, 0, 'Bd')]); for (let i = 0; i < 30; i++) step([]);
      step([ev(s, 0, 'Bu')]); for (let i = 0; i < 3; i++) step([]);
      const c0 = s.blockedAttempts[0];
      step([ev(s, 1, 'Bd')]); for (let i = 0; i < 40; i++) step([]); // seat 1 drives; seat 0 idle, strain-free
      after = s.blockedAttempts[0] - c0;
    }, s);
    expect(after).toBe(0);
  });
  it('geometry-blocked moves (strain) also count, and only for the refused seat', () => {
    const s = createSim({ seed: 7, level: 'standard' });
    s.trap = { x: 0, y: 0 }; for (let i = 0; i < 3; i++) { s.links[i].mode = 'rope'; s.links[i].L = Math.hypot(s.trap.x - CORNERS[i].x, s.trap.y - CORNERS[i].y); }
    stepSim(s, [ev(s, 0, 'Bd')]); run(s, TAP_TICKS + 3);
    expect(snapshot(s).links[0].strain).toBe(true);
    expect(s.blockedAttempts[0]).toBeGreaterThan(0);
    expect(s.blockedAttempts[1]).toBe(0);
  });
  it('no false positives: moving freely, rope at MAX_L, bar at MIN_L, idle at a limit', () => {
    for (const [L, mode] of [[null, 'rope'], [MAX_L, 'rope'], [MIN_L, 'bar']] as const) { // null = default start length (20u of slack)
      const s = mk(L, mode);
      expect(sounds((step) => { step([ev(s, 0, 'Bd')]); for (let i = 0; i < TAP_TICKS + 6; i++) step([]); step([ev(s, 0, 'Bu')]); run(s, 3); }, s)).toBe(0);
    }
    const s = mk(MIN_L, 'rope'); run(s, 30);
    expect(s.blockedAttempts[0]).toBe(0);
  });
  it('delta ignores missing or reset counters', () => {
    expect(blockedAttemptDelta(undefined, 3)).toBe(0); expect(blockedAttemptDelta(5, 0)).toBe(0); expect(blockedAttemptDelta(2, 3)).toBe(1);
  });
});
