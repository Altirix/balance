import { useRef, type FormEvent } from 'react';
import { useNavigate } from '../../app/router';
import { parseGroupLink, storePendingLink } from '../../app/link-token';
import { useTask } from '../../features/layout/task';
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
  // Read when the form is sent: the pasted text is never shown back.
  const input = useRef<HTMLInputElement>(null);
  // A link that could not be stored says nothing here: the form stays, and the error is reported.
  const save = useTask<string | null>((error) => {
    reportError(error);
    return null;
  });
  const error = save.problem;

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const link = parseGroupLink(input.current?.value ?? '');
    if (link === null) return save.fail(s.errorInvalid);
    if (link.groupId !== groupId) return save.fail(s.errorOtherGroup);
    save.run(async () => {
      await storePendingLink(link);
      if (input.current !== null) input.current.value = '';
      await navigate('/g', { replace: true });
    });
  }

  return (
    <form className="stack" onSubmit={onSubmit} noValidate>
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
          ref={input}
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
      <button type="submit" className="button" disabled={save.busy}>
        {t.common.useThisLink}
      </button>
    </form>
  );
}
