import { useState } from 'react';
import { t } from '../../i18n';
import { PageHeader } from '../../components/PageHeader';
import { useExpenseScreenContext } from '../../features/expenses/state';
import { activeRoster, archivedRoster, type PeriodChange } from '../../features/roster';
import { useMemberLinks } from '../../features/account/links';
import { useGroupSession } from '../../group/session';
import { MemberDetail } from './MemberDetail';
import { MemberList } from './MemberList';
import { ImpactStep } from './ImpactStep';
import { ArchiveStep } from './ArchiveStep';

type View =
  | { kind: 'list' }
  | { kind: 'member'; id: string }
  | { kind: 'confirm'; id: string; change: PeriodChange }
  | { kind: 'archive'; id: string };

/** Members screen (F06, docs/05 flow i): the roster, add, rename, last day, and move back in. */
export function Members() {
  const ctx = useExpenseScreenContext();
  const session = useGroupSession();
  const [view, setView] = useState<View>({ kind: 'list' });
  const [notice, setNotice] = useState<string | null>(null);
  const links = useMemberLinks(session.status === 'ready' ? session.group : null);

  if (ctx === null || session.status !== 'ready') {
    return (
      <section aria-labelledby="screen-title">
        <PageHeader title={t.members.title} />
        <p role="status" className="field__hint">
          {t.members.loading}
        </p>
      </section>
    );
  }

  const member = view.kind === 'list' ? undefined : ctx.state.members[view.id];
  if (view.kind !== 'list' && member === undefined) {
    // The member is gone from the state (for example after a sync). Show the list again.
    setView({ kind: 'list' });
    return null;
  }

  if (view.kind === 'confirm' && member !== undefined) {
    return (
      <ImpactStep
        ctx={ctx}
        member={member}
        change={view.change}
        onBack={() => setView({ kind: 'member', id: member.id })}
        onSaved={(message) => {
          setNotice(message);
          setView({ kind: 'list' });
        }}
      />
    );
  }

  if (view.kind === 'archive' && member !== undefined) {
    return (
      <ArchiveStep
        ctx={ctx}
        member={member}
        onBack={() => setView({ kind: 'member', id: member.id })}
        onSaved={(message) => {
          setNotice(message);
          setView({ kind: 'list' });
        }}
      />
    );
  }

  if (view.kind === 'member' && member !== undefined) {
    return (
      <MemberDetail
        ctx={ctx}
        member={member}
        group={session.group}
        links={links}
        onBack={() => setView({ kind: 'list' })}
        onReview={(change) => setView({ kind: 'confirm', id: member.id, change })}
        onArchive={() => setView({ kind: 'archive', id: member.id })}
        onRestored={(message) => {
          setNotice(message);
          setView({ kind: 'list' });
        }}
      />
    );
  }

  return (
    <MemberList
      ctx={ctx}
      group={session.group}
      links={links}
      members={activeRoster(ctx.state)}
      archived={archivedRoster(ctx.state)}
      notice={notice}
      onNotice={setNotice}
      onManage={(id) => {
        setNotice(null);
        setView({ kind: 'member', id });
      }}
    />
  );
}
