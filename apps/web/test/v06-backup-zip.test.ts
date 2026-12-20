import { BACKUP_JSON_NAME, MAX_ATTACHMENT_BYTES, newId } from '@balance/schema';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { backupFileName } from '../src/features/export';
import { readBackupZip } from '../src/features/import';

/*
 * Crafted backup zips (0.6 security review): a zip that declares small sizes, or whose entries
 * share one block of data, must be refused or skipped before it is unpacked.
 */

const CENTRAL_SIGNATURE = 0x02014b50;
const END_SIGNATURE = 0x06054b50;
const CENTRAL_HEADER_BYTES = 46;
const END_RECORD_BYTES = 22;

/** Offsets of the fields of a central directory record and the end record that the tests change. */
const CENTRAL = { compressedSize: 20, originalSize: 24, nameLength: 28, extraLength: 30 };
const END = { countOnDisk: 8, count: 10, size: 12, offset: 16 };

interface Parts {
  readonly view: DataView;
  readonly centralStart: number;
  readonly endStart: number;
}

/** Where the central directory and the end record of a small zip made by fflate are. */
function partsOf(zip: Uint8Array): Parts {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const endStart = zip.length - END_RECORD_BYTES;
  if (view.getUint32(endStart, true) !== END_SIGNATURE) throw new Error('No end record');
  const centralStart = view.getUint32(endStart + END.offset, true);
  return { view, centralStart, endStart };
}

/** Central directory records of a zip, as byte slices, in order. */
function centralRecords(zip: Uint8Array): Uint8Array[] {
  const { view, centralStart, endStart } = partsOf(zip);
  const records: Uint8Array[] = [];
  for (let at = centralStart; at < endStart;) {
    if (view.getUint32(at, true) !== CENTRAL_SIGNATURE) throw new Error('Bad central record');
    const length =
      CENTRAL_HEADER_BYTES +
      view.getUint16(at + CENTRAL.nameLength, true) +
      view.getUint16(at + CENTRAL.extraLength, true);
    records.push(zip.slice(at, at + length));
    at += length;
  }
  return records;
}

/** The same zip with these central records in place of its own. Local data stays as it is. */
function withCentralRecords(zip: Uint8Array, records: readonly Uint8Array[]): Uint8Array {
  const { centralStart } = partsOf(zip);
  const size = records.reduce((sum, r) => sum + r.length, 0);
  const out = new Uint8Array(centralStart + size + END_RECORD_BYTES);
  out.set(zip.subarray(0, centralStart));
  let at = centralStart;
  for (const record of records) {
    out.set(record, at);
    at += record.length;
  }
  const end = new DataView(out.buffer, at, END_RECORD_BYTES);
  end.setUint32(0, END_SIGNATURE, true);
  end.setUint16(END.countOnDisk, records.length, true);
  end.setUint16(END.count, records.length, true);
  end.setUint32(END.size, size, true);
  end.setUint32(END.offset, centralStart, true);
  return out;
}

/** A copy of a central record with another name of the same length. */
function renamed(record: Uint8Array, name: string): Uint8Array {
  const copy = record.slice();
  const view = new DataView(copy.buffer);
  if (view.getUint16(CENTRAL.nameLength, true) !== name.length) throw new Error('Name length');
  copy.set(strToU8(name), CENTRAL_HEADER_BYTES);
  return copy;
}

/** A copy of a central record that declares another unpacked size. */
function declaring(record: Uint8Array, originalSize: number): Uint8Array {
  const copy = record.slice();
  new DataView(copy.buffer).setUint32(CENTRAL.originalSize, originalSize, true);
  return copy;
}

describe('reading a crafted backup zip', () => {
  it('refuses a zip whose photo entries share one block of data (zip bomb)', async () => {
    // One photo-sized block of zeros deflates to a few kilobytes. 300 central records point at
    // it under other photo names, so the zip would unpack to 300 times the photo limit.
    const photo = backupFileName(newId(), 'image/jpeg');
    const zip = zipSync({
      [BACKUP_JSON_NAME]: strToU8('{}'),
      [photo]: [new Uint8Array(MAX_ATTACHMENT_BYTES), { level: 9 }],
    });
    const [json, shared] = centralRecords(zip) as [Uint8Array, Uint8Array];
    const copies = Array.from({ length: 300 }, () =>
      renamed(shared, backupFileName(newId(), 'image/jpeg')),
    );
    const bomb = withCentralRecords(zip, [json, ...copies]);
    expect(bomb.length).toBeLessThan(MAX_ATTACHMENT_BYTES);

    const read = await readBackupZip(bomb);

    expect(read).toEqual({ ok: false, code: 'not-zip' });
  });

  it('skips a stored photo entry that declares a smaller size than it holds', async () => {
    // A stored entry is copied at its length in the zip, whatever size it declares.
    const id = newId();
    const zip = zipSync({
      [BACKUP_JSON_NAME]: strToU8('{}'),
      [backupFileName(id, 'image/webp')]: [new Uint8Array(MAX_ATTACHMENT_BYTES + 1), { level: 0 }],
    });
    const [json, photo] = centralRecords(zip) as [Uint8Array, Uint8Array];
    const lying = withCentralRecords(zip, [json, declaring(photo, 10)]);
    // fflate itself would copy the whole entry.
    const raw = unzipSync(lying, { filter: (entry) => entry.originalSize <= 10 });
    expect(Object.values(raw).some((data) => data.length > MAX_ATTACHMENT_BYTES)).toBe(true);

    const read = await readBackupZip(lying);

    if (!read.ok) throw new Error(read.code);
    expect(read.files.size).toBe(0);
  });

  it('still reads a zip of many photos that fit the limits', async () => {
    const ids = Array.from({ length: 40 }, () => newId());
    const zip = zipSync({
      [BACKUP_JSON_NAME]: strToU8('{}'),
      ...Object.fromEntries(
        ids.map((id, i) => [backupFileName(id, 'image/webp'), new Uint8Array(100).fill(i)]),
      ),
    });

    const read = await readBackupZip(zip);

    if (!read.ok) throw new Error(read.code);
    expect([...read.files.keys()].sort()).toEqual([...ids].sort());
  });
});
