import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { migrateLegacyRecord, type MatchRecord } from '../shared/protocol';

export const MATCH_ID = /^[a-f0-9]{12,64}$/;

/** Only server-generated records live here; ignore incomplete/corrupt files on restart. */
export class MatchStore {
  readonly records = new Map<string, MatchRecord>();
  private pending = new Map<string, Promise<void>>();
  constructor(readonly directory: string) {}

  async load(): Promise<void> {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    for (const file of await readdir(this.directory)) {
      if (!file.endsWith('.json') || !MATCH_ID.test(file.slice(0, -5))) continue;
      try {
        const raw = JSON.parse(await readFile(join(this.directory, file), 'utf8')) as MatchRecord;
        if (!['easy', 'standard', 'hard'].includes(raw.level) || !Array.isArray(raw.rounds)) throw new Error('Invalid match record');
        const record = migrateLegacyRecord(raw);
        if (!record) { console.warn('Skipped legacy-difficulty match record (cannot be replayed):', file); continue; }
        if (record.id !== file.slice(0, -5) || !['easy', 'standard', 'hard'].includes(record.level) ||
            !Array.isArray(record.seats) || record.seats.length !== 3 ||
            !record.seats.every((s) => s && typeof s.name === 'string' && ['human', 'agent', 'auto', 'ai'].includes(s.kind)) ||
            !Array.isArray(record.rounds) || !Array.isArray(record.chat) ||
            typeof record.result?.won !== 'boolean' || !Number.isFinite(record.result.timeMs)) {
          throw new Error('Invalid match record');
        }
        this.records.set(record.id, record);
      } catch {
        console.warn('Ignored invalid match record:', file);
      }
    }
  }

  save(record: MatchRecord): void {
    if (!MATCH_ID.test(record.id)) throw new Error('Invalid match ID');
    if (this.records.has(record.id)) return;
    const immutable = structuredClone(record);
    this.records.set(record.id, immutable);
    const destination = join(this.directory, `${record.id}.json`);
    const operation = (async () => {
      await writeFile(`${destination}.tmp`, JSON.stringify(immutable, null, 2) + '\n', { mode: 0o600 });
      await rename(`${destination}.tmp`, destination);
    })();
    this.pending.set(record.id, operation);
    // Retain only in-flight writes, and handle failures without poisoning reads.
    void operation.then(
      () => { this.pending.delete(record.id); },
      () => { this.pending.delete(record.id); console.error('Match persistence failed:', record.id); },
    );
  }

  async get(id: string): Promise<MatchRecord | undefined> {
    if (!MATCH_ID.test(id)) return undefined;
    await Promise.allSettled([this.pending.get(id)]);
    return this.records.get(id);
  }
  async flush(): Promise<void> { await Promise.allSettled(this.pending.values()); }
}
