import { useEffect, useRef, useState } from 'react';
import { t } from '../../i18n';

interface SavePresetBoxProps {
  /** False while the split is not valid. */
  canSave: boolean;
  /** Save the split under a name. Returns an error message, or null when it was saved. */
  onSave: (name: string) => Promise<string | null>;
  /**
   * In the Preset menu: opens on the name field and, instead of closing to its button, hands back
   * the saved name (or null on Cancel).
   */
  onDone?: (savedName: string | null) => void;
}

/** "Save as preset" in the split editor (wireframe wf-split-editor, element 6). */
export function SavePresetBox({ canSave, onSave, onDone }: SavePresetBoxProps) {
  const s = t.presets.saveAs;
  const [open, setOpen] = useState(onDone !== undefined);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [savedName, setSavedName] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  // Not a <form>: the box sits inside the expense form, and a nested form would submit that one.
  async function submit() {
    setBusy(true);
    const problem = await onSave(name);
    setBusy(false);
    if (problem !== null) {
      setError(problem);
      inputRef.current?.focus();
      return;
    }
    if (onDone !== undefined) {
      onDone(name.trim());
      return;
    }
    setSavedName(name.trim());
    setError(null);
    setName('');
    setOpen(false);
  }

  if (!open) {
    return (
      <div className="save-preset">
        <div>
          <button
            type="button"
            className="button button--secondary"
            disabled={!canSave}
            onClick={() => {
              setSavedName(null);
              setOpen(true);
            }}
          >
            {s.button}
          </button>
        </div>
        {savedName !== null ? (
          <p role="status" className="field__hint">
            {s.saved(savedName)}
          </p>
        ) : null}
      </div>
    );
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
          ref={inputRef}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            void submit();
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
        <button type="button" className="button" disabled={busy} onClick={() => void submit()}>
          {t.common.savePreset}
        </button>
        <button
          type="button"
          className="button button--secondary"
          onClick={() => {
            if (onDone !== undefined) {
              onDone(null);
              return;
            }
            setOpen(false);
            setError(null);
          }}
        >
          {t.common.cancel}
        </button>
      </div>
    </div>
  );
}
