import { uiMessage } from '../lib/uiLanguage';
import { UiIcon } from './UiIcon';
import { isMosaicEdit, MAX_MOSAIC_STEPS, MAX_MOSAIC_STROKES, MAX_MOSAIC_POINTS } from '../lib/mosaicEdit';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { flushAutosave, useEditor } from '../store';
import { removeBg } from '../lib/removeBg';
import { isNativeApp } from '../lib/nativeFileShare';
import type { ImageEl, MosaicEdit, MosaicStep, MosaicMode, MosaicPoint, MosaicRegion, MosaicStroke } from '../types';
import { getPhotoLabel } from '../lib/photoAttachments';
import { drawMosaicEffect, mosaicTileSize, MOSAIC_EFFECT_OPTIONS, type MosaicEffect } from '../lib/mosaicEffects';

type Mode = MosaicMode;
type Point = MosaicPoint;
type Region = MosaicRegion;
type Stroke = MosaicStroke;
type View = { width: number; height: number };
type DraftSelection = { mode: Mode; region: Region | null; strokes: Stroke[] };
type Camera = { zoom: number; x: number; y: number };
const FIT: Camera = { zoom: 1, x: 0, y: 0 };
const MAX_ZOOM = 6;
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));

const OPTIONS: { id: Mode; label: string }[] = [
  { id: 'rectangle', label: '範囲指定' },
  { id: 'brush', label: 'ブラシ' },
  { id: 'all', label: '写真全体' },
  { id: 'background', label: '背景だけ' },
];

function createCanvas(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function context(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('この端末で画像を加工できません');
  return ctx;
}

function loadProcessedImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        resolve(img);
      } else {
        reject(new Error('AIによる切り抜き画像が正しくありません'));
      }
    };
    img.onerror = () => reject(new Error('AIによる切り抜き画像を読み込めません'));
    img.src = src;
  });
}

function pixelate(
  img: HTMLImageElement,
  mode: Mode,
  effect: MosaicEffect,
  tileSize: number,
  region: Region | null,
  strokes: Stroke[],
  foreground: HTMLImageElement | null = null,
  preview = false,
): string {
  const originalWidth = img.naturalWidth;
  const originalHeight = img.naturalHeight;
  if (!originalWidth || !originalHeight) throw new Error('画像サイズを取得できません');

  // Small, temporary preview canvas avoids repeated full-resolution effects
  // while the user adjusts a selection or strength slider.
  const scale = preview ? Math.min(1, 1200 / Math.max(originalWidth, originalHeight)) : 1;
  const width = Math.max(1, Math.round(originalWidth * scale));
  const height = Math.max(1, Math.round(originalHeight * scale));
  const output = createCanvas(width, height);
  const out = context(output);
  out.drawImage(img, 0, 0, width, height);

  const mosaic = createCanvas(width, height);
  const mosaicCtx = context(mosaic);
  drawMosaicEffect(mosaicCtx, img, width, height, mosaicTileSize(width, height, tileSize), effect);

  if (mode !== 'all' && mode !== 'background') {
    const mask = createCanvas(width, height);
    const ctx = context(mask);
    ctx.scale(width / originalWidth, height / originalHeight);
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#ffffff';
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    if (mode === 'rectangle' && region) {
      const x = Math.min(region.start.x, region.end.x);
      const y = Math.min(region.start.y, region.end.y);
      const w = Math.abs(region.end.x - region.start.x);
      const h = Math.abs(region.end.y - region.start.y);
      if (w < 2 || h < 2) {
        throw new Error('加工する範囲をもう少し大きく指定してください');
      }
      ctx.fillRect(x, y, w, h);
    } else if (mode === 'brush' && strokes.length) {
      for (const stroke of strokes) {
        if (!stroke.points.length) continue;
        ctx.lineWidth = stroke.size;
        ctx.beginPath();
        ctx.moveTo(stroke.points[0].x, stroke.points[0].y);
        if (stroke.points.length === 1) {
          ctx.arc(stroke.points[0].x, stroke.points[0].y, stroke.size / 2, 0, Math.PI * 2);
          ctx.fill();
        } else {
          for (const p of stroke.points.slice(1)) ctx.lineTo(p.x, p.y);
          ctx.stroke();
        }
      }
    } else {
      throw new Error('加工する場所を選んでください');
    }

    mosaicCtx.globalCompositeOperation = 'destination-in';
    mosaicCtx.drawImage(mask, 0, 0);
    mosaicCtx.globalCompositeOperation = 'source-over';
    // Remove original pixels inside the selection before compositing the
    // effect. Transparent processed pixels must not reveal a sharp original.
    out.globalCompositeOperation = 'destination-out';
    out.drawImage(mask, 0, 0);
    out.globalCompositeOperation = 'lighter';
    out.drawImage(mosaic, 0, 0);
    out.globalCompositeOperation = 'source-over';
  } else {
    out.clearRect(0, 0, width, height);
    out.drawImage(mosaic, 0, 0);
  }

  if (mode === 'background') {
    if (!foreground) throw new Error('被写体の自動判定が完了していません');

    // Restore only the original subject pixels on top of the mosaic.
    // Background detection supplies an alpha mask, not replacement RGB.
    const subject = createCanvas(width, height);
    const subjectCtx = context(subject);
    subjectCtx.drawImage(img, 0, 0, width, height);
    subjectCtx.globalCompositeOperation = 'destination-in';
    subjectCtx.drawImage(foreground, 0, 0, width, height);
    subjectCtx.globalCompositeOperation = 'source-over';
    out.drawImage(subject, 0, 0);
  }

  const jpeg = img.src.startsWith('data:image/jpeg') ||
    img.src.startsWith('data:image/jpg');
  return output.toDataURL(preview ? 'image/jpeg' : jpeg ? 'image/jpeg' : 'image/png', 0.87);
}

// Rebuild only inside an explicit mosaic action. The main editor continues
// to render the already flattened src; it never flashes the original.
async function replayMosaic(baseSrc: string, steps: MosaicStep[]): Promise<string> {
  let src = baseSrc;
  for (const step of steps) {
    const img = await loadProcessedImage(src);
    const mask = step.foregroundMask ? await loadProcessedImage(step.foregroundMask) : null;
    src = pixelate(img, step.mode, step.effect, step.tileSize, step.region, step.strokes, mask);
  }
  return src;
}

function subjectMask(foreground: HTMLImageElement, source: HTMLImageElement): string {
  const canvas = createCanvas(source.naturalWidth, source.naturalHeight);
  const ctx = context(canvas);
  ctx.drawImage(foreground, 0, 0, canvas.width, canvas.height);
  // Keep only alpha coverage, not a second copy of the person's RGB pixels.
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/png');
}

function MosaicDialog({
  photo,
  mode: initialMode,
  effect,
  onEffectChange,
  reedit,
  onClose,
}: {
  photo: ImageEl;
  mode: Mode;
  effect: MosaicEffect;
  onEffectChange: (effect: MosaicEffect) => void;
  reedit: boolean;
  onClose: () => void;
}) {
  const savedEdit = photo.mosaicEdit;
  const previousStep = reedit && savedEdit ? savedEdit.steps[savedEdit.steps.length - 1] : undefined;
  const [mode, setMode] = useState<Mode>(previousStep?.mode ?? initialMode);
  const [source, setSource] = useState<HTMLImageElement | null>(null);
  const [effectThumbnails, setEffectThumbnails] = useState<Partial<Record<MosaicEffect, string>>>({});
  const [previewSrc, setPreviewSrc] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const [tileSize, setTileSize] = useState(previousStep?.tileSize ?? 22);
  const [brushPercent, setBrushPercent] = useState(previousStep?.brushPercent ?? 12);
  const [region, setRegion] = useState<Region | null>(previousStep?.region ?? null);
  const [strokes, setStrokes] = useState<Stroke[]>(previousStep?.strokes ?? []);
  const [history, setHistory] = useState<DraftSelection[]>([]);
  const [view, setView] = useState<View>({ width: 0, height: 0 });
  const [camera, setCamera] = useState<Camera>(FIT);
  const [moveMode, setMoveMode] = useState(false);
  const cameraRef = useRef<Camera>(FIT);
  const pointers = useRef(new Map<number, Point>());
  const pinch = useRef<{ distance: number; anchor: Point; zoom: number } | null>(null);
  const suppressDraw = useRef(false);
  const beforeStroke = useRef<DraftSelection | null>(null);
  const pan = useRef<{ point: Point; camera: Camera } | null>(null);
  const spaceRef = useRef<HTMLDivElement>(null);
  const pictureRef = useRef<HTMLDivElement>(null);
  const drawingRef = useRef<number | null>(null);
  const regionStartRef = useRef<Point | null>(null);

  useEffect(() => {
    let valid = true;
    const img = new Image();
    img.onload = () => {
      if (valid) {
        setSource(img);
        setError('');
      }
    };
    img.onerror = () => {
      if (valid) setError('画像の読み込みに失敗しました');
    };
    if (reedit && savedEdit) {
      void replayMosaic(savedEdit.baseSrc, savedEdit.steps.slice(0, -1)).then(src => {
        if (valid) img.src = src;
      }).catch(() => {
        if (valid) setError('モザイクを再編集できませんでした。');
      });
    } else img.src = photo.src;
    return () => {
      valid = false;
      img.onload = null;
      img.onerror = null;
    };
  }, [photo.src, savedEdit, reedit]);

  useEffect(() => {
    if (!source || !spaceRef.current) return;
    const element = spaceRef.current;
    const resize = () => {
      const maxWidth = Math.max(1, element.clientWidth - 8);
      const maxHeight = Math.max(1, element.clientHeight - 8);
      const ratio = Math.min(
        maxWidth / source.naturalWidth,
        maxHeight / source.naturalHeight,
      );
      const next = { width: Math.max(1, Math.round(source.naturalWidth * ratio)),
        height: Math.max(1, Math.round(source.naturalHeight * ratio)) };
      setView((old) => old.width === next.width && old.height === next.height ? old : next);
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    window.addEventListener('resize', resize);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', resize);
    };
  }, [source]);

  const updateCamera = (next: Camera) => {
    const el = spaceRef.current;
    if (!el || !view.width || !view.height) return;
    const zoom = clamp(next.zoom, 1, MAX_ZOOM);
    const maxX = Math.max(0, (view.width * zoom - el.clientWidth) / 2);
    const maxY = Math.max(0, (view.height * zoom - el.clientHeight) / 2);
    const bounded = { zoom, x: clamp(next.x, -maxX, maxX), y: clamp(next.y, -maxY, maxY) };
    cameraRef.current = bounded;
    setCamera(bounded);
  };
  useEffect(() => { updateCamera(cameraRef.current); }, [view.width, view.height]);

  const changeZoom = (factor: number) => {
    if (working || pointers.current.size) return;
    const current = cameraRef.current;
    const zoom = clamp(current.zoom * factor, 1, MAX_ZOOM);
    updateCamera({ zoom, x: current.x * zoom / current.zoom, y: current.y * zoom / current.zoom });
  };

  // Use one high-contrast sample for every style so even a white screenshot
  // shows recognizable patterns. The live preview still uses the user's photo.
  useEffect(() => {
    try {
      const sample = createCanvas(192, 128);
      const ctx = context(sample);
      const colors = ['#e64c86', '#ffd35b', '#207ca5', '#65c6a3', '#7048b6', '#f89b62'];
      for (let y = 0; y < 128; y += 24) {
        for (let x = 0; x < 192; x += 24) {
          ctx.fillStyle = colors[(Math.floor(x / 24) + Math.floor(y / 24) * 2) % colors.length];
          ctx.fillRect(x, y, 24, 24);
        }
      }
      const thumbs: Partial<Record<MosaicEffect, string>> = {};
      for (const option of MOSAIC_EFFECT_OPTIONS) {
        const thumb = createCanvas(192, 128);
        drawMosaicEffect(context(thumb), sample, 192, 128, 30, option.id);
        thumbs[option.id] = thumb.toDataURL('image/png');
      }
      setEffectThumbnails(thumbs);
    } catch {
      setEffectThumbnails({});
    }
  }, []);

  // Show the actual selected-area effect before committing. Background-only
  // needs subject AI and therefore remains unchanged until Apply is pressed.
  useEffect(() => {
    const cachedMask = mode === 'background' ? previousStep?.foregroundMask : undefined;
    if (!source || (mode === 'background' && !cachedMask) ||
        (mode === 'rectangle' && !region) ||
        (mode === 'brush' && strokes.length === 0)) {
      setPreviewSrc(null);
      return;
    }
    let active = true;
    setPreviewSrc(cachedMask ? photo.src : null);
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const mask = cachedMask ? await loadProcessedImage(cachedMask) : null;
          if (!active) return;
          const result = pixelate(source, mode, effect, tileSize, region, strokes, mask, true);
          if (active) setPreviewSrc(result);
        } catch {
          if (active) setPreviewSrc(cachedMask ? photo.src : null);
        }
      })();
    }, 130);
    return () => { active = false; window.clearTimeout(timer); };
  }, [source, mode, effect, tileSize, region, strokes, reedit, previousStep, photo.src]);

  const reset = () => {
    setRegion(null);
    setStrokes([]);
    drawingRef.current = null;
    regionStartRef.current = null;
    setError('');
  };

  const rememberSelection = () => {
    setHistory((previous) => [...previous.slice(-49), { mode, region, strokes }]);
  };

  const undoSelection = () => {
    if (working || drawingRef.current !== null || !history.length) return;
    const previous = history[history.length - 1];
    setMode(previous.mode);
    setRegion(previous.region);
    setStrokes(previous.strokes);
    setHistory((old) => old.slice(0, -1));
    setError('');
  };

  // The global project Undo must not run behind this uncommitted dialog.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!event.shiftKey) undoSelection();
      } else if (event.key === 'Delete' || event.key === 'Backspace') {
        event.stopImmediatePropagation();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [history, working]);

  const changeMode = (next: Mode) => {
    if (next === mode || drawingRef.current !== null) return;
    rememberSelection();
    setMode(next);
    reset();
  };

  const clearSelection = () => {
    if (working || drawingRef.current !== null) return;
    if (mode === 'rectangle' && !region || mode === 'brush' && !strokes.length) return;
    rememberSelection();
    // Entire/background selections become an empty range instead of keeping
    // an invisible full-image effect after Clear.
    if (mode === 'all' || mode === 'background') setMode('rectangle');
    reset();
  };

  const getPoint = (clientX: number, clientY: number): Point | null => {
    if (!source || !pictureRef.current) return null;
    const r = pictureRef.current.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return null;
    return {
      x: Math.max(0, Math.min(source.naturalWidth, (clientX - r.left) / r.width * source.naturalWidth)),
      y: Math.max(0, Math.min(source.naturalHeight, (clientY - r.top) / r.height * source.naturalHeight)),
    };
  };

  const cancelStroke = () => {
    const before = beforeStroke.current;
    if (before) { setRegion(before.region); setStrokes(before.strokes); }
    beforeStroke.current = null;
    drawingRef.current = null;
    regionStartRef.current = null;
  };
  const pinchInfo = () => {
    const [a, b] = Array.from(pointers.current.values());
    const rect = spaceRef.current?.getBoundingClientRect();
    if (!a || !b || !rect) return null;
    return { distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      center: { x: (a.x + b.x) / 2 - rect.left - rect.width / 2,
        y: (a.y + b.y) / 2 - rect.top - rect.height / 2 } };
  };
  const beginPinch = () => {
    const info = pinchInfo();
    const current = cameraRef.current;
    if (info) pinch.current = { distance: info.distance, zoom: current.zoom,
      anchor: { x: (info.center.x - current.x) / current.zoom,
        y: (info.center.y - current.y) / current.zoom } };
  };

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (working || !source || (event.pointerType === 'mouse' && event.button !== 0)) return;
    const point = { x: event.clientX, y: event.clientY };
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, point);
    if (pointers.current.size >= 2) {
      // Switch to navigation without committing a stray first-finger stroke.
      cancelStroke();
      pan.current = null;
      suppressDraw.current = true;
      if (pointers.current.size === 2) beginPinch();
      return;
    }
    if (suppressDraw.current) return;
    if (moveMode || mode === 'all' || mode === 'background') {
      pan.current = { point, camera: cameraRef.current };
      return;
    }
    const rect = pictureRef.current?.getBoundingClientRect();
    if (!rect || point.x < rect.left || point.x > rect.right || point.y < rect.top || point.y > rect.bottom) return;
    const p = getPoint(point.x, point.y);
    if (!p) return;
    if (mode === 'brush' && (strokes.length >= MAX_MOSAIC_STROKES ||
        strokes.reduce((sum, s) => sum + s.points.length, 0) >= MAX_MOSAIC_POINTS)) {
      setError('ブラシの上限です。適用してから追加してください。');
      return;
    }
    beforeStroke.current = { mode, region, strokes };
    drawingRef.current = event.pointerId;
    if (mode === 'rectangle') {
      regionStartRef.current = p;
      setRegion({ start: p, end: p });
    } else {
      const stroke = {
        points: [p],
        size: Math.min(source.naturalWidth, source.naturalHeight) * brushPercent / 100,
      };
      setStrokes((old) => [...old, stroke]);
    }
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(event.pointerId)) return;
    const point = { x: event.clientX, y: event.clientY };
    pointers.current.set(event.pointerId, point);
    event.preventDefault();
    if (pinch.current && pointers.current.size >= 2) {
      const info = pinchInfo();
      if (!info) return;
      const g = pinch.current;
      const zoom = clamp(g.zoom * info.distance / g.distance, 1, MAX_ZOOM);
      updateCamera({ zoom, x: info.center.x - g.anchor.x * zoom, y: info.center.y - g.anchor.y * zoom });
      return;
    }
    if (suppressDraw.current) return;
    if (pan.current) {
      const start = pan.current;
      updateCamera({ zoom: start.camera.zoom, x: start.camera.x + point.x - start.point.x,
        y: start.camera.y + point.y - start.point.y });
      return;
    }
    if (drawingRef.current !== event.pointerId) return;
    const p = getPoint(event.clientX, event.clientY);
    if (!p) return;
    event.preventDefault();
    if (mode === 'rectangle' && regionStartRef.current) {
      setRegion({ start: regionStartRef.current, end: p });
    } else if (mode === 'brush') {
      setStrokes((old) => {
        const last = old.length - 1;
        if (last < 0 || old.reduce((sum, stroke) => sum + stroke.points.length, 0) >= MAX_MOSAIC_POINTS) return old;
        const next = old.slice();
        next[last] = { ...next[last], points: [...next[last].points, p] };
        return next;
      });
    }
  };

  const stopDrawing = (event: React.PointerEvent<HTMLDivElement>, cancelled = false) => {
    if (!pointers.current.has(event.pointerId)) return;
    pointers.current.delete(event.pointerId);
    if (drawingRef.current === event.pointerId) {
      const before = beforeStroke.current;
      const end = getPoint(event.clientX, event.clientY);
      const start = regionStartRef.current;
      if (cancelled || (mode === 'rectangle' && (!start || !end ||
          Math.abs(end.x - start.x) < 2 || Math.abs(end.y - start.y) < 2))) {
        cancelStroke();
      } else {
        if (mode === 'rectangle' && start && end) setRegion({ start, end });
        if (before) setHistory((old) => [...old.slice(-49), before]);
        beforeStroke.current = null;
        drawingRef.current = null;
        regionStartRef.current = null;
      }
    }
    if (pointers.current.size < 2) pinch.current = null;
    else if (suppressDraw.current) beginPinch();
    if (pointers.current.size === 0) {
      suppressDraw.current = false;
      pan.current = null;
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const apply = async () => {
    if (!source || working) return;
    setError('');
    setWorking(true);

    try {
      // 他の加工ではAI不要。「背景だけ」は端末内AIで被写体を判定する。
      // Web版のみモデル取得に通信を利用する場合がある。
      let foreground: HTMLImageElement | null = null;
      let foregroundMask: string | undefined;
      if (mode === 'background') {
        try {
          if (previousStep?.foregroundMask) {
            foregroundMask = previousStep.foregroundMask;
          } else {
            const extracted = await removeBg(source.src);
            foregroundMask = subjectMask(await loadProcessedImage(extracted), source);
          }
          foreground = await loadProcessedImage(foregroundMask);
        } catch (error) {
          console.error('[JOMON pix] 背景だけモザイク: 被写体の検出に失敗', error);
          throw new Error(
            isNativeApp()
              ? '被写体の自動判定に失敗しました。端末の空きメモリを確認して再試行してください。元の写真は変更していません。'
              : '被写体の自動判定に失敗しました。通信状態や端末の空きメモリを確認して再試行してください。元の写真は変更していません。',
          );
        }
      }

      // AI処理中に対象が変わった場合、古い画像で上書きしない。
      const state = useEditor.getState();
      const latest = state.elements.find((el) => el.id === photo.id);
      if (!latest || latest.type !== 'image' ||
          latest.src !== photo.src || latest.mosaicEdit !== savedEdit || latest.locked || latest.hidden) {
        throw new Error('画像が変更されました。画面を閉じて選び直してください');
      }

      const step: MosaicStep = { mode, effect, tileSize, brushPercent, region, strokes,
        ...(foregroundMask ? { foregroundMask } : {}) };
      const edit: MosaicEdit = {
        baseSrc: savedEdit?.baseSrc ?? photo.src,
        steps: [...(reedit ? savedEdit?.steps.slice(0, -1) ?? [] : savedEdit?.steps ?? []), step],
      };
      if (!isMosaicEdit(edit)) throw new Error('モザイクの保存上限です。範囲や回数を減らしてください。');
      const result = pixelate(source, mode, effect, tileSize, region, strokes, foreground);
      // Commit the flattened bitmap and the editable recipe atomically.
      state.endHistoryGroup();
      state.update(photo.id, { src: result, mosaicEdit: edit });
      window.dispatchEvent(new Event('jomon-pix:fit-canvas'));
      if (!await flushAutosave()) {
        alert(uiMessage('加工は反映されましたが、自動保存できません。画像サイズや保存容量を確認してください。'));
      }
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'モザイク加工に失敗しました');
    } finally {
      setWorking(false);
    }
  };

  return createPortal(
    <div
      className="modal-bg"
      role="dialog"
      aria-modal="true"
      aria-label="モザイク加工"
      style={{ zIndex: 100, padding: 10, gridTemplateColumns: 'minmax(0, 1fr)' }}
    >
      <div
        className="modal"
        style={{
          maxWidth: 660,
          minWidth: 0,
          maxHeight: 'calc(100dvh - 20px)',
          overflowY: 'auto',
          gap: 10,
        }}
      >
        <div className="mosaic-dialog-heading">
          <h3>{reedit ? 'モザイクを再編集' : 'モザイク加工'}</h3>
        </div>
        <div className="mosaic-styles" role="group" aria-label="モザイクの種類">
          {MOSAIC_EFFECT_OPTIONS.map((option) => (
            <button
              type="button"
              key={option.id}
              className={`mosaic-style ${effect === option.id ? 'on' : ''}`}
              aria-pressed={effect === option.id}
              disabled={working}
              onClick={() => onEffectChange(option.id)}
            >
              {effectThumbnails[option.id] ? (
                <img src={effectThumbnails[option.id]} alt="" draggable={false} />
              ) : (
                <span className="mosaic-style-placeholder" aria-hidden="true" />
              )}
              <span>{option.label}</span>
            </button>
          ))}
        </div>
        <div
          className="seg"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
            gap: 6,
            marginBottom: 0,
          }}
        >
          {OPTIONS.map((option) => (
            <button
              key={option.id}
              type="button"
              className={mode === option.id ? 'on' : ''}
              disabled={working}
              onClick={() => changeMode(option.id)}
            >
              {option.label}
            </button>
          ))}
        </div>
        {mode === 'background' && !isNativeApp() && (
          <p className="hint-s" style={{ margin: 0 }}>
            初回はAIデータを取得します。
          </p>
        )}

        <div role="group" aria-label="画像の表示倍率" style={{
          display: 'flex', alignItems: 'center', gap: 6, flex: 'none', flexWrap: 'wrap',
        }}>
          <button type="button" className="chip" aria-label="縮小" disabled={working || camera.zoom <= 1}
            onClick={() => changeZoom(1 / 1.5)} style={{ minWidth: 44, minHeight: 44 }}><UiIcon name="minus" size={18}/></button>
          <span style={{ fontSize: 12, fontWeight: 700, minWidth: 40, textAlign: 'center' }}>{Math.round(camera.zoom * 100)}%</span>
          <button type="button" className="chip" aria-label="拡大" disabled={working || camera.zoom >= MAX_ZOOM}
            onClick={() => changeZoom(1.5)} style={{ minWidth: 44, minHeight: 44 }}><UiIcon name="plus" size={18}/></button>
          <button type="button" className="chip" aria-label="全体表示" disabled={working}
            onClick={() => { if (!pointers.current.size) updateCamera(FIT); }} style={{ minHeight: 44 }}><UiIcon name="expand" size={18}/></button>
          <button type="button" className={`chip ${moveMode ? 'on' : ''}`} aria-pressed={moveMode}
            disabled={working} onClick={() => { if (!pointers.current.size) setMoveMode((old) => !old); }}
            style={{ minHeight: 44, marginLeft: 'auto' }}><UiIcon name="move" size={18}/> <span>移動</span></button>
        </div>
        <div
          ref={spaceRef}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={(event) => stopDrawing(event)}
          onPointerCancel={(event) => stopDrawing(event, true)}
          onLostPointerCapture={(event) => stopDrawing(event, true)}
          style={{
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center',
            position: 'relative',
            flex: 'none',
            width: '100%',
            height: 'clamp(200px, 43dvh, 520px)',
            overflow: 'hidden',
            touchAction: 'none',
            userSelect: 'none',
            borderRadius: 12,
            background: '#f7eef4',
            cursor: moveMode ? 'grab' : mode === 'rectangle' || mode === 'brush' ? 'crosshair' : 'default',
          }}
        >
          {source && view.width > 0 ? (
            <div
              ref={pictureRef}
              style={{
                position: 'absolute',
                left: '50%',
                top: '50%',
                width: view.width,
                height: view.height,
                transform: `translate(-50%, -50%) translate(${camera.x}px, ${camera.y}px) scale(${camera.zoom})`,
                transformOrigin: 'center',
                overflow: 'hidden',
                pointerEvents: 'none',
              }}
            >
              <img
                src={previewSrc ?? source.src}
                alt="モザイク対象の写真"
                draggable={false}
                style={{
                  width: '100%',
                  height: '100%',
                  display: 'block',
                  pointerEvents: 'none',
                  userSelect: 'none',
                }}
              />
              <svg
                viewBox={'0 0 ' + source.naturalWidth + ' ' + source.naturalHeight}
                preserveAspectRatio="none"
                style={{
                  position: 'absolute',
                  inset: 0,
                  width: '100%',
                  height: '100%',
                  pointerEvents: 'none',
                }}
              >
                {mode === 'all' && (
                  <rect
                    width={source.naturalWidth}
                    height={source.naturalHeight}
                    fill={previewSrc ? 'transparent' : 'rgba(255,79,163,0.13)'}
                  />
                )}
                {mode === 'rectangle' && region && (
                  <rect
                    x={Math.min(region.start.x, region.end.x)}
                    y={Math.min(region.start.y, region.end.y)}
                    width={Math.abs(region.end.x - region.start.x)}
                    height={Math.abs(region.end.y - region.start.y)}
                    fill={previewSrc ? 'transparent' : 'rgba(255,79,163,0.22)'}
                    stroke="#ff4fa3"
                    strokeWidth={Math.max(2, source.naturalWidth / 320)}
                    strokeDasharray="8 5"
                  />
                )}
                {mode === 'brush' && strokes.map((stroke, i) =>
                  stroke.points.length === 1 ? (
                    <circle
                      key={i}
                      cx={stroke.points[0].x}
                      cy={stroke.points[0].y}
                      r={stroke.size / 2}
                      fill={previewSrc ? 'transparent' : 'rgba(255,79,163,0.45)'}
                    />
                  ) : (
                    <polyline
                      key={i}
                      points={stroke.points.map((p) => p.x + ',' + p.y).join(' ')}
                      fill="none"
                      stroke={previewSrc ? 'transparent' : 'rgba(255,79,163,0.45)'}
                      strokeWidth={stroke.size}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  ),
                )}
              </svg>
            </div>
          ) : (
            <p className="hint-s">写真を読み込み中…</p>
          )}
        </div>

        <div className="mosaic-draft-actions">
          <button type="button" className="chip" aria-label="戻す" disabled={working || !history.length}
            onClick={undoSelection}><UiIcon name="undo" size={18}/><span>戻す</span></button>
          <button type="button" className="chip" disabled={working ||
            (mode === 'rectangle' && !region) || (mode === 'brush' && !strokes.length)}
            onClick={clearSelection}><UiIcon name="eraser" size={18}/><span>全解除</span></button>
        </div>
        {effect !== 'black' && <label className="slider">
          {effect === 'blur' ? 'ぼかしの強さ' : 'モザイクの粗さ'} {Math.round((tileSize - 8) / 52 * 100)}%
          <input
            type="range"
            min={8}
            max={60}
            step={2}
            value={tileSize}
            disabled={working}
            onChange={(e) => setTileSize(Number(e.target.value))}
          />
        </label>}

        {mode === 'brush' && (
          <label className="slider">
            ブラシの太さ {brushPercent}%
            <input
              type="range"
              min={1}
              max={35}
              step={1}
              value={brushPercent}
              disabled={working}
              onChange={(e) => setBrushPercent(Number(e.target.value))}
            />
          </label>
        )}


        {error && (
          <p role="alert" style={{ margin: 0, color: '#c02660', fontSize: 13 }}>
            {error}
          </p>
        )}

        <div className="row" style={{ flexWrap: 'nowrap' }}>
          <button
            type="button"
            className="btn"
            style={{ flex: 1 }}
            disabled={working}
            onClick={onClose}
          >
            キャンセル
          </button>
          <button
            type="button"
            className="btn primary"
            style={{ flex: 1 }}
            disabled={!source || working ||
              (mode === 'rectangle' && !region) ||
              (mode === 'brush' && !strokes.length)}
            onClick={apply}
          >
            {working
              ? mode === 'background' ? '被写体を判定中…' : '加工中…'
              : mode === 'background' ? '背景だけにモザイク' : 'モザイクを適用'}
          </button>
        </div>

      </div>
    </div>,
    document.body,
  );
}

export function MosaicPanel() {
  const { elements, selectedId, select } = useEditor();
  const [mode, setMode] = useState<Mode>('rectangle');
  const [effect, setEffect] = useState<MosaicEffect>('pixel');
  const [open, setOpen] = useState<{ kind: 'add' | 'reedit'; photoId: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const photos = elements.filter(
    (el): el is ImageEl => el.type === 'image' && !el.locked && !el.hidden,
  );
  const selectedElement = elements.find(el => el.id === selectedId);
  const selectedPhotoId = selectedElement?.type === 'image' ? selectedElement.id :
    selectedElement?.type === 'text' || selectedElement?.type === 'sticker' ? selectedElement.parentImageId : undefined;
  const selected = photos.find(el => el.id === selectedPhotoId);
  const blockedPhoto = !!selectedPhotoId && !selected;
  // どのモードも、選択中の写真を処理する。
  // 「背景だけ」はキャンバスの最背面画像という意味ではない。
  const target = blockedPhoto ? undefined : selected ?? (photos.length === 1 ? photos[0] : undefined);
  const edit = target?.mosaicEdit;
  const dialogPhoto = open ? photos.find(photo => photo.id === open.photoId) : undefined;
  useEffect(() => { if (open && !dialogPhoto) setOpen(null); }, [open, dialogPhoto]);
  const restoreMosaic = async (all: boolean) => {
    if (!target || !edit || busy || !isMosaicEdit(edit)) return;
    setBusy(true);
    setError('');
    try {
      const steps = all ? [] : edit.steps.slice(0, -1);
      const src = await replayMosaic(edit.baseSrc, steps);
      const state = useEditor.getState();
      const latest = state.elements.find(el => el.id === target.id);
      if (!latest || latest.type !== 'image' || latest.src !== target.src ||
          latest.mosaicEdit !== edit || latest.locked || latest.hidden) {
        throw new Error('画像が変更されました。画面を閉じて選び直してください');
      }
      state.endHistoryGroup();
      state.update(target.id, { src, mosaicEdit: steps.length ? { baseSrc: edit.baseSrc, steps } : undefined });
      if (!await flushAutosave()) {
        setError('加工は反映されましたが、自動保存できません。画像サイズや保存容量を確認してください。');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'モザイクを解除できませんでした。');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div
        className="seg"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
          gap: 6,
        }}
      >
        {OPTIONS.map((option) => (
          <button
            key={option.id}
            type="button"
            className={mode === option.id ? 'on' : ''}
            onClick={() => setMode(option.id)}
          >
            {option.label}
          </button>
        ))}
      </div>
      {photos.length === 0 ? (
        <p className="hint-s">{blockedPhoto || elements.some(el => el.type === 'image') ? '写真のロック・非表示を解除してください。' : '先に写真を追加してください。'}</p>
      ) : (
        <>
          {(photos.length > 1 || blockedPhoto) && (
            <>
              <div className="label">写真を選択</div>
              <div className="row" style={{ flexWrap: 'nowrap', overflowX: 'auto' }}>
                {photos.map((photo) => (
                  <button
                    key={photo.id}
                    type="button"
                    aria-label={getPhotoLabel(elements, photo.id) + 'を選択'}
                    aria-pressed={photo.id === target?.id}
                    onClick={() => select(photo.id)}
                    style={{
                      flex: '0 0 auto',
                      width: 62,
                      padding: 4,
                      border: photo.id === target?.id
                        ? '2px solid #ff4fa3' : '2px solid transparent',
                      borderRadius: 12,
                      background: '#fff',
                    }}
                  >
                    <img
                      src={photo.src}
                      alt=""
                      style={{ display: 'block', width: 50, height: 50, objectFit: 'contain' }}
                    />
                    <span style={{ fontSize: 10 }}>{getPhotoLabel(elements, photo.id)}</span>
                  </button>
                ))}
              </div>
            </>
          )}
          {blockedPhoto && <p className="hint-s">写真のロック・非表示を解除してください。</p>}
          <button
            type="button"
            className="big-btn"
            disabled={!target || busy || (edit?.steps.length ?? 0) >= MAX_MOSAIC_STEPS}
            onClick={() => target && setOpen({ kind: 'add', photoId: target.id })}
          >
            <UiIcon name="grid" size={18}/> <span>{mode === 'all'
              ? '全体にモザイク'
              : mode === 'background'
                ? '背景だけモザイク'
                : '範囲を指定'}</span>
          </button>
          {edit && <div className="mosaic-draft-actions mosaic-saved-actions" role="group" aria-label="適用済みモザイク">
            <button type="button" className="chip" disabled={busy} onClick={() => void restoreMosaic(false)}>
              <UiIcon name="undo" size={18}/><span>モザイクを戻す</span></button>
            <button type="button" className="chip" aria-label="この写真のモザイクを全部解除" disabled={busy} onClick={() => void restoreMosaic(true)}>
              <UiIcon name="eraser" size={18}/><span>全解除</span></button>
            <button type="button" className="chip" disabled={busy} onClick={() => {
              const last = edit.steps[edit.steps.length - 1];
              if (!last) return;
              setEffect(last.effect);
              if (target) setOpen({ kind: 'reedit', photoId: target.id });
            }}><UiIcon name="pencil" size={18}/><span>再編集</span></button>
          </div>}
          {busy && <p role="status" className="hint-s">加工中…</p>}
          {error && <p role="alert" className="hint-s">{error}</p>}
          {(edit?.steps.length ?? 0) >= MAX_MOSAIC_STEPS && <p className="hint-s">モザイクの保存上限です。再編集または解除してください。</p>}
        </>
      )}
      {open && dialogPhoto && (
        <MosaicDialog
          key={dialogPhoto.id + ':' + mode + ':' + open.kind}
          reedit={open.kind === 'reedit'}
          photo={dialogPhoto}
          mode={mode}
          effect={effect}
          onEffectChange={setEffect}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );
}
