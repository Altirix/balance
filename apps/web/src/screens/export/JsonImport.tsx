import { useRef, useState, type ChangeEvent } from 'react';
import { Field } from '../../components/Field';
import { useNavigate } from 'react-router-dom';
import { MAX_EXPORT_FILE_BYTES, newId } from '@balance/schema';
import { getDeviceId } from '../../db/identity';
import { GROUP_CREATION_CLOSED_CODE } from '@balance/schema';
import { markGroupCreationClosed, useKnownGroupCreationClosed } from '../../features/instance';
import {
  EXPORT_PATH,
  ImportError,
  planImport,
  prepareImport,
  runImport,
  type ImportErrorCode,
  type ImportPlan,
  type ImportRefusal,
  type PreparedImport,
} from '../../features/export';
import { formatSigned } from '../../features/settlements/money';
import { buildGroupLink } from '../../group/link';
import { newGroupToken } from '../../group/token';
import { RATE_UNAVAILABLE_CODE } from '../../sync/constants';
import { t } from '../../i18n';
import { PageHeader } from '../../components/PageHeader';
import { ShareStep } from '../create-group/ShareStep';
import '../../styles/export.css';

const BYTES_PER_MB = 1024 * 1024;

type Phase =
  | { name: 'pick' }
  | { name: 'checking' }
  | { name: 'preview'; prepared: PreparedImport }
  | { name: 'running'; prepared: PreparedImport; sent: number; total: number; creating: boolean }
  | {
      name: 'incomplete';
      prepared: PreparedImport;
      refused: number;
      stalled: boolean;
      code: string | null;
    }
  | { name: 'create-failed'; prepared: PreparedImport }
  | { name: 'done'; groupName: string; link: string };

/** Sentence for a refused file. */
function refusalText(refusal: ImportRefusal): string {
  const e = t.exportData.import.errors;
  const messages: Record<ImportErrorCode, string> = {
    'too-large': e.tooLarge(Math.floor(MAX_EXPORT_FILE_BYTES / BYTES_PER_MB)),
    'not-json': e.notJson,
    'not-export': e.notExport,
    'newer-version': e.newerVersion,
    'too-many-events': e.tooManyEvents(refusal.limit ?? 0),
    invalid: e.invalid,
    replay: e.replay,
    balances: e.balances,
    creator: e.creator,
    author: e.author,
  };
  return messages[refusal.code];
}

/**
 * Restore screen: pick a JSON file that Balance exported, see what it holds, and make a
 * NEW group from it. The file is fully checked first, with a dry run of the log. Nothing is
 * written before the member taps the button. The new group gets a new ID and a new token made on
 * this device. A later import wizard can add a Splitwise path next to this screen.
 */
export function JsonImport() {
  const navigate = useNavigate();
  const closed = useKnownGroupCreationClosed();
  const s = t.exportData.import;
  const [phase, setPhase] = useState<Phase>({ name: 'pick' });
  const [error, setError] = useState<string | null>(null);
  // One plan and token for a whole import, so a retry sends the same event IDs.
  const attempt = useRef<{ prepared: PreparedImport; plan: ImportPlan; token: string } | null>(
    null,
  );

  async function onFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (file === undefined) return;
    setError(null);
    if (file.size > MAX_EXPORT_FILE_BYTES) {
      setError(refusalText({ ok: false, code: 'too-large' }));
      return;
    }
    setPhase({ name: 'checking' });
    try {
      const text = await file.text();
      const result = prepareImport(text, file.size, await getDeviceId());
      if (!result.ok) {
        setError(refusalText(result));
        setPhase({ name: 'pick' });
        return;
      }
      attempt.current = null;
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
    setPhase({ name: 'running', prepared, sent: 0, total, creating: true });
    try {
      const outcome = await runImport(plan, token, (sent) =>
        setPhase({ name: 'running', prepared, sent, total, creating: false }),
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
      setPhase({
        name: 'done',
        groupName: prepared.preview.groupName,
        link: buildGroupLink(plan.groupId, token),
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
        onContinue={() => void navigate('/who')}
      />
    );
  }

  if (closed) {
    return (
      <section aria-labelledby="screen-title" className="export stack">
        <PageHeader
          title={t.common.restoreAGroup}
          backTo={EXPORT_PATH}
          backLabel={t.common.backToExport}
        />
        <p role="status" className="notice notice--info">
          {s.creationClosed}
        </p>
      </section>
    );
  }

  return (
    <section aria-labelledby="screen-title" className="export stack">
      <PageHeader
        title={t.common.restoreAGroup}
        backTo={EXPORT_PATH}
        backLabel={t.common.backToExport}
      />

      {phase.name === 'pick' || phase.name === 'checking' ? (
        <PickStep checking={phase.name === 'checking'} error={error} onFile={onFile} />
      ) : null}

      {'prepared' in phase ? (
        <>
          <Preview prepared={phase.prepared} />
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

interface PickStepProps {
  checking: boolean;
  error: string | null;
  onFile: (event: ChangeEvent<HTMLInputElement>) => Promise<void>;
}

/** Pick the file, with the check running and the refusal. */
function PickStep({ checking, error, onFile }: PickStepProps) {
  const s = t.exportData.import;
  return (
    <>
      <p>{s.intro}</p>
      <p className="notice notice--info">{s.photosNote}</p>
      <Field id="import-file" label={s.fileLabel}>
        {(aria) => (
          <input
            id="import-file"
            className="input"
            type="file"
            accept=".json,application/json"
            disabled={checking}
            onChange={(e) => void onFile(e)}
            {...aria}
          />
        )}
      </Field>
      {checking ? (
        <p role="status" className="field__hint">
          {s.checking}
        </p>
      ) : null}
      {error === null ? null : (
        <p role="alert" className="field__error">
          {error}
        </p>
      )}
    </>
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
          <p className="field__hint">{s.confirmHint}</p>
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
          {phase.creating ? s.creating : s.working(phase.sent, phase.total)}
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

/** What the file holds, from the dry run. */
function Preview({ prepared }: { prepared: PreparedImport }) {
  const s = t.exportData.import;
  const p = prepared.preview;
  return (
    <section aria-labelledby="import-preview-title" className="stack">
      <h2 id="import-preview-title">{s.previewTitle}</h2>
      <dl className="export__facts">
        <dt>{t.common.groupName}</dt>
        <dd>{p.groupName}</dd>
        <dt>{t.common.groupCurrency}</dt>
        <dd>{p.currency}</dd>
        <dt>{t.common.members}</dt>
        <dd>{p.memberCount}</dd>
        <dt>{t.common.expenses}</dt>
        <dd>{p.expenseCount}</dd>
        <dt>{t.common.payments}</dt>
        <dd>{p.paymentCount}</dd>
        <dt>{s.previewChanges}</dt>
        <dd>{p.eventCount}</dd>
        {p.firstDate !== null && p.lastDate !== null ? (
          <>
            <dt>{t.common.period}</dt>
            <dd>
              {p.firstDate} - {p.lastDate}
            </dd>
          </>
        ) : null}
      </dl>
      <h3>{s.previewBalances}</h3>
      <ul className="export__balances">
        {p.balances.map((row) => (
          <li key={row.memberId}>
            <span>{row.name}</span>
            <span>{formatSigned(row.amount, p.currency)}</span>
          </li>
        ))}
      </ul>
      {p.photoCount > 0 ? (
        <p className="notice notice--info">{s.previewPhotos(p.photoCount)}</p>
      ) : null}
      {p.systemCount > 0 ? <p className="field__hint">{s.previewSystem(p.systemCount)}</p> : null}
    </section>
  );
}
