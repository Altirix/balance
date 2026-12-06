import { describe, expect, it } from 'vitest';
import {
  addStats,
  emptyCaptureStats,
  setStatsFacts,
  shortNumber,
  statsSummary,
} from '../../src/receipt/index';

describe('camera diagnostics summary', () => {
  it('sums up ranges, counts, and facts in a short text', () => {
    let stats = setStatsFacts(emptyCaptureStats, {
      stream: '1920x1080',
      mode: 'sweep',
      torch: false,
    });
    stats = addStats(stats, { sharpness: 0.08, motion: 4.2, fps: null }, ['hold']);
    stats = addStats(stats, { sharpness: 0.12, motion: 12.5, fps: 14.2 }, ['steady']);
    stats = addStats(stats, { sharpness: 0.1, motion: Number.NaN, fps: 15.8 }, ['steady']);
    expect(statsSummary(stats)).toBe(
      [
        'Receipt camera numbers',
        'mode: sweep',
        'stream: 1920x1080',
        'torch: false',
        'fps: 14.2 to 15.8, mean 15 (2)',
        'motion: 4.20 to 12.5, mean 8.35 (2)',
        'sharpness: 0.080 to 0.120, mean 0.100 (3)',
        'counts: steady 2, hold 1',
      ].join('\n'),
    );
  });

  it('is short and has nothing but numbers and names', () => {
    let stats = emptyCaptureStats;
    for (let k = 0; k < 1000; k += 1) stats = addStats(stats, { sharpness: k / 1000 }, ['hold']);
    const text = statsSummary(stats);
    expect(text.split('\n')).toHaveLength(3);
    expect(text.length).toBeLessThan(200);
  });

  it('short numbers', () => {
    expect(shortNumber(3)).toBe('3');
    expect(shortNumber(0.12345)).toBe('0.123');
    expect(shortNumber(123.4)).toBe('123');
  });
});
