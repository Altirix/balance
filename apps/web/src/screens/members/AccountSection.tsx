import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { MemberRecord } from '@balance/core';
import type { MemberLinksResponse } from '@balance/schema';
import { ApiError } from '../../api/client';
import type { MemberAction } from '../../api/accounts';
import { LinkPill } from '../../components/LinkPill';
import type { GroupRow } from '../../db/schema';
import { memberAccountView, runMemberAction } from '../../features/account/links';
import { buildClaimLink } from '../../features/account/pending';
import { signedIn } from '../../features/account/session';
import { newGroupToken } from '../../group/token';
import { t } from '../../i18n';
import { ResetSection } from './ResetSection';

interface AccountSectionProps {
  group: GroupRow;
  member: MemberRecord;
  links: MemberLinksResponse;
  /** True when this device is this member. */
  self: boolean;
}

/** The text of a refused member action. */
export function actionError(error: unknown): string {
  const a = t.account;
  if (!(error instanceof ApiError)) return a.errors.failed;
  if (error.kind === 'network') return a.offline;
  if (error.status === 429) return a.errors.busy;
  const codes: Record<string, string> = {
    claim_needed: a.member.needClaim,
    member_linked: a.member.alreadyLinked,
    last_admin: a.member.lastAdmin,
    account_required: a.errors.session,
    session_invalid: a.errors.session,
    ...a.reset.errors,
  };
  return (error.code === null ? undefined : codes[error.code]) ?? a.errors.failed;
}

/**
 * Account card of one member (D51): who it is linked to, link and unlink, admin actions, claim
 * links, and the reset. The server checks every action; this card only offers the likely ones.
 */
export function AccountSection({ group, member, links, self }: AccountSectionProps) {
  const m = t.account.member;
  const isSignedIn = signedIn.use();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [claimLink, setClaimLink] = useState<string | null>(null);
  const [unlinking, setUnlinking] = useState(false);
  const view = memberAccountView(links, member.id, self, isSignedIn);

  async function act(action: MemberAction, body?: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    try {
      await runMemberAction(group, member.id, action, body);
      return true;
    } catch (err) {
      setError(actionError(err));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function makeClaimLink() {
    const code = newGroupToken();
    if (await act('claim-link', { code })) {
      setClaimLink(
        buildClaimLink({ groupId: group.group_id, token: group.token, memberId: member.id, code }),
      );
    }
  }

  const button = (label: string, onClick: () => void, secondary = true) => (
    <button
      type="button"
      className={secondary ? 'button button--secondary' : 'button'}
      disabled={busy}
      onClick={onClick}
    >
      {label}
    </button>
  );
  const { offers } = view;

  return (
    <section className="member-card" aria-labelledby="account-title">
      <h2 id="account-title">
        {m.heading}
        {view.isAdmin ? <span className="member-badge">{m.admin}</span> : null}
      </h2>
      <p className="field__hint">{m[view.status]}</p>
      {view.needClaim ? <p className="field__hint">{m.needClaim}</p> : null}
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
          copied={t.account.copied}
          copyFailed={t.account.copyFailed}
          hint={m.claimHint}
        />
      )}
      {unlinking ? (
        <div role="alert" className="stack">
          <p>{m.unlinkConfirm}</p>
          <div className="button-row">
            {button(t.account.remove.no, () => setUnlinking(false))}
            {button(m.unlink, () => void act('unlink').then(() => setUnlinking(false)), false)}
          </div>
        </div>
      ) : null}
      <div className="button-row">
        {offers.signIn ? (
          <Link className="button" to="/account">
            {m.linkSignIn}
          </Link>
        ) : null}
        {offers.link ? button(m.link, () => void act('link'), false) : null}
        {offers.claimLink ? button(m.claimLink, () => void makeClaimLink()) : null}
        {offers.makeAdmin ? button(m.makeAdmin, () => void act('admin')) : null}
        {offers.leaveAdmin ? button(m.leaveAdmin, () => void act('admin/leave')) : null}
        {offers.unlink && !unlinking ? button(m.unlink, () => setUnlinking(true)) : null}
      </div>
      {view.link === undefined ? null : (
        <ResetSection link={view.link} mine={view.mine} links={links} busy={busy} act={act} />
      )}
    </section>
  );
}
