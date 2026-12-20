import type { PlannedRepeat, RepeatAmountMode } from '@balance/core';
import { useImport, type WizardState } from '../../features/import';
import { formatAmount } from '../../components/money';
import { formatDate, formatMonth } from '../../features/summary/dates';
import { Card, Row, Rows, SelectRow } from '../../components/Card';
import { SwitchRow } from '../../components/form/fields';
import { t } from '../../i18n';
import { FieldError } from '../../components/Notice';
import { Hint } from '../export/BackupParts';
import { StepHeading } from './StepHeading';

const s = t.splitwise.repeats;
const MODES: readonly RepeatAmountMode[] = ['same', 'steps', 'varies'];

type OnChoose = (key: string, keep: boolean, amountMode?: RepeatAmountMode) => void;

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
  onChoose: OnChoose;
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
export function RepeatsStep() {
  const { session, view } = useImport();
  const { plan, planFailed: failed } = view;
  const choices = view.wizard.repeats;
  const onChoose: OnChoose = (key, keep, amountMode) =>
    session.dispatch({
      type: 'repeat',
      key,
      keep,
      ...(amountMode === undefined ? {} : { amountMode }),
    });
  const monthly = plan?.repeats.filter((r) => r.monthly) ?? [];
  const others = plan?.repeats.filter((r) => !r.monthly) ?? [];
  return (
    <>
      <StepHeading id="import-step-title">{s.title}</StepHeading>
      <p className="field__hint">{s.about}</p>
      <FieldError>{failed && t.splitwise.preview.failed}</FieldError>
      <Hint status>{!failed && plan === null && t.splitwise.preview.working}</Hint>
      {failed || plan === null ? null : monthly.length === 0 && others.length === 0 ? (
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
