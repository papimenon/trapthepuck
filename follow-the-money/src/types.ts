// Core domain types for Follow the Money. Everything bundled is ILLUSTRATIVE SAMPLE DATA.

export const STAGES = [
  'Pre-seed', 'Seed', 'Series A', 'Series B', 'Series C', 'Series D',
  'Series E', 'Series F', 'Series G+', 'Public',
] as const;
export type Stage = (typeof STAGES)[number];

export const STAGE_BANDS = ['Pre-seed–Seed', 'Series A–B', 'Series C–D', 'Series E+'] as const;
export type StageBand = (typeof STAGE_BANDS)[number];

export const REGIONS = ['North America', 'Europe', 'Asia-Pacific', 'Middle East', 'Other'] as const;
export type Region = (typeof REGIONS)[number];

export const INVESTOR_TYPES = ['vc', 'cvc', 'growth_pe', 'accelerator', 'angel', 'sovereign'] as const;
export type InvestorType = (typeof INVESTOR_TYPES)[number];

export const STARTUP_STATUSES = ['active', 'acquired', 'shut_down'] as const;
export type StartupStatus = (typeof STARTUP_STATUSES)[number];

export type Role = 'lead' | 'participant';
export type Tier = 'top' | 'established' | 'emerging' | 'micro';
export type AgentName = 'funding' | 'domain' | 'technology' | 'user';

export type SourceType =
  | 'regulatory_filing' | 'licensed_db' | 'company_press' | 'investor_site'
  | 'major_news' | 'trade_press' | 'blog_social' | 'user_correction';

export type ClaimStatus = 'proposed' | 'corroborated' | 'promoted' | 'disputed' | 'rejected';
export type Relation = 'round_participation' | 'round_amount';

interface ClaimBase {
  id: string;
  /** Round id the claim is about. */
  subject: string;
  sourceUrl: string;
  sourceType: SourceType;
  /** Publisher name; two claims are "independent" only if publishers differ. */
  publisher: string;
  retrievedAt: string; // ISO date
  evidence: string; // quoted evidence (fictional in sample data)
  agent: AgentName;
  confidence: number; // 0..1
  /** Status as ingested (usually 'proposed'; reviewers may pre-set 'rejected'). The merge step computes the effective status. */
  status: ClaimStatus;
  runId: string;
}

export interface ParticipationClaim extends ClaimBase {
  relation: 'round_participation';
  value: { investorId: string; role: Role };
  /** User corrections only: 'reject' flags the edge as wrong, 'assert' forces it. */
  userAction?: 'reject' | 'assert';
}

export interface AmountClaim extends ClaimBase {
  relation: 'round_amount';
  /** USD; null = source states amount undisclosed. */
  value: number | null;
  userAction?: 'assert';
}

export type Claim = ParticipationClaim | AmountClaim;

export interface SubSegment { id: string; name: string; color: string; description: string }

export interface Domain {
  id: string;
  name: string;
  definition: string;
  subSegments: SubSegment[];
  /** Overrides applied on top of the global default filters. */
  defaultFilters?: DeepPartialFilters;
  draft?: boolean;
  knownCompanies?: string[];
}

export interface Technology {
  approach: string;
  maturity: 'research' | 'prototype' | 'pilot' | 'production';
  competitors: string[];
}

export interface SourceRef {
  url: string; publisher: string; type: SourceType; retrievedAt: string; confidence: number;
}

export interface Startup {
  id: string;
  name: string;
  aliases: string[];
  domainId: string;
  subSegmentId: string;
  hq: Region | null;
  founded: number;
  headcount: number | null;
  status: StartupStatus;
  domainFit: number;
  context: boolean;
  maturity: Stage;
  technology: Technology;
  profileSource: SourceRef;
}

export interface Investor {
  id: string;
  name: string;
  aliases: string[];
  type: InvestorType;
  hq: Region | null;
  stageFocus: StageBand[];
  aumUsd: number | null;
  exitsOver500M: number | null;
  profileSource: SourceRef;
}

export interface Round { id: string; startupId: string; stage: Stage; date: string }

export interface RunInfo { id: string; label: string; date: string }

export interface Dataset {
  label: string;
  referenceDate: string;
  domains: Domain[];
  investors: Investor[];
  startups: Startup[];
  rounds: Round[];
  runs: RunInfo[];
  /** Claims ingested in earlier (sample) runs. */
  claims: Claim[];
  /** Pool a simulated run draws from (runIds run-2-quick / run-2-deep). */
  pendingClaims: Claim[];
}

// ---------- Filters ----------
export interface StartupFilters {
  maturityMin: number; // stage index
  maturityMax: number;
  showContext: boolean;
  totalRaisedMinUsd: number;
  totalRaisedUnknown: boolean;
  headcountMin: number;
  headcountMax: number | null;
  headcountUnknown: boolean;
  lastRoundWithinYears: number | null; // null = any
  lastRoundUnknown: boolean;
  statuses: StartupStatus[];
  regions: Region[]; // empty = all
  regionUnknown: boolean;
  domainFitMin: number;
}
export interface InvestorFilters {
  stageFocus: StageBand[]; // empty = all
  stageFocusUnknown: boolean;
  tiers: Tier[];
  types: InvestorType[];
  roles: Role[];
  minDeals: number;
  regions: Region[]; // empty = all
  regionUnknown: boolean;
}
export interface FilterState { startups: StartupFilters; investors: InvestorFilters }
export interface DeepPartialFilters { startups?: Partial<StartupFilters>; investors?: Partial<InvestorFilters> }

// ---------- Knowledge (merged) ----------
export interface AmountCandidate { claimId: string; value: number; sourceType: SourceType; publisher: string; sourceUrl: string }

export interface Participation {
  key: string; // roundId|investorId
  roundId: string;
  startupId: string;
  investorId: string;
  role: Role;
  stage: Stage;
  date: string;
  amountUsd: number | null;
  amountStatus: ClaimStatus | null;
  amountDisputed: boolean;
  amountCandidates: AmountCandidate[];
  /** Number of promoted participants in the round (for capital split). */
  roundParticipants: number;
  claimIds: string[]; // all claims backing participation + amount
  sourceCount: number;
  userOverride: boolean;
}
