import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright';

const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
const portrait=fs.readFileSync('/tmp/beauty-portrait.jpg').toString('base64');
const folder='docs/audit/beauty-visuals';
fs.mkdirSync(folder,{recursive:true});
const report=[];
try{
  for(const variant of [{name:'original',angle:0,brightness:1},{name:'tilted',angle:.32,brightness:1},{name:'dark',angle:0,brightness:.63}]){
    const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,deviceScaleFactor:1});
    const errors=[],posts=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('request',req=>{if(req.method()==='POST'&&!req.url().startsWith('http://127.0.0.1:4173'))posts.push(req.url());});
    try{
      await page.goto('http://127.0.0.1:4173/jomon-pix/',{waitUntil:'domcontentloaded'});
      const png=await page.evaluate(async ({portrait,variant})=>{
        const img=new Image();img.src='data:image/jpeg;base64,'+portrait;await img.decode();
        const scale=Math.min(1,960/Math.max(img.naturalWidth,img.naturalHeight));
        const w=Math.round(img.naturalWidth*scale),h=Math.round(img.naturalHeight*scale);
        const c=document.createElement('canvas');
        const a=variant.angle;
        c.width=Math.ceil(w*Math.abs(Math.cos(a))+h*Math.abs(Math.sin(a)));
        c.height=Math.ceil(w*Math.abs(Math.sin(a))+h*Math.abs(Math.cos(a)));
        const ctx=c.getContext('2d');
        ctx.fillStyle='#8b807d';ctx.fillRect(0,0,c.width,c.height);
        ctx.translate(c.width/2,c.height/2);ctx.rotate(a);
        ctx.filter='brightness('+variant.brightness+')';
        ctx.drawImage(img,-w/2,-h/2,w,h);
        return c.toDataURL('image/png').split(',')[1];
      },{portrait,variant});
      await page.locator('input[type=file][accept="image/*"]').first().setInputFiles({name:variant.name+'.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
      await page.getByRole('dialog', { name: '写真を追加するサイズ' }).getByRole('button', { name: /^現在のキャンバス/ }).click();
      await page.locator('.bottom-tools button').filter({hasText:'加工'}).click();
      await page.locator('.extra-tool-grid button').filter({hasText:'ビューティー'}).click();
      await page.locator('.beauty-compare-bar').getByRole('button',{name:'メイク',exact:true}).click();
      await page.getByRole('status').filter({hasText:'顔を1人認識しました'}).waitFor({timeout:60000});
      const menu=page.getByRole('group',{name:'メイクの種類'});
      await page.screenshot({path:folder+'/'+variant.name+'-original.png'});
      const timings=[];
      for(const label of ['ギャル風','ナチュラル','ギャル風','ナチュラル']){
        await page.evaluate(()=>{
          const start=performance.now();
          const m={seenProcessing:false,ms:null};
          window.__makeupMeasurement=m;
          const observer=new MutationObserver(()=>{
            const state=document.querySelector('[data-beauty-state]')?.getAttribute('data-beauty-state');
            if(state==='processing')m.seenProcessing=true;
            if(m.seenProcessing&&state==='ready'){
              m.ms=performance.now()-start;observer.disconnect();
            }
          });
          observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['data-beauty-state']});
        });
        await menu.getByRole('button',{name:label,exact:true}).click();
        await page.waitForFunction(()=>window.__makeupMeasurement?.ms!==null&&window.__makeupMeasurement?.ms!==undefined,null,{timeout:60000});
        const ms=await page.evaluate(()=>window.__makeupMeasurement.ms);
        assert.equal(await menu.getByRole('button',{name:label,exact:true}).getAttribute('aria-pressed'),'true');
        timings.push({label,ms});
        if(timings.length===1||timings.length===2)await page.screenshot({path:folder+'/'+variant.name+'-'+timings.length+'.png'});
      }
      // Timings include input, debounce and local render; not isolated model time.
      report.push({variant:variant.name,timings,errors,posts});
      assert.deepEqual(errors,[]);
      assert.deepEqual(posts,[]);
    }finally{await page.close();}
  }
}finally{
  fs.writeFileSync('docs/audit/makeup-variant-metrics.json',JSON.stringify(report,null,2));
  await browser.close();
}
console.log('Real portrait variants: repeated preset switching, screenshots, end-to-end timings and no outbound POST: PASS');
