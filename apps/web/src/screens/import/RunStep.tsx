import { Link } from '../../app/router';
import { OPEN_LIMIT_CODE, type ImportCapacity, type RunOutcome } from '../../features/import';
import { EXPORT_PATH } from '../../features/export/constants';
import { t } from '../../i18n';
import { StepHeading } from './StepHeading';

/** Push reason code when a batch has more events than `MAX_IMPORT_BATCH_EVENTS`. */
const BATCH_SIZE_CODE = 'BATCH_SIZE_LIMIT';

const s = t.splitwise.run;

/** Where the sending stands. */
export type RunView =
  | { kind: 'running'; sent: number; total: number; resumed: boolean }
  | {
      kind: 'stopped';
      outcome: Exclude<RunOutcome, 'done'>;
      sent: number;
      total: number;
      refused: number;
      code: string | null;
      noRoom: ImportCapacity | null;
    };

type Stopped = Extract<RunView, { kind: 'stopped' }>;

/** Why the run stopped: no room on the server, a refusal, or no answer. */
function stoppedText(view: Stopped): string {
  if (view.noRoom?.tooLarge === true) return s.tooLarge;
  if (view.noRoom !== null)
    return s.noRoom(view.noRoom.used, view.noRoom.adding, view.noRoom.limit);
  if (view.outcome !== 'refused') return s.stalled;
  if (view.code === OPEN_LIMIT_CODE) return s.refusedLimit;
  return view.code === BATCH_SIZE_CODE ? s.refusedSize : s.refused(view.refused);
}

interface Props {
  view: RunView;
  onRetry: () => void;
  onDiscard: () => void;
}

/**
 * Step 5: the import runs. The batch goes out in order and the commit event goes last. This
 * screen never says "done": the done screen opens only after the commit event is accepted.
 */
export function RunStep({ view, onRetry, onDiscard }: Props) {
  return (
    <section aria-labelledby="import-step-title" className="stack">
      <StepHeading id="import-step-title">{s.title}</StepHeading>
      {view.kind === 'running' ? (
        <>
          {view.resumed ? <p className="field__hint">{s.resuming}</p> : null}
          <p className="notice notice--info">{s.keepOpen}</p>
          <progress
            className="import__progress"
            aria-label={s.progressLabel}
            max={Math.max(view.total, 1)}
            value={Math.min(view.sent, view.total)}
          />
          <p role="status">{s.sending(view.sent, view.total)}</p>
        </>
      ) : (
        <>
          <p role="alert" className="field__error">
            {stoppedText(view)}
          </p>
          <div className="button-row">
            {view.outcome === 'stalled' ? (
              <button type="button" className="button" onClick={onRetry}>
                {t.common.tryAgain}
              </button>
            ) : (
              <button type="button" className="button button--danger" onClick={onDiscard}>
                {s.discard}
              </button>
            )}
            <Link className="button button--secondary" to={EXPORT_PATH}>
              {t.common.backToYourData}
            </Link>
          </div>
        </>
      )}
    </section>
  );
}
