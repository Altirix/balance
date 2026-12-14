import { useEffect, useRef, useState, type FormEvent } from 'react';
import { t } from '../../i18n';

interface SavePresetBoxProps {
  /** False while the split is not valid. */
  canSave: boolean;
  /** Save the split under a name. Returns an error message, or null when it was saved. */
  onSave: (name: string) => Promise<string | null>;
  /** Opens on the name field ("Save this split…" in the preset menu). */
  startOpen?: boolean;
}

/** "Save as preset" in the split editor (wireframe wf-split-editor, element 6). */
export function SavePresetBox({ canSave, onSave, startOpen = false }: SavePresetBoxProps) {
  const s = t.presets.saveAs;
  const [open, setOpen] = useState(startOpen);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [savedName, setSavedName] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    const problem = await onSave(name);
    setBusy(false);
    if (problem !== null) {
      setError(problem);
      inputRef.current?.focus();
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
    <form className="save-preset" onSubmit={(e) => void submit(e)} noValidate>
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
        <button type="submit" className="button" disabled={busy}>
          {s.save}
        </button>
        <button
          type="button"
          className="button button--secondary"
          onClick={() => {
            setOpen(false);
            setError(null);
          }}
        >
          {s.cancel}
        </button>
      </div>
    </form>
  );
}
