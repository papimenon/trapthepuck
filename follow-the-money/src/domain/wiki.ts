import type { Dataset, Domain } from '../types';
import { formatUsd, pct, TIER_LABEL, TYPE_LABEL } from './format';
import type { Knowledge } from './knowledge';
import { computeInvestorMetrics, computeStartupMetrics, momentumLabel, TIER_FORMULA, type TierResult } from './metrics';

export interface WikiPage { id: string; title: string; group: 'State of knowledge' | 'Startups' | 'Investors'; markdown: string }

/** Generates Markdown-ish wiki pages from merged claims. Everything is derived: no free text from outside sources. */
export function buildWiki(dataset: Dataset, domain: Domain, k: Knowledge, tiers: Map<string, TierResult>, asOf: string): WikiPage[] {
  const startups = dataset.startups.filter((s) => s.domainId === domain.id);
  const sIds = new Set(startups.map((s) => s.id));
  const parts = k.participations.filter((p) => sIds.has(p.startupId));
  const sMetrics = computeStartupMetrics(parts, asOf);
  const iMetrics = computeInvestorMetrics(parts, asOf);
  const iMap = new Map(dataset.investors.map((i) => [i.id, i]));
  const sMap = new Map(startups.map((s) => [s.id, s]));
  const roundIds = new Set(dataset.rounds.filter((r) => sIds.has(r.startupId)).map((r) => r.id));
  const facts = [...k.participationFacts, ...[...k.amountFacts.values()]].filter((f) => roundIds.has(f.roundId));
  const byStatus: Record<string, number> = {};
  for (const f of facts) byStatus[f.status] = (byStatus[f.status] ?? 0) + 1;
  const disputed = [...k.amountFacts.values()].filter((f) => f.status === 'disputed' && roundIds.has(f.roundId));
  const pending = k.participationFacts.filter((f) => f.status !== 'promoted' && f.status !== 'rejected' && roundIds.has(f.roundId));
  const roundMap = new Map(dataset.rounds.map((r) => [r.id, r]));

  const pages: WikiPage[] = [];
  const topInv = [...iMetrics.values()].sort((a, b) => b.capitalDeployedUsd - a.capitalDeployedUsd).slice(0, 5);
  const unknownAmounts = new Set(parts.filter((p) => p.amountUsd === null).map((p) => p.roundId)).size;
  pages.push({
    id: 'state', group: 'State of knowledge', title: `${domain.name}: state of knowledge`,
    markdown: [
      `# ${domain.name}: state of knowledge`,
      `> Illustrative sample data. Generated from claims after the deterministic merge step; nothing here is a real-world fact.`,
      `## Definition`, domain.definition,
      `## Coverage`,
      `- **${sMap.size}** startups in the registry, **${new Set(parts.map((p) => p.startupId)).size}** with at least one promoted funding edge`,
      `- **${new Set(parts.map((p) => p.investorId)).size}** investors with promoted deals, **${new Set(parts.map((p) => p.roundId)).size}** rounds on the map`,
      `- **${unknownAmounts}** rounds with an unknown (not yet promoted) amount`,
      `## Claim states (this domain)`,
      ...(['promoted', 'corroborated', 'proposed', 'disputed', 'rejected'] as const).map((s) => `- ${s}: **${byStatus[s] ?? 0}**`),
      `## Largest investors by capital deployed`,
      ...(topInv.length ? topInv.map((m) => `- [[${iMap.get(m.investorId)?.name}]]: ${formatUsd(m.capitalDeployedUsd)} across ${m.dealCount} deals`) : ['- none yet']),
      `## Open disputes`,
      ...(disputed.length
        ? disputed.slice(0, 10).map((f) => {
            const r = roundMap.get(f.roundId);
            return `- ${sMap.get(r?.startupId ?? '')?.name ?? '?'} ${r?.stage}: ${f.candidates.map((c) => formatUsd(c.value)).join(' vs ')}`;
          })
        : ['- none']),
      `## Awaiting promotion`,
      `${pending.length} participation claims are proposed or corroborated but not yet promoted (they need a primary source or two independent secondary sources).`,
      `## Merge rules`,
      `- Promote on one primary source (regulatory filing / licensed DB) or two independent secondary sources`,
      `- Amounts differing by more than 20% are marked **disputed**; both values stay visible`,
      `- User corrections outrank everything`,
    ].join('\n\n'),
  });

  for (const s of startups.filter((x) => sMetrics.has(x.id)).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const m = sMetrics.get(s.id)!;
    const sp = parts.filter((p) => p.startupId === s.id);
    const rounds = [...new Set(sp.map((p) => p.roundId))].map((id) => roundMap.get(id)!).sort((a, b) => (a.date < b.date ? -1 : 1));
    pages.push({
      id: s.id, group: 'Startups', title: s.name,
      markdown: [
        `# ${s.name}`,
        `> Illustrative sample data. ${s.context ? 'Context company (adjacent, not a pure play).' : ''}`,
        `**Sub-segment:** ${domain.subSegments.find((x) => x.id === s.subSegmentId)?.name} · **Status:** ${s.status} · **HQ:** ${s.hq ?? 'unknown'} · **Founded:** ${s.founded} · **Headcount:** ${s.headcount ?? 'unknown'}`,
        `## Summary`,
        `${s.technology.approach} Maturity: ${s.technology.maturity}. Domain fit ${s.domainFit.toFixed(2)}.`,
        `## Funding`,
        `- Total raised: **${formatUsd(m.totalRaisedUsd)}**${m.unknownAmountRounds ? ` (+${m.unknownAmountRounds} undisclosed/unpromoted)` : ''}`,
        `- Momentum: ${momentumLabel(m.momentum)} (${pct(m.momentum)} raised in the last 24 months)`,
        ...rounds.map((r) => {
          const inv = sp.filter((p) => p.roundId === r.id);
          const amt = inv[0]?.amountUsd ?? null;
          return `- ${r.date} · ${r.stage} · ${formatUsd(amt)}${inv[0]?.amountDisputed ? ' ⚠ disputed' : ''} — ${inv.map((p) => `${iMap.get(p.investorId)?.name}${p.role === 'lead' ? ' (lead)' : ''}`).join(', ')}`;
        }),
        `## Competitors`,
        s.technology.competitors.length ? s.technology.competitors.map((c) => `- ${c}`).join('\n') : '- none recorded',
        `## Sources`,
        `Profile: ${s.profileSource.publisher}, retrieved ${s.profileSource.retrievedAt}, confidence ${pct(s.profileSource.confidence)}.`,
      ].join('\n\n'),
    });
  }

  for (const i of dataset.investors.filter((x) => iMetrics.has(x.id)).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const m = iMetrics.get(i.id)!;
    const t = tiers.get(i.id);
    const ip = parts.filter((p) => p.investorId === i.id).sort((a, b) => (a.date < b.date ? 1 : -1));
    pages.push({
      id: i.id, group: 'Investors', title: i.name,
      markdown: [
        `# ${i.name}`,
        `> Illustrative sample data.`,
        `**Type:** ${TYPE_LABEL[i.type]} · **HQ:** ${i.hq ?? 'unknown'} · **AUM:** ${formatUsd(i.aumUsd)} · **Exits ≥ $500M:** ${i.exitsOver500M ?? 'unknown'}`,
        `**Stage focus:** ${i.stageFocus.join(', ') || 'unknown'} · **Computed tier:** ${t ? `${TIER_LABEL[t.tier]} (rank ${t.rank}, score ${t.score.toFixed(2)})` : 'n/a'}`,
        `## In this domain`,
        `- Capital deployed: **${formatUsd(m.capitalDeployedUsd)}** across **${m.dealCount}** deals (${m.ledLast3y} led in the last 3 years)`,
        ...ip.slice(0, 12).map((p) => `- ${p.date} · ${sMap.get(p.startupId)?.name} · ${p.stage} · ${p.role} · ${formatUsd(p.amountUsd)}`),
        `## Tier formula`, TIER_FORMULA,
      ].join('\n\n'),
    });
  }
  return pages;
}
