import { useId, type RefObject } from 'react';
import { BottomSheet } from '../../components/BottomSheet';
import { FieldError, Notice } from '../../components/Notice';
import { BellIcon } from '../../components/icons';
import { useAsyncEffect, useTask } from '../../components/useTask';
import { useModal } from '../../components/useModal';
import { canRemind, sendReminder, shareText } from '../../features/push';
import { t } from '../../i18n';
import { createStore, useOwned } from '../../state/store';
import '../../styles/delete-sheet.css';

const s = t.push.remind;

interface RemindSheetProps {
  groupId: string;
  groupName: string;
  me: string;
  /** Who owes me. */
  member: { id: string; name: string };
  /** What they owe me, formatted. */
  amount: string;
  returnRef: RefObject<HTMLElement | null>;
  onClose: () => void;
}

/**
 * Asks a member who owes me to pay (D60): a notification when they take them, else a message
 * through the phone's share sheet, which reaches anyone.
 */
export function RemindSheet(props: RemindSheetProps) {
  const { groupId, member, amount, me } = props;
  const uid = useId();
  // Undefined until the server answers; offline reads as no device.
  const reachable = useOwned(() => createStore<boolean | undefined>(undefined));
  const note = useOwned(() => createStore<string | null>(null));
  const step = useTask<string>(() => s.failed);
  const { rootRef, keepRef, onKeyDown } = useModal(props.onClose, step.busy, props.returnRef);
  useAsyncEffect(
    async (signal) => {
      const found = await canRemind(groupId, member.id).catch(() => false);
      if (!signal.aborted) reachable.set(found);
    },
    [groupId, member.id],
  );
  const known = reachable.use();
  const said = note.use();

  const send = () =>
    step.run(async () => {
      const result = await sendReminder(groupId, me, member.id);
      if (result === 'off') reachable.set(false);
      else note.set(s[result](member.name));
    });
  const share = () =>
    step.run(async () => {
      const text = s.message(amount, props.groupName, window.location.origin);
      const result = await shareText({ title: t.common.balance, text });
      if (result === 'copied') note.set(s.copied);
      return result === 'failed' ? s.failed : undefined;
    });

  return (
    <BottomSheet
      modal={{ rootRef, onKeyDown }}
      titleId={`${uid}-title`}
      title={s.title(member.name)}
      closeLabel={t.common.close}
      closeRef={keepRef}
      className="stack"
      busy={step.busy}
      onClose={props.onClose}
    >
      <div className="delete-sheet__card">
        <span className="delete-sheet__text">
          <span className="delete-sheet__name">{s.owes(member.name)}</span>
          <span className="text-meta">{props.groupName}</span>
        </span>
        <span className="text-amount delete-sheet__amount">{amount}</span>
      </div>
      {known === false ? <p className="field__hint">{s.noDevice(member.name)}</p> : null}
      <Notice tone="success" role="status">
        {said}
      </Notice>
      <FieldError>{step.problem}</FieldError>
      {known === false ? null : (
        <button
          type="button"
          className="button button--block"
          disabled={step.busy || known === undefined || said !== null}
          onClick={send}
        >
          <BellIcon />
          {s.send}
        </button>
      )}
      <button
        type="button"
        className={
          known === false ? 'button button--block' : 'button button--block button--secondary'
        }
        disabled={step.busy}
        onClick={share}
      >
        {s.share}
      </button>
    </BottomSheet>
  );
}
