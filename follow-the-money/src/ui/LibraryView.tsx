import { useState } from 'react';
import { KEYS, loadValidated, saveJSON } from '../domain/storage';
import { isLibraryItemShape, validList } from '../domain/validate';
import { SOURCE_LABEL } from '../domain/sources';
import type { SourceType } from '../types';

export interface LibraryItem { id: string; fileName: string; size: number; mime: string; sourceType: SourceType; visibility: 'private' | 'team' | 'org'; confidentiality: 'public' | 'internal' | 'confidential' | 'restricted'; addedAt: string }

const SOURCE_TYPES: SourceType[] = ['regulatory_filing', 'licensed_db', 'company_press', 'investor_site', 'major_news', 'trade_press', 'blog_social'];

export function LibraryView({ today }: { today: string }) {
  const [items, setItems] = useState<LibraryItem[]>(() => loadValidated(KEYS.library, (r) => validList<LibraryItem>(r, isLibraryItemShape)));
  const [file, setFile] = useState<File | null>(null);
  const [sourceType, setSourceType] = useState<SourceType>('trade_press');
  const [visibility, setVisibility] = useState<LibraryItem['visibility']>('private');
  const [conf, setConf] = useState<LibraryItem['confidentiality']>('internal');
  const [fileKey, setFileKey] = useState(0);

  const persist = (next: LibraryItem[]) => { setItems(next); saveJSON(KEYS.library, next); };
  return (
    <section aria-labelledby="lib-h" className="page">
      <h2 id="lib-h">Library</h2>
      <p className="notice">Upload stub: only <strong>metadata</strong> (file name, size, type, labels) is stored in this browser. File contents are never read, parsed or uploaded anywhere in the MVP.</p>
      <form className="form" onSubmit={(e) => {
        e.preventDefault();
        if (!file) return;
        persist([{ id: `lib-${Date.now()}`, fileName: file.name.slice(0, 200), size: file.size, mime: file.type || 'unknown', sourceType, visibility, confidentiality: conf, addedAt: today }, ...items]);
        setFile(null);
        setFileKey((k) => k + 1);
      }}>
        <label>File <input key={fileKey} type="file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
        <label>Source type
          <select value={sourceType} onChange={(e) => setSourceType(e.target.value as SourceType)}>{SOURCE_TYPES.map((t) => <option key={t} value={t}>{SOURCE_LABEL[t]}</option>)}</select>
        </label>
        <label>Visibility
          <select value={visibility} onChange={(e) => setVisibility(e.target.value as LibraryItem['visibility'])}><option value="private">Private (only me)</option><option value="team">Team</option><option value="org">Organisation</option></select>
        </label>
        <label>Confidentiality label
          <select value={conf} onChange={(e) => setConf(e.target.value as LibraryItem['confidentiality'])}><option value="public">Public</option><option value="internal">Internal</option><option value="confidential">Confidential</option><option value="restricted">Restricted</option></select>
        </label>
        <button type="submit" className="btn btn-primary" disabled={!file}>Add to library (metadata only)</button>
      </form>
      <div className="table-wrap">
        <table>
          <caption>Library items ({items.length})</caption>
          <thead><tr><th scope="col">File</th><th scope="col">Source type</th><th scope="col">Visibility</th><th scope="col">Confidentiality</th><th scope="col">Size</th><th scope="col">Added</th><th scope="col"><span className="sr-only">Remove</span></th></tr></thead>
          <tbody>
            {items.map((it) => (
              <tr key={it.id}><td>{it.fileName}</td><td>{SOURCE_LABEL[it.sourceType]}</td><td>{it.visibility}</td><td>{it.confidentiality}</td><td>{(it.size / 1024).toFixed(1)} KB</td><td>{it.addedAt}</td>
                <td><button type="button" className="btn btn-ghost" onClick={() => persist(items.filter((x) => x.id !== it.id))} aria-label={`Remove ${it.fileName}`}>Remove</button></td></tr>
            ))}
            {items.length === 0 && <tr><td colSpan={7} className="muted">Nothing here yet. Items you add stay in this browser (localStorage).</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}
