import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import { chromium } from 'playwright';

// Execute the actual renderer against deterministic landmark geometry.
const source = fs.readFileSync('src/lib/faceMakeup.ts','utf8');
const js = ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;
const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
try {
  const page=await browser.newPage();
  const {results,edgeCases,strengthChecks}=await page.evaluate(async js=>{
    const {renderFaceMakeup,renderManualMakeup}=await import('data:text/javascript;base64,'+btoa(unescape(encodeURIComponent(js))));
    const oval=[10,338,297,332,284,251,389,356,454,323,361,288,397,365,379,378,400,377,152,148,176,149,150,136,172,58,132,93,234,127,162,21,54,103,67,109];
    const outer=[61,185,40,39,37,0,267,269,270,409,291,375,321,405,314,17,84,181,91,146];
    const inner=[78,191,80,81,82,13,312,311,310,415,308,324,318,402,317,14,87,178,88,95];
    const styles=['natural','idol','gyaru','pien','korean','y2k','manual'];
    function fixture(angle,closed=false,foreshortened=false){
      const w=300,h=300,cx=150,cy=150;
      const points=Array.from({length:478},()=>({x:150,y:150}));
      const put=(id,x,y)=>{points[id]={x,y};};
      oval.forEach((id,i)=>{
        const a=-Math.PI/2+2*Math.PI*i/oval.length;
        put(id,cx+95*Math.cos(a),cy+115*Math.sin(a));
      });
      put(10,150,35);put(152,150,265);
      put(234,55,150);put(454,245,150);put(1,150,150);
      function eye(upper,lower,brow,low,from,to){
        upper.forEach((id,i)=>put(id,from+(to-from)*i/(upper.length-1),110-8*Math.sin(Math.PI*i/(upper.length-1))));
        lower.forEach((id,i)=>put(id,from+(to-from)*i/(lower.length-1),110+(closed?-7:8)*Math.sin(Math.PI*i/(lower.length-1))));
        brow.forEach((id,i)=>put(id,from+(to-from)*i/(brow.length-1),83-4*Math.sin(Math.PI*i/(brow.length-1))));
        low.forEach((id,i)=>put(id,from+(to-from)*i/(low.length-1),89-4*Math.sin(Math.PI*i/(low.length-1))));
      }
      eye([133,173,157,158,159,160,161,246,33],[133,155,154,153,145,144,163,7,33],[107,66,105,63,70],[55,65,52,53,46],132,77);
      eye([362,398,384,385,386,387,388,466,263],[362,382,381,380,374,373,390,249,263],[336,296,334,293,300],[285,295,282,283,276],168,foreshortened?181:223);
      outer.forEach((id,i)=>{const a=Math.PI+2*Math.PI*i/outer.length;put(id,150+34*Math.cos(a),202+18*Math.sin(a));});
      inner.forEach((id,i)=>{const a=Math.PI+2*Math.PI*i/inner.length;put(id,150+25*Math.cos(a),202+9*Math.sin(a));});
      [[117,100,153],[101,103,159],[205,109,164],[346,200,153],[330,197,159],[425,191,164]].forEach(([id,x,y])=>put(id,x,y));
      const rotate=(x,y)=>({x:cx+(x-cx)*Math.cos(angle)-(y-cy)*Math.sin(angle),y:cy+(x-cx)*Math.sin(angle)+(y-cy)*Math.cos(angle)});
      const face=points.map(({x,y})=>{const p=rotate(x,y);return{x:p.x/w,y:p.y/h};});
      return {w,h,face,rotate};
    }
    const results=[];
    for(const angle of [0,.46,-.38]){
      const {w,h,face,rotate}=fixture(angle);
      for(const style of styles){
        const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
        const ctx=canvas.getContext('2d',{willReadFrequently:true});
        ctx.fillStyle='rgb(198,152,133)';ctx.fillRect(0,0,w,h);
        const pixel=(x,y)=>{const p=rotate(x,y);return Array.from(ctx.getImageData(Math.round(p.x),Math.round(p.y),1,1).data);};
        const original=pixel(150,202);
        if(style==='manual')renderManualMakeup(ctx,face,w,h,190,230,80,80);
        else renderFaceMakeup(ctx,face,w,h,style,190,230,15,20);
        results.push({style,angle,original,mouth:pixel(150,202),eye1:pixel(104,110),eye2:pixel(196,110),lip:pixel(150,188),outside:pixel(30,150),data:canvas.toDataURL()});
      }
    }
    const edgeCases=[];
    for(const sample of [{name:'closed',closed:true,short:false,dark:false},{name:'dark',closed:false,short:false,dark:true},{name:'foreshortened',closed:false,short:true,dark:false}]){
      const {w,h,face}=fixture(0,sample.closed,sample.short);
      for(const style of styles){
        const c=document.createElement('canvas');c.width=w;c.height=h;
        const ctx=c.getContext('2d',{willReadFrequently:true});
        const bg=sample.dark?'rgb(65,42,35)':'rgb(198,152,133)';
        const durations=[];
        for(let i=0;i<4;i++){
          ctx.fillStyle=bg;ctx.fillRect(0,0,w,h);
          const start=performance.now();
          if(style==='manual')renderManualMakeup(ctx,face,w,h,190,230,80,80);
          else renderFaceMakeup(ctx,face,w,h,style,190,230,15,20);
          // Force raster completion before measuring. Discard warm-up.
          ctx.getImageData(0,0,w,h);
          if(i)durations.push(performance.now()-start);
        }
        const px=(x,y)=>Array.from(ctx.getImageData(x,y,1,1).data);
        edgeCases.push({name:sample.name,style,original:px(30,150),mouth:px(150,202),lip:px(150,188),
          eye:sample.short?px(175,110):null,closedBelow:sample.closed?px(104,120):null,durations});
      }
    }
    const strengthChecks=[];
    const {w,h,face}=fixture(0);
    for(const style of styles.filter(s=>s!=='manual')){
      for(const strength of [0,35,70,100]){
        const c=document.createElement('canvas');c.width=w;c.height=h;
        const ctx=c.getContext('2d',{willReadFrequently:true});
        ctx.fillStyle='rgb(198,152,133)';ctx.fillRect(0,0,w,h);
        const before=ctx.getImageData(0,0,w,h).data;
        renderFaceMakeup(ctx,face,w,h,style,190,230,15,20,strength);
        const after=ctx.getImageData(0,0,w,h).data;
        let delta=0,visible=0;
        for(let i=0;i<before.length;i+=4){
          const d=Math.abs(before[i]-after[i])+Math.abs(before[i+1]-after[i+1])+Math.abs(before[i+2]-after[i+2]);
          delta+=d;if(d>=30)visible++;
        }
        const patch=(x,y,r)=>{
          let sum=0,n=0;
          for(let yy=y-r;yy<=y+r;yy++)for(let xx=x-r;xx<=x+r;xx++){
            const i=(yy*w+xx)*4;
            sum+=Math.abs(before[i]-after[i])+Math.abs(before[i+1]-after[i+1])+Math.abs(before[i+2]-after[i+2]);n++;
          }return sum/n;
        };
        strengthChecks.push({style,strength,delta,visible,cheek:patch(103,159,5),lip:patch(150,188,3),eye:patch(104,97,4)});
      }
    }
    return {results,edgeCases,strengthChecks};
  },js);
  for(const r of results){
    assert.deepEqual(r.mouth,r.original,r.style+' painted inside open mouth');
    assert.deepEqual(r.eye1,r.original,r.style+' painted inside left eye');
    assert.deepEqual(r.eye2,r.original,r.style+' painted inside right eye');
    assert.deepEqual(r.outside,r.original,r.style+' painted outside face');
    assert.notDeepEqual(r.lip,r.original,r.style+' failed to color actual lip');
  }
  for(const angle of [0,.46,-.38]){
    const looks=results.filter(r=>r.angle===angle&&r.style!=='manual');
    assert.equal(new Set(looks.map(r=>r.data)).size,6,'six distinct looks');
  }
  for(const r of edgeCases){
    assert.deepEqual(r.mouth,r.original,r.name+' '+r.style+' painted mouth interior');
    assert.notDeepEqual(r.lip,r.original,r.name+' '+r.style+' failed to paint lip');
    if(r.eye)assert.deepEqual(r.eye,r.original,r.style+' painted foreshortened eye');
    if(r.closedBelow)assert.deepEqual(r.closedBelow,r.original,r.style+' painted a tear bag beneath a closed eye');
    assert(r.durations.every(t=>Number.isFinite(t)&&t>=0),'Invalid timing');
  }
  for(const style of ['natural','idol','gyaru','pien','korean','y2k']){
    const [zero,low,normal,high]=strengthChecks.filter(r=>r.style===style);
    assert.equal(zero.delta,0,style+' intensity zero must leave pigment unchanged');
    assert(normal.delta>low.delta*1.2 && high.delta>normal.delta,style+' intensity must increase actual pigment');
    assert(normal.visible>=300 && normal.cheek>=20 && normal.lip>=25 && normal.eye>=15,style+' default pigment must be visibly distinguishable: '+JSON.stringify(normal));
  }
  console.log('Makeup intensity pixel metrics:',JSON.stringify(strengthChecks));
  fs.mkdirSync('docs/audit',{recursive:true});
  fs.writeFileSync('docs/audit/makeup-geometry-metrics.json',JSON.stringify({edgeCases,strengthChecks},null,2));
  console.log('Makeup geometry: six presets + manual; tilt, closed eyes, dark lighting, foreshortening, mouth protection: PASS');
}finally{await browser.close();}
