import type { MakeupStyleId } from '../types';

// Local Canvas2D cosmetics anchored to MediaPipe's 468+ face landmarks.
// Assets and face geometry never leave the device. This draws color and
// texture ABOVE the original features without erasing the real eyebrows.
type Landmark = { x: number; y: number };
type Vec = { x: number; y: number };
type Palette = {
  shadow: [number, number, number];
  liner: [number, number, number];
  brow: [number, number, number];
  cheek: [number, number, number];
  lips: [number, number, number];
  shadowAlpha: number;
  browAlpha: number;
  linerAlpha: number;
  wing: number;
  wingRise: number;
  lashes: number;
  lashLength: number;
  bag: number;
  shimmer: boolean;
  gloss: boolean;
};

const COLORS: Record<MakeupStyleId, Palette> = {
  natural: { shadow: [165, 111, 85], liner: [77, 53, 47], brow: [91, 67, 57],
    cheek: [230, 128, 111], lips: [191, 97, 105], shadowAlpha: .25,
    browAlpha: .23, linerAlpha: .40, wing: .06, wingRise: .02,
    lashes: 3, lashLength: .06, bag: .12, shimmer: false, gloss: false },
  idol: { shadow: [236, 88, 153], liner: [75, 44, 63], brow: [116, 74, 79],
    cheek: [247, 95, 146], lips: [223, 75, 134], shadowAlpha: .47,
    browAlpha: .42, linerAlpha: .75, wing: .15, wingRise: .08,
    lashes: 6, lashLength: .15, bag: .58, shimmer: true, gloss: true },
  gyaru: { shadow: [123, 63, 45], liner: [30, 20, 24], brow: [81, 47, 38],
    cheek: [201, 92, 72], lips: [181, 107, 92], shadowAlpha: .64,
    browAlpha: .64, linerAlpha: .94, wing: .30, wingRise: .19,
    lashes: 9, lashLength: .23, bag: .24, shimmer: false, gloss: true },
  pien: { shadow: [210, 55, 94], liner: [85, 45, 67], brow: [118, 68, 80],
    cheek: [241, 63, 114], lips: [209, 74, 126], shadowAlpha: .54,
    browAlpha: .40, linerAlpha: .69, wing: .15, wingRise: -.17,
    lashes: 6, lashLength: .13, bag: .91, shimmer: true, gloss: true },
  korean: { shadow: [184, 120, 102], liner: [71, 52, 52], brow: [98, 81, 75],
    cheek: [223, 120, 113], lips: [205, 55, 90], shadowAlpha: .37,
    browAlpha: .46, linerAlpha: .60, wing: .14, wingRise: .03,
    lashes: 5, lashLength: .10, bag: .43, shimmer: false, gloss: true },
  y2k: { shadow: [146, 102, 230], liner: [61, 45, 116], brow: [113, 76, 109],
    cheek: [216, 100, 194], lips: [174, 68, 157], shadowAlpha: .66,
    browAlpha: .44, linerAlpha: .83, wing: .28, wingRise: .16,
    lashes: 7, lashLength: .17, bag: .34, shimmer: true, gloss: true },
};

const rgba = ([r, g, b]: [number, number, number], a: number) =>
  `rgba(${r},${g},${b},${Math.min(1, Math.max(0, a))})`;

function locate(face: Landmark[], id: number, w: number, h: number): Vec {
  return { x: face[id].x * w, y: face[id].y * h };
}

// Ordered MediaPipe Face Mesh contours, from the inner to the outer eye corner.
const EYES = [
  { upper: [133,173,157,158,159,160,161,246,33],
    lower: [133,155,154,153,145,144,163,7,33],
    brow: [107,66,105,63,70], browLower: [55,65,52,53,46] },
  { upper: [362,398,384,385,386,387,388,466,263],
    lower: [362,382,381,380,374,373,390,249,263],
    brow: [336,296,334,293,300], browLower: [285,295,282,283,276] },
] as const;
const OVAL = [10,338,297,332,284,251,389,356,454,323,361,288,397,365,379,378,400,377,152,148,176,149,150,136,172,58,132,93,234,127,162,21,54,103,67,109];
const OUTER_LIPS = [61,185,40,39,37,0,267,269,270,409,291,375,321,405,314,17,84,181,91,146];
const INNER_LIPS = [78,191,80,81,82,13,312,311,310,415,308,324,318,402,317,14,87,178,88,95];
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi,v));
const sub = (a: Vec, b: Vec): Vec => ({x:a.x-b.x,y:a.y-b.y});
const add = (a: Vec,b: Vec): Vec => ({x:a.x+b.x,y:a.y+b.y});
const mul = (a: Vec,n: number): Vec => ({x:a.x*n,y:a.y*n});
const length = (a: Vec) => Math.hypot(a.x,a.y);
const dot = (a: Vec,b: Vec) => a.x*b.x+a.y*b.y;
const lerp = (a: Vec,b: Vec,t: number): Vec => add(a,mul(sub(b,a),t));
const mean = (points: Vec[]): Vec => mul(points.reduce(add,{x:0,y:0}),1/points.length);
function contour(face: Landmark[], ids: readonly number[],w: number,h: number): Vec[] {
  return ids.map(id => locate(face,id,w,h));
}
function append(ctx: CanvasRenderingContext2D, points: Vec[], close = false): void {
  if (!points.length) return;
  ctx.moveTo(points[0].x,points[0].y);
  for (const pt of points.slice(1)) ctx.lineTo(pt.x,pt.y);
  if (close) ctx.closePath();
}
function fillPolygon(ctx: CanvasRenderingContext2D, points: Vec[]): void {
  ctx.beginPath(); append(ctx,points,true); ctx.fill();
}
// Clip to the face so tilted cheeks and outer eyeliner cannot spill into
// hair or background. Do not remove photo pixels with destructive blending.
function clipFace(ctx: CanvasRenderingContext2D,face: Landmark[],w: number,h: number): void {
  ctx.beginPath(); append(ctx,contour(face,OVAL,w,h),true); ctx.clip();
}
function clipOutsideEye(ctx: CanvasRenderingContext2D, upper: Vec[], lower: Vec[]): void {
  ctx.beginPath();
  ctx.rect(-2,-2,4,4);
  append(ctx,[...upper,...lower.slice(1,-1).reverse()],true);
  ctx.clip('evenodd');
}
function strokeContour(ctx: CanvasRenderingContext2D, points: Vec[]): void {
  ctx.beginPath(); append(ctx,points); ctx.stroke();
}
function drawEye(ctx: CanvasRenderingContext2D,face: Landmark[],w: number,h: number,
  ids: typeof EYES[number], p: Palette, faceWidth: number): void {
  const a = locate(face,ids.upper[0],w,h);
  const b = locate(face,ids.upper[ids.upper.length-1],w,h);
  const span = sub(b,a), eyeWidth = length(span);
  // Tiny/foreshortened eyes are not reliable enough for distinct lashes.
  if (eyeWidth < Math.max(5,faceWidth*.095)) return;
  const u = mul(span,1/eyeWidth);
  const center = lerp(a,b,.5);
  let v = {x:-u.y,y:u.x};
  const brow = mean(contour(face,ids.brow,w,h));
  if (dot(sub(brow,center),v)<0) v=mul(v,-1);
  const local = (pt: Vec): Vec => ({x:dot(sub(pt,center),u)/eyeWidth,y:dot(sub(pt,center),v)/eyeWidth});
  const upper = contour(face,ids.upper,w,h).map(local);
  const lower = contour(face,ids.lower,w,h).map(local);
  const browGap = local(brow).y;
  // Measure the gap at corresponding points, not the overall vertical
  // span: a curved but closed lid must not be mistaken for an open eye.
  const opening = Math.max(...upper.map((pt,i)=>pt.y-lower[i].y));
  if (!Number.isFinite(browGap) || browGap < .11 || browGap > 1.15 || opening < -.025 || opening > .65) return;
  const clearance = clamp(browGap-Math.max(...upper.map(pt=>pt.y)),.025,.40);
  const lift = clamp(clearance*.65,.025,.24);
  ctx.save();
  ctx.transform(u.x,u.y,v.x,v.y,center.x,center.y);
  ctx.scale(eyeWidth,eyeWidth);
  clipOutsideEye(ctx,upper,lower);
  // Pigment starts exactly at the upper lid and fades toward the brow.
  const shadowTop = upper.map((pt,i)=>({x:pt.x,y:pt.y+lift*Math.sin(Math.PI*i/(upper.length-1))}));
  const gradient=ctx.createLinearGradient(0,0,0,Math.max(.09,Math.max(...shadowTop.map(pt=>pt.y))));
  gradient.addColorStop(0,rgba(p.shadow,p.shadowAlpha*.42));
  gradient.addColorStop(.42,rgba(p.shadow,p.shadowAlpha*.75));
  gradient.addColorStop(1,rgba(p.shadow,0));
  ctx.fillStyle=gradient;
  fillPolygon(ctx,[...upper,...shadowTop.reverse()]);
  ctx.lineCap='round'; ctx.lineJoin='round';
  ctx.strokeStyle=rgba(p.liner,p.linerAlpha);
  ctx.lineWidth=.012+p.linerAlpha*.025;
  strokeContour(ctx,upper.map(pt=>({x:pt.x,y:pt.y+.008})));
  const tip=upper[upper.length-1];
  ctx.beginPath(); ctx.moveTo(tip.x,tip.y+.008);
  ctx.quadraticCurveTo(tip.x+p.wing*.55,tip.y+p.wingRise*.65,tip.x+p.wing,tip.y+p.wingRise);
  ctx.stroke();
  if (opening>.035 && clearance>.05) {
    // Roots are interpolated on the real lash line rather than a fixed arc.
    for(let i=0;i<p.lashes;i++){
      const t=.12+.76*(i+.5)/p.lashes;
      const index=t*(upper.length-1);
      const j=Math.min(upper.length-2,Math.floor(index));
      const root=lerp(upper[j],upper[j+1],index-j);
      const height=Math.min(clearance*.78,p.lashLength*(.62+.48*t));
      ctx.strokeStyle=rgba(p.liner,Math.min(.82,p.linerAlpha*.74));
      ctx.lineWidth=.009+p.lashLength*.013;
      ctx.beginPath();ctx.moveTo(root.x,root.y+.008);
      ctx.quadraticCurveTo(root.x+.025,root.y+height*.62,root.x+.02+.048*t,root.y+height);
      ctx.stroke();
    }
  }
  if(p.bag>0 && opening>.035){
    const extent=clamp(clearance*.7,.045,.13);
    const bagEdge=lower.map((pt,i)=>({x:pt.x,y:pt.y-extent*Math.sin(Math.PI*i/(lower.length-1))}));
    const bottom=Math.min(...bagEdge.map(pt=>pt.y));
    const highlight=ctx.createLinearGradient(0,Math.min(...lower.map(pt=>pt.y)),0,bottom-.018);
    highlight.addColorStop(0,rgba([255,246,245],p.bag*.24));
    highlight.addColorStop(1,rgba([255,246,245],0));
    ctx.fillStyle=highlight;
    fillPolygon(ctx,[...lower,...bagEdge.slice().reverse()]);
    ctx.strokeStyle=rgba(p.shadow,p.bag*.12);ctx.lineWidth=.009;
    strokeContour(ctx,bagEdge.slice(1,-1));
  }
  if(p.shimmer && clearance>.07){
    ctx.fillStyle='rgba(255,247,239,.40)';
    for(const i of [4,6]){
      const pt=upper[i];ctx.beginPath();
      ctx.ellipse(pt.x,pt.y+lift*.47,.012,.009,0,0,Math.PI*2);ctx.fill();
    }
  }
  ctx.restore();
}
function drawBrows(ctx: CanvasRenderingContext2D,face: Landmark[],w: number,h: number,p: Palette): void {
  for(const eye of EYES){
    const top=contour(face,eye.brow,w,h);
    const bottom=contour(face,eye.browLower,w,h);
    // The two ordered rows have matching inner-to-outer direction.
    const span=length(sub(top[0],top[top.length-1]));
    if(span<6) continue;
    ctx.save();
    ctx.globalCompositeOperation='multiply';
    const gradient=ctx.createLinearGradient(top[0].x,top[0].y,top[top.length-1].x,top[top.length-1].y);
    gradient.addColorStop(0,rgba(p.brow,p.browAlpha*.20));
    gradient.addColorStop(.5,rgba(p.brow,p.browAlpha*.62));
    gradient.addColorStop(1,rgba(p.brow,p.browAlpha*.46));
    ctx.fillStyle=gradient;
    fillPolygon(ctx,[...top,...bottom.reverse()]);
    ctx.restore();
  }
}
function adaptiveColor(ctx: CanvasRenderingContext2D,face: Landmark[],w: number,h: number,color: Palette['cheek']): Palette['cheek'] {
  // Sample a few in-face pixels only. Preserve the chosen hue, adapting
  // brightness modestly to existing illumination rather than changing skin.
  const pts=contour(face,[101,330,205,425],w,h);
  let lum=0,count=0;
  try{
    for(const pt of pts){
      const x=Math.round(pt.x),y=Math.round(pt.y);
      if(x<0||x>=w||y<0||y>=h) continue;
      const data=ctx.getImageData(x,y,1,1).data;
      if(data[3]<200) continue;
      lum+=.2126*data[0]+.7152*data[1]+.0722*data[2];count++;
    }
  }catch{return color;}
  const factor=count?clamp(.76+(lum/count)/255*.36,.81,1.08):1;
  return color.map(c=>Math.round(clamp(c*factor,0,255))) as Palette['cheek'];
}
function drawCheeks(ctx: CanvasRenderingContext2D,face: Landmark[],w: number,h: number,
  faceWidth: number,p: Palette,style: MakeupStyleId,amount: number): void {
  if(amount<=0)return;
  const down=sub(locate(face,152,w,h),locate(face,10,w,h));
  const d=length(down); if(d<1)return;
  const v=mul(down,1/d), angle=Math.atan2(-v.x,v.y);
  const nose=locate(face,1,w,h);
  for(const ids of [[117,101,205],[346,330,425]]){
    const center=mean(contour(face,ids,w,h));
    const shift=style==='pien'?.046:style==='idol'?.027:0;
    const c=sub(center,mul(down,shift));
    const localSpan=length(sub(center,nose));
    const rx=Math.min(faceWidth*(style==='pien'?.16:.145),localSpan*.52);
    if(rx<2)continue;
    ctx.save();ctx.translate(c.x,c.y);ctx.rotate(angle);ctx.scale(1,.68);
    const g=ctx.createRadialGradient(0,0,rx*.05,0,0,rx);
    g.addColorStop(0,rgba(p.cheek,amount));g.addColorStop(.55,rgba(p.cheek,amount*.45));g.addColorStop(1,rgba(p.cheek,0));
    ctx.fillStyle=g;ctx.beginPath();ctx.arc(0,0,rx,0,Math.PI*2);ctx.fill();ctx.restore();
  }
}
function drawLips(ctx: CanvasRenderingContext2D,face: Landmark[],w: number,h: number,
  p: Palette,style: MakeupStyleId,amount: number): void {
  if(amount<=0)return;
  const outer=contour(face,OUTER_LIPS,w,h),inner=contour(face,INNER_LIPS,w,h);
  const a=locate(face,61,w,h),b=locate(face,291,w,h);
  const span=length(sub(b,a));if(span<4)return;
  const top=locate(face,0,w,h),bottom=locate(face,17,w,h);
  if(length(sub(bottom,top))<1)return;
  // Exact outer AND inner lip contours: the mouth opening, teeth and tongue
  // stay untouched, including in wide smiles. Clip gloss to the same ring.
  ctx.save();ctx.beginPath();append(ctx,outer,true);append(ctx,inner,true);ctx.clip('evenodd');
  const g=ctx.createLinearGradient(top.x,top.y,bottom.x,bottom.y);
  g.addColorStop(0,rgba(p.lips,amount*(style==='korean'?.52:.76)));
  g.addColorStop(.42,rgba(p.lips,amount));
  g.addColorStop(.68,rgba(p.lips,amount));
  g.addColorStop(1,rgba(p.lips,amount*.65));
  ctx.fillStyle=g;
  ctx.beginPath();append(ctx,outer,true);ctx.fill();
  if(p.gloss){
    const mid=lerp(locate(face,14,w,h),bottom,.56);
    const r=Math.max(.5,Math.min(span*.20,length(sub(bottom,locate(face,14,w,h)))*.65));
    ctx.save();ctx.translate(mid.x,mid.y);ctx.rotate(Math.atan2(b.y-a.y,b.x-a.x));ctx.scale(1,.33);
    const shine=ctx.createRadialGradient(0,0,0,0,0,r);
    shine.addColorStop(0,'rgba(255,246,247,.27)');shine.addColorStop(1,'rgba(255,246,247,0)');
    ctx.fillStyle=shine;ctx.beginPath();ctx.arc(0,0,r,0,Math.PI*2);ctx.fill();ctx.restore();
  }
  ctx.restore();
}
function validFace(face: Landmark[],faceWidth: number,faceHeight: number): boolean {
  return face.length>=468 && faceWidth>=18 && faceHeight>=18 &&
    face.every(pt=>Number.isFinite(pt.x)&&Number.isFinite(pt.y));
}
export function renderFaceMakeup(ctx: CanvasRenderingContext2D,face: Landmark[],w: number,h: number,
  style: MakeupStyleId,faceWidth: number,faceHeight: number,lip=0,blush=0): void {
  if(!validFace(face,faceWidth,faceHeight))return;
  const base=COLORS[style];if(!base)return;
  const p={...base,cheek:adaptiveColor(ctx,face,w,h,base.cheek),lips:adaptiveColor(ctx,face,w,h,base.lips)};
  ctx.save();clipFace(ctx,face,w,h);
  // Apply preset and slider pigment in ONE pass. Zero sliders still retain
  // the selected cosmetic style, as before; manual adjustments add intensity.
  drawCheeks(ctx,face,w,h,faceWidth,p,style,(style==='pien'?.24:.13)+clamp(blush,0,100)*.0023);
  drawBrows(ctx,face,w,h,p);
  for(const eye of EYES)drawEye(ctx,face,w,h,eye,p,faceWidth);
  drawLips(ctx,face,w,h,p,style,.30+clamp(lip,0,100)*.0034);
  ctx.restore();
}
export function renderManualMakeup(ctx: CanvasRenderingContext2D,face: Landmark[],w: number,h: number,
  faceWidth: number,faceHeight: number,lip: number,blush: number): void {
  if(!validFace(face,faceWidth,faceHeight)||!(lip>0||blush>0))return;
  const p: Palette={...COLORS.natural,cheek:[234,72,113],lips:[179,62,99],gloss:false};
  ctx.save();clipFace(ctx,face,w,h);
  drawCheeks(ctx,face,w,h,faceWidth,p,'natural',clamp(blush,0,100)*.0023);
  drawLips(ctx,face,w,h,p,'natural',clamp(lip,0,100)*.0034);
  ctx.restore();
}
