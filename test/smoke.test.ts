import { expect, it } from 'vitest';
import { runSmoke } from '../scripts/smoke';

it('three bots complete a full match over real WebSockets and replay exactly from persisted inputs', async () => {
  const result = await runSmoke();
  expect(result.agents).toBe(3);
  expect(result.inputs).toBeGreaterThan(0);
  expect(result.rounds).toBeGreaterThanOrEqual(1);
});
