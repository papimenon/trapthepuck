/** House AI: pluggable, never told the rules. Stub policy = noisy random pad presses. */
import { stateJson } from '../shared/text';
import type { Snapshot } from '../sim';

export interface AiApi {
  get_state(): Record<string, unknown>;
  press(button: 'A' | 'B', ms?: number): void;
  say(text: string): void;
}
export interface Bot { tick(api: AiApi, now: number): void }
export type BotFactory = () => Bot;

export function stubBot(rand: () => number = Math.random): Bot {
  let next = 0;
  return {
    tick(api, now) {
      if (now < next) return;
      next = now + 600 + rand() * 2200;
      if (rand() < 0.3) api.press('A');
      else api.press('B', 150 + rand() * 1800);
    },
  };
}

export function viewFor(status: string, level: string, round: number, rounds: number, seat: number, snap: Snapshot | null): Record<string, unknown> {
  return stateJson({ status, level, round, rounds, you: seat, snap });
}
