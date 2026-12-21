export type Size = { width: number; height: number };
export type FitMode = 'contain' | 'cover';
export type ArtBounds = Size & { x: number; y: number };

export function fitScale(source: Size, target: Size, mode: FitMode = 'contain'): number {
  return (mode === 'cover' ? Math.max : Math.min)(
    target.width / source.width, target.height / source.height);
}

export type FixedCanvasPreset = 'square' | '4:5' | '9:16' | '16:9';

export const CANVAS_SIZES: Record<FixedCanvasPreset, Size> = {
  square: { width: 800, height: 800 },
  '4:5': { width: 800, height: 1000 },
  '9:16': { width: 900, height: 1600 },
  '16:9': { width: 1600, height: 900 },
};

// Keep editing coordinates manageable; preserve the photo's aspect ratio.
export function photoCanvasSize(width: number, height: number): Size {
  const longest = Math.max(width, height);
  const ratio = Math.min(1600, Math.max(800, longest)) / longest;
  return {
    width: Math.max(32, Math.round(width * ratio)),
    height: Math.max(32, Math.round(height * ratio)),
  };
}

// Avoid oversized output canvases on older iPhones. Ordinary 12MP iPhone
// photos (4032 x 3024) retain their original pixel dimensions.
export function limitExportSize(width: number, height: number): Size {
  const ratio = Math.min(1, 4096 / Math.max(width, height),
    Math.sqrt(16_000_000 / (width * height)));
  return { width: Math.max(1, Math.floor(width * ratio)), height: Math.max(1, Math.floor(height * ratio)) };
}

export const OUTPUT_SIZES: Record<FixedCanvasPreset, Size> = {
  square: { width: 1080, height: 1080 },
  '4:5': { width: 1080, height: 1350 },
  '9:16': { width: 1080, height: 1920 },
  '16:9': { width: 1920, height: 1080 },
};

export const SIZE_LABELS: Record<FixedCanvasPreset, string> = {
  square: '正方形 1:1', '4:5': '4:5', '9:16': '9:16', '16:9': '16:9',
};

export function sizeText(size: Size) {
  return `${size.width} × ${size.height} px`;
}
