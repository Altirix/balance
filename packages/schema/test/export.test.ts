import { describe, expect, it } from 'vitest';
import {
  EXPORT_FORMAT,
  EXPORT_VERSION,
  ExportEvent,
  ExportFile,
  ExportHeader,
  IMPORT_QUEUE_CHUNK,
  MAX_EXPORT_EVENTS,
  MAX_EXPORT_FILE_BYTES,
  MAX_PUSH_EVENTS,
  newId,
} from '../src';

const GROUP = newId();
const ANA = newId();
const TS = '2026-01-01T10:00:00.000Z';

function event(type: 'group.created' | 'member.added', entity: string, payload: object) {
  return {
    id: newId(),
    entity_id: entity,
    base_version: 0,
    author_kind: 'member',
    author_member_id: ANA,
    batch_id: null,
    client_ts: TS,
    schema_version: 1,
    type,
    entity_type: type === 'group.created' ? 'group' : 'member',
    payload,
  };
}

function file(): Record<string, unknown> {
  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exported_at: TS,
    group: { id: GROUP, name: 'Flat', base_currency: 'GBP', time_zone: 'Europe/London' },
    attachments: { mode: 'metadata', count: 0 },
    balances: [{ member_id: ANA, amount: 0 }],
    events: [
      event('group.created', GROUP, {
        name: 'Flat',
        base_currency: 'GBP',
        time_zone: 'Europe/London',
      }),
      event('member.added', ANA, {
        name: 'Ana',
        periods: [{ join_date: '2026-01-01', leave_date: null }],
        payment_handles: [],
      }),
    ],
  };
}

describe('export file', () => {
  it('reads a valid file', () => {
    expect(ExportFile.safeParse(file()).success).toBe(true);
  });

  it('reads the header alone and refuses another format', () => {
    expect(ExportHeader.safeParse({ ...file(), version: 9 }).success).toBe(true);
    expect(ExportHeader.safeParse({ ...file(), format: 'other' }).success).toBe(false);
    expect(ExportHeader.safeParse({ ...file(), version: 0 }).success).toBe(false);
  });

  it('refuses a newer version', () => {
    expect(ExportFile.safeParse({ ...file(), version: EXPORT_VERSION + 1 }).success).toBe(false);
  });

  it('refuses any extra top-level key, such as a token or PIN', () => {
    for (const key of ['token', 'pin', 'grant', 'device_id']) {
      expect(ExportFile.safeParse({ ...file(), [key]: 'x' }).success).toBe(false);
    }
  });

  it('takes metadata (a JSON file) and files (the JSON of a backup zip), and no other mode', () => {
    for (const mode of ['metadata', 'files']) {
      expect(ExportFile.safeParse({ ...file(), attachments: { mode, count: 0 } }).success).toBe(
        true,
      );
    }
    expect(
      ExportFile.safeParse({ ...file(), attachments: { mode: 'inline', count: 0 } }).success,
    ).toBe(false);
  });

  it('needs at least two events and at most the event limit', () => {
    const f = file();
    expect(
      ExportFile.safeParse({ ...f, events: (f.events as unknown[]).slice(0, 1) }).success,
    ).toBe(false);
    const many = Array.from({ length: MAX_EXPORT_EVENTS + 1 }, () => (f.events as unknown[])[1]);
    expect(ExportFile.safeParse({ ...f, events: many }).success).toBe(false);
  });

  it('keeps the limits in a sensible order', () => {
    expect(MAX_EXPORT_FILE_BYTES).toBeGreaterThan(0);
    expect(IMPORT_QUEUE_CHUNK).toBeGreaterThan(MAX_PUSH_EVENTS);
  });
});

describe('export event', () => {
  const base = event('member.added', ANA, {
    name: 'Ana',
    periods: [{ join_date: '2026-01-01', leave_date: null }],
    payment_handles: [],
  });

  it('needs a member ID for a member author and none for a system author', () => {
    expect(ExportEvent.safeParse(base).success).toBe(true);
    expect(ExportEvent.safeParse({ ...base, author_member_id: null }).success).toBe(false);
    expect(ExportEvent.safeParse({ ...base, author_kind: 'system' }).success).toBe(false);
    expect(
      ExportEvent.safeParse({ ...base, author_kind: 'system', author_member_id: null }).success,
    ).toBe(true);
  });

  it('refuses a create event with a base version', () => {
    const created = event('group.created', GROUP, {
      name: 'Flat',
      base_currency: 'GBP',
      time_zone: 'Europe/London',
    });
    expect(ExportEvent.safeParse(created).success).toBe(true);
    expect(ExportEvent.safeParse({ ...created, base_version: 1 }).success).toBe(false);
  });
});
