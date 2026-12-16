/** How many avatar tones the tokens define (`--color-avatar-N-bg`, `--color-avatar-N-text`). */
export const AVATAR_TONES = 4;

interface MemberAvatarProps {
  name: string;
  /** Position of the member in join order: picks the tone, so a member keeps one colour. */
  index: number;
  className?: string;
}

/**
 * A member's initial on a round tile (boards Join, More, Activity). Decorative: the name is always
 * written beside it.
 */
export function MemberAvatar({ name, index, className }: MemberAvatarProps) {
  const tone = ((index % AVATAR_TONES) + AVATAR_TONES) % AVATAR_TONES;
  return (
    <span
      className={className ? `member-avatar ${className}` : 'member-avatar'}
      data-tone={tone}
      aria-hidden="true"
    >
      {Array.from(name)[0]?.toUpperCase()}
    </span>
  );
}
