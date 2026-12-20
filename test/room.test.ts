import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WebSocket } from 'ws';
import { Room, DEFAULT_ROUND_TICKS, INPUT_CAP, EMPTY_GRACE_MS, LEFT_GRACE_MS, LOBBY_CLOSED_MSG, LOBBY_TIMEOUT_MS, LOBBY_TTL } from '../src/server/room';
import { replayRound, snapshot } from '../src/sim';
import { CELEBRATION_MS, type ServerMsg } from '../src/shared/protocol';

export function peer() {
  const messages: ServerMsg[] = [];
  const ws = { readyState: 1, bufferedAmount: 0, send: (data: string) => messages.push(JSON.parse(data)),
    close: vi.fn(), terminate: vi.fn() } as unknown as WebSocket;
  return { ws, messages };
}
const makeRoom = (overrides = {}) => new Room('ABCD', { level: 'standard', quick: false, chatBudget: false, roundTicks: DEFAULT_ROUND_TICKS, ...overrides });
function advance(room: Room, ms: number) { vi.setSystemTime(Date.now() + ms); room.update(Date.now()); }
function start(room: Room) {
  const peers = [peer(), peer(), peer()];
  peers.forEach((p, i) => room.join(p.ws, { name: `Player ${i}` }));
  room.update(Date.now()); advance(room, 3000);
  return peers;
}

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(100_000); });
afterEach(() => vi.useRealTimers());

describe('rooms and lifecycle', () => {
  it('assigns seats in join order, labels automation, and keeps spectators out of seats', () => {
    const room = makeRoom();
    expect(room.join(peer().ws, { kind: 'spectator' })?.seat).toBe(-1);
    expect(room.join(peer().ws, { name: 'a' })?.seat).toBe(0);
    expect(room.join(peer().ws, { kind: 'agent' })?.seat).toBe(1);
    expect(room.join(peer().ws, { auto: true })?.seat).toBe(2);
    expect(room.join(peer().ws, {})?.spectator).toBe(true);
    expect(room.info().seats.map((s) => s.kind)).toEqual(['human', 'agent', 'auto']);
    expect(room.host).toBe(0);
    const observer = peer(); room.join(observer.ws, { kind: 'spectator' });
    expect(observer.messages.filter((m) => m.t === 'chat')[0].m.text).toBe('Work together.');
  });

  it('expires invitation codes at exactly 5 minutes', () => {
    const room = makeRoom();
    const joined = room.join(peer().ws, {})!;
    vi.setSystemTime(room.expiresAt);
    expect(room.join(peer().ws, {})).toBeNull();
    expect(room.join(peer().ws, { kind: 'spectator' })).toBeNull();
    expect(room.join(peer().ws, { token: joined.token })?.seat).toBe(0);
    expect(room.expiresAt - room.createdAt).toBe(LOBBY_TIMEOUT_MS);
    expect(room.update(Date.now())).toBe(false);
  });

  it.each(['countdown', 'playing', 'between', 'over'] as const)('allows spectators past invitation expiry during %s', (phase) => {
    const room = makeRoom(); start(room);
    if (phase === 'over') room.finish(false, 0);
    else room.phase = phase;
    vi.setSystemTime(room.expiresAt);
    const spectator = peer();
    expect(room.join(spectator.ws, { kind: 'spectator' })?.spectator).toBe(true);
    expect(spectator.messages.some((m) => m.t === 'lobby' && m.info.phase === phase)).toBe(true);
    if (phase === 'over') expect(spectator.messages.at(-1)?.t).toBe('matchend');
  });

  it('keeps a new lobby with only a spectator open and never records it', () => {
    const room = makeRoom({ quick: true });
    const finish = vi.fn(); room.onFinish = finish;
    room.join(peer().ws, { kind: 'spectator' });
    advance(room, LOBBY_TIMEOUT_MS - 1000);
    expect(room.filled()).toBe(0); expect(room.phase).toBe('lobby');
    expect(room.update(Date.now())).toBe(true);
    room.abort();
    expect(room.record).toBeNull(); expect(finish).not.toHaveBeenCalled();
  });

  it.each(['countdown', 'playing', 'between'] as const)('closes an abandoned %s once every player has left', (phase) => {
    const room = makeRoom({ quick: true }), player = peer(), others = [peer(), peer()];
    const finish = vi.fn(); room.onFinish = finish;
    room.join(player.ws, {}); room.join(peer().ws, { kind: 'spectator' });
    others.forEach((o) => room.join(o.ws, {})); room.update(Date.now());
    if (phase === 'playing' || phase === 'between') advance(room, 3000);
    if (phase === 'between') room.phase = 'between';
    room.leave(player.ws); others.forEach((o) => room.leave(o.ws));
    vi.setSystemTime(Date.now() + EMPTY_GRACE_MS);
    expect(room.update(Date.now())).toBe(false);
    expect(room.phase).toBe('over'); expect(room.seats[0]?.kind).toBe('human');
    expect(room.round).toBe(phase === 'playing' || phase === 'between' ? 1 : 0);
    if (room.round) {
      expect(room.record?.aborted).toBe(true); expect(finish).toHaveBeenCalledTimes(1);
      expect(room.update(Date.now())).toBe(false); expect(finish).toHaveBeenCalledTimes(1);
    } else {
      expect(room.record).toBeNull(); expect(finish).not.toHaveBeenCalled();
    }
  });

  it('does not count a closing socket as a connected player', () => {
    const room = makeRoom(), players = start(room);
    for (const p of players) Object.defineProperty(p.ws, 'readyState', { value: 2 });
    const t0 = Date.now();
    expect(room.humans()).toBe(0); // a CLOSING socket is not a connected player...
    expect(room.update(t0)).toBe(true); // ...but gets the same short grace as a closed one
    expect(room.update(t0 + EMPTY_GRACE_MS + 1)).toBe(false);
    expect(room.round).toBe(1);
  });

  it('gives a dropped lone human a short grace period before removing the room', () => {
    const room = makeRoom(), players = start(room);
    const t0 = Date.now();
    players.forEach((p) => room.leave(p.ws));
    expect(room.update(t0 + EMPTY_GRACE_MS - 1)).toBe(true);
    expect(room.update(t0 + EMPTY_GRACE_MS + 1)).toBe(false);
  });
  it('a human who returns inside the grace period keeps the room', () => {
    const room = makeRoom(), player = peer();
    room.join(player.ws, {}); const tok = room.seats[0]!.token;
    const t0 = Date.now(); room.leave(player.ws);
    expect(room.update(t0 + 500)).toBe(true);
    expect(room.join(peer().ws, { token: tok })?.seat).toBe(0);
    expect(room.update(t0 + EMPTY_GRACE_MS * 3)).toBe(true);
  });

  it('refuses to record a round that never had a connected remote player', () => {
    const room = makeRoom(), finish = vi.fn(); room.onFinish = finish;
    room.join(peer().ws, { kind: 'spectator' });
    room.round = 1;
    room.finish(false, 0);
    expect(room.record).toBeNull(); expect(finish).not.toHaveBeenCalled();
  });

  it('sends 3, 2, 1 before starting a 3-minute round and publishes 20 snapshots per second', () => {
    const room = makeRoom(), peers = [peer(), peer(), peer()];
    peers.forEach((p) => room.join(p.ws, {}));
    room.update(Date.now()); advance(room, 1000); advance(room, 1000);
    expect(room.phase).toBe('countdown');
    advance(room, 1000);
    expect(peers[0].messages.filter((m) => m.t === 'countdown').map((m) => m.n)).toEqual([3, 2, 1]);
    expect(room.sim?.roundTicks).toBe(10800);
    const origin = Date.now();
    for (let i = 1; i <= 60; i++) { vi.setSystemTime(origin + i * 1000 / 60); room.update(origin + i * 1000 / 60); }
    expect(peers[0].messages.filter((m) => m.t === 'snap')).toHaveLength(20);
    expect(room.sim?.tick).toBe(60);
  });

  it('waits 2s + 3s after a timeout before the next round', () => {
    const room = makeRoom({ roundTicks: 60 }); start(room);
    advance(room, 500); advance(room, 600); expect(room.phase).toBe('between');
    const endedAt = (room as any).phaseAt as number;
    vi.setSystemTime(endedAt + 4900); room.update(Date.now()); expect(room.phase).toBe('between');
    vi.setSystemTime(endedAt + 5000); room.update(Date.now()); expect(room.phase).toBe('playing'); expect(room.round).toBe(2);
  });

  it('ends after three complete default-length timeouts and persists deterministic logs', () => {
    const room = makeRoom(); start(room);
    const finish = vi.fn(); room.onFinish = finish;
    for (let round = 1; round <= 3; round++) {
      for (let i = 0; i < 360; i++) advance(room, 500);
      expect(room.logs[round - 1].ticks).toBe(10800);
      if (round < 3) advance(room, 5000);
    }
    expect(room.phase).toBe('over'); expect(finish).toHaveBeenCalledTimes(1);
    expect(room.record?.result).toEqual({ won: false, round: 3, timeMs: 180000 });
    expect(room.logs.map((l) => replayRound(l).status)).toEqual(['timeout', 'timeout', 'timeout']);
  });

  it('holds a captured match open for CELEBRATION_MS, then finishes with the win', () => {
    const room = makeRoom(), peers = start(room), finish = vi.fn(); room.onFinish = finish;
    room.sim!.puck = { ...room.sim!.trap };
    advance(room, 500); advance(room, 500);
    expect(room.phase).toBe('celebrating'); expect(finish).not.toHaveBeenCalled(); expect(room.record).toBeNull();
    expect(peers[0].messages.some((m) => m.t === 'chat' && m.m.system && /celebrat/.test(m.m.text))).toBe(true);
    const at = (room as any).phaseAt as number;
    vi.setSystemTime(at + CELEBRATION_MS - 1); room.update(Date.now()); expect(room.phase).toBe('celebrating');
    vi.setSystemTime(at + CELEBRATION_MS); room.update(Date.now());
    expect(room.phase).toBe('over'); expect(finish).toHaveBeenCalledTimes(1);
    expect(room.record?.result).toEqual({ won: true, round: 1, timeMs: 1000 });
    room.update(Date.now() + 60_000); expect(finish).toHaveBeenCalledTimes(1);
    const spectator = peer(); room.join(spectator.ws, { kind: 'spectator' });
    expect(spectator.messages.at(-1)?.t).toBe('matchend');
  });

  it('delivers celebratory chat during the window and rejects it afterwards', () => {
    const room = makeRoom(), peers = start(room);
    room.sim!.puck = { ...room.sim!.trap };
    advance(room, 500); advance(room, 500);
    expect(room.chatFrom(0, 'GG!')).toBe(true);
    advance(room, 1000); expect(room.chatFrom(1, 'nice one')).toBe(true);
    expect(peers[2].messages.filter((m) => m.t === 'chat' && !m.m.system).map((m) => (m as any).m.text)).toEqual(['GG!', 'nice one']);
    advance(room, CELEBRATION_MS); expect(room.phase).toBe('over');
    expect(room.chatFrom(2, 'late')).toBe(false);
    expect(room.record?.chat.filter((c) => !c.system).map((c) => c.text)).toEqual(['GG!', 'nice one']);
  });

  it('does not celebrate on timeout, abort, or an empty room', () => {
    const room = makeRoom(); start(room);
    for (let i = 0; i < 360; i++) advance(room, 500);
    expect(room.phase).toBe('between');
    const r3 = makeRoom(), p3 = start(r3);
    for (let round = 1; round <= 3; round++) { for (let i = 0; i < 360; i++) advance(r3, 500); if (round < 3) advance(r3, 5000); }
    expect(r3.phase).toBe('over'); expect(r3.record?.result.won).toBe(false); void p3;
    const r4 = makeRoom(), p4 = start(r4); r4.abort();
    expect(r4.phase).toBe('over'); expect(r4.record?.aborted).toBe(true);
    const r5 = makeRoom(), p5 = start(r5);
    p5.forEach((p) => r5.leave(p.ws)); advance(r5, EMPTY_GRACE_MS + 1);
    expect(r5.record?.aborted).toBe(true); expect(r5.record?.result.won).toBe(false); void p4;
  });

  it('does not double-fire the celebration or the finish', () => {
    const room = makeRoom(), peers = start(room), finish = vi.fn(); room.onFinish = finish;
    room.sim!.puck = { ...room.sim!.trap };
    advance(room, 500); advance(room, 500);
    for (let i = 0; i < 10; i++) advance(room, 500);
    const cheers = peers[0].messages.filter((m) => m.t === 'chat' && m.m.system && /celebrat/.test(m.m.text));
    expect(cheers).toHaveLength(1);
    expect(peers[0].messages.filter((m) => m.t === 'roundend')).toHaveLength(1);
    advance(room, CELEBRATION_MS); advance(room, CELEBRATION_MS);
    expect(finish).toHaveBeenCalledTimes(1);
  });

  const win = (room: Room) => { room.sim!.puck = { ...room.sim!.trap }; advance(room, 500); advance(room, 500); };

  it('rejects chat and typing at the deadline even before update() runs, and rejects inputs while celebrating', () => {
    const room = makeRoom(); start(room); win(room);
    const at = (room as any).phaseAt as number;
    expect(room.input(0, 'A')).toBe(false); expect(room.input(0, 'Bd')).toBe(false);
    vi.setSystemTime(at + CELEBRATION_MS - 1); expect(room.chatFrom(0, 'just in time')).toBe(true);
    vi.setSystemTime(at + CELEBRATION_MS); // no update() yet
    expect(room.phase).toBe('celebrating'); expect(room.chatFrom(1, 'too late')).toBe(false);
    room.setTyping(1, true); expect(room.typing()[1]).toBe(false);
    room.update(Date.now());
    expect(room.record?.chat.filter((c) => !c.system).map((c) => c.text)).toEqual(['just in time']);
  });

  it('keeps the roster and classification all-human after a player leaves post-win', () => {
    const room = makeRoom(), peers = start(room), finish = vi.fn(); room.onFinish = finish; win(room);
    room.leave(peers[2].ws);
    advance(room, 11_000);
    expect(room.seats.map((p) => p?.kind)).toEqual(['human', 'human', 'human']);
    advance(room, CELEBRATION_MS);
    expect(room.record?.seats.map((x) => x.kind)).toEqual(['human', 'human', 'human']);
    expect(room.record?.participants?.length).toBe(3);
    expect(finish).toHaveBeenCalledTimes(1);
  });

  it('keeps an emptied room alive for the full celebration, allows reconnect, then records the win once', () => {
    const room = makeRoom(), peers = start(room), finish = vi.fn(); room.onFinish = finish;
    const token = room.seats[0]!.token;
    win(room);
    peers.forEach((p) => room.leave(p.ws));
    // Empty-room cleanup must not cut the window short (4s is past the old 3s grace, inside the 10s window).
    expect(room.update(Date.now() + 4000)).toBe(true); advance(room, 4000);
    expect(room.phase).toBe('celebrating'); expect(room.record).toBeNull();
    const back = peer(); expect(room.join(back.ws, { token })?.seat).toBe(0);
    expect(back.messages.some((m) => m.t === 'roundend' && m.result === 'won')).toBe(true);
    expect(room.chatFrom(0, 'we did it')).toBe(true);
    room.leave(back.ws);
    advance(room, CELEBRATION_MS);
    expect(room.record?.result.won).toBe(true); expect(room.record?.aborted).toBe(false);
    expect(finish).toHaveBeenCalledTimes(1);
    expect(room.update(Date.now() + LOBBY_TTL)).toBe(false); expect(finish).toHaveBeenCalledTimes(1);
  });

  it('restores the celebration for reconnecting players and late spectators (roundend after snapshot, no matchend)', () => {
    const room = makeRoom(); start(room); win(room);
    const late = peer(); room.join(late.ws, { kind: 'spectator' });
    const kinds = late.messages.map((m) => m.t);
    expect(kinds).toContain('round');
    expect(kinds.indexOf('roundend')).toBeGreaterThan(kinds.lastIndexOf('snap'));
    expect(kinds).not.toContain('matchend');
    const lobby = late.messages.find((m) => m.t === 'lobby') as any; expect(lobby.info.phase).toBe('celebrating');
    advance(room, CELEBRATION_MS);
    expect(late.messages.filter((m) => m.t === 'matchend')).toHaveLength(1);
    const after = peer(); room.join(after.ws, { kind: 'spectator' });
    expect(after.messages.some((m) => m.t === 'roundend')).toBe(false);
    expect(after.messages.filter((m) => m.t === 'matchend')).toHaveLength(1);
  });

  it('keeps a won match as a win if everyone leaves during the celebration', () => {
    const room = makeRoom(), peers = start(room);
    room.sim!.puck = { ...room.sim!.trap };
    advance(room, 500); advance(room, 500);
    peers.forEach((p) => room.leave(p.ws)); advance(room, CELEBRATION_MS);
    expect(room.record?.result.won).toBe(true); expect(room.record?.aborted).toBe(false);
  });

  it('keeps names per seat and never lets a tokenless join take over an existing seat', () => {
    const room = makeRoom(), a = peer(), b = peer(), c = peer();
    const m1 = room.join(a.ws, { name: 'claude1' })!, m2 = room.join(b.ws, { name: 'claude2' })!, m3 = room.join(c.ws, { name: 'claude3' })!;
    expect([m1.seat, m2.seat, m3.seat]).toEqual([0, 1, 2]);
    expect(new Set([m1.token, m2.token, m3.token]).size).toBe(3);
    expect(room.info().seats.map((x) => x.name)).toEqual(['claude1', 'claude2', 'claude3']);
    expect(a.ws.close).not.toHaveBeenCalled(); expect(b.ws.close).not.toHaveBeenCalled();
    // a late tokenless joiner is a spectator and kicks nobody
    const d = peer(); expect(room.join(d.ws, { name: 'claude3' })?.spectator).toBe(true);
    expect(c.ws.close).not.toHaveBeenCalled();
  });

  it('reconnects only with a valid token and revokes the previous socket ownership', () => {
    const room = makeRoom(), first = peer(), next = peer();
    const member = room.join(first.ws, {})!;
    expect(first.messages[0].t).toBe('joined');
    expect(first.messages.filter((m) => m.t === 'chat').map((m) => m.m.text)).toEqual(['Work together.', 'Player1 joined']);
    expect(room.join(next.ws, { token: 'invalid' })).toBeNull();
    expect(room.join(next.ws, { token: member.token })?.seat).toBe(0);
    expect(first.ws.close).toHaveBeenCalledWith(4001, 'Seat reconnected');
    expect(room.owns(first.ws, 0)).toBe(false);
    room.leave(first.ws);
    expect(room.owns(next.ws, 0)).toBe(true);
  });

  it('logs a release on disconnect, freeing the driver even after the input cap', () => {
    const room = makeRoom(), peers = start(room);
    room.input(0, 'Bd'); advance(room, 200);
    for (let i = 0; i < 19; i++) room.input(0, 'A');
    room.leave(peers[0].ws); advance(room, 50);
    expect(room.sim?.driver).toBe(-1); expect(room.sim?.bHeld[0]).toBe(false);
    room.abort();
    expect(room.record?.aborted).toBe(true);
    expect(snapshot(replayRound(room.logs[0]))).toEqual(snapshot(room.sim!));
    expect(room.record?.chat.some((c) => c.text === 'Player1 left')).toBe(true);
  });
});

describe('deferred left announcement', () => {
  const texts = (room: Room) => room.chat.map((c) => c.text);
  it('announces left only after the grace period', () => {
    const room = makeRoom(), a = peer(), b = peer();
    room.join(a.ws, {}); room.join(b.ws, {});
    room.leave(a.ws);
    advance(room, LEFT_GRACE_MS - 1); expect(texts(room)).not.toContain('Player1 left');
    advance(room, 2); expect(texts(room).filter((t) => t === 'Player1 left')).toHaveLength(1);
    advance(room, 1000); expect(texts(room).filter((t) => t === 'Player1 left')).toHaveLength(1);
  });
  it('suppresses both left and back when the seat returns inside the grace', () => {
    const room = makeRoom(), a = peer(), b = peer();
    room.join(a.ws, {}); room.join(b.ws, {}); const tok = room.seats[0]!.token;
    room.leave(a.ws); advance(room, 1000);
    expect(room.join(peer().ws, { token: tok })?.seat).toBe(0);
    advance(room, LEFT_GRACE_MS * 2);
    expect(texts(room).some((t) => t === 'Player1 left' || t === 'Player1 is back')).toBe(false);
  });
  it('treats a replacement that beats the old close event as a silent reconnect', () => {
    const room = makeRoom(), a = peer(), b = peer();
    room.join(a.ws, {}); room.join(b.ws, {}); const tok = room.seats[0]!.token;
    expect(room.join(peer().ws, { token: tok })?.seat).toBe(0); // old socket never left yet
    room.leave(a.ws); // its late close event is ignored: seat already owned by the replacement
    advance(room, LEFT_GRACE_MS * 2);
    expect(texts(room).some((t) => t === 'Player1 left' || t === 'Player1 is back')).toBe(false);
  });
  it('flushes an expired pending left before a rejoin that beats update()', () => {
    const room = makeRoom(), a = peer(), b = peer();
    room.join(a.ws, {}); room.join(b.ws, {}); room.phase = 'between'; const tok = room.seats[0]!.token;
    room.leave(a.ws); vi.setSystemTime(Date.now() + LEFT_GRACE_MS + 1); // no update() tick
    room.join(peer().ws, { token: tok });
    expect(texts(room)).toEqual(expect.arrayContaining(['Player1 left', 'Player1 is back']));
  });
  it('still announces back after a left that was announced', () => {
    const room = makeRoom(), a = peer(), b = peer();
    room.join(a.ws, {}); room.join(b.ws, {}); room.phase = 'between'; const tok = room.seats[0]!.token;
    room.leave(a.ws); advance(room, LEFT_GRACE_MS + 1);
    room.join(peer().ws, { token: tok });
    expect(texts(room)).toEqual(expect.arrayContaining(['Player1 left', 'Player1 is back']));
  });
});

describe('lobby timeout (no house AI)', () => {
  it('never seats a bot: empty seats stay empty past the old 30s fill, for quick and private lobbies', () => {
    const quick = makeRoom({ quick: true }), privateRoom = makeRoom();
    quick.join(peer().ws, {}); privateRoom.join(peer().ws, {});
    for (const ms of [31_000, 120_000]) { vi.setSystemTime(Date.now() + ms); quick.update(Date.now()); privateRoom.update(Date.now()); } // 2.5 minutes in
    for (const r of [quick, privateRoom]) {
      expect(r.filled()).toBe(1); expect(r.phase).toBe('lobby');
      expect(r.info().seats.map((x) => x.filled)).toEqual([true, false, false]);
      expect(r.participants.every((x) => x.kind === 'human')).toBe(true);
    }
    expect('fillWithAi' in quick).toBe(false);
  });

  it('shuts down an unfilled lobby after exactly 5 minutes, notifying clients and keeping nothing recorded', () => {
    expect(LOBBY_TIMEOUT_MS).toBe(5 * 60_000);
    const room = makeRoom(), a = peer(), watcher = peer(), finish = vi.fn(); room.onFinish = finish;
    room.join(a.ws, {}); room.join(peer().ws, {}); room.join(watcher.ws, { kind: 'spectator' });
    vi.setSystemTime(room.createdAt + LOBBY_TIMEOUT_MS - 1);
    expect(room.update(Date.now())).toBe(true); expect(room.phase).toBe('lobby');
    expect(a.messages.some((m) => m.t === 'closed')).toBe(false);
    vi.setSystemTime(room.createdAt + LOBBY_TIMEOUT_MS);
    expect(room.update(Date.now())).toBe(false);
    const expected = { t: 'closed', reason: 'lobby-timeout', msg: LOBBY_CLOSED_MSG };
    expect(a.messages.filter((m) => m.t === 'closed')).toEqual([expected]);
    expect(watcher.messages.filter((m) => m.t === 'closed')).toEqual([expected]);
    expect(room.phase).toBe('over'); expect(room.record).toBeNull(); expect(finish).not.toHaveBeenCalled();
    expect(room.update(Date.now())).toBe(false);
    expect(a.messages.filter((m) => m.t === 'closed')).toHaveLength(1); // announced once
  });

  it('cancels the timeout once all three seats fill and starts normally', () => {
    const room = makeRoom();
    room.join(peer().ws, {}); room.join(peer().ws, {});
    advance(room, LOBBY_TIMEOUT_MS - 2000);
    const last = peer(); room.join(last.ws, {});
    room.update(Date.now()); expect(room.phase).toBe('countdown');
    advance(room, 3000); expect(room.phase).toBe('playing');
    vi.setSystemTime(room.createdAt + LOBBY_TIMEOUT_MS + 1000); // past the lobby deadline: the game is unaffected
    expect(room.update(Date.now())).toBe(true); expect(room.phase).toBe('playing');
    expect(last.messages.some((m) => m.t === 'closed')).toBe(false);
  });

  it('starts a lobby that fills just before the deadline instead of closing it (boundary race)', () => {
    const room = makeRoom(), peers = [peer(), peer(), peer()];
    room.join(peers[0].ws, {}); room.join(peers[1].ws, {});
    vi.setSystemTime(room.createdAt + LOBBY_TIMEOUT_MS - 1);
    expect(room.join(peers[2].ws, {})?.seat).toBe(2);
    vi.setSystemTime(room.createdAt + LOBBY_TIMEOUT_MS);
    expect(room.update(Date.now())).toBe(true);
    expect(room.phase).toBe('countdown');
    expect(peers.some((p) => p.messages.some((m) => m.t === 'closed'))).toBe(false);
    advance(room, 3000); expect(room.phase).toBe('playing');
  });

  it('keeps an abandoned lobby for the full 5 minutes, then announces closed', () => {
    const room = makeRoom(), host = peer(), player = peer();
    room.join(host.ws, { kind: 'spectator' }); room.join(player.ws, {});
    vi.setSystemTime(room.createdAt + 1000); room.leave(player.ws);
    for (const at of [16_000, 60_000, LOBBY_TIMEOUT_MS - 1]) { vi.setSystemTime(room.createdAt + at); expect(room.update(Date.now())).toBe(true); }
    expect(host.messages.some((m) => m.t === 'closed')).toBe(false);
    vi.setSystemTime(room.createdAt + LOBBY_TIMEOUT_MS);
    expect(room.update(Date.now())).toBe(false);
    expect(host.messages.filter((m) => m.t === 'closed')).toEqual([{ t: 'closed', reason: 'lobby-timeout', msg: LOBBY_CLOSED_MSG }]);
  });

  it('starts only with three connected players: a pre-start leaver frees the seat so the lobby can refill', () => {
    const room = makeRoom(), [a, b, c] = [peer(), peer(), peer()];
    room.join(a.ws, {}); room.join(b.ws, {}); room.join(c.ws, {});
    room.leave(c.ws); // dropped before the first update(): 2 connected, 3 occupied
    room.update(Date.now()); expect(room.phase).toBe('lobby');
    advance(room, LEFT_GRACE_MS + 1);
    expect(room.seats[2]).toBeNull(); expect(room.phase).toBe('lobby');
    const late = peer(); expect(room.join(late.ws, {})?.seat).toBe(2);
    room.update(Date.now()); expect(room.phase).toBe('countdown');
  });

  it('rejects (rather than crashes on) a token reconnect that lands exactly when the lobby seat is released', () => {
    const room = makeRoom(), [a, b] = [peer(), peer()], c = peer();
    room.join(a.ws, {}); room.join(b.ws, {}); room.join(c.ws, {}); const token = room.seats[2]!.token;
    room.leave(c.ws);
    vi.setSystemTime(Date.now() + LEFT_GRACE_MS + 1); // no update() tick: the release is still pending
    const again = peer();
    expect(() => room.join(again.ws, { token })).not.toThrow();
    expect(room.join(peer().ws, { token })).toBeNull();
    expect(again.messages.at(-1)).toEqual({ t: 'err', msg: 'Seat token expired' });
  });

  it('never starts a round with fewer than three connected players: a departure mid-countdown returns to the lobby', () => {
    const room = makeRoom(), peers = [peer(), peer(), peer()];
    peers.forEach((p) => room.join(p.ws, {}));
    room.update(Date.now()); expect(room.phase).toBe('countdown');
    advance(room, 1000); room.leave(peers[2].ws);
    advance(room, 2100);
    expect(room.phase).toBe('lobby'); expect(room.round).toBe(0); expect(room.sim).toBeNull();
    expect(room.seats[2]).toBeNull(); expect(room.filled()).toBe(2);
    const late = peer(); expect(room.join(late.ws, {})?.seat).toBe(2); // a replacement can take the freed seat
    room.update(Date.now()); expect(room.phase).toBe('countdown');
    advance(room, 3000); expect(room.phase).toBe('playing'); expect(room.humans()).toBe(3);
  });

  it('reserves a leaver seat for them and never backfills it', () => {
    const room = makeRoom(), peers = start(room), token = room.seats[0]!.token;
    room.leave(peers[0].ws); expect(room.host).toBe(1);
    advance(room, 60_000);
    expect(room.seats[0]?.kind).toBe('human'); expect(room.seats[0]?.ws).toBeNull();
    expect(room.participants.every((p) => p.kind === 'human')).toBe(true);
    room.join(peer().ws, { token });
    expect(room.seats[0]?.ws).not.toBeNull();
  });
});

describe('rate limits and chat', () => {
  it.each([false, true])('accepts a capped B release with its press already simulated: %s', (simulated) => {
    const room = makeRoom(); start(room);
    expect(room.input(0, 'Bd')).toBe(true);
    if (simulated) advance(room, 200);
    for (let i = 1; i < INPUT_CAP; i++) expect(room.input(0, 'A')).toBe(true);
    expect(room.input(0, 'Bu')).toBe(true);
    expect(room.input(0, 'Bu')).toBe(false);
    expect(room.input(0, 'Bd')).toBe(false);
    advance(room, 50);
    expect(room.sim?.driver).toBe(-1); expect(room.sim?.bHeld[0]).toBe(false);
    expect(room.events.filter((e) => e.kind === 'Bu')).toHaveLength(1);
    room.abort();
    expect(snapshot(replayRound(room.logs[0]))).toEqual(snapshot(room.sim!));
  });

  it('limits accepted inputs to 20 per rolling second per player', () => {
    const room = makeRoom(); start(room);
    for (let i = 0; i < 20; i++) expect(room.input(0, 'A')).toBe(true);
    expect(room.input(0, 'A')).toBe(false); expect(room.input(1, 'A')).toBe(true);
    advance(room, 999); expect(room.input(0, 'A')).toBe(false);
    advance(room, 1); expect(room.input(0, 'A')).toBe(true);
    expect(room.input(-1, 'A')).toBe(false);
  });

  it('cleans and caps plain text, stores tick and round, and enforces a one-second chat gap', () => {
    const room = makeRoom(); start(room); advance(room, 100);
    expect(room.chatFrom(0, '  hello\n\u202eworld  ')).toBe(true);
    expect(room.chat.at(-1)).toMatchObject({ text: 'hello world', tick: 6, round: 1 });
    expect(room.chatFrom(0, 'again')).toBe(false);
    advance(room, 1000); expect(room.chatFrom(0, 'x'.repeat(300))).toBe(true);
    expect(room.chat.at(-1)?.text).toHaveLength(280);
    expect(room.chatFrom(-1, 'spectator')).toBe(false);
  });

  it('allows twelve messages per player per round and resets the budget each round', () => {
    const room = makeRoom({ chatBudget: true, roundTicks: 60 });
    room.join(peer().ws, {});
    for (let i = 0; i < 12; i++) { expect(room.chatFrom(0, `chat ${i}`)).toBe(true); advance(room, 1000); }
    expect(room.chatFrom(0, 'over budget')).toBe(false);
    room.join(peer().ws, {}); room.join(peer().ws, {}); room.update(Date.now()); advance(room, 3000);
    expect(room.chatFrom(0, 'round one')).toBe(true);
    advance(room, 500); advance(room, 500); advance(room, 5000);
    expect(room.round).toBe(2); expect(room.seats[0]?.roundChats).toBe(0);
    expect(room.chat.some((m) => m.text === 'chat 0')).toBe(true);
  });

  it('allows more than twelve messages without a budget and expires typing', () => {
    const room = makeRoom(); room.join(peer().ws, {});
    for (let i = 0; i < 13; i++) { expect(room.chatFrom(0, 'hi')).toBe(true); advance(room, 1000); }
    room.setTyping(0, true); expect(room.typing()[0]).toBe(true);
    advance(room, 3000); expect(room.typing()[0]).toBe(false);
  });
});
