import { build } from 'esbuild';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { buildClient } from './build-client.mjs';

export async function buildAll() {
  await buildClient();
  await build({ entryPoints: ['src/server/index.ts'], outfile: 'dist/server.js', bundle: true,
    platform: 'node', target: 'node22', format: 'esm', packages: 'external', logLevel: 'info' });
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await buildAll();
