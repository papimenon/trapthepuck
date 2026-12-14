import { useState } from 'react';
import { RUN_LABEL, type AgentProgress, type RunMode } from '../domain/run';
import { Chip } from './common';

export interface RunStats { status: 'idle' | 'running' | 'done'; mode: RunMode | null; step: number; total: number; agents: AgentProgress[]; promoted: { startups: number; investors: number; edges: number; deals: number }; released: number }

const AGENT_LABEL = { funding: 'Funding agent', domain: 'Domain agent', technology: 'Technology agent' } as const;

export function RunPanel({ stats, disabled, onStart, onDiscard }: { stats: RunStats; disabled: boolean; onStart: (m: RunMode) => void; onDiscard: () => void }) {
  const [mode, setMode] = useState<RunMode>('quick');
  const running = stats.status === 'running';
  return (
    <section aria-labelledby="run-h" className="panel">
      <div className="panel-head">
        <h2 id="run-h">Run</h2>
        <Chip tone="amber" title={RUN_LABEL}>simulated run – no live data</Chip>
      </div>
      <fieldset className="modes">
        <legend className="sr-only">Run mode</legend>
        <label className="check"><input type="radio" name="mode" checked={mode === 'quick'} onChange={() => setMode('quick')} disabled={running} /> <span>Quick refresh</span></label>
        <label className="check"><input type="radio" name="mode" checked={mode === 'deep'} onChange={() => setMode('deep')} disabled={running} /> <span>Deep run</span></label>
        <label className="check disabled" title="Scheduled runs are not available in the MVP"><input type="radio" name="mode" disabled /> <span>Scheduled <em className="muted">(coming later)</em></span></label>
      </fieldset>
      <div className="row">
        <button type="button" className="btn btn-primary" disabled={disabled || running} onClick={() => onStart(mode)}>{running ? 'Running…' : stats.status === 'done' ? 'Run again' : 'Start run'}</button>
        {stats.status !== 'idle' && <button type="button" className="btn btn-ghost" onClick={onDiscard} disabled={running}>Discard results</button>}
      </div>
      <p className="muted small">Claims are drawn from a bundled pending pool and promoted through the real merge step. Nothing leaves your browser.</p>
      {stats.status !== 'idle' && (
        <div aria-live="polite">
          <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={stats.total} aria-valuenow={Math.min(stats.step, stats.total)} aria-label="Run progress"><div style={{ width: `${(Math.min(stats.step, stats.total) / Math.max(1, stats.total)) * 100}%` }} /></div>
          <ul className="agents">
            {stats.agents.map((a) => (
              <li key={a.agent} className={`agent agent-${a.state}`}>
                <div className="agent-head"><strong>{AGENT_LABEL[a.agent]}</strong> <Chip tone={a.state === 'done' ? 'teal' : a.state === 'running' ? 'amber' : 'neutral'}>{a.state}</Chip></div>
                <dl>
                  <div><dt>sources hit</dt><dd>{a.sourcesHit}</dd></div>
                  <div><dt>wiki pages</dt><dd>{a.wikiPagesWritten}</dd></div>
                  <div><dt>claims proposed</dt><dd>{a.claimsProposed}</dd></div>
                </dl>
              </li>
            ))}
          </ul>
          <p className="small"><strong>Merge result:</strong> {stats.released} claims released → {stats.promoted.startups} new startup{stats.promoted.startups === 1 ? '' : 's'}, {stats.promoted.investors} new investor{stats.promoted.investors === 1 ? '' : 's'}, {stats.promoted.edges} new funding link{stats.promoted.edges === 1 ? '' : 's'} ({stats.promoted.deals} new investor–round deal{stats.promoted.deals === 1 ? '' : 's'}) promoted. Claims lacking a primary source or two independent sources stay proposed.</p>
        </div>
      )}
    </section>
  );
}
