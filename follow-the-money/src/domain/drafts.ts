import type { Domain } from '../types';

export interface DraftInput { name: string; description: string; knownCompanies: string }

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** Stub for the "+ New domain" flow: creates an editable local draft profile (no agent bootstrap). */
export function createDraftDomain(input: DraftInput, existingIds: string[]): Domain {
  const name = input.name.trim().slice(0, 80);
  if (!name) throw new Error('A domain name is required.');
  const base = `draft-${slug(name) || 'domain'}`;
  let id = base;
  for (let n = 2; existingIds.includes(id); n++) id = `${base}-${n}`;
  const known = input.knownCompanies.split(/[\n,]/).map((s) => s.trim()).filter(Boolean).slice(0, 50);
  return {
    id,
    name,
    definition: input.description.trim().slice(0, 1000) || 'Draft domain — add a definition.',
    subSegments: [{ id: 'unassigned', name: 'Unassigned (edit me)', color: '#94a3b8', description: 'Sub-segments will be proposed by the Domain agent once a run is available.' }],
    draft: true,
    knownCompanies: known,
  };
}
