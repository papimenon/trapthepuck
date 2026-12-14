/** Dependency-free confetti drop. CSS (`.confetti*` in style.css) does the animation; this only builds and removes DOM. */
export const CONFETTI_PIECES = 120;
export const CONFETTI_MAX_MS = 5500; // longest piece: delay + fall, then the whole layer is removed
const COLORS = ['#4CC9F0', '#F9C74F', '#B388FF', '#F72585', '#80ED99', '#FFFFFF'];

export interface ConfettiEl {
  className: string; style: { setProperty(k: string, v: string): void; cssText?: string };
  setAttribute(k: string, v: string): void; append(...n: ConfettiEl[]): void; remove(): void;
}
export interface ConfettiDeps {
  create(): ConfettiEl; mount(layer: ConfettiEl): void;
  reducedMotion(): boolean; setTimeout(fn: () => void, ms: number): unknown; clearTimeout(h: unknown): void;
  random(): number;
}

/** Returns a cancel function (removes the layer at once), or null when skipped for prefers-reduced-motion. */
export function launchConfetti(d: ConfettiDeps): (() => void) | null {
  if (d.reducedMotion()) return null;
  const layer = d.create();
  layer.className = 'confetti'; layer.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < CONFETTI_PIECES; i++) {
    const p = d.create(); p.className = 'confetti-piece';
    p.style.setProperty('--x', `${(d.random() * 100).toFixed(1)}%`);
    p.style.setProperty('--dx', `${Math.round((d.random() - 0.5) * 160)}px`);
    p.style.setProperty('--rot', `${Math.round(360 + d.random() * 720)}deg`);
    p.style.setProperty('--dur', `${(2.8 + d.random() * 1.7).toFixed(2)}s`);
    p.style.setProperty('--delay', `${(d.random() * 0.8).toFixed(2)}s`);
    p.style.setProperty('--c', COLORS[Math.floor(d.random() * COLORS.length)]);
    layer.append(p);
  }
  d.mount(layer);
  let done = false;
  const stop = (): void => { if (done) return; done = true; d.clearTimeout(h); layer.remove(); };
  const h = d.setTimeout(stop, CONFETTI_MAX_MS);
  return stop;
}

export function browserConfetti(): (() => void) | null {
  return launchConfetti({
    create: () => document.createElement('div') as unknown as ConfettiEl,
    mount: (l) => document.body.append(l as unknown as Node),
    reducedMotion: () => matchMedia('(prefers-reduced-motion: reduce)').matches,
    setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: (h) => clearTimeout(h as number),
    random: Math.random,
  });
}

/** Starts confetti at most once per won round, however often the server repeats `roundend` (reconnects). */
export function createCelebration(launch: () => (() => void) | null = browserConfetti) {
  let round = -1, stop: (() => void) | null = null;
  return {
    won(r: number): boolean { if (r === round) return false; round = r; stop?.(); stop = launch(); return true; },
    end(): void { stop?.(); stop = null; },
  };
}
