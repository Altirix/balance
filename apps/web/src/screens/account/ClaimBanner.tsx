import { Notice } from '../../components/Notice';
import '../../styles/roster.css';
import { Link } from '../../app/router';
import type { GroupRow } from '../../db/schema';
import { claimProblem, runMemberAction } from '../../features/account/links';
import { useTask } from '../../features/layout/task';
import { clearClaim, pendingClaim } from '../../features/account/pending';
import { signedIn } from '../../features/account/session';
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
  const claiming = useTask(claimProblem);
  if (claim === null || claim.groupId !== group.group_id) return null;
  const name = names[claim.memberId];

  const submit = () =>
    claiming.run(async () => {
      await runMemberAction(group, claim.memberId, 'link', { claim_code: claim.code });
      await clearClaim();
      onClaimed(claim.memberId);
    });

  return (
    <section className="member-card" aria-labelledby="claim-title">
      <h2 id="claim-title">{name === undefined ? c.unknown : c.heading(name)}</h2>
      <p className="field__hint">{c.hint}</p>
      <Notice tone="error" role="alert">
        {claiming.problem === 'refused' && c.refused}
      </Notice>
      <Notice tone="error" role="alert">
        {claiming.problem === 'failed' && t.account.errors.failed}
      </Notice>
      <div className="button-row">
        {isSignedIn ? (
          <button type="button" className="button" disabled={claiming.busy} onClick={submit}>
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
          onClick={() => {
            clearClaim().catch(reportError);
          }}
        >
          {t.common.notNow}
        </button>
      </div>
    </section>
  );
}
