// Bundle the browser client with esbuild into dist/public (static files + app.js + replay/replay.js).
import { build } from 'esbuild';
import { cp, mkdir, rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(root, 'dist/public');
export async function copyPublic() {
  await mkdir(out, { recursive: true });
  await cp(resolve(root, 'public'), out, { recursive: true });
}
export function clientOptions() {
  return {
    entryPoints: { app: resolve(root, 'src/client/main.ts'), leaderboard: resolve(root, 'src/client/leaderboard.ts'), 'replay/replay': resolve(root, 'src/client/replay.ts'), showcase: resolve(root, 'src/client/showcase.ts') },
    outdir: out, bundle: true, platform: 'browser', format: 'esm', target: 'es2022',
    minify: process.argv.includes('--min'), logLevel: 'info',
  };
}
export async function buildClient() {
  await rm(out, { recursive: true, force: true });
  await copyPublic();
  await build(clientOptions());
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await buildClient();
