import type { StoredEvent } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import { applyEvent, emptyState, ProjectionError, project } from '../../src/index';
import { body, clientEvent, flatGroup, GROUP_ID, LogBuilder } from './builders';

/** Replaces the time zone of a stamped group event, as a log written before the schema check could hold. */
function withZone(event: StoredEvent, timeZone: string): StoredEvent {
  return { ...event, payload: { ...event.payload, time_zone: timeZone } } as StoredEvent;
}

function expectUnknownZone(fn: () => unknown): void {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(ProjectionError);
    expect((error as ProjectionError).code).toBe('INVARIANT_VIOLATION');
    return;
  }
  throw new Error('expected INVARIANT_VIOLATION');
}

describe('group time zone (security review F4)', () => {
  it('rejects group.updated with a zone that Intl does not know, state unchanged', () => {
    const { log } = flatGroup();
    const before = structuredClone(log.state);
    const ok = log.stamp(
      clientEvent(log.state, GROUP_ID, body('group.updated', { name: 'G', time_zone: 'UTC' })),
    );
    const bad = withZone(ok, 'Foo/Bar');
    expectUnknownZone(() => applyEvent(log.state, bad));
    expect(log.state).toEqual(before);
    expect(applyEvent(log.state, ok).group?.data.time_zone).toBe('UTC');
  });

  it('rejects group.created with an unknown zone, so a poisoned log cannot fold', () => {
    const log = new LogBuilder(emptyState(GROUP_ID));
    const created = log.stamp(
      clientEvent(
        log.state,
        GROUP_ID,
        body('group.created', { name: 'G', base_currency: 'EUR', time_zone: 'Europe/Berlin' }),
      ),
    );
    expectUnknownZone(() => project([withZone(created, 'Mars/Olympus_Mons')], GROUP_ID));
  });
});
