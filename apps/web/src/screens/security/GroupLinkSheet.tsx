import { useId, useRef, useState, type RefObject } from 'react';
import { Notice } from '../../components/Notice';
import { BottomSheet } from '../../components/BottomSheet';
import { useModal } from '../../components/useModal';
import { useLiveQuery } from '../../db/live';
import { getDb } from '../../db/schema';
import { LinkIcon } from '../../components/icons';
import { LinkPill } from '../../components/LinkPill';
import { buildGroupLink } from '../../group/link';
import { rotateLink } from '../../group/security';
import { t } from '../../i18n';
import { outcomeMessage } from './PinField';

const s = t.security.link;

type Step = 'ask' | 'working' | 'done';

/**
 * The "Get a new link?" sheet of Settings (D26, board SettingsLink). The new token is made on this device.
 * The old link stops working at once for every device. The new link is shown once here; the
 * member copies it and sends it to the other members.
 */
export function GroupLinkSheet(props: {
  groupId: string;
  returnRef: RefObject<HTMLElement | null>;
  onClose: () => void;
}) {
  const { groupId } = props;
  const uid = useId();
  const row = useLiveQuery(() => getDb().groups.get(groupId), [groupId]);
  const [step, setStep] = useState<Step>('ask');
  const [error, setError] = useState<string | null>(null);
  // The token that the rotation replaced. The new link shows only once the stored row has moved on.
  const replaced = useRef<string | null>(null);
  const working = step === 'working';
  // Focus starts on the ×, so Escape and Tab work at once (nothing here is typed).
  const { rootRef, keepRef, onKeyDown } = useModal(props.onClose, working, props.returnRef);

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
    setStep('ask');
  }

  // The link is built from IndexedDB at render time and never kept in component state.
  const link =
    row === undefined || row.token === replaced.current ? null : buildGroupLink(groupId, row.token);

  return (
    <BottomSheet
      modal={{ rootRef, onKeyDown }}
      titleId={`${uid}-title`}
      title={s.confirmTitle}
      closeLabel={t.common.close}
      closeRef={keepRef}
      className="stack"
      busy={working}
      onClose={props.onClose}
    >
      <p className="field__hint">{s.rotateAbout}</p>
      {row?.pin_set === true ? <p className="field__hint">{s.rotateWithPin}</p> : null}
      {error === null ? null : (
        <p role="alert" className="field__error">
          {error}
        </p>
      )}
      {step === 'done' ? null : (
        <button
          type="button"
          className="button button--block"
          disabled={working}
          onClick={() => void rotate()}
        >
          <LinkIcon className="icon" />
          {working ? s.working : s.confirm}
        </button>
      )}
      {step === 'done' && link !== null ? (
        <div className="stack">
          <Notice tone="success" role="status">
            {s.done}
          </Notice>
          <LinkPill
            link={link}
            label={s.newLinkLabel}
            copyLabel={s.copy}
            copied={t.common.linkCopied}
            copyFailed={s.copyFailed}
          />
        </div>
      ) : null}
    </BottomSheet>
  );
}
