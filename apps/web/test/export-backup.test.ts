import { computeBalances } from '@balance/core';
import {
  BACKUP_JSON_NAME,
  ExportFile,
  MAX_ATTACHMENT_BYTES,
  MAX_BACKUP_FILE_BYTES,
  newId,
} from '@balance/schema';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UploadInput } from '../src/api/attachments';
import { ApiError } from '../src/api/client';
import { getDb } from '../src/db/store';
import { asPhotoRow } from '../src/features/attachments/photos';
import { sha256Hex } from '../src/features/attachments/image';
import { backupFileName, buildBackupZip } from '../src/features/export';
import {
  backupIdMap,
  checkBackupFile,
  matchBackupPhotos,
  planNewGroup,
  prepareImport,
  readBackupZip,
  restorePhotos,
  restoreNewGroup,
  type PreparedImport,
} from '../src/features/import';
import { looksLikeZip } from '../src/features/data-file';
import { saveGroup } from '../src/group/local';
import { newGroupToken } from '../src/group/link';
import { t } from '../src/i18n';
import { ImportServer } from './export-server';
import { resetAll, TOKEN } from './helpers';
import { world, type World } from './world';

const NOW = new Date('2026-12-05T10:00:00.000Z');
const DEVICE = 'device-of-importer';

/** Bytes that stand in for a photo file. Made up: no real picture is needed to move a file. */
function fakeFile(seed: number, length = 300): Uint8Array<ArrayBuffer> {
  return Uint8Array.from({ length }, (_, i) => (i * 31 + seed) % 256);
}

interface Photo {
  readonly id: string;
  readonly bytes: Uint8Array;
}

/**
 * A made-up flat with three photos that the group shows (one on a payment), one that was
 * removed, and one on a deleted expense.
 */
async function flatWithPhotos() {
  const log = world({ name: 'Test flat', members: ['Ana', 'Ben'] });
  const ana = log.id('Ana');
  const ben = log.id('Ben');
  const dinner = log.expense({
    title: 'Dinner',
    amount: 4000,
    payers: { [ana]: 4000 },
    shares: { [ana]: 2000, [ben]: 2000 },
  }).last.entity_id;
  const taxi = log.expense({
    title: 'Taxi',
    amount: 1200,
    payers: { [ben]: 1200 },
    shares: { [ana]: 600, [ben]: 600 },
  }).last.entity_id;
  const paid = log.settlement({ from: ben, to: ana, amount: 1000 }).last.entity_id;
  const add = async (
    owner: string,
    seed: number,
    author: string,
    ownerType: 'expense' | 'settlement' = 'expense',
  ): Promise<Photo> => {
    const id = newId();
    const bytes = fakeFile(seed);
    log.add(
      id,
      'attachment.added',
      'attachment',
      {
        owner_type: ownerType,
        owner_id: owner,
        mime: seed % 2 === 0 ? 'image/webp' : 'image/jpeg',
        bytes: bytes.length,
        width: 800,
        height: 600,
        sha256: await sha256Hex(bytes),
      },
      { author },
    );
    return { id, bytes };
  };
  const kept = [
    await add(dinner, 2, ana),
    await add(dinner, 3, ben),
    await add(paid, 4, ben, 'settlement'),
  ];
  const removed = await add(taxi, 5, ana);
  log.add(removed.id, 'attachment.removed', 'attachment', {});
  const gone = log.expense({
    title: 'Gone',
    amount: 500,
    payers: { [ana]: 500 },
    shares: { [ana]: 500 },
  }).last.entity_id;
  await add(gone, 6, ana);
  log.remove('expense', gone);
  return { log, ana, ben, kept };
}

async function saveLog(log: World<string>): Promise<void> {
  await saveGroup({
    groupId: log.groupId,
    token: TOKEN,
    name: 'Test flat',
    baseCurrency: 'GBP',
    events: log.events,
    cursorSeq: log.events.length,
    selectedMemberId: null,
  });
}

/**
 * The files of photos on this device. fake-indexeddb does not keep a Blob under jsdom, so the
 * blob store is read through this map instead of the table.
 */
function keepLocally(photos: readonly Photo[]): void {
  const files = new Map(photos.map((p) => [p.id, p.bytes]));
  const table = getDb().blobs;
  const get = table.get.bind(table);
  vi.spyOn(table, 'get').mockImplementation((async (id: string) => {
    const bytes = files.get(id);
    if (bytes === undefined) return get(id);
    return {
      attachment_id: id,
      group_id: 'any',
      state: 'uploaded',
      blob: new Blob([bytes as Uint8Array<ArrayBuffer>]),
    };
  }) as never);
}

/** A backup zip of a flat whose photo files are all on this device. */
async function backupOf(log: World<string>, kept: readonly Photo[]) {
  await saveLog(log);
  keepLocally(kept);
  const backup = await buildBackupZip(log.groupId, { now: NOW });
  vi.restoreAllMocks();
  return backup;
}

function prepared(text: string): PreparedImport {
  const result = prepareImport(text, DEVICE);
  if (!result.ok) throw new Error(`refused: ${result.code}`);
  return result;
}

beforeEach(resetAll);
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('backup zip export', () => {
  it('holds the JSON with mode files and the file of every photo the group shows', async () => {
    const { log, kept } = await flatWithPhotos();
    await saveLog(log);
    const [first, second, third] = kept as [Photo, Photo, Photo];
    keepLocally([first]);
    // The other two are only on the server.
    const download = vi.fn(async (_g: string, id: string) => {
      const photo = [second, third].find((p) => p.id === id);
      if (photo === undefined) throw new ApiError('http', 404, 'not_found');
      return new Blob([photo.bytes as Uint8Array<ArrayBuffer>]);
    });
    const progress: string[] = [];
    const backup = await buildBackupZip(log.groupId, {
      download,
      now: NOW,
      onProgress: (done, total) => progress.push(`${done}/${total}`),
    });
    expect(backup).toMatchObject({ photos: 3, missing: 0 });
    expect(progress).toEqual(['1/3', '2/3', '3/3']);
    expect(download).toHaveBeenCalledTimes(2);
    expect(looksLikeZip(backup.bytes)).toBe(true);

    const entries = unzipSync(backup.bytes);
    const file = ExportFile.parse(JSON.parse(strFromU8(entries[BACKUP_JSON_NAME]!)));
    expect(file.attachments).toEqual({ mode: 'files', count: 5 });
    const names = Object.keys(entries).filter((n) => n !== BACKUP_JSON_NAME);
    expect(names.sort()).toEqual(
      [
        backupFileName(first.id, 'image/webp'),
        backupFileName(second.id, 'image/jpeg'),
        backupFileName(third.id, 'image/webp'),
      ].sort(),
    );
    expect(entries[backupFileName(second.id, 'image/jpeg')]).toEqual(second.bytes);
  });

  it('leaves out a photo whose file it cannot get, or whose bytes do not match', async () => {
    const { log, kept } = await flatWithPhotos();
    await saveLog(log);
    const [first, second] = kept as [Photo, Photo];
    // A local copy that was changed: the hash no longer matches the event.
    keepLocally([{ id: first.id, bytes: fakeFile(99) }]);
    const download = vi.fn(async (_g: string, id: string) => {
      if (id === second.id) throw new TypeError('offline');
      throw new ApiError('http', 404, 'not_found');
    });
    const backup = await buildBackupZip(log.groupId, { download, now: NOW });
    expect(backup).toMatchObject({ photos: 0, missing: 3 });
    expect(Object.keys(unzipSync(backup.bytes))).toEqual([BACKUP_JSON_NAME]);
  });
});

describe('reading a backup zip', () => {
  it('refuses a file that is not a zip, or a zip with no balance.json', async () => {
    expect(await readBackupZip(strToU8('{"format":"balance-export"}'))).toEqual({
      ok: false,
      code: 'not-zip',
    });
    const broken = zipSync({ [BACKUP_JSON_NAME]: strToU8('{}') }).slice(0, 40);
    expect(await readBackupZip(broken)).toEqual({ ok: false, code: 'not-zip' });
    const other = zipSync({ 'notes.txt': strToU8('hello') });
    expect(await readBackupZip(other)).toEqual({ ok: false, code: 'not-export' });
  });

  it('refuses a zip over the size limit before it reads it', async () => {
    const big = new File([zipSync({ [BACKUP_JSON_NAME]: strToU8('{}') })], 'big.zip');
    Object.defineProperty(big, 'size', { value: MAX_BACKUP_FILE_BYTES + 1 });
    const read = vi.spyOn(big, 'arrayBuffer');
    const error = t.exportData.import.errors.tooLarge(MAX_BACKUP_FILE_BYTES / 1024 / 1024);
    expect(await checkBackupFile(big)).toEqual({ error });
    expect(read).not.toHaveBeenCalled();
  });

  it('reads only balance.json and photo files within their limits', async () => {
    const id = newId();
    const zip = zipSync({
      [BACKUP_JSON_NAME]: strToU8('{"a":1}'),
      [backupFileName(id, 'image/webp')]: fakeFile(1),
      'files/../../evil.webp': fakeFile(2),
      'files/not-an-id.webp': fakeFile(3),
      [`files/${newId()}.exe`]: fakeFile(4),
      [backupFileName(newId(), 'image/jpeg')]: [
        new Uint8Array(MAX_ATTACHMENT_BYTES + 1),
        { level: 9 },
      ],
    });
    const read = await readBackupZip(zip);
    if (!read.ok) throw new Error(read.code);
    expect(read.jsonText).toBe('{"a":1}');
    expect([...read.files.keys()]).toEqual([id]);
  });

  it('matches files by size and hash, and counts the rest as missing', async () => {
    const { log, kept } = await flatWithPhotos();
    const [first, second, third] = kept as [Photo, Photo, Photo];
    const backup = await backupOf(log, kept);
    const read = await readBackupZip(backup.bytes);
    if (!read.ok) throw new Error(read.code);
    const p = prepared(read.jsonText);
    expect(p.photos.map((photo) => photo.id)).toEqual(kept.map((photo) => photo.id));
    expect(p.preview.photoCount).toBe(3);

    const files = new Map(read.files);
    files.set(second.id, fakeFile(77));
    files.delete(third.id);
    const matched = await matchBackupPhotos(p.photos, files);
    expect(matched.missing).toBe(2);
    expect([...matched.blobs.keys()]).toEqual([first.id]);
  });
});

describe('restore from a backup zip', () => {
  it('replays the history, then uploads every photo with new IDs and sends its event', async () => {
    const { log, ana, ben, kept } = await flatWithPhotos();
    const backup = await backupOf(log, kept);
    await resetAll();

    const read = await readBackupZip(backup.bytes);
    if (!read.ok) throw new Error(read.code);
    const p = prepared(read.jsonText);
    const { blobs } = await matchBackupPhotos(p.photos, read.files);
    const plan = planNewGroup(p, newId());
    const server = new ImportServer();
    vi.stubGlobal('fetch', server.fetch);
    await restoreNewGroup(plan, newGroupToken());

    const uploads: UploadInput[] = [];
    const upload = vi.fn(async (input: UploadInput) => {
      uploads.push(input);
    });
    const progress: string[] = [];
    const tally = await restorePhotos(
      plan,
      blobs,
      (done, total) => progress.push(`${done}/${total}`),
      { upload },
    );
    expect(tally).toEqual({ restored: 3, refused: 0, noRoom: 0, waiting: 0 });
    expect(progress.at(-1)).toBe('3/3');

    // Each file went up under the new group and a new ID, with the hash of the old event.
    const oldIds = new Set(kept.map((photo) => photo.id));
    expect(uploads.map((u) => u.groupId)).toEqual(Array(3).fill(plan.groupId));
    for (const [i, u] of uploads.entries()) {
      expect(oldIds.has(u.attachmentId)).toBe(false);
      expect(u.attachmentId).toBe(plan.photos[i]?.id);
      expect(u.sha256).toBe(await sha256Hex((kept[i] as Photo).bytes));
    }

    // The server holds the photos on the new expenses and payment, by their first authors.
    const remote = server.groups.get(plan.groupId)!;
    const shown = Object.values(remote.state.attachments).filter((a) => !a.removed);
    expect(shown.map((a) => a.id)).toEqual(plan.photos.map((photo) => photo.id));
    const added = remote.log.filter((e) => e.type === 'attachment.added');
    expect(added.map((e) => e.author_member_id)).toEqual(
      [ana, ben, ben].map(backupIdMap(p, plan.groupId)),
    );
    for (const photo of shown) {
      const owners =
        photo.data.owner_type === 'expense' ? remote.state.expenses : remote.state.settlements;
      expect(owners[photo.data.owner_id]?.deleted).toBe(false);
    }
    // The balances are the ones of the old group.
    const source = computeBalances(log.state);
    for (const [oldId, amount] of source) {
      expect(computeBalances(remote.state).get(backupIdMap(p, plan.groupId)(oldId))).toBe(amount);
    }

    // A retry with the same plan stores and sends nothing twice.
    const again = await restorePhotos(plan, blobs, () => {}, { upload });
    expect(again).toEqual({ restored: 3, refused: 0, noRoom: 0, waiting: 0 });
    expect(upload).toHaveBeenCalledTimes(3);
    expect(remote.log.filter((e) => e.type === 'attachment.added')).toHaveLength(3);
  });

  it('waits out rate limits until every photo is up', async () => {
    const { log, kept } = await flatWithPhotos();
    const backup = await backupOf(log, kept);
    await resetAll();
    const read = await readBackupZip(backup.bytes);
    if (!read.ok) throw new Error(read.code);
    const p = prepared(read.jsonText);
    const { blobs } = await matchBackupPhotos(p.photos, read.files);
    const plan = planNewGroup(p, newId());
    const server = new ImportServer();
    vi.stubGlobal('fetch', server.fetch);
    await restoreNewGroup(plan, newGroupToken());

    // A server that takes one file a minute: every other try in the minute is refused with 429.
    let clock = Date.now();
    let freeAt = clock;
    const upload = vi.fn(async () => {
      if (clock < freeAt) {
        throw new ApiError('http', 429, 'rate_limited', Math.ceil((freeAt - clock) / 1000));
      }
      freeAt = clock + 60_000;
    });
    const wait = async (ms: number) => {
      clock += ms;
    };
    const tally = await restorePhotos(plan, blobs, () => {}, {
      upload,
      wait,
      now: () => clock,
    });
    expect(tally).toEqual({ restored: 3, refused: 0, noRoom: 0, waiting: 0 });
    const added = server.groups.get(plan.groupId)!.log.filter((e) => e.type === 'attachment.added');
    expect(added).toHaveLength(3);
  });

  it('keeps a photo queued when the upload cannot go out now, and counts a refused one', async () => {
    const { log, kept } = await flatWithPhotos();
    const backup = await backupOf(log, kept);
    await resetAll();
    const read = await readBackupZip(backup.bytes);
    if (!read.ok) throw new Error(read.code);
    const p = prepared(read.jsonText);
    const { blobs } = await matchBackupPhotos(p.photos, read.files);
    const plan = planNewGroup(p, newId());
    vi.stubGlobal('fetch', new ImportServer().fetch);
    await restoreNewGroup(plan, newGroupToken());

    const [first, second] = plan.photos;
    const upload = vi.fn(async (input: UploadInput) => {
      if (input.attachmentId === first?.id) return;
      if (input.attachmentId === second?.id) throw new ApiError('http', 422, 'attachment_invalid');
      throw new ApiError('network', 0, 'network');
    });
    const tally = await restorePhotos(plan, blobs, () => {}, { upload });
    expect(tally).toEqual({ restored: 1, refused: 1, noRoom: 0, waiting: 1 });
    const rows = await getDb().attachments.bulkGet(plan.photos.map((photo) => photo.id));
    expect(rows.map((row) => asPhotoRow(row)?.state)).toEqual(['uploaded', 'failed', 'queued']);
  });

  it('counts photos that wait for room in the group apart from refused ones', async () => {
    const { log, kept } = await flatWithPhotos();
    const backup = await backupOf(log, kept);
    await resetAll();
    const read = await readBackupZip(backup.bytes);
    if (!read.ok) throw new Error(read.code);
    const p = prepared(read.jsonText);
    const { blobs } = await matchBackupPhotos(p.photos, read.files);
    const plan = planNewGroup(p, newId());
    vi.stubGlobal('fetch', new ImportServer().fetch);
    await restoreNewGroup(plan, newGroupToken());

    // The group fills up after the first file.
    const [first] = plan.photos;
    const upload = vi.fn(async (input: UploadInput) => {
      if (input.attachmentId === first?.id) return;
      throw new ApiError('http', 413, 'quota_exceeded');
    });
    const tally = await restorePhotos(plan, blobs, () => {}, { upload });

    expect(tally).toEqual({ restored: 1, refused: 0, noRoom: 2, waiting: 0 });
  });
});
