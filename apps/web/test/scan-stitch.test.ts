// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { SCAN_MAX_PHOTOS } from '../src/features/scan/constants';
import { OcrError } from '../src/features/scan/ocr/device';
import {
  addPhotos,
  emptyPhotoList,
  removePhoto,
  retakePhoto,
  withRead,
  type PhotoList,
  type ScanPhoto,
} from '../src/features/scan/stitch/photos';
import { assembleStitch } from '../src/features/scan/stitch/draft';
import { runStitch, type StitchOutcome } from '../src/features/scan/stitch/run';
import { fakePhoto, fakeReader, WAREHOUSE_PAGES, WAREHOUSE_TRUTH } from './stitch-support';

const GBP = 'GBP';
const files = (order: readonly number[]) => order.map(fakePhoto);

function listOf(order: readonly number[]): PhotoList {
  return addPhotos(emptyPhotoList, files(order), SCAN_MAX_PHOTOS).list;
}

async function stitch(
  list: PhotoList,
  reader = fakeReader(WAREHOUSE_PAGES),
  signal = new AbortController().signal,
  onRead?: (id: string) => void,
): Promise<{ out: StitchOutcome; reader: ReturnType<typeof fakeReader> }> {
  const out = await runStitch(
    { photos: list.photos, currency: GBP, signal, onStage: () => undefined, onRead },
    reader.deps,
  );
  return { out, reader };
}

const PRINTED_ITEMS = WAREHOUSE_TRUTH.totals.itemsSold;
const PRINTED_TOTAL = WAREHOUSE_TRUTH.totals.totalMinor;

describe('the photo list', () => {
  it('keeps the order, stops at the cap, and counts what it dropped', () => {
    const many = Array.from({ length: SCAN_MAX_PHOTOS + 3 }, (_, i) => fakePhoto(i));
    const { list, dropped } = addPhotos(emptyPhotoList, many, SCAN_MAX_PHOTOS);
    expect(list.photos).toHaveLength(SCAN_MAX_PHOTOS);
    expect(dropped).toBe(3);
    expect(list.photos.map((p) => p.file.name).slice(0, 2)).toEqual(['photo-0.jpg', 'photo-1.jpg']);
    expect(addPhotos(list, [fakePhoto(99)], SCAN_MAX_PHOTOS).dropped).toBe(1);
  });

  it('removes a photo and replaces a retaken one in its place with a fresh key', () => {
    const list = listOf([0, 1, 2]);
    const [a, b, c] = list.photos as [ScanPhoto, ScanPhoto, ScanPhoto];
    expect(removePhoto(list, b.id).photos.map((p) => p.id)).toEqual([a.id, c.id]);
    const read = withRead(list, b.id, { kind: 'bad', failure: { kind: 'unknown' } });
    expect(read.photos[1]?.read?.kind).toBe('bad');
    const again = retakePhoto(read, b.id, fakePhoto(7));
    expect(again.photos.map((p) => p.file.name)).toEqual([
      'photo-0.jpg',
      'photo-7.jpg',
      'photo-2.jpg',
    ]);
    expect(again.photos[1]?.id).not.toBe(b.id);
    expect(again.photos[1]?.read).toBeNull();
  });
});

describe('stitching photos of one receipt', () => {
  it('joins seven photos in order into 45 items and the printed total', async () => {
    const { out, reader } = await stitch(listOf([0, 1, 2, 3, 4, 5, 6]));
    expect(out.kind).toBe('done');
    if (out.kind !== 'done') return;
    expect(out.draft.items).toHaveLength(PRINTED_ITEMS);
    expect(out.draft.total_minor).toBe(PRINTED_TOTAL);
    expect(out.merge?.photos).toBe(7);
    expect(out.merge?.unreadable).toEqual([]);
    expect(out.info.suggestServer).toBe(false);
    // One photo at a time, in the order of the list, each read once.
    expect(reader.recognized).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it('gives the same receipt when the photos come in any order', async () => {
    const { out } = await stitch(listOf([4, 0, 6, 2, 5, 1, 3]));
    expect(out.kind).toBe('done');
    if (out.kind !== 'done') return;
    expect(out.draft.items).toHaveLength(PRINTED_ITEMS);
    expect(out.draft.total_minor).toBe(PRINTED_TOTAL);
  });

  it('warns in plain words when two photos do not overlap', async () => {
    // Photos 3 and 4 (indexes 2 and 3) are left out: nothing joins photo 2 to photo 5.
    const { out } = await stitch(listOf([0, 1, 4, 5, 6]));
    expect(out.kind).toBe('done');
    if (out.kind !== 'done') return;
    expect(out.merge?.messages.some((m) => /may not overlap/.test(m))).toBe(true);
    expect(out.draft.items.length).toBeLessThan(PRINTED_ITEMS);
  });

  it('reports a photo that cannot be read and goes on with the others', async () => {
    const reader = fakeReader(WAREHOUSE_PAGES, { fail: { 3: 'timeout' } });
    const { out } = await stitch(listOf([0, 1, 2, 3, 4, 5, 6]), reader);
    expect(reader.recognized).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(out.kind).toBe('done');
    if (out.kind !== 'done') return;
    expect(out.merge?.unreadable).toEqual([{ photo: 4, reason: 'reader_timeout' }]);
    // Photo 4 is reported by its own line, not twice.
    expect(out.merge?.messages.some((m) => /No line was read on photo 4/.test(m))).toBe(false);
    expect(out.draft.items.length).toBeGreaterThan(30);
  });

  it('fails with the reason of the first photo when no photo can be read', async () => {
    const reader = fakeReader(WAREHOUSE_PAGES, { fail: { 0: 'timeout', 1: 'failed' } });
    const { out } = await stitch(listOf([0, 1]), reader);
    expect(out).toEqual({ kind: 'failed', failure: { kind: 'reader_timeout' } });
  });

  it('reads only the photos that have no read yet, and keeps each read as it finishes', async () => {
    const first = await stitch(listOf([0, 1, 2]));
    const seen: string[] = [];
    let list = listOf([0, 1, 2]);
    const reader = fakeReader(WAREHOUSE_PAGES);
    await stitch(list, reader, undefined, (id) => seen.push(id));
    expect(seen).toHaveLength(3);
    expect(first.out.kind).toBe('done');
    // A fourth photo is added after the first three were read.
    for (const id of seen) {
      const read = { kind: 'ok' as const, ocr: { lines: [] }, layout: emptyLayout() };
      list = withRead(list, id, read);
    }
    const second = fakeReader(WAREHOUSE_PAGES);
    list = addPhotos(list, [fakePhoto(3)], SCAN_MAX_PHOTOS).list;
    await stitch(list, second);
    expect(second.recognized).toEqual([3]);
  });

  it('stops on cancel, keeps the photos read so far, and reads no more', async () => {
    const controller = new AbortController();
    const reader = fakeReader(WAREHOUSE_PAGES, { onRecognize: () => controller.abort() });
    const kept: string[] = [];
    const { out } = await stitch(listOf([0, 1, 2, 3]), reader, controller.signal, (id) =>
      kept.push(id),
    );
    expect(out).toEqual({ kind: 'cancelled' });
    expect(reader.recognized).toEqual([0]);
    expect(kept).toEqual([]);
  });

  it('lets the pixels of every photo go, also when the photo fails or is cancelled', async () => {
    const reader = fakeReader(WAREHOUSE_PAGES, { fail: { 1: 'failed' } });
    await stitch(listOf([0, 1, 2]), reader);
    // The pixels are let go once for each photo.
    expect(reader.release.mock.calls.map((c) => c[0])).toEqual(['0', '1', '2']);

    const controller = new AbortController();
    const cancelled = fakeReader(WAREHOUSE_PAGES);
    const decode = cancelled.deps.decode;
    cancelled.deps.decode = async (image) => {
      const out = await decode?.(image);
      controller.abort();
      return out as NonNullable<typeof out>;
    };
    const { out } = await stitch(listOf([0, 1]), cancelled, controller.signal);
    expect(out.kind).toBe('cancelled');
    expect(cancelled.release).toHaveBeenCalledTimes(1);
    expect(cancelled.recognized).toEqual([]);
  });

  it('ends the run when the reader cannot run on this device, with no other reader', async () => {
    for (const code of ['memory', 'load'] as const) {
      const reader = fakeReader(WAREHOUSE_PAGES, { fail: { 2: code } });
      const { out } = await stitch(listOf([0, 1, 2, 3, 4]), reader);
      expect(out).toEqual({ kind: 'failed', failure: { kind: 'reader_unavailable' } });
      expect(reader.recognized).toEqual([0, 1, 2]);
    }
  });

  it('shows the share of the whole photo while it is read', async () => {
    const shares: (number | null)[] = [];
    const reader = fakeReader(WAREHOUSE_PAGES);
    const engine = reader.deps.engine as NonNullable<typeof reader.deps.engine>;
    const recognize = engine.recognize.bind(engine);
    engine.recognize = async (image, options) => {
      options.onReading?.(0.5);
      return recognize(image, options);
    };
    await runStitch(
      {
        photos: listOf([0]).photos,
        currency: GBP,
        signal: new AbortController().signal,
        onStage: (stage, share) => {
          if (stage === 'reading') shares.push(share);
        },
      },
      reader.deps,
    );
    expect(shares).toEqual([0.5]);
  });

  it('does not touch the network when the reader is not on the device and the device is offline', async () => {
    const reader = fakeReader(WAREHOUSE_PAGES);
    const download = vi.fn();
    reader.deps.isCached = () => Promise.resolve(false);
    reader.deps.online = () => false;
    reader.deps.download = download;
    const { out } = await stitch(listOf([0, 1]), reader);
    expect(out).toEqual({ kind: 'failed', failure: { kind: 'reader_offline' } });
    expect(download).not.toHaveBeenCalled();
  });

  it('says why when the reader module does not load, online or offline', async () => {
    for (const [online, kind] of [
      [true, 'reader_download'],
      [false, 'reader_offline'],
    ] as const) {
      const reader = fakeReader(WAREHOUSE_PAGES);
      const failing = { engine: () => Promise.reject(new Error('chunk')) };
      const { engine: _engine, ...rest } = reader.deps;
      void _engine;
      const deps = { ...rest, online: () => online, reader: failing as never };
      const out = await runStitch(
        {
          photos: listOf([0]).photos,
          currency: GBP,
          signal: new AbortController().signal,
          onStage: () => undefined,
        },
        deps,
      );
      expect(out).toEqual({ kind: 'failed', failure: { kind } });
    }
  });

  it('asks for no reader when every photo was read before', async () => {
    let list = listOf([0, 1]);
    const first = fakeReader(WAREHOUSE_PAGES);
    await runStitch(
      {
        photos: list.photos,
        currency: GBP,
        signal: new AbortController().signal,
        onStage: () => undefined,
        onRead: (id, read) => (list = withRead(list, id, read)),
      },
      first.deps,
    );
    const engine = vi.fn();
    const out = await runStitch(
      {
        photos: list.photos,
        currency: GBP,
        signal: new AbortController().signal,
        onStage: () => undefined,
      },
      { reader: { engine } as never },
    );
    expect(out.kind).toBe('done');
    expect(engine).not.toHaveBeenCalled();
  });

  it('puts the engine error codes into failures', async () => {
    for (const [code, kind] of [
      ['timeout', 'reader_timeout'],
      ['memory', 'reader_unavailable'],
      ['load', 'reader_unavailable'],
      ['failed', 'unknown'],
    ] as const) {
      const reader = fakeReader(WAREHOUSE_PAGES, { fail: { 0: code } });
      const { out } = await stitch(listOf([0]), reader);
      expect(out).toEqual({ kind: 'failed', failure: { kind } });
    }
    expect(new OcrError('aborted').code).toBe('aborted');
  });
});

function emptyLayout() {
  return {
    lines: [],
    hasEnd: false,
    codedRows: 0,
    totals: {
      totalMinor: null,
      totalExclMinor: null,
      taxMinor: null,
      paymentMinor: null,
      itemsSold: null,
      savingsMinor: null,
      couponCount: null,
      taxGroups: [],
    },
  };
}

describe('photos of a receipt with no item codes', () => {
  const CAFE = {
    lines: [
      { text: 'Latte 3.50', confidence: 96 },
      { text: 'Croissant 2.75', confidence: 95 },
      { text: 'Club Sandwich 8.95', confidence: 94 },
      { text: 'TOTAL 15.20', confidence: 97 },
    ],
  };

  it('keeps the plain reader for one photo, with no merge notes', async () => {
    const reader = fakeReader([CAFE]);
    const { out } = await stitch(listOf([0]), reader);
    expect(out.kind).toBe('done');
    if (out.kind !== 'done') return;
    expect(out.draft.items.map((i) => i.line_minor)).toEqual([350, 275, 895]);
    expect(out.merge).toEqual({ photos: 1, unreadable: [], messages: [] });
  });

  it('joins several photos in the listed order and says lines may repeat', () => {
    const read = (lines: typeof CAFE.lines) => ({
      read: { kind: 'ok', ocr: { lines }, layout: emptyLayout() } as const,
    });
    const out = assembleStitch([read(CAFE.lines.slice(0, 2)), read(CAFE.lines.slice(2))], GBP);
    expect(out.kind).toBe('done');
    if (out.kind !== 'done') return;
    expect(out.draft.items).toHaveLength(3);
    expect(out.merge?.photos).toBe(2);
    expect(out.merge?.messages).toHaveLength(1);
  });
});
