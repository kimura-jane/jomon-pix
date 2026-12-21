import { UiIcon } from './UiIcon';
import { uiMessage } from '../lib/uiLanguage';

import { useEffect, useMemo, useRef, useState } from 'react';
import { sizeText, type FitMode, type Size } from '../lib/canvasSizes';
import { SizeChoices, FitModeSwitch } from './SizeChoices';
import type { ExportOption } from '../lib/stageRef';
import { isNativeApp, shareNativeFile } from '../lib/nativeFileShare';

type Props = {
  initialBlob: Blob;
  options: ExportOption[];
  initial: ExportOption;
  onResize: (size: Size, mode: FitMode) => Promise<Blob>;
  onClose: () => void;
};

export function SaveModal({ initialBlob, options, initial, onResize, onClose }: Props) {
  const [blob, setBlob] = useState(initialBlob);
  const [choice, setChoice] = useState(initial);
  const [mode, setMode] = useState<FitMode>('contain');
  const [resizing, setResizing] = useState(false);
  const resizeLock = useRef(false);
  const changeSize = async (option: ExportOption, nextMode: FitMode = mode) => {
    if (resizeLock.current || saving || (choice.id === option.id && mode === nextMode)) return;
    resizeLock.current = true;
    setResizing(true);
    setSaveError(null);
    try {
      const next = await onResize(option.size, nextMode);
      setBlob(next);
      setChoice(option);
      setMode(nextMode);
    } catch {
      setSaveError(uiMessage('画像の作成に失敗しました'));
    } finally {
      resizeLock.current = false;
      setResizing(false);
    }
  };
  const [preview, setPreview] = useState<{ blob: Blob; url: string }>();
  const url = preview?.blob === blob ? preview.url : undefined;
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const native = isNativeApp();

  useEffect(() => {
    const u = URL.createObjectURL(blob);

    setPreview({ blob, url: u });

    return () => URL.revokeObjectURL(u);
  }, [blob]);

  const file = useMemo(
    () =>
      new File(
        [blob],
        `jomon-pix-${Date.now()}.png`,
        { type: 'image/png' },
      ),
    [blob],
  );

  const canShare = native || (
    typeof navigator !== 'undefined' &&
    typeof navigator.canShare === 'function' &&
    navigator.canShare({ files: [file] })
  );

  const share = async () => {
    if (saving || resizeLock.current || !url) return;
    setSaving(true);
    setSaveError(null);
    try {
      if (native) {
        await shareNativeFile(blob, file.name);
      } else {
        await navigator.share({ files: [file] });
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : '';
      if (!/abort|cancel|dismiss/i.test(message)) {
        setSaveError(uiMessage('共有できませんでした。') +
          (native ? uiMessage('もう一度お試しください。') : uiMessage('画像を長押しして保存してください。')));
      }
    } finally {
      setSaving(false);
    }
  };

  const download = () => {
    if (!url || resizeLock.current) return;

    const a = document.createElement('a');
    a.href = url;
    a.download = file.name;

    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  return (
    <div
      className="modal-bg size-sheet-bg"
      onClick={() => { if (!resizing && !saving) onClose(); }}
      style={{
        overflowY: 'auto',
      }}
    >
      <div
        className="modal size-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="画像保存"
        onClick={(e) => e.stopPropagation()}
        style={{
          maxHeight: 'calc(100dvh - 32px)',
          minHeight: 0,
          overflowY: 'auto',
          WebkitOverflowScrolling: 'touch',
          overscrollBehavior: 'contain',
          boxSizing: 'border-box',
          paddingBottom:
            'max(18px, env(safe-area-inset-bottom))',
        }}
      >
        <h3>画像保存</h3>
        {saveError && <p className="ui-inline-error" role="alert">{saveError}</p>}

        {url && (
          <img
            className="preview"
            src={url}
            alt="完成画像"
            style={{
              width: 'auto',
              height: 'auto',
              maxWidth: '100%',
              maxHeight: 'min(28dvh, 300px)',
              objectFit: 'contain',
              alignSelf: 'center',
              flexShrink: 0,
            }}
          />
        )}

        <div className="size-current-dimensions" aria-live="polite">{sizeText(choice.size)}</div>
        <FitModeSwitch mode={mode} disabled={resizing || saving} onChange={next => void changeSize(choice, next)} />
        <SizeChoices options={options} selected={choice.id} disabled={resizing || saving}
          onChoose={option => void changeSize(option)} />
        {resizing && <p role="status" className="hint">プレビューを作成中…</p>}

        {canShare && (
          <button
            type="button"
            className="btn primary big"
            onClick={share}
            disabled={saving || resizing || !url}
            style={{ flexShrink: 0 }}
          >
            <UiIcon name="image" size={18} /> <span>{saving ? "準備中…" : "写真に保存・共有"}</span>
          </button>
        )}


        {!native && (
          <button
            type="button"
            className="btn big"
            onClick={download}
            disabled={resizing || saving || !url}
            style={{ flexShrink: 0 }}
          >
            <UiIcon name="download" size={18} /> <span>ファイルに保存</span>
          </button>
        )}

        <button
          type="button"
          className="size-dismiss"
          onClick={onClose}
          disabled={resizing || saving}
          style={{ flexShrink: 0 }}
        >
          閉じる
        </button>
      </div>
    </div>
  );
}
