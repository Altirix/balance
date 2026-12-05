import { ClientEvent, type MemberPeriod, type MemberUpdatedPayload } from '@balance/schema';
import { buildEnvelope, type EventAuthor } from '../../group/envelope';

/** `member.updated`: full new name and payment handles. `baseVersion` is the version read. */
export function buildMemberUpdated(
  author: EventAuthor,
  memberId: string,
  baseVersion: number,
  payload: MemberUpdatedPayload,
): ClientEvent {
  return ClientEvent.parse({
    ...buildEnvelope(author, memberId, baseVersion),
    type: 'member.updated',
    entity_type: 'member',
    payload,
  });
}

/** `member.period_changed`: the full new list of periods (data model section 4). */
export function buildMemberPeriodChanged(
  author: EventAuthor,
  memberId: string,
  baseVersion: number,
  periods: readonly MemberPeriod[],
): ClientEvent {
  return ClientEvent.parse({
    ...buildEnvelope(author, memberId, baseVersion),
    type: 'member.period_changed',
    entity_type: 'member',
    payload: { periods },
  });
}

/** `member.archived` with the reason `manual`. The member keeps their balance and history. */
export function buildMemberArchived(
  author: EventAuthor,
  memberId: string,
  baseVersion: number,
): ClientEvent {
  return ClientEvent.parse({
    ...buildEnvelope(author, memberId, baseVersion),
    type: 'member.archived',
    entity_type: 'member',
    payload: { reason: 'manual' },
  });
}

/** `member.restored`: brings an archived member back. No payload. */
export function buildMemberRestored(
  author: EventAuthor,
  memberId: string,
  baseVersion: number,
): ClientEvent {
  return ClientEvent.parse({
    ...buildEnvelope(author, memberId, baseVersion),
    type: 'member.restored',
    entity_type: 'member',
    payload: {},
  });
}
