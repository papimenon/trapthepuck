// Tab ownership: a copied sessionStorage tab must not kick the original; same-URL navigation / reload resume the seat.
// Usage: npm run build && node e2e/tabs.mjs
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
const port = 5400 + Math.floor(Math.random() * 500);
const srv = spawn('node', ['dist/server.js'], { env: { ...process.env, PORT: String(port), HOST: '127.0.0.1' }, stdio: 'inherit' });
const U = `http://127.0.0.1:${port}`;
const browser = await chromium.launch();
const fail = async (e) => { console.error(e); await browser.close(); srv.kill(); process.exit(1); };
const seatOf = (p) => p.evaluate(() => document.body.dataset.seat);
const joined = (p) => p.waitForFunction(() => document.body.dataset.seat && document.body.dataset.seat !== '-1');
const tokenOf = (p, code) => p.evaluate((c) => JSON.parse(sessionStorage.getItem('ttp-token-' + c)).token, code);
const kicked = (p) => p.evaluate(() => !document.getElementById('overlay').classList.contains('hidden') && !!document.querySelector('#overlay .glyph') && document.querySelector('#overlay .glyph').textContent === '⚡');
try {
  for (let i = 0; i < 50; i++) { try { if ((await fetch(U)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  const ctx = await browser.newContext();
  const hostPage = await ctx.newPage(); await hostPage.goto(U); await hostPage.fill('#name', 'hoster'); await hostPage.click('#host'); await hostPage.waitForSelector('#overlay .code');
  const code = (await hostPage.textContent('#overlay .code')).trim();

  // --- original tab joins
  const a = await ctx.newPage(); await a.goto(`${U}/?code=${code}&name=orig`); await joined(a);
  const seatA = await seatOf(a), tokA = await tokenOf(a, code);

  // --- copied tab: sessionStorage + window.name cloned from the original (what "Duplicate tab" does)
  const snap = await a.evaluate(() => ({ ss: { ...sessionStorage }, name: window.name }));
  const b = await ctx.newPage();
  await b.addInitScript((s) => { if (!sessionStorage.getItem('ttp-tab')) { for (const [k, v] of Object.entries(s.ss)) sessionStorage.setItem(k, v); window.name = s.name; } }, snap);
  await b.goto(`${U}/?code=${code}`); await joined(b);
  assert.notEqual(await seatOf(b), seatA, 'copied tab joins fresh on its own seat');
  assert.notEqual(await tokenOf(b, code), tokA, 'copied tab discarded the inherited token');
  assert.notEqual(await b.evaluate(() => sessionStorage.getItem('ttp-tab')), snap.ss['ttp-tab'], 'copied tab takes a new tab id');
  await a.waitForTimeout(500);
  assert.equal(await kicked(a), false, 'original was not kicked');
  assert.equal(await seatOf(a), seatA);
  // reload of the copy must resume the copy's own seat, never the original's
  const seatB = await seatOf(b); await b.reload(); await joined(b);
  assert.equal(await seatOf(b), seatB, 'copy resumes its own seat on reload');
  await a.waitForTimeout(300); assert.equal(await kicked(a), false, 'original still not kicked after copy reload');

  // --- same-URL navigation resumes the seat (agent harness refresh)
  await a.goto(a.url()); await joined(a);
  assert.equal(await seatOf(a), seatA, 'goto(sameUrl) resumes seat');
  assert.equal(await tokenOf(a, code), tokA, 'same seat token');
  await a.waitForSelector('#overlay .seats');
  assert.equal(await a.locator('#overlay .seat.on').count(), 2, 'no extra seat taken (orig + copy only)');
  await a.reload(); await joined(a);
  assert.equal(await seatOf(a), seatA, 'reload resumes seat');
  assert.equal(await kicked(b), false, 'copy unaffected');
  console.log('tabs e2e ok');
  await browser.close(); srv.kill();
} catch (e) { await fail(e); }
