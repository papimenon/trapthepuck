import type { ClientMsg } from '../shared/protocol';
import { LEVELS, type Level } from '../sim';

export const isLevel = (value: unknown): value is Level => typeof value === 'string' && (LEVELS as readonly string[]).includes(value);
export function isObject(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === 'object' && !Array.isArray(value); }
export function clientMessage(value: unknown): ClientMsg | null {
  if (!isObject(value)) return null;
  const keys = (...allowed: string[]) => Object.keys(value).every((key) => allowed.includes(key));
  const identity = () => (value.name === undefined || (typeof value.name === 'string' && value.name.length <= 280)) &&
    (value.auto === undefined || typeof value.auto === 'boolean');
  switch (value.t) {
    case 'join':
      if (!keys('t', 'code', 'name', 'kind', 'auto', 'token') || !identity() || typeof value.code !== 'string' || !/^[a-z]{4}$/i.test(value.code) ||
          (value.kind !== undefined && (typeof value.kind !== 'string' || !['human', 'agent', 'spectator'].includes(value.kind))) ||
          (value.token !== undefined && (typeof value.token !== 'string' || !/^[a-f0-9]{16,64}$/.test(value.token)))) return null;
      break;
    case 'quick':
      if (!keys('t', 'level', 'name', 'kind', 'auto') || !identity() || !isLevel(value.level) ||
          (value.kind !== undefined && value.kind !== 'human' && value.kind !== 'agent')) return null;
      break;
    case 'in': if (!keys('t', 'k') || (typeof value.k !== 'string' || !['A', 'Bd', 'Bu'].includes(value.k))) return null; break;
    case 'chat': if (!keys('t', 'text') || typeof value.text !== 'string') return null; break;
    case 'typing': if (!keys('t', 'on') || typeof value.on !== 'boolean') return null; break;
    case 'fillai': if (!keys('t')) return null; break;
    case 'ping': if (!keys('t', 'c') || (value.c !== undefined && (typeof value.c !== 'number' || !Number.isFinite(value.c)))) return null; break;
    default: return null;
  }
  return value as unknown as ClientMsg;
}

/** Fixed-window transport/HTTP guard. The gameplay input cap uses a rolling window. */
export class RateLimit {
  private windows = new Map<string, { start: number; count: number }>();
  constructor(private cap: number, private period: number, private maxKeys = 5000) {}
  allow(key: string, now: number): boolean {
    let window = this.windows.get(key);
    if (!window || now - window.start >= this.period) {
      if (!window && this.windows.size >= this.maxKeys) {
        for (const [k, w] of this.windows) if (now - w.start >= this.period) this.windows.delete(k);
        if (this.windows.size >= this.maxKeys) return false;
      }
      window = { start: now, count: 0 }; this.windows.set(key, window);
    }
    return ++window.count <= this.cap;
  }
}
