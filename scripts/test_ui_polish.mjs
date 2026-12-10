import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'], ...(process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : {}) });
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, reducedMotion: 'reduce' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('http://127.0.0.1:4173/jomon-pix/', { waitUntil: 'domcontentloaded' });
  const tools = page.locator('.bottom-tools .tab');
  await tools.first().waitFor();
  assert.equal(await tools.count(), 5);
  assert.equal(await page.locator('.bottom-tools .tab svg.ui-icon').count(), 5);
  assert.equal(await tools.first().evaluate(el => getComputedStyle(el).transitionDuration), '0s');
  const target = tools.first();
  const bounds = await target.boundingBox();
  assert(bounds, 'Toolbar button must be visible');
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await page.mouse.down();
  try {
    assert.equal(await target.evaluate(el => getComputedStyle(el).transform), 'none', 'Reduced motion must disable active scale');
  } finally { await page.mouse.up(); }
  assert.equal(await page.locator('.top .bar').evaluate(el => getComputedStyle(el).backdropFilter || getComputedStyle(el).webkitBackdropFilter || 'none'), 'none');
  await tools.last().click();
  assert.equal(await page.locator('.extra-tool-grid .tab svg.ui-icon').count(), 5);
  assert.equal(await tools.last().getAttribute('aria-expanded'), 'true');
  await tools.last().click();
  await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') });
  const result = await page.evaluate(async () => window.axe.run({ runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] } }));
  console.log(JSON.stringify({ violations: result.violations.map(v => ({ id: v.id, impact: v.impact, nodes: v.nodes.map(n => n.target) })) }, null, 2));
  assert(!result.violations.some(v => v.id === 'button-name' && v.nodes.some(n => n.target.some(s => /bottom-tools|top|icon-btn/.test(String(s))))), 'Toolbar button lacks accessible name');
  assert.deepEqual(errors, []);
  await context.close();
} finally { await browser.close(); }
