import { describe, expect, it } from 'vitest';
import { longestFirst, partOf, timesFor, timingsFromReport } from '../src/unit-shards';

interface File {
  path: string;
  seconds: number;
}

const files: File[] = [
  { path: 'api/migrations.test.ts', seconds: 39 },
  { path: 'reader/merge.test.ts', seconds: 19 },
  { path: 'api/security.test.ts', seconds: 18 },
  ...Array.from({ length: 30 }, (_, n) => ({ path: `web/screen-${n}.test.tsx`, seconds: 2 })),
];

const parts = (count: number) =>
  Array.from({ length: count }, (_, i) =>
    partOf(
      files,
      i + 1,
      count,
      (f) => f.path,
      (f) => f.seconds,
    ),
  );
const total = (part: File[]) => part.reduce((sum, f) => sum + f.seconds, 0);

describe('unit test parts by time', () => {
  it('puts every file in exactly one part', () => {
    const all = parts(3).flat();

    expect(all.map((f) => f.path).sort()).toEqual(files.map((f) => f.path).sort());
  });

  it('starts the long files first, so none is left to run alone at the end', () => {
    const order = longestFirst(
      [...files].reverse(),
      (f) => f.path,
      (f) => f.seconds,
    );

    expect(order.slice(0, 3).map((f) => f.path)).toEqual([
      'api/migrations.test.ts',
      'reader/merge.test.ts',
      'api/security.test.ts',
    ]);
  });

  it('keeps the parts within one long file of each other', () => {
    const times = parts(3).map(total);

    expect(Math.max(...times) - Math.min(...times)).toBeLessThanOrEqual(19);
  });

  it('gives the same split whatever order the files come in', () => {
    const reversed = [...files].reverse();
    const split = (input: File[]) =>
      partOf(
        input,
        2,
        3,
        (f) => f.path,
        (f) => f.seconds,
      ).map((f) => f.path);

    expect(split(reversed)).toEqual(split(files));
  });
});

describe('times of the files', () => {
  it('counts a file with no time as the median, and names it', () => {
    const { seconds, missing } = timesFor(['a', 'b', 'c', 'new'], { a: 1, b: 4, c: 9 });

    expect(seconds.get('new')).toBe(4);
    expect(missing).toEqual(['new']);
  });

  it('reads a Vitest JSON report into seconds by path from the root', () => {
    const report = {
      testResults: [
        { name: '/repo/apps/web/test/b.test.tsx', startTime: 1_000, endTime: 3_460 },
        { name: '/repo/apps/api/test/a.test.ts', startTime: 0, endTime: 120 },
      ],
    };

    expect(timingsFromReport(report, '/repo')).toEqual({
      'apps/api/test/a.test.ts': 0.1,
      'apps/web/test/b.test.tsx': 2.5,
    });
  });
});
