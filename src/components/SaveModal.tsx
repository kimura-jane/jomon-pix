import { UiIcon } from './UiIcon';
import { uiMessage } from '../lib/uiLanguage';

import { useEffect, useMemo, useRef, useState } from 'react';
import { sizeText, type Size } from '../lib/canvasSizes';
import type { ExportOption } from '../lib/stageRef';
import { isNativeApp, shareNativeFile } from '../lib/nativeFileShare';

type Props = {
  initialBlob: Blob;
  options: ExportOption[];
  initial: ExportOption;
  onResize: (size: Size) => Promise<Blob>;
  onClose: () => void;
};

export function SaveModal({ initialBlob, options, initial, onResize, onClose }: Props) {
  const [blob, setBlob] = useState(initialBlob);
  const [choice, setChoice] = useState(initial);
  const [resizing, setResizing] = useState(false);
  const resizeLock = useRef(false);
  const changeSize = async (option: ExportOption) => {
    if (resizeLock.current || saving || choice.id === option.id) return;
    resizeLock.current = true;
    setResizing(true);
    setSaveError(null);
    try {
      const next = await onResize(option.size);
      setBlob(next);
      setChoice(option);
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
      className="modal-bg"
      onClick={() => { if (!resizing && !saving) onClose(); }}
      style={{
        overflowY: 'auto',
      }}
    >
      <div
        className="modal"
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

        <div className="size-choice-list" role="group" aria-label="保存サイズ">
          {options.filter(option => option.id === 'photo' || option.id === 'current').map(option => (
            <button type="button" key={option.id} className="btn big"
              aria-pressed={choice.id === option.id} disabled={resizing || saving}
              onClick={() => void changeSize(option)}>
              <span>{option.label}</span><small>{sizeText(option.size)}</small>
            </button>
          ))}
          <div className="size-choice-grid">
            {options.filter(option => option.id !== 'photo' && option.id !== 'current').map(option => (
              <button type="button" key={option.id} className="btn"
                aria-pressed={choice.id === option.id} disabled={resizing || saving}
                onClick={() => void changeSize(option)}>
                <span>{option.label}</span><small>{sizeText(option.size)}</small>
              </button>
            ))}
          </div>
        </div>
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

        {native && <p className="hint">共有画面で「画像を保存」を選択</p>}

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
          className="btn big ghost"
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
