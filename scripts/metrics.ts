import { readFile, readdir, stat } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { dist, replayRound, TICK_HZ, type RoundLog } from '../src/sim';
import { migrateLegacyRecord, type MatchRecord } from '../src/shared/protocol';
import { teamKind, type TeamKind } from '../src/server/leaderboard';

export function gini(values: number[]): number {
  const total = values.reduce((sum, v) => sum + v, 0);
  if (!total || !values.length) return 0;
  let differences = 0;
  for (const a of values) for (const b of values) differences += Math.abs(a - b);
  return differences / (2 * values.length * total);
}
const words = (text: string): number => text.trim().match(/\S+/gu)?.length ?? 0;

export function roundMetrics(log: RoundLog, record: MatchRecord) {
  const discovery = {
    firstASeconds: [null, null, null] as (number | null)[],
    firstBSeconds: [null, null, null] as (number | null)[],
    firstMovementSeconds: null as number | null,
    firstStrainSeconds: null as number | null,
    firstCaptureHoldSeconds: null as number | null,
    firstDriverHandoffSeconds: null as number | null,
  };
  for (const event of log.events) {
    if (event.kind === 'A' && discovery.firstASeconds[event.seat] === null) discovery.firstASeconds[event.seat] = event.tick / TICK_HZ;
    if (event.kind === 'Bd' && discovery.firstBSeconds[event.seat] === null) discovery.firstBSeconds[event.seat] = event.tick / TICK_HZ;
  }
  const workingTicks = [0, 0, 0], strainedTicks = [0, 0, 0], episodes = [0, 0, 0];
  let previousTrap: { x: number; y: number } | null = null, previousPuck = { x: 0, y: 0 };
  let priorStrain = [false, false, false], previousDriver = -1, pathLength = 0, progress = 0;
  const final = replayRound(log, (s) => {
    if (previousTrap) {
      const travel = dist(previousTrap, s.trap);
      pathLength += travel;
      // Attribute movement to the target visible BEFORE the step, so puck jumps add no progress.
      progress += dist(previousTrap, previousPuck) - dist(s.trap, previousPuck);
      if (travel > 1e-6 && discovery.firstMovementSeconds === null) discovery.firstMovementSeconds = s.tick / TICK_HZ;
      for (let seat = 0; seat < 3; seat++) {
        if (s.working[seat]) workingTicks[seat]++;
        const strained = s.tick < s.links[seat].strainUntil;
        if (strained) {
          strainedTicks[seat]++;
          if (!priorStrain[seat]) episodes[seat]++;
          if (discovery.firstStrainSeconds === null) discovery.firstStrainSeconds = s.tick / TICK_HZ;
        }
        priorStrain[seat] = strained;
      }
      if (s.capture > 0 && discovery.firstCaptureHoldSeconds === null) discovery.firstCaptureHoldSeconds = s.tick / TICK_HZ;
      if (s.driver >= 0) {
        if (previousDriver >= 0 && previousDriver !== s.driver && discovery.firstDriverHandoffSeconds === null) discovery.firstDriverHandoffSeconds = s.tick / TICK_HZ;
        previousDriver = s.driver;
      }
    }
    previousTrap = { ...s.trap }; previousPuck = { ...s.puck };
  });
  const durationSeconds = final.tick / TICK_HZ;
  const wordsBySeat = [0, 0, 0], messagesBySeat = [0, 0, 0];
  for (const message of record.chat) {
    if (message.system || message.round !== log.round || message.seat < 0 || message.seat > 2) continue;
    wordsBySeat[message.seat] += words(message.text); messagesBySeat[message.seat]++;
  }
  return {
    round: log.round, result: log.result, durationSeconds, discovery,
    strainEpisodes: episodes, strainPerMinute: durationSeconds ? episodes.reduce((a, b) => a + b, 0) * 60 / durationSeconds : 0,
    strainedSeconds: strainedTicks.map((n) => n / TICK_HZ), workingSeconds: workingTicks.map((n) => n / TICK_HZ),
    participationGini: gini(workingTicks), pathLength, targetProgress: progress,
    pathEfficiency: pathLength > 1e-6 ? Math.max(0, Math.min(1, progress / pathLength)) : null,
    words: wordsBySeat.reduce((a, b) => a + b, 0), wordsBySeat, messagesBySeat,
  };
}

export function matchMetrics(record: MatchRecord) {
  return { id: record.id, level: record.level, kind: teamKind(record), aborted: !!record.aborted,
    won: record.result.won, rounds: record.rounds.map((round) => roundMetrics(round, record)),
    lobbyWords: record.chat.filter((c) => !c.system && c.round === 0).reduce((sum, c) => sum + words(c.text), 0) };
}
export function computeMetrics(records: MatchRecord[]) {
  const matches = records.map(matchMetrics);
  const makeUpSplit = Object.fromEntries((['human', 'agent', 'mixed'] as TeamKind[]).map((kind) => {
    const group = matches.filter((m) => m.kind === kind && !m.aborted);
    return [kind, { matches: group.length, wins: group.filter((m) => m.won).length,
      rounds: group.reduce((sum, m) => sum + m.rounds.length, 0),
      words: group.reduce((sum, m) => sum + m.rounds.reduce((n, r) => n + r.words, 0), 0) }];
  }));
  return { matches, makeUpSplit };
}

export async function metricsFiles(paths: string[]): Promise<ReturnType<typeof computeMetrics>> {
  const files: string[] = [];
  for (const path of paths) {
    if ((await stat(path)).isDirectory()) {
      for (const file of (await readdir(path)).sort()) if (file.endsWith('.json')) files.push(join(path, file));
    } else files.push(path);
  }
  const records: MatchRecord[] = [];
  for (const file of [...new Set(files.map((p) => resolve(p)))]) {
    const raw = JSON.parse(await readFile(file, 'utf8')) as MatchRecord;
    if (!Array.isArray(raw.rounds)) throw new Error(`Invalid match log: ${file}`);
    const record = migrateLegacyRecord(raw);
    if (!record) { console.warn(`Skipped legacy-difficulty match log (cannot be replayed): ${file}`); continue; }
    if (!Array.isArray(record.rounds) || !Array.isArray(record.seats) || !Array.isArray(record.chat) || !record.result) throw new Error(`Invalid match log: ${file}`);
    for (const round of record.rounds) {
      if (!Number.isInteger(round.seed) || !['easy', 'standard', 'hard'].includes(round.level) ||
          !Number.isInteger(round.ticks) || round.ticks < 0 || round.ticks > 10800 ||
          !Array.isArray(round.events) || round.events.some((e) => !Number.isInteger(e.tick) || e.tick < 0 || e.tick >= round.ticks ||
            !Number.isInteger(e.seat) || e.seat < 0 || e.seat > 2 || !['A', 'Bd', 'Bu'].includes(e.kind))) throw new Error(`Invalid round log: ${file}`);
    }
    records.push(record);
  }
  return computeMetrics(records);
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const paths = process.argv.slice(2);
  try { console.log(JSON.stringify(await metricsFiles(paths.length ? paths : ['data']), null, 2)); }
  catch (error) { console.error(error instanceof Error ? error.message : 'Metrics failed'); process.exitCode = 1; }
}
