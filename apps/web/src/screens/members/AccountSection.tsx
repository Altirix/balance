import { useState, type ComponentType } from 'react';
import type { MemberRecord } from '@balance/core';
import type { MemberLinksResponse, MemberResetInfo } from '@balance/schema';
import { ApiError } from '../../api/client';
import { ActionRow, Card, NavRow, Rows } from '../../components/Card';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import {
  CheckIcon,
  CloseIcon,
  KeyIcon,
  LinkIcon,
  LockIcon,
  UndoIcon,
} from '../../components/icons';
import { LinkPill } from '../../components/LinkPill';
import type { GroupRow } from '../../db/schema';
import {
  memberAccountView,
  runMemberAction,
  type MemberAction,
} from '../../features/account/links';
import { buildClaimLink } from '../../features/account/pending';
import { signedIn } from '../../features/account/session';
import { newGroupToken } from '../../group/token';
import { t } from '../../i18n';

interface AccountSectionProps {
  group: GroupRow;
  member: MemberRecord;
  links: MemberLinksResponse;
  /** True when this device is this member. */
  self: boolean;
}

type IconType = ComponentType<{ className?: string }>;

const a = t.account;
const m = a.member;
const r = a.reset;

/** Row label, icon and confirm text of each action. Reset actions sit in the Reset part. */
const ACTIONS: Record<MemberAction, { label: string; Icon: IconType; confirm?: string }> = {
  link: { label: m.link, Icon: LockIcon },
  'claim-link': { label: m.claimLink, Icon: LinkIcon },
  admin: { label: m.makeAdmin, Icon: KeyIcon },
  'admin/leave': { label: m.leaveAdmin, Icon: KeyIcon },
  unlink: { label: m.unlink, Icon: LockIcon, confirm: m.unlinkConfirm },
  reset: { label: r.start, Icon: UndoIcon, confirm: r.startConfirm },
  'reset/vote': { label: r.vote, Icon: CheckIcon },
  'reset/cancel': { label: r.cancel, Icon: CloseIcon },
};

const RESET_ACTIONS: readonly MemberAction[] = ['reset', 'reset/vote', 'reset/cancel'];

/** The text of a refused member action. */
function actionError(error: unknown): string {
  if (!(error instanceof ApiError)) return a.errors.failed;
  if (error.kind === 'network') return a.offline;
  if (error.status === 429) return a.errors.busy;
  const codes: Record<string, string> = {
    claim_needed: m.needClaim,
    member_linked: m.alreadyLinked,
    last_admin: m.lastAdmin,
    account_required: a.errors.session,
    session_invalid: a.errors.session,
    ...r.errors,
  };
  return codes[error.code ?? ''] ?? a.errors.failed;
}

/** What a running reset says: the votes or the wait, and when it ends. */
function resetLines(reset: MemberResetInfo, me: string | null): string[] {
  const due = reset.due_at === null ? null : new Date(reset.due_at);
  const dueText = due?.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  const progress =
    reset.kind === 'timed'
      ? r.timed
      : `${r.votes(reset.voters.length, reset.needed)} ${due === null ? r.voteWait : ''}`.trim();
  return [
    progress,
    ...(dueText === undefined ? [] : [r.due(dueText)]),
    ...(me !== null && reset.voters.some((id) => id === me) ? [r.voted] : []),
  ];
}

/**
 * Account card of one member (D52): who it is linked to, link and unlink, admin actions, claim
 * links, and the reset. The server checks every action; this card only offers the likely ones.
 */
export function AccountSection({ group, member, links, self }: AccountSectionProps) {
  const view = memberAccountView(links, member.id, self, signedIn.use());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [claimLink, setClaimLink] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<MemberAction | null>(null);

  async function run(action: MemberAction) {
    setBusy(true);
    setError(null);
    try {
      const code = action === 'claim-link' ? newGroupToken() : undefined;
      await runMemberAction(group, member.id, action, code === undefined ? {} : { code });
      if (code !== undefined) {
        const claim = { groupId: group.group_id, token: group.token, memberId: member.id, code };
        setClaimLink(buildClaimLink(claim));
      }
    } catch (err) {
      setError(actionError(err));
    } finally {
      setBusy(false);
    }
  }

  const rows = (actions: MemberAction[]) =>
    actions.map((action) => (
      <li key={action} className="split-line">
        <ActionRow
          Icon={ACTIONS[action].Icon}
          label={ACTIONS[action].label}
          disabled={busy}
          onClick={() =>
            ACTIONS[action].confirm === undefined ? void run(action) : setConfirming(action)
          }
        />
      </li>
    ));
  const reset = view.link?.reset ?? null;
  const resetActions = view.actions.filter((x) => RESET_ACTIONS.includes(x));
  const [statusLabel, statusSub] = m.status[view.status];

  return (
    <>
      <Card
        id="account-title"
        title={
          <>
            {m.heading}
            {view.isAdmin ? <span className="member-badge">{m.admin}</span> : null}
          </>
        }
      >
        <Rows>
          <li className="split-line account-status">
            <LockIcon className="icon more__row-icon" />
            <span className="split-line__who">
              <span className="split-line__name">{statusLabel}</span>
              <span className="split-line__sub">{statusSub}</span>
            </span>
          </li>
          {view.signIn ? (
            <li className="split-line">
              <NavRow to="/account" Icon={KeyIcon} label={m.linkSignIn} />
            </li>
          ) : null}
          {rows(view.actions.filter((x) => !RESET_ACTIONS.includes(x)))}
        </Rows>
        {error === null ? null : (
          <p role="alert" className="notice notice--error">
            {error}
          </p>
        )}
        {claimLink === null ? null : (
          <LinkPill
            link={claimLink}
            label={m.claimLink}
            copyLabel={m.claimCopy}
            copied={t.common.linkCopied}
            copyFailed={a.copyFailed}
            hint={m.claimHint}
          />
        )}
        {reset === null && resetActions.length === 0 ? null : (
          <div className="stack" role={view.mine && reset !== null ? 'alert' : undefined}>
            <h3>{r.heading}</h3>
            {reset === null ? <p className="field__hint">{r.intro}</p> : null}
            {view.mine && reset !== null ? (
              <p className="notice notice--warning">{r.mineWarning}</p>
            ) : null}
            {reset === null
              ? null
              : resetLines(reset, links.acting_member_id).map((line) => <p key={line}>{line}</p>)}
            <Rows>{rows(resetActions)}</Rows>
          </div>
        )}
        {confirming === null ? null : (
          <ConfirmSheet
            title={ACTIONS[confirming].label}
            closeLabel={t.common.keepIt}
            name={member.data.name}
            yes={ACTIONS[confirming].label}
            failed={a.errors.failed}
            onYes={() => run(confirming).then(() => setConfirming(null))}
            onClose={() => setConfirming(null)}
          >
            <p>{ACTIONS[confirming].confirm}</p>
          </ConfirmSheet>
        )}
      </Card>
      {view.needClaim ? <p className="field__hint">{m.needClaim}</p> : null}
    </>
  );
}
