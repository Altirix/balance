import { inBackground } from '../../app/background';
import {
  canLeaveMembers,
  canLeaveRates,
  columnIsEmpty,
  existingMembersOf,
  ImportProvider,
  stepNumber,
  useImport,
  useImportSession,
  type LoadedFile,
} from '../../features/import';
import { useGroupView, type GroupView } from '../../features/settlements/group-view';
import { PageHeader } from '../../components/PageHeader';
import { LoadingScreen } from '../../components/LoadingScreen';
import { DemoRefusal, useIsDemoGroup } from '../../features/demo';
import { EXPORT_PATH } from '../../features/export/constants';
import { t } from '../../i18n';
import { OpenBatchNotice } from './OpenBatchNotice';
import { DoneStep } from './DoneStep';
import { FileStep } from './FileStep';
import { MembersStep } from './MembersStep';
import { PreviewStep } from './PreviewStep';
import { RatesStep } from './RatesStep';
import { RepeatsStep } from './RepeatsStep';
import { RunStep } from './RunStep';
import { StepTitle } from './StepHeading';
import '../../styles/import.css';

const s = t.splitwise;

/**
 * Splitwise import wizard (F13, docs/05 flow k): choose file, match members, rates (only
 * when the file has other currencies), repeat bills, preview, import, done. It works inside the current group.
 * Parse and plan run in a worker. The batch goes through the outbox, and the done screen opens
 * only after the commit event is accepted.
 */
export function SplitwiseImport() {
  const ctx = useGroupView();
  // The public demo group takes no imports (D36). The server refuses the batch as well.
  const demo = useIsDemoGroup();
  if (demo) {
    return (
      <section aria-labelledby="screen-title" className="import stack">
        <PageHeader
          title={t.common.importFromAnotherApp}
          backTo={EXPORT_PATH}
          backLabel={t.common.backToYourData}
        />
        <DemoRefusal reason={t.demo.refused.import} />
      </section>
    );
  }
  if (ctx === null) {
    return (
      <LoadingScreen
        title={t.common.importFromAnotherApp}
        backTo={EXPORT_PATH}
        backLabel={t.common.backToYourData}
        className="import stack"
        text={t.exportData.screen.loading}
      />
    );
  }
  return <Wizard ctx={ctx} />;
}

function Wizard({ ctx }: { ctx: GroupView }) {
  const imported = useImportSession(ctx);
  const { session, view } = imported;
  const { phase } = view;

  return (
    <section aria-labelledby="screen-title" className="import stack">
      <PageHeader
        title={t.common.importFromAnotherApp}
        backTo={EXPORT_PATH}
        backLabel={t.common.backToYourData}
      />
      <ImportProvider value={imported}>
        {phase.name === 'wizard' && view.deviceId !== null ? (
          <OpenBatchNotice state={ctx.state} deviceId={view.deviceId} timeZone={ctx.timeZone} />
        ) : null}

        {phase.name === 'wizard' ? <WizardSteps /> : null}
      </ImportProvider>

      {phase.name === 'run' ? (
        <RunStep
          view={phase.view}
          onRetry={() => {
            if (phase.job !== null) inBackground(session.resume(phase.job));
          }}
          onDiscard={() => inBackground(session.discard(phase.job))}
        />
      ) : null}

      {phase.name === 'done' ? (
        <DoneStep
          expenses={phase.job.expenses}
          settlements={phase.job.settlements}
          members={phase.job.members}
        />
      ) : null}
    </section>
  );
}

/** The steps before the run: file, members, rates and preview, with their buttons. */
function WizardSteps() {
  const { wizard } = useImport().view;
  const nav = stepNumber(wizard);
  const loaded = wizard.loaded;
  return (
    <>
      <p className="import__progress-text">
        {wizard.step === 'file' || loaded === null
          ? s.steps.nothingSentYet
          : `${s.steps.progress(nav.n, nav.total)} · ${s.steps.fileOf(
              loaded.source === 'settleup' ? s.file.sourceSettleUp : s.file.sourceSplitwise,
            )}`}
      </p>
      {wizard.step === 'file' ? <FileStep /> : null}
      {loaded !== null ? <LoadedStep loaded={loaded} /> : null}
      {wizard.step === 'preview' ? <p className="field__hint">{s.preview.importHint}</p> : null}
      <WizardButtons />
    </>
  );
}

/** The members, rates or preview step of a loaded file. */
function LoadedStep({ loaded }: { loaded: LoadedFile }) {
  const { session, view } = useImport();
  const ctx = session.context;
  const { wizard } = view;
  switch (wizard.step) {
    case 'members':
      return (
        <MembersStep
          id="import-step-title"
          title={<StepTitle>{s.members.title}</StepTitle>}
          members={loaded.file.members.map((m, index) => ({
            name: m.name,
            rowId: `import-member-${index}`,
          }))}
          mapping={wizard.mapping}
          existing={existingMembersOf(ctx.state)}
          canSkip={(index) => columnIsEmpty(loaded.file, index)}
          words={s.members}
          onChange={(index, mapping) => session.dispatch({ type: 'map', index, mapping })}
        />
      );
    case 'rates':
      return (
        <RatesStep
          file={loaded.file}
          source={loaded.source}
          baseCurrency={ctx.currency}
          needed={wizard.needed}
          foreign={wizard.foreign}
          useFileRates={wizard.useFileRates}
          onUseFileRates={(use) => session.useFileRates(use)}
          rates={wizard.rates}
          onChange={(code, text) => session.dispatch({ type: 'rate', code, text })}
        />
      );
    case 'repeats':
      return <RepeatsStep />;
    case 'preview':
      return <PreviewStep source={loaded.source} />;
    default:
      return null;
  }
}

/** Import (on the preview), else Next, and Back (or "Another file" on the members step). */
function WizardButtons() {
  const { session, view } = useImport();
  const ctx = session.context;
  const { wizard, plan } = view;
  if (wizard.step === 'file') return null;
  const canNext =
    (wizard.step === 'members' && canLeaveMembers(wizard, existingMembersOf(ctx.state))) ||
    (wizard.step === 'rates' && canLeaveRates(wizard, ctx.currency)) ||
    (wizard.step === 'repeats' && plan !== null);
  return (
    <div className="form-actions">
      <div className="button-row button-row--fill">
        <button
          type="button"
          className="button button--secondary"
          onClick={() => session.move({ type: wizard.step === 'members' ? 'reset' : 'back' })}
        >
          {wizard.step === 'members' ? t.common.chooseAnotherFile : t.common.back}
        </button>
        {wizard.step === 'preview' ? (
          <button
            type="button"
            className="button"
            disabled={plan === null || !plan.ready || view.tooLarge}
            onClick={() => inBackground(session.begin())}
          >
            {s.preview.import}
          </button>
        ) : (
          <button
            type="button"
            className="button"
            disabled={!canNext}
            onClick={() => session.move({ type: 'next' })}
          >
            {t.common.next}
          </button>
        )}
      </div>
    </div>
  );
}
