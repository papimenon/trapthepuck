import type { SourceType } from '../types';

/** Source reliability ranking (higher = more reliable). User corrections outrank everything. */
export const SOURCE_RELIABILITY: Record<SourceType, number> = {
  user_correction: 100,
  regulatory_filing: 95,
  licensed_db: 85,
  company_press: 70,
  investor_site: 65,
  major_news: 60,
  trade_press: 45,
  blog_social: 20,
};

export const SOURCE_LABEL: Record<SourceType, string> = {
  user_correction: 'User correction',
  regulatory_filing: 'Regulatory filing',
  licensed_db: 'Licensed database',
  company_press: 'Company press release',
  investor_site: 'Investor website',
  major_news: 'Major news outlet',
  trade_press: 'Trade press',
  blog_social: 'Blog / social post',
};

/** Primary sources: a single one is enough to promote a claim. */
export function isPrimary(t: SourceType): boolean {
  return t === 'regulatory_filing' || t === 'licensed_db';
}

/** Secondary sources that count towards the "two independent sources" rule. Blogs/social never count. */
export function isCountableSecondary(t: SourceType): boolean {
  return t === 'company_press' || t === 'investor_site' || t === 'major_news' || t === 'trade_press';
}

export function normalizePublisher(p: string): string {
  return p.trim().toLowerCase().replace(/\s+/g, ' ');
}
