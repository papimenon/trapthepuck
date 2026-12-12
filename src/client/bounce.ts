/** Wall-bounce sound scheduling shared by the live client and the replay viewer. */
export const MAX_BOUNCE_SOUNDS = 4; // per update; a long skip must not become a machine-gun
export const BOUNCE_STAGGER_MS = 70;

/** Number of bounce sounds owed for a monotonic `bounces` counter moving from `prev` to `cur` (never negative). */
export function bounceDelta(prev: number | undefined, cur: number | undefined, cap = MAX_BOUNCE_SOUNDS): number {
  if (!Number.isFinite(prev) || !Number.isFinite(cur)) return 0;
  return Math.max(0, Math.min(cap, (cur as number) - (prev as number)));
}

/**
 * Play `n` bounce sounds, the first now and the rest staggered so each bounce is audible.
 * `play` is responsible for honouring mute (audio.sBounce does).
 */
export function playBounces(n: number, play: () => void, stagger = BOUNCE_STAGGER_MS, schedule: (fn: () => void, ms: number) => unknown = setTimeout): void {
  for (let k = 0; k < n; k++) { if (k === 0) play(); else schedule(play, k * stagger); }
}
