import { sizeText, type FitMode, type Size } from '../lib/canvasSizes';

type Choice<Id extends string> = { id: Id; label: string; size: Size };

export function FitModeSwitch({ mode, onChange, disabled }: {
  mode: FitMode; onChange: (mode: FitMode) => void; disabled?: boolean;
}) {
  return <div className="size-fit-switch" role="group" aria-label="収まり方">
    <button type="button" aria-pressed={mode === 'contain'} disabled={disabled}
      onClick={() => onChange('contain')}>余白あり</button>
    <button type="button" aria-pressed={mode === 'cover'} disabled={disabled}
      onClick={() => onChange('cover')}>余白なし</button>
  </div>;
}

export function SizeChoices<Id extends string>({ options, selected, disabled, onChoose, photoSrc, label = '保存サイズ', mode = 'contain' }: {
  options: Choice<Id>[]; selected?: Id; disabled?: boolean;
  onChoose: (option: Choice<Id>) => void; photoSrc?: string; label?: string; mode?: FitMode;
}) {
  const direct = options.filter(option => option.id === 'photo' || option.id === 'current');
  const ratios = options.filter(option => option.id !== 'photo' && option.id !== 'current');
  return <div className="size-choice-list" role="group" aria-label={label}>
    {direct.map(option => <button type="button" key={option.id} className="size-row"
      aria-pressed={selected === undefined ? undefined : selected === option.id}
      disabled={disabled} onClick={() => onChoose(option)}>
      <span>{option.label}</span><small>{sizeText(option.size)}</small>
    </button>)}
    <div className="size-choice-grid">
      {ratios.map(option => {
        const scale = 40 / Math.max(option.size.width, option.size.height);
        return <button type="button" key={option.id} className="size-ratio"
          aria-label={option.label} aria-pressed={selected === undefined ? undefined : selected === option.id}
          disabled={disabled} onClick={() => onChoose(option)}>
          <span className="ratio-icon-slot" aria-hidden="true">
            <span className="ratio-icon" style={{width: option.size.width * scale, height: option.size.height * scale}}>
              {photoSrc && <img src={photoSrc} alt="" style={{objectFit:mode}} />}
            </span>
          </span>
          <span>{option.id === 'square' ? '1:1' : option.label}</span>
        </button>;
      })}
    </div>
  </div>;
}
