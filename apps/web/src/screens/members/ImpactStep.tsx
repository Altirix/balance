import {
  periodChangeImpact,
  type MemberRecord,
  type PeriodChangeImpact,
  type ProjectionState,
  type RosterFlag,
} from '@balance/core';
import { formatAmount } from '../../features/expenses/format';
import type { ExpenseScreenContext } from '../../features/expenses/state';
import { focusOnMount } from '../../features/layout/focus';
import { useTask } from '../../features/layout/task';
import { changePeriods, type PeriodChange } from '../../features/roster';
import { joinNames } from '../../group/format';
import { dateInZone } from '../../group/events';
import { formatShortDate } from '../../group/format';
import { PageHeader } from '../../components/PageHeader';
import { t } from '../../i18n';
import { rosterMessage } from './parts';
import { Notice } from '../../components/Notice';

interface ImpactStepProps {
  ctx: ExpenseScreenContext;
  member: MemberRecord;
  change: PeriodChange;
  onBack: () => void;
  onSaved: (message: string) => void;
}

/** What the change does, or the error that refuses it. */
function impactOf(state: ProjectionState, memberId: string, change: PeriodChange) {
  try {
    return periodChangeImpact(state, memberId, change.periods);
  } catch (error) {
    return error instanceof Error ? error : new Error('impact');
  }
}

/**
 * Confirm step before a period change (F06, 04 Algorithms section 6.5): the balance that stays
 * and the expenses that name the member outside the new dates. The log is never rewritten.
 */
export function ImpactStep({ ctx, member, change, onBack, onSaved }: ImpactStepProps) {
  const i = t.members.impact;
  const today = dateInZone(ctx.timeZone);
  const saving = useTask<string>(() => t.common.changeNotSaved);
  const busy = saving.busy || saving.state.kind === 'done';
  const name = member.data.name;
  const impact: PeriodChangeImpact | Error = impactOf(ctx.state, member.id, change);

  const save = () =>
    saving.run(async () => {
      await changePeriods(ctx, member, change.periods);
      onSaved(i.saved(name));
    });

  const date = change.date === null ? '' : formatShortDate(change.date, today);
  const summary =
    change.kind === 'rejoin'
      ? i.rejoins(name, date)
      : change.date === null
        ? i.leaveRemoved(name)
        : i.leaves(name, date);

  if (impact instanceof Error) {
    return (
      <section aria-labelledby="screen-title" className="stack members">
        <PageHeader title={i.title} titleRef={focusOnMount} onBack={onBack} backWithin />
        <Notice tone="error" role="alert">
          {rosterMessage(impact)}
        </Notice>
        <button type="button" className="button button--secondary" onClick={onBack}>
          {t.common.goBack}
        </button>
      </section>
    );
  }

  const newly = impact.flagged.filter((f) => f.wasActive);
  const earlier = impact.flagged.filter((f) => !f.wasActive);
  const owes = impact.balance < 0;
  const amount = formatAmount(Math.abs(impact.balance), ctx.currency);

  const rows = (flags: readonly RosterFlag[]) => (
    <ul className="card card__rows">
      {flags.map((f) => {
        const title = ctx.state.expenses[f.expenseId]?.data.title ?? '?';
        const roles = joinNames(
          f.roles.map((r) => (r === 'payer' ? i.rolePayer : i.roleParticipant)),
        );
        return (
          <li key={f.expenseId} className="card__row">
            {i.flagged(title, formatShortDate(f.expenseDate, today), roles)}
          </li>
        );
      })}
    </ul>
  );

  return (
    <section aria-labelledby="screen-title" className="stack members">
      <PageHeader title={i.title} titleRef={focusOnMount} onBack={onBack} backWithin />
      <p>{summary}</p>

      {impact.leavesWithBalance ? (
        <Notice tone="warning" role="status">
          {owes ? i.owes(name, amount) : i.owed(name, amount)}
        </Notice>
      ) : null}

      {impact.flagged.length === 0 ? (
        <p>{i.none}</p>
      ) : (
        <>
          {newly.length > 0 ? (
            <section aria-labelledby="impact-new" className="stack">
              <h2 id="impact-new">{i.newlyOutside(name)}</h2>
              {rows(newly)}
            </section>
          ) : null}
          {earlier.length > 0 ? (
            <section aria-labelledby="impact-earlier" className="stack">
              <h2 id="impact-earlier">{i.alreadyOutside(name)}</h2>
              {rows(earlier)}
            </section>
          ) : null}
          <p className="field__hint">{i.historyNote}</p>
        </>
      )}

      <Notice tone="error" role="alert">
        {saving.problem}
      </Notice>
      <div className="button-row">
        <button type="button" className="button" disabled={busy} onClick={save}>
          {busy ? t.common.saving : i.confirm}
        </button>
        <button type="button" className="button button--secondary" disabled={busy} onClick={onBack}>
          {t.common.goBack}
        </button>
      </div>
    </section>
  );
}
