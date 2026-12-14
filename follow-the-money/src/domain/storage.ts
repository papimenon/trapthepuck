/** Safe localStorage helpers: every access is wrapped; the app works with storage unavailable. */
export function loadJSON<T>(key: string, fallback: T, backend: Pick<Storage, 'getItem'> | null = defaultBackend()): T {
  try {
    const raw = backend?.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
export function saveJSON(key: string, value: unknown, backend: Pick<Storage, 'setItem'> | null = defaultBackend()): boolean {
  try {
    backend?.setItem(key, JSON.stringify(value));
    return backend !== null;
  } catch {
    return false;
  }
}
function defaultBackend(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export const KEYS = {
  presets: 'ftm.filterPresets.v1',
  corrections: 'ftm.userCorrections.v1',
  customDomains: 'ftm.customDomains.v1',
  library: 'ftm.library.v1',
  mergeIntents: 'ftm.mergeIntents.v1',
} as const;
