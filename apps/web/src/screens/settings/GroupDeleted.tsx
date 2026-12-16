import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { GroupRow } from '../../db/schema';
import {
  JSON_INDENT,
  JSON_MIME,
  buildExportFile,
  downloadText,
  exportFileName,
  loadExportInput,
} from '../../features/export';
import {
  dismissDeletedNotice,
  useDeletedNotice,
  useHeldGroup,
  useUnsentCount,
  wipeDeletedGroup,
} from '../../group/deleted';
import { dateInZone, deviceTimeZone } from '../../group/events';
import { t } from '../../i18n';
import { PageHeader } from '../../components/PageHeader';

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
    void navigate('/', { replace: true });
  }
  return (
    <section aria-labelledby="screen-title" className="stack">
      <PageHeader title={demo ? t.demo.reset.title : s.title} />
      <p>{demo ? t.demo.reset.body : s.body}</p>
      <p>
        <button type="button" className="button" onClick={() => void done()}>
          {t.common.ok}
        </button>
      </p>
    </section>
  );
}

function Held({ group }: { group: GroupRow }) {
  const unsent = useUnsentCount(group.group_id);
  const [state, setState] = useState<'idle' | 'exported' | 'failed'>('idle');
  const [busy, setBusy] = useState(false);

  async function exportCopy() {
    setState('idle');
    try {
      const text = JSON.stringify(
        buildExportFile(await loadExportInput(group.group_id)),
        null,
        JSON_INDENT,
      );
      const today = dateInZone(deviceTimeZone());
      downloadText(text, exportFileName(group.name, 'copy', today, 'json'), JSON_MIME);
      setState('exported');
    } catch {
      setState('failed');
    }
  }

  async function remove() {
    setBusy(true);
    try {
      await wipeDeletedGroup(group.group_id);
    } catch {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="screen-title" className="stack">
      <PageHeader title={s.title} />
      <p>{s.heldBody}</p>
      {unsent === undefined ? null : (
        <p role="status" className="notice">
          {s.heldUnsent(unsent)} {s.heldAdvice}
        </p>
      )}
      {state === 'failed' ? (
        <p role="alert" className="field__error">
          {s.exportFailed}
        </p>
      ) : null}
      {state === 'exported' ? (
        <p role="status" className="field__hint">
          {s.exported}
        </p>
      ) : null}
      <div className="button-row">
        <button type="button" className="button" onClick={() => void exportCopy()}>
          {s.exportCopy}
        </button>
        <button
          type="button"
          className="button button--secondary"
          disabled={busy}
          onClick={() => void remove()}
        >
          {s.remove}
        </button>
      </div>
    </section>
  );
}
