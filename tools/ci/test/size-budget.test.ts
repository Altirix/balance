import { describe, expect, it } from 'vitest';
import { readings } from '../src/bundle-size.js';
import { annotation, judge, summaryTable } from '../src/size-budget.js';

const limit = { name: 'Start page script', limitBytes: 200_000 };

describe('two-tier size budget', () => {
  it('passes quietly below the warning share', () => {
    const judged = judge({ ...limit, bytes: 179_000 }, 0.9);

    expect(judged.level).toBe('ok');
    expect(annotation(judged, 0.9, 'fix')).toBeNull();
  });

  it('warns from the warning share up to the limit, without failing', () => {
    const atShare = judge({ ...limit, bytes: 180_000 }, 0.9);
    const atLimit = judge({ ...limit, bytes: 200_000 }, 0.9);

    expect([atShare.level, atLimit.level]).toEqual(['warn', 'warn']);
  });

  it('fails once a size passes its limit', () => {
    expect(judge({ ...limit, bytes: 200_001 }, 0.9).level).toBe('over');
  });

  it('flags a warning on the run with the headroom left', () => {
    const line = annotation(judge({ ...limit, bytes: 190_000 }, 0.9), 0.9, 'fix');

    expect(line).toBe(
      '::warning title=Size budget::Start page script is 190.0 kB, 95% of its 200.0 kB limit ' +
        '(warning from 90%, 10.0 kB left). Plan a slim-down before it fails.',
    );
  });

  it('flags a size over the limit as an error that says how to fix it', () => {
    const line = annotation(judge({ ...limit, bytes: 210_000 }, 0.9), 0.9, 'Slim it down.');

    expect(line).toBe(
      '::error title=Size budget::Start page script is 210.0 kB, over its 200.0 kB limit. ' +
        'Slim it down.',
    );
  });

  it('lists every budget with its state in the job summary', () => {
    const table = summaryTable([judge({ ...limit, bytes: 190_000 }, 0.9)], 0.9);

    expect(table).toContain('| Start page script | 190.0 kB | 200.0 kB | 95% | WARN |');
  });
});

describe('size-limit output', () => {
  it('reads each entry as a size and its limit', () => {
    const json = JSON.stringify([
      { name: 'Styles', passed: true, size: 13_930, sizeLimit: 16_000 },
    ]);

    expect(readings(json)).toEqual([{ name: 'Styles', bytes: 13_930, limitBytes: 16_000 }]);
  });

  it('refuses an entry without a limit, so no budget goes unchecked', () => {
    const json = JSON.stringify([{ name: 'Styles', passed: true, size: 13_930 }]);

    expect(() => readings(json)).toThrow('No limit for "Styles"');
  });
});
