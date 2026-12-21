
import type Konva from 'konva';
import { useEditor } from '../store';
import { sceneSrc } from './scenePresets';
import { beautySignature } from './beautyProcessor';
import { limitExportSize, OUTPUT_SIZES, SIZE_LABELS, fitScale, type ArtBounds, type FitMode, type Size, type FixedCanvasPreset } from './canvasSizes';

export const CANVAS_W = 800;
export const CANVAS_H = 800;

export const stageRef: {
  current: Konva.Stage | null;
} = {
  current: null,
};

const IMAGE_WAIT_TIMEOUT = 15000;
const IMAGE_CHECK_INTERVAL = 80;

// 表示対象の写真・画像スタンプが
// 実際に描画可能な状態か確認する。
function allImagesReady(stage: Konva.Stage): boolean {
  const state = useEditor.getState();
  const elements = state.elements;

  // Scene images load asynchronously just like ordinary photo stickers.
  // Never export a PNG with a blank backdrop while the selected scene is loading.
  if (state.sceneBackground !== 'none') {
    const node = stage.findOne('.scene-art');
    if (!node || node.getClassName() !== 'Image') return false;
    const image = (node as Konva.Image).image();
    const source = sceneSrc(state.sceneBackground);
    if (
      !(image instanceof HTMLImageElement) ||
      !image.complete ||
      image.naturalWidth <= 0 ||
      image.naturalHeight <= 0 ||
      !source ||
      !image.src.endsWith(source)
    ) return false;
  }

  return elements.every((el) => {
    if (el.hidden) return true;
    // 親写真を非表示にした場合、内側のスタンプ画像も描画されない。
    if ((el.type === 'sticker' || el.type === 'text') && el.parentImageId) {
      const photo = elements.find(
        (item) => item.id === el.parentImageId && item.type === 'image',
      );
      if (photo?.hidden) return true;
    }

    const isImage =
      el.type === 'image' ||
      (el.type === 'sticker' && !!el.src);

    if (!isImage) return true;

    const node = stage.findOne(`#${el.id}`);

    // 写真は「画像＋ペン描画」のGroupとして管理する。
    // スタンプは従来どおりImageノード。
    const imageNode = node?.getClassName() === 'Group'
      ? (node as Konva.Group).findOne('Image')
      : node;

    if (!imageNode || imageNode.getClassName() !== 'Image') {
      return false;
    }

    const image = (imageNode as Konva.Image).image();
    const isHTMLImage = image instanceof HTMLImageElement;
    const isCanvas = image instanceof HTMLCanvasElement;

    if (!isHTMLImage && !isCanvas) return false;
    if (isHTMLImage && (
      !image.complete ||
      image.naturalWidth <= 0 ||
      image.naturalHeight <= 0
    )) return false;
    if (isCanvas && (image.width <= 0 || image.height <= 0)) return false;

    // The rendered preview includes both numeric Beauty settings and cosmetic presets.
    // A cosmetics-only photo is a Canvas, not an HTMLImageElement; using the
    // two-argument signature incorrectly treats it as unprocessed and times out.
    const beautyKey = el.type === 'image'
      ? beautySignature(el.beauty, el.beautyFaceOverrides, el.makeupStyle, el.makeupFaceStyles, el.makeupStrength, el.makeupFaceStrengths)
      : 'none';
    if (beautyKey !== 'none') {
      // Reject a stale/pending beauty bitmap even when its old photo
      // is already loaded. No unprocessed PNG can escape while sliders move.
      if (
        imageNode.getAttr('beautySignature') !== beautyKey ||
        imageNode.getAttr('beautySource') !== el.src
      ) return false;
    } else if (
      // The existing photo/sticker consistency check remains unchanged.
      !isHTMLImage ||
      (!!el.src && el.src.startsWith('data:') && image.src !== el.src)
    ) {
      return false;
    }

    return true;
  });
}

// 非同期で読み込み中の画像を待つ。
// 無期限には待たず、時間切れなら保存を中止する。
function waitForImages(stage: Konva.Stage): Promise<void> {
  return new Promise((resolve, reject) => {
    const startedAt = Date.now();

    const check = () => {
      if (stageRef.current !== stage) {
        reject(
          new Error(
            'キャンバスが変更されました。もう一度保存してください。',
          ),
        );
        return;
      }

      if (allImagesReady(stage)) {
        resolve();
        return;
      }

      if (
        Date.now() - startedAt >= IMAGE_WAIT_TIMEOUT
      ) {
        reject(
          new Error(
            '写真またはスタンプの読み込みが完了しませんでした。画像を確認して、もう一度保存してください。',
          ),
        );
        return;
      }

      setTimeout(check, IMAGE_CHECK_INTERVAL);
    };

    check();
  });
}

// ReactとKonvaの描画が反映されるように
// ブラウザの描画タイミングを待つ。
function nextPaint(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => resolve());
    });
  });
}

// Konva already knows the real bounds of rotated photos, strokes, attached
// stickers and styled text. Use them rather than guessing text dimensions.
export function getCanvasArtBounds(): ArtBounds | undefined {
  const stage = stageRef.current;
  if (!stage) return;
  const state = useEditor.getState();
  const roots = state.elements.filter(el => !el.hidden &&
    !((el.type === 'text' || el.type === 'sticker') && el.parentImageId &&
      state.elements.some(parent => parent.id === el.parentImageId && parent.type === 'image')));
  if (!roots.length) return;
  const rects: ArtBounds[] = [];
  for (const el of roots) {
    const node = stage.findOne('#' + el.id);
    if (!node) return;
    const rect = node.getClientRect({ relativeTo: stage });
    if (![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite)) return;
    if (rect.width > 0 && rect.height > 0) rects.push(rect);
  }
  if (!rects.length) return;
  const x = Math.min(...rects.map(rect => rect.x));
  const y = Math.min(...rects.map(rect => rect.y));
  const width = Math.max(...rects.map(rect => rect.x + rect.width)) - x;
  const height = Math.max(...rects.map(rect => rect.y + rect.height)) - y;
  if (width > 0 && height > 0) return { x, y, width, height };
}

export type ExportOption = {
  id: 'current' | 'photo' | FixedCanvasPreset;
  label: string;
  size: Size;
};

export function getExportOptions() {
  const state = useEditor.getState();
  const photos = state.elements.filter(el => el.type === 'image' && !el.hidden);
  const photo = photos.find(el => el.id === state.selectedId) ?? photos[0];
  const current = limitExportSize(state.canvasWidth * 2, state.canvasHeight * 2);
  const options: ExportOption[] = [{ id: 'current', label: '現在のサイズ', size: current }];
  if (photo?.type === 'image') {
    // Older projects don't contain original pixel dimensions. Use their
    // actual retained bitmap rather than claiming to know the lost originals.
    const group = stageRef.current?.findOne('#' + photo.id);
    const bitmap = (group?.getClassName() === 'Group'
      ? (group as Konva.Group).findOne('Image') : undefined) as Konva.Image | undefined;
    const image = bitmap?.image();
    const storedWidth = image instanceof HTMLImageElement ? image.naturalWidth
      : image instanceof HTMLCanvasElement ? image.width : photo.width;
    const storedHeight = image instanceof HTMLImageElement ? image.naturalHeight
      : image instanceof HTMLCanvasElement ? image.height : photo.height;
    const valid = (value: number | undefined): value is number =>
      typeof value === 'number' && Number.isFinite(value) && value > 0;
    const original = valid(photo.sourceWidth) && valid(photo.sourceHeight);
    const width = original ? photo.sourceWidth! : storedWidth;
    const height = original ? photo.sourceHeight! : storedHeight;
    if (valid(width) && valid(height)) {
      const size = limitExportSize(width, height);
      options.unshift({ id: 'photo', label: original && size.width === width && size.height === height
        ? '元画像サイズ' : '写真に合わせる', size });
    }
  }
  for (const preset of Object.keys(OUTPUT_SIZES) as FixedCanvasPreset[]) {
    options.push({ id: preset, label: SIZE_LABELS[preset], size: OUTPUT_SIZES[preset] });
  }
  // A new photo-fit project exports at the source pixel dimensions by default,
  // while collages and fixed-ratio projects retain their existing export size.
  const photoOption = options.find(option => option.id === 'photo');
  const initial = state.canvasPreset === 'photo' && photos.length === 1 && photoOption &&
    Math.abs(photoOption.size.width / photoOption.size.height /
      (state.canvasWidth / state.canvasHeight) - 1) < .01 ? photoOption : options.find(option => option.id === 'current')!;
  return { options, initial };
}

// 完成画像をPNG Blobとして書き出す。
export async function exportBlob(requestedSize?: Size, mode: FitMode = 'contain'): Promise<Blob> {
  const stage = stageRef.current;

  if (!stage) {
    throw new Error(
      'キャンバスが見つかりません',
    );
  }

  const scale = stage.scaleX();
  const { canvasWidth, canvasHeight, bgColor } = useEditor.getState();
  const size = requestedSize ?? limitExportSize(canvasWidth * 2, canvasHeight * 2);

  if (
    !Number.isFinite(scale) ||
    scale <= 0
  ) {
    throw new Error(
      'キャンバスの倍率が正しくありません',
    );
  }

  // Export after web fonts settle, so text does not unexpectedly change
  // between the editor and the saved PNG.
  if (document.fonts) await document.fonts.ready;

  // 写真と画像スタンプがすべて読み込まれるまで待機
  await waitForImages(stage);

  // React側の画像表示とKonva側の描画を同期
  await nextPaint();

  if (
    stageRef.current !== stage ||
    !allImagesReady(stage) ||
    useEditor.getState().canvasWidth !== canvasWidth ||
    useEditor.getState().canvasHeight !== canvasHeight
  ) {
    throw new Error(
      '画像の状態が変更されました。もう一度保存してください。',
    );
  }

  const transformer = stage.findOne('Transformer');
  const wasVisible = transformer?.visible() ?? false;

  try {
    // 選択枠や操作ハンドルを完成画像に含めない
    transformer?.hide();
    stage.draw();

    // Render the edited stage, not the original image; never remove mosaic
    // or other edits. Fit keeps the full canvas; Fill explicitly crops its center.
    const ratio = Math.max(fitScale({ width: canvasWidth, height: canvasHeight }, size, mode),
      1.001 / Math.min(canvasWidth, canvasHeight));
    // For full-bleed output render only the centered crop, not a potentially
    // huge intermediate bitmap. All coordinates are in stage-display pixels.
    const cropWidth = Math.min(canvasWidth, size.width / ratio);
    const cropHeight = Math.min(canvasHeight, size.height / ratio);
    const rendered = stage.toCanvas(mode === 'cover' ? {
      x: (canvasWidth - cropWidth) * scale / 2,
      y: (canvasHeight - cropHeight) * scale / 2,
      width: cropWidth * scale,
      height: cropHeight * scale,
      pixelRatio: ratio / scale,
    } : { pixelRatio: ratio / scale });
    let output = rendered;
    if (rendered.width !== size.width || rendered.height !== size.height) {
      output = document.createElement('canvas');
      output.width = size.width;
      output.height = size.height;
      const ctx = output.getContext('2d');
      if (!ctx) throw new Error('PNG canvas unavailable');
      ctx.fillStyle = bgColor;
      ctx.fillRect(0, 0, output.width, output.height);
      const fit = fitScale({ width: rendered.width, height: rendered.height }, size, mode);
      const w = Math.round(rendered.width * fit), h = Math.round(rendered.height * fit);
      ctx.drawImage(rendered, Math.round((output.width - w) / 2),
        Math.round((output.height - h) / 2), w, h);
      rendered.width = rendered.height = 1;
    }
    const result = await new Promise<Blob | null>(resolve => output.toBlob(resolve, 'image/png'));
    output.width = output.height = 1;

    if (
      !(result instanceof Blob) ||
      result.size === 0
    ) {
      throw new Error(
        '画像データを作成できませんでした',
      );
    }

    return result;
  } catch (error) {
    console.error(
      '[JOMON PIX] PNG出力エラー:',
      error,
    );

    throw new Error(
      'PNG画像の作成に失敗しました。画像の枚数やサイズを確認して、もう一度保存してください。',
    );
  } finally {
    // 保存成功・失敗にかかわらず
    // 編集用の選択枠を元の表示状態に戻す
    if (wasVisible) {
      transformer?.show();
    } else {
      transformer?.hide();
    }

    if (stageRef.current === stage) {
      stage.draw();
    }
  }
}
