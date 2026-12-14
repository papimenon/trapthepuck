import { useEffect, useMemo, useState } from 'react';
import type { WikiPage } from '../domain/wiki';
import type { Claim } from '../types';
import { Markdown } from './Markdown';
import type { MergeIntent } from '../domain/corrections';

export function WikiView({ pages, corrections, mergeIntents, onRemoveCorrection, nameOf, focusId }: {
  pages: WikiPage[]; corrections: Claim[]; mergeIntents: MergeIntent[]; onRemoveCorrection: (id: string) => void; nameOf: (id: string) => string; focusId: string | null;
}) {
  const [pageId, setPageId] = useState('state');
  useEffect(() => {
    if (focusId && pages.some((p) => p.id === focusId)) setPageId(focusId);
  }, [focusId, pages]);
  const page = pages.find((p) => p.id === pageId) ?? pages[0];
  const groups = useMemo(() => {
    const g = new Map<string, WikiPage[]>();
    for (const p of pages) g.set(p.group, [...(g.get(p.group) ?? []), p]);
    return [...g.entries()];
  }, [pages]);
  const byName = new Map(pages.map((p) => [p.title, p.id]));
  return (
    <section aria-labelledby="wiki-h" className="wiki">
      <nav aria-label="Wiki pages" className="wiki-nav">
        <h2 id="wiki-h">Wiki</h2>
        {groups.map(([g, ps]) => (
          <div key={g}>
            <h3>{g}</h3>
            <ul>{ps.map((p) => <li key={p.id}><button type="button" className={p.id === page?.id ? 'on' : ''} aria-current={p.id === page?.id ? 'page' : undefined} onClick={() => setPageId(p.id)}>{p.group === 'State of knowledge' ? 'State of knowledge' : p.title}</button></li>)}</ul>
          </div>
        ))}
      </nav>
      <article className="wiki-page" aria-label={page?.title}>
        {page && <Markdown source={page.markdown} onLink={(name) => { const id = byName.get(name); if (id) setPageId(id); }} />}
        {page?.id === 'state' && (
          <>
            <h3>Your corrections ({corrections.length})</h3>
            {corrections.length === 0 ? <p className="muted small">No user corrections. Flag a wrong edge from an entity's detail panel; it will appear here and override all sources.</p> : (
              <ul className="plain">
                {corrections.map((c) => (
                  <li key={c.id}>{c.relation === 'round_participation' ? `Edge ${nameOf(c.value.investorId)} ↔ round ${c.subject}: ${c.userAction}` : `Amount for ${c.subject}: ${c.value}`} <span className="muted">· {c.retrievedAt}</span> <button type="button" className="linkish" onClick={() => onRemoveCorrection(c.id)}>Undo</button></li>
                ))}
              </ul>
            )}
            <h3>Recorded merge intents ({mergeIntents.length})</h3>
            {mergeIntents.length === 0 ? <p className="muted small">None. Merge-duplicate is a stub that only records intent.</p> : <ul className="plain">{mergeIntents.map((m) => <li key={m.id}>Keep <strong>{nameOf(m.keepId)}</strong>, merge in <strong>{nameOf(m.mergeId)}</strong> <span className="muted">· {m.createdAt} · not applied (stub)</span></li>)}</ul>}
          </>
        )}
      </article>
    </section>
  );
}
