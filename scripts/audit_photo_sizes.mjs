import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium, webkit } from 'playwright';

const name = process.argv[2] || 'chromium';
const browser = await (name === 'webkit' ? webkit : chromium).launch({
  headless: true,
  ...(name === 'chromium' ? {
    args: ['--no-sandbox'],
    ...(process.env.CHROMIUM_EXECUTABLE ? { executablePath: process.env.CHROMIUM_EXECUTABLE } : {})
  } : {}),
});
const page = await browser.newPage({
  viewport: { width: 390, height: 844 }, hasTouch: true, acceptDownloads: true,
  isMobile: name === 'webkit',
});
const errors = [];
page.on('pageerror', error => errors.push(error.message));
const base = 'http://127.0.0.1:4173/jomon-pix/';
const upload = async (width, height) => {
  const png = await page.evaluate(({ width, height }) => {
    const c = document.createElement('canvas');
    c.width = width; c.height = height;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#164ea4'; ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = '#e83838'; ctx.fillRect(width / 4, height / 4, width / 2, height / 2);
    return c.toDataURL().split(',')[1];
  }, { width, height });
  await page.locator('input[accept="image/*"]').setInputFiles({
    name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64'),
  });
  return page.getByRole('dialog', { name: '写真を追加するサイズ' });
};
const inspect = async preview => {
  await preview.waitFor();
  return preview.evaluate(async img => {
    await img.decode();
    const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
    const ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0);
    const get = (x, y) => Array.from(ctx.getImageData(x, y, 1, 1).data);
    return { w: c.width, h: c.height, corner: get(5, 5),
      center: get(Math.floor(c.width / 2), Math.floor(c.height / 2)) };
  });
};
const readState = async () => page.evaluate(async () => {
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open('jomon-pix-projects-v1', 1);
    req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const req = db.transaction('work').objectStore('work').get('jomon-pix-work');
      req.onsuccess = () => resolve(req.result ? JSON.parse(req.result).state : null);
      req.onerror = () => reject(req.error);
    });
  } finally { db.close(); }
});
const waitSaved = async predicate => {
  for (let i = 0; i < 60; i++) {
    const state = await readState();
    if (state && predicate(state)) return state;
    await page.waitForTimeout(100);
  }
  throw Error('Expected saved state not reached');
};
const near = (a, b, tol = 3) => Math.abs(a - b) < tol;
const colorNear = (pixel, color) => pixel.slice(0, 3).every((v, i) => near(v, color[i], 6));

try {
  await page.goto(base);
  const baseline = await page.locator('.stage-card').boundingBox();
  let modal = await upload(2400, 1800);
  await modal.waitFor();
  assert.match(await modal.innerText(), /2400 × 1800 px/);
  await modal.screenshot({path: '/tmp/jomon-import-size-'+name+'.png'});
  await modal.getByRole('button', {name: 'キャンセル',exact:true}).click();
  const cancelled = await page.locator('.stage-card').boundingBox();
  assert(near(cancelled.width/cancelled.height, baseline.width/baseline.height, .01));
  modal = await upload(2400, 1800);
  await modal.getByRole('button', {name: /^写真に合わせる/}).click();
  const art = await waitSaved(s => s.canvasPreset === 'photo' && s.elements.length === 1);
  const photo = art.elements[0];
  assert.equal(photo.sourceWidth, 2400);
  assert.equal(photo.sourceHeight, 1800);
  assert(near(photo.width, art.canvasWidth) && near(photo.height, art.canvasHeight));
  assert(near(photo.x, 0) && near(photo.y, 0));
  assert(near(art.canvasWidth/art.canvasHeight, 4/3, .003));
  await page.getByRole('button', {name: '画像保存',exact:true}).click();
  const save = page.getByRole('dialog', {name: '画像保存'});
  const preview = save.getByAltText('完成画像');
  let p = await inspect(preview);
  assert.deepEqual([p.w, p.h], [2400,1800]);
  assert(colorNear(p.corner,[22,78,164]) && colorNear(p.center,[232,56,56]), JSON.stringify(p));
  const selectSize = async (label,w,h) => {
    const button = save.getByRole('button', { name: label });
    await button.click();
    await page.waitForFunction(({w,h}) => {
      const img=document.querySelector('img[alt="完成画像"]');
      return img?.complete && img.naturalWidth === w && img.naturalHeight === h;
    }, {w,h});
    assert.equal(await button.getAttribute('aria-pressed'), 'true');
    const pixels = await inspect(preview);
    assert.deepEqual([pixels.w,pixels.h],[w,h]);
    assert(colorNear(pixels.center,[232,56,56]),JSON.stringify(pixels));
  };
  await selectSize(/^9:16/,1080,1920);
  await selectSize(/^16:9/,1920,1080);
  await selectSize(/^正方形/,1080,1080);
  await save.screenshot({path: '/tmp/jomon-save-size-'+name+'.png'});
  const [download] = await Promise.all([
    page.waitForEvent('download'), save.getByRole('button',{name:'ファイルに保存', exact:true}).click(),
  ]);
  const data = fs.readFileSync(await download.path());
  assert.equal(data.readUInt32BE(16),1080);
  assert.equal(data.readUInt32BE(20),1080);
  await selectSize(/^元画像サイズ/,2400,1800);
  await save.getByRole('button',{name:'閉じる',exact:true}).click();
  assert.deepEqual(await readState(), art, 'Export sizing must not modify artwork');
  await page.reload();
  const reloaded = await waitSaved(s => s.canvasPreset === 'photo' && s.elements.length === 1);
  assert.deepEqual(reloaded.elements, art.elements);
  await page.getByRole('button',{name:'画像保存',exact:true}).click();
  assert.deepEqual(await inspect(save.getByAltText('完成画像')), p);
  await save.getByRole('button',{name:'閉じる',exact:true}).click();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button',{name:'✨ 新しく作る',exact:true}).click();
  await waitSaved(s => s.elements.length === 0);
  modal = await upload(800,1200);
  await modal.getByRole('button',{name:/^16:9/}).click();
  const fixed = await waitSaved(s => s.canvasPreset === '16:9' && s.elements.length === 1);
  assert.equal(fixed.canvasWidth,1600);
  assert.equal(fixed.canvasHeight,900);
  assert(near(fixed.elements[0].height,900));
  assert(near(fixed.elements[0].width,600));
  assert(near(fixed.elements[0].x,500));
  await page.getByRole('button',{name:'戻す',exact:true}).click();
  const undone = await waitSaved(s => s.elements.length === 0);
  assert.equal(undone.canvasPreset,'9:16');
} finally {
  await browser.close();
}
assert.deepEqual(errors, []);
console.log('Photo sizes: cancel, automatic fit, pixel-perfect dimensions, alternate PNG sizes, download and persistence: PASS');
