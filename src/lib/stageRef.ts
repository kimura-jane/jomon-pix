
import type Konva from 'konva';
import { useEditor } from '../store';
import { sceneSrc } from './scenePresets';
import { beautySignature } from './beautyProcessor';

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

// 完成画像をPNG Blobとして書き出す。
export async function exportBlob(): Promise<Blob> {
  const stage = stageRef.current;

  if (!stage) {
    throw new Error(
      'キャンバスが見つかりません',
    );
  }

  const scale = stage.scaleX();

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
    !allImagesReady(stage)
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

    const result = await stage.toBlob({
      pixelRatio: 2 / scale,
      mimeType: 'image/png',
    });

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
