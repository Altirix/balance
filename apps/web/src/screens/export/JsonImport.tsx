import { useNavigate } from '../../app/router';
import { inBackground } from '../../app/background';
import { useKnownGroupCreationClosed } from '../../features/instance';
import {
  EXPORT_PATH,
  NewGroupRestore,
  refusedForRates,
  type BackupPhotos,
  type NewGroupPhase,
  type PreparedImport,
} from '../../features/export';
import { BalancesAfterCard, FactsCard, PickStep, type Fact } from './BackupParts';
import {
  ActivityIcon,
  BanknoteIcon,
  CalendarIcon,
  ReceiptIcon,
  SwapIcon,
  UsersIcon,
} from '../../components/icons';
import { ProgressBar } from '../../components/ProgressBar';
import { t } from '../../i18n';
import { PageHeader } from '../../components/PageHeader';
import { useOwned, useView } from '../../state/view-store';
import { ShareStep } from '../create-group/ShareStep';
import '../../styles/export.css';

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
  const restore = useOwned(() => new NewGroupRestore());
  const { phase, error, photos } = useView(restore);
  const openGroups = () => inBackground(navigate('/who'));

  const header = (
    <PageHeader
      title={t.common.restoreABackup}
      backTo={EXPORT_PATH}
      backLabel={t.common.backToYourData}
    />
  );

  if (phase.name === 'done') {
    return (
      <ShareStep
        groupName={phase.groupName}
        link={phase.link}
        notice={phase.photoNote}
        onContinue={openGroups}
      />
    );
  }

  return (
    <section aria-labelledby="screen-title" className="export-rows stack">
      {header}
      {closed ? (
        <p role="status" className="notice notice--info">
          {s.creationClosed}
        </p>
      ) : null}

      {!closed && (phase.name === 'pick' || phase.name === 'checking') ? (
        <PickStep
          intro={s.intro}
          checking={phase.name === 'checking'}
          error={error}
          onFile={restore.pickFile}
        />
      ) : null}

      {!closed && 'prepared' in phase ? (
        <>
          <Preview prepared={phase.prepared} photos={photos} />
          <PhaseStep
            phase={phase}
            onStart={() => restore.start(phase.prepared)}
            onCancel={restore.cancel}
            onOpen={openGroups}
          />
        </>
      ) : null}
    </section>
  );
}

interface PhaseStepProps {
  phase: Extract<NewGroupPhase, { prepared: PreparedImport }>;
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
      return phase.creating ? (
        <ProgressBar label={s.progressLabel} status={s.creating} />
      ) : (
        <ProgressBar
          label={s.progressLabel}
          max={phase.total}
          value={phase.sent}
          status={(phase.photos ? s.workingPhotos : s.working)(phase.sent, phase.total)}
        />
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
function incompleteText(phase: Extract<NewGroupPhase, { name: 'incomplete' }>): string {
  const s = t.exportData.import;
  if (phase.stalled) return s.stalled;
  return refusedForRates(phase.code) ? s.refusedRates : s.refused(phase.refused);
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
  const facts: Fact[] = [
    [null, t.common.groupName, p.groupName],
    [BanknoteIcon, t.common.groupCurrency, p.currency],
    [UsersIcon, t.common.members, p.memberCount],
    [ReceiptIcon, t.common.expenses, p.expenseCount],
    [SwapIcon, t.common.payments, p.paymentCount],
    [ActivityIcon, s.previewChanges, p.eventCount],
  ];
  if (p.firstDate !== null && p.lastDate !== null) {
    facts.push([CalendarIcon, t.common.period, s.previewPeriod(p.firstDate, p.lastDate)]);
  }
  return (
    <>
      <FactsCard id="import-preview-title" title={s.previewTitle} facts={facts} />
      <BalancesAfterCard title={s.previewBalances} currency={p.currency} rows={p.balances} />
      {photoNotes(p.photoCount, photos).map((note) => (
        <p key={note} className="notice notice--info">
          {note}
        </p>
      ))}
      {p.systemCount > 0 ? <p className="field__hint">{s.previewSystem(p.systemCount)}</p> : null}
    </>
  );
}
