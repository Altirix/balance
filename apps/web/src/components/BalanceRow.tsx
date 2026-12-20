import { ChildLink } from './ChildLink';
import { ChevronRightIcon } from './icons';
import { MemberAvatar } from './MemberAvatar';
import '../styles/reach-row.css';
import '../styles/balance-row.css';

interface BalanceRowProps {
  /** The member the row opens. */
  memberId: string;
  /** The member's name, for the avatar's initial. */
  name: string;
  /** The member's tone (join order). */
  tone: number;
  /** The name as shown, such as "Ana (you)". */
  label: string;
  /** The state in words ("owes"); none in a new group. */
  state?: string;
  /** The signed amount, red when the member owes, green when owed. */
  amount: string;
  /** Colours the amount; also `data-direction` on the link. */
  direction: 'owes' | 'owed' | 'settled';
}

/**
 * A member's balance as a whole-row link in a card (board Main, D46, D47): avatar, name, state,
 * amount and a chevron. Its `reach-row` is also the hook of the card's row tint (split-card.css)
 * and the press (motion.css).
 */
export function BalanceRow(props: BalanceRowProps) {
  const { memberId, name, tone, label, state, amount, direction } = props;
  return (
    <li>
      <ChildLink
        to={`/group/member/${memberId}`}
        className="reach-row balance-row"
        direction={direction}
      >
        <MemberAvatar name={name} index={tone} size="row" />
        <span className="balance-row__name">{label}</span>
        {state === undefined ? null : <span className="text-meta balance-row__state">{state}</span>}
        <span className="balance-row__amount">{amount}</span>
        <ChevronRightIcon className="icon balance-row__chevron" />
      </ChildLink>
    </li>
  );
}
