// Two tabs of ONE browser context (shared localStorage/cookies) must keep distinct names and seats; 4001 shows a reason, not a blank bolt.
// Usage: npm run build && node e2e/identity.mjs
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
const port = 4800 + Math.floor(Math.random() * 500);
const srv = spawn('node', ['dist/server.js'], { env: { ...process.env, PORT: String(port), HOST: '127.0.0.1' }, stdio: 'inherit' });
const U = `http://127.0.0.1:${port}`;
const browser = await chromium.launch();
const fail = async (e) => { console.error(e); await browser.close(); srv.kill(); process.exit(1); };
try {
  for (let i = 0; i < 50; i++) { try { if ((await fetch(U)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  const ctx = await browser.newContext(); // shared storage across all tabs
  const hostPage = await ctx.newPage(); await hostPage.goto(U); await hostPage.fill('#name', 'hoster'); await hostPage.click('#host'); await hostPage.waitForSelector('#overlay .code');
  const code = (await hostPage.textContent('#overlay .code')).trim();
  const tabs = [];
  for (const n of ['claude1', 'claude2', 'claude3']) {
    const p = await ctx.newPage(); await p.goto(`${U}/?code=${code}&name=${n}`); tabs.push(p); // ?code= auto-joins
  }
  for (const p of tabs) await p.waitForFunction(() => document.body.dataset.seat && document.body.dataset.seat !== '-1');
  const seats = await Promise.all(tabs.map((p) => p.evaluate(() => document.body.dataset.seat)));
  assert.deepEqual(seats.sort(), ['0', '1', '2'], 'each tab has its own seat');
  // names via the lobby seats shown in chat system lines are seat-based; verify the storage is per-tab
  for (const [i, p] of tabs.entries()) assert.equal(await p.evaluate(() => sessionStorage.getItem('ttp-name')), `claude${i + 1}`);
  assert.equal(await tabs[0].evaluate(() => localStorage.getItem('ttp-name')), null, 'name not in shared localStorage');
  // a fresh tab with no ?name= must not inherit another tab's name
  const fresh = await ctx.newPage(); await fresh.goto(U);
  assert.equal(await fresh.inputValue('#name'), '', 'no name leak across tabs');
  // no tab was kicked
  for (const p of tabs) assert.ok(await p.isHidden('#overlay .glyph').catch(() => true), 'no disconnect overlay');
  console.log('identity e2e ok');
  await browser.close(); srv.kill();
} catch (e) { await fail(e); }
