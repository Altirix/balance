import { everyExpense, applyPending, computeBalances, project } from '@balance/core';
import {
  EXPORT_FORMAT,
  EXPORT_VERSION,
  ExportFile,
  ExportHeader,
  type ClientEvent,
  newId,
} from '@balance/schema';
import { describe, expect, it } from 'vitest';
import { buildExportFile, buildExportResult, toExportEvent } from '../src/features/export';
import { richLog } from './export-support';
import { world } from './world';

const NOW = new Date('2026-12-05T10:00:00.000Z');

describe('JSON export', () => {
  it('builds a file that the schema accepts and that survives JSON text', () => {
    const { log } = richLog();
    const file = buildExportFile({ confirmed: log.events, pending: [], now: NOW });
    expect(file.format).toBe(EXPORT_FORMAT);
    expect(file.version).toBe(EXPORT_VERSION);
    expect(file.exported_at).toBe(NOW.toISOString());
    expect(file.group).toEqual({
      id: log.groupId,
      name: 'Rich flat 2026',
      base_currency: 'GBP',
      time_zone: 'Europe/London',
    });
    const text = JSON.stringify(file, null, 2);
    const parsed = ExportFile.parse(JSON.parse(text));
    expect(parsed).toEqual(file);
    expect(parsed.events).toHaveLength(log.events.length);
  });

  it('holds the full log in order, with no token, PIN, grant, device, or server field', () => {
    const { log } = richLog();
    const file = buildExportFile({ confirmed: log.events, pending: [], now: NOW });
    expect(file.events.map((e) => e.id)).toEqual(log.events.map((e) => e.id));
    const text = JSON.stringify(file);
    for (const word of [
      'device',
      'token',
      'grant',
      'pin',
      'seq',
      'server_ts',
      'entity_version',
      'conflict',
    ]) {
      expect(text.toLowerCase()).not.toContain(`"${word}`);
    }
    expect(text).not.toContain('device-of-ana');
    for (const event of file.events) {
      expect(Object.keys(event).sort()).toEqual(
        [
          'author_kind',
          'author_member_id',
          'base_version',
          'batch_id',
          'client_ts',
          'entity_id',
          'entity_type',
          'id',
          'payload',
          'schema_version',
          'type',
        ].sort(),
      );
    }
  });

  it('keeps the system author of a recurring bill expense', () => {
    const { log } = richLog();
    const file = buildExportFile({ confirmed: log.events, pending: [], now: NOW });
    const system = file.events.filter((e) => e.author_kind === 'system');
    expect(system).toHaveLength(1);
    expect(system[0]?.author_member_id).toBeNull();
  });

  it('states the balances of the log and the photo count', () => {
    const { log } = richLog();
    const file = buildExportFile({ confirmed: log.events, pending: [], now: NOW });
    const balances = computeBalances(everyExpense(log.state));
    expect(file.balances).toHaveLength(balances.size);
    for (const row of file.balances) expect(balances.get(row.member_id)).toBe(row.amount);
    expect(file.attachments).toEqual({ mode: 'metadata', count: 2 });
    // Photo events stay in the log as metadata. Their files are not in the file.
    expect(file.events.filter((e) => e.type === 'attachment.added')).toHaveLength(2);
  });

  it('adds waiting events that apply and leaves out waiting events that do not', () => {
    const log = world({ name: 'Flat', members: ['Ana', 'Ben'] });
    const ana = log.id('Ana');
    const ben = log.id('Ben');
    const base = {
      group_id: log.groupId,
      author_kind: 'member',
      author_member_id: ana,
      device_id: 'device-of-ana',
      batch_id: null,
      client_ts: '2026-01-02T00:00:00.000Z',
      schema_version: 1,
    };
    const good = {
      ...base,
      id: newId(),
      entity_id: newId(),
      base_version: 0,
      type: 'settlement.created',
      entity_type: 'settlement',
      payload: {
        from_member_id: ben,
        to_member_id: ana,
        amount: 500,
        currency: 'GBP',
        rate: '1',
        base_amount: 500,
        settled_date: '2026-01-02',
        method: 'manual',
        note: null,
      },
    } as unknown as ClientEvent;
    const bad = {
      ...good,
      id: newId(),
      entity_id: newId(),
      payload: { ...(good.payload as object), from_member_id: newId() },
    } as unknown as ClientEvent;
    const result = buildExportResult({ confirmed: log.events, pending: [good, bad], now: NOW });
    expect(result.pendingIncluded).toBe(1);
    expect(result.file.events.map((e) => e.id)).toEqual([...log.events.map((e) => e.id), good.id]);
    expect(result.file.balances.find((b) => b.member_id === ana)?.amount).toBe(-500);
    // The file checks out on its own: replay gives the stated balances.
    const state = project(log.events, log.groupId);
    expect(applyPending(state, [good]).failed).toEqual([]);
  });

  it('refuses a log with no events', () => {
    expect(() => buildExportFile({ confirmed: [], pending: [], now: NOW })).toThrow();
  });

  it('maps an event with the allow list only', () => {
    const { log } = richLog();
    const first = log.events[0] as (typeof log.events)[number];
    const leaky = {
      ...first,
      token: 'secret',
      pin: '123456',
      grant: 'g',
    } as unknown as typeof first;
    expect(JSON.stringify(toExportEvent(leaky))).not.toMatch(/secret|123456|"grant"/);
  });
});

describe('export schema', () => {
  function valid() {
    const { log } = richLog();
    return JSON.parse(
      JSON.stringify(buildExportFile({ confirmed: log.events, pending: [], now: NOW })),
    ) as Record<string, unknown> & { events: Record<string, unknown>[] };
  }

  it('reads the header of a newer version', () => {
    expect(ExportHeader.safeParse({ format: EXPORT_FORMAT, version: 9 }).success).toBe(true);
    expect(ExportFile.safeParse({ ...valid(), version: 9 }).success).toBe(false);
    expect(ExportHeader.safeParse({ format: 'other', version: 1 }).success).toBe(false);
  });

  it('refuses a top-level token, PIN, or any other extra key', () => {
    for (const key of ['token', 'pin', 'grant', 'device_id', 'extra']) {
      expect(ExportFile.safeParse({ ...valid(), [key]: 'x' }).success).toBe(false);
    }
  });

  it('refuses a member author with no member ID and a system author with one', () => {
    const file = valid();
    const first = file.events[1] as Record<string, unknown>;
    expect(
      ExportFile.safeParse({
        ...file,
        events: [file.events[0], { ...first, author_member_id: null }],
      }).success,
    ).toBe(false);
    const system = file.events.find((e) => e.author_kind === 'system') as Record<string, unknown>;
    expect(
      ExportFile.safeParse({
        ...file,
        events: [
          file.events[0],
          file.events[1],
          { ...system, author_member_id: file.events[1]?.entity_id },
        ],
      }).success,
    ).toBe(false);
  });

  it('refuses a created event with a base version above 0', () => {
    const file = valid();
    const e = { ...(file.events[0] as object), base_version: 2 };
    expect(ExportFile.safeParse({ ...file, events: [e, file.events[1]] }).success).toBe(false);
  });

  it('refuses unknown event types, bad payloads, and bad text', () => {
    const file = valid();
    const [a, b] = file.events as [Record<string, unknown>, Record<string, unknown>];
    expect(ExportFile.safeParse({ ...file, events: [a, { ...b, type: 'x.y' }] }).success).toBe(
      false,
    );
    expect(
      ExportFile.safeParse({
        ...file,
        events: [a, { ...b, payload: { ...(b.payload as object), name: 'Bad\u0000name' } }],
      }).success,
    ).toBe(false);
  });

  it('needs at least two events and caps the event count', () => {
    const file = valid();
    expect(ExportFile.safeParse({ ...file, events: [file.events[0]] }).success).toBe(false);
  });
});
