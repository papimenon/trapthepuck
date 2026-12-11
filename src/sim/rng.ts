/** Seeded mulberry32 RNG. State lives in the sim state so replays are exact. */
export function rngNext(holder: { rng: number }): number {
  holder.rng = (holder.rng + 0x6d2b79f5) >>> 0;
  let t = holder.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** Derive a per-round seed from the match seed. */
export function roundSeed(matchSeed: number, round: number): number {
  return (Math.imul(matchSeed >>> 0, 2654435761) + Math.imul(round + 1, 0x9e3779b1)) >>> 0;
}
