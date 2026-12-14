import type {
  AmountClaim, Claim, Dataset, Investor, InvestorType, ParticipationClaim, Region, Role, Round, SourceRef, SourceType,
  Stage, StageBand, Startup, StartupStatus,
} from '../types';
import { STAGES } from '../types';
import { APPROACHES, CONTEXT_COMPANIES, DOMAINS, STEMS, SUFFIXES } from './domains';
import { Rng } from './rng';

export const REFERENCE_DATE = '2026-12-14';
export const SEED_LABEL = 'Illustrative sample data — fictional startups, investors, rounds and sources. Not real-world facts.';

interface InvSpec {
  name: string; type: InvestorType; hq: Region | null; focus: StageBand[]; aumB: number | null; exits: number | null; domains: string[]; hub: number;
}
const E: StageBand = 'Pre-seed–Seed', AB: StageBand = 'Series A–B', CD: StageBand = 'Series C–D', L: StageBand = 'Series E+';
const AG = 'agentic-ai', EM = 'embodied-ai', PQ = 'pqc', QN = 'quantum-networking', PN = 'physics-native-ai';

/** Fictional investor pool. `hub` biases how often an investor shows up. */
const INVESTORS: InvSpec[] = [
  { name: 'Northwind Ventures', type: 'vc', hq: 'North America', focus: [E, AB], aumB: 2.4, exits: 3, domains: [AG, EM, PN], hub: 3 },
  { name: 'Cobalt Peak Capital', type: 'vc', hq: 'North America', focus: [AB, CD], aumB: 6.8, exits: 7, domains: [AG, EM, PQ], hub: 3 },
  { name: 'Meridian Arc Partners', type: 'growth_pe', hq: 'North America', focus: [CD, L], aumB: 21, exits: 12, domains: [AG, EM, PN], hub: 2 },
  { name: 'Lumen Forge Ventures', type: 'vc', hq: 'Europe', focus: [E, AB], aumB: 1.1, exits: 1, domains: [QN, PQ, PN], hub: 3 },
  { name: 'Halcyon Reach Capital', type: 'growth_pe', hq: 'North America', focus: [CD, L], aumB: 34, exits: 15, domains: [AG, EM], hub: 2 },
  { name: 'Tidewater Launchpad', type: 'accelerator', hq: 'North America', focus: [E], aumB: 0.2, exits: 0, domains: [AG, PQ, QN], hub: 2 },
  { name: 'Orbital Garden Ventures', type: 'vc', hq: 'North America', focus: [E, AB], aumB: 0.9, exits: 1, domains: [EM, QN, PN], hub: 2 },
  { name: 'Ferrous Labs Ventures', type: 'cvc', hq: 'North America', focus: [AB, CD], aumB: 3.0, exits: 2, domains: [AG, EM, PN], hub: 2 },
  { name: 'Ardent Delta Capital', type: 'vc', hq: 'Europe', focus: [AB, CD], aumB: 3.7, exits: 4, domains: [PQ, QN, AG], hub: 3 },
  { name: 'Sable Harbor Partners', type: 'growth_pe', hq: 'North America', focus: [CD, L], aumB: 18, exits: 9, domains: [EM, AG], hub: 1 },
  { name: 'Kestrel Bay Ventures', type: 'vc', hq: 'Asia-Pacific', focus: [E, AB], aumB: 1.6, exits: 2, domains: [EM, PN, QN], hub: 2 },
  { name: 'Nimbus Row Capital', type: 'vc', hq: 'Europe', focus: [E], aumB: 0.4, exits: 0, domains: [PQ, PN, AG], hub: 2 },
  { name: 'Vantage Lattice Ventures', type: 'cvc', hq: 'North America', focus: [AB, CD], aumB: 2.2, exits: 1, domains: [PQ, QN, AG], hub: 2 },
  { name: 'Pioneer Ridge Accelerator', type: 'accelerator', hq: 'North America', focus: [E], aumB: 0.1, exits: 0, domains: [EM, PN, AG], hub: 1 },
  { name: 'Aster & Vale Capital', type: 'vc', hq: 'Europe', focus: [AB], aumB: 1.9, exits: 2, domains: [QN, PQ], hub: 2 },
  { name: 'Redwood Signal Capital', type: 'vc', hq: 'North America', focus: [E, AB], aumB: 1.3, exits: 2, domains: [AG, PQ], hub: 2 },
  { name: 'Silverline Growth Equity', type: 'growth_pe', hq: 'North America', focus: [L], aumB: 42, exits: 18, domains: [AG, EM, PN], hub: 1 },
  { name: 'Polar Fern Ventures', type: 'vc', hq: 'Europe', focus: [E, AB], aumB: 0.7, exits: 0, domains: [QN, PN], hub: 2 },
  { name: 'Granite Loop Partners', type: 'vc', hq: 'North America', focus: [AB, CD], aumB: 4.5, exits: 5, domains: [EM, PQ, AG], hub: 2 },
  { name: 'Zenith Orchard Ventures', type: 'cvc', hq: 'Asia-Pacific', focus: [AB, CD], aumB: 5.1, exits: 3, domains: [EM, PN, QN], hub: 2 },
  { name: 'Helix Ward Capital', type: 'vc', hq: 'Middle East', focus: [AB], aumB: null, exits: 1, domains: [PQ, QN, AG], hub: 1 },
  { name: 'Juniper Cascade', type: 'vc', hq: 'North America', focus: [E], aumB: 0.5, exits: 1, domains: [AG, EM], hub: 2 },
  { name: 'Atlas Moth Ventures', type: 'vc', hq: 'North America', focus: [E, AB], aumB: 0.8, exits: 0, domains: [PN, QN, EM], hub: 1 },
  { name: 'Brightwater Sovereign Fund', type: 'sovereign', hq: 'Middle East', focus: [L], aumB: 120, exits: 20, domains: [AG, EM, PN], hub: 1 },
  { name: 'Copper Finch Angel Syndicate', type: 'angel', hq: 'North America', focus: [E], aumB: 0.05, exits: 0, domains: [AG, PQ, QN, PN], hub: 1 },
  { name: 'Ember Crown Capital', type: 'growth_pe', hq: 'Europe', focus: [CD, L], aumB: 15, exits: 8, domains: [PQ, AG, PN], hub: 1 },
  { name: 'Foxglove Quantum Fund', type: 'vc', hq: 'Europe', focus: [E, AB], aumB: 0.6, exits: 0, domains: [QN, PQ, PN], hub: 3 },
  { name: 'Delta Ibis Ventures', type: 'vc', hq: 'Asia-Pacific', focus: [AB, CD], aumB: 2.9, exits: 3, domains: [PN, EM, PQ], hub: 2 },
  { name: 'Marlowe Station Studio', type: 'accelerator', hq: 'Europe', focus: [E], aumB: 0.1, exits: 0, domains: [QN, PQ, PN], hub: 1 },
  { name: 'Tern Hollow Partners', type: 'vc', hq: 'North America', focus: [AB, CD], aumB: 3.3, exits: 4, domains: [AG, EM, PN], hub: 2 },
  { name: 'Onyx Meadow Corporate Ventures', type: 'cvc', hq: 'Europe', focus: [AB, CD], aumB: 1.7, exits: 1, domains: [PQ, QN, EM], hub: 1 },
  { name: 'Prism Harbor Equity', type: 'growth_pe', hq: 'Asia-Pacific', focus: [CD, L], aumB: 11, exits: 6, domains: [EM, PN, AG], hub: 1 },
  { name: 'Willow Gate Ventures', type: 'vc', hq: null, focus: [], aumB: null, exits: null, domains: [AG, PQ, QN], hub: 2 },
  { name: 'Yarrow Peak Capital', type: 'vc', hq: 'North America', focus: [AB], aumB: null, exits: 2, domains: [PN, EM, PQ], hub: 2 },
];

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const BASE_AMOUNT = [0.5e6, 2.5e6, 9e6, 28e6, 60e6, 110e6, 180e6, 300e6, 500e6, 800e6];
const DOMAIN_SCALE: Record<string, number> = { 'agentic-ai': 1, 'embodied-ai': 1.4, pqc: 0.8, 'quantum-networking': 0.7, 'physics-native-ai': 0.9 };
const STARTUP_COUNT: Record<string, number> = { 'agentic-ai': 26, 'embodied-ai': 22, pqc: 18, 'quantum-networking': 16, 'physics-native-ai': 19 };
const PENDING_STARTUPS = 3;

function bandOf(stageIdx: number): StageBand {
  return stageIdx <= 1 ? E : stageIdx <= 3 ? AB : stageIdx <= 5 ? CD : L;
}

function addDays(iso: string, days: number): string {
  return new Date(Date.parse(iso) + days * 86_400_000).toISOString().slice(0, 10);
}
function addMonths(iso: string, months: number): string {
  return addDays(iso, Math.round(months * 30.44));
}
function roundSig(n: number): number {
  const p = 10 ** (Math.floor(Math.log10(n)) - 1);
  return Math.round(n / p) * p;
}

const PUBLISHERS = {
  regulatory_filing: ['Demo Filings Registry'],
  licensed_db: ['DemoBase Pro', 'SampleBase Premium'],
  major_news: ['Sample Business Wire', 'Demo Financial Courier', 'Example Market Journal'],
  trade_press: ['Demo Tech Daily', 'Sample Venture Weekly', 'Fictional Deep Tech Review'],
  blog_social: ['Anonymous investor blog (sample)', 'Social post (sample)'],
} as const;

type Profile = 'A' | 'B' | 'C' | 'D' | 'E' | 'F';
type AmountProfile = 'primary' | 'agree' | 'dispute' | 'single' | 'none' | 'disputePrimary';

export function generateDataset(): Dataset {
  const rng = new Rng(20261214);
  let claimSeq = 0;

  const investors: Investor[] = INVESTORS.map((s) => {
    const id = `inv-${slug(s.name)}`;
    return {
      id, name: s.name, aliases: [s.name.split(' ')[0]!, s.name.replace(/ (Ventures|Capital|Partners|Fund)$/, '')].filter((a, i, arr) => arr.indexOf(a) === i && a !== s.name),
      type: s.type, hq: s.hq, stageFocus: s.focus, aumUsd: s.aumB === null ? null : Math.round(s.aumB * 1e9), exitsOver500M: s.exits,
      profileSource: {
        url: `https://sample-investor-directory.example/profiles/${slug(s.name)}`, publisher: 'Sample Investor Directory', type: 'licensed_db',
        retrievedAt: addDays(REFERENCE_DATE, -rng.int(20, 120)), confidence: Math.round((0.7 + rng.next() * 0.25) * 100) / 100,
      },
    };
  });
  const invBySpec = new Map(INVESTORS.map((s, i) => [s, investors[i]!]));

  const startups: Startup[] = [];
  const rounds: Round[] = [];
  const claims: Claim[] = [];
  const pendingClaims: Claim[] = [];

  // ---- claim factories ----
  const claimBase = (
    round: Round, startup: Startup, investor: Investor | null, type: SourceType, publisher: string, runId: string, retrievedAt: string,
    confidenceBase: number,
  ) => ({
    id: `${runId.startsWith('run-2') ? 'p' : 'c'}-${String(++claimSeq).padStart(5, '0')}`,
    subject: round.id,
    sourceType: type,
    publisher,
    sourceUrl: `https://${slug(publisher)}.example/${type}/${round.id}/${claimSeq}`,
    retrievedAt,
    evidence: investor
      ? `“${startup.name} announced a ${round.stage} financing with participation from ${investor.name}.” (fictional sample quote)`
      : `“${startup.name} closed its ${round.stage} round.” (fictional sample quote)`,
    agent: 'funding' as const,
    confidence: Math.min(0.99, Math.round((confidenceBase + rng.next() * 0.08) * 100) / 100),
    status: 'proposed' as const,
    runId,
  });

  const secondarySource = (startup: Startup, investor: Investor, exclude: Set<string>): { type: SourceType; publisher: string } => {
    for (let tries = 0; tries < 20; tries++) {
      const kind = rng.weighted(['company_press', 'investor_site', 'major_news', 'trade_press'] as const, [2, 1.5, 3, 3]);
      const publisher = kind === 'company_press' ? `${startup.name} newsroom` : kind === 'investor_site' ? `${investor.name} website` : rng.pick(PUBLISHERS[kind]);
      if (!exclude.has(publisher)) { exclude.add(publisher); return { type: kind, publisher }; }
    }
    return { type: 'trade_press', publisher: `Sample Digest ${claimSeq}` };
  };

  const genParticipation = (
    out: Claim[], round: Round, startup: Startup, investor: Investor, role: Role, profile: Profile, runId: string, retrieved: string,
    upgradeRun: string,
  ) => {
    const used = new Set<string>();
    const val = { investorId: investor.id, role };
    const push = (type: SourceType, publisher: string, rid: string, conf: number, status: 'proposed' | 'rejected' = 'proposed') => {
      const c: ParticipationClaim = { ...claimBase(round, startup, investor, type, publisher, rid, retrieved, conf), relation: 'round_participation', value: val };
      c.status = status;
      out.push(c);
    };
    switch (profile) {
      case 'A': {
        const t = rng.chance(0.6) ? 'regulatory_filing' : 'licensed_db';
        push(t, rng.pick(PUBLISHERS[t]), runId, 0.86);
        if (rng.chance(0.4)) { const s = secondarySource(startup, investor, used); push(s.type, s.publisher, runId, 0.7); }
        break;
      }
      case 'B': {
        const a = secondarySource(startup, investor, used); const b = secondarySource(startup, investor, used);
        push(a.type, a.publisher, runId, 0.72); push(b.type, b.publisher, runId, 0.66);
        break;
      }
      case 'C': {
        const a = secondarySource(startup, investor, used);
        push(a.type, a.publisher, runId, 0.58);
        break;
      }
      case 'D': {
        // Corroborated only: same publisher twice, or a secondary plus a blog post.
        const a = secondarySource(startup, investor, used);
        push(a.type, a.publisher, runId, 0.6);
        if (rng.chance(0.5)) push(a.type, a.publisher, runId, 0.55);
        else push('blog_social', rng.pick(PUBLISHERS.blog_social), runId, 0.35);
        break;
      }
      case 'E': {
        // Single secondary in an earlier run, independent confirmation in a later run → promoted by the merge.
        const a = secondarySource(startup, investor, used); const b = secondarySource(startup, investor, used);
        push(a.type, a.publisher, runId, 0.62);
        push(b.type, b.publisher, upgradeRun, 0.66);
        break;
      }
      case 'F': {
        const a = secondarySource(startup, investor, used);
        push(a.type, a.publisher, runId, 0.3, 'rejected');
        break;
      }
    }
  };

  const genAmount = (out: Claim[], round: Round, startup: Startup, amount: number, profile: AmountProfile, runId: string, retrieved: string) => {
    const used = new Set<string>();
    const push = (type: SourceType, publisher: string, value: number | null, conf: number) => {
      const c: AmountClaim = { ...claimBase(round, startup, null, type, publisher, runId, retrieved, conf), relation: 'round_amount', value };
      if (value === null) c.evidence = `“${startup.name} did not disclose the size of its ${round.stage} round.” (fictional sample quote)`;
      else c.evidence = `“${startup.name} raised $${(value / 1e6).toFixed(value >= 1e7 ? 0 : 1)}M in a ${round.stage} round.” (fictional sample quote)`;
      out.push(c);
    };
    const near = (v: number) => roundSig(v * (0.97 + rng.next() * 0.06));
    const dispute = () => roundSig(amount * (rng.chance(0.5) ? 0.5 + rng.next() * 0.25 : 1.35 + rng.next() * 0.4));
    const dummy = {} as Investor;
    switch (profile) {
      case 'primary': { const t = rng.chance(0.6) ? 'regulatory_filing' : 'licensed_db'; push(t, rng.pick(PUBLISHERS[t]), amount, 0.88); break; }
      case 'agree': {
        const a = secondarySource(startup, dummy, used); const b = secondarySource(startup, dummy, used);
        push(a.type, a.publisher, near(amount), 0.74); push(b.type, b.publisher, near(amount), 0.7);
        break;
      }
      case 'dispute': {
        const a = secondarySource(startup, dummy, used); const b = secondarySource(startup, dummy, used);
        push(a.type, a.publisher, amount, 0.7); push(b.type, b.publisher, dispute(), 0.62);
        break;
      }
      case 'disputePrimary': {
        push('licensed_db', rng.pick(PUBLISHERS.licensed_db), amount, 0.85);
        const b = secondarySource(startup, dummy, used);
        push(b.type, b.publisher, dispute(), 0.6);
        break;
      }
      case 'single': { const a = secondarySource(startup, dummy, used); push(a.type, a.publisher, amount, 0.6); break; }
      case 'none': { if (rng.chance(0.6)) { const a = secondarySource(startup, dummy, used); push(a.type, a.publisher, null, 0.55); } break; }
    }
  };

  const pickInvestors = (stageIdx: number, k: number, pool: InvSpec[], exclude: Set<InvSpec>): InvSpec[] => {
    const avail = pool.filter((p) => !exclude.has(p));
    const chosen: InvSpec[] = [];
    const band = bandOf(stageIdx);
    for (let n = 0; n < Math.min(k, avail.length); n++) {
      const rest = avail.filter((p) => !chosen.includes(p));
      const weights = rest.map((p) => {
        let w = p.hub;
        w *= p.focus.length === 0 ? 1 : p.focus.includes(band) ? 4 : 0.4;
        if (p.type === 'accelerator' && stageIdx > 1) w *= 0.1;
        if (p.type === 'angel' && stageIdx > 2) w *= 0.1;
        if (p.type === 'growth_pe' && stageIdx < 3) w *= 0.05;
        if (p.type === 'sovereign' && stageIdx < 5) w *= 0.05;
        return w;
      });
      chosen.push(rng.weighted(rest, weights));
    }
    return chosen;
  };

  // ---- per-domain generation ----
  for (const domain of DOMAINS) {
    // Cap each domain's active investors at 13 (deterministic), keeping the roster in the spec's 8–15 range.
    const pool = rng.shuffle(INVESTORS.filter((s) => s.domains.includes(domain.id))).slice(0, 13);
    const stems = rng.shuffle(STEMS[domain.id]!);
    const total = STARTUP_COUNT[domain.id]!;
    const contextNames = CONTEXT_COMPANIES[domain.id]!;
    const scale = DOMAIN_SCALE[domain.id]!;
    const regularCount = total;
    const domainStartups: Startup[] = [];

    for (let n = 0; n < regularCount + contextNames.length; n++) {
      const isContext = n >= regularCount;
      const stem = isContext ? contextNames[n - regularCount]! : stems[n]!;
      const name = isContext ? stem : `${stem} ${rng.pick(SUFFIXES[domain.id]!)}`;
      const id = `st-${slug(name)}`;
      const isPending = !isContext && n >= regularCount - PENDING_STARTUPS;
      const sub = domain.subSegments[n % domain.subSegments.length]!;
      const hq = rng.chance(0.08) ? null : rng.weighted<Region>(['North America', 'Europe', 'Asia-Pacific', 'Middle East', 'Other'], [50, 22, 14, 8, 6]);
      const targetIdx = isContext ? rng.pick([8, 9]) : isPending ? rng.int(1, 3) : rng.weighted([0, 1, 2, 3, 4, 5, 6, 7, 8], [0.7, 3, 4.5, 3.8, 2.4, 1.1, 0.35, 0.2, 0.12]);
      const statusRoll = rng.next();
      const status: StartupStatus = isContext || isPending ? 'active' : statusRoll < 0.9 ? 'active' : statusRoll < 0.96 ? 'acquired' : 'shut_down';
      const stale = !isContext && !isPending && (status !== 'active' || rng.chance(0.05));
      const monthsSinceLast = isContext ? rng.int(4, 30) : isPending ? rng.int(4, 14) : stale ? rng.int(62, 90) : rng.int(2, 44);

      // Stage sequence ending at target
      const startIdx = isContext ? targetIdx : Math.max(0, targetIdx - rng.int(1, 3));
      const seq: number[] = [];
      for (let s = startIdx; s <= targetIdx; s++) seq.push(s);
      const lastDate = addMonths(REFERENCE_DATE, -monthsSinceLast);
      const dates: string[] = [];
      let cursor = lastDate;
      for (let r = seq.length - 1; r >= 0; r--) {
        dates[r] = cursor;
        cursor = addMonths(cursor, -rng.int(10, 24));
      }
      const firstYear = Number(dates[0]!.slice(0, 4));
      const founded = isContext ? rng.int(1998, 2012) : Math.max(2012, firstYear - rng.int(0, 2));
      const headcount = rng.chance(0.15) ? null : Math.round(4 * 1.7 ** targetIdx * (0.7 + rng.next() * 0.7) * (isContext ? 4 : 1));
      const approach = rng.pick(APPROACHES[sub.id]!);
      const startup: Startup = {
        id, name, aliases: isContext ? [] : [stem, `${stem} Inc.`], domainId: domain.id, subSegmentId: sub.id, hq, founded, headcount, status,
        domainFit: isContext ? 0.75 : isPending ? Math.round((0.72 + rng.next() * 0.26) * 100) / 100 : rng.chance(0.09) ? Math.round((0.42 + rng.next() * 0.17) * 100) / 100 : Math.round((0.6 + rng.next() * 0.4) * 100) / 100,
        context: isContext, maturity: STAGES[targetIdx]!,
        technology: {
          approach,
          maturity: targetIdx <= 1 ? rng.pick(['research', 'prototype'] as const) : targetIdx <= 3 ? rng.pick(['prototype', 'pilot'] as const) : targetIdx <= 5 ? rng.pick(['pilot', 'production'] as const) : 'production',
          competitors: [],
        },
        profileSource: {
          url: `https://sample-company-profiles.example/${slug(name)}`, publisher: 'Sample Company Profiles', type: isContext ? 'company_press' : 'licensed_db',
          retrievedAt: addDays(REFERENCE_DATE, -rng.int(10, 160)), confidence: Math.round((0.65 + rng.next() * 0.3) * 100) / 100,
        } satisfies SourceRef,
      };
      startups.push(startup);
      domainStartups.push(startup);

      seq.forEach((stageIdx, r) => {
        const round: Round = { id: `rd-${slug(name)}-${slug(STAGES[stageIdx]!)}`, startupId: id, stage: STAGES[stageIdx]! as Stage, date: dates[r]! };
        rounds.push(round);
        const amountTrue = roundSig(Math.max(250_000, BASE_AMOUNT[stageIdx]! * scale * Math.exp((rng.next() - 0.5) * 0.9)));
        const k = isContext ? rng.int(2, 3) : stageIdx <= 1 ? rng.int(1, 3) : rng.int(2, 4);
        const picks = pickInvestors(stageIdx, k, pool, new Set());
        const recent = monthsBetween(round.date) <= 8;
        const baseRun = recent ? 'run-1' : 'run-0';
        const retrieved = (extra = 0) => {
          const t = addDays(round.date, rng.int(3, 45) + extra);
          return t > REFERENCE_DATE ? REFERENCE_DATE : t;
        };

        // Pending startups are discovered by the simulated run; everything about them goes to the pending pool.
        const target: Claim[] = isPending ? pendingClaims : claims;
        // The first pending startup is found by a quick refresh already; the rest need a deep run.
        const runId = isPending ? (n === regularCount - PENDING_STARTUPS ? 'run-2-quick' : 'run-2-deep') : baseRun;
        picks.forEach((spec, pi) => {
          const inv = invBySpec.get(spec)!;
          const role: Role = pi === 0 ? 'lead' : rng.chance(0.12) ? 'lead' : 'participant';
          let profile: Profile;
          if (r === 0 && pi === 0) profile = rng.chance(0.5) ? 'A' : 'B';
          else profile = rng.weighted<Profile>(['A', 'B', 'C', 'D', 'E', 'F'], isPending ? [30, 40, 20, 5, 0, 5] : [28, 33, 12, 7, 8, 4]);
          const ret = isPending ? retrieved() : retrieved();
          const upgradeRun = isPending ? runId : 'run-1';
          genParticipation(target, round, startup, inv, role, profile, runId, ret, upgradeRun);
        });
        const aprof = rng.weighted<AmountProfile>(['primary', 'agree', 'dispute', 'disputePrimary', 'single', 'none'], [24, 32, 8, 3, 18, 15]);
        genAmount(target, round, startup, amountTrue, aprof, runId, retrieved());
      });
    }

    // competitors (names of other startups in the same sub-segment)
    for (const s of domainStartups) {
      const peers = domainStartups.filter((o) => o.id !== s.id && o.subSegmentId === s.subSegmentId && !o.context).slice(0, 2);
      s.technology.competitors = peers.map((p) => p.name);
    }

    // ---- quick-refresh pending claims: new rounds for existing startups, plus upgrades of single-source edges ----
    const existing = domainStartups.filter((s) => !s.context && s.status === 'active' && STAGES.indexOf(s.maturity) <= 3 && !pendingClaims.some((c) => c.subject.startsWith(`rd-${slug(s.name)}-`)));
    const growers = rng.shuffle(existing).slice(0, 4);
    for (const s of growers) {
      const lastRound = rounds.filter((r) => r.startupId === s.id).sort((a, b) => (a.date < b.date ? 1 : -1))[0]!;
      const nextIdx = Math.min(STAGES.indexOf(lastRound.stage) + 1, 8);
      if (STAGES[nextIdx] === lastRound.stage) continue;
      const date = addDays('2026-10-01', rng.int(0, 60));
      const round: Round = { id: `rd-${slug(s.name)}-${slug(STAGES[nextIdx]!)}`, startupId: s.id, stage: STAGES[nextIdx]! as Stage, date };
      rounds.push(round);
      const picks = pickInvestors(nextIdx, rng.int(2, 3), pool, new Set());
      const retrieved = () => addDays(date, rng.int(2, 8));
      picks.forEach((spec, pi) => {
        genParticipation(pendingClaims, round, s, invBySpec.get(spec)!, pi === 0 ? 'lead' : 'participant', pi === 0 ? 'A' : rng.weighted<Profile>(['A', 'B', 'C'], [30, 45, 25]), 'run-2-quick', retrieved(), 'run-2-quick');
      });
      genAmount(pendingClaims, round, s, roundSig(BASE_AMOUNT[nextIdx]! * scale * (0.8 + rng.next() * 0.5)), rng.weighted<AmountProfile>(['primary', 'agree', 'dispute', 'single'], [30, 40, 15, 15]), 'run-2-quick', retrieved());
    }
  }

  // Upgrade claims: pair up single-source ("proposed") baseline participation facts with a pending independent source.
  const byFact = new Map<string, ParticipationClaim[]>();
  for (const c of claims) {
    if (c.relation !== 'round_participation' || c.status === 'rejected') continue;
    const k = `${c.subject}|${c.value.investorId}`;
    const a = byFact.get(k); if (a) a.push(c); else byFact.set(k, [c]);
  }
  const singles = [...byFact.values()].filter((g) => g.length === 1 && g[0]!.sourceType !== 'blog_social').slice(0, 12);
  for (const [i, g] of singles.entries()) {
    const c = g[0]!;
    const round = rounds.find((r) => r.id === c.subject)!;
    const startup = startups.find((s) => s.id === round.startupId)!;
    const inv = investors.find((x) => x.id === c.value.investorId)!;
    const used = new Set([c.publisher]);
    const s2 = secondarySource(startup, inv, used);
    const up: ParticipationClaim = {
      ...claimBase(round, startup, inv, s2.type, s2.publisher, i % 2 === 0 ? 'run-2-quick' : 'run-2-deep', addDays(REFERENCE_DATE, -2), 0.7),
      relation: 'round_participation', value: c.value,
    };
    pendingClaims.push(up);
  }

  // Keep rounds that have no claims at all out of the registry.
  const claimedRounds = new Set([...claims, ...pendingClaims].map((c) => c.subject));
  const finalRounds = rounds.filter((r) => claimedRounds.has(r.id));

  return {
    label: SEED_LABEL,
    referenceDate: REFERENCE_DATE,
    domains: DOMAINS,
    investors,
    startups,
    rounds: finalRounds,
    runs: [
      { id: 'run-0', label: 'Sample run #1 (previous)', date: '2026-09-08' },
      { id: 'run-1', label: 'Sample run #2 (latest)', date: '2026-12-02' },
    ],
    claims,
    pendingClaims,
  };
}

function monthsBetween(iso: string): number {
  return (Date.parse(REFERENCE_DATE) - Date.parse(iso)) / (30.44 * 86_400_000);
}
