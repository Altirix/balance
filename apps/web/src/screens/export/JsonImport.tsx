import { useRef, useState } from 'react';
import { Card, Row, Rows } from '../../components/Card';
import { useNavigate } from '../../app/router';
import { GROUP_CREATION_CLOSED_CODE, newId } from '@balance/schema';
import { markGroupCreationClosed, useKnownGroupCreationClosed } from '../../features/instance';
import {
  EXPORT_PATH,
  ImportError,
  planImport,
  runImport,
  type ImportPlan,
  type PreparedImport,
} from '../../features/export';
import { check, refusalText, sendPhotos, type BackupPhotos } from './backup-file';
import { PickStep } from './BackupParts';
import { formatSigned } from '../../features/currency/format';
import { buildGroupLink } from '../../group/link';
import { newGroupToken } from '../../group/token';
import { RATE_UNAVAILABLE_CODE } from '../../sync/constants';
import { t } from '../../i18n';
import { PageHeader } from '../../components/PageHeader';
import { ShareStep } from '../create-group/ShareStep';
import '../../styles/export.css';

/** Progress of a restore: the history, then the photos of a zip. */
type Running = { sent: number; total: number; creating: boolean; photos: boolean };

type Phase =
  | { name: 'pick' }
  | { name: 'checking' }
  | { name: 'preview'; prepared: PreparedImport }
  | ({ name: 'running'; prepared: PreparedImport } & Running)
  | {
      name: 'incomplete';
      prepared: PreparedImport;
      refused: number;
      stalled: boolean;
      code: string | null;
    }
  | { name: 'create-failed'; prepared: PreparedImport }
  | { name: 'done'; groupName: string; link: string; photoNote: string | null };

/**
 * Restore screen: pick a backup zip or JSON file that Balance exported, see what it holds, and
 * make a NEW group from it. A zip brings the photos back after the history. The file is fully checked first, with a dry run of the log. Nothing is
 * written before the member taps the button. The new group gets a new ID and a new token made on
 * this device. A later import wizard can add a Splitwise path next to this screen.
 */
export function JsonImport() {
  const navigate = useNavigate();
  const closed = useKnownGroupCreationClosed();
  const s = t.exportData.import;
  const [phase, setPhase] = useState<Phase>({ name: 'pick' });
  const [error, setError] = useState<string | null>(null);
  const [photos, setPhotos] = useState<BackupPhotos>(null);
  // One plan and token for a whole import, so a retry sends the same event IDs.
  const attempt = useRef<{ prepared: PreparedImport; plan: ImportPlan; token: string } | null>(
    null,
  );

  async function onFile(file: File) {
    setError(null);
    setPhase({ name: 'checking' });
    try {
      const { result, photos: matched } = await check(file);
      if (!result.ok) {
        setError(refusalText(result));
        setPhase({ name: 'pick' });
        return;
      }
      attempt.current = null;
      setPhotos(matched);
      setPhase({ name: 'preview', prepared: result });
    } catch {
      setError(refusalText({ ok: false, code: 'invalid' }));
      setPhase({ name: 'pick' });
    }
  }

  async function start(prepared: PreparedImport) {
    if (attempt.current === null || attempt.current.prepared !== prepared) {
      attempt.current = {
        prepared,
        plan: planImport(prepared, newId()),
        token: newGroupToken(),
      };
    }
    const { plan, token } = attempt.current;
    const total = plan.replay.length;
    const show = (running: Running) => setPhase({ name: 'running', prepared, ...running });
    show({ sent: 0, total, creating: true, photos: false });
    try {
      const outcome = await runImport(plan, token, (sent) =>
        show({ sent, total, creating: false, photos: false }),
      );
      if (outcome.refused > 0 || outcome.waiting > 0) {
        setPhase({
          name: 'incomplete',
          prepared,
          refused: outcome.refused,
          stalled: false,
          code: outcome.code,
        });
        return;
      }
      const photoNote = await sendPhotos(plan, photos, (sent, all) =>
        show({ sent, total: all, creating: false, photos: true }),
      );
      setPhase({
        name: 'done',
        groupName: prepared.preview.groupName,
        link: buildGroupLink(plan.groupId, token),
        photoNote,
      });
    } catch (caught) {
      if (caught instanceof ImportError && caught.stage === 'create') {
        // A stale answer: the server closed group creation. The screen then shows the notice.
        if (caught.code === GROUP_CREATION_CLOSED_CODE) markGroupCreationClosed();
        setPhase({ name: 'create-failed', prepared });
      } else {
        setPhase({ name: 'incomplete', prepared, refused: 0, stalled: true, code: null });
      }
    }
  }

  if (phase.name === 'done') {
    return (
      <ShareStep
        groupName={phase.groupName}
        link={phase.link}
        notice={phase.photoNote}
        onContinue={() => void navigate('/who')}
      />
    );
  }

  if (closed) {
    return (
      <section aria-labelledby="screen-title" className="export-rows stack">
        <PageHeader
          title={t.common.restoreABackup}
          backTo={EXPORT_PATH}
          backLabel={t.common.backToYourData}
        />
        <p role="status" className="notice notice--info">
          {s.creationClosed}
        </p>
      </section>
    );
  }

  return (
    <section aria-labelledby="screen-title" className="export-rows stack">
      <PageHeader
        title={t.common.restoreABackup}
        backTo={EXPORT_PATH}
        backLabel={t.common.backToYourData}
      />

      {phase.name === 'pick' || phase.name === 'checking' ? (
        <PickStep
          intro={s.intro}
          checking={phase.name === 'checking'}
          error={error}
          onFile={onFile}
        />
      ) : null}

      {'prepared' in phase ? (
        <>
          <Preview prepared={phase.prepared} photos={photos} />
          <PhaseStep
            phase={phase}
            onStart={() => void start(phase.prepared)}
            onCancel={() => setPhase({ name: 'pick' })}
            onOpen={() => void navigate('/who')}
          />
        </>
      ) : null}
    </section>
  );
}

interface PhaseStepProps {
  phase: Extract<Phase, { prepared: PreparedImport }>;
  onStart: () => void;
  onCancel: () => void;
  onOpen: () => void;
}

/** Under the preview: confirm, progress, or what went wrong with the way on. */
function PhaseStep({ phase, onStart, onCancel, onOpen }: PhaseStepProps) {
  const s = t.exportData.import;
  switch (phase.name) {
    case 'preview':
      return (
        <div className="stack">
          <div className="button-row">
            <button type="button" className="button" onClick={onStart}>
              {s.confirm}
            </button>
            <button type="button" className="button button--secondary" onClick={onCancel}>
              {t.common.chooseAnotherFile}
            </button>
          </div>
        </div>
      );
    case 'running':
      return (
        <p role="status" className="field__hint">
          {phase.creating
            ? s.creating
            : phase.photos
              ? s.workingPhotos(phase.sent, phase.total)
              : s.working(phase.sent, phase.total)}
        </p>
      );
    case 'create-failed':
      return (
        <div className="stack">
          <p role="alert" className="field__error">
            {s.failedCreate}
          </p>
          <button type="button" className="button" onClick={onStart}>
            {t.common.tryAgain}
          </button>
        </div>
      );
    case 'incomplete':
      return (
        <div className="stack">
          <p role="alert" className="field__error">
            {incompleteText(phase)}
          </p>
          <div className="button-row">
            {phase.stalled ? (
              <button type="button" className="button" onClick={onStart}>
                {t.common.tryAgain}
              </button>
            ) : null}
            <button type="button" className="button button--secondary" onClick={onOpen}>
              {s.openAnyway}
            </button>
          </div>
        </div>
      );
  }
}

/** Why the import did not finish: no answer, no rates, or refused changes. */
function incompleteText(phase: Extract<Phase, { name: 'incomplete' }>): string {
  const s = t.exportData.import;
  if (phase.stalled) return s.stalled;
  return phase.code === RATE_UNAVAILABLE_CODE ? s.refusedRates : s.refused(phase.refused);
}

/** What the photos of the file become: back from a zip, or missing. */
function photoNotes(count: number, photos: BackupPhotos): string[] {
  const s = t.exportData.import;
  if (count === 0) return [];
  if (photos === null) return [s.previewPhotos(count)];
  const back = count - photos.missing;
  return [
    ...(back > 0 ? [s.previewPhotosBack(back)] : []),
    ...(photos.missing > 0 ? [s.previewPhotosMissing(photos.missing)] : []),
  ];
}

/** What the file holds, from the dry run. */
function Preview({ prepared, photos }: { prepared: PreparedImport; photos: BackupPhotos }) {
  const s = t.exportData.import;
  const p = prepared.preview;
  const facts: [string, string | number][] = [
    [t.common.groupName, p.groupName],
    [t.common.groupCurrency, p.currency],
    [t.common.members, p.memberCount],
    [t.common.expenses, p.expenseCount],
    [t.common.payments, p.paymentCount],
    [s.previewChanges, p.eventCount],
  ];
  if (p.firstDate !== null && p.lastDate !== null) {
    facts.push([t.common.period, s.previewPeriod(p.firstDate, p.lastDate)]);
  }
  return (
    <>
      <Card id="import-preview-title" title={s.previewTitle}>
        <Rows>
          {facts.map(([label, value]) => (
            <Row key={label} label={label}>
              {value}
            </Row>
          ))}
        </Rows>
      </Card>
      <Card id="restore-balances" title={s.previewBalances}>
        <Rows label={s.previewBalances}>
          {p.balances.map((row) => (
            <Row key={row.memberId} label={row.name}>
              <span className="split-line__amount">{formatSigned(row.amount, p.currency)}</span>
            </Row>
          ))}
        </Rows>
      </Card>
      {photoNotes(p.photoCount, photos).map((note) => (
        <p key={note} className="notice notice--info">
          {note}
        </p>
      ))}
      {p.systemCount > 0 ? <p className="field__hint">{s.previewSystem(p.systemCount)}</p> : null}
    </>
  );
}
