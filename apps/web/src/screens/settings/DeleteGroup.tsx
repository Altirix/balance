import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { groupNameConfirms, MAX_GROUP_NAME_LENGTH } from '@balance/schema';
import { useGroupState } from '../../features/expenses/state';
import { EXPORT_PATH } from '../../features/export/constants';
import { deleteGroup, type DeleteOutcome } from '../../group/deleted';
import { countUnsynced } from '../../group/security';
import { t } from '../../i18n';

const s = t.groupDelete;

/** Id of the settings section, for links such as "Delete group" from elsewhere. */
export const DELETE_GROUP_ANCHOR = 'delete-group';

const ERRORS: Record<Exclude<DeleteOutcome, 'deleted'>, string> = {
  mismatch: s.errors.mismatch,
  offline: s.errors.offline,
  access: s.errors.access,
  busy: s.errors.busy,
  failed: s.errors.failed,
};

interface DeleteGroupProps {
  groupId: string;
  /** Path of the export screen, offered before the delete (F13). */
  exportPath?: string;
}

/**
 * Settings section "Delete group" (D27). The member types the group name to confirm; the server
 * checks it again. The dialog offers the export first and says how many changes of this device
 * are not sent yet. After the delete the group and its data leave this device.
 */
export function DeleteGroup({ groupId, exportPath = EXPORT_PATH }: DeleteGroupProps) {
  const navigate = useNavigate();
  const state = useGroupState(groupId);
  const name = state?.group?.data.name ?? '';
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [unsynced, setUnsynced] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const matches = name !== '' && groupNameConfirms(typed, name);

  async function ask() {
    setError(null);
    setTyped('');
    setUnsynced(await countUnsynced(groupId).catch(() => 0));
    setOpen(true);
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!matches || busy) return;
    setBusy(true);
    setError(null);
    const outcome = await deleteGroup(groupId, typed).catch((): DeleteOutcome => 'failed');
    if (outcome === 'deleted') {
      void navigate('/deleted', { replace: true });
      return;
    }
    setError(ERRORS[outcome]);
    setBusy(false);
  }

  const errorId = error === null ? undefined : 'delete-group-error';
  return (
    <section id={DELETE_GROUP_ANCHOR} aria-labelledby="delete-group-title" className="stack">
      <h2 id="delete-group-title">{s.section.title}</h2>
      <p className="field__hint">{s.section.about}</p>
      <p>
        <Link to={exportPath}>{s.section.exportFirst}</Link>
      </p>
      {!open ? (
        <p>
          <button
            type="button"
            className="button button--danger"
            disabled={name === ''}
            onClick={() => void ask()}
          >
            {s.section.action}
          </button>
        </p>
      ) : (
        <form
          role="alertdialog"
          aria-labelledby="delete-confirm-title"
          aria-describedby="delete-confirm-body"
          className="notice notice--error stack"
          onSubmit={(e) => void onSubmit(e)}
          noValidate
        >
          <h3 id="delete-confirm-title">{s.confirm.title}</h3>
          <p id="delete-confirm-body">{s.confirm.body(name)}</p>
          {unsynced > 0 ? <p className="field__error">{s.confirm.unsynced(unsynced)}</p> : null}
          <p>
            <Link to={exportPath}>{s.section.exportFirst}</Link>
          </p>
          <div className="field">
            <label className="field__label" htmlFor="delete-confirm-name">
              {s.confirm.label}
            </label>
            <input
              id="delete-confirm-name"
              className="input"
              type="text"
              autoComplete="off"
              spellCheck={false}
              maxLength={MAX_GROUP_NAME_LENGTH * 2}
              value={typed}
              onChange={(e) => setTyped(e.currentTarget.value)}
              aria-invalid={error !== null}
              aria-describedby={errorId}
              autoFocus
            />
          </div>
          <div className="button-row">
            <button type="submit" className="button button--danger" disabled={!matches || busy}>
              {busy ? s.confirm.busy : s.confirm.submit}
            </button>
            <button
              type="button"
              className="button button--secondary"
              disabled={busy}
              onClick={() => setOpen(false)}
            >
              {s.confirm.cancel}
            </button>
          </div>
          {error === null ? null : (
            <p id={errorId} role="alert" className="field__error">
              {error}
            </p>
          )}
        </form>
      )}
    </section>
  );
}
