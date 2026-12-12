/** Client-side URLs. Must match the routes in src/server/index.ts exactly. */
export type ExportFormat = 'json' | 'md' | 'csv';

export const replayPage = (id: string): string => `/replay/?id=${encodeURIComponent(id)}`;
export const replayApi = (id: string): string => `/api/replay/${encodeURIComponent(id)}`;
export const exportApi = (id: string, format: ExportFormat): string => `/api/export/${encodeURIComponent(id)}?format=${format}`;

export interface BootParams { code: string | null; kind: 'human' | 'agent' | 'spectator'; view: 'text' | ''; name: string | null }

/** ?kind=spectator (or the legacy ?spectate=1) joins as a spectator; never takes a seat. */
export function parseBoot(search: string): BootParams {
  const q = new URLSearchParams(search);
  const rawCode = q.get('code');
  const k = q.get('kind');
  const kind = k === 'spectator' || !!q.get('spectate') ? 'spectator' : k === 'agent' ? 'agent' : 'human';
  return { code: rawCode && /^[A-Za-z]{4}$/.test(rawCode) ? rawCode : null, kind, view: q.get('view') === 'text' ? 'text' : '', name: (q.get('name') ?? '').trim().slice(0, 16) || null };
}

export type CloseAction = { act: 'reconnect' | 'stop'; reason: string };
/** What the client does when its socket closes. 4001 must never auto-reconnect: two tabs holding one seat token would kick each other forever. */
export function closeAction(code: number, reason: string): CloseAction {
  if (code === 4001) return { act: 'stop', reason: 'This seat was taken over by another tab or window using the same seat token.' };
  if (code === 1000) return { act: 'stop', reason: reason || 'Match closed' };
  if (code === 1008) return { act: 'stop', reason: reason || 'Message rate exceeded' }; // retrying a rate-limit close only repeats it
  return { act: 'reconnect', reason: reason || `Connection lost (${code})` };
}
