/** Real WebSocket clients, full default round clocks, accelerated injectable server clock. */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { once } from 'node:events';
import { setImmediate as turn } from 'node:timers/promises';
import { WebSocket } from 'ws';
import { createGameServer } from '../src/server/index';
import { replayRound, snapshot, type Snapshot } from '../src/sim';
import type { MatchRecord, ServerMsg } from '../src/shared/protocol';
import { metricsFiles } from './metrics';

export async function runSmoke() {
  const directory = await mkdtemp(join(tmpdir(), 'puck-smoke-'));
  let now = 1_000_000;
  const app = await createGameServer({ dataDir: directory, autoTick: false, now: () => now });
  const sockets: WebSocket[] = [];
  try {
    const address = await app.listen(0);
    const base = `http://127.0.0.1:${address.port}`;
    const response = await fetch(base + '/api/matches', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ level: 'standard' }) });
    assert.equal(response.status, 201);
    const { code } = await response.json() as { code: string };
    const room = app.rooms.get(code)!;
    room.matchSeed = 0x12345678;
    const finalSnapshots = new Map<number, Snapshot>();
    const countdown: number[] = [];
    const ended = new Set<number>();
    let finished: Extract<ServerMsg, { t: 'matchend' }> | undefined;
    const clients = [];
    for (let seat = 0; seat < 3; seat++) {
      const ws = new WebSocket(base.replace('http', 'ws') + '/ws'); sockets.push(ws);
      let joined = false, nextAction = 0, stage = 0;
      ws.on('message', (data) => {
        const message: ServerMsg = JSON.parse(data.toString());
        if (message.t === 'joined') { joined = true; assert.equal(message.seat, seat); }
        if (message.t === 'round') {
          nextAction = seat * 12; stage = 0;
          ws.send(JSON.stringify({ t: 'chat', text: 'Ready.' }));
        }
        if (message.t === 'countdown' && seat === 0) countdown.push(message.n);
        if (message.t === 'snap') {
          if (seat === 0) finalSnapshots.set(message.round, message.s);
          if (message.s.status !== 'playing' || message.s.tick < nextAction) return;
          // Interface-only exploratory policy: cycle pad gestures without a rules model.
          const k = (['A', 'Bd', 'Bu'] as const)[stage % 3];
          ws.send(JSON.stringify({ t: 'in', k }));
          nextAction = message.s.tick + 24; stage++;
        }
        if (message.t === 'matchend') { ended.add(seat); if (seat === 0) finished = message; }
      });
      await once(ws, 'open');
      ws.send(JSON.stringify({ t: 'join', code, kind: 'agent', name: `Smoke ${seat + 1}` }));
      clients.push({ ws, joined: () => joined });
      for (let wait = 0; !joined && wait < 1000; wait++) await turn();
      assert.ok(joined, 'bot joined');
    }
    assert.ok(clients.every((c) => c.joined()));
    for (let step = 0; ended.size < 3 && step < 12_000; step++) {
      now += 50; app.rooms.update(now);
      await turn(); await turn();
      assert.ok(sockets.every((ws) => ws.readyState === WebSocket.OPEN), 'all bots stay connected');
    }
    assert.ok(finished, 'match completed over WebSocket');
    assert.equal(ended.size, 3, 'all agents receive the result');
    assert.deepEqual(countdown, [3, 2, 1]);
    const replayResponse = await fetch(base + '/api/replay/' + finished.id);
    assert.equal(replayResponse.status, 200);
    const record = await replayResponse.json() as MatchRecord;
    const persisted = JSON.parse(await readFile(join(directory, record.id + '.json'), 'utf8'));
    assert.deepEqual(persisted, record);
    assert.equal(record.aborted, false);
    assert.ok(record.chat.some((m) => !m.system), 'agent chat persisted');
    const metrics = await metricsFiles([directory]);
    assert.equal(metrics.makeUpSplit.agent.matches, 1);
    assert.equal(metrics.matches[0].rounds.length, record.rounds.length);
    assert.ok(record.rounds.length >= 1 && record.rounds.length <= 3);
    if (!record.result.won) assert.equal(record.rounds.length, 3);
    const usedSeats = new Set(record.rounds.flatMap((r) => r.events.map((e) => e.seat)));
    assert.equal(usedSeats.size, 3, 'all three bots supplied logged inputs');
    for (const round of record.rounds) {
      assert.equal(round.roundTicks, 10800, 'full 3-minute round clock');
      assert.deepEqual(snapshot(replayRound(round)), finalSnapshots.get(round.round), 'replay matches the authoritative final snapshot');
    }
    return { id: record.id, rounds: record.rounds.length, ticks: record.rounds.reduce((sum, r) => sum + r.ticks, 0),
      inputs: record.rounds.reduce((sum, r) => sum + r.events.length, 0), won: record.result.won, agents: usedSeats.size };
  } finally {
    sockets.forEach((ws) => ws.terminate());
    await app.close(); await rm(directory, { recursive: true, force: true });
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  console.log(JSON.stringify(await runSmoke(), null, 2));
}
