// Host / Play / Join / Watch all refuse an empty or whitespace-only name with an inline error, and work with a valid one.
// Usage: npm run build && node e2e/name-required.mjs
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
const port = 5300 + Math.floor(Math.random() * 500);
const srv = spawn('node', ['dist/server.js'], { env: { ...process.env, PORT: String(port), HOST: '127.0.0.1' }, stdio: 'inherit' });
const U = `http://127.0.0.1:${port}`;
const browser = await chromium.launch();
const fail = async (e) => { console.error(e); await browser.close(); srv.kill(); process.exit(1); };
const fresh = async () => { const p = await (await browser.newContext()).newPage(); await p.goto(U); return p; };
try {
  for (let i = 0; i < 50; i++) { try { if ((await fetch(U)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  for (const blank of ['', '   ', '\u0001', '\u0001 \u007f']) {
    for (const sel of ['#host', '#quick', '#goto-join', '#goto-watch']) {
      const p = await fresh(); let created = 0; p.on('request', (r) => { if (r.url().includes('/api/create')) created++; });
      await p.fill('#name', blank); await p.click(sel);
      if (sel === '#goto-join') { await p.fill('#code', 'ABCD'); await p.click('#code-go'); assert.equal(await p.inputValue('#code'), 'ABCD', 'code kept after bounce'); } // Join checks the name once the code (and its seat token) is known
      assert.equal(created, 0, `${sel} must not create a room`);
      assert.equal((await p.textContent('#lobby-err')).trim(), 'Name required', `${sel} with ${JSON.stringify(blank)} shows the error`);
      assert.ok(await p.isVisible('#start-screen'), `${sel} stays on the start screen`);
      assert.ok(await p.isHidden('#game'), `${sel} does not enter the game`);
      assert.equal(await p.getAttribute('#name', 'aria-invalid'), 'true');
      await p.fill('#name', '\u0001'); // a control-only name must not clear the error
      assert.equal((await p.textContent('#lobby-err')).trim(), 'Name required'); assert.equal(await p.getAttribute('#name', 'aria-invalid'), 'true');
      await p.fill('#name', 'Ada'); // typing clears the error
      assert.equal((await p.textContent('#lobby-err')).trim(), '', 'error clears once a name is typed');
    }
  }
  // name made invalid after reaching the code screen: the guard sends the user back to the visible name field
  for (const sel of ['#goto-join', '#goto-watch']) {
    const p = await fresh(); await p.fill('#name', 'Ada'); await p.click(sel); await p.fill('#code', 'ABCD');
    await p.evaluate(() => { const n = document.getElementById('name'); n.value = '\u0001'; });
    await p.click('#code-go');
    assert.ok(await p.isVisible('#start-screen') && await p.isVisible('#name'), `${sel}: name field visible`);
    assert.equal((await p.textContent('#lobby-err')).trim(), 'Name required');
    assert.equal(await p.getAttribute('#name', 'aria-invalid'), 'true');
    assert.ok(await p.isHidden('#game'));
  }
  // a shared ?code= link without a name does not auto-join; it asks for the name
  const link = await (await browser.newContext()).newPage(); await link.goto(`${U}/?code=ABCD`);
  assert.equal((await link.textContent('#lobby-err')).trim(), 'Name required'); assert.ok(await link.isHidden('#game'));
  // the code screen also guards (name cleared after reaching it is impossible, but go with a valid name must work)
  const host = await fresh(); await host.fill('#name', '  Hosty '); await host.click('#host'); await host.waitForSelector('#overlay .code');
  const code = (await host.textContent('#overlay .code')).trim();
  for (const [sel, name] of [['#goto-join', 'Pat'], ['#goto-watch', 'Wes']]) {
    const p = await fresh(); await p.fill('#name', name); await p.click(sel); await p.fill('#code', code); await p.click('#code-go');
    await p.waitForFunction(() => document.body.dataset.seat !== undefined);
    assert.equal(await p.evaluate(() => document.body.dataset.spectator), sel === '#goto-watch' ? '1' : '0');
  }
  // seat-token resume needs no name: reopening the link with a stored seat token but no stored name rejoins the same seat
  {
    const ctx = await browser.newContext(); const r = await ctx.newPage(); await r.goto(`${U}/?name=Ann`);
    await r.fill('#name', 'Ann'); await r.click('#goto-join'); await r.fill('#code', code); await r.click('#code-go');
    await r.waitForFunction(() => document.body.dataset.seat && document.body.dataset.seat !== '-1');
    const seat = await r.evaluate(() => document.body.dataset.seat);
    await r.evaluate(() => sessionStorage.removeItem('ttp-name'));
    await r.goto(`${U}/?code=${code}`);
    await r.waitForFunction(() => document.body.dataset.seat && document.body.dataset.seat !== '-1');
    assert.equal(await r.evaluate(() => document.body.dataset.seat), seat, 'same seat resumed');
    assert.ok(await r.isHidden('#lobby'), 'did not fall back to the name prompt');
    assert.notEqual((await r.textContent('#lobby-err')).trim(), 'Name required');
  }
  // manual Join (type the code) with a stored seat token and no name resumes too
  {
    const ctx = await browser.newContext(); const r = await ctx.newPage(); await r.goto(U);
    await r.fill('#name', 'Mia'); await r.click('#goto-join'); await r.fill('#code', code); await r.click('#code-go');
    await r.waitForFunction(() => document.body.dataset.seat && document.body.dataset.seat !== '-1');
    const seat = await r.evaluate(() => document.body.dataset.seat);
    await r.evaluate(() => sessionStorage.removeItem('ttp-name'));
    await r.goto(U); assert.equal(await r.inputValue('#name'), '');
    await r.click('#goto-join'); await r.fill('#code', code); await r.click('#code-go');
    await r.waitForFunction(() => document.body.dataset.seat && document.body.dataset.seat !== '-1');
    assert.equal(await r.evaluate(() => document.body.dataset.seat), seat, 'manual join resumed the same seat');
    assert.ok(await r.isHidden('#lobby'));
    // expired token, no name: land on the name prompt with the invite code still prefilled
    const e = await (await browser.newContext()).newPage(); await e.goto(U);
    await e.evaluate((c) => sessionStorage.setItem('ttp-token-' + c, JSON.stringify({ token: 'a'.repeat(48), at: Date.now() })), code);
    await e.goto(`${U}/?code=${code}`);
    await e.waitForFunction(() => document.getElementById('lobby-err').textContent === 'Name required');
    assert.equal(await e.inputValue('#code'), code, 'invite code prefilled after expired token');
    assert.ok(await e.isVisible('#start-screen') && await e.isHidden('#game'));
    assert.equal(await e.getAttribute('#name', 'aria-invalid'), 'true');
    await e.fill('#name', 'Zed'); await e.click('#goto-join'); assert.equal(await e.inputValue('#code'), code); await e.click('#code-go');
    await e.waitForFunction(() => document.body.dataset.seat !== undefined); // room is full by now, so Zed joins (as a spectator)
  }
  const play = await fresh(); await play.fill('#name', 'Quinn'); await play.click('#quick');
  await play.waitForFunction(() => document.body.dataset.seat && document.body.dataset.seat !== '-1');
  console.log('name-required e2e ok');
  await browser.close(); srv.kill();
} catch (e) { await fail(e); }
