// Public leaderboard page: fetches /api/leaderboard and renders with textContent only (names are untrusted).
interface Seat { name: string; kind: string }
interface Row { seats: Seat[]; matches: number; wins: number; winRate: number; bestCaptureMs: number | null; avgCaptureMs: number | null; rank: number | null; provisional: boolean }
interface Overview { total: number; shown?: number; minGames: number; rows: Row[] }

export const trioName = (seats: Seat[]): string => seats.map((s) => s.name).join(' + ');
export const fmtTime = (ms: number | null): string => ms === null ? '–' : `${(ms / 1000).toFixed(1)} s`;
export const fmtRate = (r: number): string => `${Math.round(r * 100)}%`;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, cls?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}
function cells(row: Row): HTMLTableRowElement {
  const tr = el('tr', undefined, row.provisional ? 'prov' : undefined);
  tr.append(el('td', row.rank === null ? '–' : String(row.rank), 'num'));
  tr.append(el('th', trioName(row.seats) + (row.provisional ? ' · provisional' : ''), 'trio'));
  for (const v of [String(row.matches), String(row.wins), fmtRate(row.winRate), fmtTime(row.bestCaptureMs), fmtTime(row.avgCaptureMs)]) tr.append(el('td', v, 'num'));
  tr.querySelector('th')!.setAttribute('scope', 'row');
  return tr;
}
export function render(data: Overview, root: Document = document): void {
  const $ = (id: string) => root.getElementById(id)!;
  $('lb-total').textContent = String(data.total);
  $('min').textContent = String(data.minGames);
  const body = $('lb-body'); body.replaceChildren();
  for (const r of data.rows) body.append(cells(r));
  $('lb-status').textContent = data.rows.length ? '' : (data.total ? 'No trios match this filter yet.' : 'No completed games yet.');
  $('lb-status').classList.toggle('hidden', data.rows.length > 0);
}
/** Clear stale rows/totals so an error never sits above old data. */
export function clear(root: Document = document): void {
  root.getElementById('lb-total')!.textContent = '–';
  root.getElementById('lb-body')!.replaceChildren();
}
/** Wire the selects to the API. Only the latest request may render (success or failure). */
export function mount(root: Document = document, fetchFn: typeof fetch = fetch): () => Promise<void> {
  let generation = 0, controller: AbortController | undefined;
  const status = root.getElementById('lb-status')!;
  const load = async (): Promise<void> => {
    const mine = ++generation;
    controller?.abort(); controller = new AbortController();
    const diff = (root.getElementById('lb-diff') as HTMLSelectElement).value;
    try {
      const res = await fetchFn(`/api/leaderboard?difficulty=${encodeURIComponent(diff || 'all')}`, { signal: controller.signal });
      if (!res.ok) throw new Error(String(res.status));
      const data = await res.json() as Overview;
      if (mine === generation) render(data, root);
    } catch {
      if (mine !== generation) return;
      clear(root);
      status.textContent = 'Could not load the leaderboard.'; status.classList.remove('hidden');
    }
  };
  root.getElementById('lb-diff')!.addEventListener('change', () => void load());
  return load;
}
if (typeof document !== 'undefined' && document.getElementById('lb-body')) void mount()();
