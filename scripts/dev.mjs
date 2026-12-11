import { context } from 'esbuild';
import { spawn } from 'node:child_process';
import { watch } from 'node:fs';
import { clientOptions, copyPublic } from './build.mjs';

await copyPublic();
const options = await clientOptions();
const browser = options ? await context(options) : null;
await browser?.watch();
let copying = Promise.resolve();
const assets = watch('public', { recursive: true }, () => {
  copying = copying.then(copyPublic).catch((error) => console.error('Asset copy failed:', error.message));
});
const server = spawn(process.execPath, ['--import', 'tsx', '--watch', 'src/server/index.ts'], { stdio: 'inherit' });
let stopping = false;
async function stop(signal = 'SIGTERM') {
  if (stopping) return; stopping = true;
  assets.close(); server.kill(signal); await browser?.dispose();
}
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { void stop(signal); });
server.once('exit', (code) => { void stop().then(() => { process.exitCode = code ?? 0; }); });
