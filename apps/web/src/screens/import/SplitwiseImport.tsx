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
  sourceFor,
  SETTINGS_PATH,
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
import { DemoRefusal, useIsDemoGroup } from '../../features/demo';
import { t } from '../../i18n';
import { OpenBatchNotice } from './OpenBatchNotice';
import { DoneStep } from './DoneStep';
import { FileStep } from './FileStep';
import { MembersStep } from './MembersStep';
import { PreviewStep } from './PreviewStep';
import { RatesStep } from './RatesStep';
import { RunStep, type RunView } from './RunStep';
import '../../styles/import.css';

const s = t.splitwise;

type Phase =
  | { name: 'wizard' }
  | { name: 'run'; view: RunView; job: ImportJob | null }
  | { name: 'done'; job: ImportJob };

/**
 * Splitwise import wizard (F13, docs/05 flow k): choose file, match members, rates (only
 * when the file has other currencies), preview, import, done. It works inside the current group.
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
        <PageHeader title={s.title} backTo={SETTINGS_PATH} backLabel={s.back} />
        <DemoRefusal reason={t.demo.refused.import} />
      </section>
    );
  }
  if (ctx === null) {
    return (
      <section aria-labelledby="screen-title" className="import stack">
        <PageHeader title={s.title} backTo={SETTINGS_PATH} backLabel={s.back} />
        <p role="status" className="field__hint">
          {t.exportData.screen.loading}
        </p>
      </section>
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
    if (result.outcome === 'done') {
      setPhase({ name: 'done', job: result.job });
    } else {
      setPhase({
        name: 'run',
        job: result.job,
        view: {
          kind: 'stopped',
          outcome: result.outcome,
          sent: result.sent,
          total: result.total,
          refused: result.refused,
          code: result.code,
          noRoom: result.noRoom,
        },
      });
    }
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
        view: {
          kind: 'stopped',
          outcome: 'stalled',
          sent: 0,
          total: 0,
          refused: 0,
          code: null,
          noRoom: null,
        },
      }));
    } finally {
      running.current = false;
    }
  }

  // An import that was started and not finished goes on when the wizard opens (resume).
  useEffect(() => {
    let live = true;
    void loadJob(ctx.groupId, getDb()).then((job) => {
      if (!live || job === null) return;
      setPhase({
        name: 'run',
        job,
        view: { kind: 'running', sent: 0, total: job.eventIds.length + 1, resumed: true },
      });
      void run((onProgress) => continueImport(job, onProgress), true);
    });
    return () => {
      live = false;
    };
    // Only on open: a later change of the group must not start a second run.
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

  const planInput = useMemo(() => {
    if (wizard.step !== 'preview' || wizard.loaded === null || deviceId === null) return null;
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
    });
  }, [wizard, deviceId, ctx.groupId, ctx.currency, ctx.memberId]);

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
  const nav = stepNumber(wizard);
  const canNext =
    (wizard.step === 'members' && canLeaveMembers(wizard, existing)) ||
    (wizard.step === 'rates' && canLeaveRates(wizard, ctx.currency));

  return (
    <section aria-labelledby="screen-title" className="import stack">
      <PageHeader title={s.title} backTo={SETTINGS_PATH} backLabel={s.back} />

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
        <>
          <p className="import__progress-text">{s.steps.progress(nav.n, nav.total)}</p>
          {wizard.step === 'file' ? <p>{s.intro}</p> : null}
          {wizard.step !== 'file' && wizard.loaded !== null ? (
            <p role="status" className="field__hint">
              {s.file.detected(
                wizard.loaded.source === 'settleup'
                  ? s.file.sourceSettleUp
                  : s.file.sourceSplitwise,
              )}
            </p>
          ) : null}
          {wizard.step === 'file' ? <FileStep runner={runner} onLoaded={onLoaded} /> : null}
          {wizard.step === 'members' && wizard.loaded !== null ? (
            <MembersStep
              file={wizard.loaded.file}
              mapping={wizard.mapping}
              existing={existing}
              onChange={(index, mapping) => dispatch({ type: 'map', index, mapping })}
            />
          ) : null}
          {wizard.step === 'rates' && wizard.loaded !== null ? (
            <RatesStep
              file={wizard.loaded.file}
              source={wizard.loaded.source}
              baseCurrency={ctx.currency}
              needed={wizard.needed}
              foreign={wizard.foreign}
              useFileRates={wizard.useFileRates}
              onUseFileRates={onUseFileRates}
              rates={wizard.rates}
              onChange={(code, text) => dispatch({ type: 'rate', code, text })}
            />
          ) : null}
          {wizard.step === 'preview' && wizard.loaded !== null ? (
            <PreviewStep
              runner={runner}
              file={wizard.loaded.file}
              input={planInput}
              baseCurrency={ctx.currency}
              plan={plan}
              onPlan={setPlan}
              tooLarge={tooLarge}
            />
          ) : null}

          <div className="button-row">
            {wizard.step === 'preview' ? (
              <button
                type="button"
                className="button"
                disabled={plan === null || !plan.ready || tooLarge}
                onClick={begin}
              >
                {s.preview.import}
              </button>
            ) : wizard.step === 'file' ? null : (
              <button
                type="button"
                className="button"
                disabled={!canNext}
                onClick={() => dispatch({ type: 'next' })}
              >
                {s.controls.next}
              </button>
            )}
            {wizard.step === 'file' ? null : (
              <button
                type="button"
                className="button button--secondary"
                onClick={() => {
                  setPlan(null);
                  dispatch({ type: wizard.step === 'members' ? 'reset' : 'back' });
                }}
              >
                {wizard.step === 'members' ? s.file.another : s.controls.back}
              </button>
            )}
          </div>
          {wizard.step === 'preview' ? <p className="field__hint">{s.preview.importHint}</p> : null}
        </>
      ) : null}

      {phase.name === 'run' ? (
        <RunStep
          view={phase.view}
          onRetry={() => {
            const job = phase.job;
            if (job === null) return;
            setPhase({
              name: 'run',
              job,
              view: { kind: 'running', sent: 0, total: job.eventIds.length + 1, resumed: true },
            });
            void run((onProgress) => continueImport(job, onProgress), true);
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
