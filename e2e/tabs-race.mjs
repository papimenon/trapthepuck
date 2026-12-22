// Concurrent claimers and bfcache. Usage: npm run build && node e2e/tabs-race.mjs
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
let port = 5900 + Math.floor(Math.random() * 300), srv, U, browser;
// Each scenario gets a fresh server (the server rate-limits HTTP per IP). Playwright disables bfcache by default; enable it.
async function boot() {
  port++; srv = spawn('node', ['dist/server.js'], { env: { ...process.env, PORT: String(port), HOST: '127.0.0.1' }, stdio: 'inherit' });
  U = `http://127.0.0.1:${port}`;
  browser = await chromium.launch({ channel: 'chromium', ignoreDefaultArgs: ['--disable-back-forward-cache'], args: ['--enable-features=BackForwardCache'] });
  for (let i = 0; i < 50; i++) { try { if ((await fetch(U)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
}
async function stop() { await browser.close(); srv.kill(); }
const fail = async (e) => { console.error(e); await stop(); process.exit(1); };
const seatOf = (p) => p.evaluate(() => document.body.dataset.seat);
const joined = (p) => p.waitForFunction(() => document.body.dataset.seat && document.body.dataset.seat !== '-1', null, { timeout: 15000 });
const bolt = (p) => p.evaluate(() => !document.getElementById('overlay').classList.contains('hidden') && document.querySelector('#overlay .glyph')?.textContent === '⚡');
const newRoom = async (ctx) => { const h = await ctx.newPage(); await h.goto(U); await h.fill('#name', 'hoster'); await h.click('#host'); await h.waitForSelector('#overlay .code'); return (await h.textContent('#overlay .code')).trim(); };
const seeded = async (ctx, snap) => { const p = await ctx.newPage(); await p.addInitScript((s) => { if (!sessionStorage.getItem('ttp-tab')) { for (const [k, v] of Object.entries(s.ss)) sessionStorage.setItem(k, v); window.name = s.name; } }, snap); return p; };
const SOURCES = ['locks', 'channel'];
try {
  for (const mode of SOURCES) {
    await boot();
    for (let iter = 0; iter < 4; iter++) {
      const ctx = await browser.newContext();
      if (mode === 'channel') await ctx.addInitScript(() => { Object.defineProperty(navigator, 'locks', { value: undefined, configurable: true }); }); // plain-http LAN origin behaviour
      const code = await newRoom(ctx);
      const a = await ctx.newPage(); await a.goto(`${U}/?code=${code}&name=orig`); await joined(a);
      const snap = await a.evaluate(() => ({ ss: { ...sessionStorage }, name: window.name }));
      const b = await seeded(ctx, snap);
      // reload the original while the copy loads, at the same instant
      await Promise.all([a.reload(), b.goto(`${U}/?code=${code}`)]);
      await Promise.all([joined(a), joined(b)]);
      await a.waitForTimeout(800);
      assert.equal(await bolt(a), false, `${mode}#${iter}: original not kicked (4001)`);
      assert.equal(await bolt(b), false, `${mode}#${iter}: copy not kicked (4001)`);
      const seats = [await seatOf(a), await seatOf(b)];
      assert.notEqual(seats[0], seats[1], `${mode}#${iter}: exactly one owner per seat (${seats})`);
      const tokens = await Promise.all([a, b].map((p) => p.evaluate((c) => JSON.parse(sessionStorage.getItem('ttp-token-' + c)).token, code)));
      assert.notEqual(tokens[0], tokens[1], `${mode}#${iter}: distinct tokens`);
      await ctx.close();
    }
    console.log(`simultaneous load ok (${mode})`);
    await stop();
  }
  await boot();

  // --- bfcache: Back restores the page (persisted === true); it must re-validate and a later copy must not steal the seat
  const ctx = await browser.newContext();
  const code = await newRoom(ctx);
  const a = await ctx.newPage();
  await a.addInitScript(() => { window.addEventListener('pageshow', (e) => { (window.__shows ||= []).push(e.persisted); }); });
  await a.goto(`${U}/?code=${code}&name=orig`); await joined(a);
  const seatA = await seatOf(a);
  const tokA = await a.evaluate((c) => JSON.parse(sessionStorage.getItem('ttp-token-' + c)).token, code);
  const snap = await a.evaluate(() => ({ ss: { ...sessionStorage }, name: window.name }));
  const joins0 = Number(await a.evaluate(() => document.body.dataset.joins));
  await a.goto(`http://localhost:${port}/replay/`); // cross-site navigation (127.0.0.1 -> localhost) swaps browsing instance so the game page can enter bfcache
  await a.goBack({ waitUntil: 'commit' });
  await a.waitForFunction(() => (window.__shows || []).includes(true), null, { timeout: 10000 });
  assert.ok((await a.evaluate(() => window.__shows)).includes(true), 'pageshow.persisted === true (restored from bfcache)');
  // data-seat survives in the cached DOM, so require a genuinely new server `joined` after the restore
  await a.waitForFunction((n) => Number(document.body.dataset.joins) > n, joins0, { timeout: 15000 });
  assert.equal(await seatOf(a), seatA, 'bfcache restore resumed the same seat');
  // now a copied tab loads: the restored original must still own the lease
  const b = await seeded(ctx, snap);
  await b.goto(`${U}/?code=${code}`); await joined(b);
  assert.notEqual(await seatOf(b), seatA, 'copy did not steal the seat after bfcache restore');
  await a.waitForTimeout(800);
  assert.equal(await bolt(a), false, 'restored original not kicked');
  assert.equal(await seatOf(a), seatA);
  assert.equal(await a.evaluate((c) => JSON.parse(sessionStorage.getItem('ttp-token-' + c)).token, code), tokA);
  console.log('bfcache e2e ok');
  await stop();

  // --- bfcache restore of an IDLE lobby page (never joined): it must re-validate too, else a copy later steals its seat
  for (const mode of SOURCES) {
    await boot();
    const ctx2 = await browser.newContext();
    if (mode === 'channel') await ctx2.addInitScript(() => { Object.defineProperty(navigator, 'locks', { value: undefined, configurable: true }); });
    const room = await newRoom(ctx2);
    const idle = await ctx2.newPage();
    await idle.addInitScript(() => { window.addEventListener('pageshow', (e) => { (window.__shows ||= []).push(e.persisted); }); });
    await idle.goto(U); await idle.fill('#name', 'idle');
    await idle.goto(`http://localhost:${port}/replay/`);
    await idle.goBack({ waitUntil: 'commit' });
    await idle.waitForFunction(() => (window.__shows || []).includes(true), null, { timeout: 10000 });
    await idle.click('#goto-join'); await idle.fill('#code', room); await idle.click('#code-go'); await joined(idle);
    const seatI = await seatOf(idle);
    const tokI = await idle.evaluate((c) => JSON.parse(sessionStorage.getItem('ttp-token-' + c)).token, room);
    const snapI = await idle.evaluate(() => ({ ss: { ...sessionStorage }, name: window.name }));
    const cp = await seeded(ctx2, snapI);
    await cp.goto(`${U}/?code=${room}`); await joined(cp);
    assert.notEqual(await seatOf(cp), seatI, `idle restore (${mode}): copy did not steal the seat`);
    await idle.waitForTimeout(800);
    assert.equal(await bolt(idle), false, `idle restore (${mode}): original not kicked`);
    assert.equal(await seatOf(idle), seatI);
    assert.equal(await idle.evaluate((c) => JSON.parse(sessionStorage.getItem('ttp-token-' + c)).token, room), tokI);
    console.log(`idle-lobby bfcache ok (${mode})`);
    await stop();
  }
} catch (e) { await fail(e); }
