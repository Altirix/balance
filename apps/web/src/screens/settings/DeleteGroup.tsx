import { useEffect, useState, type RefObject } from 'react';
import { Link, useNavigate } from '../../app/router';
import { groupNameConfirms, MAX_GROUP_NAME_LENGTH } from '@balance/schema';
import { Card, Rows } from '../../components/Card';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { FieldRow } from '../../components/FieldRow';
import { TrashIcon } from '../../components/icons';
import { useGroupState } from '../../features/expenses/state';
import { EXPORT_PATH } from '../../features/export/constants';
import { deleteGroup, type DeleteOutcome } from '../../group/deleted';
import { countWaiting } from '../../sync/waiting';
import { t } from '../../i18n';

const s = t.groupDelete;

interface DeleteGroupProps {
  groupId: string;
  returnRef: RefObject<HTMLElement | null>;
  onClose: () => void;
}

/**
 * "Delete group" (D27, board SettingsDelete): the confirm sheet. The member types the group name;
 * the server checks it again. It offers the export first and says how many changes of this
 * device are not sent yet. After the delete the group and its data leave this device.
 */
export function DeleteGroupSheet({ groupId, returnRef, onClose }: DeleteGroupProps) {
  const navigate = useNavigate();
  const name = useGroupState(groupId)?.group?.data.name ?? '';
  const [typed, setTyped] = useState('');
  const [unsynced, setUnsynced] = useState(0);
  const [outcome, setOutcome] = useState<DeleteOutcome>('failed');

  useEffect(() => {
    void countWaiting(groupId)
      .catch(() => 0)
      .then(setUnsynced);
  }, [groupId]);

  async function remove() {
    const result = await deleteGroup(groupId, typed).catch((): DeleteOutcome => 'failed');
    if (result === 'deleted') {
      void navigate('/deleted', { replace: true });
      return;
    }
    setOutcome(result);
    // The sheet stays open and shows why.
    throw new Error(result);
  }

  return (
    <ConfirmSheet
      title={s.confirm.title}
      closeLabel={t.common.cancel}
      yes={s.confirm.submit}
      yesIcon={<TrashIcon className="icon" />}
      ready={name !== '' && groupNameConfirms(typed, name)}
      failed={outcome === 'deleted' ? '' : s.errors[outcome]}
      onYes={remove}
      onClose={onClose}
      returnRef={returnRef}
    >
      <p>
        {s.section.about} <Link to={EXPORT_PATH}>{s.section.exportFirst}</Link>
      </p>
      {unsynced > 0 ? <p className="field__error">{s.confirm.unsynced(unsynced)}</p> : null}
      <Card id="delete-confirm" title={s.confirm.heading}>
        <Rows>
          <FieldRow
            id="delete-confirm-name"
            label={t.common.groupName}
            placeholder={s.confirm.placeholder(name)}
            autoComplete="off"
            spellCheck={false}
            maxLength={MAX_GROUP_NAME_LENGTH * 2}
            value={typed}
            onChange={(e) => setTyped(e.currentTarget.value)}
          />
        </Rows>
      </Card>
    </ConfirmSheet>
  );
}
