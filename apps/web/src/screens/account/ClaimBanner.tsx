import '../../styles/roster.css';
import { useState } from 'react';
import { Link } from '../../app/router';
import { ApiError } from '../../api/client';
import type { GroupRow } from '../../db/schema';
import { runMemberAction } from '../../features/account/links';
import { clearClaim, pendingClaim } from '../../features/account/pending';
import { signedIn } from '../../features/account/account';
import { t } from '../../i18n';

interface ClaimBannerProps {
  group: GroupRow;
  /** Member names of the group, by ID. */
  names: Readonly<Record<string, string>>;
  /** The member is now linked to this device's account. */
  onClaimed: (memberId: string) => void;
}

/**
 * A claim link that this device opened for this group (D52): sign in, then claim the member.
 * Renders nothing when there is no claim for this group.
 */
export function ClaimBanner({ group, names, onClaimed }: ClaimBannerProps) {
  const c = t.account.claim;
  const claim = pendingClaim.use();
  const isSignedIn = signedIn.use();
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState(false);
  const [failed, setFailed] = useState(false);
  if (claim === null || claim.groupId !== group.group_id) return null;
  const name = names[claim.memberId];

  async function submit() {
    if (claim === null) return;
    setBusy(true);
    setRefused(false);
    setFailed(false);
    try {
      await runMemberAction(group, claim.memberId, 'link', { claim_code: claim.code });
      await clearClaim();
      onClaimed(claim.memberId);
    } catch (error) {
      if (error instanceof ApiError && error.kind === 'http' && error.status < 500) {
        setRefused(true);
      } else setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="member-card" aria-labelledby="claim-title">
      <h2 id="claim-title">{name === undefined ? c.unknown : c.heading(name)}</h2>
      <p className="field__hint">{c.hint}</p>
      {refused ? (
        <p role="alert" className="notice notice--error">
          {c.refused}
        </p>
      ) : null}
      {failed ? (
        <p role="alert" className="notice notice--error">
          {t.account.errors.failed}
        </p>
      ) : null}
      <div className="button-row">
        {isSignedIn ? (
          <button type="button" className="button" disabled={busy} onClick={() => void submit()}>
            {c.submit}
          </button>
        ) : (
          <Link className="button" to="/account">
            {c.signIn}
          </Link>
        )}
        <button
          type="button"
          className="button button--secondary"
          onClick={() => void clearClaim()}
        >
          {t.common.notNow}
        </button>
      </div>
    </section>
  );
}
