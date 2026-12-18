import { describe, expect, it } from 'vitest';
import { dataFileKind } from '../src/features/data-file';

const file = (bytes: (number | string)[]) =>
  new File(
    bytes.map((part) => (typeof part === 'string' ? part : new Uint8Array([part]))),
    'picked',
  );

describe('the kind of a picked or dropped file', () => {
  it('takes a zip as a backup', async () => {
    expect(await dataFileKind(file([0x50, 0x4b, 0x03, 0x04, 'rest']))).toBe('backup');
  });

  it('takes a JSON object as a backup, also after a BOM and line breaks', async () => {
    expect(await dataFileKind(file(['{"format":"balance-export"}']))).toBe('backup');
    expect(await dataFileKind(file([0xef, 0xbb, 0xbf, '\r\n  {"format":1}']))).toBe('backup');
  });

  it('sends anything else to the import, a UTF-16 Settle Up export included', async () => {
    expect(await dataFileKind(file(['Date,Description,Category,Cost\n']))).toBe('csv');
    expect(await dataFileKind(file([0xff, 0xfe, 'W\0h\0o\0']))).toBe('csv');
  });
});
