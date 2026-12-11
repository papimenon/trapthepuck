/** Client-side URLs. Must match the routes in src/server/index.ts exactly. */
export type ExportFormat = 'json' | 'md' | 'csv';

export const replayPage = (id: string): string => `/replay/?id=${encodeURIComponent(id)}`;
export const replayApi = (id: string): string => `/api/replay/${encodeURIComponent(id)}`;
export const exportApi = (id: string, format: ExportFormat): string => `/api/export/${encodeURIComponent(id)}?format=${format}`;

export interface BootParams { code: string | null; kind: 'human' | 'agent' | 'spectator'; view: 'text' | '' }

/** ?kind=spectator (or the legacy ?spectate=1) joins as a spectator; never takes a seat. */
export function parseBoot(search: string): BootParams {
  const q = new URLSearchParams(search);
  const rawCode = q.get('code');
  const k = q.get('kind');
  const kind = k === 'spectator' || !!q.get('spectate') ? 'spectator' : k === 'agent' ? 'agent' : 'human';
  return { code: rawCode && /^[A-Za-z]{4}$/.test(rawCode) ? rawCode : null, kind, view: q.get('view') === 'text' ? 'text' : '' };
}
