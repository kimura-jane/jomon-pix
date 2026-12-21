import { UiIcon } from './UiIcon';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { getUiLanguage, onUiLanguageChange, setUiLanguage, translateUiText, uiMessage } from '../lib/uiLanguage';
import { flushAutosave, useAutosaveStatus, useEditor, type CanvasPreset } from '../store';
import { exportBlob, getExportOptions, type ExportOption } from '../lib/stageRef';
import { SaveModal } from './SaveModal';
import { AppIconPicker } from './AppIconPicker';
import { isNativeApp, shareNativeFile } from '../lib/nativeFileShare';
import type { CanvasEl } from '../types';
import { isMosaicEdit } from '../lib/mosaicEdit';
import { SCENE_IDS, SOCIAL_IDS, type SceneId, type SocialId } from '../lib/scenePresets';

type Artwork = {
  elements: CanvasEl[];
  bgColor: string;
  sceneBackground: SceneId;
  socialTemplate: SocialId;
  canvasPreset: CanvasPreset;
  canvasWidth: number;
  canvasHeight: number;
};

type Backup = {
  app: 'JOMON pix';
  formatVersion: 1;
  exportedAt: string;
  artwork: Artwork;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

// Generated SVG stickers may begin with encoded whitespace (%0A, %20).
// Parse and restrict their markup instead of requiring "<svg" at byte zero
// or accepting arbitrary active content from an imported JSON backup.
const SAFE_SVG_TAGS = new Set([
  'svg', 'g', 'path', 'circle', 'rect', 'ellipse', 'line',
  'polygon', 'polyline', 'defs', 'lineargradient',
  'radialgradient', 'stop', 'clippath', 'mask',
]);

function isSafeSvgSource(value: string): boolean {
  if (value.length > 250_000 ||
      !/^data:image\/svg\+xml(?:;charset=utf-8)?,/i.test(value)) return false;
  let markup: string;
  try {
    markup = decodeURIComponent(value.slice(value.indexOf(',') + 1));
  } catch {
    return false;
  }
  if (!/^\s*<svg(?:\s|>)/i.test(markup) ||
      /<!DOCTYPE|<!ENTITY|<\?(?!xml\b)/i.test(markup)) return false;
  const svg = new DOMParser().parseFromString(markup, 'image/svg+xml');
  const root = svg.documentElement;
  if (root.localName !== 'svg' ||
      root.namespaceURI !== 'http://www.w3.org/2000/svg' ||
      svg.getElementsByTagName('parsererror').length > 0) return false;

  const elements = [root, ...Array.from(root.querySelectorAll('*'))];
  if (elements.length > 2500) return false;
  return elements.every((element) => {
    if (!SAFE_SVG_TAGS.has(element.localName.toLowerCase()) ||
        element.namespaceURI !== 'http://www.w3.org/2000/svg') return false;
    return Array.from(element.attributes).every(({ name, value: attrValue }) => {
      if (/^on/i.test(name) || /^(?:href|xlink:href|src|style)$/i.test(name))
        return false;
      // Only references to local gradient/mask IDs are permitted.
      if (/url\s*\(/i.test(attrValue) &&
          !/^url\(\s*['"]?#[a-zA-Z0-9_-]+['"]?\s*\)$/i.test(attrValue))
        return false;
      return true;
    });
  });
}

function isImageSource(value: unknown): value is string {
  return typeof value === 'string' &&
    (/^data:image\/(?:png|jpe?g|webp|gif);base64,/i.test(value) ||
      isSafeSvgSource(value));
}

// Backups may contain paths to stickers bundled with this app. Only permit
// known local asset layouts, never arbitrary local files or traversal paths.
const BUNDLED_STICKER = /^\/(?:jomon-pix\/)?stickers\/(?:taf-dog\/(?:v[23]\/)?taf_dog_(?:0[1-9]|1[0-9]|20)|archaeology\/v1\/(?:haniwa\/h(?:0[1-9]|10)|dogu\/d(?:0[1-9]|10)))\.webp$/;

// Only allow the exact bundled hairstyle paths in imported project backups.
const BUNDLED_HAIR = /^\/(?:jomon-pix\/)?stickers\/hair\/v2\/(?:bob|long|pixie|wave|layered|bangs|flattop|afro|pompadour)-(?:black|dark-brown|brown|blonde|ash|copper|pink|silver)\.webp$/;

function isStickerSource(value: unknown): value is string {
  return isImageSource(value) ||
    (typeof value === 'string' && (BUNDLED_STICKER.test(value) || BUNDLED_HAIR.test(value)));
}

function normalizeStickerSource(src: string | undefined): string | undefined {
  if (!src || (!BUNDLED_STICKER.test(src) && !BUNDLED_HAIR.test(src))) return src;
  return src.replace(/^\/(?:jomon-pix\/)?stickers\//,
    `${import.meta.env.BASE_URL}stickers/`);
}

function isImageFrame(value: unknown): boolean {
  return isRecord(value) &&
    ['none', 'simple', 'double', 'polaroid', 'film', 'album', 'neon', 'magazine']
      .includes(String(value.style)) &&
    typeof value.color === 'string' &&
    /^#[0-9a-fA-F]{6}$/.test(value.color) &&
    isFiniteNumber(value.size) &&
    value.size >= 2 &&
    value.size <= 18;
}

const BEAUTY_SETTING_NAMES = [
  'smooth', 'bright', 'warmth', 'slim', 'chin', 'eyes', 'lip', 'blush',
] as const;
const OPTIONAL_LEG_SETTING_NAMES = ['legSlim', 'legLength'] as const;

function isBeautySettings(value: unknown): boolean {
  return isRecord(value) &&
    BEAUTY_SETTING_NAMES.every((name) =>
      isFiniteNumber(value[name]) && value[name] >= 0 && value[name] <= 100
    ) &&
    OPTIONAL_LEG_SETTING_NAMES.every((name) =>
      value[name] === undefined ||
      (isFiniteNumber(value[name]) && value[name] >= 0 && value[name] <= 100)
    );
}

function isBeautyFaceOverrides(value: unknown): boolean {
  if (!isRecord(value) || Object.keys(value).length > 10) return false;
  return Object.entries(value).every(([key, patch]) =>
    /^(?:[0-9]|10)$/.test(key) &&
    isRecord(patch) &&
    Object.keys(patch).every((field) =>
      BEAUTY_SETTING_NAMES.some((allowed) => allowed === field) &&
      isFiniteNumber(patch[field]) &&
      patch[field] >= 0 && patch[field] <= 100));
}

const MAKEUP_STYLE_IDS = ['natural', 'idol', 'gyaru', 'pien', 'korean', 'y2k'];
function isMakeupStyle(value: unknown): boolean {
  return typeof value === 'string' && MAKEUP_STYLE_IDS.includes(value);
}
function isMakeupFaceStyles(value: unknown): boolean {
  return isRecord(value) && Object.keys(value).length <= 10 &&
    Object.entries(value).every(([key, style]) =>
      /^(?:[0-9])$/.test(key) && (style === 'none' || isMakeupStyle(style)));
}

function isImageStroke(value: unknown): boolean {
  return isRecord(value) &&
    typeof value.id === 'string' && value.id.length > 0 && value.id.length <= 200 &&
    Array.isArray(value.points) && value.points.length >= 4 &&
    value.points.length <= 10000 && value.points.length % 2 === 0 &&
    value.points.every(isFiniteNumber) &&
    typeof value.color === 'string' && value.color.length <= 100 &&
    isFiniteNumber(value.width) && value.width > 0 && value.width <= 1000 &&
    isFiniteNumber(value.opacity) && value.opacity >= 0 && value.opacity <= 1 &&
    ['pen', 'marker', 'dashed', 'neon', 'dotted', 'rainbow', 'sparkle']
      .includes(String(value.penStyle));
}

function isSpeechBubble(value: unknown): boolean {
  return isRecord(value) &&
    ['round', 'jagged', 'cloud', 'chat'].includes(String(value.style)) &&
    typeof value.background === 'string' &&
    /^#[0-9a-fA-F]{6}$/.test(value.background) &&
    typeof value.outline === 'string' &&
    /^#[0-9a-fA-F]{6}$/.test(value.outline) &&
    ['left', 'right'].includes(String(value.tail)) &&
    isFiniteNumber(value.width) && value.width >= 160 && value.width <= 500;
}

function isHairAutoPlacement(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return ['x', 'y', 'size', 'rotation'].every((key) =>
    isFiniteNumber(value[key]) &&
    Math.abs(value[key] as number) < 100000) &&
    isFiniteNumber(value.size) && value.size > 0;
}

function isHairRetouch(value: unknown): boolean {
  return isRecord(value) &&
    typeof value.src === 'string' &&
    value.src.length < 2_500_000 &&
    /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(value.src) &&
    typeof value.sourceKey === 'string' &&
    /^[0-9a-z]+-[0-9a-z]+$/.test(value.sourceKey) &&
    ['x', 'y', 'width', 'height'].every((key) =>
      isFiniteNumber(value[key]) &&
      Math.abs(value[key] as number) < 10000) &&
    (value.width as number) > 0 && (value.height as number) > 0;
}

function isParentReference(value: Record<string, unknown>): boolean {
  return value.parentImageId === undefined ||
    (typeof value.parentImageId === 'string' &&
      value.parentImageId.length > 0 && value.parentImageId.length <= 200);
}

function isCanvasElement(value: unknown): value is CanvasEl {
  if (!isRecord(value)) return false;

  if (
    typeof value.id !== 'string' ||
    value.id.length === 0 ||
    value.id.length > 200 ||
    !isFiniteNumber(value.x) ||
    !isFiniteNumber(value.y) ||
    !isFiniteNumber(value.rotation) ||
    !isFiniteNumber(value.scaleX) ||
    !isFiniteNumber(value.scaleY) ||
    !isFiniteNumber(value.opacity) ||
    value.opacity < 0 ||
    value.opacity > 1 ||
    (value.hidden !== undefined && typeof value.hidden !== 'boolean') ||
    (value.locked !== undefined && typeof value.locked !== 'boolean') ||
    (value.transformLocked !== undefined && typeof value.transformLocked !== 'boolean')
  ) {
    return false;
  }

  switch (value.type) {
    case 'image':
      return (
        isImageSource(value.src) &&
        (value.sourceWidth === undefined || (isFiniteNumber(value.sourceWidth) && Number.isInteger(value.sourceWidth) && value.sourceWidth > 0 && value.sourceWidth <= 100000)) &&
        (value.sourceHeight === undefined || (isFiniteNumber(value.sourceHeight) && Number.isInteger(value.sourceHeight) && value.sourceHeight > 0 && value.sourceHeight <= 100000)) &&
        (value.mosaicEdit === undefined || isMosaicEdit(value.mosaicEdit)) &&
        isFiniteNumber(value.width) && value.width > 0 &&
        isFiniteNumber(value.height) && value.height > 0 &&
        ['none', 'vivid', 'mono', 'sepia', 'soft', 'cool'].includes(
          String(value.filter),
        ) &&
        (value.frame === undefined || isImageFrame(value.frame)) &&
        (value.beauty === undefined || isBeautySettings(value.beauty)) &&
        (value.beautyFaceOverrides === undefined || isBeautyFaceOverrides(value.beautyFaceOverrides)) &&
        (value.makeupStyle === undefined || isMakeupStyle(value.makeupStyle)) &&
        (value.makeupFaceStyles === undefined || isMakeupFaceStyles(value.makeupFaceStyles)) &&
        (value.makeupStrength === undefined || (isFiniteNumber(value.makeupStrength) && value.makeupStrength>=0 && value.makeupStrength<=100)) &&
        (value.makeupFaceStrengths === undefined || (isRecord(value.makeupFaceStrengths) && Object.keys(value.makeupFaceStrengths).length<=10 && Object.entries(value.makeupFaceStrengths).every(([key,strength])=>/^[0-9]$/.test(key) && isFiniteNumber(strength) && strength>=0 && strength<=100))) &&
        (value.drawings === undefined ||
          (Array.isArray(value.drawings) && value.drawings.length <= 1000 &&
            value.drawings.every(isImageStroke)))
      );

    case 'text':
      return (
        typeof value.text === 'string' &&
        (value.bubble === undefined || isSpeechBubble(value.bubble)) &&
        typeof value.fontFamily === 'string' &&
        isFiniteNumber(value.fontSize) && value.fontSize > 0 &&
        typeof value.fill === 'string' &&
        typeof value.stroke === 'string' &&
        isFiniteNumber(value.strokeWidth) &&
        typeof value.glow === 'string' &&
        isFiniteNumber(value.letterSpacing) &&
        typeof value.vertical === 'boolean' &&
        ['left', 'center', 'right'].includes(String(value.align)) &&
        isParentReference(value)
      );

    case 'sticker':
      return (
        typeof value.emoji === 'string' &&
        isFiniteNumber(value.size) && value.size > 0 &&
        (value.outlineWidth === undefined || (isFiniteNumber(value.outlineWidth) && Number(value.outlineWidth) >= 0 && Number(value.outlineWidth) <= 30)) &&
        (value.src === undefined || isStickerSource(value.src)) &&
        (value.label === undefined || typeof value.label === 'string') &&
        (value.beautyGlassesFace === undefined || (Number.isInteger(value.beautyGlassesFace) && (value.beautyGlassesFace as number) >= 0 && (value.beautyGlassesFace as number) < 10)) &&
         (value.hairFaceIndex === undefined || (Number.isInteger(value.hairFaceIndex) && (value.hairFaceIndex as number) >= 0 && (value.hairFaceIndex as number) < 10)) &&
        (value.hairAutoPlacement === undefined || (typeof value.label === 'string' &&
          value.label.startsWith('髪型:') && isHairAutoPlacement(value.hairAutoPlacement))) &&
        (value.hairRetouch === undefined || (typeof value.label === 'string' &&
          value.label.startsWith('髪型:') && isHairRetouch(value.hairRetouch))) &&
        isParentReference(value)
      );

    case 'line':
      return (
        Array.isArray(value.points) &&
        value.points.length >= 4 &&
        value.points.length % 2 === 0 &&
        value.points.every(isFiniteNumber) &&
        typeof value.color === 'string' &&
        isFiniteNumber(value.width) && value.width > 0 &&
        ['pen', 'marker', 'dashed', 'neon', 'dotted', 'rainbow', 'sparkle']
          .includes(String(value.penStyle))
      );

    default:
      return false;
  }
}

function parseBackup(raw: string): Artwork {
  const parsed: unknown = JSON.parse(raw);

  if (
    !isRecord(parsed) ||
    parsed.app !== 'JOMON pix' ||
    parsed.formatVersion !== 1 ||
    !isRecord(parsed.artwork)
  ) {
    throw new Error('JOMON PIXの対応する作品ファイルではありません。');
  }

  const artwork = parsed.artwork;
  const presets = ['square', '4:5', '9:16', '16:9', 'photo', 'custom'];

  if (
    !Array.isArray(artwork.elements) ||
    artwork.elements.length > 2000 ||
    !artwork.elements.every(isCanvasElement) ||
    typeof artwork.bgColor !== 'string' ||
    (artwork.sceneBackground !== undefined && !SCENE_IDS.includes(artwork.sceneBackground as SceneId)) ||
    (artwork.socialTemplate !== undefined && !SOCIAL_IDS.includes(artwork.socialTemplate as SocialId)) ||
    !presets.includes(String(artwork.canvasPreset)) ||
    !isFiniteNumber(artwork.canvasWidth) ||
    !isFiniteNumber(artwork.canvasHeight) ||
    artwork.canvasWidth < 32 || artwork.canvasHeight < 32 ||
    artwork.canvasWidth > 6000 || artwork.canvasHeight > 6000 ||
    artwork.canvasWidth * artwork.canvasHeight > 10000000
  ) {
    throw new Error('作品データの形式またはサイズが正しくありません。');
  }

  const ids = (artwork.elements as CanvasEl[]).map((el) => el.id);
  if (new Set(ids).size !== ids.length) {
    throw new Error('作品データに重複した要素IDがあります。');
  }

  // Remove stale photo attachments when an older backup references a photo
  // that was already deleted. Keep its sticker/text as a standalone layer.
  const imageIds = new Set((artwork.elements as CanvasEl[])
    .filter((element) => element.type === 'image').map((element) => element.id));
  const elements = (artwork.elements as CanvasEl[]).map((element) => {
    const normalized = element.type === 'sticker'
      ? { ...element, src: normalizeStickerSource(element.src) }
      : { ...element };
    if ((normalized.type === 'text' || normalized.type === 'sticker') &&
        normalized.parentImageId && !imageIds.has(normalized.parentImageId)) {
      delete normalized.parentImageId;
    }
    return normalized;
  });

  // Backups created before scenes/templates existed default to no decoration.
  return {
    elements,
    bgColor: artwork.bgColor as string,
    sceneBackground: (artwork.sceneBackground ?? 'none') as SceneId,
    socialTemplate: (artwork.socialTemplate ?? 'none') as SocialId,
    canvasPreset: artwork.canvasPreset as CanvasPreset,
    canvasWidth: artwork.canvasWidth as number,
    canvasHeight: artwork.canvasHeight as number,
  };
}

// Validate raster dimensions before allowing a backup to replace the project.
async function validateMosaicImages(artwork: Artwork): Promise<void> {
  const sizeOf = async (src: string) => {
    const image = new Image();
    image.src = src;
    try { await image.decode(); }
    catch { throw new Error('作品データの形式またはサイズが正しくありません。'); }
    const w = image.naturalWidth, h = image.naturalHeight;
    if (!w || !h || w > 10000 || h > 10000 || w*h > 10000000) throw new Error('作品データの形式またはサイズが正しくありません。');
    return w + 'x' + h;
  };
  for (const el of artwork.elements) {
    if (el.type !== 'image' || !el.mosaicEdit) continue;
    const size = await sizeOf(el.src);
    if (await sizeOf(el.mosaicEdit.baseSrc) !== size) throw new Error('作品データの形式またはサイズが正しくありません。');
    for (const step of el.mosaicEdit.steps) {
      if (step.foregroundMask && await sizeOf(step.foregroundMask) !== size) throw new Error('作品データの形式またはサイズが正しくありません。');
    }
  }
}

function createBackupFile(includeMosaicEdits = true): File {
  const state = useEditor.getState();
  const backup: Backup = {
    app: 'JOMON pix',
    formatVersion: 1,
    exportedAt: new Date().toISOString(),
    artwork: {
      elements: includeMosaicEdits ? state.elements : state.elements.map(element => {
        if (element.type !== 'image') return element;
        const { mosaicEdit: _omitted, ...flattened } = element;
        return flattened;
      }),
      bgColor: state.bgColor,
      sceneBackground: state.sceneBackground,
      socialTemplate: state.socialTemplate,
      canvasPreset: state.canvasPreset,
      canvasWidth: state.canvasWidth,
      canvasHeight: state.canvasHeight,
    },
  };

  return new File(
    [JSON.stringify(backup)],
    `jomon-pix-work-${includeMosaicEdits ? '' : 'flattened-'}${new Date().toISOString().slice(0, 10)}.json`,
    { type: 'application/json' },
  );
}

export function TopBar({ layersOpen, layersAvailable, onToggleLayers, onCloseLayers }: {
  layersOpen: boolean;
  layersAvailable: boolean;
  onToggleLayers: () => void;
  onCloseLayers: () => void;
}) {
  const {
    tab, setTab, undo, past, select,
  } = useEditor();

  const autosaveStatus = useAutosaveStatus((state) => state.status);
  const autosaveError = useAutosaveStatus((state) => state.errorMessage);

  const [savedImage, setSavedImage] = useState<{ blob: Blob; options: ExportOption[]; initial: ExportOption } | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [workOpen, setWorkOpen] = useState(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const [workBusy, setWorkBusy] = useState(false);
  const importRef = useRef<HTMLInputElement>(null);
  const [uiLanguage, showUiLanguage] = useState(getUiLanguage);

  useEffect(() => onUiLanguageChange(() => showUiLanguage(getUiLanguage())), []);

  const hasSaveError = autosaveStatus === 'failed';
  const isReadError = hasSaveError &&
    (autosaveError?.includes('読み込めませんでした') ?? false);

  const save = async () => {
    if (busy) return;
    const { options, initial } = getExportOptions();
    select(null);
    setBusy(true);
    setSavedImage(null);
    setExportError(null);

    try {
      await new Promise<void>((resolve) => setTimeout(resolve, 50));
      setSavedImage({ blob: await exportBlob(initial.size), options, initial });
    } catch (error) {
      setExportError(uiLanguage === 'en' ? translateUiText(error instanceof Error ? error.message : '画像の作成に失敗しました') : (error instanceof Error ? error.message : '画像の作成に失敗しました'));
    } finally {
      setBusy(false);
    }
  };

  // JSONには写真やスタンプのデータも含まれる。
  // iPhoneでは共有シートを優先し、非対応環境ではダウンロードする。
  const exportWork = async (includeMosaicEdits = true) => {
    if (workBusy) return;
    if (includeMosaicEdits && useEditor.getState().elements.some(el => el.type === 'image' && !!el.mosaicEdit) &&
        !window.confirm(uiMessage('加工前の写真も含まれます。他人に共有するとモザイクを解除できます。保存しますか？'))) return;
    setWorkBusy(true);

    try {
      const file = createBackupFile(includeMosaicEdits);
      if (isNativeApp()) {
        await shareNativeFile(file, file.name);
        return;
      }
      if (
        typeof navigator.share === 'function' &&
        typeof navigator.canShare === 'function' &&
        navigator.canShare({ files: [file] })
      ) {
        try {
          await navigator.share({ files: [file] });
          return;
        } catch (error) {
          if (error instanceof Error && error.name === 'AbortError') return;
          // 共有できない場合は通常のダウンロードに切り替える。
        }
      }

      const url = URL.createObjectURL(file);
      const link = document.createElement('a');
      link.href = url;
      link.download = file.name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch (error) {
      alert(uiLanguage === 'en' ? translateUiText(error instanceof Error ? error.message : 'バックアップを作成できませんでした。') : (error instanceof Error ? error.message : 'バックアップを作成できませんでした。'));
    } finally {
      setWorkBusy(false);
    }
  };

  const importWork = async (file: File) => {
    if (workBusy) return;
    setWorkBusy(true);

    try {
      if (file.size > 100 * 1024 * 1024) {
        throw new Error('作品ファイルが大きすぎます（上限100MB）。');
      }

      const artwork = parseBackup(await file.text());
      await validateMosaicImages(artwork);

      const confirmed = window.confirm(
        uiLanguage === 'en'
          ? 'The imported project will replace the current project.\n' +
            'To keep the current project, choose “Back up project” first.\n\n' +
            'Continue importing?'
          : '現在の作品は読み込む作品で置き換わります。\n' +
            '現在の作品を残したい場合は、先に「作品をバックアップ」を実行してください。\n\n' +
            '読み込みを続けますか？',
      );
      if (!confirmed) return;

      // 操作途中の履歴を閉じてから復元する。
      useEditor.getState().endHistoryGroup();
      const previous = useEditor.getState();

      useEditor.setState({
        ...artwork,
        selectedId: null,
        tab: 'image',
        tool: 'select',
        past: [],
        future: [],
        savedAt: Date.now(),
      });

      // IndexedDB writes are asynchronous. A state update only queues the
      // write; wait until the transaction commits before claiming success.
      if (!await flushAutosave()) {
        // 保存できなかった場合、編集画面を元に戻す。
        useEditor.setState({
          elements: previous.elements,
          bgColor: previous.bgColor,
          sceneBackground: previous.sceneBackground,
          socialTemplate: previous.socialTemplate,
          canvasPreset: previous.canvasPreset,
          canvasWidth: previous.canvasWidth,
          canvasHeight: previous.canvasHeight,
          selectedId: previous.selectedId,
          tab: previous.tab,
          tool: previous.tool,
          past: previous.past,
          future: previous.future,
          savedAt: previous.savedAt,
        });
        throw new Error('作品を端末に保存できなかったため、読み込みを取り消しました。');
      }

      setWorkOpen(false);
      alert(uiLanguage === 'en' ? translateUiText('作品を復元しました。') : '作品を復元しました。');
    } catch (error) {
      alert(uiLanguage === 'en' ? translateUiText(error instanceof Error ? error.message : '作品を読み込めませんでした。') : (error instanceof Error ? error.message : '作品を読み込めませんでした。'));
    } finally {
      setWorkBusy(false);
    }
  };

  return (
    <header className="top">
      {exportError && createPortal(<div className="ui-notice"><div role="alert">{exportError}</div><button type="button" aria-label={uiLanguage === 'en' ? 'Close' : '閉じる'} onClick={() => setExportError(null)}><UiIcon name="close" /></button></div>, document.body)}
      <div className="brand">
        <span className="logo">JOMON PIX</span>


        <button type="button" className="app-icon-setting"
          aria-label={uiLanguage === 'en' ? 'Change app icon' : 'アイコン設定'}
          title={uiLanguage === 'en' ? 'Change app icon' : 'アイコン設定'}
          onClick={() => setIconPickerOpen(true)}>
          <UiIcon name="palette" size={16} /><span className="app-icon-setting-label">{uiLanguage === 'en' ? 'Icon' : 'アイコン'}</span>
        </button>
        <button type="button" className="privacy-link"
          aria-label="プライバシーポリシー"
          onClick={() => setPrivacyOpen(true)}>
          プライバシー
        </button>
        <button type="button" className="lang-switch"
          aria-label={uiLanguage === 'ja' ? 'Switch to English' : '日本語に切り替え'}
          title={uiLanguage === 'ja' ? 'Switch to English' : '日本語に切り替え'}
          onClick={() => setUiLanguage(uiLanguage === 'ja' ? 'en' : 'ja')}>
          {uiLanguage === 'ja' ? '日本語 / EN' : 'EN / 日本語'}
        </button>
      </div>

      <div className="bar">
        <button type="button" className={`tab ${tab === 'image' ? 'on' : ''}`}
          onClick={() => { onCloseLayers(); setTab('image'); window.dispatchEvent(new Event('jomon-pix:home')); }}>
          <span className="ic"><UiIcon name="house" /></span>ホーム
        </button>

        <button type="button" className="icon-btn" onClick={undo}
          disabled={!past.length} aria-label="戻す"><UiIcon name="undo" /></button>

        <button type="button" className={'icon-btn top-layer-btn' + (layersOpen ? ' on' : '')}
          aria-label={layersOpen ? 'レイヤー' : 'レイヤー一覧を開く'}
          title={layersOpen ? 'レイヤー一覧を閉じる' : 'レイヤー一覧を開く'}
          aria-expanded={layersOpen} aria-controls={layersOpen ? 'floating-layer-list' : undefined}
          disabled={!layersAvailable} onClick={onToggleLayers}>
          <UiIcon name="layers" size={23} />
        </button>

        <div className="bar-spacer" />

        <button type="button" className="project-file-btn"
          aria-label="作品のバックアップと復元" title="作品のバックアップと復元"
          onClick={() => { onCloseLayers(); setWorkOpen(true); }}>
          <span aria-hidden="true"><UiIcon name="folder" size={18} /></span><span>ファイル保存</span>
        </button>

        <button type="button" className="save" onClick={() => { onCloseLayers(); void save(); }} disabled={busy}>
          {busy ? '作成中…' : '画像保存'}
        </button>
      </div>

      {hasSaveError && (
        <div role="alert" style={{
          padding: '10px 12px', border: '1px solid #f6b8b5',
          borderRadius: 14, background: '#fff0ef', color: '#922c28',
          fontSize: 12, lineHeight: 1.6, overflowWrap: 'anywhere',
        }}>
          <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 4 }}>
            ⚠ 自動保存に失敗しました
          </div>
          <div>{autosaveError || '作品を自動保存できませんでした。'}</div>
          {isReadError ? (
            <div style={{ marginTop: 6, fontSize: 11 }}>
              既存の作品データを保護するため、この画面では自動保存を停止しています。
              ブラウザのデータを削除したり、新しい作品を作ったりしないでください。
            </div>
          ) : (
            <div style={{ marginTop: 6, fontSize: 11 }}>
              このまま画面を閉じると、変更内容が失われる可能性があります。
              「画像保存」または「ファイル保存」で作品を保存してください。
              PNGは再編集用のバックアップではありません。
            </div>
          )}
        </div>
      )}

      {savedImage && createPortal(<SaveModal initialBlob={savedImage.blob} options={savedImage.options}
        initial={savedImage.initial} onResize={(size, mode) => exportBlob(size, mode)} onClose={() => setSavedImage(null)} />, document.body)}

      {iconPickerOpen && createPortal(
        <AppIconPicker onClose={() => setIconPickerOpen(false)} language={uiLanguage} />,
        document.body,
      )}
      {privacyOpen && createPortal(
        <div className="modal-bg" role="presentation"
          onClick={() => setPrivacyOpen(false)}>
          <div className="modal" role="dialog" aria-modal="true"
            aria-label="プライバシーポリシー"
            onClick={(event) => event.stopPropagation()}
            style={{ height: 'min(86dvh, 800px)', maxWidth: 720, minHeight: 0 }}>
            <iframe title="プライバシーポリシー"
              src={`${import.meta.env.BASE_URL}privacy-policy.html?lang=${uiLanguage}`}
              style={{ width: '100%', flex: 1, minHeight: 0, border: 0,
                borderRadius: 12, background: '#fdf8fb' }} />
            <button type="button" className="btn big ghost"
              onClick={() => setPrivacyOpen(false)}>閉じる</button>
          </div>
        </div>,
        document.body,
      )}

      {workOpen && createPortal(
        <div className="modal-bg" onClick={() => {
          if (!workBusy) setWorkOpen(false);
        }}>
          <div className="modal" onClick={(event) => event.stopPropagation()}
            style={{ maxHeight: '90dvh', overflowY: 'auto' }}>
            <h3>作品のバックアップ</h3>

            <button type="button" className="btn primary big"
              disabled={workBusy} onClick={() => void exportWork()}>
              {workBusy ? '処理中…' : '作品をバックアップ'}
            </button>

            {useEditor.getState().elements.some(el => el.type === 'image' && !!el.mosaicEdit) && (
              <button type="button" className="btn big" disabled={workBusy} onClick={() => void exportWork(false)}>
                モザイク再編集情報なしで保存
              </button>
            )}
            <button type="button" className="btn big"
              disabled={workBusy} onClick={() => importRef.current?.click()}>
              バックアップを読み込む
            </button>

            <input type="file" ref={importRef} accept=".json,application/json"
              style={{ display: 'none' }}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) void importWork(file);
              }}
            />

            <p className="hint">※復元すると今の作品が置き換わります。バックアップには加工前の写真も含まれます。</p>

            <button type="button" className="btn big ghost" disabled={workBusy}
              onClick={() => setWorkOpen(false)}>
              閉じる
            </button>
          </div>
        </div>,
        document.body,
      )}
    </header>
  );
}
