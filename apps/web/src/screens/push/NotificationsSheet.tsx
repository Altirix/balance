import { useId, type RefObject } from 'react';
import type { PushKind } from '@balance/schema';
import { BottomSheet } from '../../components/BottomSheet';
import { PlainRows, RowGroup } from '../../components/Card';
import { FieldError, Notice } from '../../components/Notice';
import { SwitchRow } from '../../components/form/fields';
import { BellIcon, ReceiptIcon, RepeatIcon, WalletIcon } from '../../components/icons';
import { useModal } from '../../components/useModal';
import { useTask } from '../../components/useTask';
import { useGroupState } from '../../features/expenses/data';
import {
  PUSH_KINDS,
  pushSupport,
  setPayReminders,
  setPushKind,
  usePushKinds,
} from '../../features/push';
import { t } from '../../i18n';

const s = t.push;
const ICONS = { expenses: ReceiptIcon, payments: WalletIcon, reminders: BellIcon };

/**
 * What this device is told about in the group (D61), a switch for each kind, and the group's own
 * reminders to pay (D63), one switch for everyone.
 */
export function NotificationsSheet(props: {
  groupId: string;
  returnRef: RefObject<HTMLElement | null>;
  onClose: () => void;
}) {
  const uid = useId();
  const kinds = usePushKinds(props.groupId);
  const group = useGroupState(props.groupId)?.group?.data;
  const save = useTask<string>(() => s.failed);
  const { rootRef, keepRef, onKeyDown } = useModal(props.onClose, false, props.returnRef);
  const support = pushSupport();

  const change = (kind: PushKind, on: boolean) => {
    if (save.busy) return;
    save.run(async () =>
      (await setPushKind(props.groupId, kind, on)) === 'blocked' ? s.blocked : undefined,
    );
  };

  return (
    <BottomSheet
      modal={{ rootRef, onKeyDown }}
      titleId={`${uid}-title`}
      title={t.common.notifications}
      closeLabel={t.common.close}
      closeRef={keepRef}
      className="stack"
      onClose={props.onClose}
    >
      {support === 'ready' ? (
        <PlainRows>
          {PUSH_KINDS.map((kind) => (
            <SwitchRow
              key={kind}
              id={`${uid}-${kind}`}
              Icon={ICONS[kind]}
              {...s.kinds[kind]}
              checked={kinds?.includes(kind) === true}
              onChange={(on) => change(kind, on)}
            />
          ))}
        </PlainRows>
      ) : (
        <Notice>{s[support]}</Notice>
      )}
      <RowGroup id={`${uid}-group`} heading={s.group.heading}>
        <SwitchRow
          id={`${uid}-weekly`}
          Icon={RepeatIcon}
          label={s.group.label}
          sub={s.group.sub}
          checked={group?.pay_reminders === true}
          onChange={(on) => {
            if (!save.busy) save.run(() => setPayReminders(props.groupId, on));
          }}
        />
      </RowGroup>
      <FieldError>{save.problem}</FieldError>
    </BottomSheet>
  );
}
