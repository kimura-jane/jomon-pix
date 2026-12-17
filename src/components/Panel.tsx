import { UiIcon, type UiIconName } from './UiIcon';
import { uiMessage } from '../lib/uiLanguage';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useEditor, type CanvasPreset } from '../store';
import {
  prepareImageFromFile,
  addPreparedPhotos,
  type PreparedPhoto,
  type PhotoImportPreset,
  addSticker,
  addLibrarySticker,
  addOrReplaceHairSticker,
  DEFAULT_STICKER_PERCENT,
  DEFAULT_HAIR_STICKER_PERCENT,
  addText,
  addSpeechBubble,
} from '../lib/factory';
import type { LibrarySticker } from '../lib/stickers';
import { FACE_STICKERS } from '../lib/stickerPacks';
import { findAttachmentPhoto, getPhotoLabel } from '../lib/photoAttachments';
import { countAutoFaceTargets, createAutoFaceSticker } from '../lib/autoFaceDeco';
import {
  REAL_HANIWA_STICKERS,
  REAL_DOGU_STICKERS,
} from '../lib/museumStickers';
import { SUNGLASSES_STICKERS } from '../lib/glassesStickers';
import { TAF_DOG_STICKERS } from '../lib/nftDogs';
import { removeBg } from '../lib/removeBg';
import { PhotoCropModal } from './PhotoCropModal';
import { CanvasCropModal } from './CanvasCropModal';
import { CANVAS_SIZES, limitExportSize, SIZE_LABELS, sizeText, type FixedCanvasPreset } from '../lib/canvasSizes';
import { HistorySlider } from './HistorySlider';
import { stageRef } from '../lib/stageRef';
import { MosaicPanel } from './MosaicPanel';
import { BeautyPanel } from './BeautyPanel';
import { SmartEraserPanel } from './SmartEraserPanel';
import { HAIR_COLORS, getHairStickers, findHairStyle, getRecoloredHair, isHairSticker, type HairColorId } from '../lib/hairStickers';
import {
  FONTS,
  FONT_GROUPS,
  TEXT_PRESETS,
} from '../lib/fonts';
import { PENS } from '../lib/pens';
import { SCENE_PRESETS, SOCIAL_PRESETS } from '../lib/scenePresets';
import type {
  CanvasEl,
  FilterPreset,
  FrameStyle,
  ImageEl,
  StickerEl,
  TextEl,
  SpeechBubbleStyle,
  Tab,
} from '../types';

// Rotate around the visible element center, not the top-left transform origin.
function rotateElement(el: CanvasEl, angle: number) {
  if (el.locked || el.transformLocked || el.type === 'line') return;
  const node = stageRef.current?.findOne('#' + el.id);
  if (!node) return;
  const bounds = node.getClientRect({ skipTransform: true, skipShadow: true });
  const cx = (bounds.x + bounds.width / 2) * el.scaleX;
  const cy = (bounds.y + bounds.height / 2) * el.scaleY;
  const a = el.rotation * Math.PI / 180, b = angle * Math.PI / 180;
  useEditor.getState().update(el.id, {
    rotation: angle,
    x: el.x + cx * (Math.cos(a) - Math.cos(b)) - cy * (Math.sin(a) - Math.sin(b)),
    y: el.y + cx * (Math.sin(a) - Math.sin(b)) + cy * (Math.cos(a) - Math.cos(b)),
  });
}

const COLORS = [
  '#ff4fa3', '#ff5e5e', '#ffb84d',
  '#ffe94d', '#5be37d', '#4dc3ff',
  '#a77bff', '#ffffff', '#222222',
];

const BG = [
  '#ffffff', '#fff6fb', '#ffe4ef',
  '#efe6ff', '#e8f4ff', '#fdf6e3',
  '#e9f7ee', '#222222',
];

const FILTERS: {
  id: FilterPreset;
  label: string;
}[] = [
  { id: 'none', label: 'なし' },
  { id: 'vivid', label: 'ビビッド' },
  { id: 'soft', label: 'ふんわり' },
  { id: 'cool', label: 'クール' },
  { id: 'sepia', label: 'セピア' },
  { id: 'mono', label: 'モノクロ' },
];

const CANVAS_PRESETS: {
  id: CanvasPreset;
  label: string;
}[] = [
  { id: 'photo', label: '写真に合わせる' },
  { id: 'square', label: '□ 正方形' },
  { id: '4:5', label: '▯ 4:5' },
  { id: '9:16', label: '▯ 9:16' },
  { id: '16:9', label: '▭ 16:9' },
];

// All emoji stickers, grouped visually without visible category headings.
const EMOJI_GROUPS = [
  { label: '表情', items: ['😂', '😍', '🤩', '🥳', '😛', '🤭', '🫨', '🥶', '🤬', '👀'] },
  { label: 'ハート', items: ['❤️', '🩷', '💖', '💕', '💔'] },
  { label: '人物・ジェスチャー', items: ['🫶', '👏', '🙌', '🤝', '🙇‍♀️', '🤦‍♂️', '🤷🏿', '👼', '🎅🏻'] },
  { label: '動物', items: ['🐼', '🐰', '🙈', '🐾'] },
  { label: '食べ物・飲み物', items: ['🍙', '🍖', '🍓', '🎂', '🍰', '🍻', '🥂'] },
  { label: 'お祝い・装飾', items: ['🎉', '🎊', '🎁', '🎀', '👑', '✨', '⭐', '🌸', '🌈'] },
  { label: '記号', items: ['💢', '💯', '㊗️', '㊙️', '🈲', '💬', '🔥', '💰', '💩'] },
];

// 顔デコ・TAF DOG・サングラスなどのスタンプカテゴリ
const STAMP_GROUPS: {
  label: string;
  items: LibrarySticker[];
}[] = [
  {
    label: '顔デコ',
    items: FACE_STICKERS,
  },
  {
    label: 'サングラス',
    items: SUNGLASSES_STICKERS,
  },
  {
    label: '犬',
    items: TAF_DOG_STICKERS,
  },
  {
    // One shared picker for 10 real haniwa + 10 real dogu stickers.
    // The assets, IDs, and paths remain unchanged for saved artworks.
    label: '縄文',
    items: [...REAL_HANIWA_STICKERS, ...REAL_DOGU_STICKERS],
  },
];

function Seg({
  items,
  value,
  onChange,
}: {
  items: string[];
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="seg">
      {items.map((item) => (
        <button
          key={item}
          type="button"
          className={value === item ? 'on' : ''}
          onClick={() => onChange(item)}
        >
          {item}
        </button>
      ))}
    </div>
  );
}

function Dots({
  value,
  colors,
  onPick,
}: {
  value: string;
  colors: string[];
  onPick: (color: string) => void;
}) {
  return (
    <div className="dots">
      {colors.map((color) => (
        <button
          key={color}
          type="button"
          className={`dot ${
            value === color ? 'on' : ''
          }`}
          style={{ background: color }}
          onClick={() => onPick(color)}
          aria-label={`色 ${color}`}
        />
      ))}
    </div>
  );
}

function Slider({
  label,
  min,
  max,
  step = 1,
  value,
  onChange,
}: {
  label: string;
  min: number;
  max: number;
  step?: number;
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="slider">
      {label}
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) =>
          onChange(Number(event.target.value))
        }
      />
    </label>
  );
}


function PhotoAttachmentControls({
  el,
}: {
  el: TextEl | StickerEl;
}) {
  const s = useEditor();
  const photos = s.elements.filter(
    (item): item is ImageEl =>
      item.type === 'image' && !item.hidden && !item.locked,
  );
  const currentParent = s.elements.find(
    (item) => item.type === 'image' && item.id === el.parentImageId,
  );
  if (!photos.length && !currentParent) return null;

  return (
    <div
      style={{
        background: '#fff9fd',
        border: '1px solid #f4d3e5',
        borderRadius: 14,
        padding: 10,
        margin: '12px 0',
      }}
    >
      <div className="label" style={{ margin: '0 0 6px' }}>
        一緒に動かす写真を選ぶ
      </div>
      <div className="row" style={{ flexWrap: 'nowrap', overflowX: 'auto' }}>
        {photos.map((photo, index) => (
          <button
            type="button"
            key={photo.id}
            disabled={!!el.locked}
            onClick={() => s.attachToImage(el.id, photo.id)}
            aria-label={`${getPhotoLabel(s.elements, photo.id)}に紐づける`}
            aria-pressed={el.parentImageId === photo.id}
            style={{
              flex: '0 0 auto',
              display: 'grid',
              justifyItems: 'center',
              gap: 3,
              border: el.parentImageId === photo.id
                ? '2px solid #ff4fa3' : '2px solid #f4d3e5',
              borderRadius: 10,
              padding: 4,
              background: '#fff',
            }}
          >
            <img
              src={photo.src}
              alt=""
              loading="lazy"
              draggable={false}
              style={{ width: 46, height: 46, objectFit: 'contain' }}
            />
            <span style={{ fontSize: 10 }}>
              {el.parentImageId === photo.id ? '✓ ' : ''}{getPhotoLabel(s.elements, photo.id)}
            </span>
          </button>
        ))}
        {el.parentImageId && (
          <button
            type="button"
            className="chip"
            disabled={!!el.locked}
            onClick={() => s.detachFromImage(el.id)}
            style={{ flexShrink: 0, fontSize: 11 }}
          >
            くっつけない
          </button>
        )}
      </div>
    </div>
  );
}

// 写真タブ
function ImageTab() {
  const ref = useRef<HTMLInputElement>(null);
  const clear = useEditor((s) => s.clear);
  const select = useEditor((s) => s.select);
  const setTab = useEditor((s) => s.setTab);
  const [photos, setPhotos] = useState<PreparedPhoto[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [importError, setImportError] = useState(false);
  const existing = useEditor((s) => s.elements.length > 0);
  const canvasWidth = useEditor((s) => s.canvasWidth);
  const canvasHeight = useEditor((s) => s.canvasHeight);
  const add = (preset: PhotoImportPreset) => {
    if (!photos) return;
    addPreparedPhotos(photos, preset);
    setPhotos(null);
  };

  return (
    <>
      <input
        ref={ref}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={async (event) => {
          const files = Array.from(
            event.target.files ?? [],
          );

          event.target.value = '';

          if (!files.length || loading) return;
          setLoading(true);
          setImportError(false);
          try {
            // Prepare locally before asking for a canvas size; cancelling
            // doesn't modify the project and Undo covers the complete import.
            const prepared: PreparedPhoto[] = [];
            for (const file of files) prepared.push(await prepareImageFromFile(file));
            setPhotos(prepared);
          } catch {
            setImportError(true);
          } finally {
            setLoading(false);
          }
        }}
      />

      <button
        className="big-btn"
        disabled={loading}
        onClick={() => ref.current?.click()}
      >
        {loading ? '写真を読み込み中…' : '＋ 写真を追加'}
      </button>
      {importError && <p role="alert" className="ui-inline-error">写真を追加できませんでした</p>}
      {photos && createPortal(
        <div className="modal-bg" onClick={() => setPhotos(null)}>
          <div className="modal photo-size-modal" role="dialog" aria-modal="true"
            aria-label="写真を追加するサイズ" onClick={event => event.stopPropagation()}>
            <h3>写真を追加するサイズ</h3>
            <img className="photo-size-preview" src={photos[0].src} alt="追加する写真" />
            <div className="size-choice-list">
              <button type="button" className={existing ? 'btn big' : 'btn primary big'}
                onClick={() => add('photo')}>
                <span>写真に合わせる</span>
                <small>{sizeText(limitExportSize(photos[0].sourceWidth, photos[0].sourceHeight))}</small>
              </button>
              <button type="button" className={existing ? 'btn primary big' : 'btn big'}
                onClick={() => add('current')}>
                <span>現在のキャンバス</span><small>{sizeText({width:canvasWidth,height:canvasHeight})}</small>
              </button>
              <div className="size-choice-grid">
                {(Object.keys(CANVAS_SIZES) as FixedCanvasPreset[]).map(preset => (
                  <button key={preset} type="button" className="btn" onClick={() => add(preset)}>
                    <span>{SIZE_LABELS[preset]}</span>
                  </button>
                ))}
              </div>
            </div>
            <button type="button" className="btn big ghost" onClick={() => setPhotos(null)}>キャンセル</button>
          </div>
        </div>, document.body)}


      <button
        className="big-btn light"
        onClick={() => {
          if (
            confirm(uiMessage('今の作品を消して新しく作る？'))
          ) {
            clear();
          }
        }}
      >
        ✨ 新しく作る
      </button>

      <button
        type="button"
        className="chip"
        onClick={() => {
          select(null);
          setTab('edit');
        }}
      >
        キャンバス設定
      </button>

    </>
  );
}

// 文字タブ
function TextTab({
  el,
}: {
  el?: TextEl;
}) {
  const [sub, setSub] = useState(el?.bubble ? '吹き出し' : '文字');
  useEffect(() => setSub(el?.bubble ? '吹き出し' : '文字'), [el?.id]);
  const [group, setGroup] = useState<string>(
    FONT_GROUPS[0],
  );

  const update = useEditor((s) => s.update);
  const remove = useEditor((s) => s.remove);

  const up = (patch: Partial<TextEl>) => {
    if (el && !el.locked) {
      update(el.id, patch);
    }
  };

  return (
    <>
      <Seg
        items={['文字', '吹き出し']}
        value={sub}
        onChange={setSub}
      />

      {sub === '吹き出し' ? (
        <>
          <div className="label">吹き出しの形</div>
          <div className="bubble-style-grid" role="group" aria-label="吹き出しの形">
            {([
              { id: 'round', label: '丸', symbol: '●' },
              { id: 'jagged', label: 'ギザギザ', symbol: '✹' },
              { id: 'cloud', label: 'もくもく', symbol: '☁' },
              { id: 'chat', label: 'LINE風', symbol: '▢' },
            ] as const).map((style) => (
              <button
                key={style.id}
                type="button"
                className={`bubble-style-card ${el?.bubble?.style === style.id ? 'on' : ''}`}
                aria-label={style.label + 'の吹き出し'}
                aria-pressed={el?.bubble?.style === style.id}
                disabled={!!el?.locked}
                onClick={() => {
                  if (el?.bubble) up({ bubble: { ...el.bubble, style: style.id } });
                  else addSpeechBubble(style.id as SpeechBubbleStyle);
                }}>
                <span className="bubble-style-icon" aria-hidden="true">{style.symbol}</span>
                <span>{style.label}</span>
              </button>
            ))}
          </div>

          {el?.bubble ? (
            <>
              <div className="label">セリフを編集</div>
              <textarea
                className="input"
                aria-label="セリフを編集"
                rows={3}
                maxLength={500}
                value={el.text}
                disabled={!!el.locked}
                onChange={(event) => up({ text: event.target.value })}
              />

              <div className="label">フォント</div>
              <Seg items={FONT_GROUPS} value={group} onChange={setGroup} />
              <div className="row" role="group" aria-label="吹き出しのフォント">
                {FONTS.filter((font) => font.group === group).map((font) => (
                  <button
                    key={font.family}
                    type="button"
                    className={`chip ${el.fontFamily === font.family ? 'on' : ''}`}
                    aria-pressed={el.fontFamily === font.family}
                    disabled={!!el.locked}
                    style={{ fontFamily: font.family }}
                    onClick={() => up({ fontFamily: font.family })}
                  >
                    {font.label}
                  </button>
                ))}
              </div>

              <div className="label">吹き出しの色</div>
              <Dots
                value={el.bubble.background}
                colors={['#ffffff', '#fff9db', '#ffe7f4', '#e8f4ff', '#e9f7ee', '#2f2838']}
                onPick={(color) => up({ bubble: { ...el.bubble!, background: color } })}
              />
              <div className="label">枠線の色</div>
              <Dots
                value={el.bubble.outline}
                colors={['#33283b', '#ff4fa3', '#7155c3', '#4d9eaf', '#e8c155', '#ffffff']}
                onPick={(color) => up({ bubble: { ...el.bubble!, outline: color } })}
              />
              <div className="label">文字の色</div>
              <Dots
                value={el.fill}
                colors={['#262031', '#ffffff', '#ff4fa3', '#7155c3', '#1b7b58', '#dd4d48']}
                onPick={(color) => up({ fill: color })}
              />

              <div className="label">しっぽの向き</div>
              <div className="row">
                {(['left', 'right'] as const).map((tail) => (
                  <button type="button" key={tail} className="chip"
                    aria-pressed={el.bubble?.tail === tail}
                    disabled={!!el.locked}
                    onClick={() => up({ bubble: { ...el.bubble!, tail } })}
                    style={el.bubble?.tail === tail
                      ? { borderColor: '#ed55a5', background: '#fff0f7' } : {}}>
                    {tail === 'left' ? '左向き' : '右向き'}
                  </button>
                ))}
              </div>

              <HistorySlider
                label={`吹き出しの幅 ${el.bubble.width}px`}
                min={160} max={500} step={10}
                value={el.bubble.width}
                elementId={el.id}
                disabled={!!el.locked}
                onChange={(width) => up({ bubble: { ...el.bubble!, width } })}
              />
              <HistorySlider
                label={`大きさ ${el.fontSize}px`}
                min={16} max={100} step={1}
                value={el.fontSize}
                elementId={el.id}
                disabled={!!el.locked}
                onChange={(fontSize) => up({ fontSize })}
              />
              <PhotoAttachmentControls el={el} />
              <button type="button" className="big-btn" onClick={() =>
                addSpeechBubble(el.bubble!.style)}>
                ＋ 吹き出しを追加
              </button>
              <button type="button" className="big-btn light"
                disabled={!!el.locked}
                onClick={() => useEditor.getState().remove(el.id)}>
                吹き出しを削除
              </button>
            </>
          ) : (
            null
          )}
        </>
      ) : (
        <>
          {!el && (
            <button
              className="big-btn"
              onClick={() => addText()}
            >
              ＋ 文字を入れる
            </button>
          )}

          {el && (
            <textarea
              className="input"
              rows={2}
              value={el.text}
              disabled={!!el.locked}
              onChange={(event) =>
                up({
                  text: event.target.value,
                })
              }
            />
          )}

          <div className="label">文字デザイン</div>
          <div className="row" role="group" aria-label="文字デザイン">
            {TEXT_PRESETS.map((preset) => (
              <button
                key={`preset-${preset.label}`}
                type="button"
                className="chip"
                disabled={!!el?.locked}
                style={{ fontFamily: preset.style.fontFamily }}
                onClick={() => el ? up(preset.style) : addText(preset.style)}
              >
                {preset.label}
              </button>
            ))}
            {FONTS.map((font) => (
              <button
                key={`font-${font.family}`}
                type="button"
                className={`chip ${el?.fontFamily === font.family ? 'on' : ''}`}
                aria-pressed={el?.fontFamily === font.family}
                disabled={!!el?.locked}
                style={{ fontFamily: font.family }}
                onClick={() => el ? up({ fontFamily: font.family }) : addText({ fontFamily: font.family })}
              >
                {font.label}
              </button>
            ))}
          </div>

          {el && (
            <>
              <div className="label">色</div>

              <Dots
                value={el.fill}
                colors={COLORS}
                onPick={(color) =>
                  up({ fill: color })
                }
              />

              <div className="label">
                ふちどり
              </div>

              <Dots
                value={el.stroke}
                colors={['', ...COLORS]}
                onPick={(color) =>
                  up({
                    stroke: color,
                    strokeWidth:
                      el.strokeWidth || 6,
                  })
                }
              />

              <HistorySlider
                label={`ふちどりの太さ ${el.strokeWidth}px`}
                min={0}
                max={30}
                step={1}
                value={el.strokeWidth}
                elementId={el.id}
                disabled={!!el.locked || !el.stroke}
                onChange={(strokeWidth) =>
                  up({ strokeWidth })
                }
              />

              <div className="label">
                光る
              </div>

              <Dots
                value={el.glow}
                colors={[
                  '',
                  '#ff2fd0',
                  '#ffe14d',
                  '#4dc3ff',
                  '#39ff88',
                  '#ffffff',
                ]}
                onPick={(color) =>
                  up({ glow: color })
                }
              />

              <div className="label">
                形
              </div>

              <div className="row">
                <button
                  className={`chip ${
                    !el.vertical ? 'on' : ''
                  }`}
                  disabled={!!el.locked}
                  onClick={() =>
                    up({ vertical: false })
                  }
                >
                  横書き
                </button>

                <button
                  className={`chip ${
                    el.vertical ? 'on' : ''
                  }`}
                  disabled={!!el.locked}
                  onClick={() =>
                    up({ vertical: true })
                  }
                >
                  縦書き
                </button>

                {(
                  [
                    'left',
                    'center',
                    'right',
                  ] as const
                ).map((align) => (
                  <button
                    key={align}
                    className={`chip ${
                      el.align === align
                        ? 'on'
                        : ''
                    }`}
                    disabled={!!el.locked}
                    onClick={() =>
                      up({ align })
                    }
                  >
                    {align === 'left'
                      ? '左'
                      : align === 'center'
                        ? '中央'
                        : '右'}
                  </button>
                ))}
              </div>

              <HistorySlider
                label={`大きさ ${el.fontSize}px`}
                min={16}
                max={200}
                value={el.fontSize}
                elementId={el.id}
                disabled={!!el.locked}
                onChange={(fontSize) =>
                  up({ fontSize })
                }
              />

              <HistorySlider
                label={`字間 ${el.letterSpacing}`}
                min={-5}
                max={40}
                value={el.letterSpacing}
                elementId={el.id}
                disabled={!!el.locked}
                onChange={(letterSpacing) =>
                  up({ letterSpacing })
                }
              />

              <HistorySlider
                label={`透明度 ${Math.round(el.opacity * 100)}%`}
                min={0}
                max={100}
                step={5}
                value={Math.round(el.opacity * 100)}
                elementId={el.id}
                disabled={!!el.locked}
                onChange={(value) =>
                  up({ opacity: value / 100 })
                }
              />

              <PhotoAttachmentControls el={el} />

              <button
                type="button"
                className="big-btn light"
                onClick={() => addText()}
              >
                ＋ もう1つ文字を入れる
              </button>

              <button
                type="button"
                className="big-btn light"
                disabled={!!el.locked}
                onClick={() => remove(el.id)}
              >
                <UiIcon name="trash" size={16} /> <span>文字を削除</span>
              </button>
            </>
          )}
        </>
      )}
    </>
  );
}

// ペン・消しゴムタブ
function PenTab() {
  const {
    tool,
    setTool,
    pen,
    setPen,
    elements,
    selectedId,
    select,
  } = useEditor();

  const photos = elements.filter(
    (el): el is ImageEl =>
      el.type === 'image' && !el.hidden && !el.locked,
  );
  const selectedPhoto = photos.find((el) => el.id === selectedId);
  const fallbackPhoto = photos[photos.length - 1];

  const opacityPercent = Math.round(
    (pen.opacity ?? 1) * 100,
  );

  return (
    <>
      {photos.length > 1 && <div className="label">ペンを描く写真</div>}
      {photos.length === 0 ? (
        <p className="hint-s">
          先に写真を追加してください。
        </p>
      ) : photos.length > 1 ? (
        <>
          <div
            className="row"
            style={{
              flexWrap: 'nowrap',
              overflowX: 'auto',
              padding: '4px 2px 8px',
            }}
          >
            {photos.map((photo, index) => (
              <button
                key={photo.id}
                type="button"
                onClick={() => select(photo.id)}
                title={getPhotoLabel(elements, photo.id) + 'を描画対象にする'}
                aria-label={getPhotoLabel(elements, photo.id) + 'を描画対象にする'}
                aria-pressed={photo.id === (selectedPhoto ?? fallbackPhoto)?.id}
                style={{
                  flex: '0 0 auto',
                  background: '#fff',
                  border: photo.id === (selectedPhoto ?? fallbackPhoto)?.id
                    ? '2px solid #ff4fa3'
                    : '2px solid #f2d7e8',
                  borderRadius: 12,
                  padding: 4,
                  display: 'grid',
                  placeItems: 'center',
                  gap: 3,
                  width: 65,
                  touchAction: 'manipulation',
                }}
              >
                <img
                  src={photo.src}
                  alt=""
                  loading="lazy"
                  draggable={false}
                  style={{
                    display: 'block',
                    width: 50,
                    height: 50,
                    objectFit: 'contain',
                    borderRadius: 7,
                  }}
                />
                <span style={{ fontSize: 10 }}>{getPhotoLabel(elements, photo.id)}</span>
              </button>
            ))}
          </div>
        </>
      ) : null}
      <Seg
        items={['ペン', '消しゴム']}
        value={
          tool === 'eraser'
            ? '消しゴム'
            : 'ペン'
        }
        onChange={(value) =>
          setTool(
            value === '消しゴム'
              ? 'eraser'
              : 'pen',
          )
        }
      />

      {tool !== 'eraser' && (
        <>
          <div className="pen-style-list">
            {PENS.map((p) => <button type="button" key={p.style}
              className={'chip ' + (pen.style === p.style ? 'on' : '')}
              onClick={() => setPen({ style: p.style })}>{p.label}</button>)}
          </div>

          <div className="label">
            色
          </div>

          <Dots
            value={pen.color}
            colors={COLORS}
            onPick={(color) =>
              setPen({ color })
            }
          />

          <Slider
            label={`太さ ${pen.width}px`}
            min={1}
            max={40}
            value={pen.width}
            onChange={(width) =>
              setPen({ width })
            }
          />

          <Slider
            label={`透明度 ${opacityPercent}%`}
            min={0}
            max={100}
            step={5}
            value={opacityPercent}
            onChange={(value) =>
              setPen({
                opacity: value / 100,
              })
            }
          />

        </>
      )}
    </>
  );
}

// スタンプのサイズをキャンバス短辺の割合で計算
function stickerPercent(
  sticker: StickerEl,
  shorterSide: number,
) {
  const actualWidth =
    sticker.size *
    Math.abs(sticker.scaleX);

  return Math.round(
    actualWidth /
      Math.max(1, shorterSide) *
      100,
  );
}

// スタンプの中心位置をできるだけ維持して拡大縮小
function resizeSticker(
  sticker: StickerEl,
  percent: number,
  shorterSide: number,
  update: (
    id: string,
    patch: Partial<StickerEl>,
  ) => void,
) {
  const target = Math.max(
    1,
    shorterSide * percent / 100,
  );

  const oldWidth =
    sticker.size *
    Math.abs(sticker.scaleX);

  if (oldWidth <= 0) return;

  const factor = target / oldWidth;

  const newScaleX =
    sticker.scaleX * factor;

  const newScaleY =
    sticker.scaleY * factor;

  const angle =
    sticker.rotation * Math.PI / 180;

  const cos = Math.cos(angle);
  const sin = Math.sin(angle);

  const dx =
    sticker.size *
    (sticker.scaleX - newScaleX) / 2;

  const dy =
    sticker.size *
    (sticker.scaleY - newScaleY) / 2;

  update(sticker.id, {
    scaleX: newScaleX,
    scaleY: newScaleY,
    x:
      sticker.x +
      cos * dx -
      sin * dy,
    y:
      sticker.y +
      sin * dx +
      cos * dy,
  });
}

// スタンプタブ
function StampTab({
  initialSub = '顔デコ',
}: {
  initialSub?: string;
}) {
  const [sub, setSub] = useState(initialSub);
  const [hairColor, setHairColor] = useState<HairColorId>('dark-brown');
  const [autoFace, setAutoFace] = useState(true);
  const [autoBusy, setAutoBusy] = useState(false);
  const [faceBusy, setFaceBusy] = useState(false);
  const [autoMessage, setAutoMessage] = useState('');
  const [faceInfo, setFaceInfo] = useState<{
    photoId: string; src: string; count: number;
  } | null>(null);
  const [selectedFaceIndex, setSelectedFaceIndex] = useState(0);
  const [selectedSunglassesTarget, setSelectedSunglassesTarget] = useState<'all' | number>('all');
  const autoGuard = useRef(false);
  const s = useEditor();

  const availablePhotos = s.elements.filter(
    (item): item is ImageEl =>
      item.type === 'image' && !item.hidden && !item.locked,
  );
  const activePhoto = findAttachmentPhoto(s.elements, s.selectedId, true);
  const hasAnyPhoto = s.elements.some((item) => item.type === 'image');
  const selectedElement = s.elements.find((item) => item.id === s.selectedId);
  const selectedPhotoId =
    selectedElement?.type === 'image' ? selectedElement.id :
    selectedElement?.type === 'sticker' || selectedElement?.type === 'text'
      ? selectedElement.parentImageId : undefined;
  const selectedTarget = s.elements.find(
    (item) => item.type === 'image' && item.id === selectedPhotoId,
  );
  const needsUnlock = !!selectedTarget &&
    (selectedTarget.hidden || selectedTarget.locked);
  const autoGuide = !hasAnyPhoto
    ? '先に写真を追加してください。'
    : needsUnlock || availablePhotos.length === 0
      ? '写真のロック・非表示を解除してください。'
      : '';
  const activePhotoId = activePhoto?.id;
  const activePhotoSrc = activePhoto?.src;

  // Inspect the selected photograph once when it changes. For group photos,
  // offer a clear left-to-right face selector BEFORE placing any sticker.
  useEffect(() => {
    let cancelled = false;
    setFaceInfo(null);
    setAutoMessage('');
    setSelectedFaceIndex(0);
    setSelectedSunglassesTarget('all');
    if (!autoFace || (sub !== '顔デコ' && sub !== 'サングラス' && sub !== '髪型') ||
        !activePhotoId || !activePhotoSrc) {
      setFaceBusy(false);
      return () => { cancelled = true; };
    }

    const photo = useEditor.getState().elements.find(
      (item): item is ImageEl =>
        item.type === 'image' && item.id === activePhotoId,
    );
    if (!photo || photo.hidden || photo.locked) {
      setFaceBusy(false);
      return () => { cancelled = true; };
    }

    setFaceBusy(true);
    void countAutoFaceTargets(photo).then((count) => {
      if (cancelled) return;
      setFaceInfo({ photoId: photo.id, src: photo.src, count });
      if (!count) {
        setAutoMessage('顔を検出できませんでした。手動配置をお試しください。');
      } else {
        setAutoMessage('');
      }
    }).catch(() => {
      if (cancelled) return;
      setAutoMessage('顔認識に失敗しました。手動配置をお試しください。');
    }).finally(() => {
      if (!cancelled) setFaceBusy(false);
    });
    return () => { cancelled = true; };
  }, [activePhotoId, activePhotoSrc, sub, autoFace]);

  const autoAdd = async (sticker: LibrarySticker) => {
    if (autoGuard.current || faceBusy) return;
    const current = useEditor.getState();
    const photo = findAttachmentPhoto(current.elements, current.selectedId, true);
    if (!photo) {
      const hasPhoto = current.elements.some((item) => item.type === 'image');
      setAutoMessage(
        hasPhoto
          ? '写真のロック・非表示を解除してください。'
          : '先に写真を追加してください。',
      );
      return;
    }
    if (!faceInfo || faceInfo.photoId !== photo.id ||
        faceInfo.src !== photo.src || faceInfo.count < 1) {
      setAutoMessage('顔を認識できません。手動配置をお試しください。');
      return;
    }

    autoGuard.current = true;
    setAutoBusy(true);
    setAutoMessage(sub === '髪型' ? '髪型を配置中…' : '選択した顔にスタンプを配置中…');
    try {
      // The face model only determines the INITIAL position and size.
      // The hair remains an ordinary draggable/resizable sticker. Do not
      // inpaint the original person's hair or generate an AI replacement.
      const result = await createAutoFaceSticker(photo, sticker, selectedFaceIndex);
      const latest = useEditor.getState();
      const unchangedPhoto = latest.elements.find((item) =>
        item.id === photo.id && item.type === 'image',
      );
      if (!unchangedPhoto || unchangedPhoto.type !== 'image' ||
          unchangedPhoto.src !== photo.src ||
          unchangedPhoto.hidden || unchangedPhoto.locked) {
        throw new Error('写真が変更されたため配置を取り消しました。もう一度お試しください。');
      }
      if (sub === '髪型') {
        if (!latest.setHairSticker({
          ...result.sticker,
          hairFaceIndex: selectedFaceIndex,
          hairAutoPlacement: {
            x: result.sticker.x,
            y: result.sticker.y,
            size: result.sticker.size,
            rotation: result.sticker.rotation,
          },
        })) {
          throw new Error('髪型を変更できません。写真や既存の髪型のロックを解除してください。');
        }
      } else {
        latest.add(result.sticker);
      }
      setStickerView('edit');
      setAutoMessage('');
    } catch (error) {
      setAutoMessage(
        error instanceof Error ? error.message : '顔デコの自動配置に失敗しました。',
      );
    } finally {
      autoGuard.current = false;
      setAutoBusy(false);
    }
  };

  // Sunglasses use the same left-to-right face landmarks as Face Deco.
  // Replacing one person's pair never removes manually positioned stickers.
  const autoEquipSunglasses = async (sticker: LibrarySticker | null) => {
    if (autoGuard.current || faceBusy) return;
    const state = useEditor.getState();
    const photo = findAttachmentPhoto(state.elements, state.selectedId, true);
    if (!photo) {
      setAutoMessage('写真のロック・非表示を解除してください。');
      return;
    }
    if (!faceInfo || faceInfo.photoId !== photo.id ||
        faceInfo.src !== photo.src || faceInfo.count < 1) {
      setAutoMessage('顔を認識できません。手動配置をお試しください。');
      return;
    }
    const indices = selectedSunglassesTarget === 'all'
      ? Array.from({ length: faceInfo.count }, (_, index) => index)
      : selectedSunglassesTarget < faceInfo.count ? [selectedSunglassesTarget] : [];
    if (!indices.length) return;
    autoGuard.current = true;
    setAutoBusy(true);
    setAutoMessage(sticker ? 'サングラスを装着中…' : 'サングラスを外しています…');
    try {
      const additions = sticker ? await Promise.all(indices.map(async (index) => {
        const result = await createAutoFaceSticker(photo, sticker, index);
        // Retain the existing metadata key for compatibility with saved projects.
        return { ...result.sticker, beautyGlassesFace: index };
      })) : [];
      const latest = useEditor.getState();
      const current = latest.elements.find((item) => item.id === photo.id);
      if (!current || current.type !== 'image' || current.src !== photo.src ||
          current.hidden || current.locked) {
        throw new Error('写真が変更されたため配置を取り消しました。もう一度お試しください。');
      }
      latest.setBeautyGlasses(photo.id, indices, additions);
      setAutoMessage('');
    } catch (error) {
      setAutoMessage(error instanceof Error
        ? error.message : 'サングラスを装着できませんでした。');
    } finally {
      autoGuard.current = false;
      setAutoBusy(false);
    }
  };

  const placedStickers = s.elements.filter(
    (item): item is StickerEl => item.type === 'sticker',
  );

  const selected = s.elements.find(
    (item) =>
      item.id === s.selectedId &&
      item.type === 'sticker',
  );

  const selectedSticker:
    StickerEl | undefined =
      selected?.type === 'sticker'
        ? selected
        : undefined;

  // Keep browsing and editing separate. A newly selected/added sticker opens
  // its editor; the add button returns to the material list without deselecting
  // the photo attachment target.
  const [stickerView, setStickerView] = useState<'browse' | 'edit'>(selectedSticker ? 'edit' : 'browse');
  useEffect(() => {
    setStickerView(selectedSticker ? 'edit' : 'browse');
  }, [selectedSticker?.id]);
  const editingSticker = stickerView === 'edit' && !!selectedSticker;
  useEffect(() => {
    const show = () => { if (useEditor.getState().elements.some((el) => el.type === 'sticker' && el.id === useEditor.getState().selectedId)) setStickerView('edit'); };
    window.addEventListener('jomon-pix:show-editor', show);
    return () => window.removeEventListener('jomon-pix:show-editor', show);
  }, []);

  // Changing the selected hair sticker also updates the highlighted hair color.
  useEffect(() => {
    if (sub !== '髪型' || !selectedSticker || !isHairSticker(selectedSticker)) return;
    const chosen = HAIR_COLORS.find((color) =>
      selectedSticker.label?.endsWith('（' + color.label + '）'),
    );
    if (chosen) setHairColor(chosen.id);
  }, [sub, selectedSticker?.id, selectedSticker?.label]);

  const parentPhoto = s.elements.find(
    (el) =>
      el.type === 'image' &&
      el.id === selectedSticker?.parentImageId,
  );
  const shorterSide =
    parentPhoto?.type === 'image'
      ? Math.min(parentPhoto.width, parentPhoto.height)
      : Math.min(s.canvasWidth, s.canvasHeight);

  const currentPercent = selectedSticker
    ? stickerPercent(
        selectedSticker,
        shorterSide,
      )
    : DEFAULT_STICKER_PERCENT;

  const changeSize = (percent: number) => {
    if (
      !selectedSticker ||
      selectedSticker.locked ||
      selectedSticker.transformLocked ||
      selectedSticker.hidden
    ) {
      return;
    }

    const nextPercent = Math.max(
      10,
      Math.min(150, percent),
    );

    resizeSticker(
      selectedSticker,
      nextPercent,
      shorterSide,
      s.update,
    );
  };

  // スライダーを触った瞬間の状態を記録する。
  // 途中の値の変化は履歴に追加しない。
  const beginSizeChange = () => {
    if (
      selectedSticker &&
      !selectedSticker.locked &&
      !selectedSticker.transformLocked &&
      !selectedSticker.hidden
    ) {
      s.beginHistoryGroup(
        selectedSticker.id,
      );
    }
  };

  // 指を離したら、操作前のサイズを履歴に1件記録
  const endSizeChange = () => {
    s.endHistoryGroup();
  };

  const group = sub === '髪型'
    ? { label: '髪型', items: getHairStickers(hairColor) }
    : STAMP_GROUPS.find((item) => item.label === sub);

  const selectHairColor = (color: HairColorId) => {
    setHairColor(color);
    if (!selectedSticker || selectedSticker.locked || selectedSticker.hidden) return;
    const style = findHairStyle(selectedSticker.label);
    if (!style) return;
    const updated = getRecoloredHair(style, color);
    s.update(selectedSticker.id, { src: updated.src, label: updated.label });
  };

  const sliderKeys = [
    'ArrowLeft',
    'ArrowRight',
    'ArrowUp',
    'ArrowDown',
    'Home',
    'End',
    'PageUp',
    'PageDown',
  ];

  return (
    <>
      {!editingSticker && placedStickers.length > 0 && (
        <div
          style={{
            background: '#fff9fd',
            border: '1px solid #f4d3e5',
            borderRadius: 14,
            padding: 10,
            marginBottom: 12,
          }}
        >
          <div className="label" style={{ margin: '0 0 8px' }}>
            配置済みスタンプを選択
          </div>
          <div
            style={{
              display: 'flex',
              flexWrap: 'nowrap',
              overflowX: 'auto',
              gap: 8,
              padding: '3px 2px',
              scrollbarWidth: 'thin',
            }}
          >
            {[...placedStickers].reverse().map((sticker, index) => {
              const selected = sticker.id === s.selectedId;
              const parent = s.elements.find(
                (item) => item.type === 'image' && item.id === sticker.parentImageId,
              );
              const hidden = !!sticker.hidden || !!parent?.hidden;

              return (
                <button
                  key={sticker.id}
                  type="button"
                  aria-label={`配置済みスタンプ${index + 1}を選択`}
                  aria-pressed={selected}
                  onClick={() => { s.select(sticker.id); setStickerView('edit'); }}
                  style={{
                    flex: '0 0 auto',
                    display: 'grid',
                    justifyItems: 'center',
                    gap: 3,
                    width: 64,
                    minHeight: 72,
                    border: selected
                      ? '2px solid #ff4fa3'
                      : '2px solid #f2d7e8',
                    borderRadius: 12,
                    padding: 5,
                    background: selected ? '#fff0f7' : '#fff',
                    opacity: hidden ? 0.5 : 1,
                    touchAction: 'manipulation',
                  }}
                >
                  {sticker.src ? (
                    <img
                      src={sticker.src}
                      alt=""
                      draggable={false}
                      loading="lazy"
                      style={{
                        width: 44,
                        height: 44,
                        objectFit: 'contain',
                        pointerEvents: 'none',
                      }}
                    />
                  ) : (
                    <span style={{ fontSize: 30, lineHeight: '44px' }}>
                      {sticker.emoji}
                    </span>
                  )}
                  <span style={{ fontSize: 10 }}>
                    {selected ? '✓ ' : ''}{index + 1}{(sticker.locked || sticker.transformLocked) && <UiIcon name="lock" size={12} />}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {editingSticker && selectedSticker && (
        <div
          style={{
            // The sticky sticker editor must not cover the auto face-deco
            // picker when the long panel scrolls on iPhone.
            position: 'relative',
            background: '#fff9fd',
            border: '1px solid #f4c7df',
            borderRadius: 16,
            padding: 12,
            marginBottom: 12,
            boxShadow:
              '0 4px 14px rgba(120,60,100,0.12)',
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent:
                'space-between',
              alignItems: 'center',
              gap: 8,
              marginBottom: 8,
            }}
          >
            <strong
              style={{
                fontSize: 13,
              }}
            >
              選択中のスタンプ
            </strong>

            <div className="row" style={{ gap: 5 }}>
              <button type="button" className="chip"
                aria-pressed={!!selectedSticker.transformLocked}
                aria-label={selectedSticker.transformLocked ? 'スタンプの位置とサイズの固定を解除' : 'スタンプの位置とサイズを固定'}
                disabled={!!selectedSticker.locked}
                onClick={() => s.update(selectedSticker.id, {
                  transformLocked: !selectedSticker.transformLocked,
                })}
                style={{ padding: '6px 9px', fontSize: 12 }}>
                <UiIcon name={selectedSticker.transformLocked ? "lock" : "unlock"} size={14} /> <span>{selectedSticker.transformLocked ? "固定中" : "固定"}</span>
              </button>
              <button
                type="button"
                className="chip"
                style={{ padding: '6px 10px', fontSize: 12 }}
                onClick={() => setStickerView('browse')}
              >
                完了
              </button>
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              justifyContent:
                'space-between',
              alignItems: 'center',
              marginBottom: 6,
            }}
          >
            <span
              style={{
                fontSize: 12,
              }}
            >
              大きさ
            </span>

            <strong
              style={{
                fontSize: 14,
                color: '#ff4fa3',
              }}
            >
              {currentPercent}%
            </strong>
          </div>

          <input
            type="range"
            min={10}
            max={150}
            step={1}
            value={Math.max(
              10,
              Math.min(
                150,
                currentPercent,
              ),
            )}
            disabled={
              !!selectedSticker.locked ||
              !!selectedSticker.transformLocked ||
              !!selectedSticker.hidden
            }
            aria-label="スタンプの大きさ"

            // タッチ・マウス・ペン操作
            onPointerDown={beginSizeChange}
            onPointerUp={endSizeChange}
            onPointerCancel={endSizeChange}

            // iPhoneなどでのタッチ操作にも対応
            onTouchStart={beginSizeChange}
            onTouchEnd={endSizeChange}
            onTouchCancel={endSizeChange}

            // マウス操作の補助
            onMouseDown={beginSizeChange}
            onMouseUp={endSizeChange}

            // キーボード操作もまとめて記録
            onKeyDown={(event) => {
              if (
                sliderKeys.includes(
                  event.key,
                )
              ) {
                beginSizeChange();
              }
            }}
            onKeyUp={(event) => {
              if (
                sliderKeys.includes(
                  event.key,
                )
              ) {
                endSizeChange();
              }
            }}

            // スライダーから離れた場合も履歴を確定
            onBlur={endSizeChange}

            // 指を動かしている間は即座にサイズを反映
            onChange={(event) => {
              beginSizeChange();
              changeSize(
                Number(
                  event.currentTarget.value,
                ),
              );
            }}
            style={{
              width: '100%',
              accentColor: '#ff4fa3',
              height: 28,
              touchAction: 'pan-x',
            }}
          />

          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 6,
              marginTop: 8,
            }}
          >
            <button
              type="button"
              className="chip"
              disabled={
                !!selectedSticker.locked ||
                !!selectedSticker.transformLocked ||
                !!selectedSticker.hidden
              }
              onClick={() =>
                changeSize(
                  currentPercent - 5,
                )
              }
            >
              − 小さく
            </button>

            <button
              type="button"
              className="chip"
              disabled={
                !!selectedSticker.locked ||
                !!selectedSticker.transformLocked ||
                !!selectedSticker.hidden
              }
              onClick={() =>
                changeSize(
                  currentPercent + 5,
                )
              }
            >
              ＋ 大きく
            </button>

            <button
              type="button"
              className="chip"
              disabled={
                !!selectedSticker.locked ||
                !!selectedSticker.transformLocked ||
                !!selectedSticker.hidden
              }
              onClick={() =>
                changeSize(isHairSticker(selectedSticker) ? DEFAULT_HAIR_STICKER_PERCENT : DEFAULT_STICKER_PERCENT)
              }
            >
              標準
            </button>

            <button
              type="button"
              className="chip"
              onClick={() =>
                s.duplicate(
                  selectedSticker.id,
                )
              }
            >
              ⧉ 複製
            </button>

            <button
              type="button"
              className="chip"
              onClick={() =>
                s.remove(
                  selectedSticker.id,
                )
              }
            >
              <UiIcon name="trash" size={16} /> <span>削除</span>
            </button>
          </div>

          <HistorySlider label={`回転 ${Math.round(selectedSticker.rotation)}°`} min={-180} max={180} step={1}
            value={((selectedSticker.rotation % 360) + 540) % 360 - 180} elementId={selectedSticker.id}
            disabled={!!selectedSticker.locked || !!selectedSticker.transformLocked} onChange={(value) => rotateElement(selectedSticker, value)} />
          <HistorySlider label="透明度" min={0} max={100} step={1}
            value={Math.round(selectedSticker.opacity * 100)} elementId={selectedSticker.id}
            disabled={!!selectedSticker.locked} onChange={(value) => s.update(selectedSticker.id, { opacity: value / 100 })} />
          <HistorySlider label={`ふちどり ${selectedSticker.outlineWidth ?? 0}px`} min={0} max={30} step={1}
            value={selectedSticker.outlineWidth ?? 0} elementId={selectedSticker.id}
            disabled={!!selectedSticker.locked} onChange={(value) => s.update(selectedSticker.id, { outlineWidth: value })} />
          <div className="row" style={{ margin: '8px 0' }}>
            <button type="button" className="chip" disabled={!!selectedSticker.locked || !!selectedSticker.transformLocked}
              onClick={() => rotateElement(selectedSticker, (selectedSticker.rotation + 90) % 360)}>↻ 90°</button>
            <button type="button" className="chip" onClick={() => setStickerView('browse')}>＋ スタンプを追加</button>
          </div>
          <PhotoAttachmentControls el={selectedSticker} />

        </div>
      )}

      {!editingSticker && <>
      <Seg
        items={[
          '顔デコ',
          '髪型',
          'サングラス',
          '犬',
          '縄文',
          '絵文字',
        ]}
        value={sub}
        onChange={setSub}
      />

      {(sub === '顔デコ' || sub === 'サングラス' || sub === '髪型') && (
        <div style={{
          border: '1px solid #f4c2dc',
          background: '#fff7fb',
          borderRadius: 14,
          padding: 12,
          marginTop: 10,
          marginBottom: 12,
        }}>
          <div className="placement-switch" role="group" aria-label="配置方法">
            <button
              type="button"
              className="placement-switch-option"
              aria-pressed={autoFace}
              disabled={autoBusy}
              onClick={() => { setAutoFace(true); setAutoMessage(''); }}
            >
              {autoFace && <span aria-hidden="true" className="placement-selected-mark">✓</span>}
              自動配置
            </button>
            <button
              type="button"
              className="placement-switch-option"
              aria-pressed={!autoFace}
              disabled={autoBusy}
              onClick={() => { setAutoFace(false); setAutoMessage(''); }}
            >
              {!autoFace && <span aria-hidden="true" className="placement-selected-mark">✓</span>}
              手動配置
            </button>
          </div>
          {autoFace ? (
            <>
              {availablePhotos.length > 1 && (
                <>
                  <p className="hint-s" style={{ margin: '5px 0' }}>
                    写真を選択
                  </p>
                  <div style={{
                    display: 'flex', gap: 8, overflowX: 'auto',
                    paddingBottom: 8,
                  }}>
                    {availablePhotos.map((photo, i) => {
                      const selectedPhoto = findAttachmentPhoto(s.elements, s.selectedId, true);
                      return (
                        <button type="button" key={photo.id}
                          aria-label={`${getPhotoLabel(s.elements, photo.id)}を${sub === 'サングラス' ? 'サングラス' : '顔デコ'}対象にする`}
                          aria-pressed={selectedPhoto?.id === photo.id}
                          onClick={() => { s.select(photo.id); setAutoMessage(''); }}
                          style={{
                            flex: '0 0 78px', padding: 5,
                            borderRadius: 10,
                            border: selectedPhoto?.id === photo.id
                              ? '2px solid #ed55ae'
                              : '1px solid #e7d6e4',
                            background: '#ffffff',
                          }}>
                          <img src={photo.src} alt="" draggable={false}
                            style={{ width: 65, height: 54, objectFit: 'cover', borderRadius: 7 }} />
                          <span style={{ display: 'block', fontSize: 11 }}>{getPhotoLabel(s.elements, photo.id)}</span>
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
              {autoGuide && (
                <p role="status" className="hint-s" style={{ margin: '8px 0 0' }}>
                  {autoGuide}
                </p>
              )}
              {faceBusy && (
                <p role="status" className="hint-s">顔の位置を確認中…</p>
              )}
              {!faceBusy && faceInfo && faceInfo.photoId === activePhotoId &&
                faceInfo.src === activePhotoSrc && faceInfo.count > 0 && (
                <div style={{ marginBottom: 9 }}>
                  <p role="status" className="hint-s" style={{ margin: '6px 0', fontWeight: 700 }}>
                    顔を{faceInfo.count}人認識しました
                  </p>
                   {(faceInfo.count > 1 || sub === 'サングラス') && (
                    <div className="row" role="group"
                      aria-label={sub === 'サングラス' ? 'サングラスをつける顔を選ぶ' : 'スタンプを付ける顔を選ぶ' }
                      style={{ flexWrap: 'nowrap', overflowX: 'auto', gap: 7, paddingBottom: 5 }}>
                      {sub === 'サングラス' && (
                        <button type="button" className="chip"
                          aria-pressed={selectedSunglassesTarget === 'all'}
                          disabled={autoBusy}
                          onClick={() => setSelectedSunglassesTarget('all')}
                          style={{
                            flex: '0 0 auto',
                            ...(selectedSunglassesTarget === 'all'
                              ? { borderColor: '#ec54a5', background: '#ffeaf6' }
                              : {}),
                          }}>
                          全員
                        </button>
                      )}
                      {Array.from({ length: faceInfo.count }, (_, i) => {
                        const pressed = sub === 'サングラス'
                          ? selectedSunglassesTarget === i : selectedFaceIndex === i;
                        return (
                          <button type="button" className="chip" key={i}
                            aria-pressed={pressed}
                            disabled={autoBusy}
                            onClick={() => {
                              if (sub === 'サングラス') setSelectedSunglassesTarget(i);
                              else setSelectedFaceIndex(i);
                            }}
                            style={{
                              flex: '0 0 auto',
                              ...(pressed ? { borderColor: '#ec54a5', background: '#ffeaf6' } : {}),
                            }}>
                            左から{i + 1}人目
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </>
          ) : null}
          {autoBusy && (
            <p className="hint-s" role="status" style={{ margin: '8px 0 0' }}>
              {sub === 'サングラス' ? 'サングラスを装着中…' : '顔認識を実行中…'}
            </p>
          )}
          {autoMessage && (
            <p role="status" className="hint-s"
              style={{
                margin: '8px 0 0', padding: 8, background: '#ffffff',
                borderRadius: 8,
              }}>{autoMessage}</p>
          )}
        </div>
      )}

      {sub === '髪型' && (
        <div style={{ marginTop: 8, marginBottom: 12 }}>
          <div className="label" style={{ marginTop: 4 }}>髪色</div>
          <div className="row" role="group" aria-label="髪色を選択"
            style={{ gap: 8 }}>
            {HAIR_COLORS.map((color) => {
              const active = hairColor === color.id;
              return (
                <button type="button" key={color.id}
                  className={active ? 'chip on' : 'chip'}
                  title={color.label} aria-label={color.label}
                  aria-pressed={active}
                  onClick={() => selectHairColor(color.id)}
                  style={{
                    display: 'flex', alignItems: 'center', gap: 6,
                    padding: '8px 10px',
                    border: active ? '2px solid #d42e84' : '2px solid #ead6e1',
                    background: active ? '#fff0f7' : '#fff',
                    color: '#3a2834',
                    fontWeight: active ? 700 : 400,
                    boxShadow: active
                      ? '0 0 0 2px rgba(212,46,132,0.20)'
                      : '0 2px 8px rgba(0,0,0,0.05)',
                  }}>
                  <span aria-hidden="true" style={{
                    display: 'inline-block', width: 17, height: 17,
                    borderRadius: '50%', background: color.hex,
                    border: '1px solid #aaa',
                  }} />
                  {color.label}
                  {active && <span aria-hidden="true" style={{ color: '#c52171' }}>✓</span>}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {sub === '絵文字' && (
        <div style={{ display: 'grid', gap: 10, marginTop: 8 }}>
          {EMOJI_GROUPS.map(({ label, items }) => (
            <div key={label} role="group" aria-label={label} className="grid"
              style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(48px, 1fr))', gap: 6 }}>
              {items.map((emoji) => (
                <button key={emoji} type="button" className="cell"
                  aria-label={`${emoji}を追加`}
                  onClick={() => addSticker(emoji)}
                  style={{ minWidth: 0, minHeight: 44, padding: 2, borderRadius: 10, display: 'grid', placeItems: 'center', overflow: 'hidden', touchAction: 'manipulation' }}>
                  <span style={{ fontSize: 28, lineHeight: 1 }}>{emoji}</span>
                </button>
              ))}
            </div>
          ))}
        </div>
      )}

      {group && (
        <>

          <div
            className="grid"
            style={{
              gridTemplateColumns:
                'repeat(auto-fill, minmax(60px, 1fr))',
              gap: 6,
            }}
          >
            {sub === 'サングラス' && autoFace && (
              <button type="button" className="cell"
                aria-label="サングラスを外す"
                disabled={autoBusy || faceBusy || !faceInfo || faceInfo.count < 1 ||
                  faceInfo.photoId !== activePhotoId || faceInfo.src !== activePhotoSrc}
                onClick={() => void autoEquipSunglasses(null)}
                style={{ minHeight: 44, borderRadius: 12, fontSize: 13, fontWeight: 700 }}>
                なし
              </button>
            )}
            {group.items.map((sticker) => (
              <button
                key={sticker.id}
                type="button"
                className="cell"
                title={sticker.label}
                aria-label={
                  (sub === '顔デコ' || sub === 'サングラス' || sub === '髪型') && autoFace
                    ? `${sticker.label}を自動配置`
                    : `${sticker.label}を追加`
                }
                disabled={autoBusy || ((sub === '顔デコ' || sub === 'サングラス' || sub === '髪型') && autoFace &&
                  (faceBusy || !faceInfo || faceInfo.count < 1 ||
                   faceInfo.photoId !== activePhotoId || faceInfo.src !== activePhotoSrc))}
                onClick={() => {
                  if ((sub === '顔デコ' || sub === '髪型') && autoFace) {
                    void autoAdd(sticker);
                  } else if (sub === 'サングラス' && autoFace) {
                    void autoEquipSunglasses(sticker);
                  } else if (sub === '髪型') {
                    if (!addOrReplaceHairSticker(sticker)) {
                      setAutoMessage('髪型を変更できません。写真や既存の髪型のロックを解除してください。');
                    } else {
                      setStickerView('edit');
                      setAutoMessage('');
                    }
                  } else {
                    addLibrarySticker(sticker);
                  }
                }}
                style={{
                  minWidth: 0,
                  minHeight: 44,
                  padding: 3,
                  borderRadius: 12,
                  display: 'grid',
                  gridTemplateRows: sub === '髪型' ? 'minmax(0, 1fr) auto' : 'minmax(0, 1fr)',
                  placeItems: 'center',
                  overflow: 'hidden',
                  touchAction: 'manipulation',
                }}
              >
                {(sticker.kind === 'svg' || sticker.kind === 'image') &&
                sticker.src ? (
                  <img
                    src={sticker.src}
                    alt=""
                    loading="lazy"
                    draggable={false}
                    style={{
                      display: 'block',
                      width: '94%',
                      height: '94%',
                      minHeight: 0,
                      objectFit: 'contain',
                      pointerEvents:
                        'none',
                    }}
                  />
                ) : (
                  <span
                    style={{
                      fontSize: 30,
                      lineHeight: 1,
                    }}
                  >
                    {sticker.emoji}
                  </span>
                )}
                {sub === '髪型' && (
                  <span style={{ display: 'block', fontSize: 9, lineHeight: 1.2,
                    overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {sticker.label.split('（')[0].replace('髪型:', '')}
                  </span>
                )}
              </button>
            ))}
          </div>


        </>
      )}
      </>}
    </>
  );
}

// 写真加工・キャンバスタブ
function EditTab({
  el,
}: {
  el?: CanvasEl;
}) {
  const s = useEditor();

  const [sub, setSub] = useState(
    el?.type === 'image'
      ? '切り抜き'
      : el
        ? '配置'
        : 'キャンバス',
  );

  const [busy, setBusy] = useState(false);
  const [cropOpen, setCropOpen] =
    useState(false);
  const [
    canvasCropOpen,
    setCanvasCropOpen,
  ] = useState(false);

  const off = !el;

  const changeCanvas = (
    preset: CanvasPreset,
  ) => {
    const success =
      s.setCanvasPreset(
        preset,
      );

    if (!success) {
      alert(
        '写真がありません。先に写真を追加してください。',
      );
    }
  };

  return (
    <>
      <Seg
        items={[
          '配置',
          '切り抜き',
          '色',
          'キャンバス',
        ]}
        value={sub}
        onChange={setSub}
      />

      {sub === '配置' && (
        <>
 
          <div className="row">
            <button
              className="chip"
              disabled={off || !!el?.locked}
              aria-pressed={!!el?.transformLocked}
              aria-label={el?.transformLocked ? '位置とサイズの固定を解除' : '位置とサイズを固定'}
              onClick={() => el && s.update(el.id, {
                transformLocked: !el.transformLocked,
              })}
            >
              <UiIcon name={el?.transformLocked ? "lock" : "unlock"} size={14} /> <span>{el?.transformLocked ? "位置・サイズ固定中" : "位置・サイズ固定"}</span>
            </button>
            <button
              className="chip"
              disabled={off}
              onClick={() =>
                el &&
                s.move(el.id, 'front')
              }
            >
              ⤒ 最前面
            </button>

            <button
              className="chip"
              disabled={off}
              onClick={() =>
                el &&
                s.move(el.id, 'up')
              }
            >
              ↑ 1つ前へ
            </button>

            <button
              className="chip"
              disabled={off}
              onClick={() =>
                el &&
                s.move(el.id, 'down')
              }
            >
              ↓ 1つ後ろへ
            </button>

            <button
              className="chip"
              disabled={off}
              onClick={() =>
                el &&
                s.move(el.id, 'back')
              }
            >
              ⤓ 最背面
            </button>

            <button
              className="chip"
              disabled={off || !!el?.locked || !!el?.transformLocked}
              onClick={() =>
                el && !el.transformLocked &&
                s.update(el.id, {
                  scaleX: -el.scaleX,
                })
              }
            >
              ⇋ 左右反転
            </button>

            <button
              className="chip"
              disabled={off || !!el?.locked || !!el?.transformLocked}
              onClick={() =>
                el && !el.transformLocked &&
                s.update(el.id, {
                  scaleY: -el.scaleY,
                })
              }
            >
              ⇵ 上下反転
            </button>
            <button type="button" className="chip" disabled={!el || !!el.locked || !!el.transformLocked}
              onClick={() => el && rotateElement(el, (el.rotation + 90) % 360)}>↻ 90°</button>

            <button
              className="chip"
              disabled={off}
              onClick={() =>
                el &&
                s.duplicate(el.id)
              }
            >
              ⧉ 複製
            </button>

            <button
              className="chip"
              disabled={off}
              onClick={() =>
                el &&
                s.update(el.id, {
                  locked: !el.locked,
                })
              }
            >
              <UiIcon name={el?.locked ? "unlock" : "lock"} size={14} /> <span>{el?.locked ? "ロック解除" : "ロック"}</span>
            </button>

            <button
              className="chip"
              disabled={off}
              onClick={() =>
                el &&
                s.remove(el.id)
              }
            >
              <UiIcon name="trash" size={16} /> <span>削除</span>
            </button>
          </div>

          {el && el.type !== 'line' && <HistorySlider label={`回転 ${Math.round(el.rotation)}°`} min={-180} max={180}
            value={((el.rotation % 360) + 540) % 360 - 180} elementId={el.id}
            disabled={!!el.locked || !!el.transformLocked} onChange={(angle) => rotateElement(el, angle)} />}
          {el && (el.type === 'sticker' || el.type === 'text') && (
            <PhotoAttachmentControls el={el} />
          )}

          {el && (
            <HistorySlider
              label={`透明度 ${Math.round(el.opacity * 100)}%`}
              min={0}
              max={100}
              step={5}
              value={Math.round(el.opacity * 100)}
              elementId={el.id}
              disabled={!!el.locked}
              onChange={(value) =>
                s.update(el.id, { opacity: value / 100 })
              }
            />
          )}
        </>
      )}

      {sub === '切り抜き' &&
        (el?.type === 'image' ? (
          <>
            <button
              className="big-btn light"
              disabled={busy}
              onClick={() =>
                setCropOpen(true)
              }
            >
              ✂ 写真をトリミング
            </button>

            <button
              className="big-btn"
              disabled={busy}
              onClick={async () => {
                setBusy(true);

                try {
                  s.update(el.id, {
                    src: await removeBg(el.src),
                  });
                } catch (error) {
                  alert(error instanceof Error
                    ? error.message
                    : '背景削除に失敗しました。端末の空きメモリを確認してください。');
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy
                ? '背景を消しています…'
                : '✂️ 背景を消す'}
            </button>

          </>
        ) : (
          <p className="hint-s">
            写真を選択
          </p>
        ))}

      {sub === '色' &&
        (el?.type === 'image' ? (
          <div className="row">
            {FILTERS.map((filter) => (
              <button
                key={filter.id}
                className={`chip ${
                  el.filter === filter.id
                    ? 'on'
                    : ''
                }`}
                onClick={() =>
                  s.update(el.id, {
                    filter: filter.id,
                  })
                }
              >
                {filter.label}
              </button>
            ))}
          </div>
        ) : (
          <p className="hint-s">
            写真を選択
          </p>
        ))}

      {sub === 'キャンバス' && (
        <>
          <div className="label">
            キャンバスのサイズ
          </div>

          <div className="row">
            {CANVAS_PRESETS.map(
              (preset) => (
                <button
                  key={preset.id}
                  disabled={preset.id === 'photo' && !s.elements.some(el => el.type === 'image')}
                  className={`chip ${
                    s.canvasPreset ===
                    preset.id
                      ? 'on'
                      : ''
                  }`}
                  onClick={() =>
                    changeCanvas(
                      preset.id,
                    )
                  }
                >
                  {preset.label}
                </button>
              ),
            )}
          </div>

          <p className="hint-s">{s.canvasWidth} × {s.canvasHeight} px</p>


          <button
            className="big-btn light"
            onClick={() =>
              setCanvasCropOpen(true)
            }
          >
            ✂ キャンバスを切り抜く
          </button>

          <div className="label">
            背景色
          </div>

          <Dots
            value={s.bgColor}
            colors={BG}
            onPick={s.setBg}
          />

        </>
      )}

      {canvasCropOpen &&
        createPortal(
          <CanvasCropModal
            onClose={() =>
              setCanvasCropOpen(false)
            }
          />,
          document.body,
        )}

      {cropOpen &&
        el?.type === 'image' &&
        createPortal(
          <PhotoCropModal
            el={el}
            onClose={() =>
              setCropOpen(false)
            }
          />,
          document.body,
        )}
    </>
  );
}

// レイヤー名
function layerName(el: CanvasEl) {
  if (el.type === 'text') {
    return el.text || '文字';
  }

  if (el.type === 'sticker') {
    return 'スタンプ';
  }

  if (el.type === 'line') {
    return 'ペン';
  }

  return '写真';
}

// 写真に直接追従するフレーム。独立したレイヤーは増やさない。
const FRAME_STYLES: { id: FrameStyle; label: string; subtitle: string }[] = [
  { id: 'none', label: 'なし', subtitle: 'フレームを外す' },
  { id: 'simple', label: 'シンプル', subtitle: 'すっきりした縁取り' },
  { id: 'double', label: '二重フレーム', subtitle: '上品な二重線' },
  { id: 'polaroid', label: 'ポラロイド', subtitle: '写真プリント風' },
  { id: 'film', label: 'フィルム', subtitle: '35mmフィルム風' },
  { id: 'album', label: '卒アル風', subtitle: '角留めの記念写真風' },
  { id: 'neon', label: 'ネオン', subtitle: '光るフレーム' },
  { id: 'magazine', label: '雑誌風', subtitle: '表紙風の文字付き' },
];

const FRAME_COLORS = [
  '#ffffff', '#21212c', '#e7bf6e', '#ff6faf',
  '#a778e4', '#56c8ed', '#70cf9f', '#ff7655',
];
  
type FramePreviewGroup = 'scene' | 'social' | 'border';

// Every thumbnail is captured from JOMON pix's REAL Konva renderer with
// the same original illustrated portrait. No external image is downloaded.
function FrameReferenceImage({
  group,
  id,
  label,
}: {
  group: FramePreviewGroup;
  id: string;
  label: string;
}) {
  return (
    <img
      className="frame-reference"
      src={`${import.meta.env.BASE_URL}frame-previews/${group}-${id}.png`}
      alt={`${label}の仕上がり参考画像`}
      loading="lazy"
      decoding="async"
      draggable={false}
    />
  );
}


function BorderFrameTab() {
  const s = useEditor();
  const photos = s.elements.filter(
    (el): el is ImageEl => el.type === 'image' && !el.hidden,
  );
  const selected = s.elements.find((el) => el.id === s.selectedId);
  const photoId =
    selected?.type === 'image' ? selected.id :
    (selected?.type === 'text' || selected?.type === 'sticker')
      ? selected.parentImageId
      : undefined;
  const photo =
    photos.find((el) => el.id === photoId) ??
    (photos.length === 1 ? photos[0] : undefined);

  const style = photo?.frame?.style ?? 'none';
  const size = photo?.frame?.size ?? 7;
  const color = photo?.frame?.color ?? '#ffffff';
  const locked = !photo || !!photo.locked;
  const apply = (next: FrameStyle) => {
    if (!photo || photo.locked) return;
    s.update(photo.id, {
      frame: next === 'none'
        ? undefined
        : { style: next, size, color },
    });
  };

  return (
    <>
      {photos.length === 0 && (
        <p className="hint-s" role="status">
          先に写真を追加してください。
        </p>
      )}

      {photos.length > 1 && (
        <>
          <p className="hint-s" style={{ fontWeight: 700, marginTop: 10 }}>
            写真を選択
          </p>
          <div style={{ display: 'flex', gap: 8, overflowX: 'auto', padding: '4px 0 10px' }}>
            {photos.map((item, index) => (
              <button
                key={item.id}
                type="button"
                onClick={() => s.select(item.id)}
                aria-pressed={photo?.id === item.id}
                style={{
                  flex: '0 0 82px',
                  padding: 5,
                  borderRadius: 12,
                  border: photo?.id === item.id ? '2px solid #ed66b6' : '1px solid #e6d9e4',
                  background: '#fff',
                  color: '#3a303c',
                }}
              >
                <img src={item.src} alt={getPhotoLabel(s.elements, item.id)}
                  style={{ width: '100%', height: 54, objectFit: 'cover', borderRadius: 7 }} />
                <span style={{ fontSize: 11 }}>
                  {getPhotoLabel(s.elements, item.id)}{item.locked && <UiIcon name="lock" size={12} />}
                </span>
              </button>
            ))}
          </div>
        </>
      )}

      {photos.length > 1 && !photo && (
        <p className="hint-s">写真を選択</p>
      )}
      {photo?.locked && (
        <p className="hint-s">写真のロックを解除してください。</p>
      )}

      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
        gap: 9,
        marginTop: 9,
      }}>
        {FRAME_STYLES.map((item) => (
          <button
            key={item.id}
            type="button"
            disabled={locked}
            aria-pressed={style === item.id}
            onClick={() => apply(item.id)}
            style={{
              textAlign: 'left',
              padding: 7,
              borderRadius: 13,
              border: style === item.id ? '2px solid #ec59b4' : '1px solid #e6d8e4',
              background: style === item.id ? '#fff0f9' : '#fff',
              color: '#40343f',
              cursor: locked ? 'not-allowed' : 'pointer',
            }}
          >
            <FrameReferenceImage group="border" id={item.id} label={item.label} />
            <div style={{ fontSize: 13, fontWeight: 700 }}>{item.label}</div>
          </button>
        ))}
      </div>

      {photo && style !== 'none' && (
        <>
          <HistorySlider
            label={`太さ ${size}%`}
            min={2}
            max={18}
            step={1}
            value={size}
            elementId={photo.id}
            disabled={!!photo.locked}
            onChange={(next) => s.update(photo.id, {
              frame: { style, color, size: next },
            })}
          />

          {style !== 'film' && style !== 'polaroid' && (
            <>
              <p className="hint-s" style={{ marginTop: 12, fontWeight: 700 }}>
                フレームの色
              </p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, padding: '6px 0' }}>
                {FRAME_COLORS.map((swatch) => (
                  <button key={swatch} type="button"
                    title={swatch}
                    aria-label={`フレームの色 ${swatch}`}
                    aria-pressed={color === swatch}
                    disabled={!!photo.locked}
                    onClick={() => s.update(photo.id, {
                      frame: { style, size, color: swatch },
                    })}
                    style={{
                      width: 34, height: 34, borderRadius: '50%',
                      background: swatch,
                      border: color === swatch ? '3px solid #e9479e' : '2px solid #c9c4cd',
                      outline: color === swatch ? '2px solid white' : 'none',
                      boxShadow: '0 0 0 1px #d6d1d8',
                    }}
                  />
                ))}
              </div>
            </>
          )}

          <button type="button" className="chip"
            disabled={!!photo.locked}
            style={{ marginTop: 10 }}
            onClick={() => apply('none')}>
            フレームを外す
          </button>
        </>
      )}
    </>
  );
}

// 観光地・プリクラ風のオリジナル背景。
function SceneFrameTab() {
  const editor = useEditor();
  const [busy, setBusy] = useState(false);
  const images = editor.elements.filter(
    (item): item is ImageEl => item.type === 'image' && !item.hidden,
  );
  const selected = editor.elements.find((item) => item.id === editor.selectedId);
  const candidateId = selected?.type === 'image'
    ? selected.id
    : (selected?.type === 'sticker' || selected?.type === 'text')
      ? selected.parentImageId
      : undefined;
  const photo = images.find((item) => item.id === candidateId)
    ?? (images.length === 1 ? images[0] : undefined);

  const separatePerson = async () => {
    if (!photo || photo.locked || busy) return;
    const originalSource = photo.src;
    setBusy(true);
    try {
      const transparentSource = await removeBg(originalSource);
      const latest = useEditor.getState().elements.find((item) => item.id === photo.id);
      if (latest?.type !== 'image' || latest.src !== originalSource) {
        throw new Error('写真が変更されました。切り抜きは適用していません。');
      }
      useEditor.getState().update(photo.id, { src: transparentSource });
    } catch (error) {
      alert(error instanceof Error ? error.message : '写真の背景を削除できませんでした。');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div style={{
        display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
        gap: 10, marginTop: 10,
      }}>
        {SCENE_PRESETS.map((item) => {
          const chosen = editor.sceneBackground === item.id;
          return (
            <button key={item.id} type="button"
              aria-pressed={chosen}
              onClick={() => editor.setSceneBackground(item.id)}
              style={{
                padding: 7, textAlign: 'left',
                border: chosen ? '2px solid #ed64b8' : '1px solid #e7d9e7',
                borderRadius: 14, background: chosen ? '#fff0fa' : '#ffffff',
                color: '#413341', cursor: 'pointer',
              }}>
              <FrameReferenceImage group="scene" id={item.id} label={item.label} />
              <div style={{ fontSize: 13, fontWeight: 700, marginTop: 6 }}>{item.label}</div>
            </button>
          );
        })}
      </div>
      {images.length > 0 && (
        <div style={{
          padding: 10, border: '1px solid #e9d9e7',
          borderRadius: 12, background: '#fff',
          display: 'flex', flexDirection: 'column', gap: 8,
        }}>
          {images.length > 1 && (
            <p className="hint-s" style={{ margin: 0 }}>
              切り抜く写真を選択
            </p>
          )}
          <button type="button" className="chip"
            disabled={!photo || photo.locked || busy}
            onClick={() => { void separatePerson(); }}>
            {busy ? '切り抜き中…' : '写真の背景を消す'}
          </button>
        </div>
      )}
    </>
  );
}

// 枠とは独立した、写真の上に重なるSNS・配信風の演出。
function SocialFrameTab() {
  const editor = useEditor();
  return (
    <>
      <div style={{
        display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
        gap: 10, marginTop: 10,
      }}>
        {SOCIAL_PRESETS.map((item) => {
          const selected = editor.socialTemplate === item.id;
          return (
            <button type="button" key={item.id}
              aria-pressed={selected}
              onClick={() => editor.setSocialTemplate(item.id)}
              style={{
                padding: 7, textAlign: 'left',
                border: selected ? '2px solid #ed64b8' : '1px solid #e7d9e7',
                borderRadius: 14,
                color: selected ? '#7d205b' : '#403742',
                background: selected ? '#fff0fa' : '#ffffff',
                cursor: 'pointer',
              }}>
              <FrameReferenceImage group="social" id={item.id} label={item.label} />
              <span style={{
                display: 'block', marginBottom: 5,
                fontSize: 12, fontWeight: 800,
              }}>{item.label}</span>
            </button>
          );
        })}
      </div>
      <div style={{
        marginTop: 12, padding: 12, borderRadius: 12,
        border: '1px solid #e3d6e5', background: '#fff',
      }}>
        <button className="chip" type="button"
          onClick={() => editor.setCanvasPreset('9:16')}>
          縦9:16に変更
        </button>
      </div>
    </>
  );
}

function FrameTab() {
  const [section, setSection] = useState('背景');
  return (
    <>
      <Seg items={['背景', '配信・SNS', '枠']} value={section} onChange={setSection} />
      {section === '背景' && <SceneFrameTab />}
      {section === '配信・SNS' && <SocialFrameTab />}
      {section === '枠' && <BorderFrameTab />}
    </>
  );
}

// レイヤータブ
function LayerTab() {
  const {
    elements,
    selectedId,
    select,
    update,
    move,
  } = useEditor();

  if (!elements.length) {
    return (
      <p className="hint-s">
        レイヤーなし
      </p>
    );
  }

  return (
    <>
      {[...elements].reverse().map((el) => {
        const thumbSrc =
          el.type === 'image'
            ? el.src
            : el.type === 'sticker'
              ? el.src
              : undefined;

        return (
          <div
            key={el.id}
            className={`layer ${
              selectedId === el.id
                ? 'on'
                : ''
            }`}
            onClick={() => select(el.id)}
          >
            <div
              className="thumb"
              style={
                thumbSrc
                  ? {
                      backgroundImage:
                        `url("${thumbSrc}")`,
                      backgroundSize: 'contain',
                      backgroundPosition: 'center',
                      backgroundRepeat: 'no-repeat',
                    }
                  : undefined
              }
            >
              {!thumbSrc &&
                (el.type === 'sticker'
                  ? el.emoji
                  : el.type === 'text'
                    ? <UiIcon name="type" />
                    : el.type === 'line'
                      ? <UiIcon name="pencil" />
                      : '')}
            </div>

            <span className="name">
              {layerName(el)}
            </span>

            <button
              onClick={(event) => {
                event.stopPropagation();
                move(el.id, 'up');
              }}
            >
              ↑
            </button>

            <button
              onClick={(event) => {
                event.stopPropagation();
                move(el.id, 'down');
              }}
            >
              ↓
            </button>

            <button
              onClick={(event) => {
                event.stopPropagation();
                update(el.id, {
                  hidden: !el.hidden,
                });
              }}
            >
              <UiIcon name={el.hidden ? "eyeOff" : "eye"} size={18} />
            </button>

            {el.type !== 'line' && (
              <button type="button"
                aria-label={el.transformLocked ? '位置とサイズの固定を解除' : '位置とサイズを固定'}
                title={el.transformLocked ? '位置・サイズ固定を解除' : '位置・サイズを固定'}
                aria-pressed={!!el.transformLocked}
                disabled={!!el.locked}
                onClick={(event) => {
                  event.stopPropagation();
                  update(el.id, { transformLocked: !el.transformLocked });
                }}
              >
                <UiIcon name={el.transformLocked ? "lock" : "unlock"} size={18} />
              </button>
            )}
            <button type="button"
              title={el.locked ? '編集ロックを解除' : '編集ロック'}
              aria-label={el.locked ? '編集ロックを解除' : '編集ロック'}
              onClick={(event) => {
                event.stopPropagation();
                update(el.id, { locked: !el.locked });
              }}
            >
              <span>編集</span>{el.locked && <UiIcon name="lock" size={14} />}
            </button>
          </div>
        );
      })}
    </>
  );
}

// メインパネル
export function Panel() {
  const {
    tab,
    elements,
    selectedId,
  } = useEditor();

  const el = elements.find(
    (item) =>
      item.id === selectedId,
  );

  const [height, setHeight] = useState<'min' | 'normal' | 'max'>('normal');
  const [toolMenu, setToolMenu] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const drag = useRef<{ y: number; id: number; height: typeof height; initial: number; min: number; max: number; next: number; mobile: boolean } | null>(null);
  const resizeFrame = useRef<number | null>(null);
  const finishFrame = useRef<number | null>(null);
  useEffect(() => () => {
    if (resizeFrame.current !== null) cancelAnimationFrame(resizeFrame.current);
    if (finishFrame.current !== null) cancelAnimationFrame(finishFrame.current);
  }, []);
  const finishResize = () => {
    if (resizeFrame.current !== null) cancelAnimationFrame(resizeFrame.current);
    resizeFrame.current = null;
    const panel = panelRef.current;
    if (panel) {
      panel.style.removeProperty('--panel-live-height');
      panel.removeAttribute('data-panel-dragging');
    }
    if (finishFrame.current !== null) cancelAnimationFrame(finishFrame.current);
    // The observer resumes after React has committed the final snap height.
    finishFrame.current = requestAnimationFrame(() => {
      finishFrame.current = null;
      window.dispatchEvent(new Event('jomon-pix:panel-resize-end'));
    });
  };
  const previousTab = useRef(tab);
  useEffect(() => {
    if (previousTab.current !== tab) {
      previousTab.current = tab;
      setToolMenu(false);
      setHeight((old) => old === 'min' ? 'normal' : old);
      if (bodyRef.current) bodyRef.current.scrollTop = 0;
    }
  }, [tab]);
  useEffect(() => {
    if (tab === 'stamp' || tab === 'glasses') {
      if (bodyRef.current) bodyRef.current.scrollTop = 0;
    }
  }, [selectedId, tab]);
  useEffect(() => {
    const showHome = () => { setToolMenu(false); setHeight((old) => old === 'min' ? 'normal' : old); };
    const showEditor = () => { setToolMenu(false); setHeight((old) => old === 'min' ? 'normal' : old); };
    window.addEventListener('jomon-pix:home', showHome);
    window.addEventListener('jomon-pix:show-editor', showEditor);
    return () => { window.removeEventListener('jomon-pix:home', showHome); window.removeEventListener('jomon-pix:show-editor', showEditor); };
  }, []);
  const activate = (id: Tab) => {
    useEditor.getState().setTab(id);
    setToolMenu(false);
    setHeight((old) => old === 'min' ? 'normal' : old);
  };
  const directTools: { id: Tab; icon: UiIconName; label: string }[] = [
    { id: 'text', icon: 'type', label: '文字' },
    { id: 'pen', icon: 'pencil', label: 'ペン' },
    { id: 'stamp', icon: 'sticker', label: 'スタンプ' },
    { id: 'mosaic', icon: 'grid', label: 'モザイク' },
  ];
  const extraTools: { id: Tab; icon: UiIconName; label: string }[] = [
    { id: 'edit', icon: 'sliders', label: '加工' },
    { id: 'magic', icon: 'eraser', label: 'スマート消去' },
    { id: 'beauty', icon: 'sparkles', label: 'ビューティー' },
    { id: 'frame', icon: 'image', label: 'フレーム' },
    { id: 'layer', icon: 'layers', label: 'レイヤー' },
  ];
  const levels = ['min', 'normal', 'max'] as const;
  const moreActive = extraTools.some((item) => item.id === tab);
  return (
    <section ref={panelRef} className={'panel editor-panel panel-' + height + (tab === 'beauty' && !toolMenu ? ' panel-beauty' : '')}>
      <button type="button" className="panel-grip" aria-label="操作パネルの高さを変更"
        aria-expanded={height !== 'min'}
        onPointerDown={(event) => {
          if (!event.isPrimary || (event.pointerType === 'mouse' && event.button !== 0) || drag.current) return;
          const panel = panelRef.current;
          if (!panel) return;
          if (finishFrame.current !== null) {
            cancelAnimationFrame(finishFrame.current);
            finishFrame.current = null;
          }
          const initial = panel.getBoundingClientRect().height;
          const min = event.currentTarget.getBoundingClientRect().height +
            (panel.querySelector('.bottom-tools')?.getBoundingClientRect().height ?? 60);
          const app = panel.closest('.app');
          const viewport = app?.getBoundingClientRect().height ?? window.innerHeight;
          const max = Math.max(initial, min, Math.min(470, viewport * (app?.classList.contains('keyboard-open') ? .45 : viewport <= 480 ? .43 : .48)));
          const mobile = window.matchMedia('(max-width: 899px)').matches;
          drag.current = { y: event.clientY, id: event.pointerId, height, initial, min, max, next: initial, mobile };
          if (mobile) {
            panel.style.setProperty('--panel-live-height', initial + 'px');
            panel.setAttribute('data-panel-dragging', '');
          }
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const start = drag.current;
          if (!start || start.id !== event.pointerId || !start.mobile) return;
          start.next = Math.max(start.min, Math.min(start.max, start.initial + start.y - event.clientY));
          if (resizeFrame.current !== null) return;
          resizeFrame.current = requestAnimationFrame(() => {
            resizeFrame.current = null;
            const active = drag.current;
            if (active) panelRef.current?.style.setProperty('--panel-live-height', active.next + 'px');
          });
        }}
        onPointerUp={(event) => {
          const start = drag.current;
          if (!start || start.id !== event.pointerId) return;
          drag.current = null;
          const dy = event.clientY - start.y;
          const index = levels.indexOf(start.height);
          if (Math.abs(dy) >= 24) {
            // Snap one level for a short swipe; a full-height swipe may skip a level.
            const distance = Math.abs(dy);
            const steps = distance >= Math.max(140, (start.max - start.min) * .8) ? 2 : 1;
            setHeight(levels[Math.max(0, Math.min(2, index + (dy < 0 ? steps : -steps)))]);
          } else setHeight(start.height === 'min' ? 'normal' : start.height === 'max' ? 'normal' : 'min');
          finishResize();
        }}
        onPointerCancel={(event) => {
          if (drag.current?.id !== event.pointerId) return;
          drag.current = null;
          finishResize();
        }}
        onLostPointerCapture={(event) => {
          if (drag.current?.id !== event.pointerId) return;
          drag.current = null;
          finishResize();
        }}
        onClick={(event) => {
          // Keyboard/assistive-technology activation has no pointer sequence.
          if (event.detail === 0 && !drag.current) setHeight((old) => old === 'min' ? 'normal' : old === 'max' ? 'normal' : 'min');
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
            event.preventDefault();
            setHeight((old) => levels[Math.max(0, Math.min(2, levels.indexOf(old) + (event.key === 'ArrowUp' ? 1 : -1)))]);
          }
        }}><span aria-hidden="true" /></button>
      <div className="panel-content" ref={bodyRef} hidden={height === 'min'}>
      {toolMenu ? <div className="extra-tool-grid">
        {extraTools.map((item) => <button type="button" key={item.id}
          className={'tab ' + (tab === item.id ? 'on' : '')}
          onClick={() => activate(item.id)}><span className="ic"><UiIcon name={item.icon} /></span>{item.label}</button>)}
      </div> : <>

      {tab === 'image' && <ImageTab />}

      {tab === 'text' && (
        <TextTab
          el={
            el?.type === 'text'
              ? el
              : undefined
          }
        />
      )}

      {tab === 'pen' && <PenTab />}

      {tab === 'stamp' && <StampTab />}

      {tab === 'glasses' && <StampTab initialSub="サングラス" />}

      {tab === 'mosaic' && <MosaicPanel />}

      {tab === 'magic' && <SmartEraserPanel />}

      {tab === 'beauty' && <BeautyPanel />}

      {tab === 'edit' && (
        <EditTab
          key={selectedId ?? 'none'}
          el={el}
        />
      )}

      {tab === 'frame' && <FrameTab />}

      {tab === 'layer' && <LayerTab />}
      </>}
      </div>
      <nav className="bottom-tools" aria-label="加工メニュー">
        {directTools.map((item) => <button type="button" key={item.id}
          className={'tab ' + (!toolMenu && (tab === item.id || (item.id === 'stamp' && tab === 'glasses')) ? 'on' : '')}
          onClick={() => activate(item.id)}><span className="ic"><UiIcon name={item.icon} /></span>{item.label}</button>)}
        <button type="button" className={'tab ' + (toolMenu || moreActive ? 'on' : '')}
          aria-expanded={toolMenu} onClick={() => { setToolMenu((old) => !old); setHeight((old) => old === 'min' ? 'normal' : old); }}>
          <span className="ic"><UiIcon name="sliders" /></span>加工
        </button>
      </nav>
    </section>
  );
}
