import { Chip } from './common';

const PROVIDERS = [
  { name: 'Crunchbase', note: 'Company and funding-round records.' },
  { name: 'PitchBook', note: 'Licensed deal, investor and fund data.' },
  { name: 'CB Insights', note: 'Market maps and funding signals.' },
  { name: 'SEC EDGAR', note: 'Regulatory filings (e.g. Form D) — a primary source.' },
] as const;

const ROUTE = ['API', 'Official connector', 'Browser session'] as const;

export function AccountsView() {
  return (
    <section aria-labelledby="acc-h" className="page">
      <h2 id="acc-h">Accounts</h2>
      <p className="notice">Stub screen. Nothing is connected, no credentials are collected or stored, and no requests are made to these providers in the MVP. This page documents the intended behaviour.</p>
      <div className="cards">
        {PROVIDERS.map((p) => (
          <article key={p.name} className="card" aria-label={p.name}>
            <header><h3>{p.name}</h3> <Chip>disconnected</Chip></header>
            <p className="muted small">{p.note}</p>
            <h4>Route order</h4>
            <ol className="route">{ROUTE.map((r, i) => <li key={r}><span className="route-n">{i + 1}</span> {r}{i === 0 ? <span className="muted"> (preferred)</span> : i === 2 ? <span className="muted"> (last resort)</span> : null}</li>)}</ol>
            <label className="switch"><input type="checkbox" role="switch" checked={false} disabled readOnly /><span className="switch-track" aria-hidden="true" /><span className="switch-label">Enabled (off by default)</span></label>
            <button type="button" className="btn" disabled>Connect (not available in MVP)</button>
          </article>
        ))}
      </div>
      <h3>Guardrails</h3>
      <ul className="guardrails">
        <li>Off by default; each provider is enabled explicitly per workspace.</li>
        <li>Always tries the cheapest sanctioned route first: API, then the official connector, then a user-driven browser session.</li>
        <li>Respects each provider's terms of service and licence scope; licensed data is not re-shared outside its visibility label.</li>
        <li>No credentials are handled by this app. Real connectors would use delegated, revocable access and never store passwords.</li>
        <li>Everything retrieved becomes a <em>claim</em> with a source URL and retrieval date, and passes the same merge rules.</li>
        <li>Rate limits and an audit log of every retrieval are part of the design.</li>
      </ul>
    </section>
  );
}
