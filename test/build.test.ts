import { afterEach, beforeEach, expect, it } from 'vitest';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdtemp, readFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'puck-build-'));
  await Promise.all(['src', 'public', 'scripts', 'package.json'].map((file) => cp(resolve(file), join(root, file), { recursive: true })));
  await symlink(resolve('node_modules'), join(root, 'node_modules'), 'dir');
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

async function verifyBundles() {
  const page = await readFile(join(root, 'dist/public/replay/index.html'), 'utf8');
  expect(page).toContain('/replay/replay.js');
  for (const file of ['app.js', 'replay/replay.js']) {
    expect((await readFile(join(root, 'dist/public', file), 'utf8')).length).toBeGreaterThan(100);
    await run(process.execPath, ['--check', join(root, 'dist/public', file)]);
  }
}

it.each(['build', 'build:client'])('npm run %s emits executable app and replay bundles from a clean directory', async (script) => {
  await run('npm', ['run', script], { cwd: root });
  await verifyBundles();
  if (script === 'build') await run(process.execPath, ['--check', join(root, 'dist/server.js')]);
});

it('npm run dev builds and serves the replay bundle before accepting requests', async () => {
  const child = spawn(process.execPath, ['scripts/dev.mjs'], {
    cwd: root, env: { ...process.env, PORT: '0', HOST: '127.0.0.1', DATA_DIR: join(root, 'data') }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const exited = once(child, 'exit');
  let output = '';
  const ready = new Promise<string>((done, reject) => {
    const collect = (data: Buffer) => {
      output += data.toString();
      const url = /listening on (http:\/\/localhost:\d+)/.exec(output)?.[1];
      if (url) done(url.replace('localhost', '127.0.0.1'));
    };
    child.stdout.on('data', collect); child.stderr.on('data', collect);
    child.once('error', reject);
    child.once('exit', () => reject(new Error(output)));
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const base = await Promise.race([ready, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Dev server did not start: ${output}`)), 15_000);
    })]);
    await verifyBundles();
    const response = await fetch(base + '/replay/replay.js');
    expect(response.status).toBe(200); expect(response.headers.get('content-type')).toContain('javascript');
    expect(await response.text()).toBe(await readFile(join(root, 'dist/public/replay/replay.js'), 'utf8'));
  } finally {
    clearTimeout(timer); child.kill('SIGTERM'); await exited;
  }
});
