/** Canvas 2D arena renderer, shared by the live client and the replay viewer. */
import { CORNERS, TRI_H, TRAP_R, PUCK_R } from '../sim';
import type { Snapshot, LinkSnap } from '../sim';
import { SEAT_COLORS, SEAT_GLYPHS } from '../shared/protocol';

export interface Fx {
  flashA: number[];            // perf.now() of last A flash per seat (own optimistic + snapshot-derived)
  ripple: { x: number; y: number; t: number } | null;
  ghost: { x: number; y: number; t: number } | null;
  winAt: number;               // perf.now() of capture, 0 = none
  localHeld: boolean[];        // optimistic own B glow
}
export const newFx = (): Fx => ({ flashA: [0, 0, 0], ripple: null, ghost: null, winAt: 0, localHeld: [false, false, false] });

export interface DrawView {
  snap: Snapshot | null; typing: boolean[]; level: string; now: number; fx: Fx;
}

export const WARN_MS = 30_000, URGENT_MS = 10_000;
/** Triangle border colour by time left: dim, orange at 30s, pulsing red at 10s. */
export function borderColor(s: Snapshot | null, now: number): string {
  if (!s || s.status !== 'playing' || s.tick <= 0) return '#2A3140';
  if (s.clockMs <= URGENT_MS) { const k = 0.5 + 0.5 * Math.sin(now / 1000 * Math.PI * 2 * 2); return `rgba(255,59,59,${(0.35 + 0.65 * k).toFixed(3)})`; }
  if (s.clockMs <= WARN_MS) return '#FF8A3D';
  return '#2A3140';
}

/** Gentle 0..1 pulse for the orange 30s warning (1.25s period); 0 in any other state or when motion is reduced. */
export const WARN_PULSE_MS = 1250;
export function warnPulse(s: Snapshot | null, now: number, reducedMotion = prefersReducedMotion()): number {
  if (reducedMotion || !s || s.status !== 'playing' || s.tick <= 0) return 0;
  if (s.clockMs > WARN_MS || s.clockMs <= URGENT_MS) return 0;
  return 0.5 - 0.5 * Math.cos((now / WARN_PULSE_MS) * Math.PI * 2);
}
function prefersReducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

const lerp = (a: number, b: number, f: number): number => a + (b - a) * f;

/** Interpolate two snapshots; discrete fields come from whichever side is nearer. */
export function interpSnap(a: Snapshot, b: Snapshot, f: number): Snapshot {
  const n = f >= 0.5 ? b : a;
  const jumped = Math.hypot(a.puck.x - b.puck.x, a.puck.y - b.puck.y) > 1;
  return {
    ...n,
    tick: lerp(a.tick, b.tick, f),
    trap: { x: lerp(a.trap.x, b.trap.x, f), y: lerp(a.trap.y, b.trap.y, f) },
    puck: jumped ? { ...n.puck } : { x: lerp(a.puck.x, b.puck.x, f), y: lerp(a.puck.y, b.puck.y, f) },
    links: b.links.map((lb, i): LinkSnap => {
      const la = a.links[i];
      if (la.mode !== lb.mode) return n.links[i];
      return { ...n.links[i], L: lerp(la.L, lb.L, f), dist: lerp(la.dist, lb.dist, f), slack: lerp(la.slack, lb.slack, f) };
    }),
    capture: lerp(a.capture, b.capture, f),
    clockMs: lerp(a.clockMs, b.clockMs, f),
  };
}

export function resizeCanvas(c: HTMLCanvasElement): { w: number; h: number } {
  const dpr = window.devicePixelRatio || 1;
  const r = c.getBoundingClientRect();
  const w = Math.max(1, Math.round(r.width * dpr)), h = Math.max(1, Math.round(r.height * dpr));
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  return { w, h };
}

const rimPoint = (i: number, T: { x: number; y: number }): { x: number; y: number; ux: number; uy: number } => {
  const P = CORNERS[i];
  const dx = T.x - P.x, dy = T.y - P.y, d = Math.hypot(dx, dy) || 1;
  const ux = dx / d, uy = dy / d;
  return { x: T.x - ux * TRAP_R, y: T.y - uy * TRAP_R, ux, uy };
};

export function drawArena(ctx: CanvasRenderingContext2D, W: number, H: number, v: DrawView): void {
  const { snap: s, now, fx } = v;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#0A0C10';
  ctx.fillRect(0, 0, W, H);
  // world -> screen: fit 680x600 box centred on triangle centre of bbox
  const scale = Math.min(W / 680, H / 600);
  // bbox y spans [-346.4, 173.2], centre -86.6 -> maps to H/2
  ctx.setTransform(scale, 0, 0, scale, W / 2, H / 2 + 86.6 * scale);

  // grid dots every 24 world units
  ctx.fillStyle = '#161A22';
  const x0 = -Math.ceil(W / 2 / scale / 24) * 24, x1 = -x0;
  const y0 = -Math.ceil((H / 2 + 86.6 * scale) / scale / 24) * 24, y1 = Math.ceil((H / 2 - 86.6 * scale) / scale / 24) * 24;
  for (let x = x0; x <= x1; x += 24) for (let y = y0; y <= y1; y += 24) ctx.fillRect(x - 1, y - 1, 2, 2);

  // triangle
  const bc = borderColor(s, now);
  ctx.strokeStyle = bc; ctx.lineWidth = bc === '#2A3140' ? 1.5 : 3; ctx.lineJoin = 'round';
  const wp = warnPulse(s, now);
  if (wp > 0) { ctx.lineWidth = 3 + 1.5 * wp; ctx.shadowColor = bc; ctx.shadowBlur = 14 * wp; }
  ctx.beginPath();
  ctx.moveTo(CORNERS[0].x, CORNERS[0].y); ctx.lineTo(CORNERS[1].x, CORNERS[1].y); ctx.lineTo(CORNERS[2].x, CORNERS[2].y); ctx.closePath();
  ctx.stroke();
  ctx.shadowBlur = 0;
  void TRI_H;

  const t = now / 1000;
  if (s) {
    const glow = new Set<number>();
    for (const l of s.links) if (l.strain) for (const b of l.blockers) glow.add(b);
    for (let i = 0; i < 3; i++) drawLink(ctx, i, s, s.links[i], glow.has(i), t);
    drawPuck(ctx, s, v, now);
    drawTrap(ctx, s, now, fx);
  }
  for (let i = 0; i < 3; i++) drawNode(ctx, i, s, v, now);
}

function drawLink(ctx: CanvasRenderingContext2D, i: number, s: Snapshot, l: LinkSnap, glow: boolean, t: number): void {
  const P = CORNERS[i], R = rimPoint(i, s.trap);
  const col = SEAT_COLORS[i];
  const sh = l.strain ? (Math.random() - 0.5) * 4 : 0, sv = l.strain ? (Math.random() - 0.5) * 4 : 0;
  ctx.save();
  ctx.translate(sh, sv);
  ctx.strokeStyle = col;
  if (glow || l.strain) { ctx.shadowColor = '#FF8A3D'; ctx.shadowBlur = 16; if (glow) ctx.strokeStyle = '#FF8A3D'; }
  ctx.lineCap = 'round';
  if (l.mode === 'rope') {
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 6]);
    // positive offset moves dashes toward the path start (the player's corner)
    ctx.lineDashOffset = l.working ? (t * 60) % 14 : 0;
    ctx.beginPath(); ctx.moveTo(P.x, P.y);
    if (l.slack > 0.5) {
      const mx = (P.x + R.x) / 2, my = (P.y + R.y) / 2;
      let px = -R.uy, py = R.ux;
      if (py < 0) { px = -px; py = -py; }
      const sag = Math.min(70, Math.sqrt(l.slack) * 7);
      ctx.quadraticCurveTo(mx + px * sag, my + py * sag, R.x, R.y);
    } else ctx.lineTo(R.x, R.y);
    ctx.stroke();
    ctx.setLineDash([]);
  } else {
    ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(P.x, P.y); ctx.lineTo(R.x, R.y); ctx.stroke();
    if (l.working) { // highlight runs toward the trap while extending
      const len = Math.hypot(R.x - P.x, R.y - P.y), f = (t * 1.5) % 1;
      const a = Math.max(0, f * len - 30), b = Math.min(len, f * len + 10);
      ctx.strokeStyle = '#FFFFFF'; ctx.globalAlpha = 0.85; ctx.lineWidth = 3; ctx.shadowBlur = 0;
      ctx.beginPath(); ctx.moveTo(P.x + R.ux * a, P.y + R.uy * a); ctx.lineTo(P.x + R.ux * b, P.y + R.uy * b); ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }
  ctx.restore();
  if (l.contact) { // contact tick where the tight link meets the ring
    const nx = -R.uy, ny = R.ux;
    ctx.save();
    ctx.strokeStyle = col; ctx.lineWidth = 2.5; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(R.x + nx * 6, R.y + ny * 6); ctx.lineTo(R.x - nx * 6, R.y - ny * 6); ctx.stroke();
    ctx.restore();
  }
}

function drawPuck(ctx: CanvasRenderingContext2D, s: Snapshot, v: DrawView, now: number): void {
  const fx = v.fx;
  const soon = s.jumpInMs >= 0 && s.jumpInMs <= 3000;
  const period = soon ? 500 : 1500;
  const k = 0.5 + 0.5 * Math.sin((now / period) * Math.PI * 2);
  if (fx.ghost) {
    const a = 1 - (now - fx.ghost.t) / 350;
    if (a > 0) { ctx.globalAlpha = a; puckDot(ctx, fx.ghost.x, fx.ghost.y, 0.3); ctx.globalAlpha = 1; } else fx.ghost = null;
  }
  puckDot(ctx, s.puck.x, s.puck.y, k);
  if (fx.ripple) {
    const f = (now - fx.ripple.t) / 700;
    if (f >= 0 && f < 1) {
      ctx.strokeStyle = '#FF3B3B'; ctx.globalAlpha = 1 - f; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(fx.ripple.x, fx.ripple.y, PUCK_R + f * 60, 0, Math.PI * 2); ctx.stroke(); ctx.globalAlpha = 1;
    } else if (f >= 1) fx.ripple = null;
  }
}
function puckDot(ctx: CanvasRenderingContext2D, x: number, y: number, k: number): void {
  ctx.save();
  ctx.shadowColor = '#FF3B3B'; ctx.shadowBlur = 8 + 16 * k;
  ctx.fillStyle = '#FF3B3B';
  ctx.beginPath(); ctx.arc(x, y, PUCK_R, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

function drawTrap(ctx: CanvasRenderingContext2D, s: Snapshot, now: number, fx: Fx): void {
  const won = fx.winAt > 0 && now - fx.winAt < 900;
  ctx.save();
  ctx.lineWidth = 2; ctx.strokeStyle = won ? '#3DDC84' : '#E8ECF2';
  if (won) { ctx.shadowColor = '#3DDC84'; ctx.shadowBlur = 24; }
  ctx.beginPath(); ctx.arc(s.trap.x, s.trap.y, TRAP_R, 0, Math.PI * 2); ctx.stroke();
  const f = won ? 1 : Math.min(1, s.capture / 1);
  if (f > 0) { // capture fill, clockwise from 12 o'clock
    ctx.lineWidth = 4; ctx.strokeStyle = '#3DDC84'; ctx.lineCap = 'butt';
    ctx.beginPath(); ctx.arc(s.trap.x, s.trap.y, TRAP_R, -Math.PI / 2, -Math.PI / 2 + f * Math.PI * 2); ctx.stroke();
  }
  ctx.restore();
}

function drawNode(ctx: CanvasRenderingContext2D, i: number, s: Snapshot | null, v: DrawView, now: number): void {
  const P = CORNERS[i], col = SEAT_COLORS[i];
  const driving = !!s && s.driver === i || v.fx.localHeld[i];
  ctx.save();
  if (driving) { ctx.shadowColor = col; ctx.shadowBlur = 22; }
  ctx.fillStyle = '#0A0C10'; ctx.strokeStyle = col; ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.arc(P.x, P.y, 14, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.restore();
  ctx.fillStyle = col; ctx.font = '13px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(SEAT_GLYPHS[i], P.x, P.y + 0.5);
  const fa = (now - v.fx.flashA[i]) / 260;
  if (fa >= 0 && fa < 1) {
    ctx.strokeStyle = '#FFFFFF'; ctx.globalAlpha = 1 - fa; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(P.x, P.y, 14 + fa * 14, 0, Math.PI * 2); ctx.stroke(); ctx.globalAlpha = 1;
  }
  if (v.typing[i]) { // typing dots beside the node, on the outer side
    const dir = i === 2 ? -1 : 1;
    for (let k = 0; k < 3; k++) {
      ctx.fillStyle = col; ctx.globalAlpha = 0.35 + 0.65 * Math.max(0, Math.sin(now / 180 - k * 0.8));
      ctx.beginPath(); ctx.arc(P.x + dir * (26 + k * 8), P.y, 2.5, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
}
