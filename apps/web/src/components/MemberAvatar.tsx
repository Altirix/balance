/** How many avatar tones the tokens define (`--color-avatar-N-bg`, `--color-avatar-N-text`). */
const AVATAR_TONES = 4;

type AvatarSize = 'stack' | 'mini' | 'toggle' | 'row' | 'group' | 'tile' | 'pair' | 'head';

interface MemberAvatarProps {
  name: string;
  /** Position of the member in join order: picks the tone, so a member keeps one colour. */
  index: number;
  /**
   * Leave it out for the 40px default. `row` (32): the tile at the start of a list row or chip
   * (Balances, Payments, Members, Assign items). `mini` (24): the overlapping marks of who has a
   * receipt line. `stack` (22): who had an item, on its row. `toggle` (26): a member's toggle on an
   * item row on a wide window. `group` (34): the people of the group card (board Desktop). `tile`
   * (36): as big as a list row's category tile (Activity). `pair` (48): payer and receiver
   * (Settle up). `head` (56): the head of a member's page.
   */
  size?: AvatarSize;
  className?: string;
}

/**
 * A member's initial on a round tile (boards Join, More, Activity, Main, Members). Decorative: the name is always
 * written beside it.
 */
export function MemberAvatar({ name, index, size, className }: MemberAvatarProps) {
  const tone = ((index % AVATAR_TONES) + AVATAR_TONES) % AVATAR_TONES;
  return (
    <span
      className={className ? `member-avatar ${className}` : 'member-avatar'}
      data-tone={tone}
      data-size={size}
      aria-hidden="true"
    >
      {Array.from(name)[0]?.toUpperCase()}
    </span>
  );
}
