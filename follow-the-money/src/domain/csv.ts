import type { Investor, Participation, Startup } from '../types';

/** Escape one CSV cell. Also neutralises spreadsheet formula injection (cells starting with = + - @). */
export function csvCell(v: string | number | boolean | null | undefined): string {
  if (v === null || v === undefined) return '';
  let s = String(v);
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header: string[], rows: (string | number | boolean | null | undefined)[][]): string {
  return [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

export function participationsCsv(parts: Participation[], startups: Startup[], investors: Investor[], domainName: string): string {
  const sMap = new Map(startups.map((s) => [s.id, s]));
  const iMap = new Map(investors.map((i) => [i.id, i]));
  return toCsv(
    ['domain', 'startup', 'sub_segment', 'investor', 'investor_type', 'role', 'stage', 'round_date', 'round_amount_usd', 'amount_status', 'source_count', 'user_override', 'data_label'],
    parts.map((p) => [
      domainName, sMap.get(p.startupId)?.name, sMap.get(p.startupId)?.subSegmentId, iMap.get(p.investorId)?.name, iMap.get(p.investorId)?.type,
      p.role, p.stage, p.date, p.amountUsd, p.amountStatus ?? 'unknown', p.sourceCount, p.userOverride, 'illustrative sample data',
    ]),
  );
}
