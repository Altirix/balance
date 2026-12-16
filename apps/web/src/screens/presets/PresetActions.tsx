import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { PresetRecord } from '@balance/core';
import { deletePreset } from '../../features/presets';
import type { ExpenseScreenContext } from '../../features/expenses/state';
import { t } from '../../i18n';
import '../../styles/compact-list.css';

interface PresetActionsProps {
  ctx: ExpenseScreenContext;
  preset: PresetRecord;
}

/** Delete of one saved preset. It lives in the editor so that the list rows stay short. */
export function PresetActions({ ctx, preset }: PresetActionsProps) {
  const p = t.presets;
  const navigate = useNavigate();
  const [confirming, setConfirming] = useState(false);
  const [failed, setFailed] = useState(false);
  const name = preset.data.name;

  async function remove() {
    setFailed(false);
    try {
      await deletePreset({ groupId: ctx.groupId, memberId: ctx.memberId }, preset);
      void navigate('/more/presets', { replace: true, state: { notice: p.deleted(name) } });
    } catch {
      setFailed(true);
    }
  }

  return (
    <section className="bill-actions" aria-labelledby="preset-actions-title">
      <h2 id="preset-actions-title">{p.manage}</h2>
      {failed ? (
        <p role="alert" className="notice notice--error">
          {t.common.changeNotSaved}
        </p>
      ) : null}
      {confirming ? (
        <div className="stack" role="group" aria-label={p.confirmDelete(name)}>
          <p>{p.confirmDelete(name)}</p>
          <div className="button-row">
            <button type="button" className="button button--danger" onClick={() => void remove()}>
              {p.confirmYes}
            </button>
            <button
              type="button"
              className="button button--secondary"
              onClick={() => setConfirming(false)}
            >
              {t.common.keepIt}
            </button>
          </div>
        </div>
      ) : (
        <div className="button-row">
          <button
            type="button"
            className="button button--danger"
            aria-label={p.remove(name)}
            onClick={() => setConfirming(true)}
          >
            {t.common.delete}
          </button>
        </div>
      )}
    </section>
  );
}
