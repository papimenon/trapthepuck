// Bundle the browser client with esbuild into dist/public (static files + app.js + replay/replay.js).
import { build } from 'esbuild';
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(root, 'dist/public');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(resolve(root, 'public'), out, { recursive: true });
await build({
  entryPoints: { app: resolve(root, 'src/client/main.ts'), 'replay/replay': resolve(root, 'src/client/replay.ts') },
  outdir: out, bundle: true, format: 'esm', target: 'es2020', sourcemap: true, minify: process.argv.includes('--min'), logLevel: 'info',
});
