import { useRef, useState } from 'react';
import { useDialogFocus } from './focusTrap';
import { createDraftDomain } from '../domain/drafts';
import type { Domain } from '../types';

export function NewDomainDialog({ existingIds, onCreate, onCancel }: { existingIds: string[]; onCreate: (d: Domain) => void; onCancel: () => void }) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [known, setKnown] = useState('');
  const ref = useRef<HTMLFormElement>(null);
  useDialogFocus(ref, onCancel);
  return (
    <div className="modal-back" role="presentation">
      <form ref={ref} className="modal" role="dialog" aria-modal="true" aria-labelledby="nd-h" onSubmit={(e) => { e.preventDefault(); if (name.trim()) onCreate(createDraftDomain({ name, description, knownCompanies: known }, existingIds)); }}>
        <h2 id="nd-h">New domain (draft)</h2>
        <p className="muted small">Creates an editable local draft profile stored in this browser. It is a stub: no agents run, so there is no data until a backend is wired in.</p>
        <label>Name <input autoFocus required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label>Description <textarea rows={3} maxLength={1000} value={description} onChange={(e) => setDescription(e.target.value)} /></label>
        <label>Known companies <span className="muted">(comma or newline separated)</span> <textarea rows={3} value={known} onChange={(e) => setKnown(e.target.value)} /></label>
        <div className="row end">
          <button type="button" className="btn btn-ghost" onClick={onCancel}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={!name.trim()}>Create draft</button>
        </div>
      </form>
    </div>
  );
}

export function DraftPanel({ domain, onChange, onDelete }: { domain: Domain; onChange: (d: Domain) => void; onDelete: () => void }) {
  return (
    <section className="page" aria-labelledby="draft-h">
      <h2 id="draft-h">{domain.name} <span className="chip chip-violet">draft</span></h2>
      <p className="notice">Draft domain profile, saved locally. No agent bootstrap exists in the MVP, so there is no network yet. Edit the profile below; when a backend is added, the Domain agent would propose sub-segments, default filters and a first set of startups from this profile.</p>
      <div className="form">
        <label>Name <input value={domain.name} maxLength={80} onChange={(e) => onChange({ ...domain, name: e.target.value })} /></label>
        <label>Definition <textarea rows={4} value={domain.definition} maxLength={1000} onChange={(e) => onChange({ ...domain, definition: e.target.value })} /></label>
        <label>Known companies <textarea rows={5} value={(domain.knownCompanies ?? []).join('\n')} onChange={(e) => onChange({ ...domain, knownCompanies: e.target.value.split('\n').map((s) => s.trim()).filter(Boolean) })} /></label>
        <div className="row"><button type="button" className="btn btn-danger" onClick={onDelete}>Delete draft</button></div>
      </div>
    </section>
  );
}
