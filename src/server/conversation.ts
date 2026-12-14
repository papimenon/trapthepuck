import type { ChatMsg } from '../shared/protocol';

/** Pure, deterministic "how interesting was the conversation" score computed from a match's chat. */
export interface ConversationScore {
  score: number; messages: number; speakers: number; turns: number; words: number; diversity: number; balance: number; spamRatio: number;
}
const ZERO: ConversationScore = { score: 0, messages: 0, speakers: 0, turns: 0, words: 0, diversity: 0, balance: 0, spamRatio: 0 };
const norm = (text: string): string => text.toLowerCase().replace(/\s+/g, ' ').trim();
const wordsOf = (text: string): string[] => norm(text).match(/[\p{L}\p{N}']+/gu) ?? [];
const round2 = (n: number): number => Math.round(n * 100) / 100;

/** Minimum bar for a conversation to count at all: >= 3 real messages and >= 2 distinct participants. */
export const MIN_MESSAGES = 3;

/** Persisted logs are untrusted-ish: skip entries that are not well-formed chat messages instead of throwing. */
const valid = (m: unknown): m is ChatMsg => !!m && typeof m === 'object' && typeof (m as ChatMsg).text === 'string' &&
  Number.isInteger((m as ChatMsg).seat) && typeof (m as ChatMsg).name === 'string';

export function scoreConversation(chat: readonly ChatMsg[]): ConversationScore {
  const real = chat.filter((m) => valid(m) && !m.system && m.seat >= 0 && norm(m.text).length > 0);
  if (real.length === 0) return ZERO;
  // Spam: a speaker repeating text they already said (normalized) adds nothing.
  const seen = new Set<string>();
  const kept: ChatMsg[] = [];
  for (const m of real) {
    const key = `${m.seat}\0${norm(m.text)}`;
    if (!seen.has(key)) { seen.add(key); kept.push(m); }
  }
  const spamRatio = 1 - kept.length / real.length;
  const perSeat = new Map<number, number>();
  for (const m of kept) perSeat.set(m.seat, (perSeat.get(m.seat) ?? 0) + 1);
  const speakers = perSeat.size;
  let turns = 0;
  for (let i = 1; i < kept.length; i++) if (kept[i].seat !== kept[i - 1].seat) turns++;
  const tokens = kept.flatMap((m) => wordsOf(m.text));
  const diversity = tokens.length ? new Set(tokens).size / tokens.length : 0;
  const counts = [...perSeat.values()];
  const balance = speakers > 1 ? Math.min(...counts) / Math.max(...counts) : 0;
  const chars = kept.reduce((n, m) => n + Math.min(norm(m.text).length, 200), 0);
  const base = {
    messages: kept.length, speakers, turns, words: tokens.length,
    diversity: round2(diversity), balance: round2(balance), spamRatio: round2(spamRatio),
  };
  if (kept.length < MIN_MESSAGES || speakers < 2) return { ...ZERO, ...base };
  const raw =
    2 * Math.min(kept.length, 30) +            // volume (capped)
    3 * Math.min(turns, 25) +                  // back-and-forth
    20 * balance +                             // both sides participate
    0.05 * Math.min(chars, 2000) +             // substance (capped)
    30 * diversity * Math.min(tokens.length, 60) / 60; // varied vocabulary, scaled so tiny samples can't max out
  return { ...base, score: round2(raw * (1 - spamRatio) ** 2) };
}

export interface Snippet { name: string; text: string }
export function snippet(chat: readonly ChatMsg[], max = 3, width = 140): Snippet[] {
  return chat.filter((m) => valid(m) && !m.system && m.seat >= 0 && norm(m.text).length > 0)
    .slice().sort((a, b) => b.text.length - a.text.length || a.id - b.id).slice(0, max)
    .sort((a, b) => a.id - b.id)
    .map((m) => ({ name: m.name, text: norm(m.text).length > width ? norm(m.text).slice(0, width - 1) + '…' : norm(m.text) }));
}
