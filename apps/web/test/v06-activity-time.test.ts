import { describe, expect, it } from 'vitest';
import { formatWhen } from '../src/features/activity/time';
import { clockOf } from '../src/group/format';

/*
 * The clock of an activity entry. Formatters are kept for each time zone, so a feed of thousands
 * of rows does not build one per row: the zone of each call must still be the one it gives.
 */

const AT = '2025-07-01T09:05:00.000Z';

describe('clock time of an activity entry', () => {
  it('reads the time in the zone it is given, call after call', () => {
    expect(clockOf(AT, 'Europe/London')).toBe('10:05');
    expect(clockOf(AT, 'Asia/Tokyo')).toBe('18:05');
    expect(clockOf(AT, 'Europe/London')).toBe('10:05');
    expect(clockOf(AT, 'UTC')).toBe('09:05');
  });

  it('gives no time for a timestamp that does not read', () => {
    expect(clockOf('not a time', 'Europe/London')).toBe('');
  });

  it('writes the 24-hour clock with two digits', () => {
    expect(clockOf('2025-01-01T00:07:00.000Z', 'UTC')).toBe('00:07');
    expect(clockOf('2025-01-01T23:59:00.000Z', 'UTC')).toBe('23:59');
  });

  it('puts the clock of the zone in the time of an entry', () => {
    const now = new Date('2025-07-01T12:00:00.000Z');
    expect(formatWhen(AT, 'Asia/Tokyo', now)).toContain('18:05');
    expect(formatWhen(AT, 'Europe/London', now)).toContain('10:05');
  });
});
