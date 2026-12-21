import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import { chromium, webkit } from 'playwright';

const base = process.env.JOMON_TEST_URL ?? 'http://127.0.0.1:4173/jomon-pix/';
const kind = process.env.JOMON_BROWSER;
const engine = kind === 'webkit' ? webkit : chromium;
const browser = await engine.launch(kind === 'system-chrome'
  ? { headless: true, channel: 'chrome', args: ['--no-sandbox'] }
  : { headless: true, args: engine === chromium ? ['--no-sandbox'] : [] });

try {
  const page = await browser.newPage({ viewport: { width: 393, height: 852 } });
  const uncaught = [];
  await page.addInitScript(() => Object.defineProperty(navigator,'canShare',{value:()=>false,configurable:true}));
  const messages=[];
  page.on('dialog',d=>{messages.push(d.message());void d.accept();});
  page.on('pageerror', (error) => uncaught.push(error.message));

  await page.goto(base, { waitUntil: 'domcontentloaded' });
  await page.locator('.lang-switch').waitFor({ state: 'visible', timeout: 30000 });
  const imageTab = page.locator('.bar button.tab').filter({ hasText: 'ホーム' });
  await imageTab.click();
  assert.equal(await imageTab.count(), 1, 'Image tab should be named Home');
  assert.equal(await page.locator('.bar [aria-label="戻す"]').count(), 1, 'Undo remains available');
  assert.equal(await page.locator('.bar [aria-label="やり直す"]').count(), 0, 'Redo control removed');

  // Run the actual renderer independently of browser filter support.
  const renderer=ts.transpileModule(fs.readFileSync('src/lib/mosaicEffects.ts','utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.ESNext}}).outputText;
  const blurResults=await page.evaluate(async js=>{
    const {drawMosaicEffect,mosaicTileSize}=await import('data:text/javascript;base64,'+btoa(unescape(encodeURIComponent(js))));
    const canvas=(w,h)=>{const c=document.createElement('canvas');c.width=w;c.height=h;return c;};
    const contrast=(data,w,h)=>{
      let sum=0,n=0;
      for(let y=0;y<h;y++)for(let x=1;x<w;x++){
        const i=(y*w+x)*4;
        sum+=Math.abs(data[i]-data[i-4]);n++;
      }
      return sum/n;
    };
    const results=[];
    for(const [w,h] of [[320,240],[1400,1000],[4000,1000]]){
      const original=canvas(w,h),ctx=original.getContext('2d');
      for(let x=0;x<w;x+=2){ctx.fillStyle=x%4===0?'#000':'#fff';ctx.fillRect(x,0,2,h);}
      const before=contrast(ctx.getImageData(0,0,w,h).data,w,h);
      for(const strength of [8,60]){
        const output=canvas(w,h),out=output.getContext('2d');
        // Accessing filter here would throw, regardless of browser support.
        Object.defineProperty(out,'filter',{get(){throw Error('filter read');},set(){throw Error('filter write');}});
        drawMosaicEffect(out,original,w,h,mosaicTileSize(w,h,strength),'blur');
        const data=out.getImageData(0,0,w,h).data;
        let transparent=0;
        for(let i=3;i<data.length;i+=4)if(data[i]!==255)transparent++;
        results.push({w,h,strength,ratio:contrast(data,w,h)/before,transparent});
      }
    }
    // Exercise the HTMLImageElement path used by actual photos as well as
    // CanvasImageSource fixtures, including a genuinely transparent PNG.
    const transparent=canvas(321,241),tc=transparent.getContext('2d');
    tc.fillStyle='#cc7744';tc.fillRect(0,0,160,241);
    const image=new Image();image.src=transparent.toDataURL('image/png');await image.decode();
    const output=canvas(321,241),out=output.getContext('2d');
    drawMosaicEffect(out,image,321,241,mosaicTileSize(321,241,60),'blur');
    const alpha=(x,y)=>out.getImageData(x,y,1,1).data[3];
    return {results,alpha:[alpha(0,0),alpha(40,120),alpha(320,240),alpha(280,120)]};
  },renderer);
  assert.deepEqual(blurResults.alpha,[255,255,0,0],'True transparency must be preserved while opaque edges stay opaque');
  for(const r of blurResults.results){
    assert(r.ratio<.25,'Portable blur must suppress high-frequency contrast: '+JSON.stringify(r));
    assert.equal(r.transparent,0,'Opaque photo must remain opaque, including edges: '+JSON.stringify(r));
  }
  console.log('Portable blur (filter unavailable), 3 resolutions, 2 strengths:',JSON.stringify(blurResults));

  const photo = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 220;
    canvas.height = 180;
    const ctx = canvas.getContext('2d');
    const gradient = ctx.createLinearGradient(0, 0, 220, 180);
    gradient.addColorStop(0, '#db306a');
    gradient.addColorStop(.5, '#50be86');
    gradient.addColorStop(1, '#2631c7');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 220, 180);
    ctx.fillStyle = '#f5c220';
    ctx.fillRect(25, 28, 80, 75);
    ctx.fillStyle = '#1a1757';
    ctx.fillRect(130, 80, 64, 80);
    return canvas.toDataURL('image/png');
  });
  await page.locator('input[type="file"][accept="image/*"]').setInputFiles({
    name: 'mosaic-test.png',
    mimeType: 'image/png',
    buffer: Buffer.from(photo.split(',')[1], 'base64'),
  });
  await page.getByRole('dialog', { name: '写真を追加するサイズ' }).getByRole('button', { name: /^現在のキャンバス/ }).click();

  await page.locator('.bottom-tools .tab').filter({ hasText: 'モザイク' }).click();
  const modes = page.locator('.panel .seg button');
  for (const label of ['範囲指定', 'ブラシ', '写真全体', '背景だけ']) {
    assert.equal(await modes.filter({ hasText: label }).count(), 1, label + ' range mode remains');
  }

  await modes.filter({ hasText: '写真全体' }).click();
  await page.getByRole('button', { name: '全体にモザイク' }).click();
  const dialog = page.getByRole('dialog', { name: 'モザイク加工' });
  await dialog.waitFor();
  const styles = dialog.locator('.mosaic-style');
  assert.equal(await styles.count(), 8, 'Eight styles available');

  const expected = ['標準モザイク', 'ぼかし', 'ドット', '六角形',
    '三角形', '黒塗り', 'ハート', 'ブラシ風'];
  const distinct = new Set();
  const image = dialog.locator('img[alt="モザイク対象の写真"]');
  await dialog.getByRole('button', { name: '範囲指定' }).click();
  await image.waitFor();
  await image.evaluate(el => el.decode());
  const storedOriginal = await image.getAttribute('src');
  const originalBox = await image.boundingBox();
  await dialog.getByRole('button',{name:'拡大',exact:true}).click();
  const zoomedBox = await image.boundingBox();
  assert(zoomedBox && originalBox && zoomedBox.width > originalBox.width * 1.4, 'Mosaic zoom enlarges the image');
  // Draw a small mask in the visible part of the zoomed image, then undo it.
  const visible = await dialog.locator('img[alt="モザイク対象の写真"]').evaluate(el=>{
    const r=el.getBoundingClientRect(), frame=el.parentElement.parentElement.getBoundingClientRect();
    return {x:Math.max(r.x,frame.x),y:Math.max(r.y,frame.y),
      right:Math.min(r.right,frame.right),bottom:Math.min(r.bottom,frame.bottom)};
  });
  await page.mouse.move(visible.x+15,visible.y+15);
  await page.mouse.down();
  await page.mouse.move(visible.x+45,visible.y+45,{steps:5});
  await page.mouse.up();
  await dialog.locator('svg rect[stroke-dasharray]').waitFor();
  await dialog.getByRole('button',{name:'戻す',exact:true}).click();
  assert.equal(await dialog.locator('svg rect[stroke-dasharray]').count(),0,'Undo removes the zoomed mask');
  await dialog.getByRole('button',{name:'全体表示',exact:true}).click();
  await dialog.getByRole('button', { name: '写真全体' }).click();
  let oldPreview = null;

  for (let i = 0; i < expected.length; i++) {
    await styles.nth(i).click();
    await page.waitForFunction((previous) => {
      const img = document.querySelector('img[alt="モザイク対象の写真"]');
      const current = img?.getAttribute('src');
      return current?.startsWith('data:image/jpeg') && current !== previous;
    }, oldPreview, { timeout: 15000 });
    const preview = await image.getAttribute('src');
    assert.ok(preview?.startsWith('data:image/jpeg'), 'Effect preview must be rendered');
    distinct.add(preview);
    oldPreview = preview;
    assert.equal(await styles.nth(i).getAttribute('aria-pressed'), 'true');
  }
  // Every effect needs to look different on a real photo.
  assert.ok(distinct.size >= 6, 'At least six visually distinct rendered preview variants');

  // Solid black is fully opaque, and Undo must recover the original source.
  await styles.nth(5).click();
  await dialog.getByRole('button', { name: 'モザイクを適用' }).click();
  await dialog.waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: '全体にモザイク' }).click();
  const result = await page.locator('img[alt="モザイク対象の写真"]').getAttribute('src');
  const pixel = await page.evaluate(async (src) => {
    const img = new Image();
    img.src = src;
    await img.decode();
    const sample = document.createElement('canvas');
    sample.width = 1;
    sample.height = 1;
    const ctx = sample.getContext('2d');
    ctx.drawImage(img, 0, 0, 1, 1);
    return Array.from(ctx.getImageData(0, 0, 1, 1).data);
  }, result);
  assert.deepEqual(pixel, [0, 0, 0, 255], 'Black mosaic must actually replace photo pixels');
  await page.getByRole('button', { name: 'キャンセル' }).click();
  await page.locator('.bar [aria-label="戻す"]').click();
  // Undo updates the editor store synchronously, but React redraws the
  // thumbnail/modal asynchronously. Wait for the source image to settle
  // rather than reading a stale preview during the transition.
  await page.getByRole('button', { name: '全体にモザイク' }).click();
  await page.getByRole('dialog', { name: 'モザイク加工' }).getByRole('button', { name: '範囲指定' }).click();
  await page.waitForFunction((originalSrc) => {
    const img = document.querySelector('img[alt="モザイク対象の写真"]');
    return img?.getAttribute('src') === originalSrc;
  }, storedOriginal, { timeout: 12000 });
  const reverted = await page.locator('img[alt="モザイク対象の写真"]').getAttribute('src');
  assert.equal(reverted, storedOriginal, 'Undo must restore the stored original photo');
  await page.getByRole('button', { name: 'キャンセル' }).click();

  // Persist an editable rectangle, add a second operation, reload, and
  // re-edit/undo just the last operation without undoing other project edits.
  const readPhoto = async () => page.evaluate(async () => {
    const db = await new Promise((resolve,reject) => {
      const req=indexedDB.open('jomon-pix-projects-v1',1);
      req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
    });
    try {
      const raw=await new Promise((resolve,reject)=>{
        const req=db.transaction('work','readonly').objectStore('work').get('jomon-pix-work');
        req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
      });
      return typeof raw==='string'?JSON.parse(raw).state.elements.find(e=>e.type==='image'):null;
    } finally { db.close(); }
  });
  const waitPhoto = async (predicate,label) => {
    const end=Date.now()+30000;
    while(Date.now()<end){
      const p=await readPhoto();
      if(p&&predicate(p))return p;
      await page.waitForTimeout(150);
    }
    throw Error('Mosaic saved state did not reach: '+label);
  };
  await page.getByRole('button',{name:'全体にモザイク'}).click();
  await dialog.getByRole('button',{name:'範囲指定',exact:true}).click();
  await styles.nth(5).click();
  await image.waitFor();
  await image.evaluate(el=>el.decode());
  const box=await image.boundingBox();assert(box);
  await page.mouse.move(box.x+box.width*.18,box.y+box.height*.2);
  await page.mouse.down();await page.mouse.move(box.x+box.width*.45,box.y+box.height*.48,{steps:5});await page.mouse.up();
  await dialog.locator('svg rect[stroke-dasharray]').waitFor();
  await dialog.getByRole('button',{name:'全解除',exact:true}).click();
  assert.equal(await dialog.locator('svg rect[stroke-dasharray]').count(),0);
  await dialog.getByRole('button',{name:'戻す',exact:true}).click();
  await dialog.locator('svg rect[stroke-dasharray]').waitFor();
  await dialog.getByRole('button',{name:'モザイクを適用',exact:true}).click();
  await dialog.waitFor({state:'hidden'});
  const first=await waitPhoto(p=>p.mosaicEdit?.steps.length===1,'first rectangle');
  assert.equal(first.mosaicEdit.baseSrc,storedOriginal);
  assert.equal(first.mosaicEdit.steps[0].mode,'rectangle');
  assert.notEqual(first.src,storedOriginal);
  await page.getByRole('button',{name:'全体にモザイク'}).click();
  await styles.nth(5).click();
  await dialog.getByRole('button',{name:'モザイクを適用',exact:true}).click();
  await dialog.waitFor({state:'hidden'});
  const second=await waitPhoto(p=>p.mosaicEdit?.steps.length===2,'second mosaic');
  assert.equal(second.mosaicEdit.steps[1].mode,'all');
  // Save the real flattened PNG: no editable source payload, and black
  // coverage at the centre of the photo, not merely a UI-state assertion.
  await page.getByRole('button',{name:'画像保存',exact:true}).click();
  const saveDialog=page.getByRole('dialog',{name:'画像保存'});
  const preview=saveDialog.locator('img[alt="完成画像"]');
  await preview.waitFor();
  const pngCheck=await preview.evaluate(async (img,photo)=>{
    await img.decode();
    const bytes=new Uint8Array(await (await fetch(img.src)).arrayBuffer());
    const chunks=[];
    const view=new DataView(bytes.buffer);
    for(let offset=8;offset+12<=bytes.length;){
      const size=view.getUint32(offset);
      const name=String.fromCharCode(...bytes.slice(offset+4,offset+8));
      chunks.push(name);offset+=size+12;
      if(name==='IEND')break;
    }
    const canvas=document.createElement('canvas');canvas.width=img.naturalWidth;canvas.height=img.naturalHeight;
    const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0);
    // The app's default new project is a 900 x 1600 canvas.
    const x=Math.round((photo.x+photo.width*photo.scaleX/2)*canvas.width/900);
    const y=Math.round((photo.y+photo.height*photo.scaleY/2)*canvas.height/1600);
    return {chunks,pixel:Array.from(ctx.getImageData(x,y,1,1).data)};
  },second);
  assert.deepEqual(pngCheck.pixel,[0,0,0,255],'Exported PNG must contain the blacked-out photo');
  assert(!pngCheck.chunks.some(name=>['tEXt','zTXt','iTXt','eXIf'].includes(name)),'PNG must not carry editable photo metadata');
  await saveDialog.getByRole('button',{name:'閉じる',exact:true}).click();
  await page.getByRole('button',{name:'作品のバックアップと復元'}).click();
  const pending=page.waitForEvent('download',{timeout:30000});
  await page.getByRole('button',{name:'作品をバックアップ',exact:true}).click();
  const download=await pending;
  const backup=JSON.parse(fs.readFileSync(await download.path(),'utf8'));
  assert.deepEqual(backup.artwork.elements.find(e=>e.type==='image').mosaicEdit,second.mosaicEdit,'JSON preserves editable mosaic');
  assert(messages.some(msg=>msg.includes('他人に共有するとモザイクを解除できます')),'Full backup must warn about original photo');
  const flatPending=page.waitForEvent('download',{timeout:30000});
  await page.getByRole('button',{name:'モザイク再編集情報なしで保存',exact:true}).click();
  const flat=JSON.parse(fs.readFileSync(await (await flatPending).path(),'utf8'));
  const flatPhoto=flat.artwork.elements.find(e=>e.type==='image');
  assert.equal(flatPhoto.src,second.src);
  assert(!('mosaicEdit' in flatPhoto));
  assert(!JSON.stringify(flat).includes(storedOriginal),'Flattened backup must omit the mosaic original');
  // Import invalid recipes while keeping the current valid work intact.
  for(const mutate of [
    edit=>{edit.steps[0].region.start.x=-1;},
    edit=>{edit.steps=Array(13).fill(edit.steps[0]);},
    edit=>{edit.baseSrc='https://example.invalid/photo.png';},
    edit=>{edit.baseSrc='data:image/png;base64,AAAA';},
  ]){
    const invalid=JSON.parse(JSON.stringify(backup));
    mutate(invalid.artwork.elements.find(e=>e.type==='image').mosaicEdit);
    const n=messages.length;
    await page.locator('input[accept=".json,application/json"]').setInputFiles({name:'invalid-mosaic.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(invalid))});
    await page.waitForFunction(()=>!document.querySelector('.modal button:disabled'));
    assert(messages.slice(n).some(msg=>msg.includes('形式またはサイズが正しくありません')),'Invalid mosaic metadata must be rejected');
    assert.equal((await readPhoto()).src,second.src);
  }
  await page.locator('input[accept=".json,application/json"]').setInputFiles({name:'mosaic.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(backup))});
  await page.waitForFunction(()=>!document.querySelector('input[accept=".json,application/json"]'));
  await page.reload({waitUntil:'domcontentloaded'});
  await page.locator('.bottom-tools .tab').filter({hasText:'モザイク'}).click();
  const applied=page.getByRole('group',{name:'適用済みモザイク'});
  await applied.getByRole('button',{name:'再編集',exact:true}).click();
  await dialog.waitFor();
  await image.waitFor();
  assert.equal(await styles.nth(5).getAttribute('aria-pressed'),'true');
  await styles.nth(0).click();
  await dialog.getByRole('button',{name:'モザイクを適用',exact:true}).click();
  await dialog.waitFor({state:'hidden'});
  const changed=await waitPhoto(p=>p.mosaicEdit?.steps.length===2&&p.mosaicEdit.steps[1].effect==='pixel','re-edited last step');
  assert.deepEqual(changed.mosaicEdit.steps[0],first.mosaicEdit.steps[0]);
  assert.notEqual(changed.src,second.src);
  await applied.getByRole('button',{name:'モザイクを戻す',exact:true}).click();
  const undone=await waitPhoto(p=>p.mosaicEdit?.steps.length===1,'mosaic-only undo');
  assert.equal(undone.src,first.src,'Replayed rectangle must match the original applied bitmap');
  await applied.getByRole('button',{name:'この写真のモザイクを全部解除',exact:true}).click();
  const cleared=await waitPhoto(p=>!p.mosaicEdit&&p.src===storedOriginal,'clear all');
  for(const key of ['id','x','y','width','height','rotation','scaleX','scaleY','filter','drawings','beauty','makeupStyle']){
    assert.deepEqual(cleared[key],first[key],'Mosaic-only editing must preserve '+key);
  }
  await page.locator('.bar [aria-label="戻す"]').click();
  await waitPhoto(p=>p.mosaicEdit?.steps.length===1&&p.src===first.src,'global undo after clear all');
  await applied.getByRole('button',{name:'この写真のモザイクを全部解除',exact:true}).click();
  await waitPhoto(p=>!p.mosaicEdit&&p.src===storedOriginal,'final clear');
  console.log('Mosaic edit history, draft clear/undo, persisted re-edit and selective removal: PASS');

  // English labels for the Home and mosaic styles.
  await page.locator('.lang-switch').click();
  await page.locator('.bar button.tab').filter({ hasText: 'Home' }).waitFor();
  await page.locator('.panel .seg button').filter({ hasText: 'Entire Photo' }).click();
  await page.getByRole('button', { name: 'Mosaic Entire Photo' }).click();
  const labels = await page.locator('.mosaic-style span:last-child').allTextContents();
  assert.ok(labels.includes('Standard') && labels.includes('Solid Black') && labels.includes('Hexagon'));
  await page.getByRole('button', { name: 'Cancel' }).click();

  assert.deepEqual(uncaught, [], 'No uncaught browser errors');
  console.log('JOMON PIX mosaic styles and Home header: PASS');
} finally {
  await browser.close();
}
