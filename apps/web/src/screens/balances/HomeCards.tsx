import { useState } from 'react';
import { CopyIcon, LinkIcon, TickIcon } from '../../components/icons';
import { formatAmount } from '../../features/settlements/money';
import type { PaymentItem } from '../../features/settlements/view';
import { formatShortDate } from '../../group/format';
import { buildGroupLink } from '../../group/link';
import { t } from '../../i18n';

/** The link as the card shows it: no scheme. */
function shownLink(link: string): string {
  return link.replace(/^https?:\/\//, '');
}

/**
 * A new group with no expenses (board NewGroup): invite the others with the group link. The pill
 * is one button that copies the link; the line under it says what happened.
 */
export function InviteCard({ groupId, token }: { groupId: string; token: string }) {
  const s = t.balances;
  const link = buildGroupLink(groupId, token);
  const [note, setNote] = useState<string>(s.copyHint);
  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setNote(t.common.linkCopied);
    } catch {
      setNote(s.shareFailed);
    }
  }
  return (
    <section className="home-card" aria-labelledby="invite-title">
      <span className="home-card__icon" aria-hidden="true">
        <LinkIcon />
      </span>
      <div className="home-card__body">
        <p id="invite-title" className="home-card__title">
          {s.inviteTitle}
        </p>
        <p className="home-card__text">{s.inviteBody}</p>
        <button
          type="button"
          className="home-card__link"
          aria-label={s.copyLinkLabel(shownLink(link))}
          onClick={() => void copy()}
        >
          <span className="home-card__link-text">{shownLink(link)}</span>
          <span className="home-card__link-icon" aria-hidden="true">
            <CopyIcon />
          </span>
        </button>
        <p role="status" className="home-card__note">
          {note}
        </p>
      </div>
    </section>
  );
}

/** Everyone is square (board Settled): nothing to settle, and the last payment if there is one. */
export function SettledCard({
  last,
  currency,
  today,
}: {
  last: PaymentItem | undefined;
  currency: string;
  today: string;
}) {
  const s = t.balances;
  return (
    <section className="home-card" aria-labelledby="settled-title" role="status">
      <span className="home-card__icon" aria-hidden="true">
        <TickIcon />
      </span>
      <div className="home-card__body">
        <p id="settled-title" className="home-card__title">
          {s.nothingToSettle}
        </p>
        <p className="home-card__text">
          {s.everyoneEven}
          {last === undefined
            ? null
            : ` ${s.lastPayment(
                last.fromName,
                last.toName,
                formatAmount(last.baseAmount, currency),
                formatShortDate(last.date, today),
              )}`}
        </p>
      </div>
    </section>
  );
}
