import type { Claim, Dataset } from '../types';

export type RunMode = 'quick' | 'deep';
export const RUN_LABEL = 'Simulated run — no live data. Claims come from a bundled pending pool and pass through the real merge step.';

export interface RunPlan {
  mode: RunMode;
  /** Claims released at each step, ordered by round date so the map grows chronologically. */
  steps: Claim[][];
}

export type AgentState = 'queued' | 'running' | 'done';
export interface AgentProgress {
  agent: 'funding' | 'domain' | 'technology';
  state: AgentState;
  sourcesHit: number;
  wikiPagesWritten: number;
  claimsProposed: number;
}

/** Claims in the pending pool for a domain's startups. Quick = recent-round refresh; Deep = everything. */
export function pendingFor(dataset: Dataset, domainId: string, mode: RunMode): Claim[] {
  const startupIds = new Set(dataset.startups.filter((s) => s.domainId === domainId).map((s) => s.id));
  const roundStartup = new Map(dataset.rounds.map((r) => [r.id, r.startupId]));
  const allowed = mode === 'quick' ? new Set(['run-2-quick']) : new Set(['run-2-quick', 'run-2-deep']);
  return dataset.pendingClaims.filter((c) => allowed.has(c.runId) && startupIds.has(roundStartup.get(c.subject) ?? ''));
}

export function planRun(dataset: Dataset, domainId: string, mode: RunMode, stepCount = mode === 'quick' ? 8 : 16): RunPlan {
  const dates = new Map(dataset.rounds.map((r) => [r.id, r.date]));
  const claims = pendingFor(dataset, domainId, mode).sort((a, b) => {
    const da = dates.get(a.subject) ?? '';
    const db = dates.get(b.subject) ?? '';
    return da === db ? (a.id < b.id ? -1 : 1) : da < db ? -1 : 1;
  });
  const steps: Claim[][] = Array.from({ length: stepCount }, () => []);
  claims.forEach((c, i) => steps[Math.min(stepCount - 1, Math.floor((i * stepCount) / Math.max(1, claims.length)))]!.push(c));
  return { mode, steps };
}

/** Deterministic, simulated agent status at a given step (0 = nothing yet, steps.length = finished). */
export function agentProgress(plan: RunPlan, dataset: Dataset, step: number): AgentProgress[] {
  const total = plan.steps.length;
  const roundStartup = new Map(dataset.rounds.map((r) => [r.id, r.startupId]));
  const lag: Record<AgentProgress['agent'], number> = { funding: 0, domain: 2, technology: 3 };
  return (['funding', 'domain', 'technology'] as const).map((agent) => {
    const eff = Math.max(0, Math.min(total, step - lag[agent]));
    const released = plan.steps.slice(0, eff).flat();
    const startups = new Set(released.map((c) => roundStartup.get(c.subject)).filter((x): x is string => !!x));
    const publishers = new Set(released.map((c) => c.publisher));
    const state: AgentState = step === 0 ? 'queued' : eff >= total ? 'done' : 'running';
    if (agent === 'funding') {
      return { agent, state, sourcesHit: publishers.size, wikiPagesWritten: startups.size, claimsProposed: released.length };
    }
    if (agent === 'domain') {
      return { agent, state, sourcesHit: startups.size * 2, wikiPagesWritten: Math.ceil(startups.size / 2), claimsProposed: startups.size };
    }
    return { agent, state, sourcesHit: Math.ceil(startups.size * 1.5), wikiPagesWritten: Math.ceil(startups.size / 2), claimsProposed: startups.size };
  });
}
