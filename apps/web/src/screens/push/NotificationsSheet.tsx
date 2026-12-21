import { useId, type RefObject } from 'react';
import type { PushKind } from '@balance/schema';
import { BottomSheet } from '../../components/BottomSheet';
import { PlainRows } from '../../components/Card';
import { FieldError, Notice } from '../../components/Notice';
import { SwitchRow } from '../../components/form/fields';
import { BellIcon, ReceiptIcon, WalletIcon } from '../../components/icons';
import { useModal } from '../../components/useModal';
import { useTask } from '../../components/useTask';
import { PUSH_KINDS, pushSupport, setPushKind, usePushKinds } from '../../features/push';
import { t } from '../../i18n';

const s = t.push;
const ICONS = { expenses: ReceiptIcon, payments: WalletIcon, reminders: BellIcon };

/** What this device is told about in the group (D61): a switch for each kind. */
export function NotificationsSheet(props: {
  groupId: string;
  returnRef: RefObject<HTMLElement | null>;
  onClose: () => void;
}) {
  const uid = useId();
  const kinds = usePushKinds(props.groupId);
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
        <>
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
          <FieldError>{save.problem}</FieldError>
        </>
      ) : (
        <Notice>{s[support]}</Notice>
      )}
    </BottomSheet>
  );
}
