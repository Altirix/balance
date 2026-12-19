import { useRef, useState } from 'react';
import { t } from '../../i18n';
import '../../styles/preset-menu.css';

interface SavePresetBoxProps {
  /** Save the split under a name. Returns an error message, or null when it was saved. */
  onSave: (name: string) => Promise<string | null>;
  /** Hands back the saved name, or null on Cancel. */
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
      <div className="field">
        <label className="field__label" htmlFor="save-preset-name">
          {s.nameLabel}
        </label>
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
          aria-invalid={error ? true : undefined}
          aria-describedby={`save-preset-hint${error ? ' save-preset-error' : ''}`}
        />
        <p id="save-preset-hint" className="field__hint">
          {s.nameHint}
        </p>
        {error ? (
          <p id="save-preset-error" className="field__error">
            {error}
          </p>
        ) : null}
      </div>
      <div className="button-row">
        <button type="button" className="button" disabled={busy} onClick={submit}>
          {t.common.savePreset}
        </button>
        <button type="button" className="button button--secondary" onClick={() => onDone(null)}>
          {t.common.cancel}
        </button>
      </div>
    </div>
  );
}
