import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DATASET } from './data';
import { diffParticipations } from './domain/changes';
import { activeComparison, compareInvestors, nextCompareId } from './domain/compare';
import { flagWrongEdge, type MergeIntent } from './domain/corrections';
import { participationsCsv } from './domain/csv';
import { cloneFilters, domainDefaultFilters, sanitizeFilters } from './domain/filters';
import { formatUsd, pct, TIER_LABEL, TYPE_LABEL } from './domain/format';
import { buildKnowledge } from './domain/knowledge';
import { computeLayout, type Positions } from './domain/layout';
import { agentProgress, planRun, type RunMode, type RunPlan } from './domain/run';
import { searchEntities } from './domain/search';
import { KEYS, loadValidated, saveJSON } from './domain/storage';
import { isDraftDomain, isMergeIntent, isUserClaim, sanitizePresets, validList } from './domain/validate';
import { globalTiers, buildView } from './domain/view';
import { momentumLabel } from './domain/metrics';
import { buildWiki } from './domain/wiki';
import type { Claim, Domain, FilterState, Participation } from './types';
import { AccountsView } from './ui/AccountsView';
import { Chip, Metric } from './ui/common';
import { DetailPanel } from './ui/DetailPanel';
import { FilterPanel } from './ui/FilterPanel';
import { LibraryView } from './ui/LibraryView';
import { Logo } from './ui/Logo';
import { NetworkView, type CompareState, type HoverInfo } from './ui/NetworkView';
import { DraftPanel, NewDomainDialog } from './ui/NewDomain';
import { RunPanel, type RunStats } from './ui/RunPanel';
import { TableView } from './ui/TableView';
import { Timeline } from './ui/Timeline';
import { WikiView } from './ui/WikiView';

const TABS = ['Map', 'Table', 'Wiki', 'Library', 'Accounts'] as const;
type Tab = (typeof TABS)[number];
const NEW_DOMAIN = '__new__';
const TODAY = new Date().toISOString().slice(0, 10);
const TAGLINE = 'Trace the capital. Find the future.';

const layoutCache = new Map<string, Positions>();
function layoutFor(domainId: string, startupIds: Set<string>): Positions {
  let p = layoutCache.get(domainId);
  if (!p) {
    p = computeLayout(DATASET, [...DATASET.claims, ...DATASET.pendingClaims], startupIds);
    layoutCache.set(domainId, p);
  }
  return p;
}

function download(name: string, href: string) {
  const a = document.createElement('a');
  a.href = href;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

interface RunState { status: 'idle' | 'running' | 'done'; mode: RunMode | null; step: number; plan: RunPlan | null; domainId: string | null }
const IDLE: RunState = { status: 'idle', mode: null, step: 0, plan: null, domainId: null };
const LAG_STEPS = 3;

export function App() {
  const dataset = DATASET;
  const [customDomains, setCustomDomains] = useState<Domain[]>(() => loadValidated(KEYS.customDomains, (r) => validList<Domain>(r, isDraftDomain)));
  const domains = useMemo(() => [...dataset.domains, ...customDomains], [dataset, customDomains]);
  const [domainId, setDomainId] = useState(dataset.domains[0]!.id);
  const domain = domains.find((d) => d.id === domainId) ?? domains[0]!;
  const [showNew, setShowNew] = useState(false);

  const [filterMap, setFilterMap] = useState<Record<string, FilterState>>({});
  const filters = filterMap[domain.id] ?? domainDefaultFilters(domain);
  const setFilters = (f: FilterState) => setFilterMap((m) => ({ ...m, [domain.id]: f }));
  const [presets, setPresets] = useState<Record<string, FilterState>>(() => loadValidated(KEYS.presets, (r) => sanitizePresets(r, domainDefaultFilters(undefined))));

  const [tab, setTab] = useState<Tab>('Map');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [compareId, setCompareId] = useState<string | null>(null);
  const [asOf, setAsOf] = useState(dataset.referenceDate);
  const [showChanges, setShowChanges] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);

  const [corrections, setCorrections] = useState<Claim[]>(() => loadValidated(KEYS.corrections, (r) => validList<Claim>(r, isUserClaim)));
  const [mergeIntents, setMergeIntents] = useState<MergeIntent[]>(() => loadValidated(KEYS.mergeIntents, (r) => validList<MergeIntent>(r, isMergeIntent)));
  const [runClaims, setRunClaims] = useState<Claim[]>([]);
  const [runState, setRunState] = useState<RunState>(IDLE);
  const [appearAt, setAppearAt] = useState<Map<string, number>>(new Map());
  const exportRef = useRef<(() => Promise<string | null>) | null>(null);

  // ---------- knowledge: seed claims → (+ simulated run) → merge ----------
  const kBase = useMemo(() => buildKnowledge(dataset, [...dataset.claims, ...corrections]), [dataset, corrections]);
  const kPrev = useMemo(() => buildKnowledge(dataset, [...dataset.claims.filter((c) => c.runId === 'run-0'), ...corrections]), [dataset, corrections]);
  const kNow = useMemo(() => buildKnowledge(dataset, [...dataset.claims, ...runClaims, ...corrections]), [dataset, runClaims, corrections]);
  const { metrics: globalMetrics, tiers } = useMemo(() => globalTiers(dataset, kNow), [dataset, kNow]);

  const isDraft = !!domain.draft;
  const domainStartups = useMemo(() => dataset.startups.filter((s) => s.domainId === domain.id), [dataset, domain.id]);
  const domainStartupIds = useMemo(() => new Set(domainStartups.map((s) => s.id)), [domainStartups]);
  const positions = useMemo(() => (isDraft ? {} : layoutFor(domain.id, domainStartupIds)), [isDraft, domain.id, domainStartupIds]);
  const timeMin = useMemo(() => dataset.rounds.filter((r) => domainStartupIds.has(r.startupId)).map((r) => r.date).sort()[0] ?? '2015-01-01', [dataset, domainStartupIds]);

  const view = useMemo(
    () => buildView({ dataset, domain, knowledge: kNow, filters, asOf, positions, tiers, globalInvestorMetrics: globalMetrics }),
    [dataset, domain, kNow, filters, asOf, positions, tiers, globalMetrics],
  );

  const domParts = useCallback((k: typeof kNow) => k.participations.filter((p) => domainStartupIds.has(p.startupId)), [domainStartupIds]);
  const changes = useMemo(() => diffParticipations(domParts(kPrev), domParts(kNow)), [kPrev, kNow, domParts]);
  const changeCount = { startups: changes.newStartups.size, investors: changes.newInvestors.size, edges: changes.newEdges.size };

  const investorIds = useMemo(() => new Set(dataset.investors.map((i) => i.id)), [dataset]);
  const activePair = activeComparison(selectedId, compareId, investorIds);
  const pairA = activePair?.a;
  const pairB = activePair?.b;
  const comparison = useMemo(
    () => (pairA && pairB ? compareInvestors(pairA, pairB, view.result.participations) : null),
    [pairA, pairB, view.result.participations],
  );
  const compareState: CompareState | null = comparison && activePair
    ? { a: activePair.a, b: activePair.b, shared: new Set(comparison.shared), onlyA: new Set(comparison.onlyA), onlyB: new Set(comparison.onlyB) }
    : null;

  const wikiPages = useMemo(() => (isDraft ? [] : buildWiki(dataset, domain, kNow, tiers, dataset.referenceDate)), [isDraft, dataset, domain, kNow, tiers]);

  // ---------- simulated run ----------
  const runTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const prevIds = useRef<Set<string>>(new Set());
  const stopTimer = () => { if (runTimer.current) { clearInterval(runTimer.current); runTimer.current = null; } };
  useEffect(() => stopTimer, []);

  const startRun = (mode: RunMode) => {
    if (isDraft) return;
    stopTimer();
    const plan = planRun(dataset, domain.id, mode);
    const planIds = new Set(plan.steps.flat().map((c) => c.id));
    const keep = runClaims.filter((c) => !planIds.has(c.id));
    setRunClaims(keep);
    prevIds.current = new Set(domParts(buildKnowledge(dataset, [...dataset.claims, ...keep, ...corrections])).flatMap((p) => [p.startupId, p.investorId]));
    setRunState({ status: 'running', mode, step: 0, plan, domainId: domain.id });
    const total = plan.steps.length + LAG_STEPS;
    let step = 0;
    runTimer.current = setInterval(() => {
      step += 1;
      const released = plan.steps[step - 1];
      if (released && released.length) setRunClaims((c) => [...c, ...released]);
      setRunState((s) => ({ ...s, step, status: step >= total ? 'done' : 'running' }));
      if (step >= total) stopTimer();
    }, mode === 'quick' ? 750 : 600);
  };
  const discardRun = () => {
    stopTimer();
    setRunClaims([]);
    setRunState(IDLE);
    setAppearAt(new Map());
  };

  // New entities fade into the map as they get promoted by the merge step.
  useEffect(() => {
    if (runState.status === 'idle') return;
    const ids = new Set(domParts(kNow).flatMap((p) => [p.startupId, p.investorId]));
    const fresh = [...ids].filter((id) => !prevIds.current.has(id));
    if (fresh.length) {
      const now = performance.now();
      setAppearAt((m) => { const n = new Map(m); for (const id of fresh) if (!n.has(id)) n.set(id, now); return n; });
      for (const id of fresh) prevIds.current.add(id);
    }
  }, [kNow, runState.status, domParts]);

  const runStats: RunStats = useMemo(() => {
    if (runState.status === 'idle' || !runState.plan || runState.domainId !== domain.id) {
      return { status: 'idle', mode: null, step: 0, total: 0, agents: [], promoted: { startups: 0, investors: 0, edges: 0, deals: 0 }, released: 0 };
    }
    const d = diffParticipations(domParts(kBase), domParts(kNow));
    return {
      status: runState.status, mode: runState.mode, step: runState.step, total: runState.plan.steps.length + LAG_STEPS,
      agents: agentProgress(runState.plan, dataset, runState.step),
      promoted: { startups: d.newStartups.size, investors: d.newInvestors.size, edges: d.newEdges.size, deals: d.newParticipations.size },
      released: runClaims.length,
    };
  }, [runState, domain.id, kBase, kNow, dataset, runClaims.length, domParts]);

  // ---------- effects of domain switch ----------
  const switchDomain = (id: string) => {
    if (id === NEW_DOMAIN) { setShowNew(true); return; }
    setDomainId(id);
    setSelectedId(null);
    setCompareId(null);
    setAsOf(dataset.referenceDate);
    setShowChanges(false);
    setNotice(null);
  };

  // ---------- actions ----------
  const select = (id: string | null) => {
    setCompareId((c) => nextCompareId(selectedId, id, c));
    setSelectedId(id);
  };
  const searchHits = useMemo(() => searchEntities(query, domainStartups, dataset.investors.filter((i) => domParts(kNow).some((p) => p.investorId === i.id))), [query, domainStartups, dataset.investors, domParts, kNow]);
  const visibleIds = useMemo(() => new Set(view.nodes.map((n) => n.id)), [view.nodes]);
  const pickHit = (id: string) => {
    setQuery('');
    setSearchOpen(false);
    setTab((t) => (t === 'Table' ? 'Table' : 'Map'));
    select(id);
    setNotice(visibleIds.has(id) ? null : 'That entity is hidden by the current filters. Reset filters to domain defaults or relax them to see it on the map.');
  };

  const onFlag = (p: Participation) => {
    const next = [...corrections.filter((c) => c.id !== `u-rej-${p.roundId}-${p.investorId}`), flagWrongEdge(p, TODAY)];
    setCorrections(next);
    saveJSON(KEYS.corrections, next);
    setNotice('Edge flagged as wrong: a user correction now overrides all sources for this edge. Undo it from Wiki → State of knowledge.');
  };
  const removeCorrection = (id: string) => {
    const next = corrections.filter((c) => c.id !== id);
    setCorrections(next);
    saveJSON(KEYS.corrections, next);
  };
  const onMergeStub = (keepId: string, mergeId: string) => {
    const next = [...mergeIntents, { id: `mi-${Date.now()}`, keepId, mergeId, createdAt: TODAY }];
    setMergeIntents(next);
    saveJSON(KEYS.mergeIntents, next);
  };

  const savePreset = (name: string) => { const next = { ...presets, [name]: cloneFilters(filters) }; setPresets(next); saveJSON(KEYS.presets, next); };
  const loadPreset = (name: string) => { const p = presets[name]; if (p) setFilters(sanitizeFilters(p, domainDefaultFilters(domain))); };
  const deletePreset = (name: string) => { const next = { ...presets }; delete next[name]; setPresets(next); saveJSON(KEYS.presets, next); };

  const exportCsv = () => {
    const csv = participationsCsv(view.result.participations, dataset.startups, dataset.investors, domain.name);
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    download(`follow-the-money-${domain.id}.csv`, url);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const exportPng = async () => {
    const url = await exportRef.current?.();
    if (url) download(`follow-the-money-${domain.id}.png`, url);
    else setNotice('PNG export is only available on the Map tab.');
  };

  const nameOf = useCallback((id: string) => dataset.startups.find((s) => s.id === id)?.name ?? dataset.investors.find((i) => i.id === id)?.name ?? id, [dataset]);

  const renderTooltip = (h: HoverInfo) => {
    if (h.kind === 'edge') {
      const e = view.edges.find((x) => x.id === h.id);
      if (!e) return null;
      const p = e.parts[0]!;
      return (
        <div>
          <strong>{nameOf(e.investorId)} → {nameOf(e.startupId)}</strong>
          <div className="muted small">{e.parts.length} round{e.parts.length > 1 ? 's' : ''} · {e.role === 'lead' ? 'lead' : 'participant'} · last {e.lastDate}</div>
          <div className="small">Round totals: {formatUsd(e.totalUsd)}</div>
          {e.disputed && p.amountCandidates.length > 1 && (
            <div className="warn small">⚠ Disputed amount: {p.amountCandidates.map((c) => `${formatUsd(c.value)} (${c.publisher})`).join(' vs ')}</div>
          )}
        </div>
      );
    }
    const n = view.nodes.find((x) => x.id === h.id);
    if (!n) return null;
    if (n.kind === 'investor') {
      const i = dataset.investors.find((x) => x.id === n.id)!;
      const m = view.investorMetrics.get(n.id);
      const t = tiers.get(n.id);
      return (
        <div>
          <strong>{i.name}</strong>
          <div className="muted small">{TYPE_LABEL[i.type]} · {t ? TIER_LABEL[t.tier] : ''}</div>
          <div className="small">Capital deployed {formatUsd(m?.capitalDeployedUsd ?? 0)} · {m?.dealCount ?? 0} deals · {n.sourceCount} sources</div>
          {n.unknown && <div className="small unknown">Unknown: {n.unknownFields.join(', ')}</div>}
        </div>
      );
    }
    const s = dataset.startups.find((x) => x.id === n.id)!;
    const m = view.startupMetrics.get(n.id);
    return (
      <div>
        <strong>{s.name}</strong>
        <div className="muted small">{domain.subSegments.find((x) => x.id === s.subSegmentId)?.name} · {m?.lastRoundStage ?? s.maturity}</div>
        <div className="small">Raised {formatUsd(m?.totalRaisedUsd ?? 0)}{m && m.unknownAmountRounds ? '+' : ''} · last round {m?.lastRoundDate ?? '—'} · momentum {m ? `${momentumLabel(m.momentum)} ${pct(m.momentum)}` : '—'} · {n.sourceCount} sources</div>
        {n.unknown && <div className="small unknown">Unknown: {n.unknownFields.join(', ')}</div>}
      </div>
    );
  };

  const showSidebar = tab === 'Map' || tab === 'Table';
  const nInv = view.nodes.filter((n) => n.kind === 'investor').length;
  const nSt = view.nodes.filter((n) => n.kind === 'startup').length;

  return (
    <div className="app">
      <a className="skip" href="#main">Skip to main content</a>
      <header className="header" inert={showNew || undefined}>
        <div className="brand">
          <Logo size={44} />
          <div>
            <h1>Follow the Money</h1>
            <p className="tagline">{TAGLINE}</p>
          </div>
        </div>
        <div className="header-controls">
          <label className="domain-select">
            <span className="sr-only">Domain</span>
            <select value={domain.id} onChange={(e) => switchDomain(e.target.value)} aria-label="Domain">
              {domains.map((d) => <option key={d.id} value={d.id}>{d.name}{d.draft ? ' (draft)' : ''}</option>)}
              <option value={NEW_DOMAIN}>+ New domain…</option>
            </select>
          </label>
          <div className="search" role="search">
            <input
              type="search" value={query} placeholder="Search name or alias…" aria-label="Search startups and investors by name or alias"
              onChange={(e) => { setQuery(e.target.value); setSearchOpen(true); }}
              onFocus={() => setSearchOpen(true)}
              onKeyDown={(e) => { if (e.key === 'Escape') setSearchOpen(false); if (e.key === 'Enter' && searchHits[0]) pickHit(searchHits[0].id); }}
              aria-expanded={searchOpen && searchHits.length > 0} aria-controls="search-results" aria-autocomplete="list" role="combobox"
            />
            {searchOpen && searchHits.length > 0 && (
              <ul id="search-results" role="listbox" className="search-results">
                {searchHits.map((h) => (
                  <li key={h.id} role="option" aria-selected="false">
                    <button type="button" onClick={() => pickHit(h.id)}>
                      <span className={`shape ${h.kind === 'investor' ? 'shape-circle' : 'shape-square'}`} aria-hidden="true" /> {h.name}
                      {h.matched !== h.name && <span className="muted"> (alias “{h.matched}”)</span>}
                      {!visibleIds.has(h.id) && <span className="muted"> · hidden by filters</span>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
        <nav aria-label="Views" className="tabs" role="tablist">
          {TABS.map((t) => <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{t}</button>)}
        </nav>
      </header>

      <div className="banner" role="note" inert={showNew || undefined}>
        <strong>Illustrative sample data.</strong> Every startup, investor, round and source here is fictional and bundled with the app. Runs are simulated. Nothing is a real-world claim.
      </div>

      <div inert={showNew || undefined} className={`layout${showSidebar ? '' : ' layout-wide'}${selectedId && showSidebar ? ' has-detail' : ''}`}>
        {showSidebar && (
          <div className="sidebar">
            <section className="panel domain-card" aria-labelledby="dom-h">
              <h2 id="dom-h">{domain.name}</h2>
              <p className="small">{domain.definition}</p>
              <ul className="legend-list" aria-label="Sub-segments (startup colours)">
                {domain.subSegments.map((s) => <li key={s.id} title={s.description}><span className="shape shape-square" style={{ background: s.color }} aria-hidden="true" /> {s.name}</li>)}
              </ul>
              {!isDraft && <details className="small"><summary>How to read the map</summary>
                <ul className="legend">
                  <li><span className="shape shape-circle neutral" aria-hidden="true" /> Investor circle: area ∝ capital deployed (neutral tones)</li>
                  <li><span className="shape shape-square" style={{ background: '#94a3b8' }} aria-hidden="true" /> Startup rounded square: area ∝ total raised, coloured by sub-segment</li>
                  <li><span className="swatch dashed" aria-hidden="true" /> Dashed outline: some values unknown</li>
                  <li><span className="warn">⚠</span> Disputed round amount (hover the edge for both values)</li>
                  <li><span className="line lead" aria-hidden="true" /> Solid teal = led · <span className="line part" aria-hidden="true" /> lighter = participant · older rounds fade · thickness = round totals</li>
                </ul></details>}
            </section>
            {!isDraft && <RunPanel stats={runStats} disabled={isDraft} onStart={startRun} onDiscard={discardRun} />}
            {!isDraft && (
              <FilterPanel filters={filters} onChange={setFilters} onReset={() => setFilters(domainDefaultFilters(domain))} hidden={view.result.hidden}
                presets={presets} onSavePreset={savePreset} onLoadPreset={loadPreset} onDeletePreset={deletePreset} />
            )}
          </div>
        )}

        <main id="main" className="main" tabIndex={-1}>
          {notice && <div className="notice dismiss" role="status">{notice} <button type="button" className="linkish" onClick={() => setNotice(null)}>Dismiss</button></div>}

          {isDraft && (tab === 'Map' || tab === 'Table' || tab === 'Wiki') && (
            <DraftPanel domain={domain} onChange={(d) => { const next = customDomains.map((x) => (x.id === d.id ? d : x)); setCustomDomains(next); saveJSON(KEYS.customDomains, next); }}
              onDelete={() => { const next = customDomains.filter((x) => x.id !== domain.id); setCustomDomains(next); saveJSON(KEYS.customDomains, next); switchDomain(dataset.domains[0]!.id); }} />
          )}

          {!isDraft && tab === 'Map' && (
            <section aria-label="Funding network map" className="map-section">
              <div className="toolbar">
                <div className="stats" aria-live="polite">
                  <Metric label="investors" value={nInv} /><Metric label="startups" value={nSt} /><Metric label="funding links" value={view.edges.length} />
                </div>
                <div className="toolbar-actions">
                  <label className="switch switch-sm" title={`Highlight changes since the previous sample run: ${changeCount.startups} new startups, ${changeCount.investors} new investors, ${changeCount.edges} new edges`}>
                    <input type="checkbox" role="switch" checked={showChanges} onChange={(e) => setShowChanges(e.target.checked)} />
                    <span className="switch-track" aria-hidden="true" /><span className="switch-label">What changed ({changeCount.startups + changeCount.investors} new nodes, {changeCount.edges} new edges)</span>
                  </label>
                  <button type="button" className="btn" onClick={exportPng}>Export PNG</button>
                  <button type="button" className="btn" onClick={exportCsv}>Export CSV</button>
                </div>
              </div>
              <NetworkView view={view} domainKey={domain.id} selectedId={selectedId} compare={compareState} changes={showChanges ? changes : null} appearAt={appearAt}
                onSelect={select} renderTooltip={renderTooltip} exportRef={exportRef} />
              <Timeline min={timeMin} max={dataset.referenceDate} value={asOf} onChange={setAsOf} />
              {showChanges && <p className="muted small">Amber rings and bright edges are new since “{dataset.runs[0]!.label}”. Everything else is dimmed.</p>}
              <p className="muted small">Hidden by filters — startups: {view.result.hidden.startups.filter((n) => n.count).map((n) => `${n.count} (${n.key})`).join(', ') || 'none'}; investors: {view.result.hidden.investors.filter((n) => n.count).map((n) => `${n.count} (${n.key})`).join(', ') || 'none'}. <a href="#table-h" onClick={(e) => { e.preventDefault(); setTab('Table'); }}>Open as an accessible table</a>.</p>
            </section>
          )}

          {!isDraft && tab === 'Table' && (
            <>
              <div className="toolbar"><div /><div className="toolbar-actions"><button type="button" className="btn" onClick={exportCsv}>Export CSV</button></div></div>
              <TableView view={view} dataset={dataset} domainId={domain.id} onSelect={select} />
            </>
          )}

          {!isDraft && tab === 'Wiki' && (
            <WikiView pages={wikiPages} corrections={corrections} mergeIntents={mergeIntents} onRemoveCorrection={removeCorrection} nameOf={nameOf} focusId={selectedId} />
          )}
          {tab === 'Library' && <LibraryView today={TODAY} />}
          {tab === 'Accounts' && <AccountsView />}
        </main>

        {showSidebar && selectedId && !isDraft && (
          <DetailPanel dataset={dataset} domain={domain} knowledge={kNow} view={view} selectedId={selectedId} onSelect={select} compareId={compareId} onCompare={setCompareId}
            comparison={comparison} onFlag={onFlag} onMergeStub={onMergeStub} asOf={asOf} />
        )}
      </div>

      {showNew && (
        <NewDomainDialog existingIds={domains.map((d) => d.id)} onCancel={() => setShowNew(false)}
          onCreate={(d) => { const next = [...customDomains, d]; setCustomDomains(next); saveJSON(KEYS.customDomains, next); setShowNew(false); setTab('Map'); switchDomain(d.id); }} />
      )}
      <footer className="footer" inert={showNew || undefined}>
        <Chip tone="teal">local-first</Chip> Your filters, presets, corrections, drafts and library metadata live in this browser (localStorage). No accounts, no tracking, no external API calls; the bundled sample data and simulated runs never leave your machine. Every fact keeps its source, retrieval date and confidence, and user corrections always outrank sources.
      </footer>
    </div>
  );
}
