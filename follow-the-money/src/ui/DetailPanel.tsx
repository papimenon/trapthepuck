import { useState } from 'react';
import { coInvestors, type Comparison } from '../domain/compare';
import { formatUsd, pct, TIER_LABEL, TYPE_LABEL } from '../domain/format';
import type { Knowledge } from '../domain/knowledge';
import { momentumLabel, TIER_FORMULA } from '../domain/metrics';
import { SOURCE_LABEL } from '../domain/sources';
import type { View } from '../domain/view';
import type { Claim, Dataset, Domain, Investor, Participation, Startup } from '../types';
import { Chip, Metric, SourceList, StatusChip } from './common';

export interface DetailProps {
  dataset: Dataset;
  domain: Domain;
  knowledge: Knowledge;
  view: View;
  selectedId: string;
  onSelect: (id: string | null) => void;
  compareId: string | null;
  onCompare: (id: string | null) => void;
  comparison: Comparison | null;
  onFlag: (p: Participation) => void;
  onMergeStub: (keepId: string, mergeId: string) => void;
  asOf: string;
}

function claimsFor(k: Knowledge, p: Participation): Claim[] {
  return p.claimIds.map((id) => k.claimsById.get(id)).filter((c): c is Claim => !!c);
}

function AmountCell({ p }: { p: Participation }) {
  // Disputed amounts are not in the graph metrics; we show the competing values (with a warning) for transparency.
  if (p.amountDisputed) {
    return (
      <span className="disputed" title={`Disputed, excluded from totals: ${p.amountCandidates.map((c) => `${formatUsd(c.value)} (${c.publisher})`).join(' vs ')}`}>
        ⚠ {p.amountCandidates.map((c) => formatUsd(c.value)).join(' / ')}
      </span>
    );
  }
  if (p.amountUsd === null) return <span className="unknown" title="Amount unknown or not yet promoted">unknown</span>;
  return <>{formatUsd(p.amountUsd)}</>;
}

function DealRow({ p, k, who, onSelect, onFlag }: { p: Participation; k: Knowledge; who: { id: string; name: string }; onSelect: (id: string) => void; onFlag: (p: Participation) => void }) {
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const claims = claimsFor(k, p);
  return (
    <li className="deal">
      <div className="deal-main">
        <span className="deal-date">{p.date}</span>
        <button type="button" className="linkish" onClick={() => onSelect(who.id)}>{who.name}</button>
        <Chip>{p.stage}</Chip>
        <Chip tone={p.role === 'lead' ? 'teal' : 'neutral'}>{p.role}</Chip>
        <span className="deal-amt"><AmountCell p={p} /></span>
        {p.userOverride && <Chip tone="violet" title="A user correction overrides other sources">user override</Chip>}
      </div>
      <div className="deal-actions">
        <button type="button" className="linkish small" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Show'} {p.sourceCount} source{p.sourceCount === 1 ? '' : 's'}</button>
        {!confirm ? (
          <button type="button" className="linkish small danger" onClick={() => setConfirm(true)}>Flag wrong edge</button>
        ) : (
          <span className="confirm" role="alertdialog" aria-label="Confirm flagging edge">
            Create a user correction that removes this edge?
            <button type="button" className="btn btn-danger" onClick={() => { onFlag(p); setConfirm(false); }}>Flag it</button>
            <button type="button" className="btn btn-ghost" onClick={() => setConfirm(false)}>Cancel</button>
          </span>
        )}
      </div>
      {open && <SourceList claims={claims} statuses={k.merge.claimStatus} label={`Sources for ${who.name} ${p.stage}`} />}
    </li>
  );
}

function MergeStub({ id, candidates, onMergeStub }: { id: string; candidates: { id: string; name: string }[]; onMergeStub: (keep: string, merge: string) => void }) {
  const [target, setTarget] = useState('');
  const [done, setDone] = useState(false);
  return (
    <details className="merge-stub">
      <summary>Merge duplicate… (stub)</summary>
      <div className="row">
        <select value={target} onChange={(e) => { setTarget(e.target.value); setDone(false); }} aria-label="Duplicate entity to merge into this one">
          <option value="">Pick the duplicate…</option>
          {candidates.filter((c) => c.id !== id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <button type="button" className="btn" disabled={!target} onClick={() => { onMergeStub(id, target); setDone(true); }}>Record merge</button>
      </div>
      {done && <p className="muted small" role="status">Recorded locally as a merge intent. Stub: nothing is rewritten in this MVP; a backend would apply it.</p>}
    </details>
  );
}

export function DetailPanel(props: DetailProps) {
  const { dataset, selectedId } = props;
  const investor = dataset.investors.find((i) => i.id === selectedId);
  const startup = dataset.startups.find((s) => s.id === selectedId);
  return (
    <aside className="panel detail" aria-label="Details" aria-live="polite">
      <button type="button" className="btn btn-ghost close" onClick={() => props.onSelect(null)} aria-label="Close details">✕ Close</button>
      {investor && <InvestorDetail {...props} investor={investor} />}
      {startup && <StartupDetail {...props} startup={startup} />}
      {!investor && !startup && <p>Entity not found.</p>}
    </aside>
  );
}

function InvestorDetail({ dataset, domain, knowledge, view, onSelect, compareId, onCompare, comparison, onFlag, onMergeStub, investor, asOf }: DetailProps & { investor: Investor }) {
  const sIds = new Set(dataset.startups.filter((s) => s.domainId === domain.id).map((s) => s.id));
  const sMap = new Map(dataset.startups.map((s) => [s.id, s]));
  const parts = knowledge.participations.filter((p) => p.investorId === investor.id && sIds.has(p.startupId) && p.date <= asOf).sort((a, b) => (a.date < b.date ? 1 : -1));
  const allParts = knowledge.participations.filter((p) => sIds.has(p.startupId) && p.date <= asOf);
  const m = view.investorMetrics.get(investor.id);
  const tier = view.tiers.get(investor.id);
  const co = coInvestors(investor.id, allParts).slice(0, 6);
  const iMap = new Map(dataset.investors.map((i) => [i.id, i]));
  const otherInvestors = view.result.investors.filter((i) => i.id !== investor.id);
  return (
    <div>
      <h2 className="entity-name"><span className="shape shape-circle" aria-hidden="true" /> {investor.name}</h2>
      <div className="chips">
        <Chip>{TYPE_LABEL[investor.type]}</Chip>
        {tier && <Chip tone="amber" title={TIER_FORMULA}>{TIER_LABEL[tier.tier]} · rank {tier.rank}</Chip>}
        <Chip>{investor.hq ?? 'HQ unknown'}</Chip>
      </div>
      <div className="metrics">
        <Metric label="Capital deployed" value={formatUsd(m?.capitalDeployedUsd ?? 0)} hint="Sum of each round's amount split equally among its promoted participants" />
        <Metric label="Deals" value={m?.dealCount ?? 0} />
        <Metric label="Led (last 3y)" value={m?.ledLast3y ?? 0} />
        <Metric label="AUM" value={formatUsd(investor.aumUsd)} />
      </div>
      <p className="small"><strong>Stage focus:</strong> {investor.stageFocus.length ? investor.stageFocus.join(', ') : <span className="unknown">unknown</span>} · <strong>Exits ≥ $500M:</strong> {investor.exitsOver500M ?? <span className="unknown">unknown</span>}</p>
      {tier && (
        <details className="small">
          <summary>How is the tier computed?</summary>
          <p>{TIER_FORMULA}</p>
          <p className="muted">This investor: score {tier.score.toFixed(2)} (AUM pct {tier.components.aum === null ? 'unknown' : pct(tier.components.aum)}, led-3y pct {pct(tier.components.led3y)}, exits pct {tier.components.exits === null ? 'unknown' : pct(tier.components.exits)}).</p>
        </details>
      )}

      <h3>Deals ({parts.length})</h3>
      <ul className="deals">
        {parts.map((p) => <DealRow key={p.key} p={p} k={knowledge} who={{ id: p.startupId, name: sMap.get(p.startupId)?.name ?? p.startupId }} onSelect={onSelect} onFlag={onFlag} />)}
      </ul>

      <h3>Co-investors</h3>
      {co.length === 0 ? <p className="muted small">None in this domain.</p> : (
        <ul className="plain">
          {co.map((c) => <li key={c.investorId}><button type="button" className="linkish" onClick={() => onSelect(c.investorId)}>{iMap.get(c.investorId)?.name}</button> <span className="muted">· {c.sharedRounds} shared round{c.sharedRounds > 1 ? 's' : ''}</span></li>)}
        </ul>
      )}

      <h3>Compare</h3>
      <div className="row">
        <select value={compareId ?? ''} onChange={(e) => onCompare(e.target.value || null)} aria-label="Compare with another investor">
          <option value="">Compare with…</option>
          {otherInvestors.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
        </select>
        {compareId && <button type="button" className="btn btn-ghost" onClick={() => onCompare(null)}>Clear</button>}
      </div>
      {comparison && compareId && (
        <div className="compare" role="region" aria-label="Portfolio comparison">
          <p className="small"><span className="swatch" style={{ background: '#2dd4bf' }} /> only {investor.name}: <strong>{comparison.onlyA.length}</strong> · <span className="swatch" style={{ background: '#fbbf24' }} /> shared: <strong>{comparison.shared.length}</strong> · <span className="swatch" style={{ background: '#c084fc' }} /> only {iMap.get(compareId)?.name}: <strong>{comparison.onlyB.length}</strong></p>
          <p className="small muted">Shared: {comparison.shared.map((id) => sMap.get(id)?.name).join(', ') || 'none'}</p>
        </div>
      )}

      <h3>Source for profile facts</h3>
      <p className="small">{SOURCE_LABEL[investor.profileSource.type]} · {investor.profileSource.publisher} · <span className="muted">{investor.profileSource.url} · retrieved {investor.profileSource.retrievedAt} · confidence {pct(investor.profileSource.confidence)}</span></p>
      <MergeStub id={investor.id} candidates={dataset.investors} onMergeStub={onMergeStub} />
    </div>
  );
}

function StartupDetail({ dataset, domain, knowledge, view, onSelect, onFlag, onMergeStub, startup, asOf }: DetailProps & { startup: Startup }) {
  const iMap = new Map(dataset.investors.map((i) => [i.id, i]));
  const parts = knowledge.participations.filter((p) => p.startupId === startup.id && p.date <= asOf);
  const rounds = [...new Set(parts.map((p) => p.roundId))].map((id) => dataset.rounds.find((r) => r.id === id)!).sort((a, b) => (a.date < b.date ? -1 : 1));
  const m = view.startupMetrics.get(startup.id);
  const seg = domain.subSegments.find((s) => s.id === startup.subSegmentId);
  const startupRoundIds = new Set(dataset.rounds.filter((r) => r.startupId === startup.id).map((r) => r.id));
  const pendingCount = knowledge.participationFacts.filter((f) => f.status !== 'promoted' && f.status !== 'rejected' && startupRoundIds.has(f.roundId)).length;
  return (
    <div>
      <h2 className="entity-name"><span className="shape shape-square" style={{ background: seg?.color }} aria-hidden="true" /> {startup.name}</h2>
      <div className="chips">
        <Chip>{seg?.name ?? startup.subSegmentId}</Chip>
        <Chip>{m?.lastRoundStage ?? startup.maturity}</Chip>
        <Chip tone={startup.status === 'active' ? 'teal' : 'red'}>{startup.status.replace('_', ' ')}</Chip>
        {startup.context && <Chip tone="violet">context company</Chip>}
        <Chip>{startup.hq ?? 'HQ unknown'}</Chip>
      </div>
      <div className="metrics">
        <Metric label="Total raised" value={<>{formatUsd(m?.totalRaisedUsd ?? 0)}{m && m.unknownAmountRounds > 0 ? '+' : ''}</>} hint="Sum of known round amounts; '+' means some rounds are undisclosed or unpromoted" />
        <Metric label="Last round" value={m?.lastRoundDate ?? '—'} />
        <Metric label="Momentum" value={m ? `${momentumLabel(m.momentum)} · ${pct(m.momentum)}` : '—'} hint="Share of total raised in the last 24 months" />
        <Metric label="Investors" value={m?.investorCount ?? 0} />
      </div>
      <p className="small"><strong>Headcount:</strong> {startup.headcount ?? <span className="unknown">unknown</span>} · <strong>Founded:</strong> {startup.founded} · <strong>Domain fit:</strong> {startup.domainFit.toFixed(2)}</p>

      <h3>Technology summary</h3>
      <p>{startup.technology.approach}</p>
      <p className="small"><strong>Maturity:</strong> {startup.technology.maturity} · <strong>Competitors:</strong> {startup.technology.competitors.length ? startup.technology.competitors.join(', ') : 'none recorded'}</p>

      <h3>Investors by round</h3>
      <ol className="timeline">
        {rounds.map((r) => {
          const rp = parts.filter((p) => p.roundId === r.id).sort((a, b) => (a.role === b.role ? 0 : a.role === 'lead' ? -1 : 1));
          const amt = rp[0];
          const fact = knowledge.amountFacts.get(r.id);
          return (
            <li key={r.id}>
              <div className="tl-head"><strong>{r.stage}</strong> <span className="muted">{r.date}</span> · {amt && <AmountCell p={amt} />} {fact && <StatusChip status={fact.status} />}</div>
              <ul className="deals">
                {rp.map((p) => <DealRow key={p.key} p={p} k={knowledge} who={{ id: p.investorId, name: iMap.get(p.investorId)?.name ?? p.investorId }} onSelect={onSelect} onFlag={onFlag} />)}
              </ul>
              {fact && fact.candidates.length > 1 && <p className="small disputed">⚠ {fact.reason}</p>}
            </li>
          );
        })}
      </ol>
      {pendingCount > 0 && <p className="muted small">{pendingCount} further participation claim{pendingCount > 1 ? 's are' : ' is'} proposed or corroborated but not yet promoted, so not shown on the map.</p>}

      <h3>Source for profile facts</h3>
      <p className="small">{SOURCE_LABEL[startup.profileSource.type]} · {startup.profileSource.publisher} · <span className="muted">{startup.profileSource.url} · retrieved {startup.profileSource.retrievedAt} · confidence {pct(startup.profileSource.confidence)}</span></p>
      <MergeStub id={startup.id} candidates={dataset.startups.filter((s) => s.domainId === startup.domainId)} onMergeStub={onMergeStub} />
    </div>
  );
}
