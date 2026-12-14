import type { Claim, Domain, FilterState, SubSegment } from '../types';
import { INVESTOR_TYPES, REGIONS, STAGE_BANDS, STAGES, STARTUP_STATUSES } from '../types';
import type { MergeIntent } from './corrections';

/** Runtime validators for anything read back from localStorage (it can be stale, edited or corrupt). */
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

const SOURCE_TYPES = ['regulatory_filing', 'licensed_db', 'company_press', 'investor_site', 'major_news', 'trade_press', 'blog_social', 'user_correction'];
const STATUSES = ['proposed', 'corroborated', 'promoted', 'disputed', 'rejected'];
const AGENTS = ['funding', 'domain', 'technology', 'user'];

/** Only user-correction claims are ever read from storage. */
export function isUserClaim(v: unknown): v is Claim {
  if (!isObj(v)) return false;
  const base = ['id', 'subject', 'sourceUrl', 'publisher', 'retrievedAt', 'evidence', 'runId'].every((k) => isStr(v[k]));
  if (!base || v['sourceType'] !== 'user_correction') return false;
  if (!SOURCE_TYPES.includes(v['sourceType'] as string) || !STATUSES.includes(v['status'] as string) || !AGENTS.includes(v['agent'] as string)) return false;
  if (!isNum(v['confidence'])) return false;
  if (v['relation'] === 'round_participation') {
    const val = v['value'];
    return isObj(val) && isStr(val['investorId']) && (val['role'] === 'lead' || val['role'] === 'participant') && (v['userAction'] === undefined || v['userAction'] === 'reject' || v['userAction'] === 'assert');
  }
  if (v['relation'] === 'round_amount') return (v['value'] === null || (isNum(v['value']) && v['value'] >= 0)) && (v['userAction'] === undefined || v['userAction'] === 'assert');
  return false;
}

function isSubSegment(v: unknown): v is SubSegment {
  return isObj(v) && isStr(v['id']) && isStr(v['name']) && isStr(v['color']) && /^#[0-9a-f]{6}$/i.test(v['color'] as string) && isStr(v['description']);
}
export function isDraftDomain(v: unknown): v is Domain {
  return isObj(v) && isStr(v['id']) && isStr(v['name']) && isStr(v['definition']) && v['draft'] === true
    && Array.isArray(v['subSegments']) && v['subSegments'].every(isSubSegment)
    && (v['knownCompanies'] === undefined || (Array.isArray(v['knownCompanies']) && v['knownCompanies'].every(isStr)));
}
export function isMergeIntent(v: unknown): v is MergeIntent {
  return isObj(v) && isStr(v['id']) && isStr(v['keepId']) && isStr(v['mergeId']) && isStr(v['createdAt']);
}
export function isLibraryItemShape(v: unknown): boolean {
  return isObj(v) && isStr(v['id']) && isStr(v['fileName']) && isNum(v['size']) && isStr(v['mime'])
    && SOURCE_TYPES.includes(v['sourceType'] as string) && ['private', 'team', 'org'].includes(v['visibility'] as string)
    && ['public', 'internal', 'confidential', 'restricted'].includes(v['confidentiality'] as string) && isStr(v['addedAt']);
}

/** Keep only the valid entries of a stored array (non-arrays become []). */
export function validList<T>(raw: unknown, guard: (x: unknown) => boolean): T[] {
  return Array.isArray(raw) ? (raw.filter(guard) as T[]) : [];
}

// ---------- filters ----------
const clampInt = (v: unknown, d: number, lo: number, hi: number) => (isNum(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d);
const clamp = (v: unknown, d: number, lo: number, hi: number) => (isNum(v) ? Math.min(hi, Math.max(lo, v)) : d);
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
const list = <T extends string>(v: unknown, allowed: readonly T[], d: T[]): T[] =>
  Array.isArray(v) ? [...new Set(v.filter((x): x is T => allowed.includes(x as T)))] : d;

/** Field-by-field validation: anything missing or of the wrong type falls back to `fallback`'s value. Never throws. */
export function sanitizeFilters(raw: unknown, fallback: FilterState): FilterState {
  if (!isObj(raw)) return fallback;
  const s = isObj(raw['startups']) ? raw['startups'] : {};
  const i = isObj(raw['investors']) ? raw['investors'] : {};
  const fs = fallback.startups;
  const fi = fallback.investors;
  const last = STAGES.length - 1;
  let mMin = clampInt(s['maturityMin'], fs.maturityMin, 0, last);
  let mMax = clampInt(s['maturityMax'], fs.maturityMax, 0, last);
  if (mMin > mMax) [mMin, mMax] = [mMax, mMin];
  return {
    startups: {
      maturityMin: mMin,
      maturityMax: mMax,
      showContext: bool(s['showContext'], fs.showContext),
      totalRaisedMinUsd: clamp(s['totalRaisedMinUsd'], fs.totalRaisedMinUsd, 0, 1e12),
      totalRaisedUnknown: bool(s['totalRaisedUnknown'], fs.totalRaisedUnknown),
      headcountMin: clamp(s['headcountMin'], fs.headcountMin, 0, 1e7),
      headcountMax: s['headcountMax'] === null ? null : isNum(s['headcountMax']) ? clamp(s['headcountMax'], 0, 0, 1e7) : fs.headcountMax,
      headcountUnknown: bool(s['headcountUnknown'], fs.headcountUnknown),
      lastRoundWithinYears: s['lastRoundWithinYears'] === null ? null : isNum(s['lastRoundWithinYears']) ? clamp(s['lastRoundWithinYears'], 5, 0, 100) : fs.lastRoundWithinYears,
      lastRoundUnknown: bool(s['lastRoundUnknown'], fs.lastRoundUnknown),
      statuses: list(s['statuses'], STARTUP_STATUSES, fs.statuses),
      regions: list(s['regions'], REGIONS, fs.regions),
      regionUnknown: bool(s['regionUnknown'], fs.regionUnknown),
      domainFitMin: clamp(s['domainFitMin'], fs.domainFitMin, 0, 1),
    },
    investors: {
      stageFocus: list(i['stageFocus'], STAGE_BANDS, fi.stageFocus),
      stageFocusUnknown: bool(i['stageFocusUnknown'], fi.stageFocusUnknown),
      tiers: list(i['tiers'], ['top', 'established', 'emerging', 'micro'] as const, fi.tiers),
      types: list(i['types'], INVESTOR_TYPES, fi.types),
      roles: list(i['roles'], ['lead', 'participant'] as const, fi.roles),
      minDeals: clampInt(i['minDeals'], fi.minDeals, 0, 10_000),
      regions: list(i['regions'], REGIONS, fi.regions),
      regionUnknown: bool(i['regionUnknown'], fi.regionUnknown),
    },
  };
}

/** Stored presets: a plain object of name → filter state; invalid entries are dropped, valid ones sanitised. */
export function sanitizePresets(raw: unknown, fallback: FilterState): Record<string, FilterState> {
  const out: Record<string, FilterState> = {};
  if (!isObj(raw)) return out;
  for (const [name, v] of Object.entries(raw)) {
    if (isObj(v) && name.length > 0 && name.length <= 40 && name !== '__proto__') out[name] = sanitizeFilters(v, fallback);
  }
  return out;
}
