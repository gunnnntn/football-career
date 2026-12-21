// Playtest harness revamp gun-unslop 2026-12-22: create -> life -> hub -> match DOT.
// Usage: node playtest.mjs <outdir> <width> <height>
import { chromium } from '/home/hatch/workspace/makefun/.shot-tools/node_modules/playwright-core/index.mjs';
import { mkdirSync } from 'node:fs';
const out = process.argv[2] || 'before';
const W = +(process.argv[3] || 360), H = +(process.argv[4] || 800);
mkdirSync(out, { recursive: true });
const exe = '/home/hatch/.cache/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-linux64/chrome-headless-shell';
const browser = await chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: W, height: H } });
await page.addInitScript(() => { let s = 20261222; Math.random = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; }; });
const errors = [];
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', e => errors.push(String(e)));
const shot = n => page.screenshot({ path: `${out}/${n}-${W}.png` });
await page.goto('file:///home/hatch/workspace/makefun/football-career/index.html', { waitUntil: 'load', timeout: 120000 });
await page.waitForTimeout(1200);
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'load' });
await page.waitForTimeout(1200);
await shot('create');
await page.fill('#nameInp', 'Bima Uji').catch(() => {});
await page.click('#rollBtn');
await page.waitForTimeout(800);
let steps = 0;
for (let i = 0; i < 160; i++) {
  if (await page.locator('#keyMatchBtn:visible').count()) break;
  const hub = await page.locator('#screen-hub:not(.hidden)').count();
  if (hub) break;
  const choice = page.locator('#lifeChoices button:visible, #decisionChoices button:visible, #keyDecision button:visible, #btnAfterMatch:visible').first();
  if (await choice.count()) { await choice.click().catch(() => {}); steps++; await page.waitForTimeout(200); continue; }
  const next = page.locator('#lifeNext:visible');
  if (await next.count()) { await next.click().catch(() => {}); steps++; await page.waitForTimeout(200); continue; }
  const btn = page.locator('button:visible').filter({ hasText: /Lanjut|Mulai|Debut|Terima|Main|Tanda tangan/i }).first();
  if (await btn.count()) { await btn.click().catch(() => {}); steps++; await page.waitForTimeout(250); continue; }
  await page.waitForTimeout(400);
}
console.log('life steps', steps);
await page.waitForTimeout(600);
await shot('hub');
// scorebug + DOT match
await shot('match-entry');
await page.locator('#bottomNav button[data-nav="hub"]').click().catch(() => {});
await page.waitForTimeout(800);
console.log('keyMatchBtn count', await page.locator('#keyMatchBtn').count(),
  'hub hidden?', await page.locator('#screen-hub.hidden').count());
await shot('hub-screen');
if (await page.locator('#keyMatchBtn').count()) {
  await page.locator('#keyMatchBtn').scrollIntoViewIfNeeded().catch(() => {});
  await page.click('#keyMatchBtn').catch(e => console.log('keymatch fail', String(e).slice(0, 160)));
  for (let t = 0; t < 4; t++) {
    await page.waitForTimeout(3500);
    await shot('dot-' + t);
    const dec = page.locator('#dotChoices button:visible, .dotchoice:visible, #decisionBox button:visible').first();
    if (await dec.count()) await dec.click().catch(() => {});
  }
}
const bug = await page.evaluate(() => {
  const els = ['bugHome', 'bugAway', 'bugScore'];
  return els.map(id => { const e = document.getElementById(id); return e ? id + '=' + e.textContent + ' h=' + e.offsetHeight : id + '=none'; }).join(' | ');
});
console.log('scorebug:', bug);
console.log('errors:', errors.length, errors.slice(0, 5));
await browser.close();
