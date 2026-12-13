/**
 * Eight client-side mosaic styles. This module only renders to a caller-owned
 * canvas; it never uploads a photo or modifies editing history.
 */
export type MosaicEffect =
  | 'pixel' | 'blur' | 'dot' | 'hexagon'
  | 'triangle' | 'black' | 'heart' | 'brushstroke';

export const MOSAIC_EFFECT_OPTIONS: ReadonlyArray<{ id: MosaicEffect; label: string }> = [
  { id: 'pixel', label: '標準モザイク' },
  { id: 'blur', label: 'ぼかし' },
  { id: 'dot', label: 'ドット' },
  { id: 'hexagon', label: '六角形' },
  { id: 'triangle', label: '三角形' },
  { id: 'black', label: '黒塗り' },
  { id: 'heart', label: 'ハート' },
  { id: 'brushstroke', label: 'ブラシ風' },
];

function canvas(width: number, height: number): HTMLCanvasElement {
  const element = document.createElement('canvas');
  element.width = Math.max(1, Math.round(width));
  element.height = Math.max(1, Math.round(height));
  return element;
}

// Same relative strength at preview and export sizes. The persisted slider
// remains 8..60 for compatibility; it maps to 1.5..6% of the shorter edge.
export function mosaicTileSize(width: number, height: number, strength: number): number {
  return Math.max(1, Math.min(width, height) * (.015 + (Math.max(8, Math.min(60, strength)) - 8) / 52 * .045));
}

// Safari/WKWebView need no CanvasRenderingContext2D.filter support.
// Downsample before a separable-equivalent 3x3 kernel, twice, using
// premultiplied alpha. Interpolate ONLY the processed low-resolution image.
function drawPortableBlur(ctx: CanvasRenderingContext2D, source: CanvasImageSource,
  width: number, height: number, tile: number): void {
  const factor = Math.max(2, tile / 2);
  // Read native pixels in strips, without browser image resampling. Both
  // downsampling and upsampling then use clamped, premultiplied RGBA math.
  // This avoids WebKit's interpolation at the transparent canvas boundary.
  const sw = source instanceof HTMLImageElement ? source.naturalWidth :
    source instanceof HTMLCanvasElement ? source.width : width;
  const sh = source instanceof HTMLImageElement ? source.naturalHeight :
    source instanceof HTMLCanvasElement ? source.height : height;
  if (!sw || !sh) throw new Error('画像サイズを取得できません');
  const w = Math.max(1, Math.min(sw, Math.ceil(width / factor)));
  const h = Math.max(1, Math.min(sh, Math.ceil(height / factor)));
  const bandHeight = Math.max(1, Math.min(64, Math.floor(262144 / sw)));
  const band = canvas(sw, Math.min(sh, bandHeight));
  const sample = band.getContext('2d', { willReadFrequently: true });
  if (!sample) throw new Error('この端末で画像を加工できません');
  let data = new Float32Array(w * h * 4);
  const counts = new Uint32Array(w * h);
  const xBins = new Uint32Array(sw);
  for (let x = 0; x < sw; x++) xBins[x] = Math.min(w - 1, Math.floor(x * w / sw));
  for (let top = 0; top < sh; top += bandHeight) {
    const rows = Math.min(bandHeight, sh - top);
    sample.clearRect(0, 0, sw, band.height);
    sample.imageSmoothingEnabled = false;
    sample.drawImage(source, 0, top, sw, rows, 0, 0, sw, rows);
    const pixels = sample.getImageData(0, 0, sw, rows).data;
    for (let y = 0; y < rows; y++) {
      const row = Math.min(h - 1, Math.floor((top + y) * h / sh)) * w;
      for (let x = 0; x < sw; x++) {
        const i = (y * sw + x) * 4, cell = row + xBins[x], dst = cell * 4;
        const alpha = pixels[i + 3] / 255;
        data[dst] += pixels[i] * alpha;
        data[dst + 1] += pixels[i + 1] * alpha;
        data[dst + 2] += pixels[i + 2] * alpha;
        data[dst + 3] += alpha;
        counts[cell]++;
      }
    }
  }
  for (let i = 0; i < counts.length; i++) {
    const count = counts[i];
    if (!count) continue;
    for (let c = 0; c < 4; c++) data[i * 4 + c] /= count;
  }
  const kernel = [1, 2, 1];
  for (let pass = 0; pass < 2; pass++) {
    const next = new Float32Array(data.length);
    for (let y=0; y<h; y++) for (let x=0; x<w; x++) {
      const dst=(y*w+x)*4;
      for (let dy=-1; dy<=1; dy++) for (let dx=-1; dx<=1; dx++) {
        const src=(Math.max(0,Math.min(h-1,y+dy))*w+Math.max(0,Math.min(w-1,x+dx)))*4;
        const weight=kernel[dy+1]*kernel[dx+1]/16;
        for(let channel=0;channel<4;channel++) next[dst+channel]+=data[src+channel]*weight;
      }
    }
    data=next;
  }
  const left = new Uint32Array(width);
  const right = new Uint32Array(width);
  const mix = new Float32Array(width);
  for (let x=0; x<width; x++) {
    const pos = Math.max(0, Math.min(w-1, (x+.5)*w/width-.5));
    left[x]=Math.floor(pos)*4;
    right[x]=Math.min(w-1,Math.floor(pos)+1)*4;
    mix[x]=pos-Math.floor(pos);
  }
  const outputRows = Math.max(1,Math.min(64,Math.floor(262144/width)));
  // Write exact output pixels rather than asking WebKit to scale a canvas.
  for(let top=0;top<height;top+=outputRows){
    const rows=Math.min(outputRows,height-top);
    const output=ctx.createImageData(width,rows);
    for(let y=0;y<rows;y++){
      const pos=Math.max(0,Math.min(h-1,(top+y+.5)*h/height-.5));
      const y0=Math.floor(pos), y1=Math.min(h-1,y0+1), fy=pos-y0;
      const r0=y0*w*4,r1=y1*w*4;
      for(let x=0;x<width;x++){
        const i=(y*width+x)*4, fx=mix[x];
        const a=r0+left[x], b=r0+right[x], c=r1+left[x], d=r1+right[x];
        const wa=(1-fx)*(1-fy), wb=fx*(1-fy), wc=(1-fx)*fy, wd=fx*fy;
        const alpha=data[a+3]*wa+data[b+3]*wb+data[c+3]*wc+data[d+3]*wd;
        output.data[i+3]=Math.round(alpha*255);
        if(alpha>0) for(let channel=0;channel<3;channel++){
          output.data[i+channel]=(data[a+channel]*wa+data[b+channel]*wb+data[c+channel]*wc+data[d+channel]*wd)/alpha;
        }
      }
    }
    ctx.putImageData(output,0,top);
  }
}

function pathPolygon(
  ctx: CanvasRenderingContext2D,
  points: ReadonlyArray<readonly [number, number]>,
): void {
  ctx.beginPath();
  points.forEach(([x, y], index) => {
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.closePath();
}

/**
 * Render a style at the requested output resolution. The source is sampled
 * into coarse color blocks for geometric effects so they never expose the
 * detailed, unprocessed source between decorative shapes.
 */
export function drawMosaicEffect(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  width: number,
  height: number,
  size: number,
  effect: MosaicEffect,
): void {
  if (!width || !height) return;
  ctx.save();
  try {
    ctx.clearRect(0, 0, width, height);
    if (effect === 'black') {
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, width, height);
      return;
    }

    const tile = Math.max(1, Math.round(size));
    if (effect === 'blur') {
      drawPortableBlur(ctx, source, width, height, tile);
      return;
    }

    // Avoid hundreds of thousands of path operations on large images.
    const cell = effect === 'pixel'
      ? tile
      : Math.max(tile, Math.ceil(Math.sqrt(width * height / 45_000)));
    const cols = Math.max(1, Math.ceil(width / cell));
    const rows = Math.max(1, Math.ceil(height / cell));
    const reduced = canvas(cols, rows);
    const sampled = reduced.getContext('2d', { willReadFrequently: true });
    if (!sampled) throw new Error('この端末で画像を加工できません');
    sampled.drawImage(source, 0, 0, cols, rows);
    const pixels = sampled.getImageData(0, 0, cols, rows).data;
    const colorAt = (x: number, y: number): string => {
      const cx = Math.min(cols - 1, Math.max(0, Math.floor(x / width * cols)));
      const cy = Math.min(rows - 1, Math.max(0, Math.floor(y / height * rows)));
      const index = (cy * cols + cx) * 4;
      return 'rgba(' + pixels[index] + ',' + pixels[index + 1] + ',' +
        pixels[index + 2] + ',' + (pixels[index + 3] / 255) + ')';
    };

    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(reduced, 0, 0, width, height);
    if (effect === 'pixel') return;
    ctx.imageSmoothingEnabled = true;

    if (effect === 'dot') {
      ctx.fillStyle = 'rgba(255,255,255,0.40)';
      ctx.fillRect(0, 0, width, height);
      for (let y = cell / 2; y < height + cell / 2; y += cell) {
        for (let x = cell / 2; x < width + cell / 2; x += cell) {
          ctx.fillStyle = colorAt(x, y);
          ctx.beginPath();
          ctx.arc(x, y, cell * 0.34, 0, 2 * Math.PI);
          ctx.fill();
        }
      }
      return;
    }

    if (effect === 'hexagon') {
      const radius = cell * 0.58;
      const dx = Math.sqrt(3) * radius;
      const dy = 1.5 * radius;
      ctx.lineWidth = Math.max(0.5, cell * 0.035);
      ctx.strokeStyle = 'rgba(255,255,255,0.65)';
      for (let row = -1, y = 0; y < height + radius; row++, y += dy) {
        const offset = row % 2 === 0 ? 0 : dx / 2;
        for (let x = offset; x < width + dx; x += dx) {
          pathPolygon(ctx, Array.from({ length: 6 }, (_, n) => {
            const angle = (Math.PI / 180) * (60 * n - 30);
            return [x + radius * Math.cos(angle), y + radius * Math.sin(angle)] as const;
          }));
          ctx.fillStyle = colorAt(x, y);
          ctx.fill();
          ctx.stroke();
        }
      }
      return;
    }

    if (effect === 'triangle') {
      ctx.lineWidth = Math.max(0.6, cell * 0.03);
      ctx.strokeStyle = 'rgba(255,255,255,0.45)';
      for (let y = 0; y < height; y += cell) {
        for (let x = 0; x < width; x += cell) {
          pathPolygon(ctx, [[x, y], [x + cell, y], [x, y + cell]]);
          ctx.fillStyle = colorAt(x + cell * 0.3, y + cell * 0.3);
          ctx.fill();
          ctx.stroke();
          pathPolygon(ctx, [[x + cell, y], [x + cell, y + cell], [x, y + cell]]);
          ctx.fillStyle = colorAt(x + cell * 0.7, y + cell * 0.7);
          ctx.fill();
          ctx.stroke();
        }
      }
      return;
    }

    if (effect === 'heart') {
      ctx.fillStyle = 'rgba(255,235,245,0.42)';
      ctx.fillRect(0, 0, width, height);
      ctx.lineWidth = Math.max(0.7, cell * 0.045);
      ctx.strokeStyle = 'rgba(255,255,255,0.68)';
      for (let y = cell / 2; y < height + cell / 2; y += cell) {
        for (let x = cell / 2; x < width + cell / 2; x += cell) {
          ctx.save();
          ctx.translate(x, y + cell * 0.08);
          ctx.scale(cell / 2.5, cell / 2.5);
          ctx.beginPath();
          ctx.moveTo(0, 0.92);
          ctx.bezierCurveTo(-1.65, 0, -1.15, -1.05, 0, -0.39);
          ctx.bezierCurveTo(1.15, -1.05, 1.65, 0, 0, 0.92);
          ctx.closePath();
          ctx.fillStyle = colorAt(x, y);
          ctx.fill();
          ctx.restore();
        }
      }
      return;
    }

    if (effect === 'brushstroke') {
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = cell * 0.64;
      for (let row = 0, y = cell / 2; y < height + cell; row++, y += cell * 0.70) {
        for (let col = 0, x = cell / 2; x < width + cell; col++, x += cell * 1.2) {
          const drift = ((row + col * 3) % 5 - 2) * cell * 0.08;
          ctx.strokeStyle = colorAt(x, y);
          ctx.beginPath();
          ctx.moveTo(x - cell * 0.54, y + drift);
          ctx.quadraticCurveTo(x + cell * 0.04, y - cell * 0.23,
            x + cell * 0.57, y + drift + cell * 0.12);
          ctx.stroke();
        }
      }
    }
  } finally {
    ctx.restore();
  }
}
