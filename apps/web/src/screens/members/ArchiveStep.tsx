import { useEffect, useRef, useState } from 'react';
import type { MemberRecord } from '@balance/core';
import { formatAmount } from '../../features/expenses/format';
import type { ExpenseScreenContext } from '../../features/expenses/state';
import { archiveMember, memberBalance } from '../../features/roster';
import { PageHeader } from '../../components/PageHeader';
import { t } from '../../i18n';

interface ArchiveStepProps {
  ctx: ExpenseScreenContext;
  member: MemberRecord;
  onBack: () => void;
  onSaved: (message: string) => void;
}

/**
 * Confirm step before an archive: what stays (balance, history) and what changes (the member is
 * hidden from the pickers of new expenses). Core has no rule that blocks an archive.
 */
export function ArchiveStep({ ctx, member, onBack, onSaved }: ArchiveStepProps) {
  const a = t.members.archive;
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const name = member.data.name;
  const balance = memberBalance(ctx.state, member.id);

  useEffect(() => headingRef.current?.focus(), []);

  async function save() {
    setBusy(true);
    setFailed(false);
    try {
      await archiveMember({ groupId: ctx.groupId, memberId: ctx.memberId }, member);
      onSaved(a.saved(name));
    } catch {
      setFailed(true);
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="screen-title" className="stack members">
      <PageHeader title={a.title} titleRef={headingRef} onBack={onBack} />
      <p>{a.summary(name)}</p>
      <ul className="stack">
        <li>{a.keepsBalance}</li>
        <li>{a.hidden}</li>
        <li>{a.restoreNote}</li>
      </ul>
      {balance !== 0 ? (
        <p role="status" className="notice notice--warning">
          {balance < 0
            ? a.owes(name, formatAmount(-balance, ctx.currency))
            : a.owed(name, formatAmount(balance, ctx.currency))}
        </p>
      ) : null}
      {failed ? (
        <p role="alert" className="notice notice--error">
          {a.errorFailed}
        </p>
      ) : null}
      <div className="button-row">
        <button
          type="button"
          className="button button--danger"
          disabled={busy}
          onClick={() => void save()}
        >
          {busy ? t.common.saving : t.common.archiveMember}
        </button>
        <button type="button" className="button button--secondary" disabled={busy} onClick={onBack}>
          {t.common.goBack}
        </button>
      </div>
    </section>
  );
}
