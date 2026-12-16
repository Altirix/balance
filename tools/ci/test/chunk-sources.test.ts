import { encode } from '@jridgewell/sourcemap-codec';
import { describe, expect, it } from 'vitest';
import { chunkSources, sourceName } from '../src/chunk-sources';

describe('sourceName', () => {
  it('names packages, including scoped ones under the pnpm store', () => {
    expect(
      sourceName('../../node_modules/.pnpm/react-dom@19.0.0/node_modules/react-dom/cjs/x.js'),
    ).toBe('npm:react-dom');
    expect(sourceName('../../node_modules/@simplewebauthn/browser/dist/index.js')).toBe(
      'npm:@simplewebauthn/browser',
    );
  });

  it('keeps app paths as they are', () => {
    expect(sourceName('packages/schema/src/account.ts')).toBe('packages/schema/src/account.ts');
  });
});

describe('chunkSources', () => {
  it('counts each mapped run up to the next mapping or the line end, largest first', () => {
    const code = 'aaaabbbbbbbcc\ndddd';
    const mappings = encode([
      [
        [0, 0, 0, 0],
        [4, 1, 0, 0],
        [11, 0, 1, 0],
      ],
      [[0]],
    ]);
    expect(chunkSources(code, { sources: ['src/a.ts', 'src/b.ts'], mappings })).toEqual([
      ['src/b.ts', 7],
      ['src/a.ts', 6],
      ['(unmapped)', 4],
    ]);
  });
});
