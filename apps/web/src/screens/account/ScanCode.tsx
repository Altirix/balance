import { useCallback, useState, type FormEvent } from 'react';
import { Field } from '../../components/Field';
import { t } from '../../i18n';
import { CameraScanner } from './CameraScanner';

interface ScanCodeProps {
  /** Reads a scanned or pasted text. Returns false when it is not a link for this screen. */
  onLink: (text: string) => boolean;
  onShowInstead: () => void;
}

/** "Scan a code" (D52): the camera where the browser can read QR codes, or a pasted link. */
export function ScanCode({ onLink, onShowInstead }: ScanCodeProps) {
  const s = t.account.scan;
  const [text, setText] = useState('');
  const [wrong, setWrong] = useState(false);
  const found = useCallback((value: string) => setWrong(!onLink(value)), [onLink]);

  function submit(event: FormEvent) {
    event.preventDefault();
    found(text);
  }

  return (
    <>
      <p className="field__hint">{s.hint}</p>
      <CameraScanner onFound={found} />
      <form className="stack" onSubmit={submit} noValidate>
        <Field id="scan-link" label={s.paste} error={wrong ? s.wrongLink : null}>
          {(aria) => (
            <input
              id="scan-link"
              className="input"
              value={text}
              placeholder={s.pastePlaceholder}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setText(e.target.value)}
              {...aria}
            />
          )}
        </Field>
        <button type="submit" className="button">
          {t.common.useThisLink}
        </button>
      </form>
      <button type="button" className="button button--secondary" onClick={onShowInstead}>
        {t.account.device.showInstead}
      </button>
    </>
  );
}
