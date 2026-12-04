import { expect, it } from 'vitest';
import { PACKAGE } from '../src/index';

it('exports the package name', () => {
  expect(PACKAGE).toBe('@balance/schema');
});
