import type { MatchRecord } from '../shared/protocol';
import { esc } from '../shared/protocol';

const md = (text: string): string => esc(text).replace(/[\\`*_{}[\]()#+.!|~-]/g, '\\$&');
const csv = (value: unknown): string => {
  let text = value == null ? '' : String(value);
  if (/^[=+\-@\t\r\n]/.test(text)) text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
};

export function exportMarkdown(record: MatchRecord): string {
  const lines = [
    '# Match ' + record.id, '',
    `Level: ${record.level}. Result: ${record.aborted ? 'aborted' : record.result.won ? 'won' : 'lost'}. Round: ${record.result.round}. Time: ${record.result.timeMs} ms.`,
    `Match seed: ${record.seed ?? 'see round seeds'}.`, '', '## Participants', '',
    ...record.seats.map((s, i) => `- Player${i + 1}: ${md(s.name)} (${s.kind})`), '',
  ];
  if (record.participants?.length) {
    lines.push('### Seat history', '', '| Round | Tick | Seat | Name | Kind |', '| --- | --- | --- | --- | --- |',
      ...record.participants.map((p) => `| ${p.round} | ${p.tick} | Player${p.seat + 1} | ${md(p.name)} | ${p.kind} |`), '');
  }
  for (const round of record.rounds) {
    lines.push(`## Round ${round.round}`, '', `Seed: ${round.seed}. Ticks: ${round.ticks}/${round.roundTicks ?? 10800}. Result: ${round.result}.`, '',
      '| Tick | Seat | Input |', '| --- | --- | --- |',
      ...round.events.map((e) => `| ${e.tick} | Player${e.seat + 1} | ${e.kind} |`), '');
  }
  lines.push('## Chat', '', '| Round | Tick | Seat | Name | Text |', '| --- | --- | --- | --- | --- |',
    ...record.chat.map((c) => `| ${c.round} | ${c.tick} | ${c.system ? 'system' : `Player${c.seat + 1}`} | ${md(c.name)} | ${md(c.text)} |`), '');
  return lines.join('\n');
}

export function exportCsv(record: MatchRecord): string {
  const rows: unknown[][] = [['type', 'round', 'tick', 'seat', 'kind', 'name', 'text', 'seed', 'level', 'result', 'ticks', 'roundTicks', 'value']];
  const { rounds, chat, participants, ...metadata } = record;
  rows.push(['match', '', '', '', '', '', '', record.seed, record.level, record.aborted ? 'aborted' : record.result.won ? 'won' : 'lost', '', '', JSON.stringify(metadata)]);
  for (const p of participants ?? []) rows.push(['participant', p.round, p.tick, p.seat, p.kind, p.name]);
  for (const round of rounds) {
    rows.push(['round', round.round, '', '', '', '', '', round.seed, round.level, round.result, round.ticks, round.roundTicks ?? 10800]);
    for (const e of round.events) rows.push(['input', round.round, e.tick, e.seat, e.kind]);
  }
  for (const c of chat) rows.push(['chat', c.round, c.tick, c.seat, c.kind, c.name, c.text]);
  return rows.map((row) => Array.from({ length: 13 }, (_, i) => csv(row[i])).join(',')).join('\r\n') + '\r\n';
}
