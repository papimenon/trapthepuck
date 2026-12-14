import { randomInt } from 'node:crypto';
import type { MatchRecord } from '../shared/protocol';
import type { Level } from '../sim';
import type { BotFactory } from './bot';
import { DEFAULT_ROUND_TICKS, Room } from './room';
import type { MatchStore } from './store';

export class Rooms {
  readonly rooms = new Map<string, Room>();
  constructor(private store: MatchStore, private now = Date.now, private roundTicks = DEFAULT_ROUND_TICKS, private botFactory?: BotFactory, private onRecord?: (record: MatchRecord) => void) {}

  create(level: Level, chatBudget = false, quick = false): Room {
    if (this.rooms.size >= 1000) throw new Error('Room capacity reached');
    let code: string;
    do { code = Array.from({ length: 4 }, () => String.fromCharCode(65 + randomInt(26))).join(''); } while (this.rooms.has(code));
    const room = new Room(code, { level, chatBudget, quick, roundTicks: this.roundTicks }, this.now, this.botFactory);
    room.onFinish = (record) => { this.store.save(record); this.onRecord?.(record); };
    this.rooms.set(code, room);
    return room;
  }
  quick(level: Level): Room {
    for (const room of this.rooms.values()) {
      if (room.opts.quick && room.opts.level === level && room.phase === 'lobby' && room.filled() < 3 && this.now() < room.expiresAt) return room;
    }
    return this.create(level, false, true);
  }
  get(code: string): Room | undefined { return this.rooms.get(code.toUpperCase()); }
  update(now = this.now()): void {
    for (const [code, room] of this.rooms) {
      if (room.update(now)) continue;
      for (const p of room.seats) p?.ws?.close(1000, 'Match closed');
      for (const s of room.specs) s.ws.close(1000, 'Match closed');
      this.rooms.delete(code);
    }
  }
  shutdown(): void { for (const room of this.rooms.values()) if (room.round > 0 && !room.finished) room.abort(); }
}
