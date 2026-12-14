import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import type { ProjectionState } from '@balance/core';
import { formatWhen } from '../../features/activity/when';
import { memberName } from '../../features/expenses/members';
import { closeOpenBatch, loadForeignOpenBatches, type OpenBatch } from '../../features/import';
import { t } from '../../i18n';

const s = t.splitwise.openBatch;

interface Props {
  groupId: string;
  memberId: string;
  state: ProjectionState;
  deviceId: string;
  timeZone: string;
}

/**
 * Notice of an import that another device started and never finished. Any member can close it
 * with a `batch.rolled_back` (the server allows it), after a confirm step. The closed batch
 * leaves the state, so the notice goes away by itself.
 */
export function OpenBatchNotice({ groupId, memberId, state, deviceId, timeZone }: Props) {
  const batches = useLiveQuery(
    () => loadForeignOpenBatches(groupId, state, deviceId),
    [groupId, state, deviceId],
    [] as OpenBatch[],
  );
  const [asking, setAsking] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  if (batches.length === 0) return null;

  async function close(batchId: string) {
    setBusy(true);
    setFailed(false);
    try {
      const done = await closeOpenBatch(groupId, batchId, memberId);
      if (!done) setFailed(true);
      else setAsking(null);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      {batches.map((batch) => {
        const who =
          batch.authorMemberId === null ? s.whoUnknown : memberName(state, batch.authorMemberId);
        const when =
          batch.startedAt === null ? s.whenUnknown : formatWhen(batch.startedAt, timeZone);
        return (
          <section
            key={batch.batchId}
            className="notice notice--warning stack"
            aria-label={s.title}
            data-testid="open-batch"
          >
            <p>
              <strong>{s.title}</strong>
            </p>
            <p>{s.body(who, when)}</p>
            {asking === batch.batchId ? (
              <>
                <p role="alertdialog" aria-label={s.confirmTitle}>
                  <strong>{s.confirmTitle}</strong> {s.confirmBody}
                </p>
                <div className="button-row">
                  <button
                    type="button"
                    className="button"
                    disabled={busy}
                    onClick={() => void close(batch.batchId)}
                  >
                    {busy ? s.closing : s.confirm}
                  </button>
                  <button
                    type="button"
                    className="button button--secondary"
                    disabled={busy}
                    onClick={() => setAsking(null)}
                  >
                    {t.common.keepIt}
                  </button>
                </div>
              </>
            ) : (
              <div className="button-row">
                <button
                  type="button"
                  className="button button--secondary"
                  onClick={() => {
                    setFailed(false);
                    setAsking(batch.batchId);
                  }}
                >
                  {s.close}
                </button>
              </div>
            )}
            {failed && asking === batch.batchId ? (
              <p role="alert" className="field__error">
                {s.failed}
              </p>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}
