import type { MosaicEdit, MosaicPoint, MosaicStep } from '../types';
import { MOSAIC_EFFECT_OPTIONS } from './mosaicEffects';

// Bound persisted recipes and mask data. A legacy photo without a recipe
// remains exactly as it was; never attempt to infer or reverse baked pixels.
export const MAX_MOSAIC_STEPS = 12;
export const MAX_MOSAIC_STROKES = 120;
export const MAX_MOSAIC_POINTS = 12000;
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const number = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const raster = (v: unknown): v is string => typeof v === 'string' &&
  v.length <= 24 * 1024 * 1024 && /^data:image\/(?:png|jpe?g|webp);base64,[A-Za-z0-9+/=]+$/i.test(v);
const point = (v: unknown): v is MosaicPoint => record(v) && number(v.x,0,10000) && number(v.y,0,10000);
export function isMosaicStep(v: unknown): v is MosaicStep {
  if (!record(v) || !['rectangle','brush','all','background'].includes(String(v.mode)) ||
      !MOSAIC_EFFECT_OPTIONS.some(option => option.id === v.effect) ||
      !number(v.tileSize,8,60) || !number(v.brushPercent,1,35) ||
      !Array.isArray(v.strokes) || v.strokes.length > MAX_MOSAIC_STROKES) return false;
  let points = 0;
  if (!v.strokes.every(s => record(s) && number(s.size,.01,10000) &&
      Array.isArray(s.points) && s.points.length > 0 &&
      (points += s.points.length) <= MAX_MOSAIC_POINTS && s.points.every(point))) return false;
  const region = v.region;
  if (region !== null && (!record(region) || !point(region.start) || !point(region.end))) return false;
  if (v.mode === 'rectangle' && (!record(region) || !point(region.start) || !point(region.end) ||
      Math.abs(region.end.x-region.start.x)<2 || Math.abs(region.end.y-region.start.y)<2)) return false;
  if (v.mode === 'brush' && !v.strokes.length) return false;
  if (v.mode === 'background') return raster(v.foregroundMask) && v.foregroundMask.startsWith('data:image/png;base64,');
  return v.foregroundMask === undefined;
}
export function isMosaicEdit(v: unknown): v is MosaicEdit {
  return record(v) && raster(v.baseSrc) && Array.isArray(v.steps) &&
    v.steps.length>0 && v.steps.length<=MAX_MOSAIC_STEPS && v.steps.every(isMosaicStep) &&
    v.steps.reduce((sum,step)=>sum+(step.foregroundMask?.length??0),0)<=24*1024*1024;
}
