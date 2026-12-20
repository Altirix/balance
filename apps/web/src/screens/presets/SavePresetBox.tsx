import { useRef, useState } from 'react';
import { t } from '../../i18n';
import '../../styles/preset-menu.css';
import { SheetActions } from '../../components/SheetActions';
import { FieldBlock } from '../../components/FieldBlock';

interface SavePresetBoxProps {
  /** Returns an error message, or null when it was saved. */
  onSave: (name: string) => Promise<string | null>;
  /** The saved name, or null on Cancel. */
  onDone: (savedName: string | null) => void;
}

/** "Save this split as a preset…" in the Preset menu: a name field, Save preset and Cancel. */
export function SavePresetBox({ onSave, onDone }: SavePresetBoxProps) {
  const s = t.presets.saveAs;
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // Not a <form>: the box sits inside the expense form, and a nested form would submit that one.
  function submit() {
    setBusy(true);
    onSave(name).then((problem) => {
      setBusy(false);
      if (problem === null) {
        onDone(name.trim());
        return;
      }
      setError(problem);
      inputRef.current?.focus();
    }, reportError);
  }

  return (
    <div role="group" aria-label={s.button} className="save-preset">
      <FieldBlock id="save-preset-name" label={s.nameLabel} hint={s.nameHint} error={error}>
        {(aria) => (
          <input
            id="save-preset-name"
            className="input"
            value={name}
            autoComplete="off"
            autoFocus
            ref={inputRef}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              e.preventDefault();
              submit();
            }}
            {...aria}
          />
        )}
      </FieldBlock>
      <SheetActions
        primary={{ label: t.common.savePreset, disabled: busy, onClick: submit }}
        secondary={{ label: t.common.cancel, onClick: () => onDone(null) }}
      />
    </div>
  );
}
