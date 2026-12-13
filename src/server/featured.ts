import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { MatchRecord, ParticipantKind } from '../shared/protocol';
import { scoreConversation, snippet, type ConversationScore, type Snippet } from './conversation';
import { roster } from './leaderboard';

export const FEATURED_SIZE = 5;
export interface FeaturedEntry {
  id: string; score: number; level: MatchRecord['level']; won: boolean; round: number; finishedAt: number;
  players: { name: string; kind: ParticipantKind }[]; stats: Omit<ConversationScore, 'score'>; snippet: Snippet[];
}
/** Higher score first; ties go to the earlier game, then id, so ordering is total and deterministic. */
const better = (a: FeaturedEntry, b: FeaturedEntry): number => b.score - a.score || a.finishedAt - b.finishedAt || a.id.localeCompare(b.id);

export function featuredEntry(record: MatchRecord): FeaturedEntry | null {
  try { return buildEntry(record); } catch { return null; } // a malformed saved match must never block startup or a finish
}
const num = (v: unknown): boolean => typeof v === 'number' && Number.isFinite(v);
const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object';
/**
 * Only matches whose replay data is fully well-formed may be featured, so "Watch replay" can never land on a
 * record the viewer chokes on. Replay data is served as stored, so we exclude rather than sanitize.
 */
export function isWatchable(record: MatchRecord): boolean {
  return Array.isArray(record.chat) && record.chat.every((m) => obj(m) && num(m.id) && num(m.tick) && num(m.round) && Number.isInteger(m.seat) &&
      typeof m.name === 'string' && typeof m.kind === 'string' && typeof m.text === 'string' && (m.system === undefined || typeof m.system === 'boolean')) &&
    (record.participants === undefined || (Array.isArray(record.participants) && record.participants.every((p) => obj(p) && Number.isInteger(p.seat) &&
      typeof p.name === 'string' && typeof p.kind === 'string' && num(p.round) && num(p.tick)))) &&
    Array.isArray(record.seats) && record.seats.every((x) => obj(x) && typeof x.name === 'string' && typeof x.kind === 'string');
}
function buildEntry(record: MatchRecord): FeaturedEntry | null {
  if (record.aborted || !isWatchable(record)) return null;
  const { score, ...stats } = scoreConversation(record.chat);
  return { id: record.id, score, level: record.level, won: record.result.won, round: record.result.round, finishedAt: record.finishedAt,
    players: roster(record).map((p) => ({ name: p.name, kind: p.kind })), stats, snippet: snippet(record.chat) };
}

/** Top-N leaderboard persisted to <dataDir>/featured/top.json (a subfolder, so match-log scanners of the data dir never see it). */
export class FeaturedStore {
  private list: FeaturedEntry[] = [];
  private chain: Promise<void> = Promise.resolve();
  private file: string;
  constructor(private directory: string) { this.file = join(directory, 'featured', 'top.json'); }

  get entries(): readonly FeaturedEntry[] { return this.list; }

  /**
   * Reconcile on startup. Match files and this index are written independently, so either may be missing
   * the other's latest write. The stored matches are the source of truth: rebuild the top-N from them in
   * finish order (the same order live inserts used), then rewrite the index if it disagreed.
   */
  async load(existing: Iterable<MatchRecord>): Promise<void> {
    let before = '';
    try { before = JSON.stringify((JSON.parse(await readFile(this.file, 'utf8')) as { entries?: unknown }).entries ?? null); }
    catch { /* absent or corrupt: treated as out of date */ }
    this.list = [];
    const ordered = [...existing].sort((a, b) => a.finishedAt - b.finishedAt || a.id.localeCompare(b.id));
    for (const record of ordered) this.consider(record, false);
    if (JSON.stringify(this.list) !== before) await this.persist();
  }

  /** Synchronous in-memory update (so concurrent finishes cannot interleave); writes are serialized after. */
  consider(record: MatchRecord, persist = true): boolean {
    const entry = featuredEntry(record);
    if (!entry || this.list.some((e) => e.id === entry.id)) return false;
    if (this.list.length >= FEATURED_SIZE && better(entry, this.list[this.list.length - 1]) >= 0) return false;
    this.list = [...this.list, entry].sort(better).slice(0, FEATURED_SIZE);
    if (persist) void this.persist();
    return true;
  }

  persist(): Promise<void> {
    const run = async () => {
      await mkdir(join(this.directory, 'featured'), { recursive: true, mode: 0o700 });
      const tmp = `${this.file}.tmp`;
      await writeFile(tmp, JSON.stringify({ entries: this.list }, null, 2) + '\n', { mode: 0o600 });
      await rename(tmp, this.file);
    };
    // Each write snapshots the state current at write time, so the last write always wins with the newest list.
    this.chain = this.chain.then(run).catch(() => { console.error('Featured replays persistence failed'); });
    return this.chain;
  }
  flush(): Promise<void> { return this.chain; }
}
