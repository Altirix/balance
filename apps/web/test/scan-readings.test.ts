import { describe, expect, it } from 'vitest';
import { SCAN_READINGS } from '../src/features/scan/constants';
import { readingCount } from '../src/features/scan/readings';

describe('how many readings of each photo', () => {
  it('reads twice on a device with room', () => {
    expect(SCAN_READINGS).toBe(2);
    expect(readingCount({ hardwareConcurrency: 8, deviceMemory: 8 })).toBe(2);
    expect(readingCount({ hardwareConcurrency: 6 })).toBe(2);
  });

  it('reads once with 4 cores or fewer', () => {
    expect(readingCount({ hardwareConcurrency: 4, deviceMemory: 8 })).toBe(1);
    expect(readingCount({ hardwareConcurrency: 2 })).toBe(1);
    expect(readingCount({ hardwareConcurrency: 5 })).toBe(2);
  });

  it('reads once with 4 GB of memory or less', () => {
    expect(readingCount({ hardwareConcurrency: 8, deviceMemory: 4 })).toBe(1);
    expect(readingCount({ deviceMemory: 0.5 })).toBe(1);
    expect(readingCount({ deviceMemory: 8 })).toBe(2);
  });

  it('counts a fact the browser does not give for nothing, and never gives less than one', () => {
    expect(readingCount({})).toBe(2);
    expect(readingCount({}, 3)).toBe(3);
    expect(readingCount({ hardwareConcurrency: 2 }, 3)).toBe(1);
    expect(readingCount({}, 0)).toBe(1);
  });
});
