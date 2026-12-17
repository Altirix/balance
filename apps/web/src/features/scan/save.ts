import { ReceiptError, buildReceiptExpense, type ReceiptScanInput } from '@balance/core';
import { type PagePoint, type ItemPosition, type StripPlacement } from '@balance/receipt-reader';
import { CategoryId, ExpenseCreatedPayload, MemberId, newId } from '@balance/schema';
import { getDb, type BalanceDb } from '../../db/schema';
import { t } from '../../i18n';
import { prepareImage, type PreparedImage } from '../attachments/image';
import { addPhoto } from '../attachments/photos';
import { kickUploads } from '../attachments/queue';
import { saveLastCurrency } from '../currency/last';
import { addExpense } from '../expenses/actions';
import type { ReadyRate } from '../expenses/rate-draft';
import { partsOf } from './combine';
import { clearReviewDraft } from './draft-slot';
import type { KeepChoices, ScanHandOff } from './hand-off';
import { cutStrip, joinStrips } from './keep-pictures-canvas';
import { keptCount, planKeptPictures, storedPosition, type KeepPlan } from './keep-pictures';
import { evaluateReview, reviewDraft, type ReviewEvaluation, type ReviewState } from './review';

/** Why a receipt was not saved. `invalid`: the review is not ready. `receipt`: core refused it. */
export class ScanSaveError extends Error {
  readonly reason: 'invalid' | 'rate' | 'receipt' | 'queue';

  constructor(reason: ScanSaveError['reason'], message: string) {
    super(message);
    this.name = 'ScanSaveError';
    this.reason = reason;
  }
}

/** What a save needs from the screen. */
export interface SaveReceiptInput {
  state: ReviewState;
  groupId: string;
  memberId: string;
  baseCurrency: string;
  groupMemberIds: readonly string[];
  /** The rate of a foreign receipt. Null for the group currency, or while no rate is ready. */
  rate: ReadyRate | null;
  /**
   * The picked photo, when there is one. Kept (uploaded through the queue) only when "Keep the
   * original photos" is on. `originals` takes its place when given.
   */
  photo: Blob | null;
  /** The original photos in memory, in list order. Kept only when "Keep the original photos" is on. */
  originals?: readonly Blob[];
  /** The processed strips of a device reading of these photos, for "Keep the photos with the expense". */
  pictures?: SavePictures | null;
}

/** One processed strip: the picture the reader read (in memory only). */
interface SaveStrip {
  image: Blob;
  width: number;
  height: number;
}

/** The processed strips of the device reading and where they sit. */
export interface SavePictures {
  /** By photo index of the list: the processed strip, or null. */
  strips: readonly (SaveStrip | null)[];
  placements: readonly StripPlacement[];
  totalsEnd: PagePoint | null;
}

/** What a save will keep with the expense, for the review to say before the save. */
export interface KeepSummary {
  /** Kept processed pictures. */
  strips: number;
  /** Pictures the whole kept part of the receipt needs. Above `strips` when some is left out. */
  needed: number;
  /** Strips of the receipt that hold some of the kept part, every one counted. */
  allStrips: number;
  /** Of `allStrips`, the strips that are on a kept picture. */
  keptStrips: number;
  /** Kept original photos. */
  originals: number;
  /** Original photos asked for but left out: with the receipt they pass the limit of one expense. */
  originalsLeft: number;
  /** True when the kept pictures are cut to the items and totals. */
  cropped: boolean;
}

/** A kept processed picture, prepared, with the attachment ID the expense names. */
interface KeptStrip {
  id: string;
  image: PreparedImage;
}

/** Seams of the picture work, for tests. */
export interface SavePictureDeps {
  cut?: typeof cutStrip;
  join?: typeof joinStrips;
  prepare?: (file: Blob) => Promise<PreparedImage>;
}

/** Where each item line of a save was read, by its ID and index: one entry per place. */
type PlacesOf = (itemId: string, index: number) => readonly (ItemPosition | null)[];

/** Where the review read each of its item lines, in order. */
const reviewPositions = (state: ReviewState) =>
  state.lines.filter((l) => l.kind === 'item').map((l) => l.position ?? null);

/** The plan of the kept processed pictures, or null when none is kept. */
function keepPlanOf(
  choices: KeepChoices,
  positions: readonly (ItemPosition | null)[],
  pictures: SavePictures | null,
): KeepPlan | null {
  if (!choices.keepPicture || pictures === null) return null;
  const aspects = new Map<number, number>();
  const widths = new Map<number, number>();
  pictures.strips.forEach((strip, page) => {
    if (strip === null || strip.width <= 0) return;
    aspects.set(page, strip.height / strip.width);
    widths.set(page, strip.width);
  });
  const placements = pictures.placements.filter((p) => aspects.has(p.page));
  if (placements.length === 0) return null;
  return planKeptPictures({
    placements,
    aspects,
    widths,
    positions,
    totalsEnd: pictures.totalsEnd,
    whole: choices.keepWhole,
  });
}

/** What the save keeps with these choices. */
export function keepSummary(
  state: ReviewState,
  pictures: SavePictures | null,
  originals: number,
): KeepSummary {
  return summaryOf(keepPlanOf(state, reviewPositions(state), pictures), state, originals);
}

function summaryOf(plan: KeepPlan | null, choices: KeepChoices, originals: number): KeepSummary {
  const strips = plan?.pictures.length ?? 0;
  const asked = choices.keepOriginals ? originals : 0;
  const kept = keptCount(strips, asked).originals;
  return {
    strips,
    needed: plan?.needed ?? 0,
    allStrips: plan?.strips ?? 0,
    keptStrips: plan?.cuts.length ?? 0,
    originals: kept,
    originalsLeft: asked - kept,
    cropped: plan?.cropped ?? false,
  };
}

/**
 * The payload with the positions of its lines and its receipt pictures. `placesOf` says where
 * each item line was read: one place, or one for each part of a combined line. A line with
 * several kept places stores all of them. Positions never change money: the payload is checked
 * again.
 */
function withPictures(
  payload: ExpenseCreatedPayload,
  placesOf: PlacesOf,
  plan: KeepPlan,
  strips: readonly KeptStrip[],
): ExpenseCreatedPayload {
  const split = payload.split;
  if (split.method !== 'item') return payload;
  const items = split.inputs.items.map((item, i) => {
    const places = placesOf(item.item_id, i).flatMap((place) => {
      const stored = storedPosition(place, plan);
      return stored === null ? [] : [stored];
    });
    const [position] = places;
    if (position === undefined) return item;
    return places.length === 1 ? { ...item, position } : { ...item, position, positions: places };
  });
  const candidate = {
    ...payload,
    split: {
      ...split,
      inputs: {
        ...split.inputs,
        items,
        receipt_pictures: strips.map(({ id }, k) => ({
          attachment_id: id,
          top: plan.tops[k] ?? 0,
        })),
      },
    },
  };
  const parsed = ExpenseCreatedPayload.safeParse(candidate);
  return parsed.success ? parsed.data : payload;
}

/** The kept processed pictures, cut and prepared, one for each of the plan. Null when one cannot be made. */
async function preparedStrips(
  plan: KeepPlan,
  pictures: SavePictures,
  deps: SavePictureDeps,
): Promise<PreparedImage[] | null> {
  const out: PreparedImage[] = [];
  try {
    for (const picture of plan.pictures) {
      const parts = picture.parts.map((cut) => ({ cut, strip: pictures.strips[cut.page] }));
      if (parts.some((p) => p.strip === null || p.strip === undefined)) return null;
      const [only] = parts;
      const made =
        parts.length === 1 && only !== undefined
          ? await (deps.cut ?? cutStrip)((only.strip as SaveStrip).image, only.cut)
          : await (deps.join ?? joinStrips)(
              parts.map(({ cut, strip }) => ({
                image: (strip as SaveStrip).image,
                y0: cut.y0,
                y1: cut.y1,
                offset: cut.offset,
                height: cut.height,
              })),
              picture.aspect,
            );
      out.push(await (deps.prepare ?? ((f) => prepareImage(f, { picture: true })))(made));
    }
  } catch {
    return null;
  }
  return out;
}

/** Core's `expense.created` payload of the receipt. Throws `ScanSaveError` on a receipt error. */
function expensePayloadOf(
  input: SaveReceiptInput,
  scan: ReceiptScanInput,
  payers: ReviewEvaluation['payers'],
  rate: ReadyRate | null,
): ExpenseCreatedPayload {
  const { state } = input;
  try {
    return buildReceiptExpense(reviewDraft(scan, state), {
      title: state.title.trim(),
      expenseDate: state.date,
      categoryId: CategoryId.parse(state.categoryId),
      payers:
        payers === null
          ? MemberId.parse(state.payerId)
          : (payers.lines ?? []).map((p) => ({
              member_id: MemberId.parse(p.member_id),
              amount: p.amount,
            })),
      baseCurrency: input.baseCurrency,
      ...(rate === null
        ? {}
        : { rate: { rate: rate.rate, source: rate.source, rateDate: rate.rateDate } }),
      labels: {
        unnamedItem: t.scan.rowLabels.unnamedItem,
        discount: t.common.discount,
        tax: t.common.tax,
        service: t.common.serviceCharge,
        tip: t.common.tip,
      },
      newItemId: newId,
    });
  } catch (error) {
    if (error instanceof ReceiptError) throw new ScanSaveError('receipt', error.code);
    throw error;
  }
}

/**
 * Stores the kept photos on the saved expense: the processed pictures first, with the IDs the
 * expense names, in receipt order, then the originals. The expense is saved already, so a photo
 * that cannot be stored is left out. Returns how many were added.
 */
async function addKeptPhotos(
  owner: Parameters<typeof addPhoto>[0],
  strips: readonly KeptStrip[],
  originals: readonly Blob[],
  db: BalanceDb,
  deps: SavePictureDeps,
): Promise<number> {
  let added = 0;
  const tryAdd = async (blob: Blob, options: Parameters<typeof addPhoto>[2]) => {
    try {
      await addPhoto(owner, blob, options);
      added += 1;
    } catch {
      // A picture left out shows no peek on its lines; the member can add a photo later.
    }
  };
  for (const { id, image } of strips) {
    await tryAdd(image.blob, { draft: false, db, id, prepare: () => Promise.resolve(image) });
  }
  for (const original of originals) {
    await tryAdd(original, {
      draft: false,
      db,
      ...(deps.prepare === undefined ? {} : { prepare: deps.prepare }),
    });
  }
  return added;
}

/**
 * Saves the reviewed receipt. Core builds the draft (`receiptDraftFromScan`)
 * and the `expense.created` payload (`buildReceiptExpense`). The event goes to the outbox through
 * the same path as the expense form (`addExpense`). A line with no member gives an open receipt
 * (I21), so the expense is stored and the members tap their items on the assign screen.
 *
 * Pictures: with "Keep the photos with the expense" on, the processed strips of the
 * device reading are cut to the items and totals (unless the member keeps the whole receipt),
 * prepared by the attachment pipeline, named on the expense with each line's position, and queued
 * after the expense. With "Keep the original photos" on, the originals join them. When the photos
 * would pass the limit of one expense, none is kept and the expense is saved alone. Returns the ID
 * of the new expense.
 */
export async function saveReceipt(
  input: SaveReceiptInput,
  db: BalanceDb = getDb(),
  deps: SavePictureDeps = {},
): Promise<string> {
  const { state } = input;
  const evaluation = evaluateReview(state, { groupMemberIds: input.groupMemberIds });
  if (!evaluation.ready || evaluation.input === null) {
    throw new ScanSaveError('invalid', 'The receipt is not ready to save');
  }
  const foreign = state.currency !== input.baseCurrency;
  if (foreign && input.rate === null) throw new ScanSaveError('rate', 'No rate for this receipt');

  const expenseId = newId();
  const payload = expensePayloadOf(
    input,
    evaluation.input,
    evaluation.payers,
    foreign ? input.rate : null,
  );

  const positions = reviewPositions(state);
  const kept = await keepPictures(payload, {
    choices: state,
    positions,
    placesOf: (_id, i) => [positions[i] ?? null],
    pictures: input.pictures ?? null,
    originals: input.originals ?? (input.photo === null ? [] : [input.photo]),
    deps,
  });

  const who = { groupId: input.groupId, memberId: input.memberId };
  try {
    await addExpense(who, kept.payload, db, expenseId);
  } catch {
    throw new ScanSaveError('queue', 'The expense could not be queued');
  }
  saveLastCurrency(input.groupId, state.currency);
  clearReviewDraft(input.groupId);
  await kept.store({ ...who, expenseId }, db);
  return expenseId;
}

/** The photos of a scan in memory, for the save to keep. */
export interface ScanPictures {
  /** The processed strips of a device reading and where they sit. Null: none. */
  save: SavePictures | null;
  /** The original photos, in list order. */
  originals: readonly Blob[];
}

/** What a save keeps: the payload naming the kept pictures, and the step that stores them. */
export interface KeptPictures {
  payload: ExpenseCreatedPayload;
  /** Stores the kept photos on the saved expense, after it is queued. */
  store: (
    owner: { groupId: string; memberId: string; expenseId: string },
    db?: BalanceDb,
  ) => Promise<void>;
}

/**
 * The pictures to keep: the processed strips (cut to the items and totals unless the member
 * keeps the whole receipt), and the originals when asked. Past the limit of one expense none is
 * kept and the expense is saved alone (the receipt card says so before the save).
 */
async function keepPictures(
  payload: ExpenseCreatedPayload,
  input: {
    choices: KeepChoices;
    positions: readonly (ItemPosition | null)[];
    placesOf: PlacesOf;
    pictures: SavePictures | null;
    originals: readonly Blob[];
    deps: SavePictureDeps;
  },
): Promise<KeptPictures> {
  const { choices, pictures, deps } = input;
  const asked = choices.keepOriginals ? input.originals : [];
  const plan = keepPlanOf(choices, input.positions, pictures);
  const counted = keptCount(plan?.pictures.length ?? 0, asked.length);
  const originals = asked.slice(0, counted.originals);
  const fits = counted.fits;
  let strips: KeptStrip[] = [];
  let out = payload;
  if (fits && plan !== null && pictures !== null) {
    const prepared = await preparedStrips(plan, pictures, deps);
    if (prepared !== null) {
      strips = prepared.map((image) => ({ id: newId(), image }));
      out = withPictures(payload, input.placesOf, plan, strips);
    }
  }
  return {
    payload: out,
    store: async ({ expenseId, ...who }, db = getDb()) => {
      if (!fits) return;
      const owner = { ...who, ownerType: 'expense' as const, ownerId: expenseId };
      const added = await addKeptPhotos(owner, strips, originals, db, deps);
      if (added > 0) kickUploads(who.groupId);
    },
  };
}

/** Where the review read each form draft line: one place for each of its parts. */
function formPositions(form: ScanHandOff, review: ReviewState) {
  const byKey = new Map(review.lines.map((l) => [l.key, l.position ?? null]));
  const byId = new Map(
    form.draft.split.items.lines.map((line) => [
      line.id,
      partsOf(line).map((part) => byKey.get(form.lineKeys[part.id] ?? '') ?? null),
    ]),
  );
  return { positions: [...byId.values()].flat(), placesOf: (id: string) => byId.get(id) ?? [] };
}

/** What the form's save keeps with the receipt card's switches (Scan into Items). */
export function scanKeepSummary(
  form: ScanHandOff,
  review: ReviewState,
  pictures: ScanPictures,
): KeepSummary {
  const plan = keepPlanOf(form.keep, formPositions(form, review).positions, pictures.save);
  return summaryOf(plan, form.keep, pictures.originals.length);
}

/**
 * The photos the expense form keeps when it saves a scanned receipt (Scan into Items): call it
 * with the payload the form built, queue the returned payload, then `store` the photos on the
 * saved expense. Each line keeps where it was read, through `lineKeys`, on an item split.
 */
export function keepScanPictures(
  payload: ExpenseCreatedPayload,
  form: ScanHandOff,
  review: ReviewState,
  pictures: ScanPictures,
  deps: SavePictureDeps = {},
): Promise<KeptPictures> {
  return keepPictures(payload, {
    choices: form.keep,
    ...formPositions(form, review),
    pictures: pictures.save,
    originals: pictures.originals,
    deps,
  });
}
