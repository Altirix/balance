import { describe, expect, it } from 'vitest';
import type { PaymentHandle } from '@balance/schema';
import { handleChangeNeedsNotice, lastHandleChange } from '../src/features/settlements/model';

const ANA = 'ana';
const OLD = '2025-01-01T10:00:00.000Z';
const LATER = '2025-03-01T10:00:00.000Z';
const NOW = new Date('2025-06-01T10:00:00.000Z');

const good: PaymentHandle[] = [{ provider: 'monzo', value: 'ana' }];
const bad: PaymentHandle[] = [{ provider: 'monzo', value: 'thief' }];

function event(
  id: string,
  type: string,
  author: string,
  at: string,
  payload: unknown,
): {
  id: string;
  type: string;
  entity_id: string;
  author_member_id: string;
  client_ts: string;
  server_ts: string;
  payload: unknown;
} {
  return {
    id,
    type,
    entity_id: ANA,
    author_member_id: author,
    client_ts: at,
    server_ts: at,
    payload,
  };
}

describe('lastHandleChange (D52 fix A)', () => {
  it('finds the newest save that changed the details', () => {
    const events = [
      event('e1', 'member.added', ANA, OLD, { name: 'Ana', payment_handles: good }),
      event('e2', 'member.updated', 'ben', LATER, { name: 'Ana', payment_handles: bad }),
    ];
    expect(lastHandleChange(events, [], ANA)).toEqual({ authorMemberId: 'ben', at: LATER });
  });

  it('counts a rollback to an old hostile version as a change by its author', () => {
    const events = [
      event('e1', 'member.added', ANA, OLD, { name: 'Ana', payment_handles: good }),
      event('e2', 'member.updated', 'ben', OLD, { name: 'Ana', payment_handles: bad }),
      event('e3', 'member.updated', ANA, OLD, { name: 'Ana', payment_handles: good }),
      event('e4', 'entity.rolled_back', 'ben', LATER, { target_event_id: 'e2' }),
    ];
    const change = lastHandleChange(events, [], ANA);
    expect(change).toEqual({ authorMemberId: 'ben', at: LATER });
    expect(change && handleChangeNeedsNotice(change, ANA, NOW)).toBe(true);
  });

  it('ignores a rollback that leaves the details as they are', () => {
    const events = [
      event('e1', 'member.added', ANA, OLD, { name: 'Ana', payment_handles: good }),
      event('e2', 'member.updated', 'ben', LATER, { name: 'Anna', payment_handles: good }),
      event('e3', 'entity.rolled_back', 'ben', LATER, { target_event_id: 'e1' }),
    ];
    expect(lastHandleChange(events, [], ANA)).toEqual({ authorMemberId: ANA, at: OLD });
  });

  it('keeps the details when a rollback names an unknown event', () => {
    const events = [
      event('e1', 'member.added', ANA, OLD, { name: 'Ana', payment_handles: good }),
      event('e2', 'entity.rolled_back', 'ben', LATER, { target_event_id: 'missing' }),
    ];
    expect(lastHandleChange(events, [], ANA)).toEqual({ authorMemberId: ANA, at: OLD });
  });
});
