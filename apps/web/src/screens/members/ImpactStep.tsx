import { useMemo, useRef, useEffect, useState } from 'react';
import {
  periodChangeImpact,
  type MemberRecord,
  type PeriodChangeImpact,
  type RosterFlag,
} from '@balance/core';
import { formatAmount } from '../../features/expenses/format';
import type { ExpenseScreenContext } from '../../features/expenses/state';
import type { PeriodChange } from '../../features/roster';
import { joinNames } from '../../group/format';
import { saveMember } from '../../group/queue';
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

/**
 * Confirm step before a period change (F06, 04 Algorithms section 6.5): the balance that stays
 * and the expenses that name the member outside the new dates. The log is never rewritten.
 */
export function ImpactStep({ ctx, member, change, onBack, onSaved }: ImpactStepProps) {
  const i = t.members.impact;
  const today = dateInZone(ctx.timeZone);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const name = member.data.name;

  useEffect(() => headingRef.current?.focus(), []);

  const impact = useMemo<PeriodChangeImpact | Error>(() => {
    try {
      return periodChangeImpact(ctx.state, member.id, change.periods);
    } catch (error) {
      return error instanceof Error ? error : new Error('impact');
    }
  }, [ctx.state, member, change]);

  async function save() {
    setBusy(true);
    setFailed(null);
    try {
      const payload = { periods: change.periods };
      await saveMember(ctx, member, { type: 'member.period_changed', payload });
      onSaved(i.saved(name));
    } catch {
      setFailed(t.common.changeNotSaved);
      setBusy(false);
    }
  }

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
        <PageHeader title={i.title} titleRef={headingRef} onBack={onBack} backWithin />
        <p role="alert" className="notice notice--error">
          {rosterMessage(impact)}
        </p>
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
      <PageHeader title={i.title} titleRef={headingRef} onBack={onBack} backWithin />
      <p>{summary}</p>

      {impact.leavesWithBalance ? (
        <p role="status" className="notice notice--warning">
          {owes ? i.owes(name, amount) : i.owed(name, amount)}
        </p>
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
        {failed}
      </Notice>
      <div className="button-row">
        <button type="button" className="button" disabled={busy} onClick={() => void save()}>
          {busy ? t.common.saving : i.confirm}
        </button>
        <button type="button" className="button button--secondary" disabled={busy} onClick={onBack}>
          {t.common.goBack}
        </button>
      </div>
    </section>
  );
}
