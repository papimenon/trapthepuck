// Real-browser chat e2e: host + 2 joiners (desktop x2, phone), chat delivery, layout asserts, screenshots.
// Usage: npm run build && npm run e2e   (starts its own server on a free port)
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const port = 4300 + Math.floor(Math.random() * 500);
const srv = spawn('node', ['dist/server.js'], { env: { ...process.env, PORT: String(port), HOST: '127.0.0.1' }, stdio: 'inherit' });
const U = `http://127.0.0.1:${port}`;
const shots = 'docs/screenshots'; mkdirSync(shots, { recursive: true });
const browser = await chromium.launch();
const fail = async (e) => { console.error(e); await browser.close(); srv.kill(); process.exit(1); };
try {
  for (let i = 0; i < 50; i++) { try { if ((await fetch(U)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  const open = async (vp, name) => {
    const ctx = await browser.newContext({ viewport: vp, hasTouch: vp.width < 500, isMobile: vp.width < 500 });
    const p = await ctx.newPage(); await p.goto(U); await p.fill('#name', name); return p;
  };
  // 320px start row: four buttons stay on one line and each label fits inside its button
  { const n = await open({ width: 320, height: 640 }, 'Narrow');
    const r = await n.evaluate(() => [...document.querySelectorAll('#start-buttons button')].map((b) => {
      const g = document.createRange(); g.selectNodeContents(b); const t = g.getBoundingClientRect(), o = b.getBoundingClientRect();
      return { label: b.textContent, top: Math.round(o.top), fits: t.left >= o.left && t.right <= o.right && b.scrollWidth <= b.clientWidth };
    }));
    assert.deepEqual(r.map((x) => x.label), ['Host', 'Play', 'Join', 'Watch']);
    assert.equal(new Set(r.map((x) => x.top)).size, 1, 'start buttons share one row at 320px');
    assert.ok(r.every((x) => x.fits), `labels fit at 320px: ${JSON.stringify(r)}`);
    await n.context().close(); }
  // Host: gets a code but takes no seat (spectator view, no pads/input)
  const hoster = await open({ width: 1280, height: 800 }, 'Hoster');
  await hoster.click('#host'); await hoster.waitForSelector('#overlay .code');
  const code = (await hoster.textContent('#overlay .code')).trim();
  assert.ok(!(await hoster.isVisible('#chat-input')) && !(await hoster.isVisible('#pads')), 'host holds no player seat');
  const host = await open({ width: 1280, height: 800 }, 'Ann'); await host.click('#goto-join'); await host.fill('#code', code); await host.click('#code-go');
  const bob = await open({ width: 1280, height: 800 }, 'Bob'); await bob.click('#goto-join'); await bob.fill('#code', code); await bob.click('#code-go');
  const phone = await open({ width: 390, height: 844 }, 'Cy'); await phone.click('#goto-join'); await phone.fill('#code', code); await phone.click('#code-go');
  const spec = await open({ width: 1280, height: 800 }, 'Spec'); await spec.click('#goto-watch'); await spec.fill('#code', code); await spec.click('#code-go');
  const all = [host, bob, phone, spec];
  for (const p of all) await p.waitForSelector('#chat-log .m, #chat-log .sys');
  await host.waitForTimeout(500);

  // layout: desktop chat on the right ~35%, fully inside the viewport, arena left, pads under arena
  for (const p of [host, bob, spec]) {
    const r = await p.evaluate(() => { const b = (s) => document.querySelector(s).getBoundingClientRect(); return { chat: b('#chat'), arena: b('#arena-wrap'), pads: b('#pads') }; });
    assert.ok(r.chat.width > 400 && r.chat.right <= 1280 && r.chat.x > 800, 'desktop chat on the right');
    assert.ok(r.arena.right <= r.chat.x + 1, 'arena left of chat');
    assert.ok(await p.isVisible('#chat-log'), 'chat log visible');
  }
  assert.ok(await host.isVisible('#chat-input') && await host.isVisible('#chat-hint'), 'input + hint visible');
  const split = await host.evaluate(() => { const b = (s) => document.querySelector(s).getBoundingClientRect(); return [b('#chat-log').height, b('#chat-input-area').height]; });
  assert.ok(Math.abs(split[0] - 2 * split[1]) <= 1, `chat log:input is exactly 2:1, got ${split}`);
  const seatNames = await host.evaluate(() => document.querySelector('#chat-log').innerText);
  assert.ok(/Player\d (joined|is back)/.test(seatNames) && !/\bP\d\b/.test(seatNames), 'player labels are PlayerN');
  assert.ok(!(await spec.isVisible('#chat-input')), 'spectator cannot type');
  const pr = await host.evaluate(() => { const a = document.querySelector('#arena-wrap').getBoundingClientRect(), p = document.querySelector('#pads').getBoundingClientRect(); return [a.bottom, p.top, p.bottom, innerHeight]; });
  assert.ok(pr[1] >= pr[0] - 1 && pr[2] <= pr[3], 'pads under arena, inside viewport');

  // phone: drawer peeks at the bottom, in the viewport
  const pk = await phone.evaluate(() => { const c = document.querySelector('#chat').getBoundingClientRect(), p = document.querySelector('#pads').getBoundingClientRect(); return [c.top, c.bottom, innerHeight, p.bottom]; });
  assert.ok(pk[0] < pk[2] && pk[1] <= pk[2] + 1 && pk[1] - pk[0] > 40 && pk[3] <= pk[0] + 1, `phone drawer peeks: ${pk}`);

  // delivery: desktop -> everyone, with the sender's name and badge
  const send = async (p, text) => { await p.fill('#chat-input', text); await p.press('#chat-input', 'Enter'); };
  await send(host, 'hello from ann');
  for (const p of all) await p.waitForFunction(() => document.querySelector('#chat-log').innerText.includes('hello from ann'));
  const ann = await bob.locator('#chat-log .m', { hasText: 'hello from ann' }).innerText();
  assert.match(ann, /Ann/);
  // phone peek shows the latest message; tap expands; phone can send
  assert.ok(await phone.locator('#chat-log .m', { hasText: 'hello from ann' }).isVisible(), 'phone peek shows latest message');
  await phone.tap('#chat'); await phone.waitForSelector('#chat-input', { state: 'visible' });
  const msplit = await phone.evaluate(() => { const b = (s) => document.querySelector(s).getBoundingClientRect(); return [b('#chat-log').height, b('#chat-input-area').height]; });
  assert.ok(Math.abs(msplit[0] - 2 * msplit[1]) <= 1, `mobile drawer log:input is 2:1, got ${msplit}`);
  await phone.screenshot({ path: `${shots}/phone-chat-open.png` });
  await send(phone, 'phone says hi');
  for (const p of [host, bob, spec]) await p.waitForFunction(() => document.querySelector('#chat-log').innerText.includes('phone says hi'));
  // collapse again
  await phone.tap('#chat-toggle'); await phone.waitForFunction(() => !document.body.classList.contains('chat-open'));
  // 280-char cap
  assert.equal(await host.getAttribute('#chat-input', 'maxlength'), '280');

  await host.screenshot({ path: `${shots}/desktop-lobby.png` });
  await phone.screenshot({ path: `${shots}/phone-lobby.png` });
  await spec.screenshot({ path: `${shots}/spectator.png` });
  // into play (3 seats are filled by Ann, Bob, Cy)
  const hosterSeesStart = hoster.waitForFunction(() => document.querySelector('#arena-state').textContent.includes('status playing'), null, { timeout: 20000 });
  await host.waitForFunction(() => document.body.dataset.view !== undefined && document.querySelector('#overlay.hidden'), null, { timeout: 15000 }).catch(() => {});
  await host.waitForTimeout(1500);
  await host.screenshot({ path: `${shots}/desktop-play.png` });
  await phone.screenshot({ path: `${shots}/phone-play.png` });
  await host.waitForFunction(() => document.querySelector('#arena-state').textContent.includes('status playing'), null, { timeout: 20000 });
  await hosterSeesStart;
  assert.ok(!(await hoster.isVisible('#pads')), 'host still seatless once the game starts');
  // a fresh Host sees no AI fill button; two more players join Solo's lobby and the game starts
  const h2 = await open({ width: 1280, height: 800 }, 'Hoster2'); await h2.click('#host'); await h2.waitForSelector('#overlay .code');
  assert.equal(await h2.locator('#overlay button', { hasText: 'AI' }).count(), 0, 'no AI fill button');
  const code2 = (await h2.textContent('#overlay .code')).trim();
  const solo = await open({ width: 1280, height: 800 }, 'Solo'); await solo.click('#goto-join'); await solo.fill('#code', code2); await solo.click('#code-go');
  await solo.waitForSelector('#chat-input');
  for (const n of ['Dee', 'Eve']) { const p = await open({ width: 1280, height: 800 }, n); await p.click('#goto-join'); await p.fill('#code', code2); await p.click('#code-go'); }
  await h2.waitForFunction(() => document.querySelector('#arena-state').textContent.includes('status playing'), null, { timeout: 25000 });
  // typing dots broadcast (snapshots carry them while playing)
  await bob.focus('#chat-input'); await bob.keyboard.type('typ');
  await host.waitForFunction(() => document.querySelector('#chat-typing').textContent.includes('…'));
  await host.screenshot({ path: `${shots}/desktop-typing.png` });
  await bob.fill('#chat-input', '');
  await send(bob, 'still here mid-round');
  await host.waitForFunction(() => document.querySelector('#chat-log').innerText.includes('mid-round'));
  // mobile Host/spectator: the expanded drawer scrolls and fits the viewport with a long chat history
  // server allows one chat per player per second, so three players send 17 each in parallel
  await Promise.all([host, bob, solo].map(async (p, k) => { for (let i = 0; i < 17; i++) { await send(p, `bulk ${k}-${i} with some padding text so that this line wraps on a phone`); await p.waitForTimeout(1100); } }));
  const mspec = await open({ width: 390, height: 844 }, 'MSpec'); await mspec.click('#goto-watch'); await mspec.fill('#code', code); await mspec.click('#code-go');
  await mspec.waitForFunction(() => document.querySelectorAll('#chat-log .m').length >= 40);
  await mspec.tap('#chat'); await mspec.waitForFunction(() => document.body.classList.contains('chat-open'));
  const sc = await mspec.evaluate(() => { const l = document.querySelector('#chat-log'), c = document.querySelector('#chat').getBoundingClientRect(); return { sh: l.scrollHeight, ch: l.clientHeight, top: c.top, bottom: c.bottom, vh: innerHeight }; });
  assert.ok(sc.sh > sc.ch && sc.top >= 0 && sc.bottom <= sc.vh + 1, `mobile spectator chat scrolls inside the viewport: ${JSON.stringify(sc)}`);
  console.log('e2e chat OK');
} catch (e) { await fail(e); }
await browser.close(); srv.kill();
