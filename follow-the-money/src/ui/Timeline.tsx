import { useEffect, useState } from 'react';

const DAY = 86_400_000;

export function Timeline({ min, max, value, onChange }: { min: string; max: string; value: string; onChange: (v: string) => void }) {
  const [playing, setPlaying] = useState(false);
  const minT = Date.parse(min);
  const maxT = Date.parse(max);
  const t = Math.max(minT, Math.min(maxT, Date.parse(value)));

  useEffect(() => {
    if (!playing) return;
    const span = maxT - minT;
    const id = setInterval(() => {
      const next = Math.min(maxT, Date.parse(value) + span / 90);
      onChange(new Date(next).toISOString().slice(0, 10));
      if (next >= maxT) setPlaying(false);
    }, 120);
    return () => clearInterval(id);
  }, [playing, value, minT, maxT, onChange]);

  return (
    <div className="timeline-bar">
      <button type="button" className="btn" onClick={() => {
        if (!playing && t >= maxT) onChange(min);
        setPlaying(!playing);
      }} aria-label={playing ? 'Pause replay' : 'Replay funding rounds over time'}>{playing ? '❚❚ Pause' : '▶ Replay'}</button>
      <input type="range" min={minT} max={maxT} step={DAY * 7} value={t} onChange={(e) => { setPlaying(false); onChange(new Date(Number(e.target.value)).toISOString().slice(0, 10)); }} aria-label="Timeline scrubber: show rounds up to this date" aria-valuetext={value} />
      <output className="tl-date">{value === max ? 'Today · all rounds' : `As of ${value}`}</output>
      {value !== max && <button type="button" className="btn btn-ghost" onClick={() => { setPlaying(false); onChange(max); }}>Latest</button>}
    </div>
  );
}
