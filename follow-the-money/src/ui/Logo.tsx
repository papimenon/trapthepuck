import { useId } from 'react';

/** Follow the Money logo: a glowing money trail running through connected nodes and ending in an arrow. */
export function Logo({ size = 40, title = 'Follow the Money' }: { size?: number; title?: string }) {
  const uid = useId().replace(/:/g, '');
  const grad = `ftm-trail-${uid}`;
  const glow = `ftm-glow-${uid}`;
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" role="img" aria-label={title} focusable="false">
      <defs>
        <linearGradient id={grad} x1="8" y1="54" x2="56" y2="10" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#19e3c4" />
          <stop offset="0.55" stopColor="#7ee0a0" />
          <stop offset="1" stopColor="#ffb547" />
        </linearGradient>
        <filter id={glow} x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="2.2" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      <rect width="64" height="64" rx="15" fill="#0a1020" />
      <rect x="0.75" y="0.75" width="62.5" height="62.5" rx="14.3" fill="none" stroke="#24324d" strokeWidth="1.5" />
      <g filter={`url(#${glow})`} fill="none" stroke={`url(#${grad})`} strokeLinecap="round" strokeLinejoin="round">
        <path d="M13 47 C 21 47, 22 31, 30 31 S 40 41, 46 25" strokeWidth="4" />
        <path d="M38.5 21.5 L47.5 19 L45 28" strokeWidth="4" />
      </g>
      <circle cx="13" cy="47" r="5" fill="#19e3c4" />
      <circle cx="30" cy="31" r="4" fill="#7ee0a0" />
      <rect x="42" y="15" width="10" height="10" rx="3" transform="rotate(12 47 20)" fill="#ffb547" />
    </svg>
  );
}
