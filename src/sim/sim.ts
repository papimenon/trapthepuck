/**
 * Deterministic, pure, fixed 60 Hz simulation. No DOM / Node dependencies.
 * Same code runs on the server (authoritative), in the browser (replay) and in tests.
 */
import { CORNERS, EDGES, Vec, clampToWalls, dist, edgeClearance } from './geometry';
import { rngNext } from './rng';

/**
 * easy: one driver at a time, puck still. standard: easy + the puck teleports every JUMP_TICKS (18 s).
 * hard: easy + the puck drifts in a straight line and bounces off the walls with small seeded jitter.
 */
export type Level = 'easy' | 'standard' | 'hard';
export const LEVELS: readonly Level[] = ['easy', 'standard', 'hard'];
export type InputKind = 'A' | 'Bd' | 'Bu';
export interface InputEvent { tick: number; seat: number; kind: InputKind }
export type LinkMode = 'rope' | 'bar';

export const TICK_HZ = 60;
export const ROUND_TICKS = 3 * 60 * TICK_HZ;
export const CAPTURE_TICKS = 1 * TICK_HZ;
export const CAPTURE_DIST = 6;
export const TRAP_R = 18;
export const PUCK_R = 12;
export const MIN_L = 40;
export const MAX_L = 560;
export const RATE = 40; // u per second
export const NUDGE = 3;
export const TAP_TICKS = 9; // 150 ms
export const STRAIN_TICKS = 18; // 300 ms
export const JUMP_TICKS = 18 * TICK_HZ; // standard: puck relocates every 18 s
/** Interval used by standard rounds recorded with levelScheme 2 (see migrateLegacyRecord). */
export const JUMP_TICKS_V2 = 10 * TICK_HZ;
export const PUCK_SPEED = 12; // hard: u per second (trap max is RATE = 40)
export const BOUNCE_JITTER = 0.12; // hard: max +/- radians added to the direction on each bounce
export const PUCK_MARGIN = TRAP_R; // puck centre stays this far from every wall, so the trap can always reach it
export const START_SLACK = 20;
export const EPS = 0.02;
const SOLVE_ITERS = 40;

export interface Link { mode: LinkMode; L: number; strainUntil: number; blockers: number[] }

export interface SimState {
  seed: number;
  level: Level;
  roundTicks: number;
  tick: number;
  rng: number;
  trap: Vec;
  puck: Vec;
  links: Link[];
  bHeld: boolean[];
  bSince: number[];
  driver: number;
  lastDrove: number[];
  lastA: number[];
  lastB: number[];
  working: boolean[];
  /** Per-seat monotonic count of refused move attempts (length clamp or geometry undo). Not `strain`. */
  blockedAttempts: number[];
  capture: number;
  jumpAt: number;
  jumpTicks: number; // standard: ticks between relocations (per round, so old records replay exactly)
  pv: Vec; // hard: unit direction of puck travel
  jumps: number; // puck relocations so far (standard)
  bounces: number; // wall bounces so far (hard)
  status: 'playing' | 'won' | 'timeout';
  endTick: number;
}

export interface LinkSnap {
  mode: LinkMode; L: number; dist: number; slack: number; contact: boolean;
  strain: boolean; blockers: number[]; working: boolean;
}
export interface Snapshot {
  tick: number; status: SimState['status']; trap: Vec; puck: Vec; links: LinkSnap[];
  driver: number; held: boolean[]; ageA: number[]; ageB: number[];
  capture: number; clockMs: number; jumpInMs: number;
  /** Monotonic counters: a change since the previous snapshot means a relocation / wall bounce just happened. */
  jumps: number; bounces: number;
  /** Per-seat monotonic counter of refused move attempts; a rise means a move was just refused (clamp or geometry). */
  blockedAttempts: number[];
}

export function canDrive(s: SimState, seat: number): boolean {
  return s.driver === seat;
}

function wallDist(p: Vec): number { return edgeClearance(p); }

/** Random puck point: >=60u from every edge and >=100u from the trap. */
export function samplePuck(s: SimState): Vec {
  const minX = CORNERS[2].x, maxX = CORNERS[1].x, minY = CORNERS[0].y, maxY = CORNERS[1].y;
  for (let i = 0; i < 2000; i++) {
    const p = { x: minX + rngNext(s) * (maxX - minX), y: minY + rngNext(s) * (maxY - minY) };
    if (wallDist(p) >= 60 && dist(p, s.trap) >= 100) return p;
  }
  // Fallback: farthest inner-triangle vertex from the trap (deterministic).
  let best = { x: 0, y: 0 }, bd = -1;
  for (const c of CORNERS) {
    const p = { x: c.x * 0.35, y: c.y * 0.35 };
    if (dist(p, s.trap) > bd) { bd = dist(p, s.trap); best = p; }
  }
  return best;
}

export function createSim(opts: { seed: number; level: Level; roundTicks?: number; jumpTicks?: number }): SimState {
  const jumpTicks = opts.jumpTicks ?? JUMP_TICKS;
  const trap = { x: 0, y: 0 };
  const s: SimState = {
    seed: opts.seed >>> 0, level: opts.level, roundTicks: opts.roundTicks ?? ROUND_TICKS, tick: 0, rng: opts.seed >>> 0,
    trap, puck: { x: 0, y: 0 },
    links: CORNERS.map((c) => ({ mode: 'rope' as LinkMode, L: dist(trap, c) + START_SLACK, strainUntil: -1, blockers: [] })),
    bHeld: [false, false, false], bSince: [-1, -1, -1], driver: -1, lastDrove: [-1, -1, -1],
    lastA: [-1, -1, -1], lastB: [-1, -1, -1], working: [false, false, false], blockedAttempts: [0, 0, 0],
    capture: 0, jumpTicks, jumpAt: opts.level === 'standard' ? jumpTicks : -1, pv: { x: 0, y: 0 }, jumps: 0, bounces: 0, status: 'playing', endTick: -1,
  };
  s.puck = samplePuck(s);
  if (opts.level === 'hard') { const a = rngNext(s) * Math.PI * 2; s.pv = { x: Math.cos(a), y: Math.sin(a) }; }
  return s;
}

/** Project T onto each limit in turn, then walls; repeat. Marks which links actually pushed T. */
function solve(s: SimState, T: Vec, active: boolean[]): void {
  active[0] = active[1] = active[2] = false;
  for (let it = 0; it < SOLVE_ITERS; it++) {
    let moved = false;
    for (let i = 0; i < 3; i++) {
      const P = CORNERS[i], l = s.links[i];
      const dx = T.x - P.x, dy = T.y - P.y;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (l.mode === 'rope' ? d > l.L : d < l.L) {
        if (d < 1e-9) continue;
        const k = l.L / d;
        const nx = P.x + dx * k, ny = P.y + dy * k;
        if (Math.abs(nx - T.x) + Math.abs(ny - T.y) > 1e-7) { active[i] = true; moved = true; }
        T.x = nx; T.y = ny;
      }
    }
    if (clampToWalls(T, TRAP_R)) moved = true;
    if (!moved) break;
  }
}

function violation(s: SimState, T: Vec): number {
  let v = TRAP_R - wallDist(T);
  for (let i = 0; i < 3; i++) {
    const d = dist(T, CORNERS[i]), l = s.links[i];
    v = Math.max(v, l.mode === 'rope' ? d - l.L : l.L - d);
  }
  return v;
}

function toggleLink(s: SimState, seat: number): void {
  const l = s.links[seat];
  const d = dist(s.trap, CORNERS[seat]);
  s.lastA[seat] = s.tick;
  // A is always available: any distance is a legal link length (B clamps relative to it).
  l.mode = l.mode === 'rope' ? 'bar' : 'rope';
  l.L = d; // new mode starts at the current distance: trap never moves
}

/** Advance one tick. `events` are the inputs applied on this tick (their .tick is ignored). */
export function stepSim(s: SimState, events: readonly InputEvent[]): void {
  if (s.status !== 'playing') return;
  const tick = s.tick;

  for (const e of events) if (e.kind === 'A' && e.seat >= 0 && e.seat < 3) toggleLink(s, e.seat);

  const nudge = [false, false, false];
  const release = (seat: number): void => {
    if (!s.bHeld[seat]) return;
    if (tick - s.bSince[seat] < TAP_TICKS && canDrive(s, seat)) nudge[seat] = true;
    s.bHeld[seat] = false;
    if (s.driver === seat) { s.driver = -1; s.lastDrove[seat] = tick; }
    s.lastB[seat] = tick;
  };
  const valid = (e: InputEvent): boolean => e.seat >= 0 && e.seat < 3;
  // Dry run (sequential) to find which seats actually press this tick, for the lock tie-break.
  let winner = -1;
  if (s.driver < 0) {
    const h = s.bHeld.slice();
    const pressed = new Set<number>();
    for (const e of events) {
      if (!valid(e)) continue;
      if (e.kind === 'Bd' && !h[e.seat]) { h[e.seat] = true; pressed.add(e.seat); } else if (e.kind === 'Bu') h[e.seat] = false;
    }
    // First to press takes the lock; same-tick tie -> seat that drove least recently.
    for (const d of pressed) if (winner < 0 || s.lastDrove[d] < s.lastDrove[winner] || (s.lastDrove[d] === s.lastDrove[winner] && d < winner)) winner = d;
  }
  const takeLock = (seat: number): void => { s.driver = seat; s.lastDrove[seat] = tick; };
  const pressedNow: number[] = [];
  // B transitions are processed strictly in order so (Bu, Bd, Bu) ends released with the lock freed.
  for (const e of events) {
    if (!valid(e)) continue;
    if (e.kind === 'Bd' && !s.bHeld[e.seat]) {
      s.bHeld[e.seat] = true; s.bSince[e.seat] = tick; pressedNow.push(e.seat);
      if (s.driver < 0 && e.seat === winner) takeLock(e.seat);
    } else if (e.kind === 'Bu') release(e.seat);
  }
  if (s.driver < 0) {
    // Winner let go within the tick: the lock goes to the best remaining seat still holding from this tick.
    let w = -1;
    for (const d of pressedNow) if (s.bHeld[d] && (w < 0 || s.lastDrove[d] < s.lastDrove[w] || (s.lastDrove[d] === s.lastDrove[w] && d < w))) w = d;
    if (w >= 0) takeLock(w);
  }

  // 1) apply B
  const prevL = s.links.map((l) => l.L);
  const delta = [0, 0, 0];
  s.working = [false, false, false];
  for (let i = 0; i < 3; i++) {
    const cont = s.bHeld[i] && tick - s.bSince[i] >= TAP_TICKS && canDrive(s, i);
    if (!cont && !nudge[i]) continue;
    // Crossing the tap threshold applies the held time retroactively so a 1 s hold is 40u.
    const amt = nudge[i] ? NUDGE : (RATE / TICK_HZ) * (tick - s.bSince[i] === TAP_TICKS ? TAP_TICKS + 1 : 1);
    const l = s.links[i];
    // Clamp to [MIN_L, MAX_L], but never yank a link that A left outside that range.
    const lo = Math.min(MIN_L, l.L), hi = Math.max(MAX_L, l.L);
    const nl = Math.min(hi, Math.max(lo, l.L + (l.mode === 'rope' ? -amt : amt)));
    delta[i] = nl - l.L;
    if (delta[i] === 0) s.blockedAttempts[i]++; // length clamp refused the move (taps included)
    if (delta[i] !== 0) { l.L = nl; s.working[i] = true; }
  }

  // 2) solve, 3) check + undo (rotating seat order for fairness)
  if (delta.some((d) => d !== 0)) {
    const prevT = { x: s.trap.x, y: s.trap.y };
    const active = [false, false, false];
    let T = { x: prevT.x, y: prevT.y };
    solve(s, T, active);
    if (violation(s, T) > EPS) {
      const order = [0, 1, 2].map((k) => (k + tick) % 3).filter((i) => delta[i] !== 0);
      for (const i of order) {
        const blockers = [0, 1, 2].filter((j) => j !== i && active[j]);
        s.links[i].L = prevL[i];
        s.working[i] = false;
        s.blockedAttempts[i]++; // geometry refused it
        s.links[i].strainUntil = tick + STRAIN_TICKS;
        s.links[i].blockers = blockers;
        delta[i] = 0;
        T = { x: prevT.x, y: prevT.y };
        solve(s, T, active);
        if (violation(s, T) <= EPS) break;
      }
      if (violation(s, T) > EPS) T = prevT;
    }
    s.trap = T;
  }
  // bars catch up: slide out to keep touching
  for (let i = 0; i < 3; i++) {
    const l = s.links[i];
    if (l.mode === 'bar') { const d = dist(s.trap, CORNERS[i]); if (d > l.L) l.L = d; }
  }

  s.tick++;
  // capture
  if (dist(s.trap, s.puck) <= CAPTURE_DIST + 1e-9) s.capture++; else s.capture = 0;
  if (s.capture >= CAPTURE_TICKS) { s.status = 'won'; s.endTick = s.tick; return; }
  if (s.level === 'standard' && s.jumpAt >= 0 && s.tick >= s.jumpAt && s.capture === 0) {
    s.puck = samplePuck(s); // >=100u from the trap, so never inside the capture ring
    s.jumpAt = s.tick + s.jumpTicks;
    s.jumps++;
  }
  // Hard: the capture check above uses the puck position from the end of the previous tick (a 0.2u lag).
  // Kept as-is so recorded rounds replay identically.
  if (s.level === 'hard') movePuck(s);
  if (s.tick >= s.roundTicks) { s.status = 'timeout'; s.endTick = s.tick; }
}

/** Hard: advance the puck in a straight line; reflect off each wall it reaches, nudging the heading by a seeded jitter. */
function movePuck(s: SimState): void {
  const step = PUCK_SPEED / TICK_HZ;
  s.puck.x += s.pv.x * step; s.puck.y += s.pv.y * step;
  for (let pass = 0; pass < 3; pass++) {
    let hit = false;
    for (const e of EDGES) {
      const c = e.nx * (s.puck.x - e.a.x) + e.ny * (s.puck.y - e.a.y) - PUCK_MARGIN;
      if (c >= 0) continue;
      s.puck.x -= e.nx * c; s.puck.y -= e.ny * c; // back inside
      const dn = s.pv.x * e.nx + s.pv.y * e.ny;
      if (dn >= 0) continue; // already heading away (e.g. second wall of a corner)
      let vx = s.pv.x - 2 * dn * e.nx, vy = s.pv.y - 2 * dn * e.ny;
      const j = (rngNext(s) * 2 - 1) * BOUNCE_JITTER, cj = Math.cos(j), sj = Math.sin(j);
      const jx = vx * cj - vy * sj, jy = vx * sj + vy * cj;
      if (jx * e.nx + jy * e.ny > 0.05) { vx = jx; vy = jy; } // keep jitter from sending it back into the wall
      const n = Math.hypot(vx, vy);
      s.pv = { x: vx / n, y: vy / n };
      s.bounces++; hit = true;
    }
    if (!hit) break;
  }
}

export function snapshot(s: SimState): Snapshot {
  const ms = (t: number): number => (t < 0 ? -1 : Math.round(((s.tick - t) * 1000) / TICK_HZ));
  return {
    tick: s.tick, status: s.status,
    trap: { x: s.trap.x, y: s.trap.y }, puck: { x: s.puck.x, y: s.puck.y },
    links: s.links.map((l, i) => {
      const d = dist(s.trap, CORNERS[i]);
      const slack = l.mode === 'rope' ? l.L - d : d - l.L;
      const strain = s.tick < l.strainUntil;
      return { mode: l.mode, L: l.L, dist: d, slack: Math.max(0, slack), contact: slack <= 0.05, strain, blockers: strain ? l.blockers.slice() : [], working: s.working[i] };
    }),
    driver: s.driver, held: s.bHeld.slice(), ageA: s.lastA.map(ms), ageB: s.lastB.map(ms),
    capture: s.capture / TICK_HZ,
    clockMs: Math.max(0, Math.round(((s.roundTicks - s.tick) * 1000) / TICK_HZ)),
    jumpInMs: s.level === 'standard' && s.jumpAt >= 0 ? Math.max(0, Math.round(((s.jumpAt - s.tick) * 1000) / TICK_HZ)) : -1,
    jumps: s.jumps, bounces: s.bounces, blockedAttempts: s.blockedAttempts.slice(),
  };
}

export interface RoundLog {
  round: number; seed: number; level: Level; roundTicks?: number;
  /** Standard-level relocation interval override; absent = JUMP_TICKS. Set only by migration of older records. */
  jumpTicks?: number;
  events: InputEvent[]; ticks: number;
  result: 'won' | 'timeout' | 'aborted';
}

/** Re-simulate a round from seed + inputs. `onTick` is called after every step (and once at tick 0). */
export function replayRound(log: RoundLog, onTick?: (s: SimState) => void): SimState {
  const s = createSim({ seed: log.seed, level: log.level, roundTicks: log.roundTicks, jumpTicks: log.jumpTicks });
  onTick?.(s);
  let idx = 0;
  const ev = log.events;
  for (let t = 0; t < log.ticks; t++) {
    const batch: InputEvent[] = [];
    while (idx < ev.length && ev[idx].tick <= t) { if (ev[idx].tick === t) batch.push(ev[idx]); idx++; }
    stepSim(s, batch);
    onTick?.(s);
    if (s.status !== 'playing') break;
  }
  return s;
}

/**
 * First-order free directions at the current state (test/analysis helper): unit directions
 * along which the trap can move without violating any touching limit or wall.
 */
export function freeDirections(s: SimState, samples = 360, tol = 0.05): Vec[] {
  const out: Vec[] = [];
  for (let k = 0; k < samples; k++) {
    const a = (k / samples) * Math.PI * 2;
    const v = { x: Math.cos(a), y: Math.sin(a) };
    let ok = true;
    for (let i = 0; i < 3 && ok; i++) {
      const l = s.links[i];
      const d = dist(s.trap, CORNERS[i]);
      const ux = (s.trap.x - CORNERS[i].x) / d, uy = (s.trap.y - CORNERS[i].y) / d;
      const dot = v.x * ux + v.y * uy;
      if (l.mode === 'rope' && l.L - d <= tol && dot > 1e-9) ok = false;
      if (l.mode === 'bar' && d - l.L <= tol && dot < -1e-9) ok = false;
    }
    for (const e of EDGES) {
      const c = e.nx * (s.trap.x - e.a.x) + e.ny * (s.trap.y - e.a.y);
      if (c - TRAP_R <= tol && v.x * e.nx + v.y * e.ny < -1e-9) ok = false;
    }
    if (ok) out.push(v);
  }
  return out;
}
