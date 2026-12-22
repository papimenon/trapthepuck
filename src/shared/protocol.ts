import { JUMP_TICKS_V2, type InputKind, type Level, type RoundLog, type Snapshot } from '../sim';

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
/** After a successful capture the room stays open this long so participants can optionally exchange celebratory chat. */
export const CELEBRATION_MS = 10_000;
export const NAME_MAX = 16;
export const NAME_REQUIRED = 'Name required';
export const INSTRUCTION = 'Work together.';

export type ParticipantKind = 'human' | 'agent' | 'auto';
export type Phase = 'lobby' | 'countdown' | 'playing' | 'between' | 'celebrating' | 'over';

export interface SeatInfo { filled: boolean; name: string; kind: ParticipantKind; connected: boolean }
export interface ChatMsg {
  id: number; tick: number; round: number; seat: number; // seat -1 => system
  name: string; kind: ParticipantKind; text: string; system?: boolean;
}

export interface MatchResult { won: boolean; round: number; timeMs: number }
export interface ParticipantChange { seat: number; name: string; kind: ParticipantKind; round: number; tick: number }

/**
 * Records written with this value use the current level scheme (easy/standard/hard as documented).
 * 3: standard relocates every 18 s (scheme 2: 10 s). Absent: pre-revision levels.
 */
export const LEVEL_SCHEME = 3;

export interface MatchRecord {
  /** Absent on records saved before the difficulty revision (legacy scheme, see migrateLegacyRecord). */
  levelScheme?: number;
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
  | { t: 'ping'; c?: number };

export interface LobbyInfo {
  code: string; level: Level; quick: boolean; phase: Phase; seats: SeatInfo[]; host: number;
  expiresAt: number; chatBudget: boolean; round: number; rounds: number;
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
  | { t: 'closed'; reason: 'lobby-timeout'; msg: string }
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

/**
 * Legacy scheme (no `levelScheme`): easy = every seat drives at once, standard = one driver / still puck,
 * hard = one driver + puck jump every 30 s. Legacy `standard` is identical to the new `easy` (same seeded
 * RNG draws), so it migrates losslessly and still replays exactly. Legacy `easy`/`hard` cannot be
 * replayed by the current sim, so they return null (callers skip them; files are left untouched on disk).
 */
export function migrateLegacyRecord(record: MatchRecord): MatchRecord | null {
  if (record.levelScheme === LEVEL_SCHEME) return record;
  if (record.levelScheme === 2) {
    // Scheme 2: same levels, but standard relocated the puck every 10 s. Pin that per round so it replays exactly.
    return { ...record, levelScheme: LEVEL_SCHEME, rounds: record.rounds.map((r) => (r.level === 'standard' ? { ...r, jumpTicks: JUMP_TICKS_V2 } : r)) };
  }
  if (record.levelScheme !== undefined || record.level !== 'standard') return null;
  return { ...record, levelScheme: LEVEL_SCHEME, level: 'easy', rounds: record.rounds.map((r) => ({ ...r, level: 'easy' as const })) };
}

export class ReplayRecordError extends Error {}

/**
 * Validate and migrate a record opened in the replay viewer (uploaded file or fetched by id).
 * Legacy `standard` becomes `easy`; legacy `easy`/`hard` are rejected because replaying them under the
 * current rules would silently show a different game.
 */
export function prepareReplayRecord(raw: unknown): MatchRecord {
  const r = raw as MatchRecord | null;
  if (!r || typeof r !== 'object' || !Array.isArray(r.rounds) || typeof r.level !== 'string') throw new ReplayRecordError('Not a valid match file');
  const migrated = migrateLegacyRecord(r);
  if (!migrated) throw new ReplayRecordError(`This match was recorded with the retired "${r.level}" difficulty and can no longer be replayed`);
  if (!migrated.rounds.every((x) => ['easy', 'standard', 'hard'].includes(x.level))) throw new ReplayRecordError('Not a valid match file');
  return migrated;
}
