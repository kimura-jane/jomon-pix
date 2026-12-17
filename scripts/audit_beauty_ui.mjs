import fs from 'node:fs';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const report = {
  test: 'JOMON pix face-aware beauty',
  ts: new Date().toISOString(),
  checks: [],
  errors: [],
  outboundPostUrls: [],
};

const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
page.on('pageerror', (err) => report.errors.push('pageerror: ' + err.message));
page.on('request', (req) => {
  if (req.method() === 'POST' && !req.url().startsWith('http://127.0.0.1:4173')) {
    report.outboundPostUrls.push(req.url());
  }
});

const readWork = () => page.evaluate(async () => {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('jomon-pix-projects-v1', 1);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    const raw = await new Promise((resolve, reject) => {
      const tx = db.transaction('work', 'readonly');
      let stored;
      const request = tx.objectStore('work').get('jomon-pix-work');
      request.onsuccess = () => { stored = request.result; };
      tx.oncomplete = () => resolve(stored);
      tx.onerror = () => reject(tx.error);
    });
    return typeof raw === 'string' ? JSON.parse(raw).state : null;
  } finally {
    db.close();
  }
});
const waitWork = async (predicate, label) => {
  const deadline = Date.now() + 45000;
  while (Date.now() < deadline) {
    const state = await readWork();
    if (state && predicate(state)) return state;
    await page.waitForTimeout(250);
  }
  throw new Error('Saved work did not reach expected state: ' + label);
};

try {
  await page.goto('http://127.0.0.1:4173/jomon-pix/', { waitUntil: 'domcontentloaded' });
  await page.locator('input[type="file"][accept="image/*"]').first()
    .setInputFiles('/tmp/beauty-portrait.jpg');
  await page.getByRole('dialog', { name: '写真を追加するサイズ' }).getByRole('button', { name: /^現在のキャンバス/ }).click();
  await page.waitForTimeout(450);
  await page.locator('.bottom-tools button').filter({hasText:'加工'}).click();
  await page.locator('.extra-tool-grid button').filter({hasText:'ビューティー'}).click();
  await page.getByRole('slider', { name: '美肌' }).waitFor();
  await page.getByRole('status').filter({hasText:'顔を1人認識しました'}).waitFor({timeout:60000});
  assert.equal(await page.getByRole('group',{name:'ビューティーの加工対象'}).count(),0,'Single face does not need a face picker');
  assert.equal(await page.getByRole('slider').count(),1,'Beauty uses exactly one visible adjustment slider');
  assert.equal(await page.locator('.editor-panel.panel-normal').count(),1,'No panel expansion required to edit');
  const sliderBox=await page.getByRole('slider',{name:'美肌'}).boundingBox();
  const contentBox=await page.locator('.panel-content').boundingBox();
  assert(sliderBox&&contentBox&&sliderBox.y>=contentBox.y-1&&sliderBox.y+sliderBox.height<=contentBox.y+contentBox.height+1,'Default face slider fits without scrolling or expanding');
  report.checks.push('Beauty panel available with photo');
  await page.waitForTimeout(400);
  // Capture the actual Konva pixels before moving any slider, not merely
  // whether the slider's state or its status label changes.
  await page.evaluate(() => {
    const canvas = document.querySelector('.konvajs-content canvas');
    if (!(canvas instanceof HTMLCanvasElement)) throw Error('Konva canvas missing');
    window.__beautyBaseline = {
      width: canvas.width,
      height: canvas.height,
      pixels: canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data,
    };
  });

  const smooth = page.getByRole('slider', { name: '美肌' });
  await smooth.focus();
  await page.keyboard.press('End');
  assert.equal(await smooth.inputValue(), '100');
  await page.locator('[data-beauty-state="ready"]').waitFor({ timeout: 60000 });
  assert.equal(await page.getByText(/顔の加工を表示しています。/).count(), 0,
    'Successful processing must not display redundant text');
  report.checks.push('Local face landmarker recognized real portrait without noisy success banner');
  await page.waitForTimeout(250);
  const visualDelta = await page.evaluate(() => {
    const canvas = document.querySelector('.konvajs-content canvas');
    const prev = window.__beautyBaseline;
    if (!(canvas instanceof HTMLCanvasElement) || canvas.width !== prev.width || canvas.height !== prev.height) {
      throw Error('Canvas dimensions changed during comparison');
    }
    const now = canvas.getContext('2d').getImageData(0, 0, prev.width, prev.height).data;
    let changedPixels = 0;
    let totalDifference = 0;
    for (let i = 0; i < now.length; i += 4) {
      const d = Math.abs(now[i] - prev.pixels[i]) +
        Math.abs(now[i + 1] - prev.pixels[i + 1]) +
        Math.abs(now[i + 2] - prev.pixels[i + 2]);
      if (d > 24) changedPixels++;
      totalDifference += d;
    }
    return { changedPixels, totalDifference, width: canvas.width, height: canvas.height };
  });
  report.visualDelta = visualDelta;
  assert(visualDelta.changedPixels > 200, 'Beauty did not visibly change the canvas pixels');
  report.checks.push('Verified canvas pixels changed, not just the slider state');

  const diffFromOriginal = async () => page.evaluate(() => {
    const canvas = document.querySelector('.konvajs-content canvas');
    const prev = window.__beautyBaseline;
    if (!(canvas instanceof HTMLCanvasElement)) throw Error('Konva canvas is missing');
    const now = canvas.getContext('2d').getImageData(0, 0, prev.width, prev.height).data;
    let changed = 0;
    for (let i = 0; i < now.length; i += 4) {
      if (Math.abs(now[i] - prev.pixels[i]) +
        Math.abs(now[i + 1] - prev.pixels[i + 1]) +
        Math.abs(now[i + 2] - prev.pixels[i + 2]) > 24) changed++;
    }
    return changed;
  });
  const compare = page.locator('button').filter({
    hasText: /長押しで比較|加工前を表示中/,
  });
  await compare.dispatchEvent('pointerdown', { pointerType: 'touch' });
  await page.waitForTimeout(200);
  assert.equal(await compare.getAttribute('aria-pressed'), 'true');
  const beforePixels = await diffFromOriginal();
  assert(beforePixels < visualDelta.changedPixels * 0.3,
    'Press-to-compare did not restore the original image');
  await compare.dispatchEvent('pointerup', { pointerType: 'touch' });
  await page.waitForTimeout(200);
  assert.equal(await compare.getAttribute('aria-pressed'), 'false');
  const afterPixels = await diffFromOriginal();
  assert(afterPixels > visualDelta.changedPixels * 0.5,
    'Releasing comparison did not restore the processed image');
  report.checks.push('Press-and-hold before/after comparison toggles original pixels');
  report.compareDelta = { beforePixels, afterPixels };
  // Measure real displayed canvas during the debounce and processing window.
  // The old preview implementation reverted to the unedited source here.
  fs.mkdirSync('docs/audit/beauty-visuals',{recursive:true});
  await page.screenshot({path:'docs/audit/beauty-visuals/before-adjustment.png'});
  await page.evaluate(() => {
    const stats={frames:0,reverted:0,minChanged:Infinity,start:performance.now(),firstProcessing:null,readyMs:null,active:true};
    window.__beautyFlicker=stats;
    const observe=()=>{
      if(!stats.active)return;
      const node=document.querySelector('[data-beauty-state]');
      if(node?.getAttribute('data-beauty-state')==='processing'){
        if(stats.firstProcessing===null)stats.firstProcessing=performance.now();
        const c=document.querySelector('.konvajs-content canvas'),prev=window.__beautyBaseline;
        if(c instanceof HTMLCanvasElement&&c.width===prev.width&&c.height===prev.height){
          const data=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
          let changed=0;
          for(let i=0;i<data.length;i+=4){
            if(Math.abs(data[i]-prev.pixels[i])+Math.abs(data[i+1]-prev.pixels[i+1])+Math.abs(data[i+2]-prev.pixels[i+2])>24)changed++;
          }
          stats.frames++;stats.minChanged=Math.min(stats.minChanged,changed);
          if(changed<prev.width*prev.height*.001)stats.reverted++;
        }
      }else if(stats.firstProcessing!==null&&node?.getAttribute('data-beauty-state')==='ready'){
        stats.readyMs=performance.now()-stats.firstProcessing;stats.active=false;return;
      }
      requestAnimationFrame(observe);
    };requestAnimationFrame(observe);
  });

  const state = await waitWork(
    (work) => work.elements.some((el) => el.type === 'image' && el.beauty?.smooth === 100),
    'beauty smooth saved in IndexedDB',
  );
  assert.equal(state.elements.find((e) => e.type === 'image').beauty.smooth, 100);
  report.checks.push('Settings persist without replacing source image');

  await page.getByRole('group', { name: '調整項目' }).getByRole('button', { name: '小顔', exact: true }).click();

  await page.getByRole('slider', { name: '小顔', exact: true }).focus();
  await page.keyboard.press('End');
  await page.locator('[data-beauty-state="ready"]').waitFor({ timeout: 45000 });
  await page.waitForFunction(()=>window.__beautyFlicker?.active===false,{timeout:45000});
  report.previewContinuity=await page.evaluate(()=>window.__beautyFlicker);
  assert(report.previewContinuity.frames>0,'No pending frames measured');
  assert.equal(report.previewContinuity.reverted,0,'Preview returned to the original during adjustment');
  assert(report.previewContinuity.minChanged>visualDelta.changedPixels*.5,'Previous edit was not preserved during recalculation');
  await page.screenshot({path:'docs/audit/beauty-visuals/after-adjustment.png'});
  const state2 = await waitWork(
    (work) => work.elements.some((el) => el.type === 'image' && el.beauty?.slim === 100),
    'beauty slim saved in IndexedDB',
  );
  assert.equal(state2.elements.find((e) => e.type === 'image').beauty.slim, 100);
  report.checks.push('Jaw narrowing preview and persisted value');

  await page.getByRole('group', { name: '調整項目' }).getByRole('button', { name: '目の大きさ', exact: true }).click();

  await page.getByRole('slider', { name: '目の大きさ', exact: true }).focus();
  await page.keyboard.press('End');
  await page.locator('[data-beauty-state="ready"]').waitFor({ timeout: 45000 });
  report.checks.push('Eye enlargement preview');

  await page.locator('.beauty-compare-bar').getByRole('button', {name:'メイク',exact:true}).click();
  await page.getByRole('group', { name: '調整項目' }).getByRole('button', { name: 'リップ', exact: true }).click();
  await page.getByRole('slider', { name: 'リップ', exact: true }).focus();
  await page.keyboard.press('End');
  await page.locator('[data-beauty-state="ready"]').waitFor({ timeout: 45000 });
  report.checks.push('Makeup preview');

  await page.getByRole('button', { name: '画像保存', exact: true }).click();
  await page.getByRole('heading', { name: '画像保存' })
    .waitFor({ timeout: 40000 });
  await page.waitForFunction(() => {
    const image = document.querySelector('img[alt="完成画像"]');
    return image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0;
  }, { timeout: 20000 });
  const dimensions = await page.locator('img[alt="完成画像"]').evaluate((img) =>
    ({ width: img.naturalWidth, height: img.naturalHeight }));
  assert(dimensions.width >= 600 && dimensions.height >= 600);
  report.checks.push('PNG export with face effects');

  await page.getByRole('button', { name: '閉じる', exact: true }).click();
  await page.getByRole('button', { name: '全員の補正をリセット' }).click();
  const state3 = await waitWork(
    (work) => work.elements.some((el) => el.type === 'image' && !el.beauty),
    'beauty reset saved in IndexedDB',
  );
  assert(!state3.elements.find((e) => e.type === 'image').beauty);
  report.checks.push('Non-destructive beauty reset');

  // Emulate a two-person photo with the public test portrait mirrored side
  // by side; no private photo is checked into the repository.
  const portrait64 = fs.readFileSync('/tmp/beauty-portrait.jpg').toString('base64');
  const twoFaceDataUrl = await page.evaluate(async (base64) => {
    const portrait = new Image();
    portrait.src = 'data:image/jpeg;base64,' + base64;
    await portrait.decode();
    const canvas = document.createElement('canvas');
    canvas.width = portrait.naturalWidth * 2;
    canvas.height = portrait.naturalHeight;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(portrait, 0, 0);
    ctx.drawImage(portrait, portrait.naturalWidth, 0);
    return canvas.toDataURL('image/png');
  }, portrait64);
  await page.locator('.bar button.tab').filter({hasText:'ホーム'}).click();
  await page.locator('input[type="file"][accept="image/*"]').first().setInputFiles({
    name: 'two-person-portrait.png',
    mimeType: 'image/png',
    buffer: Buffer.from(twoFaceDataUrl.split(',')[1], 'base64'),
  });
  await page.getByRole('dialog', { name: '写真を追加するサイズ' }).getByRole('button', { name: /^現在のキャンバス/ }).click();
  await page.waitForTimeout(350);
  await page.locator('.bottom-tools button').filter({hasText:'加工'}).click();
  await page.locator('.extra-tool-grid button').filter({hasText:'ビューティー'}).click();
  await page.getByRole('group', { name: '調整項目' }).getByRole('button', { name: '小顔', exact: true }).click();
  await page.getByRole('slider', { name: '小顔', exact: true }).focus();
  await page.keyboard.press('End');
  await page.getByRole('status').filter({ hasText: '顔を2人認識しました' })
    .waitFor({ timeout: 60000 });
  await page.locator('[data-beauty-state="ready"]').waitFor({ timeout: 60000 });
  report.checks.push('Two visible people both detected and processed');

  // Group-photo regression: faces occupy a much smaller portion of a wide
  // image, similar to two people standing in a room (not a pair of selfies).
  const groupImage = await page.evaluate(async (base64) => {
    const portrait = new Image();
    portrait.src = 'data:image/jpeg;base64,' + base64;
    await portrait.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 1400;
    canvas.height = 950;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#d2d1cf';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const ratio = Math.min(430 / portrait.naturalWidth, 650 / portrait.naturalHeight);
    const width = portrait.naturalWidth * ratio;
    const height = portrait.naturalHeight * ratio;
    ctx.drawImage(portrait, 130, 130, width, height);
    ctx.drawImage(portrait, 790, 130, width, height);
    return canvas.toDataURL('image/png');
  }, portrait64);
  await page.locator('.bar button.tab').filter({hasText:'ホーム'}).click();
  await page.locator('input[type="file"][accept="image/*"]').first().setInputFiles({
    name: 'small-faces-in-wide-photo.png',
    mimeType: 'image/png',
    buffer: Buffer.from(groupImage.split(',')[1], 'base64'),
  });
  await page.getByRole('dialog', { name: '写真を追加するサイズ' }).getByRole('button', { name: /^現在のキャンバス/ }).click();
  await page.locator('.bottom-tools button').filter({hasText:'加工'}).click();
  await page.locator('.extra-tool-grid button').filter({hasText:'ビューティー'}).click();
  await page.getByRole('group', { name: '調整項目' }).getByRole('button', { name: '美肌', exact: true }).click();
  await page.getByRole('slider', { name: '美肌', exact: true }).focus();
  await page.keyboard.press('End');
  await page.getByRole('status').filter({ hasText: '顔を2人認識しました' })
    .waitFor({ timeout: 60000 });
  await page.locator('[data-beauty-state="ready"]').waitFor({ timeout: 60000 });
  report.checks.push('Detected two smaller faces within a wide group photograph');

  assert.equal(report.outboundPostUrls.length, 0, 'Image pixels must never be sent to a network service');
  assert.equal(report.errors.length, 0, report.errors.join('\n'));
  report.status = 'success';
} catch (error) {
  report.status = 'failure';
  report.errors.push(error.stack ?? String(error));
  throw error;
} finally {
  fs.mkdirSync('docs/audit', { recursive: true });
  fs.writeFileSync('docs/audit/beauty-smoke-results.json', JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
  await browser.close();
}
