/** Featured replays page: top conversations. All server text is inserted with textContent, via textContent only (no HTML parsing). */
import { replayPage } from './urls';

interface Entry {
  rank: number; id: string; score: number; level: string; won: boolean; round: number;
  players: { name: string; kind: string }[]; stats: { messages: number; turns: number };
  snippet: { name: string; text: string }[];
}
function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
export function renderCard(e: Entry): HTMLElement {
  const card = el('article', 'sc-card');
  const head = el('div', 'sc-head');
  head.append(el('span', 'sc-rank', `#${e.rank}`), el('span', 'sc-players', e.players.map((p) => p.name).join(' · ')),
    el('span', 'sc-score', e.score > 0 ? `${e.score.toFixed(1)} pts` : 'no chat score'));
  const meta = el('div', 'sc-meta', `${e.level} · ${e.won ? 'trapped in round ' + e.round : 'escaped'} · ${e.stats.messages} messages · ${e.stats.turns} turns`);
  const quote = el('div', 'sc-quote');
  if (!e.snippet.length) quote.append(el('p', 'sc-empty', 'No chat in this game.'));
  for (const s of e.snippet) { const p = el('p'); p.append(el('b', undefined, s.name + ': '), document.createTextNode(s.text)); quote.append(p); }
  const link = el('a', 'sc-watch', 'Watch replay →');
  link.href = replayPage(e.id);
  card.append(head, meta, quote, link);
  return card;
}
export function renderList(root: HTMLElement, entries: Entry[]): void {
  root.replaceChildren(...(entries.length ? entries.map(renderCard)
    : [el('p', 'sc-empty', 'No featured replays yet. Finish a game with some chat and it could land here.')]));
}
if (typeof document !== 'undefined' && document.getElementById('sc-list')) {
  const root = document.getElementById('sc-list')!;
  fetch('/api/featured-replays').then((r) => { if (!r.ok) throw new Error(); return r.json(); })
    .then((d: { entries: Entry[] }) => renderList(root, d.entries))
    .catch(() => root.replaceChildren(el('p', 'sc-empty', 'Could not load featured replays.')));
}
