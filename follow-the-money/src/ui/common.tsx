import type { ReactNode } from 'react';
import type { ClaimStatus, Claim } from '../types';
import { SOURCE_LABEL } from '../domain/sources';
import { pct } from '../domain/format';

export function Chip({ children, tone = 'neutral', title }: { children: ReactNode; tone?: 'neutral' | 'teal' | 'amber' | 'red' | 'violet'; title?: string }) {
  return <span className={`chip chip-${tone}`} title={title}>{children}</span>;
}

const STATUS_TONE: Record<ClaimStatus, 'neutral' | 'teal' | 'amber' | 'red' | 'violet'> = {
  promoted: 'teal', corroborated: 'violet', proposed: 'neutral', disputed: 'amber', rejected: 'red',
};
export function StatusChip({ status }: { status: ClaimStatus }) {
  return <Chip tone={STATUS_TONE[status]}>{status === 'disputed' ? '⚠ disputed' : status}</Chip>;
}

export function Switch({ checked, onChange, label, small }: { checked: boolean; onChange: (v: boolean) => void; label: string; small?: boolean }) {
  return (
    <label className={`switch${small ? ' switch-sm' : ''}`}>
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="switch-track" aria-hidden="true" />
      <span className="switch-label">{label}</span>
    </label>
  );
}

export function safeHref(url: string): string | undefined {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : undefined;
  } catch {
    return undefined;
  }
}

export function SourceList({ claims, statuses, label }: { claims: Claim[]; statuses: Record<string, ClaimStatus>; label?: string }) {
  if (claims.length === 0) return <p className="muted small">No sources recorded.</p>;
  return (
    <ul className="sources" aria-label={label ?? 'Sources'}>
      {claims.map((c) => {
        const href = safeHref(c.sourceUrl);
        return (
          <li key={c.id}>
            <div className="src-head">
              <StatusChip status={statuses[c.id] ?? c.status} />
              <span className="src-type">{SOURCE_LABEL[c.sourceType]}</span>
              <span className="muted">· {c.publisher}</span>
            </div>
            <div className="src-meta">
              {href ? <a href={href} target="_blank" rel="noreferrer noopener">{c.sourceUrl}</a> : <span>{c.sourceUrl}</span>}
              <span className="muted"> · retrieved {c.retrievedAt} · confidence {pct(c.confidence)} · agent {c.agent}</span>
            </div>
            <blockquote>{c.evidence}</blockquote>
          </li>
        );
      })}
    </ul>
  );
}

export function Metric({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="metric" title={hint}>
      <div className="metric-value">{value}</div>
      <div className="metric-label">{label}</div>
    </div>
  );
}
