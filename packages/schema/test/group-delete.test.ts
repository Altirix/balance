import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RETENTION_INACTIVE_MONTHS,
  DEFAULT_RETENTION_MAX_DELETES_PER_TICK,
  DEFAULT_RETENTION_WARNING_DAYS,
  DeleteGroupRequest,
  DeleteGroupResponse,
  DeletionPlannedOn,
  GroupResponse,
  groupNameConfirms,
  KeepGroupResponse,
  MAX_GROUP_NAME_LENGTH,
  MAX_RETENTION_MAX_DELETES_PER_TICK,
  MAX_RETENTION_WARNING_DAYS,
  MIN_RETENTION_INACTIVE_MONTHS,
  MIN_RETENTION_WARNING_DAYS,
} from '../src';

describe('groupNameConfirms', () => {
  it('matches the same name, with case, outer and inner spaces folded', () => {
    expect(groupNameConfirms('Flat 12', 'Flat 12')).toBe(true);
    expect(groupNameConfirms('flat 12', 'Flat 12')).toBe(true);
    expect(groupNameConfirms('  Flat   12 ', 'Flat 12')).toBe(true);
  });

  it('compares in NFC, so a composed and a decomposed letter match', () => {
    expect(groupNameConfirms('Caf\u0065\u0301', 'Caf\u00e9')).toBe(true);
  });

  it('rejects another name, a prefix, and an empty value', () => {
    expect(groupNameConfirms('Flat 13', 'Flat 12')).toBe(false);
    expect(groupNameConfirms('Flat 1', 'Flat 12')).toBe(false);
    expect(groupNameConfirms('', '')).toBe(false);
    expect(groupNameConfirms('   ', '   ')).toBe(false);
  });

  it('rejects text with hidden or control characters', () => {
    expect(groupNameConfirms('Flat\u200b 12', 'Flat 12')).toBe(false);
    expect(groupNameConfirms('Flat 12\u0000', 'Flat 12')).toBe(false);
  });
});

describe('delete and keep shapes', () => {
  it('accepts a confirm name up to twice the name limit, and nothing else', () => {
    expect(DeleteGroupRequest.parse({ confirm_name: 'Flat 12' })).toEqual({
      confirm_name: 'Flat 12',
    });
    expect(
      DeleteGroupRequest.safeParse({ confirm_name: 'x'.repeat(MAX_GROUP_NAME_LENGTH * 2) }).success,
    ).toBe(true);
    expect(
      DeleteGroupRequest.safeParse({ confirm_name: 'x'.repeat(MAX_GROUP_NAME_LENGTH * 2 + 1) })
        .success,
    ).toBe(false);
    expect(DeleteGroupRequest.safeParse({}).success).toBe(false);
    expect(DeleteGroupRequest.safeParse({ confirm_name: 'a', extra: 1 }).success).toBe(false);
  });

  it('reads the responses', () => {
    expect(DeleteGroupResponse.parse({ deleted: true })).toEqual({ deleted: true });
    expect(DeleteGroupResponse.safeParse({ deleted: false }).success).toBe(false);
    expect(KeepGroupResponse.parse({ deletion_planned_on: null })).toEqual({
      deletion_planned_on: null,
    });
    expect(DeletionPlannedOn.safeParse('2027-01-05').success).toBe(true);
    expect(DeletionPlannedOn.safeParse('2027-01-05T00:00:00Z').success).toBe(false);
  });

  it('the group response carries the planned date, and older servers may leave it out', () => {
    const base = {
      id: '01a24391-f386-73a2-ab3f-cc1e78789ee8',
      name: 'Flat 3',
      base_currency: 'EUR',
      time_zone: 'Europe/Berlin',
      head_seq: 2,
      pin_set: false,
    };
    expect(GroupResponse.safeParse(base).success).toBe(true);
    expect(GroupResponse.safeParse({ ...base, deletion_planned_on: '2027-01-05' }).success).toBe(
      true,
    );
    expect(GroupResponse.safeParse({ ...base, deletion_planned_on: 'soon' }).success).toBe(false);
  });
});

describe('retention limits (O3)', () => {
  it('defaults lie inside their bounds', () => {
    expect(DEFAULT_RETENTION_INACTIVE_MONTHS).toBe(24);
    expect(DEFAULT_RETENTION_INACTIVE_MONTHS).toBeGreaterThanOrEqual(MIN_RETENTION_INACTIVE_MONTHS);
    expect(DEFAULT_RETENTION_WARNING_DAYS).toBeGreaterThanOrEqual(MIN_RETENTION_WARNING_DAYS);
    expect(DEFAULT_RETENTION_WARNING_DAYS).toBeLessThanOrEqual(MAX_RETENTION_WARNING_DAYS);
    expect(DEFAULT_RETENTION_MAX_DELETES_PER_TICK).toBeLessThanOrEqual(
      MAX_RETENTION_MAX_DELETES_PER_TICK,
    );
  });

  it('the default warning period is shorter than the shortest inactive limit', () => {
    expect(DEFAULT_RETENTION_WARNING_DAYS).toBeLessThan(MIN_RETENTION_INACTIVE_MONTHS * 28);
  });
});
