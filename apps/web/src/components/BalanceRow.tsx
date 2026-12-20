import { ChildLink } from './ChildLink';
import { ChevronRightIcon } from './icons';
import { MemberAvatar } from './MemberAvatar';

type Direction = 'owes' | 'owed' | 'settled';

const AMOUNT_TONE: Record<Direction, string> = {
  owes: 'text-error',
  owed: 'text-success',
  settled: 'text-text-muted',
};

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
  direction: Direction;
}

/**
 * A member's balance as a whole-row link in a card (board Main, D46, D47): avatar, name, state,
 * amount and a chevron. `balance-row` is the hook of the card's row tint (split-card.css) and
 * the press (motion.css).
 */
export function BalanceRow(props: BalanceRowProps) {
  const { memberId, name, tone, label, state, amount, direction } = props;
  return (
    <li>
      <ChildLink
        to={`/group/member/${memberId}`}
        className="balance-row -mx-2 flex min-h-[54px] items-center gap-3 rounded-row border-border px-2 text-text no-underline [--row-reach:var(--space-2)] hover:bg-accent-tint hover:text-text [li+li>&]:border-t"
        direction={direction}
      >
        <MemberAvatar name={name} index={tone} size="row" />
        <span className="min-w-0 flex-1 truncate font-medium">{label}</span>
        {state === undefined ? null : (
          <span className="flex-none font-mono text-xs whitespace-nowrap text-text-muted">
            {state}
          </span>
        )}
        <span
          className={`amount min-w-[92px] flex-none text-right font-bold whitespace-nowrap ${AMOUNT_TONE[direction]}`}
        >
          {amount}
        </span>
        <ChevronRightIcon className="size-icon-xs flex-none text-text-muted" />
      </ChildLink>
    </li>
  );
}
