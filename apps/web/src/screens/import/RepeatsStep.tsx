import type { ImportPlan, PlannedRepeat, RepeatAmountMode } from '@balance/core';
import type { ImportFile, ImportRunner, PlanInput, WizardState } from '../../features/import';
import { formatAmount } from '../../features/currency/format';
import { formatDate, formatMonth } from '../../features/summary/dates';
import { Card, Row, Rows, SelectRow } from '../../components/Card';
import { SwitchRow } from '../expenses/fields';
import { t } from '../../i18n';
import { StepHeading } from './StepHeading';
import { usePlan } from './usePlan';

const s = t.splitwise.repeats;
const MODES: readonly RepeatAmountMode[] = ['same', 'steps', 'varies'];

interface Props {
  runner: ImportRunner;
  file: ImportFile;
  /** Inputs of the plan, without the choices of this step (they don't change what is found). */
  input: PlanInput | null;
  plan: ImportPlan | null;
  onPlan: (plan: ImportPlan | null) => void;
  choices: WizardState['repeats'];
  onChoose: (key: string, keep: boolean, amountMode?: RepeatAmountMode) => void;
}

/** The series with the member's choices over what was found. */
function chosen(series: PlannedRepeat, choices: WizardState['repeats']) {
  const choice = choices[series.key];
  return {
    keep: choice?.keep ?? series.keep,
    mode: choice?.amountMode ?? series.mode,
  };
}

/** Amount kind, and the amounts the bill keeps from the rows. */
function AmountRows({
  series,
  mode,
  onMode,
}: {
  series: PlannedRepeat;
  mode: RepeatAmountMode;
  onMode: (mode: RepeatAmountMode) => void;
}) {
  const money = (v: number) => formatAmount(v, series.currency);
  const last = series.runs.at(-1)?.amount ?? 0;
  const sub =
    mode === 'steps'
      ? s.stepsSub
      : mode === 'varies'
        ? s.variesSub(money(series.estimate))
        : s.sameSub(money(last));
  return (
    <>
      <SelectRow
        id={`import-repeat-mode-${series.runs[0]?.index ?? 0}`}
        label={s.amount}
        sub={sub}
        selectLabel={s.amountLabel}
        value={mode}
        options={MODES}
        name={(m) => s.modes[m]}
        onChange={onMode}
      />
      {mode === 'steps' ? (
        <Row
          label={
            <span className="import-repeat__steps">
              {series.steps.map((step) => (
                <span key={step.from}>
                  {s.stepFrom(money(step.amount), formatMonth(step.from))}
                </span>
              ))}
            </span>
          }
        />
      ) : null}
    </>
  );
}

/** One series found in the file: a card with the switch and, when kept, what the bill will be. */
function RepeatCard({
  series,
  choices,
  onChoose,
}: {
  series: PlannedRepeat;
  choices: WizardState['repeats'];
  onChoose: Props['onChoose'];
}) {
  const { keep, mode } = chosen(series, choices);
  const first = series.runs[0]?.occurrence ?? '';
  const last = series.runs.at(-1)?.occurrence ?? '';
  const runsSub = [
    s.runsSub(formatMonth(first), formatMonth(last), series.runs.length),
    ...(series.extra.length > 0 ? [s.extra(series.extra.length)] : []),
    ...(series.endDate !== null ? [s.ended] : []),
  ].join(' · ');
  const id = `import-repeat-${series.runs[0]?.index ?? 0}`;
  return (
    <Card
      id={id}
      title={
        <>
          {series.title} · {s.rows(series.runs.length + series.extra.length)}
        </>
      }
    >
      <Rows>
        <SwitchRow
          id={`${id}-keep`}
          label={s.keep}
          checked={keep}
          onChange={(on) => onChoose(series.key, on, mode)}
        />
        {keep ? (
          <>
            <Row label={s.repeats} sub={s.everyMonth(series.day)} />
            <AmountRows series={series} mode={mode} onMode={(m) => onChoose(series.key, keep, m)} />
            <Row label={s.runs} sub={runsSub} />
            {series.nextRun !== null ? (
              <Row label={s.nextRun} sub={s.nextRunSub(formatDate(series.nextRun))} />
            ) : null}
          </>
        ) : null}
      </Rows>
    </Card>
  );
}

/**
 * The "Repeat bills" step (17 Dec): rows of one name that come back once a month. Each kept one
 * becomes a recurring bill whose runs are its rows; names with no set day are listed, off, so
 * one can be switched on. The plan runs in the worker like the check step.
 */
export function RepeatsStep({ runner, file, input, plan, onPlan, choices, onChoose }: Props) {
  const failed = usePlan(runner, file, input, onPlan);
  const monthly = plan?.repeats.filter((r) => r.monthly) ?? [];
  const others = plan?.repeats.filter((r) => !r.monthly) ?? [];
  return (
    <>
      <StepHeading id="import-step-title">{s.title}</StepHeading>
      <p className="field__hint">{s.about}</p>
      {failed ? (
        <p role="alert" className="field__error">
          {t.splitwise.preview.failed}
        </p>
      ) : plan === null ? (
        <p role="status" className="field__hint">
          {t.splitwise.preview.working}
        </p>
      ) : monthly.length === 0 && others.length === 0 ? (
        <p className="field__hint">{s.none}</p>
      ) : (
        <>
          {monthly.map((series) => (
            <RepeatCard key={series.key} series={series} choices={choices} onChoose={onChoose} />
          ))}
          {others.length > 0 ? (
            <Card id="import-not-repeats" title={s.notRepeats}>
              <Rows>
                {others.map((series) => (
                  <SwitchRow
                    key={series.key}
                    id={`import-repeat-${series.runs[0]?.index ?? 0}-keep`}
                    label={series.title}
                    sub={s.noSetDay(series.runs.length + series.extra.length)}
                    checked={chosen(series, choices).keep}
                    onChange={(on) => onChoose(series.key, on)}
                  />
                ))}
              </Rows>
            </Card>
          ) : null}
        </>
      )}
    </>
  );
}
