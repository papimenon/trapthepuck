import { useState } from 'react';
import type { FilterResult, HiddenNote } from '../domain/filters';
import { formatUsd, sliderToUsd, TIER_LABEL, TYPE_LABEL, usdToSlider } from '../domain/format';
import type { FilterState, InvestorFilters, StartupFilters } from '../types';
import { INVESTOR_TYPES, REGIONS, STAGES, STAGE_BANDS, STARTUP_STATUSES } from '../types';
import { Switch } from './common';

interface Props {
  filters: FilterState;
  onChange: (f: FilterState) => void;
  onReset: () => void;
  hidden: FilterResult['hidden'];
  presets: Record<string, FilterState>;
  onSavePreset: (name: string) => void;
  onLoadPreset: (name: string) => void;
  onDeletePreset: (name: string) => void;
}

function toggle<T>(arr: T[], v: T): T[] {
  return arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v];
}

function Checks<T extends string>({ legend, options, selected, onChange, label }: {
  legend: string; options: readonly T[]; selected: T[]; onChange: (v: T[]) => void; label: (v: T) => string;
}) {
  return (
    <fieldset className="checks">
      <legend>{legend}</legend>
      {options.map((o) => (
        <label key={o} className="check">
          <input type="checkbox" checked={selected.includes(o)} onChange={() => onChange(toggle(selected, o))} />
          <span>{label(o)}</span>
        </label>
      ))}
    </fieldset>
  );
}

function Note({ note }: { note?: HiddenNote }) {
  if (!note) return null;
  return <p className={`hide-note${note.count ? ' active' : ''}`} aria-live="polite">{note.text}</p>;
}

export function FilterPanel({ filters, onChange, onReset, hidden, presets, onSavePreset, onLoadPreset, onDeletePreset }: Props) {
  const [presetName, setPresetName] = useState('');
  const [chosen, setChosen] = useState('');
  const s = filters.startups;
  const i = filters.investors;
  const setS = (p: Partial<StartupFilters>) => onChange({ ...filters, startups: { ...s, ...p } });
  const setI = (p: Partial<InvestorFilters>) => onChange({ ...filters, investors: { ...i, ...p } });
  const hs = (k: string) => hidden.startups.find((n) => n.key === k);
  const hi = (k: string) => hidden.investors.find((n) => n.key === k);
  const presetNames = Object.keys(presets).sort();

  return (
    <section aria-labelledby="filters-h" className="panel">
      <div className="panel-head">
        <h2 id="filters-h">Filters</h2>
        <button type="button" className="btn btn-ghost" onClick={onReset}>Reset to domain defaults</button>
      </div>
      <p className="muted small">Filters redraw instantly (no re-run). Dashed outlines mark unknown values.</p>

      <details open className="filter-group">
        <summary>Startups</summary>

        <div className="filter">
          <label htmlFor="mat-min">Maturity band</label>
          <div className="row">
            <select id="mat-min" value={s.maturityMin} onChange={(e) => setS({ maturityMin: Math.min(Number(e.target.value), s.maturityMax) })} aria-label="Minimum stage">
              {STAGES.map((st, idx) => <option key={st} value={idx}>{st}</option>)}
            </select>
            <span aria-hidden="true">–</span>
            <select value={s.maturityMax} onChange={(e) => setS({ maturityMax: Math.max(Number(e.target.value), s.maturityMin) })} aria-label="Maximum stage">
              {STAGES.map((st, idx) => <option key={st} value={idx}>{st}</option>)}
            </select>
          </div>
          <Note note={hs('maturity')} />
        </div>

        <div className="filter">
          <Switch checked={s.showContext} onChange={(v) => setS({ showContext: v })} label="Show context companies" />
          <Note note={hs('context')} />
        </div>

        <div className="filter">
          <label htmlFor="raised">Total raised ≥ <strong>{s.totalRaisedMinUsd > 0 ? formatUsd(s.totalRaisedMinUsd) : 'any'}</strong></label>
          <input id="raised" type="range" min={0} max={100} value={usdToSlider(s.totalRaisedMinUsd)} onChange={(e) => setS({ totalRaisedMinUsd: sliderToUsd(Number(e.target.value)) })} aria-valuetext={formatUsd(s.totalRaisedMinUsd)} />
          <Switch small checked={s.totalRaisedUnknown} onChange={(v) => setS({ totalRaisedUnknown: v })} label="include unknown" />
          <Note note={hs('raised')} />
        </div>

        <div className="filter">
          <label htmlFor="hc-min">Headcount</label>
          <div className="row">
            <input id="hc-min" type="number" min={0} value={s.headcountMin} onChange={(e) => setS({ headcountMin: Math.max(0, Number(e.target.value) || 0) })} aria-label="Minimum headcount" />
            <span aria-hidden="true">–</span>
            <input type="number" min={0} placeholder="∞" value={s.headcountMax ?? ''} onChange={(e) => setS({ headcountMax: e.target.value === '' ? null : Math.max(0, Number(e.target.value) || 0) })} aria-label="Maximum headcount (blank for no limit)" />
          </div>
          <Switch small checked={s.headcountUnknown} onChange={(v) => setS({ headcountUnknown: v })} label="include unknown" />
          <Note note={hs('headcount')} />
        </div>

        <div className="filter">
          <label htmlFor="last">Last round within</label>
          <select id="last" value={s.lastRoundWithinYears ?? ''} onChange={(e) => setS({ lastRoundWithinYears: e.target.value === '' ? null : Number(e.target.value) })}>
            <option value="">any time</option>
            {[1, 2, 3, 5, 7, 10].map((y) => <option key={y} value={y}>{y} year{y > 1 ? 's' : ''}</option>)}
          </select>
          <Switch small checked={s.lastRoundUnknown} onChange={(v) => setS({ lastRoundUnknown: v })} label="include unknown" />
          <Note note={hs('lastRound')} />
        </div>

        <div className="filter">
          <Checks legend="Status" options={STARTUP_STATUSES} selected={s.statuses} onChange={(v) => setS({ statuses: v })} label={(v) => v.replace('_', ' ')} />
          <Note note={hs('status')} />
        </div>

        <div className="filter">
          <Checks legend="HQ region (none = all)" options={REGIONS} selected={s.regions} onChange={(v) => setS({ regions: v })} label={(v) => v} />
          <Switch small checked={s.regionUnknown} onChange={(v) => setS({ regionUnknown: v })} label="include unknown" />
          <Note note={hs('region')} />
        </div>

        <div className="filter">
          <label htmlFor="fit">Domain fit ≥ <strong>{s.domainFitMin.toFixed(2)}</strong></label>
          <input id="fit" type="range" min={0} max={1} step={0.05} value={s.domainFitMin} onChange={(e) => setS({ domainFitMin: Number(e.target.value) })} />
          <Note note={hs('fit')} />
        </div>
      </details>

      <details open className="filter-group">
        <summary>Investors</summary>

        <div className="filter">
          <Checks legend="Stage focus (none = all)" options={STAGE_BANDS} selected={i.stageFocus} onChange={(v) => setI({ stageFocus: v })} label={(v) => v} />
          <Switch small checked={i.stageFocusUnknown} onChange={(v) => setI({ stageFocusUnknown: v })} label="include unknown" />
          <Note note={hi('stage')} />
        </div>
        <div className="filter">
          <Checks legend="Computed tier" options={['top', 'established', 'emerging', 'micro'] as const} selected={i.tiers} onChange={(v) => setI({ tiers: v })} label={(v) => TIER_LABEL[v] ?? v} />
          <Note note={hi('tiers')} />
        </div>
        <div className="filter">
          <Checks legend="Investor type" options={INVESTOR_TYPES} selected={i.types} onChange={(v) => setI({ types: v })} label={(v) => TYPE_LABEL[v] ?? v} />
          <Note note={hi('types')} />
        </div>
        <div className="filter">
          <Checks legend="Role in deal" options={['lead', 'participant'] as const} selected={i.roles} onChange={(v) => setI({ roles: v })} label={(v) => v} />
          <Note note={hi('roles')} />
        </div>
        <div className="filter">
          <label htmlFor="mind">Min deals in this domain</label>
          <input id="mind" type="number" min={0} value={i.minDeals} onChange={(e) => setI({ minDeals: Math.max(0, Number(e.target.value) || 0) })} />
          <Note note={hi('minDeals')} />
        </div>
        <div className="filter">
          <Checks legend="Investor HQ (none = all)" options={REGIONS} selected={i.regions} onChange={(v) => setI({ regions: v })} label={(v) => v} />
          <Switch small checked={i.regionUnknown} onChange={(v) => setI({ regionUnknown: v })} label="include unknown" />
          <Note note={hi('region')} />
        </div>
      </details>

      <details className="filter-group">
        <summary>Saved filter presets</summary>
        <form className="row" onSubmit={(e) => { e.preventDefault(); if (presetName.trim()) { onSavePreset(presetName.trim()); setPresetName(''); } }}>
          <input value={presetName} onChange={(e) => setPresetName(e.target.value)} placeholder="Preset name" aria-label="Preset name" maxLength={40} />
          <button type="submit" className="btn" disabled={!presetName.trim()}>Save</button>
        </form>
        <div className="row">
          <select value={chosen} onChange={(e) => setChosen(e.target.value)} aria-label="Saved presets">
            <option value="">{presetNames.length ? 'Choose a preset…' : 'No presets saved yet'}</option>
            {presetNames.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
          <button type="button" className="btn" disabled={!chosen} onClick={() => onLoadPreset(chosen)}>Load</button>
          <button type="button" className="btn btn-ghost" disabled={!chosen} onClick={() => { onDeletePreset(chosen); setChosen(''); }}>Delete</button>
        </div>
        <p className="muted small">Presets are stored in this browser only (localStorage).</p>
      </details>
    </section>
  );
}
