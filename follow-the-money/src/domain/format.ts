export function formatUsd(v: number | null | undefined): string {
  if (v === null || v === undefined) return 'unknown';
  const abs = Math.abs(v);
  if (abs >= 1e9) return `$${trim(v / 1e9)}B`;
  if (abs >= 1e6) return `$${trim(v / 1e6)}M`;
  if (abs >= 1e3) return `$${trim(v / 1e3)}K`;
  return `$${Math.round(v)}`;
}
function trim(n: number): string {
  return n >= 100 ? n.toFixed(0) : n >= 10 ? n.toFixed(1).replace(/\.0$/, '') : n.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}
export function formatDate(iso: string | null): string {
  return iso ?? '—';
}
export function pct(n: number): string {
  return `${Math.round(n * 100)}%`;
}
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}
export const TYPE_LABEL: Record<string, string> = {
  vc: 'VC', cvc: 'CVC', growth_pe: 'Growth / PE', accelerator: 'Accelerator', angel: 'Angel syndicate', sovereign: 'Sovereign fund',
};
export const TIER_LABEL: Record<string, string> = { top: 'Top tier', established: 'Established', emerging: 'Emerging', micro: 'Micro' };

/** Log slider for "total raised": 0 = no minimum, 1..100 maps log-uniformly onto $100K..$10B. */
export const RAISED_SLIDER_MIN_LOG = 5;
export const RAISED_SLIDER_MAX_LOG = 10;
export function sliderToUsd(v: number): number {
  if (v <= 0) return 0;
  const usd = 10 ** (RAISED_SLIDER_MIN_LOG + ((v - 1) / 99) * (RAISED_SLIDER_MAX_LOG - RAISED_SLIDER_MIN_LOG));
  const mag = 10 ** (Math.floor(Math.log10(usd)) - 1);
  return Math.round(usd / mag) * mag;
}
export function usdToSlider(usd: number): number {
  if (usd <= 0) return 0;
  const t = (Math.log10(usd) - RAISED_SLIDER_MIN_LOG) / (RAISED_SLIDER_MAX_LOG - RAISED_SLIDER_MIN_LOG);
  return Math.max(1, Math.min(100, Math.round(1 + t * 99)));
}
