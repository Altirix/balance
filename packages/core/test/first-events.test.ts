import { describe, expect, it } from 'vitest';
import { newId } from '@balance/schema';
import { EVENT_SCHEMA_VERSION, firstGroupEvents } from '../src/index';

const NOW = new Date('2026-12-14T23:30:00Z');

describe('firstGroupEvents', () => {
  it('makes group.created then a member.added each, by the creator, dated in the group zone', () => {
    const out = firstGroupEvents({
      name: 'Flat 12',
      baseCurrency: 'EUR',
      timeZone: 'Europe/Lisbon',
      members: ['Ana', 'Ben'],
      deviceId: 'device-1',
      now: NOW,
    });
    const [created, ana, ben] = out.events;
    expect(out.events.map((e) => e.type)).toEqual([
      'group.created',
      'member.added',
      'member.added',
    ]);
    expect(created).toMatchObject({
      group_id: out.groupId,
      entity_id: out.groupId,
      author_member_id: out.memberIds[0],
      device_id: 'device-1',
      client_ts: NOW.toISOString(),
      schema_version: EVENT_SCHEMA_VERSION,
      payload: { name: 'Flat 12', base_currency: 'EUR', time_zone: 'Europe/Lisbon' },
    });
    expect(ana).toMatchObject({ entity_id: out.memberIds[0], author_member_id: out.memberIds[0] });
    expect(ben).toMatchObject({
      entity_id: out.memberIds[1],
      author_member_id: out.memberIds[0],
      payload: { name: 'Ben', periods: [{ join_date: '2026-12-14', leave_date: null }] },
    });
  });

  it('uses the IDs it is given and the zone date of `now`', () => {
    const groupId = newId();
    const memberIds = [newId()];
    const out = firstGroupEvents({
      name: 'Trip',
      baseCurrency: 'JPY',
      timeZone: 'Asia/Tokyo',
      members: ['Ana'],
      deviceId: 'demo-seed',
      now: NOW,
      groupId,
      memberIds,
    });
    expect(out.groupId).toBe(groupId);
    expect(out.memberIds).toEqual(memberIds);
    expect(out.events[1]).toMatchObject({
      payload: { periods: [{ join_date: '2026-12-15', leave_date: null }] },
    });
  });

  it('throws for a value the event schema refuses', () => {
    expect(() =>
      firstGroupEvents({
        name: '',
        baseCurrency: 'EUR',
        timeZone: 'UTC',
        members: ['Ana'],
        deviceId: 'd',
        now: NOW,
      }),
    ).toThrow();
  });
});
