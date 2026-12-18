import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { ImportPlan } from '@balance/core';
import { suggestMemberMapping } from '@balance/core';
import { getDeviceId } from '../../db/identity';
import { getDb } from '../../db/schema';
import {
  canLeaveMembers,
  canLeaveRates,
  continueImport,
  createImportRunner,
  discardImport,
  existingMembersOf,
  loadJob,
  planTooLarge,
  planInputFor,
  reducer,
  repeatChoices,
  sourceFor,
  startImport,
  START,
  stepNumber,
  usableRates,
  type ImportJob,
  type LoadedFile,
  type RunResult,
} from '../../features/import';
import { useExpenseScreenContext, type ExpenseScreenContext } from '../../features/expenses/state';
import { PageHeader } from '../../components/PageHeader';
import { LoadingScreen } from '../../components/LoadingScreen';
import { DemoRefusal, useIsDemoGroup } from '../../features/demo';
import { EXPORT_PATH } from '../../features/export/constants';
import { useHandedFile } from '../../features/data-file';
import { t } from '../../i18n';
import { OpenBatchNotice } from './OpenBatchNotice';
import { DoneStep } from './DoneStep';
import { FileStep } from './FileStep';
import { MembersStep } from './MembersStep';
import { PreviewStep } from './PreviewStep';
import { RatesStep } from './RatesStep';
import { RepeatsStep } from './RepeatsStep';
import { RunStep, type RunView } from './RunStep';
import '../../styles/import.css';

const s = t.splitwise;

type Phase =
  | { name: 'wizard' }
  | { name: 'run'; view: RunView; job: ImportJob | null }
  | { name: 'done'; job: ImportJob };

/** A run stopped before the end: refused, stalled or out of room. */
function stoppedView(result: RunResult, outcome: 'stalled' | 'refused'): RunView {
  return {
    kind: 'stopped',
    outcome,
    sent: result.sent,
    total: result.total,
    refused: result.refused,
    code: result.code,
    noRoom: result.noRoom,
  };
}

/** A run that failed before the server answered. */
const STALLED: RunView = {
  kind: 'stopped',
  outcome: 'stalled',
  sent: 0,
  total: 0,
  refused: 0,
  code: null,
  noRoom: null,
};

/**
 * Splitwise import wizard (F13, docs/05 flow k): choose file, match members, rates (only
 * when the file has other currencies), repeat bills, preview, import, done. It works inside the current group.
 * Parse and plan run in a worker. The batch goes through the outbox, and the done screen opens
 * only after the commit event is accepted.
 */
export function SplitwiseImport() {
  const ctx = useExpenseScreenContext();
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

function Wizard({ ctx }: { ctx: ExpenseScreenContext }) {
  const [wizard, dispatch] = useReducer(reducer, START);
  const [phase, setPhase] = useState<Phase>({ name: 'wizard' });
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const runner = useMemo(() => createImportRunner(), []);
  const stateRef = useRef(ctx.state);
  stateRef.current = ctx.state;
  const running = useRef(false);
  // The file handed from Your data or a drop, until the file step has read it.
  const handedFile = useHandedFile();

  useEffect(() => () => runner.dispose(), [runner]);
  useEffect(() => {
    let live = true;
    void getDeviceId().then((id) => {
      if (live) setDeviceId(id);
    });
    return () => {
      live = false;
    };
  }, []);

  const existing = useMemo(() => existingMembersOf(ctx.state), [ctx.state]);

  function show(result: RunResult) {
    setPhase(
      result.outcome === 'done'
        ? { name: 'done', job: result.job }
        : { name: 'run', job: result.job, view: stoppedView(result, result.outcome) },
    );
  }

  function progress(resumed: boolean) {
    return (sent: number, total: number) =>
      setPhase((current) =>
        current.name === 'run' && current.view.kind === 'running'
          ? { ...current, view: { kind: 'running', sent, total, resumed } }
          : current,
      );
  }

  async function run(
    work: (onProgress: (sent: number, total: number) => void) => Promise<RunResult>,
    resumed: boolean,
  ) {
    if (running.current) return;
    running.current = true;
    try {
      show(await work(progress(resumed)));
    } catch {
      setPhase((current) => ({
        name: 'run',
        job: current.name === 'run' ? current.job : null,
        view: STALLED,
      }));
    } finally {
      running.current = false;
    }
  }

  function resume(job: ImportJob) {
    setPhase({
      name: 'run',
      job,
      view: { kind: 'running', sent: 0, total: job.eventIds.length + 1, resumed: true },
    });
    void run((onProgress) => continueImport(job, onProgress), true);
  }

  // An import that was started and not finished goes on when the wizard opens (resume).
  useEffect(() => {
    let live = true;
    void loadJob(ctx.groupId, getDb()).then((job) => {
      if (live && job !== null) resume(job);
    });
    return () => {
      live = false;
    };
    // Only on open: a later change of the group must not start a second run.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on open, see above
  }, [ctx.groupId]);

  function onLoaded(loaded: LoadedFile) {
    dispatch({
      type: 'loaded',
      loaded,
      mapping: suggestMemberMapping(
        loaded.file,
        existing.filter((m) => m.archived !== true),
      ),
      needed: sourceFor(loaded.source).requiredRates(loaded.file, ctx.currency, true),
      foreign: sourceFor(loaded.source).requiredRates(loaded.file, ctx.currency, false),
    });
  }

  function onUseFileRates(use: boolean) {
    if (wizard.loaded === null) return;
    dispatch({
      type: 'fileRates',
      use,
      needed: sourceFor(wizard.loaded.source).requiredRates(wizard.loaded.file, ctx.currency, use),
    });
  }

  const planStep = wizard.step === 'repeats' || wizard.step === 'preview';
  // The repeats step plans without its own choices, so a switch doesn't plan again.
  const choices = wizard.step === 'preview' ? wizard.repeats : null;
  const planInput = useMemo(() => {
    if (!planStep || wizard.loaded === null || deviceId === null) return null;
    return planInputFor({
      groupId: ctx.groupId,
      baseCurrency: ctx.currency,
      authorMemberId: ctx.memberId,
      deviceId,
      state: stateRef.current,
      mapping: wizard.mapping,
      rates: usableRates(wizard.needed, wizard.rates, ctx.currency) ?? {},
      fileSha256: wizard.loaded.sha256,
      source: wizard.loaded.source,
      useFileRates: wizard.useFileRates,
      ...(choices === null ? {} : { repeats: repeatChoices({ repeats: choices }) }),
    });
  }, [
    planStep,
    choices,
    wizard.loaded,
    wizard.mapping,
    wizard.needed,
    wizard.rates,
    wizard.useFileRates,
    deviceId,
    ctx.groupId,
    ctx.currency,
    ctx.memberId,
  ]);

  function begin() {
    if (plan === null || !plan.ready) return;
    setPhase({
      name: 'run',
      job: null,
      view: { kind: 'running', sent: 0, total: plan.events.length, resumed: false },
    });
    void run((onProgress) => startImport(plan, onProgress), false);
  }

  async function discard(job: ImportJob | null) {
    if (job !== null) await discardImport(job, { memberId: ctx.memberId });
    dispatch({ type: 'reset' });
    setPlan(null);
    setPhase({ name: 'wizard' });
  }

  const tooLarge = useMemo(() => plan !== null && plan.ready && planTooLarge(plan), [plan]);

  return (
    <section aria-labelledby="screen-title" className="import stack">
      <PageHeader
        title={t.common.importFromAnotherApp}
        backTo={EXPORT_PATH}
        backLabel={t.common.backToYourData}
      />

      {phase.name === 'wizard' && deviceId !== null ? (
        <OpenBatchNotice
          groupId={ctx.groupId}
          memberId={ctx.memberId}
          state={ctx.state}
          deviceId={deviceId}
          timeZone={ctx.timeZone}
        />
      ) : null}

      {phase.name === 'wizard' ? (
        <WizardSteps
          wizard={wizard}
          dispatch={dispatch}
          runner={runner}
          existing={existing}
          baseCurrency={ctx.currency}
          planInput={planInput}
          plan={plan}
          onPlan={setPlan}
          tooLarge={tooLarge}
          onLoaded={onLoaded}
          onUseFileRates={onUseFileRates}
          onBegin={begin}
          handed={handedFile}
        />
      ) : null}

      {phase.name === 'run' ? (
        <RunStep
          view={phase.view}
          onRetry={() => {
            if (phase.job !== null) resume(phase.job);
          }}
          onDiscard={() => void discard(phase.job)}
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

type Wizard = Parameters<typeof reducer>[0];
type Existing = ReturnType<typeof existingMembersOf>;

interface WizardStepsProps {
  wizard: Wizard;
  dispatch: (action: Parameters<typeof reducer>[1]) => void;
  runner: ReturnType<typeof createImportRunner>;
  existing: Existing;
  baseCurrency: string;
  planInput: ReturnType<typeof planInputFor> | null;
  plan: ImportPlan | null;
  onPlan: (plan: ImportPlan | null) => void;
  tooLarge: boolean;
  onLoaded: (loaded: LoadedFile) => void;
  onUseFileRates: (use: boolean) => void;
  onBegin: () => void;
  /** The file picked on Your data or dropped on the app, until the file step has read it. */
  handed: File | null;
}

/** The steps before the run: file, members, rates and preview, with their buttons. */
function WizardSteps(props: WizardStepsProps) {
  const { wizard } = props;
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
      {wizard.step === 'file' ? (
        <FileStep runner={props.runner} onLoaded={props.onLoaded} handed={props.handed} />
      ) : null}
      {loaded !== null ? <LoadedStep {...props} loaded={loaded} /> : null}
      <WizardButtons {...props} />
      {wizard.step === 'preview' ? <p className="field__hint">{s.preview.importHint}</p> : null}
    </>
  );
}

/** The members, rates or preview step of a loaded file. */
function LoadedStep(props: WizardStepsProps & { loaded: LoadedFile }) {
  const { wizard, dispatch, loaded, baseCurrency } = props;
  switch (wizard.step) {
    case 'members':
      return (
        <MembersStep
          file={loaded.file}
          mapping={wizard.mapping}
          existing={props.existing}
          onChange={(index, mapping) => dispatch({ type: 'map', index, mapping })}
        />
      );
    case 'rates':
      return (
        <RatesStep
          file={loaded.file}
          source={loaded.source}
          baseCurrency={baseCurrency}
          needed={wizard.needed}
          foreign={wizard.foreign}
          useFileRates={wizard.useFileRates}
          onUseFileRates={props.onUseFileRates}
          rates={wizard.rates}
          onChange={(code, text) => dispatch({ type: 'rate', code, text })}
        />
      );
    case 'repeats':
      return (
        <RepeatsStep
          runner={props.runner}
          file={loaded.file}
          input={props.planInput}
          plan={props.plan}
          onPlan={props.onPlan}
          choices={wizard.repeats}
          onChoose={(key, keep, amountMode) =>
            dispatch({
              type: 'repeat',
              key,
              keep,
              ...(amountMode === undefined ? {} : { amountMode }),
            })
          }
        />
      );
    case 'preview':
      return (
        <PreviewStep
          runner={props.runner}
          file={loaded.file}
          input={props.planInput}
          baseCurrency={baseCurrency}
          plan={props.plan}
          onPlan={props.onPlan}
          tooLarge={props.tooLarge}
        />
      );
    default:
      return null;
  }
}

/** Import (on the preview), else Next, and Back (or "Another file" on the members step). */
function WizardButtons({
  wizard,
  dispatch,
  existing,
  baseCurrency,
  plan,
  onPlan,
  tooLarge,
  onBegin,
}: WizardStepsProps) {
  if (wizard.step === 'file') return <div className="button-row" />;
  const canNext =
    (wizard.step === 'members' && canLeaveMembers(wizard, existing)) ||
    (wizard.step === 'rates' && canLeaveRates(wizard, baseCurrency)) ||
    (wizard.step === 'repeats' && plan !== null);
  return (
    <div className="button-row">
      {wizard.step === 'preview' ? (
        <button
          type="button"
          className="button"
          disabled={plan === null || !plan.ready || tooLarge}
          onClick={onBegin}
        >
          {s.preview.import}
        </button>
      ) : (
        <button
          type="button"
          className="button"
          disabled={!canNext}
          onClick={() => {
            onPlan(null);
            dispatch({ type: 'next' });
          }}
        >
          {t.common.next}
        </button>
      )}
      <button
        type="button"
        className="button button--secondary"
        onClick={() => {
          onPlan(null);
          dispatch({ type: wizard.step === 'members' ? 'reset' : 'back' });
        }}
      >
        {wizard.step === 'members' ? t.common.chooseAnotherFile : t.common.back}
      </button>
    </div>
  );
}
