import { t } from '../i18n';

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

/**
 * People as mini avatars, each tucked under the one before (Paid by on an expense's details, the
 * Members row of More). Past `max`, a "+N" circle stands for the rest. Decorative, as each avatar.
 */
export function MemberStack({
  members,
  max = Infinity,
}: {
  members: readonly { id: string; name: string; tone: number }[];
  max?: number;
}) {
  const rest = members.length - max;
  return (
    <span className="member-stack" aria-hidden="true">
      {members.slice(0, max).map((m) => (
        <MemberAvatar key={m.id} name={m.name} index={m.tone} size="mini" />
      ))}
      {rest > 0 ? (
        <span className="member-stack__more text-meta">{t.common.plusMore(rest)}</span>
      ) : null}
    </span>
  );
}
