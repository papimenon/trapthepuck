import { useMemo, useState } from 'react';
import { formatUsd, pct, TIER_LABEL, TYPE_LABEL } from '../domain/format';
import { momentumLabel } from '../domain/metrics';
import type { View } from '../domain/view';
import type { Dataset } from '../types';

type Kind = 'rounds' | 'startups' | 'investors';
interface Col<T> { key: string; header: string; value: (r: T) => string | number | null; render?: (r: T) => React.ReactNode; numeric?: boolean }

function SortableTable<T extends { id: string }>({ caption, cols, rows, onRow }: { caption: string; cols: Col<T>[]; rows: T[]; onRow: (r: T) => void }) {
  const [sort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' }>({ key: cols[0]!.key, dir: 'asc' });
  const sorted = useMemo(() => {
    const col = cols.find((c) => c.key === sort.key) ?? cols[0]!;
    const dir = sort.dir === 'asc' ? 1 : -1;
    return [...rows].sort((a, b) => {
      const x = col.value(a);
      const y = col.value(b);
      if (x === y) return 0;
      if (x === null) return 1; // unknown values sort last in both directions
      if (y === null) return -1;
      return (x < y ? -1 : 1) * dir;
    });
  }, [rows, cols, sort]);
  return (
    <div className="table-wrap">
      <table>
        <caption>{caption}</caption>
        <thead>
          <tr>
            {cols.map((c) => (
              <th key={c.key} scope="col" aria-sort={sort.key === c.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'} className={c.numeric ? 'num' : ''}>
                <button type="button" onClick={() => setSort({ key: c.key, dir: sort.key === c.key && sort.dir === 'asc' ? 'desc' : 'asc' })}>
                  {c.header}<span aria-hidden="true">{sort.key === c.key ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : ''}</span>
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.map((r) => (
            <tr key={r.id} tabIndex={0} onClick={() => onRow(r)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onRow(r); } }}>
              {cols.map((c) => <td key={c.key} className={c.numeric ? 'num' : ''}>{c.render ? c.render(r) : (c.value(r) ?? <span className="unknown">unknown</span>)}</td>)}
            </tr>
          ))}
          {sorted.length === 0 && <tr><td colSpan={cols.length} className="muted">No rows match the current filters.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

export function TableView({ view, dataset, domainId, onSelect }: { view: View; dataset: Dataset; domainId: string; onSelect: (id: string) => void }) {
  const [kind, setKind] = useState<Kind>('rounds');
  const sMap = new Map(dataset.startups.map((s) => [s.id, s]));
  const iMap = new Map(dataset.investors.map((i) => [i.id, i]));
  const domain = dataset.domains.find((d) => d.id === domainId);
  const segName = (id: string) => domain?.subSegments.find((s) => s.id === id)?.name ?? id;

  const roundRows = view.result.participations.map((p) => ({ ...p, id: p.key }));
  const startupRows = view.nodes.filter((n) => n.kind === 'startup').map((n) => ({ id: n.id, node: n, s: sMap.get(n.id)!, m: view.startupMetrics.get(n.id) }));
  const investorRows = view.nodes.filter((n) => n.kind === 'investor').map((n) => ({ id: n.id, node: n, i: iMap.get(n.id)!, m: view.investorMetrics.get(n.id), t: view.tiers.get(n.id) }));

  return (
    <section aria-labelledby="table-h" className="table-view">
      <div className="panel-head">
        <h2 id="table-h">Table view</h2>
        <div role="tablist" aria-label="Table contents" className="seg">
          {(['rounds', 'startups', 'investors'] as const).map((k) => (
            <button key={k} type="button" role="tab" aria-selected={kind === k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)}>{k[0]!.toUpperCase() + k.slice(1)}</button>
          ))}
        </div>
      </div>
      <p className="muted small">The same filtered data as the map, as an accessible sortable table. Press Enter on a row to open its details. Illustrative sample data.</p>
      {kind === 'rounds' && (
        <SortableTable caption={`Funding rounds (${roundRows.length} investor–round links)`} rows={roundRows} onRow={(r) => onSelect(r.startupId)} cols={[
          { key: 'date', header: 'Date', value: (r) => r.date },
          { key: 'startup', header: 'Startup', value: (r) => sMap.get(r.startupId)?.name ?? '' },
          { key: 'stage', header: 'Stage', value: (r) => r.stage },
          { key: 'investor', header: 'Investor', value: (r) => iMap.get(r.investorId)?.name ?? '' },
          { key: 'role', header: 'Role', value: (r) => r.role },
          { key: 'amount', header: 'Round amount', numeric: true, value: (r) => r.amountUsd, render: (r) => (r.amountDisputed ? <span className="disputed" title={r.amountCandidates.map((c) => formatUsd(c.value)).join(' vs ')}>⚠ disputed ({r.amountCandidates.map((c) => formatUsd(c.value)).join(' / ')})</span> : r.amountUsd === null ? <span className="unknown">unknown</span> : <>{formatUsd(r.amountUsd)}</>) },
          { key: 'status', header: 'Amount status', value: (r) => (r.amountDisputed ? 'disputed' : (r.amountStatus ?? 'unknown')) },
          { key: 'sources', header: 'Sources', numeric: true, value: (r) => r.sourceCount },
        ]} />
      )}
      {kind === 'startups' && (
        <SortableTable caption={`Startups (${startupRows.length})`} rows={startupRows} onRow={(r) => onSelect(r.id)} cols={[
          { key: 'name', header: 'Startup', value: (r) => r.s.name },
          { key: 'seg', header: 'Sub-segment', value: (r) => segName(r.s.subSegmentId) },
          { key: 'stage', header: 'Latest stage', value: (r) => r.m?.lastRoundStage ?? r.s.maturity },
          { key: 'raised', header: 'Total raised', numeric: true, value: (r) => (r.m && r.m.totalRaisedUsd > 0 ? r.m.totalRaisedUsd : null), render: (r) => (r.m && r.m.totalRaisedUsd > 0 ? <>{formatUsd(r.m.totalRaisedUsd)}{r.m.unknownAmountRounds ? '+' : ''}</> : <span className="unknown">unknown</span>) },
          { key: 'last', header: 'Last round', value: (r) => r.m?.lastRoundDate ?? null },
          { key: 'mom', header: 'Momentum', numeric: true, value: (r) => (r.m ? r.m.momentum : null), render: (r) => (r.m ? `${momentumLabel(r.m.momentum)} (${pct(r.m.momentum)})` : '—') },
          { key: 'hc', header: 'Headcount', numeric: true, value: (r) => r.s.headcount },
          { key: 'hq', header: 'HQ', value: (r) => r.s.hq },
          { key: 'fit', header: 'Domain fit', numeric: true, value: (r) => r.s.domainFit },
          { key: 'src', header: 'Sources', numeric: true, value: (r) => r.node.sourceCount },
        ]} />
      )}
      {kind === 'investors' && (
        <SortableTable caption={`Investors (${investorRows.length})`} rows={investorRows} onRow={(r) => onSelect(r.id)} cols={[
          { key: 'name', header: 'Investor', value: (r) => r.i.name },
          { key: 'type', header: 'Type', value: (r) => TYPE_LABEL[r.i.type] ?? r.i.type },
          { key: 'tier', header: 'Tier', value: (r) => (r.t ? r.t.rank : null), render: (r) => (r.t ? `${TIER_LABEL[r.t.tier]} (#${r.t.rank})` : '—') },
          { key: 'cap', header: 'Capital deployed', numeric: true, value: (r) => r.m?.capitalDeployedUsd ?? 0, render: (r) => formatUsd(r.m?.capitalDeployedUsd ?? 0) },
          { key: 'deals', header: 'Deals', numeric: true, value: (r) => r.m?.dealCount ?? 0 },
          { key: 'led', header: 'Led (3y)', numeric: true, value: (r) => r.m?.ledLast3y ?? 0 },
          { key: 'aum', header: 'AUM', numeric: true, value: (r) => r.i.aumUsd, render: (r) => (r.i.aumUsd === null ? <span className="unknown">unknown</span> : formatUsd(r.i.aumUsd)) },
          { key: 'hq', header: 'HQ', value: (r) => r.i.hq },
        ]} />
      )}
    </section>
  );
}
