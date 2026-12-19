import { useNavigate } from '../../app/router';
import type { GroupRow } from '../../db/schema';
import { downloadText, exportFileName, exportJsonText } from '../../features/export';
import { useTask } from '../../features/layout/task';
import { notSaved } from '../../features/layout/submit';
import {
  dismissDeletedNotice,
  useDeletedNotice,
  useHeldGroup,
  wipeDeletedGroup,
} from '../../features/retention/deleted';
import { useUnsentCount } from '../../features/security';
import { dateInZone, deviceTimeZone } from '../../group/events';
import { t } from '../../i18n';
import { StatusPage } from '../../components/StatusPage';
import { TrashIcon } from '../../components/icons';
import { FieldError } from '../../components/Notice';

const s = t.groupDelete.deleted;

/**
 * "This group was deleted" (D27, O3). Shown once after this device deleted the group, or after
 * any call answered 410 `group_deleted`. The group and its data are already gone from the device,
 * unless the device still held unsent changes (T7): then the data stays here until the member
 * exports a copy and taps "Remove from this device". After a reset of the demo group (D36) it
 * says that the demo was reset instead.
 */
export function GroupDeleted() {
  const held = useHeldGroup();
  if (held === undefined) return null;
  return held === null ? <Notice /> : <Held group={held} />;
}

function Notice() {
  const navigate = useNavigate();
  const demo = useDeletedNotice() === 'demo';
  async function done() {
    await dismissDeletedNotice().catch(() => undefined);
    await navigate('/', { replace: true });
  }
  return (
    <StatusPage
      mark={{ icon: <TrashIcon /> }}
      title={demo ? t.demo.reset.title : s.title}
      text={<p>{demo ? t.demo.reset.body : s.body}</p>}
      action={
        <button
          type="button"
          className="button"
          onClick={() => {
            done().catch(reportError);
          }}
        >
          {t.common.ok}
        </button>
      }
    />
  );
}

function Held({ group }: { group: GroupRow }) {
  const unsent = useUnsentCount(group.group_id);
  const copy = useTask(notSaved);
  // A failed remove leaves the button to try again; it says nothing, as before.
  const removal = useTask(notSaved);

  const exportCopy = () =>
    copy.run(async () => {
      const text = await exportJsonText(group.group_id);
      const today = dateInZone(deviceTimeZone());
      downloadText(text, exportFileName(group.name, 'copy', today, 'json'));
    });

  // Once removed, the group leaves this device and the screen with it: the button stays off.
  const remove = () => removal.run(() => wipeDeletedGroup(group.group_id));

  return (
    <StatusPage
      mark={{ icon: <TrashIcon /> }}
      title={s.title}
      text={
        <>
          <p>{s.heldBody}</p>
          {unsent === undefined ? null : (
            <p role="status" className="notice">
              {s.heldUnsent(unsent)} {s.heldAdvice}
            </p>
          )}
          <FieldError>{copy.problem && s.exportFailed}</FieldError>
          {copy.state.kind === 'done' ? (
            <p role="status" className="field__hint">
              {s.exported}
            </p>
          ) : null}
        </>
      }
      action={
        <div className="status-page__actions">
          <button type="button" className="button" onClick={exportCopy}>
            {s.exportCopy}
          </button>
          <button
            type="button"
            className="button button--secondary"
            disabled={removal.busy || removal.state.kind === 'done'}
            onClick={remove}
          >
            {s.remove}
          </button>
        </div>
      }
    />
  );
}
