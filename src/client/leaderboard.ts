// Public leaderboard page: fetches /api/leaderboard and renders with textContent only (names are untrusted).
interface Seat { name: string; kind: string }
interface Row { seats: Seat[]; matches: number; wins: number; winRate: number; bestCaptureMs: number | null; avgCaptureMs: number | null; rank: number | null; provisional: boolean }
interface Overview { total: number; shown?: number; minGames: number; rows: Row[]; levels: Record<string, { total: number; leaders: Row[] }> }

export const LEVEL_NAMES = ['easy', 'standard', 'hard'] as const;
export const trioName = (seats: Seat[]): string => seats.map((s) => s.name).join(' + ');
export const fmtTime = (ms: number | null): string => ms === null ? '–' : `${(ms / 1000).toFixed(1)} s`;
export const fmtRate = (r: number): string => `${Math.round(r * 100)}%`;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, cls?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}
function cells(row: Row, withRank: boolean): HTMLTableRowElement {
  const tr = el('tr', undefined, row.provisional ? 'prov' : undefined);
  if (withRank) tr.append(el('td', row.rank === null ? '–' : String(row.rank), 'num'));
  tr.append(el('th', trioName(row.seats) + (row.provisional ? ' · provisional' : ''), 'trio'));
  for (const v of [String(row.matches), String(row.wins), fmtRate(row.winRate), fmtTime(row.bestCaptureMs), fmtTime(row.avgCaptureMs)]) tr.append(el('td', v, 'num'));
  tr.querySelector('th')!.setAttribute('scope', 'row');
  return tr;
}
function table(caption: string, rows: Row[], withRank: boolean): HTMLTableElement {
  const t = el('table', undefined, 'lb');
  t.append(el('caption', caption, 'sr-only'));
  const head = el('tr');
  for (const [h, num] of [['#', true], ['Trio', false], ['Games', true], ['Wins', true], ['Win rate', true], ['Best time', true], ['Avg time', true]] as const) {
    if (h === '#' && !withRank) continue;
    const th = el('th', h, num ? 'num' : undefined); th.scope = 'col'; head.append(th);
  }
  const thead = el('thead'); thead.append(head); t.append(thead);
  const body = el('tbody');
  for (const r of rows) body.append(cells(r, withRank));
  t.append(body);
  return t;
}
export function render(data: Overview, root: Document = document): void {
  const $ = (id: string) => root.getElementById(id)!;
  $('lb-total').textContent = String(data.total);
  $('min').textContent = String(data.minGames);
  const body = $('lb-body'); body.replaceChildren();
  for (const r of data.rows) body.append(cells(r, true));
  $('lb-status').textContent = data.rows.length ? '' : (data.total ? 'No trios match this filter yet.' : 'No completed games yet.');
  $('lb-status').classList.toggle('hidden', data.rows.length > 0);
  const leaders = $('lb-levels'); leaders.replaceChildren();
  for (const level of LEVEL_NAMES) {
    const info = data.levels[level] ?? { total: 0, leaders: [] };
    const sec = el('section', undefined, 'lb-level');
    sec.append(el('h3', `${level} · ${info.total} game${info.total === 1 ? '' : 's'}`));
    if (info.leaders.length) sec.append(table(`Leading trios, ${level}`, info.leaders, true));
    else sec.append(el('p', `No trio has ${data.minGames}+ games at ${level} yet.`, 'muted'));
    leaders.append(sec);
  }
}
/** Clear stale rows/totals so an error never sits above old data. */
export function clear(root: Document = document): void {
  root.getElementById('lb-total')!.textContent = '–';
  root.getElementById('lb-body')!.replaceChildren();
  root.getElementById('lb-levels')!.replaceChildren();
}
/** Wire the selects to the API. Only the latest request may render (success or failure). */
export function mount(root: Document = document, fetchFn: typeof fetch = fetch): () => Promise<void> {
  let generation = 0, controller: AbortController | undefined;
  const status = root.getElementById('lb-status')!;
  const load = async (): Promise<void> => {
    const mine = ++generation;
    controller?.abort(); controller = new AbortController();
    const kind = (root.getElementById('lb-kind') as HTMLSelectElement).value;
    const diff = (root.getElementById('lb-diff') as HTMLSelectElement).value;
    try {
      const res = await fetchFn(`/api/leaderboard?kind=${encodeURIComponent(kind)}&difficulty=${encodeURIComponent(diff || 'all')}`, { signal: controller.signal });
      if (!res.ok) throw new Error(String(res.status));
      const data = await res.json() as Overview;
      if (mine === generation) render(data, root);
    } catch {
      if (mine !== generation) return;
      clear(root);
      status.textContent = 'Could not load the leaderboard.'; status.classList.remove('hidden');
    }
  };
  for (const id of ['lb-kind', 'lb-diff']) root.getElementById(id)!.addEventListener('change', () => void load());
  return load;
}
if (typeof document !== 'undefined' && document.getElementById('lb-body')) void mount()();
