/** How many avatar tones the tokens define (`--color-avatar-N-bg`, `--color-avatar-N-text`). */
const AVATAR_TONES = 4;

interface MemberAvatarProps {
  name: string;
  /** Position of the member in join order: picks the tone, so a member keeps one colour. */
  index: number;
  /**
   * `row`: the tile at the start of a list row or chip (Balances, Payments, Members, Assign
   * items). `mini`: the overlapping marks of who has a receipt line.
   */
  size?: 'row' | 'mini';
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
