import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ItemPosition } from '@balance/receipt-reader';
import {
  ExpenseCreatedPayload,
  MAX_ATTACHMENTS_PER_OWNER,
  MAX_RECEIPT_PICTURES,
} from '@balance/schema';
import { getDb } from '../src/db/schema';
import { attachRows, lineEdited, startSession, type Reading } from '../src/features/scan/compare';
import {
  keptCount,
  planKeptPictures,
  positionBoxes,
  storedPosition,
} from '../src/features/scan/keep-pictures';
import { editLine, reviewFromScan, type ReviewState } from '../src/features/scan/review';
import { buildExpensePayload } from '../src/features/expenses/expense-draft';
import { combineWith } from '../src/features/scan/combine';
import { scanDraftOf, type ScanHandOff } from '../src/features/scan/hand-off';
import {
  keepScanPictures,
  keepSummary,
  saveReceipt,
  scanKeepSummary,
  type SavePictureDeps,
  type SavePictures,
} from '../src/features/scan/save';
import {
  boxInCrop,
  PLACES_CONTEXT,
  peekRect,
  peekSide,
} from '../src/features/receipt-pictures/peek';
import {
  clampView,
  fitView,
  joinedLayout,
  panView,
  zoomView,
} from '../src/features/receipt-pictures/viewer';
import { fakePrepared } from './attachments-support';
import { outboxEvents, seedWithDan } from './expenses-support';
import { resetAll } from './helpers';
import { gbpDraft } from './scan-support';

/*
 * The receipt pictures without a screen (02 Architecture 9.6 and 13.5): the positions of the
 * review lines, the compare rows and their positions, the crop to the items and totals, the
 * stored positions, the save with pictures and its limit, and the geometry of the peek and the
 * viewer.
 */

type Seeded = Awaited<ReturnType<typeof seedWithDan>>;
let g: Seeded;

beforeEach(async () => {
  g = await seedWithDan();
});
afterEach(async () => {
  window.sessionStorage.clear();
  await resetAll();
});

const defaults = () => ({ date: '2025-11-02', payerId: g.ana, currency: 'GBP' });

/** Positions of Tea (two printed rows, with a coupon) and Cake on photo 0 of a 900 x 1800 strip. */
const TEA: ItemPosition = {
  page: 0,
  box: { x0: 0.05, y0: 0.3, x1: 0.95, y1: 0.36 },
  coupon: { x0: 0.05, y0: 0.36, x1: 0.95, y1: 0.38 },
};
const CAKE: ItemPosition = { page: 0, box: { x0: 0.05, y0: 0.4, x1: 0.95, y1: 0.43 } };
const PLACES = {
  items: [TEA, CAKE],
  placements: [{ page: 0, top: 0 }],
  // The totals end at 60% of the strip; the card slip is under it.
  totalsEnd: { page: 0, y: 0.6 },
};

function placedReview(): ReviewState {
  return {
    ...reviewFromScan(gbpDraft(), [], defaults(), {
      checkItems: [],
      checkLines: [],
      notes: [],
      suggestServer: false,
      positions: PLACES.items,
    }),
    title: 'Shop',
  };
}

const strip = () => ({
  image: new Blob(['strip'], { type: 'image/png' }),
  width: 900,
  height: 1800,
});
const pictures = (): SavePictures => ({
  strips: [strip()],
  placements: PLACES.placements,
  totalsEnd: PLACES.totalsEnd,
});

describe('positions of the review lines', () => {
  it('come from the reading, and an edit of the text or the price keeps them', () => {
    const s = placedReview();
    expect(s.lines.map((l) => l.position)).toEqual([TEA, CAKE]);
    expect(s.lines.map((l) => l.scanIndex)).toEqual([0, 1]);
    const key = s.lines[0]?.key as string;
    const edited = editLine(editLine(s, key, { name: 'Green tea' }), key, { price: '5.50' });
    expect(edited.lines[0]?.position).toEqual(TEA);
  });

  it('are absent for a line with no position and for a line added by hand', () => {
    const s = reviewFromScan(gbpDraft(), [], defaults(), {
      checkItems: [],
      checkLines: [],
      notes: [],
      suggestServer: false,
      positions: [null, CAKE],
    });
    expect(s.lines[0]?.position).toBeUndefined();
    expect(reviewFromScan(gbpDraft(), [], defaults()).lines.every((l) => !l.position)).toBe(true);
  });

  it('keep the picture choices: the processed picture on, the whole receipt and originals off', () => {
    const s = placedReview();
    expect([s.keepPicture, s.keepWhole, s.keepOriginals]).toEqual([true, false, false]);
  });
});

describe('the kept part of the receipt', () => {
  const aspects = new Map([[0, 2]]);

  it('keeps only the items to the totals: the payment slip and the header are left out', () => {
    const plan = planKeptPictures({
      placements: PLACES.placements,
      aspects,
      positions: PLACES.items,
      totalsEnd: PLACES.totalsEnd,
      whole: false,
    });
    expect(plan.cropped).toBe(true);
    const [cut] = plan.cuts;
    expect(cut?.y0).toBeLessThan(0.3);
    expect(cut?.y0).toBeGreaterThan(0.28);
    expect(cut?.y1).toBeGreaterThan(0.6);
    expect(cut?.y1).toBeLessThan(0.62);
    expect(plan.tops).toEqual([0]);
  });

  it('keeps the whole receipt when asked, or when no totals were found', () => {
    for (const input of [
      { whole: true, totalsEnd: PLACES.totalsEnd },
      { whole: false, totalsEnd: null },
    ]) {
      const plan = planKeptPictures({
        placements: PLACES.placements,
        aspects,
        positions: PLACES.items,
        ...input,
      });
      expect(plan.cropped).toBe(false);
      expect(plan.cuts).toEqual([{ page: 0, y0: 0, y1: 1, offset: 0, height: 2 }]);
    }
  });

  it('leaves out a strip that holds nothing of the kept part, and joins the rest in its places', () => {
    const plan = planKeptPictures({
      placements: [
        { page: 0, top: 0 },
        { page: 1, top: 1.5 },
        { page: 2, top: 3 },
      ],
      aspects: new Map([
        [0, 2],
        [1, 2],
        [2, 2],
      ]),
      positions: [
        { page: 0, box: { x0: 0, y0: 0.5, x1: 1, y1: 0.55 } },
        { page: 1, box: { x0: 0, y0: 0.5, x1: 1, y1: 0.55 } },
      ],
      // The totals end on photo 1; photo 2 is the card slip only.
      totalsEnd: { page: 1, y: 0.7 },
      whole: false,
    });
    expect(plan.cuts.map((c) => c.page)).toEqual([0, 1]);
    // The two parts are one picture, photo 1's part placed 1.5 widths below photo 0's start; the
    // crop starts 1 width down photo 0.
    expect(plan.pictures).toHaveLength(1);
    expect(plan.tops).toEqual([0]);
    expect(plan.cuts[1]?.offset).toBeCloseTo(1.5 - (1 - 0.012), 3);
  });

  it('stores positions rebased to the kept part, and drops what lies outside it', () => {
    const plan = planKeptPictures({
      placements: PLACES.placements,
      aspects,
      positions: PLACES.items,
      totalsEnd: PLACES.totalsEnd,
      whole: false,
    });
    const tea = storedPosition(TEA, plan);
    expect(tea?.picture).toBe(0);
    const boxes = positionBoxes(tea!);
    const cut = plan.cuts[0]!;
    expect(boxes.box.y0).toBeCloseTo((0.3 - cut.y0) / (cut.y1 - cut.y0), 3);
    expect(boxes.coupon).toBeDefined();
    expect(storedPosition({ page: 3, box: TEA.box }, plan)).toBeNull();
    expect(storedPosition({ page: 0, box: { x0: 0, y0: 0.9, x1: 1, y1: 0.95 } }, plan)).toBeNull();
    expect(storedPosition(null, plan)).toBeNull();
  });

  it('numbers stored positions by kept picture, not by photo, when a photo is left out', () => {
    const plan = planKeptPictures({
      placements: [
        { page: 0, top: 0 },
        { page: 1, top: 25 },
        { page: 2, top: 50 },
      ],
      // Very tall photos: their parts together would be too tall to stay readable as one picture.
      aspects: new Map([
        [0, 25],
        [1, 25],
        [2, 25],
      ]),
      // Photo 0 is the shop header only: the first item is on photo 1.
      positions: [
        { page: 1, box: { x0: 0, y0: 0.5, x1: 1, y1: 0.55 } },
        { page: 2, box: { x0: 0, y0: 0.2, x1: 1, y1: 0.25 } },
      ],
      totalsEnd: { page: 2, y: 0.4 },
      whole: false,
    });
    expect(plan.cuts.map((c) => c.page)).toEqual([1, 2]);
    expect(
      storedPosition({ page: 1, box: { x0: 0, y0: 0.5, x1: 1, y1: 0.55 } }, plan)?.picture,
    ).toBe(0);
    expect(
      storedPosition({ page: 2, box: { x0: 0, y0: 0.2, x1: 1, y1: 0.25 } }, plan)?.picture,
    ).toBe(1);
  });

  it('never plans more pictures than an expense can name, and says how much is left out', () => {
    // Seven very tall strips, end to end: two together would be too tall to stay readable.
    const pages = Array.from({ length: MAX_RECEIPT_PICTURES + 2 }, (_, page) => page);
    const plan = planKeptPictures({
      placements: pages.map((page) => ({ page, top: page * 15 })),
      aspects: new Map(pages.map((page) => [page, 15])),
      positions: [],
      totalsEnd: null,
      whole: true,
    });
    expect(plan.pictures.map((p) => p.parts.map((c) => c.page))).toEqual(
      pages.slice(0, MAX_RECEIPT_PICTURES).map((page) => [page]),
    );
    expect(plan.tops).toHaveLength(MAX_RECEIPT_PICTURES);
    expect(plan).toMatchObject({ strips: pages.length, needed: pages.length });
    // A line on a strip that is not kept has no position.
    const last = { page: pages.length - 1, box: { x0: 0, y0: 0.4, x1: 1, y1: 0.45 } };
    expect(storedPosition(last, plan)).toBeNull();
    expect(storedPosition({ ...last, page: 0 }, plan)?.picture).toBe(0);
  });

  it('joins neighbouring strips in their places, and splits only a receipt too long for one', () => {
    // Thirty strips one width tall, each 0.8 under the one before (a fifth overlaps).
    const pages = Array.from({ length: 30 }, (_, page) => page);
    const input = {
      placements: pages.map((page) => ({ page, top: page * 0.8 })),
      aspects: new Map(pages.map((page) => [page, 1])),
      positions: [],
      totalsEnd: null,
      whole: true,
    };
    const plan = planKeptPictures(input);
    // 24 strips make a picture 19.4 widths tall: 600 px wide at 11,640 px tall, still readable.
    expect(plan.pictures.map((p) => p.parts.map((c) => c.page))).toEqual([
      pages.slice(0, 24),
      pages.slice(24),
    ]);
    expect(plan.pictures.map((p) => p.aspect)).toEqual([19.4, 5].map((a) => expect.closeTo(a, 9)));
    expect(plan).toMatchObject({ strips: 30, needed: 2 });
    expect(plan.cuts).toHaveLength(30);
    expect(plan.tops).toEqual([0, 192_000]);
    // A line keeps its place: on photo 25, halfway down, it is 1.3 widths down picture 1.
    const pos = storedPosition({ page: 25, box: { x0: 0.1, y0: 0.5, x1: 0.9, y1: 0.55 } }, plan);
    expect(pos?.picture).toBe(1);
    expect(pos?.box.y0).toBe(Math.round(((0.8 + 0.5) / 5) * 10_000));
    expect(pos?.box.x0).toBe(1_000);
    // Narrow strips lose no width by joining up to their own size: 400 px strips fit 30 widths.
    const narrow = planKeptPictures({ ...input, widths: new Map(pages.map((p) => [p, 400])) });
    expect(narrow.pictures.map((p) => p.parts.length)).toEqual([30]);
  });

  it('joins the strips of a short receipt into one picture', () => {
    const pages = [0, 1, 2];
    const plan = planKeptPictures({
      placements: pages.map((page) => ({ page, top: page * 0.5 })),
      aspects: new Map(pages.map((page) => [page, 0.6])),
      positions: [],
      totalsEnd: null,
      whole: true,
    });
    expect(plan.pictures.map((p) => p.parts.map((c) => c.page))).toEqual([pages]);
    expect(plan).toMatchObject({ strips: 3, needed: 1 });
  });

  it('keeps the original photos only when they fit the limit of one expense with the receipt', () => {
    expect(keptCount(1, MAX_ATTACHMENTS_PER_OWNER - 1)).toEqual({
      count: MAX_ATTACHMENTS_PER_OWNER,
      originals: MAX_ATTACHMENTS_PER_OWNER - 1,
      fits: true,
    });
    expect(keptCount(1, MAX_ATTACHMENTS_PER_OWNER)).toEqual({ count: 1, originals: 0, fits: true });
  });
});

describe('saving a receipt with its pictures', () => {
  const who = () => ({ groupId: g.groupId, memberId: g.ana });
  const ids = () => [g.ana, g.ben, g.chloe, g.dan];

  async function payload() {
    const event = (await outboxEvents()).find((e) => e.type === 'expense.created');
    return ExpenseCreatedPayload.parse(event?.payload);
  }

  it('keeps the cropped processed picture, names it on the expense, and stores each line position', async () => {
    const cut = vi.fn<NonNullable<SavePictureDeps['cut']>>((image) => Promise.resolve(image));
    const prepare = vi.fn(() => fakePrepared('strip', 900, 650));
    const id = await saveReceipt(
      {
        state: placedReview(),
        ...who(),
        baseCurrency: 'GBP',
        groupMemberIds: ids(),
        rate: null,
        photo: null,
        originals: [new Blob(['original'])],
        pictures: pictures(),
      },
      getDb(),
      { cut, prepare },
    );
    const p = await payload();
    if (p.split.method !== 'item') throw new Error('not a receipt');
    const [picture] = p.split.inputs.receipt_pictures ?? [];
    expect(p.split.inputs.receipt_pictures).toHaveLength(1);
    expect(picture?.top).toBe(0);
    expect(p.split.inputs.items.map((i) => i.position?.picture)).toEqual([0, 0]);
    expect(p.split.inputs.items[0]?.position?.coupon).toBeDefined();
    // Money is the same as with no pictures.
    expect(p.amount).toBe(840);
    // The cut is the items to the totals.
    expect(cut).toHaveBeenCalledTimes(1);
    const range = cut.mock.calls[0]?.[1];
    expect(range?.y1).toBeLessThan(0.62);
    // The picture is stored under the ID the expense names; the original is not kept.
    const rows = await getDb().attachments.toArray();
    expect(rows.map((r) => [r.id, r.owner_id])).toEqual([[picture?.attachment_id, id]]);
    expect(prepare).toHaveBeenCalledTimes(1);
  });

  it('keeps the whole receipt and the originals when asked', async () => {
    const cut = vi.fn<NonNullable<SavePictureDeps['cut']>>((image) => Promise.resolve(image));
    const prepare = vi.fn(() => fakePrepared('x'));
    await saveReceipt(
      {
        state: { ...placedReview(), keepWhole: true, keepOriginals: true },
        ...who(),
        baseCurrency: 'GBP',
        groupMemberIds: ids(),
        rate: null,
        photo: null,
        originals: [new Blob(['a']), new Blob(['b'])],
        pictures: pictures(),
      },
      getDb(),
      { cut, prepare },
    );
    expect(cut.mock.calls[0]?.[1]).toMatchObject({ page: 0, y0: 0, y1: 1 });
    expect(await getDb().attachments.count()).toBe(3);
  });

  /** `count` strips of `aspect` widths, each `step` widths under the one before. */
  const manyStrips = (count: number, aspect: number, step: number): SavePictures => ({
    strips: Array.from({ length: count }, (_, i) => ({
      image: new Blob([`strip ${i}`], { type: 'image/png' }),
      width: 900,
      height: 900 * aspect,
    })),
    placements: Array.from({ length: count }, (_, page) => ({ page, top: page * step })),
    totalsEnd: null,
  });

  it('joins the strips of a very long receipt so all of it is kept, each line in its place', async () => {
    const state = { ...placedReview(), keepWhole: true };
    const many = manyStrips(30, 1, 0.8);
    expect(keepSummary(state, many, 0)).toMatchObject({
      strips: 2,
      needed: 2,
      allStrips: 30,
      keptStrips: 30,
    });
    const join = vi.fn<NonNullable<SavePictureDeps['join']>>(() =>
      Promise.resolve(new Blob(['joined'])),
    );
    const cut = vi.fn<NonNullable<SavePictureDeps['cut']>>((image) => Promise.resolve(image));
    await saveReceipt(
      {
        state,
        ...who(),
        baseCurrency: 'GBP',
        groupMemberIds: ids(),
        rate: null,
        photo: null,
        pictures: many,
      },
      getDb(),
      { cut, join, prepare: () => fakePrepared('x') },
    );
    expect(cut).not.toHaveBeenCalled();
    expect(join.mock.calls.map(([parts]) => parts.length)).toEqual([24, 6]);
    expect(join.mock.calls[0]?.[0][1]).toMatchObject({ image: many.strips[1]?.image, offset: 0.8 });
    const p = await payload();
    if (p.split.method !== 'item') throw new Error('not a receipt');
    expect(p.split.inputs.receipt_pictures?.map((r) => r.top)).toEqual([0, 192_000]);
    // Tea is 0.3 down photo 0, the top of the first picture of 19.4 widths.
    expect(p.split.inputs.items[0]?.position).toMatchObject({
      picture: 0,
      box: { y0: Math.round((0.3 / 19.4) * 10_000) },
    });
    expect(await getDb().attachments.count()).toBe(2);
  });

  it('keeps the first pictures of a receipt too long to fit, and no position past them', async () => {
    const base = { ...placedReview(), keepWhole: true };
    // Cake was read on the last photo, which is not kept.
    let seen = 0;
    const state: ReviewState = {
      ...base,
      lines: base.lines.map((l) => {
        if (l.kind !== 'item') return l;
        seen += 1;
        return seen === 2 ? { ...l, position: { page: 6, box: CAKE.box } } : l;
      }),
    };
    const many = manyStrips(7, 15, 15);
    expect(keepSummary(state, many, 0)).toMatchObject({
      strips: MAX_RECEIPT_PICTURES,
      needed: 7,
      allStrips: 7,
      keptStrips: MAX_RECEIPT_PICTURES,
    });
    await saveReceipt(
      {
        state,
        ...who(),
        baseCurrency: 'GBP',
        groupMemberIds: ids(),
        rate: null,
        photo: null,
        pictures: many,
      },
      getDb(),
      { cut: (b) => Promise.resolve(b), prepare: () => fakePrepared('x') },
    );
    const p = await payload();
    if (p.split.method !== 'item') throw new Error('not a receipt');
    expect(p.split.inputs.receipt_pictures).toHaveLength(MAX_RECEIPT_PICTURES);
    expect(p.split.inputs.items.map((i) => i.position?.picture ?? null)).toEqual([0, null]);
  });

  it('keeps the receipt picture and leaves the originals out when together they pass the limit', async () => {
    const state = { ...placedReview(), keepOriginals: true };
    const originals = Array.from({ length: 5 }, (_, i) => new Blob([`o${i}`]));
    expect(keepSummary(state, pictures(), originals.length)).toMatchObject({
      strips: 1,
      originals: 0,
      originalsLeft: 5,
    });
    await saveReceipt(
      {
        state,
        ...who(),
        baseCurrency: 'GBP',
        groupMemberIds: ids(),
        rate: null,
        photo: null,
        originals,
        pictures: pictures(),
      },
      getDb(),
      { cut: (b) => Promise.resolve(b), prepare: () => fakePrepared('x') },
    );
    const p = await payload();
    expect(p.split.method === 'item' && p.split.inputs.receipt_pictures).toHaveLength(1);
    expect(await getDb().attachments.count()).toBe(1);
  });

  it('keeps no processed picture when the choice is off, and none when the cut fails', async () => {
    for (const [state, cut] of [
      [{ ...placedReview(), keepPicture: false }, (b: Blob) => Promise.resolve(b)],
      [placedReview(), () => Promise.reject(new Error('no canvas'))],
    ] as const) {
      await saveReceipt(
        {
          state,
          ...who(),
          baseCurrency: 'GBP',
          groupMemberIds: ids(),
          rate: null,
          photo: null,
          pictures: pictures(),
        },
        getDb(),
        { cut, prepare: () => fakePrepared('x') },
      );
    }
    const events = (await outboxEvents()).filter((e) => e.type === 'expense.created');
    expect(events).toHaveLength(2);
    for (const e of events) {
      const p = ExpenseCreatedPayload.parse(e.payload);
      expect(p.split.method === 'item' && p.split.inputs.receipt_pictures).toBeFalsy();
      expect(p.split.method === 'item' && p.split.inputs.items.some((i) => i.position)).toBe(false);
    }
    expect(await getDb().attachments.count()).toBe(0);
  });
});

describe('compare rows and positions', () => {
  const reading = (draft = gbpDraft(), places?: typeof PLACES): Reading => ({
    draft,
    warnings: [],
    key: 'k',
    ...(places === undefined ? {} : { places }),
  });
  const SERVER = gbpDraft({
    items: [
      { name: 'Tea', quantity: 2, unit_minor: 250, line_minor: 500 },
      { name: 'Cake', quantity: 1, unit_minor: 250, line_minor: 250 },
    ],
  });

  it('gives the lines their rows as soon as the second reading is in memory', () => {
    const session = startSession(
      { device: reading(gbpDraft(), PLACES), server: reading(SERVER) },
      'a',
    );
    if (session === null) throw new Error('no session');
    const attached = attachRows(placedReview(), session);
    expect(attached.lines.every((l) => l.rowId !== undefined)).toBe(true);
    expect(attached.lines.map((l) => l.position)).toEqual([TEA, CAKE]);
  });

  it('maps the lines of a server review to the positions of the device reading', () => {
    const session = startSession(
      { device: reading(gbpDraft(), PLACES), server: reading(SERVER) },
      'b',
    );
    if (session === null) throw new Error('no session');
    const server = { ...reviewFromScan(SERVER, [], defaults()), source: 'server' as const };
    expect(server.lines.some((l) => l.position)).toBe(false);
    const attached = attachRows(server, session);
    expect(attached.lines.map((l) => l.position)).toEqual([TEA, CAKE]);
  });

  it('knows when a marked line was changed by hand', () => {
    const session = startSession(
      { device: reading(gbpDraft(), PLACES), server: reading(SERVER) },
      'a',
    );
    if (session === null) throw new Error('no session');
    const attached = attachRows(placedReview(), session);
    const cake = attached.lines[1]!;
    expect(lineEdited(session, attached, cake.rowId!)).toBe(false);
    const edited = editLine(attached, cake.key, { price: '2.20' });
    expect(lineEdited(session, edited, cake.rowId!)).toBe(true);
  });
});

describe('peek and viewer geometry', () => {
  it('crops around the line with context above and below, inside the picture', () => {
    const rect = peekRect(TEA.box, TEA.coupon, 900, 1800);
    expect(rect.y).toBeLessThan(0.3 * 1800);
    expect(rect.y + rect.h).toBeGreaterThan(0.38 * 1800);
    expect(rect.x).toBeGreaterThanOrEqual(0);
    expect(rect.x + rect.w).toBeLessThanOrEqual(900);
    const inCrop = boxInCrop(TEA.box, rect, 900, 1800, 2);
    expect(inCrop.x).toBeGreaterThan(0);
    expect(inCrop.y).toBeGreaterThan(0);
    const edge = peekRect({ x0: 0, y0: 0, x1: 1, y1: 0.01 }, undefined, 900, 1800);
    expect(edge.y).toBe(0);
  });

  it('shows the neighbouring lines for one place of an item read in several', () => {
    // A line 1% of the picture high: its place shows a line's height and more above and below.
    const line = { x0: 0.1, y0: 0.5, x1: 0.9, y1: 0.51 };
    const own = peekRect(line, undefined, 900, 1800);
    const place = peekRect(line, undefined, 900, 1800, PLACES_CONTEXT);
    expect(place.h).toBeGreaterThan(own.h);
    expect(0.5 * 1800 - place.y).toBeGreaterThanOrEqual(2 * 0.01 * 1800);
    expect(place.y + place.h - 0.51 * 1800).toBeGreaterThanOrEqual(2 * 0.01 * 1800);
  });

  it('opens above the row when there is room, else below', () => {
    expect(peekSide(400, 450, 800, 200)).toBe('above');
    expect(peekSide(100, 150, 800, 200)).toBe('below');
  });

  it('places strips by the merge offsets, stacks the rest, and keeps zoom and pan inside', () => {
    const picture = { image: new Blob(['x']), width: 900, height: 1800 };
    const layout = joinedLayout(
      [
        { page: 0, picture, aspect: 2 },
        { page: 1, picture, aspect: 2 },
        { page: 2, picture, aspect: 1 },
      ],
      [
        { page: 0, top: 0 },
        { page: 1, top: 1.5 },
      ],
    );
    expect(layout.strips.map((s) => [s.page, s.y])).toEqual([
      [0, 0],
      [1, 1500],
      [2, 3500],
    ]);
    expect(layout.height).toBe(4500);
    const content = { width: 1000, height: 4500 };
    const fit = fitView(content);
    const zoomed = zoomView(fit, content, 4);
    expect(zoomed.w).toBe(250);
    expect(panView(zoomed, content, -10_000, 0).x).toBe(0);
    expect(clampView({ x: 0, y: 0, w: 1, h: 1 }, content).w).toBe(1000 / 8);
    expect(zoomView(fit, content, 0.1)).toEqual(fit);
  });
});

describe('the expense form keeping the photos of a scan', () => {
  const ids = () => [g.ana, g.ben, g.chloe, g.dan];
  /** The form's payload once Ana took every line. */
  const payloadOf = (form: ScanHandOff) => {
    const { split } = form.draft;
    const lines = split.items.lines.map((l) => ({ ...l, assignees: [g.ana] }));
    const draft = { ...form.draft, split: { ...split, items: { ...split.items, lines } } };
    return buildExpensePayload(draft, { currency: 'GBP', groupMemberIds: ids() });
  };

  it('names the kept picture on the payload, each line in its place, and stores it after the save', async () => {
    const review = placedReview();
    const form = scanDraftOf(review, { groupMemberIds: ids() });
    const built = payloadOf(form);
    const photos = { save: pictures(), originals: [new Blob(['original'])] };
    expect(scanKeepSummary(form, review, photos)).toMatchObject({ strips: 1, originals: 0 });
    const prepare = vi.fn(() => fakePrepared('strip', 900, 650));
    const cut = vi.fn<NonNullable<SavePictureDeps['cut']>>((image) => Promise.resolve(image));
    const kept = await keepScanPictures(built, form, review, photos, { cut, prepare });
    const { split } = kept.payload;
    if (split.method !== 'item') throw new Error('not a receipt');
    expect(split.inputs.items.map((i) => i.position?.picture)).toEqual([0, 0]);
    expect(split.inputs.items.every((i) => i.positions === undefined)).toBe(true);
    expect(kept.payload.amount).toBe(built.amount);
    const [picture] = split.inputs.receipt_pictures ?? [];
    await kept.store({ groupId: g.groupId, memberId: g.ana, expenseId: 'e1' }, getDb());
    const rows = await getDb().attachments.toArray();
    expect(rows.map((r) => [r.id, r.owner_id])).toEqual([[picture?.attachment_id, 'e1']]);
  });

  it('stores every place of a combined line, the first as its position', async () => {
    const review = placedReview();
    const base = scanDraftOf(review, { groupMemberIds: ids() });
    const { items } = base.draft.split;
    const [tea, cake] = items.lines;
    if (tea === undefined || cake === undefined) throw new Error('two lines expected');
    const combined = combineWith(items, tea.id, cake.id, 'GBP');
    const split = { ...base.draft.split, items: combined };
    const form = { ...base, draft: { ...base.draft, split } };
    const kept = await keepScanPictures(
      payloadOf(form),
      form,
      review,
      { save: pictures(), originals: [] },
      { cut: (image) => Promise.resolve(image), prepare: () => fakePrepared('strip', 900, 650) },
    );
    if (kept.payload.split.method !== 'item') throw new Error('not a receipt');
    const [line] = kept.payload.split.inputs.items;
    expect(line?.positions?.map((p) => p.picture)).toEqual([0, 0]);
    expect(line?.positions?.[0]).toEqual(line?.position);
    expect(line?.positions?.[1]?.box.y0).toBeGreaterThan(line?.position?.box.y0 ?? 0);
  });

  it('follows the switches on the form', async () => {
    const review = placedReview();
    const base = scanDraftOf(review, { groupMemberIds: ids() });
    const built = payloadOf(base);
    const photos = { save: pictures(), originals: [new Blob(['a'])] };
    const off = { ...base, keep: { keepPicture: false, keepWhole: false, keepOriginals: true } };
    expect(scanKeepSummary(off, review, photos)).toMatchObject({ strips: 0, originals: 1 });
    const kept = await keepScanPictures(built, off, review, photos, {
      prepare: () => fakePrepared('x'),
    });
    expect(kept.payload).toEqual(built);
    await kept.store({ groupId: g.groupId, memberId: g.ana, expenseId: 'e2' }, getDb());
    expect(await getDb().attachments.count()).toBe(1);
  });

  it('keeps the receipt and leaves the originals out when together they pass the limit', async () => {
    const review = placedReview();
    const base = scanDraftOf(review, { groupMemberIds: ids() });
    const built = payloadOf(base);
    const many = {
      save: pictures(),
      originals: Array.from({ length: MAX_ATTACHMENTS_PER_OWNER }, () => new Blob(['o'])),
    };
    const full = { ...base, keep: { ...base.keep, keepOriginals: true } };
    expect(scanKeepSummary(full, review, many)).toMatchObject({
      strips: 1,
      originals: 0,
      originalsLeft: MAX_ATTACHMENTS_PER_OWNER,
    });
    const kept = await keepScanPictures(built, full, review, many, {
      cut: (b) => Promise.resolve(b),
      prepare: () => fakePrepared('x'),
    });
    await kept.store({ groupId: g.groupId, memberId: g.ana, expenseId: 'e3' }, getDb());
    expect(await getDb().attachments.count()).toBe(1);
  });
});
