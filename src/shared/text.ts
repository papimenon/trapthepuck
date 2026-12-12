/** Text mirror of the arena: used by the #arena-state element and by house-AI bots. */
import type { Snapshot } from '../sim';
import { INSTRUCTION, SEAT_COLOR_NAMES, SEAT_PLACES } from './protocol';

export interface ViewInput {
  status: string; level: string; round: number; rounds: number; you: number; snap: Snapshot | null;
}

const P = (i: number): string => `Player${i + 1}`;
const mmss = (ms: number): string => {
  const t = Math.ceil(ms / 1000);
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
};
const r = (n: number): number => Math.round(n);

export function stateJson(v: ViewInput): Record<string, unknown> {
  const s = v.snap;
  const o: Record<string, unknown> = {
    status: v.status, level: v.level, round: v.round, rounds: v.rounds, you: v.you >= 0 ? v.you + 1 : null,
    instruction: INSTRUCTION,
  };
  if (!s) return o;
  o.time = mmss(s.clockMs);
  o.trap = { x: r(s.trap.x), y: r(s.trap.y), r: 18 };
  o.puck = { x: r(s.puck.x), y: r(s.puck.y), r: 12 };
  o.capture = { held: Math.round(s.capture * 10) / 10, of: 1 };
  o.jumpingSoon = s.jumpInMs >= 0 && s.jumpInMs <= 3000;
  o.links = s.links.map((l, i) => ({ seat: i + 1, mode: l.mode, taut: l.slack <= 0.05, length: r(l.L), slack: Math.round(l.slack * 10) / 10, working: l.working, strained: l.strain, blockedBy: l.blockers.map((b) => b + 1) }));
  o.driver = s.driver >= 0 ? s.driver + 1 : null;
  o.buttons = [0, 1, 2].map((i) => ({ seat: i + 1, bHeld: s.held[i], aAgoMs: s.ageA[i], bAgoMs: s.ageB[i] }));
  return o;
}

export function stateText(v: ViewInput): string {
  const s = v.snap;
  const you = v.you >= 0 ? `you ${P(v.you)} (${SEAT_COLOR_NAMES[v.you]}, ${SEAT_PLACES[v.you]})` : 'spectating';
  const lines: string[] = [];
  lines.push(`status ${v.status} | level ${v.level} | round ${v.round}/${v.rounds} | time ${s ? mmss(s.clockMs) : '--:--'} | ${you}`);
  lines.push(`instruction: ${INSTRUCTION}`);
  if (!s) return lines.join('\n');
  const jump = s.jumpInMs >= 0 && s.jumpInMs <= 3000 ? ' | jumping soon' : '';
  lines.push(`trap (${r(s.trap.x)}, ${r(s.trap.y)}) r18 | puck (${r(s.puck.x)}, ${r(s.puck.y)}) r12 | capture ${s.capture.toFixed(1)} of 1.0 s${jump}`);
  lines.push('links: ' + s.links.map((l, i) => `${P(i)} ${l.mode} ${l.slack <= 0.05 ? 'taut ' + r(l.L) : 'slack ' + r(l.slack) + ' len ' + r(l.L)}`).join(' | '));
  if (s.driver >= 0) {
    const others = [0, 1, 2].filter((i) => i !== s.driver).map(P).join(', ');
    lines.push(`driver: ${P(s.driver)} (B disabled for ${others})`);
  } else lines.push('driver: none');
  lines.push('buttons: ' + [0, 1, 2].map((i) => {
    if (s.held[i]) return `${P(i)} B held`;
    const a = s.ageA[i], b = s.ageB[i];
    if (a < 0 && b < 0) return `${P(i)} none`;
    const useA = b < 0 || (a >= 0 && a <= b);
    return `${P(i)} ${useA ? 'A' : 'B'} ${((useA ? a : b) / 1000).toFixed(1)} s ago`;
  }).join(' | '));
  const strained = s.links.map((l, i) => (l.strain ? `${P(i)} blocked by ${l.blockers.length ? l.blockers.map(P).join(', ') : 'walls'}` : '')).filter(Boolean);
  lines.push(`strain: ${strained.length ? strained.join('; ') : 'none'}`);
  return lines.join('\n');
}
