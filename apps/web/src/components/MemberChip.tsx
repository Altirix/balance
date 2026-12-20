import type { ButtonHTMLAttributes } from 'react';
import { MemberAvatar } from './MemberAvatar';
import '../styles/chip.css';

interface MemberChipProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'type' | 'children'
> {
  name: string;
  /** Position of the member in join order: picks the avatar tone. */
  tone: number;
  /** The words on the chip; the member's name when left out (for example "You"). */
  text?: string;
}

/**
 * A member as a pill: their avatar, then their name (boards PartChips "Member chip", ScanItemsAssign,
 * AddExpenseAddPerson). Picks who is chosen (Assign items, pressed = dark) and adds people to a split,
 * the payers or an item. The only member pill: no "+ Name" text chips.
 */
export function MemberChip({ name, tone, text, className, ...button }: MemberChipProps) {
  return (
    <button
      type="button"
      className={className ? `chip member-chip ${className}` : 'chip member-chip'}
      {...button}
    >
      <MemberAvatar name={name} index={tone} size="row" />
      <span className="member-chip__name" dir="auto">
        {text ?? name}
      </span>
    </button>
  );
}
