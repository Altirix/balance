import type { ProjectionState } from '@balance/core';
import { inBackground } from '../../app/background';
import { formatWhen } from '../../features/activity/time';
import { memberName } from '../../features/expenses/members';
import { useForeignOpenBatches, useImport } from '../../features/import';
import { t } from '../../i18n';
import { FieldError } from '../../components/Notice';

const s = t.splitwise.openBatch;

interface Props {
  state: ProjectionState;
  deviceId: string;
  timeZone: string;
}

/**
 * Notice of an import that another device started and never finished. Any member can close it
 * with a `batch.rolled_back` (the server allows it), after a confirm step. The closed batch
 * leaves the state, so the notice goes away by itself.
 */
export function OpenBatchNotice({ state, deviceId, timeZone }: Props) {
  const { session, view } = useImport();
  const batches = useForeignOpenBatches(session.context.groupId, state, deviceId);
  const { asking, status } = view.batchClose;
  const busy = status === 'closing';

  if (batches.length === 0) return null;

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
                    onClick={() => inBackground(session.closeBatch(batch.batchId))}
                  >
                    {busy ? s.closing : s.confirm}
                  </button>
                  <button
                    type="button"
                    className="button button--secondary"
                    disabled={busy}
                    onClick={() => session.askClose(null)}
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
                  onClick={() => session.askClose(batch.batchId)}
                >
                  {s.close}
                </button>
              </div>
            )}
            <FieldError>{status === 'failed' && asking === batch.batchId && s.failed}</FieldError>
          </section>
        );
      })}
    </div>
  );
}
