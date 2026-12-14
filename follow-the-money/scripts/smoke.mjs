// Boots `vite preview` against ./dist, drives the app in headless Chromium, and fails on any console error.
// Usage: npm run build && npm run smoke [-- --out <screenshot dir>]
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const outIdx = process.argv.indexOf('--out');
const outDir = outIdx > 0 ? process.argv[outIdx + 1] : 'screenshots';
mkdirSync(outDir, { recursive: true });
const PORT = 4173;
const URL = `http://127.0.0.1:${PORT}/`;

const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], { stdio: 'ignore' });
const cleanup = () => server.kill();
process.on('exit', cleanup);

async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(URL)).ok) return; } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('preview server did not start');
}

const errors = [];
const checks = [];
const check = (name, ok, detail = '') => { checks.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`); };

try {
  await waitForServer();
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));

  // Corrupt / stale localStorage must never blank the app (validated on load; falls back to defaults).
  await page.addInitScript(() => {
    try {
      localStorage.setItem('ftm.filterPresets.v1', JSON.stringify({ stale: { startups: { domainFitMin: 'high', statuses: 'x' }, investors: 5 }, broken: 7 }));
      localStorage.setItem('ftm.userCorrections.v1', '"garbage"');
      localStorage.setItem('ftm.customDomains.v1', '{"a":1}');
      localStorage.setItem('ftm.mergeIntents.v1', '[1,2,{"id":3}]');
      localStorage.setItem('ftm.library.v1', '{not json');
    } catch { /* ignore */ }
  });
  await page.goto(URL, { waitUntil: 'networkidle' });
  check('header shows product name and tagline', (await page.locator('h1').innerText()) === 'Follow the Money' && (await page.getByText('Trace the capital. Find the future.').count()) > 0);
  check('sample-data banner visible', (await page.getByText('Illustrative sample data.').count()) > 0);
  await page.waitForSelector('.network canvas');
  await page.waitForTimeout(1200);
  const stats = await page.locator('.stats').innerText();
  check('map renders investors/startups/links', /\d+\s*\n?investors/.test(stats) && !/^0\s*\n?investors/.test(stats), stats.replace(/\n/g, ' '));
  await page.screenshot({ path: `${outDir}/01-map.png` });

  // Domain switch
  await page.selectOption('select[aria-label="Domain"]', { label: 'Embodied AI' });
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${outDir}/02-embodied.png` });
  await page.selectOption('select[aria-label="Domain"]', { label: 'Agentic AI' });
  await page.waitForTimeout(600);

  // Search + select -> detail panel
  await page.fill('input[type=search]', 'capital');
  await page.locator('#search-results li:has(.shape-circle) button').first().click();
  await page.waitForSelector('.detail');
  check('search + select opens the investor detail panel', (await page.locator('.detail .entity-name').innerText()).toLowerCase().includes('capital'));
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${outDir}/03-investor.png` });
  await page.locator('.detail .deal-actions button', { hasText: /source/ }).first().click();
  check('sources list shows URL + retrieval date', (await page.locator('.detail .sources').first().innerText()).includes('retrieved'));

  // Comparison is cleared when the selection moves to a non-investor and back
  await page.selectOption('select[aria-label="Compare with another investor"]', { index: 1 });
  check('compare panel shows shared/unique portfolio', (await page.locator('.compare').count()) === 1);
  const invName = (await page.locator('.detail .entity-name').innerText()).trim();
  await page.fill('input[type=search]', 'a');
  await page.locator('#search-results li:has(.shape-square) button').first().click();
  await page.waitForSelector('.detail .shape-square');
  await page.fill('input[type=search]', invName);
  await page.locator('#search-results li:has(.shape-circle) button').first().click();
  await page.waitForSelector('.detail .shape-circle');
  check('comparison cleared after selecting a non-investor', (await page.locator('select[aria-label="Compare with another investor"]').inputValue()) === '' && (await page.locator('.compare').count()) === 0);

  // Stale preset from corrupt storage loads without breaking the app
  await page.locator('summary', { hasText: 'Saved filter presets' }).click();
  await page.selectOption('select[aria-label="Saved presets"]', 'stale');
  await page.getByRole('button', { name: 'Load', exact: true }).click();
  check('loading a corrupt stored preset falls back to defaults (app still renders)', (await page.locator('.stats .metric-value').first().innerText()) !== '' && (await page.locator('.network canvas').count()) > 0);
  await page.getByRole('button', { name: 'Reset to domain defaults' }).click();

  // Filters redraw instantly
  const before = await page.locator('.stats .metric-value').nth(1).innerText();
  await page.getByLabel('Domain fit ≥', { exact: false }).fill('0.95');
  const after = await page.locator('.stats .metric-value').nth(1).innerText();
  check('filters redraw instantly (startup count changes)', before !== after, `${before} → ${after}`);
  await page.getByRole('button', { name: 'Reset to domain defaults' }).click();

  // Table
  await page.getByRole('tab', { name: 'Table', exact: true }).first().click();
  const rows = await page.locator('tbody tr').count();
  check('table view has rows', rows > 5, `${rows} rows`);
  await page.getByRole('button', { name: /^Date/ }).click();
  check('table sorts (aria-sort descending after toggle)', (await page.locator('th[aria-sort="descending"]').count()) === 1);
  await page.screenshot({ path: `${outDir}/04-table.png` });

  // Simulated run
  await page.getByRole('tab', { name: 'Map', exact: true }).first().click();
  await page.getByLabel('Deep run').check();
  await page.getByRole('button', { name: 'Start run' }).click();
  await page.waitForSelector('text=simulated run – no live data');
  await page.waitForTimeout(3000);
  await page.screenshot({ path: `${outDir}/05-run-midway.png` });
  await page.waitForSelector('.agent-done >> nth=2', { timeout: 20000 });
  const merge = await page.locator('.agents + p').innerText();
  check('simulated run promotes new entities via merge', /[1-9]\d* new startup/.test(merge), merge.slice(0, 120));
  await page.waitForTimeout(1800);
  await page.screenshot({ path: `${outDir}/06-run-done.png` });

  // What changed
  await page.getByRole('switch', { name: /What changed/ }).check({ force: true });
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${outDir}/07-changes.png` });
  await page.getByRole('switch', { name: /What changed/ }).uncheck({ force: true });

  // Exports
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export CSV' }).click()]);
  check('CSV export downloads', dl.suggestedFilename().endsWith('.csv'));
  const [png] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export PNG' }).click()]);
  check('PNG export downloads', png.suggestedFilename().endsWith('.png'));

  // Tabs
  for (const t of ['Wiki', 'Library', 'Accounts']) {
    await page.getByRole('tab', { name: t, exact: true }).first().click();
    await page.waitForTimeout(250);
    await page.screenshot({ path: `${outDir}/08-${t.toLowerCase()}.png` });
  }
  check('accounts show route order', (await page.getByText('Browser session').count()) >= 4);

  // New domain draft
  await page.getByRole('tab', { name: 'Map', exact: true }).first().click();
  const domainSelect = page.locator('select[aria-label="Domain"]');
  await domainSelect.focus();
  await domainSelect.selectOption({ label: '+ New domain…' });
  await page.waitForSelector('.modal');
  const inModal = () => page.evaluate(() => !!document.activeElement?.closest('.modal'));
  let trapped = await inModal();
  for (let i = 0; i < 9; i++) { await page.keyboard.press('Tab'); trapped = trapped && (await inModal()); }
  for (let i = 0; i < 9; i++) { await page.keyboard.press('Shift+Tab'); trapped = trapped && (await inModal()); }
  check('new-domain dialog traps Tab focus', trapped);
  await page.keyboard.press('Escape');
  check('Escape closes the dialog and restores focus to the domain select', (await page.locator('.modal').count()) === 0 && (await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))) === 'Domain');
  await domainSelect.selectOption({ label: '+ New domain…' });
  await page.locator('.modal input[required]').fill('Space networks');
  await page.locator('.modal textarea').first().press('Escape');
  check('Escape works from any field inside the dialog', (await page.locator('.modal').count()) === 0);
  await domainSelect.selectOption({ label: '+ New domain…' });
  await page.locator('.modal input[required]').fill('Space networks');
  await page.getByRole('button', { name: 'Create draft' }).click();
  check('new domain creates a draft profile', (await page.getByText('Draft domain profile').count()) > 0);
  await page.screenshot({ path: `${outDir}/09-draft.png` });

  await browser.close();
} catch (e) {
  errors.push(`script: ${e instanceof Error ? e.message : String(e)}`);
} finally {
  cleanup();
}

check('no console errors / page errors', errors.length === 0, errors.join(' | '));
const failed = checks.filter((c) => !c.ok).length;
console.log(`\n${checks.length - failed}/${checks.length} checks passed`);
process.exit(failed ? 1 : 0);
