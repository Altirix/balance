import { describe, expect, it } from 'vitest';
import { flakyMarkdown } from '../src/flaky-reporter';

describe('the flaky test report', () => {
  it('says nothing when no test needed a retry', () => {
    expect(flakyMarkdown([])).toBeNull();
  });

  it('lists each flaky test with its retries and escapes pipes in names', () => {
    const text = flakyMarkdown([
      { project: '@balance/web', file: 'apps/web/test/a.test.ts', name: 'a | b', retries: 1 },
    ]);
    expect(text).toContain('### Flaky tests: 1');
    expect(text).toContain('| @balance/web | `apps/web/test/a.test.ts` | a \\| b | 1 |');
  });
});
