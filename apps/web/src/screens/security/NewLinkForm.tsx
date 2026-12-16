import { useState, type FormEvent } from 'react';
import { useNavigate } from '../../app/router';
import { parseGroupLink, storePendingLink } from '../../app/link-token';
import { t } from '../../i18n';

const s = t.security.paste;

/**
 * Held state recovery (02 Architecture 8.3): the link of this device stopped working, so the
 * member pastes the new link a member sent. The link must be for this group. It is stored as the
 * pending link and the join screen opens it; the outbox and the local data stay and sync after.
 * The pasted text is never logged and never shown back.
 */
export function NewLinkForm({ groupId }: { groupId: string }) {
  const navigate = useNavigate();
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const link = parseGroupLink(text);
    if (link === null) {
      setError(s.errorInvalid);
      return;
    }
    if (link.groupId !== groupId) {
      setError(s.errorOtherGroup);
      return;
    }
    setBusy(true);
    try {
      await storePendingLink(link);
      setText('');
      void navigate('/g', { replace: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="stack" onSubmit={(e) => void onSubmit(e)} noValidate>
      <div className="field">
        <label className="field__label" htmlFor="new-group-link">
          {s.label}
        </label>
        <input
          id="new-group-link"
          className="input"
          type="text"
          inputMode="url"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          value={text}
          onChange={(e) => setText(e.currentTarget.value)}
          aria-invalid={error !== null}
          aria-describedby={error === null ? 'new-group-link-hint' : 'new-group-link-error'}
        />
        <p id="new-group-link-hint" className="field__hint">
          {s.hint}
        </p>
        {error === null ? null : (
          <p id="new-group-link-error" role="alert" className="field__error">
            {error}
          </p>
        )}
      </div>
      <button type="submit" className="button" disabled={busy}>
        {t.common.useThisLink}
      </button>
    </form>
  );
}
