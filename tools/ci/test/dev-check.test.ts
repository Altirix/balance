import { describe, expect, it } from 'vitest';
import { pickTests } from '../src/dev-check';

const test = (file: string, text = '') => ({ file, text });

describe('dev CI test picking', () => {
  it('picks a changed test file', () => {
    const tests = [test('packages/core/test/money.test.ts'), test('packages/core/test/fx.test.ts')];

    const { picked } = pickTests(['packages/core/test/money.test.ts'], tests);

    expect(picked).toEqual(['packages/core/test/money.test.ts']);
  });

  it('picks a test that imports a changed file by a relative path, with or without extension', () => {
    const tests = [
      test('packages/core/test/split/a.test.ts', "import { x } from '../../src/split/even.ts';"),
      test('packages/core/test/split/b.test.ts', "import { y } from '../../src/split/even';"),
      test('packages/core/test/split/c.test.ts', "import { z } from '../../src/split/other';"),
    ];

    const { picked } = pickTests(['packages/core/src/split/even.ts'], tests);

    expect(picked).toEqual([
      'packages/core/test/split/a.test.ts',
      'packages/core/test/split/b.test.ts',
    ]);
  });

  it('does not pick every test that imports a barrel index', () => {
    const tests = [test('packages/core/test/a.test.ts', "import { a } from '../src/index';")];

    const { picked } = pickTests(['packages/core/src/index.ts'], tests);

    expect(picked).toEqual([]);
  });

  it('picks a test whose path carries the changed file name, but not a common name', () => {
    const tests = [
      test('apps/web/test/recurring/recurring.test.tsx'),
      test('apps/web/test/helpers.test.ts'),
      test('apps/web/test/other.test.ts'),
    ];

    const { picked } = pickTests(
      ['apps/web/src/features/recurring.ts', 'apps/web/src/helpers.ts'],
      tests,
    );

    expect(picked).toEqual(['apps/web/test/recurring/recurring.test.tsx']);
  });

  it('stops at the limit and says how many tests it left for pull request CI', () => {
    const tests = ['a', 'b', 'c'].map((n) => test(`t/${n}.test.ts`));

    const result = pickTests(['t/a.test.ts', 't/b.test.ts', 't/c.test.ts'], tests, 2);

    expect(result).toEqual({ picked: ['t/a.test.ts', 't/b.test.ts'], left: 1 });
  });
});
