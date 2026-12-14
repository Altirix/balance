import { useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { getDb } from '../../db/schema';
import { LinkPill } from '../../components/LinkPill';
import { buildGroupLink } from '../../group/link';
import { rotateLink } from '../../group/security';
import { t } from '../../i18n';
import { outcomeMessage } from './messages';

const s = t.security.link;

type Step = 'view' | 'confirm' | 'working' | 'done';

/**
 * Settings section "Group link": "Get a new link" (D26). The new token is made on this device.
 * The old link stops working at once for every device. The new link is shown once here; the
 * member copies it and sends it to the other members.
 */
export function GroupLinkSection({ groupId }: { groupId: string }) {
  const row = useLiveQuery(() => getDb().groups.get(groupId), [groupId]);
  const [step, setStep] = useState<Step>('view');
  const [error, setError] = useState<string | null>(null);
  // The token that the rotation replaced. The new link shows only once the stored row has moved on.
  const replaced = useRef<string | null>(null);

  async function rotate() {
    setStep('working');
    setError(null);
    replaced.current = row?.token ?? null;
    try {
      const result = await rotateLink(groupId);
      if (result.kind === 'done') {
        setStep('done');
        return;
      }
      setError(result.kind === 'unreachable' ? s.errorUnreachable : outcomeMessage(result));
    } catch {
      setError(t.security.pin.errorFailed);
    }
    setStep('view');
  }

  // The link is built from IndexedDB at render time and never kept in component state.
  const link =
    row === undefined || row.token === replaced.current ? null : buildGroupLink(groupId, row.token);

  return (
    <section aria-labelledby="group-link-title" className="stack">
      <h2 id="group-link-title">{t.common.groupLink}</h2>
      <p className="field__hint">{s.rotateAbout}</p>
      {row?.pin_set === true ? <p className="field__hint">{s.rotateWithPin}</p> : null}
      {error === null ? null : (
        <p role="alert" className="field__error">
          {error}
        </p>
      )}
      {step === 'view' ? (
        <p>
          <button
            type="button"
            className="button button--secondary"
            onClick={() => setStep('confirm')}
          >
            {s.rotate}
          </button>
        </p>
      ) : null}
      {step === 'confirm' || step === 'working' ? (
        <div role="group" aria-labelledby="rotate-confirm-title" className="notice stack">
          <h3 id="rotate-confirm-title">{s.confirmTitle}</h3>
          <p>{s.confirmBody}</p>
          <div className="button-row">
            <button
              type="button"
              className="button"
              disabled={step === 'working'}
              onClick={() => void rotate()}
            >
              {step === 'working' ? s.working : s.confirm}
            </button>
            <button
              type="button"
              className="button button--secondary"
              disabled={step === 'working'}
              onClick={() => setStep('view')}
            >
              {t.common.cancel}
            </button>
          </div>
        </div>
      ) : null}
      {step === 'done' && link !== null ? (
        <div className="stack">
          <p role="status" className="notice notice--success">
            {s.done}
          </p>
          <LinkPill
            link={link}
            label={s.newLinkLabel}
            copyLabel={s.copy}
            copied={t.common.linkCopied}
            copyFailed={s.copyFailed}
          />
        </div>
      ) : null}
    </section>
  );
}
