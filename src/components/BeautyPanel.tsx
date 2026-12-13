import { UiIcon } from './UiIcon';
import { useEffect, useState } from 'react';
import { useEditor } from '../store';
import { countAutoFaceTargets } from '../lib/autoFaceDeco';
import type { ImageEl, BeautySettings } from '../types';
import { BEAUTY_FIELDS, DEFAULT_BEAUTY } from '../lib/beautyProcessor';
import { useBeautyStatus } from '../lib/beautyStatus';
import { HistorySlider } from './HistorySlider';
import { getPhotoLabel } from '../lib/photoAttachments';
import { DEFAULT_MAKEUP_STRENGTH, normalizeMakeupStrength } from '../lib/faceMakeup';
import { MAKEUP_PRESETS, clearFaceMakeupOverrides, MAKEUP_FIELDS, type MakeupPreset } from '../lib/makeupPresets';

type AdjustmentKey = keyof BeautySettings | 'makeupStrength';
type Control = {
  key: AdjustmentKey;
  label: string;
};
const CONTROLS: Control[] = [
  { key: 'smooth', label: '美肌' },
  { key: 'bright', label: '明るさ' },
  { key: 'warmth', label: '血色' },
  { key: 'slim', label: '小顔' },
  { key: 'chin', label: 'あごシャープ' },
  { key: 'eyes', label: '目の大きさ' },
  { key: 'makeupStrength', label: 'メイクの濃さ' },
  { key: 'lip', label: 'リップ' },
  { key: 'blush', label: 'チーク' },
  { key: 'legSlim', label: '脚を細く' },
  { key: 'legLength', label: '脚を長く' },
];

export function BeautyPanel() {
  const editor = useEditor();
  const photos = editor.elements.filter(
    (el): el is ImageEl => el.type === 'image' && !el.hidden,
  );
  const selected = editor.elements.find((el) => el.id === editor.selectedId);
  const targetId = selected?.type === 'image'
    ? selected.id
    : selected?.type === 'text' || selected?.type === 'sticker'
      ? selected.parentImageId
      : undefined;
  const photo = photos.find((el) => el.id === targetId) ??
    (photos.length === 1 ? photos[0] : undefined);
  // Saved projects from earlier versions have no leg fields.
  const beauty = { ...DEFAULT_BEAUTY, ...photo?.beauty };

  const [target, setTarget] = useState<'all' | number>('all');
  const [section, setSection] = useState<'face' | 'makeup' | 'body'>('face');
  const [adjustment, setAdjustment] = useState<Record<'face' | 'makeup' | 'body', AdjustmentKey>>({
    face: 'smooth', makeup: 'lip', body: 'legSlim',
  });
  const sectionControls = CONTROLS.filter(({ key }) => section === 'body'
    ? key === 'legSlim' || key === 'legLength'
    : section === 'makeup' ? key === 'makeupStrength' || key === 'lip' || key === 'blush' || key === 'warmth'
      : !['legSlim', 'legLength', 'lip', 'blush', 'makeupStrength'].includes(key));
  const activeControl = sectionControls.find(control => control.key === adjustment[section]) ?? sectionControls[0];
  const [faceInfo, setFaceInfo] = useState<{ photoId: string; src: string; count: number } | null>(null);
  const [faceBusy, setFaceBusy] = useState(false);
  const [faceError, setFaceError] = useState('');

  const photoId = photo?.id;
  const photoSrc = photo?.src;
  useEffect(() => {
    let cancelled = false;
    setFaceInfo(null);
    setTarget('all');
    setFaceError('');
    if (!photoId || !photoSrc) { setFaceBusy(false); return; }
    setFaceBusy(true);
    const current = useEditor.getState().elements.find(
      (el): el is ImageEl => el.id === photoId && el.type === 'image');
    if (!current || current.hidden) { setFaceBusy(false); return; }
    void countAutoFaceTargets(current).then((count) => {
      if (!cancelled) setFaceInfo({ photoId, src: photoSrc, count });
    }).catch((error) => {
      if (!cancelled) {
        console.error('[JOMON PIX] Beauty face scan failed', error);
        setFaceError('顔認識に失敗しました。');
      }
    }).finally(() => { if (!cancelled) setFaceBusy(false); });
    return () => { cancelled = true; };
  }, [photoId, photoSrc]);

  const count = faceInfo && faceInfo.photoId === photoId && faceInfo.src === photoSrc
    ? faceInfo.count : 0;
  const selectedIndex = target === 'all' ? null : target < count ? target : null;
  const override = selectedIndex === null
    ? undefined : photo?.beautyFaceOverrides?.[String(selectedIndex)];
  // Single-person photos no longer need a target picker. Preserve the
  // effective settings of older projects that have an individual override.
  const singleOverride = count === 1 && target === 'all' ? photo?.beautyFaceOverrides?.['0'] : undefined;
  const visibleSettings = { ...DEFAULT_BEAUTY, ...beauty, ...singleOverride, ...override };
  const chosenStyle = selectedIndex === null
    ? (count === 1 ? photo?.makeupFaceStyles?.['0'] ?? photo?.makeupStyle : photo?.makeupStyle)
    : (photo?.makeupFaceStyles?.[String(selectedIndex)] ?? photo?.makeupStyle);
  const selectedPreset = chosenStyle === 'none' ? undefined : chosenStyle;
  const strengthIndex = selectedIndex ?? (count===1 ? 0 : null);
  const strength = normalizeMakeupStrength((strengthIndex===null ? undefined : photo?.makeupFaceStrengths?.[String(strengthIndex)]) ?? photo?.makeupStrength);
  const activeKey = activeControl.key;
  const activeValue = activeKey==='makeupStrength' ? strength : visibleSettings[activeKey];
  const faceHasMakeup = selectedIndex !== null &&
    photo?.makeupFaceStyles?.[String(selectedIndex)] !== undefined;

  const status = useBeautyStatus((store) => photo ? store.byImage[photo.id] : undefined);
  const [showSlowProcessing, setShowSlowProcessing] = useState(false);
  useEffect(() => {
    setShowSlowProcessing(false);
    if (status?.state !== 'processing') return;
    // Avoid a flashing explanatory message for every fast slider change.
    const timer = window.setTimeout(() => setShowSlowProcessing(true), 550);
    return () => window.clearTimeout(timer);
  }, [status?.state, photo?.id]);
  const showBeautyNotice = !!status && (
    status.state === 'error' ||
    status.state === 'no-face' ||
    (status.state === 'processing' && showSlowProcessing) ||
    (status.state === 'ready' && /失敗|できません|調整できます/.test(status.message))
  );
  const comparing = useBeautyStatus((store) => store.comparingId === photo?.id);
  const setComparing = useBeautyStatus((store) => store.setComparing);
  const hasLeg = beauty.legSlim > 0 || beauty.legLength > 0;
  const hasFaceOverride = !!override && Object.keys(override).length > 0;
  const hasMakeup = !!photo?.makeupStyle ||
    Object.values(photo?.makeupFaceStyles ?? {}).some((style) => style !== 'none');
  const hasValue = target === 'all'
    ? BEAUTY_FIELDS.some((key) => visibleSettings[key] > 0) || hasMakeup
    : hasFaceOverride || faceHasMakeup || hasLeg;

  const change = (field: AdjustmentKey, value: number) => {
    if (!photo || photo.locked) return;
    if(field==='makeupStrength') {
      if(!selectedPreset)return;
      if(target==='all') editor.update(photo.id,{makeupStrength:value,makeupFaceStrengths:undefined});
      else if(selectedIndex!==null) editor.update(photo.id,{makeupFaceStrengths:{...photo.makeupFaceStrengths,[String(selectedIndex)]:value}});
      return;
    }
    // Legs always belong to the photo, even when editing a single face.
    if (target === 'all' || field === 'legSlim' || field === 'legLength') {
      const next = { ...photo.beautyFaceOverrides };
      if (count === 1 && target === 'all' && next['0'] && field !== 'legSlim' && field !== 'legLength') {
        const patch = { ...next['0'] };
        delete patch[field];
        if (Object.keys(patch).length) next['0'] = patch;
        else delete next['0'];
        editor.update(photo.id, { beauty: { ...beauty, [field]: value },
          beautyFaceOverrides: Object.keys(next).length ? next : undefined });
      } else editor.update(photo.id, { beauty: { ...beauty, [field]: value } });
    } else if (selectedIndex !== null) {
      editor.update(photo.id, {
        beautyFaceOverrides: {
          ...photo.beautyFaceOverrides,
          [String(selectedIndex)]: {
            ...photo.beautyFaceOverrides?.[String(selectedIndex)],
            [field]: value,
          },
        },
      });
    }
  };


  const applyMakeupPreset = (preset: MakeupPreset) => {
    if (!photo || photo.locked || faceBusy || count === 0) return;
    setAdjustment(old=>({...old,makeup:'makeupStrength'}));
    if (target === 'all') {
      // A global preset replaces old per-face beauty adjustments so *every*
      // detected face receives the chosen look; legs are never modified.
      editor.update(photo.id, {
        beauty: { ...beauty, ...preset.values },
        beautyFaceOverrides: clearFaceMakeupOverrides(photo.beautyFaceOverrides),
        makeupStyle: preset.id,
        makeupFaceStyles: undefined,
        makeupStrength: DEFAULT_MAKEUP_STRENGTH,
        makeupFaceStrengths: undefined,
      });
    } else if (selectedIndex !== null) {
      editor.update(photo.id, {
        beautyFaceOverrides: {
          ...photo.beautyFaceOverrides,
          [String(selectedIndex)]: {
            ...photo.beautyFaceOverrides?.[String(selectedIndex)],
            ...preset.values,
          },
        },
        makeupFaceStyles: {
          ...photo.makeupFaceStyles,
          [String(selectedIndex)]: preset.id,
        },
        makeupFaceStrengths: {...photo.makeupFaceStrengths,[String(selectedIndex)]:DEFAULT_MAKEUP_STRENGTH},
      });
    }
  };

  const removeMakeup = () => {
    if (!photo || photo.locked) return;
    setAdjustment(old=>({...old,makeup:'lip'}));
    const empty = Object.fromEntries(MAKEUP_FIELDS.map((field) => [field, 0])) as
      Record<typeof MAKEUP_FIELDS[number], number>;
    if (target === 'all') {
      editor.update(photo.id, {
        beauty: { ...beauty, ...empty },
        beautyFaceOverrides: clearFaceMakeupOverrides(photo.beautyFaceOverrides),
        makeupStyle: undefined,
        makeupFaceStyles: undefined,
        makeupStrength: undefined,
        makeupFaceStrengths: undefined,
      });
    } else if (selectedIndex !== null) {
      editor.update(photo.id, {
        beautyFaceOverrides: {
          ...photo.beautyFaceOverrides,
          [String(selectedIndex)]: {
            ...photo.beautyFaceOverrides?.[String(selectedIndex)],
            ...empty,
          },
        },
        makeupFaceStyles: {
          ...photo.makeupFaceStyles,
          [String(selectedIndex)]: 'none',
        },
        makeupFaceStrengths: {...photo.makeupFaceStrengths,[String(selectedIndex)]:DEFAULT_MAKEUP_STRENGTH},
      });
    }
  };

  const reset = () => {
    if (!photo || photo.locked) return;
    if (target === 'all') {
      editor.update(photo.id, {
        beauty: undefined,
        beautyFaceOverrides: undefined,
        makeupStyle: undefined,
        makeupFaceStyles: undefined,
        makeupStrength: undefined,
        makeupFaceStrengths: undefined,
      });
    } else if (selectedIndex !== null) {
      if (hasFaceOverride || faceHasMakeup) {
        const next = { ...photo.beautyFaceOverrides };
        delete next[String(selectedIndex)];
        const nextStyles = { ...photo.makeupFaceStyles };
        delete nextStyles[String(selectedIndex)];
        const nextStrengths={...photo.makeupFaceStrengths};
        delete nextStrengths[String(selectedIndex)];
        editor.update(photo.id, {
          beautyFaceOverrides: next,
          makeupFaceStyles: nextStyles,
          makeupFaceStrengths: nextStrengths,
        });
      } else if (hasLeg) {
        // Global leg sliders remain usable with a face selected. Reset only
        // the legs; do not unexpectedly clear other faces' adjustments.
        editor.update(photo.id, {
          beauty: { ...beauty, legSlim: 0, legLength: 0 },
        });
      }
    }
  };

  if (!photos.length) {
    return (
      <div className="soon">
        <p>先に写真を追加してください。</p>
      </div>
    );
  }

  return (
    <>

      {photos.length > 1 && (
        <div className="beauty-photo-list" role="group" aria-label="写真を選択">
          {photos.map((item) => (
            <button type="button" className="beauty-photo-choice" key={item.id}
              onClick={() => editor.select(item.id)} aria-pressed={photo?.id === item.id}>
              <img src={item.src} alt="" />
              <span>{getPhotoLabel(editor.elements, item.id)}{item.locked && <UiIcon name="lock" size={12} />}</span>
            </button>
          ))}
        </div>
      )}

      {!photo ? (
        <p className="hint-s">写真を選択</p>
      ) : (
        <>
          {photo.locked && <p className="hint-s">写真のロックを解除してください。</p>}
          <div className="beauty-compare-bar">
            <div className="beauty-status-row" data-beauty-state={status?.state ?? 'idle'}>
              <div className="beauty-count">
                {faceBusy && <span role="status">顔の位置を確認中…</span>}
                {!faceBusy && count > 0 && <span role="status">{'顔を' + count + '人認識しました'}</span>}
                {!faceBusy && count === 0 && <span>顔を検出できませんでした。</span>}
              </div>
              <button type="button" className="chip beauty-compare"
                aria-pressed={comparing} disabled={!hasValue || status?.state !== 'ready'}
                onPointerDown={() => setComparing(photo.id, true)}
                onPointerUp={() => setComparing(photo.id, false)}
                onPointerCancel={() => setComparing(photo.id, false)}
                onPointerLeave={() => setComparing(photo.id, false)}
                onTouchStart={() => setComparing(photo.id, true)}
                onTouchEnd={() => setComparing(photo.id, false)}
                onTouchCancel={() => setComparing(photo.id, false)}
                onKeyDown={(event) => {
                  if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); setComparing(photo.id, true); }
                }}
                onKeyUp={() => setComparing(photo.id, false)}
                onBlur={() => setComparing(photo.id, false)}>
                {comparing ? '加工前を表示中' : '長押しで比較'}
              </button>
            </div>
            {!faceBusy && count > 1 && (
              <div className="beauty-option-strip" role="group" aria-label="ビューティーの加工対象">
                <button type="button" className="chip" aria-pressed={target === 'all'}
                  onClick={() => setTarget('all')}>全員</button>
                {Array.from({ length: count }, (_, index) => (
                  <button type="button" key={index} className="chip"
                    aria-pressed={target === index} onClick={() => setTarget(index)}>左から{index + 1}人目</button>
                ))}
              </div>
            )}
            <div className="seg beauty-sections">
              {(['face','makeup','body'] as const).map((id) => <button type="button" key={id}
                className={section === id ? 'on' : ''} aria-pressed={section === id}
                onClick={() => setSection(id)}>{id === 'face' ? '顔補正' : id === 'makeup' ? 'メイク' : '体型'}</button>)}
            </div>
          </div>
          {faceError && <p role="status" className="hint-s">{faceError}</p>}
          {showBeautyNotice && <p role="status" className="hint-s beauty-notice">{status?.state === 'processing' ? '加工中…' : status?.message}</p>}

          {section === 'makeup' && <section className="makeup-presets" aria-label="ワンタップメイク">
            <div className="makeup-preset-strip">
            <div className="makeup-preset-grid" role="group" aria-label="メイクの種類">
              {MAKEUP_PRESETS.map((preset) => {
                const active = selectedPreset === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    className="makeup-preset-button"
                    aria-label={preset.label}
                    aria-pressed={active}
                    disabled={photo.locked || faceBusy || count === 0}
                    onClick={() => applyMakeupPreset(preset)}
                  >
                    <span className="makeup-preset-swatch"
                      style={{ backgroundColor: preset.tint }} aria-hidden="true" />
                    <span className="makeup-preset-title">{preset.label}</span>
                    {active && <span className="makeup-preset-check" aria-hidden="true">✓</span>}
                  </button>
                );
              })}
            </div>
              <button type="button" className="makeup-preset-button beauty-remove-makeup"
                disabled={photo.locked || faceBusy || count === 0}
                onClick={removeMakeup}><UiIcon name="close" size={20}/><span>メイクを外す</span></button>
            </div>
          </section>}

          <div className="beauty-option-strip" role="group" aria-label="調整項目">
            {sectionControls.map(control => (
              <button key={control.key} type="button" className="chip"
                disabled={control.key==='makeupStrength' && !selectedPreset}
                aria-pressed={activeControl.key === control.key}
                onClick={() => setAdjustment(old => ({ ...old, [section]: control.key }))}>
                {control.label}
              </button>
            ))}
          </div>
          <div className="beauty-slider-row">
            <HistorySlider key={activeControl.key} label={activeControl.label}
              min={0} max={100} step={1}
              value={activeValue} elementId={photo.id}
              disabled={photo.locked || (activeKey==='makeupStrength'&&!selectedPreset)} onChange={value => change(activeControl.key, value)} />
            <output className="beauty-slider-value">{activeValue}%</output>
          </div>
          <button type="button" className="chip beauty-reset"
            disabled={!hasValue || photo.locked}
            onClick={reset}>
            {target === 'all' ? '全員の補正をリセット' : hasFaceOverride || faceHasMakeup ? 'この顔の個別設定を解除' : '脚の補正をリセット'}
          </button>
        </>
      )}
    </>
  );
}
