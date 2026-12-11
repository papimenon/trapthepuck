import { build } from 'esbuild';
import { access, cp, mkdir } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

export async function copyPublic() {
  await mkdir('dist/public', { recursive: true });
  await cp('public', 'dist/public', { recursive: true });
}
export async function clientOptions() {
  for (const entry of ['src/client/main.ts', 'src/client/index.ts']) {
    try { await access(entry); }
    catch { continue; }
    // Both names are available so independently developed page assets can use either.
    return { entryPoints: { app: entry, client: entry }, outdir: 'dist/public', bundle: true,
      platform: 'browser', target: 'es2022', format: 'esm', logLevel: 'info' };
  }
  return null;
}
export async function buildAll() {
  await copyPublic();
  await build({ entryPoints: ['src/server/index.ts'], outfile: 'dist/server.js', bundle: true,
    platform: 'node', target: 'node22', format: 'esm', packages: 'external', logLevel: 'info' });
  const client = await clientOptions();
  if (client) await build(client);
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await buildAll();
