
import { useEditor, newId, type CanvasPreset } from '../store';
import { CANVAS_SIZES, photoCanvasSize, fitScale, type FitMode } from './canvasSizes';
import type { TextEl, SpeechBubbleStyle } from '../types';
import type { LibrarySticker } from './stickers';
import { findAttachmentPhoto } from './photoAttachments';

const base = () => ({
  id: newId(),
  x: 150,
  y: 150,
  rotation: 0,
  scaleX: 1,
  scaleY: 1,
  opacity: 1,
});

// 写真を縮小して自動保存できるデータURLに変換
export function prepareImageFromFile(
  file: File,
  max = 1400,
): Promise<{
  src: string;
  w: number;
  h: number;
  sourceWidth: number;
  sourceHeight: number;
}> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();

    img.onload = () => {
      try {
        const r = Math.min(
          1,
          max / Math.max(img.width, img.height),
        );

        const w = Math.max(
          1,
          Math.round(img.width * r),
        );

        const h = Math.max(
          1,
          Math.round(img.height * r),
        );

        const canvas = document.createElement('canvas');

        canvas.width = w;
        canvas.height = h;

        const ctx = canvas.getContext('2d');

        if (!ctx) {
          throw new Error('画像を処理できません');
        }

        ctx.drawImage(img, 0, 0, w, h);

        const usePng =
          file.type === 'image/png' ||
          file.type === 'image/webp';

        const src = canvas.toDataURL(
          usePng ? 'image/png' : 'image/jpeg',
          0.85,
        );

        resolve({ src, w, h, sourceWidth: img.naturalWidth, sourceHeight: img.naturalHeight });
      } catch (error) {
        reject(error);
      } finally {
        URL.revokeObjectURL(url);
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('写真を読み込めませんでした'));
    };

    img.src = url;
  });
}

export type PreparedPhoto = Awaited<ReturnType<typeof prepareImageFromFile>>;
export type PhotoImportPreset = Exclude<CanvasPreset, 'custom'> | 'current';

// The first photo fills the chosen canvas without stretching or manual scaling.
// Subsequent photos are placed as separate layers, without hiding existing work.
export function addPreparedPhotos(photos: PreparedPhoto[], preset: PhotoImportPreset, mode: FitMode = 'contain') {
  if (!photos.length) return;
  const editor = useEditor.getState();
  const first = photos[0];
  const size = preset === 'current'
    ? { width: editor.canvasWidth, height: editor.canvasHeight }
    : preset === 'photo' ? photoCanvasSize(first.w, first.h) : CANVAS_SIZES[preset];
  const items = photos.map((photo, index) => {
    const fill = !editor.elements.length && index === 0;
    const r = fill
      ? fitScale({ width: photo.w, height: photo.h }, size, mode)
      : Math.min(1, 500 / Math.max(photo.w, photo.h), size.width / photo.w, size.height / photo.h);
    const width = photo.w * r, height = photo.h * r;
    return {
      ...base(), type: 'image' as const, src: photo.src, width, height,
      sourceWidth: photo.sourceWidth, sourceHeight: photo.sourceHeight,
      // The first photo is centered even when keeping the current canvas. Existing
      // collages retain the separate-layer placement behavior.
      x: fill ? (size.width - width) / 2 : Math.max(0, Math.min(150, size.width - width)),
      y: fill ? (size.height - height) / 2 : Math.max(0, Math.min(150, size.height - height)),
      filter: 'none' as const,
    };
  });
  editor.addPhotos(items, preset === 'current' ? undefined : { preset, size });
}

// 通常スタンプの初期サイズと「標準」ボタンの共通基準。
export const DEFAULT_STICKER_PERCENT = 20;
export const DEFAULT_HAIR_STICKER_PERCENT = 42;

// キャンバスに合わせてスタンプの初期サイズを決定
function getStickerPlacement(percent = DEFAULT_STICKER_PERCENT) {
  const editor = useEditor.getState();
  const photo = findAttachmentPhoto(editor.elements, editor.selectedId);

  // 写真がある場合、新規スタンプはその写真の中に配置する。
  // 写真がなければ従来通りキャンバスのスタンプとして追加する。
  const shorterSide = photo
    ? Math.min(photo.width, photo.height)
    : Math.min(editor.canvasWidth, editor.canvasHeight);

  const size = Math.min(
    520,
    Math.max(1, Math.round(shorterSide * percent / 100)),
  );

  const width = photo ? photo.width : editor.canvasWidth;
  const height = photo ? photo.height : editor.canvasHeight;

  return {
    size,
    x: Math.round((width - size) / 2),
    y: Math.round((height - size) / 2),
    ...(photo ? { parentImageId: photo.id } : {}),
  };
}

// 既存の絵文字スタンプを追加
export function addSticker(emoji: string) {
  if (!emoji) return;

  const placement = getStickerPlacement();

  useEditor.getState().add({
    ...base(),
    ...placement,
    type: 'sticker',
    emoji,
  });
}

// 犬・埴輪・土偶・顔デコなどの
// イラストスタンプを追加
export function addLibrarySticker(
  sticker: LibrarySticker,
) {
  // 絵文字は従来方式で追加する
  if (sticker.kind === 'emoji') {
    if (sticker.emoji) {
      addSticker(sticker.emoji);
    }
    return;
  }

  // SVGデータがない場合は何もしない
  if (!sticker.src) return;

  const placement = getStickerPlacement();

  useEditor.getState().add({
    ...base(),
    ...placement,
    type: 'sticker',
    emoji: '',
    src: sticker.src,
    label: sticker.label,
  });
}

// Hairstyles are trial choices, not layers to pile up.
export function addOrReplaceHairSticker(sticker: LibrarySticker): boolean {
  if (!sticker.src) return false;
  const placement = getStickerPlacement(DEFAULT_HAIR_STICKER_PERCENT);
  return useEditor.getState().setHairSticker({
    ...base(),
    ...placement,
    type: 'sticker',
    emoji: '',
    src: sticker.src,
    label: sticker.label,
  });
}

// 文字を追加
export function addText(preset?: Partial<TextEl>) {
  const state = useEditor.getState();
  const photo = findAttachmentPhoto(state.elements, state.selectedId);

  useEditor.getState().add({
    ...base(),
    x: photo ? Math.round(photo.width * 0.25) : 200,
    y: photo ? Math.round(photo.height * 0.5) : 340,
    ...(photo ? { parentImageId: photo.id } : {}),
    type: 'text',
    text: 'テキスト',
    fontFamily: 'Hachi Maru Pop',
    fontSize: 56,
    fill: '#ff4fa3',
    stroke: '#ffffff',
    strokeWidth: 6,
    glow: '',
    letterSpacing: 0,
    vertical: false,
    align: 'center',
    ...preset,
  });
}

// 吹き出しも文字レイヤーとして保存し、移動・拡大・Undoに対応させる。
export function addSpeechBubble(style: SpeechBubbleStyle) {
  addText({
    text: 'セリフを入力',
    fontFamily: 'Hachi Maru Pop',
    fontSize: 32,
    fill: '#262031',
    stroke: '',
    strokeWidth: 0,
    glow: '',
    letterSpacing: 0,
    vertical: false,
    align: 'center',
    bubble: {
      style, background: '#ffffff', outline: '#33283b',
      tail: 'left', width: 300,
    },
  });
}
