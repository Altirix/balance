import { useRef, useState } from 'react';
import { useNavigate } from '../../app/router';
import type { PresetRecord } from '@balance/core';
import { AddRow, Card } from '../../components/Card';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { TrashIcon } from '../../components/icons';
import { deletePreset } from '../../features/presets';
import type { ExpenseScreenContext } from '../../features/expenses/state';
import { t } from '../../i18n';

interface PresetActionsProps {
  ctx: ExpenseScreenContext;
  preset: PresetRecord;
}

/** Delete of one saved preset: a red row that opens the confirm sheet. */
export function PresetActions({ ctx, preset }: PresetActionsProps) {
  const p = t.presets;
  const navigate = useNavigate();
  const [confirming, setConfirming] = useState(false);
  const rowRef = useRef<HTMLButtonElement>(null);
  const name = preset.data.name;

  async function remove() {
    await deletePreset({ groupId: ctx.groupId, memberId: ctx.memberId }, preset);
    await navigate('/more/presets', { replace: true, state: { notice: p.deleted(name) } });
  }

  return (
    <Card id="preset-actions-title" title={p.manage}>
      <AddRow
        ref={rowRef}
        label={t.common.delete}
        name={p.remove(name)}
        Icon={TrashIcon}
        danger
        onClick={() => setConfirming(true)}
      />
      {confirming ? (
        <ConfirmSheet
          title={p.confirmTitle}
          name={name}
          failed={t.common.changeNotSaved}
          yesIcon={<TrashIcon className="icon" />}
          yes={p.confirmYes}
          closeLabel={t.common.keepIt}
          returnRef={rowRef}
          onYes={remove}
          onClose={() => setConfirming(false)}
        >
          <p>{p.confirmBody}</p>
        </ConfirmSheet>
      ) : null}
    </Card>
  );
}
