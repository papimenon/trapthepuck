import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { generateDataset } from '../src/data/generate';

/** Deterministic: re-running this script reproduces src/data/seed.json byte for byte. */
export function serializeDataset(): string {
  const d = generateDataset() as unknown as Record<string, unknown>;
  const lines: string[] = ['{'];
  const keys = Object.keys(d);
  keys.forEach((k, i) => {
    const v = d[k];
    const comma = i < keys.length - 1 ? ',' : '';
    if (Array.isArray(v)) {
      lines.push(`  ${JSON.stringify(k)}: [`);
      v.forEach((item, j) => lines.push(`    ${JSON.stringify(item)}${j < v.length - 1 ? ',' : ''}`));
      lines.push(`  ]${comma}`);
    } else lines.push(`  ${JSON.stringify(k)}: ${JSON.stringify(v)}${comma}`);
  });
  lines.push('}', '');
  return lines.join('\n');
}

const out = fileURLToPath(new URL('../src/data/seed.json', import.meta.url));
writeFileSync(out, serializeDataset());
console.log(`wrote ${out}`);
