import { describe, expect, it } from 'vitest';
import { firstErrorLine, runPool } from '../src/mermaid-check';

describe('runPool', () => {
  it('keeps the input order and never runs more than the limit at once', async () => {
    let running = 0;
    let most = 0;
    const delays = [30, 5, 20, 1, 10, 15, 2];
    const out = await runPool(delays, 3, async (ms) => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, ms));
      running -= 1;
      return ms * 2;
    });
    expect(out).toEqual(delays.map((ms) => ms * 2));
    expect(most).toBe(3);
  });

  it('returns an empty list for no items', async () => {
    expect(await runPool([], 4, () => Promise.resolve(1))).toEqual([]);
  });
});

describe('firstErrorLine', () => {
  it('picks the first line that names an error, else the first line, else a fixed text', () => {
    expect(firstErrorLine('\n  loading\nParse error on line 2\nError: second\n')).toBe(
      'Parse error on line 2',
    );
    expect(firstErrorLine('\n  first\nsecond')).toBe('first');
    expect(firstErrorLine(' \n ')).toBe('mmdc exited with a non-zero status');
  });
});
