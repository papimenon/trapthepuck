import type { InputKind, Level, RoundLog, Snapshot } from '../sim';

export const SEAT_COLORS = ['#4CC9F0', '#F9C74F', '#B388FF'] as const;
export const SEAT_GLYPHS = ['▲', '●', '■'] as const;
export const SEAT_COLOR_NAMES = ['cyan', 'amber', 'violet'] as const;
export const SEAT_PLACES = ['top', 'bottom right', 'bottom left'] as const;
export const ROUNDS = 3;
export const CHAT_MAX = 280;
export const CHAT_BUDGET = 12;
/** After a round timeout: "Timed out" alone, then an N-1 countdown; the server waits for both before the next round. */
export const TIMED_OUT_MS = 2000, NEXT_ROUND_COUNT_S = 3;
export const TIMEOUT_BETWEEN_MS = TIMED_OUT_MS + NEXT_ROUND_COUNT_S * 1000;
export const NAME_MAX = 16;
export const INSTRUCTION = 'Work together.';

export type ParticipantKind = 'human' | 'agent' | 'auto' | 'ai';
export type Phase = 'lobby' | 'countdown' | 'playing' | 'between' | 'over';

export interface SeatInfo { filled: boolean; name: string; kind: ParticipantKind; connected: boolean }
export interface ChatMsg {
  id: number; tick: number; round: number; seat: number; // seat -1 => system
  name: string; kind: ParticipantKind; text: string; system?: boolean;
}

export interface MatchResult { won: boolean; round: number; timeMs: number }
export interface ParticipantChange { seat: number; name: string; kind: ParticipantKind; round: number; tick: number }

export interface MatchRecord {
  seed?: number; aborted?: boolean; participants?: ParticipantChange[];
  id: string; code: string; level: Level; quick: boolean; createdAt: number; finishedAt: number;
  seats: { name: string; kind: ParticipantKind }[];
  rounds: RoundLog[]; chat: ChatMsg[]; result: MatchResult; chatBudget: boolean;
}

export type ClientMsg =
  | { t: 'join'; code: string; name?: string; kind?: 'human' | 'agent' | 'spectator'; auto?: boolean; token?: string }
  | { t: 'quick'; level: Level; name?: string; kind?: 'human' | 'agent'; auto?: boolean }
  | { t: 'in'; k: InputKind }
  | { t: 'chat'; text: string }
  | { t: 'typing'; on: boolean }
  | { t: 'fillai' }
  | { t: 'ping'; c?: number };

export interface LobbyInfo {
  code: string; level: Level; quick: boolean; phase: Phase; seats: SeatInfo[]; host: number;
  expiresAt: number; fillAt: number; chatBudget: boolean; round: number; rounds: number;
}

export type ServerMsg =
  | { t: 'joined'; code: string; seat: number; token: string; spectator: boolean }
  | { t: 'lobby'; info: LobbyInfo }
  | { t: 'countdown'; n: number }
  | { t: 'round'; round: number; rounds: number; level: Level; roundTicks: number }
  | { t: 'snap'; s: Snapshot; round: number; typing: boolean[] }
  | { t: 'chat'; m: ChatMsg; left?: number }
  | { t: 'roundend'; round: number; result: 'won' | 'timeout'; timeMs: number }
  | { t: 'matchend'; id: string; result: MatchResult; level: Level; code: string }
  | { t: 'err'; msg: string }
  | { t: 'pong'; c?: number };

/** Sanitise free text: strip control chars/ bidi overrides, collapse whitespace, cap length. */
export function cleanText(s: unknown, max: number): string {
  if (typeof s !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
