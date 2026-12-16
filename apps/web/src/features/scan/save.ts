import {
  ReceiptError,
  buildReceiptExpense,
  type PagePoint,
  type StripPlacement,
} from '@balance/core';
import {
  CategoryId,
  ExpenseCreatedPayload,
  MemberId,
  newId,
  type ReceiptLinePosition,
} from '@balance/schema';
import { getDb, type BalanceDb } from '../../db/schema';
import { t } from '../../i18n';
import { prepareImage, type PreparedImage } from '../attachments/image';
import { addPhoto } from '../attachments/local';
import { kickUploads } from '../attachments/queue';
import { saveLastCurrency } from '../currency/last';
import { addExpense } from '../expenses/actions';
import type { ReadyRate } from '../expenses/rate-draft';
import { clearReviewDraft } from './draft-store';
import { cutStrip, joinStrips } from './keep-pictures-canvas';
import { keptCount, planKeptPictures, storedPosition, type KeepPlan } from './keep-pictures';
import { evaluateReview, reviewDraft, type ReviewState } from './review';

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

/** The processed strips of the device reading and where they sit (02 Architecture 13.5). */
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
  /** False when the photos would pass the limit of one expense: none is kept then. */
  fits: boolean;
  /** True when the kept pictures are cut to the items and totals. */
  cropped: boolean;
}

/** Seams of the picture work, for tests. */
export interface SavePictureDeps {
  cut?: typeof cutStrip;
  join?: typeof joinStrips;
  prepare?: (file: Blob) => Promise<PreparedImage>;
}

/** The plan of the kept processed pictures, or null when none is kept. */
function keepPlanOf(state: ReviewState, pictures: SavePictures | null): KeepPlan | null {
  if (!state.keepPicture || pictures === null) return null;
  const aspects = new Map<number, number>();
  pictures.strips.forEach((strip, page) => {
    if (strip !== null && strip.width > 0) aspects.set(page, strip.height / strip.width);
  });
  const widths = new Map<number, number>();
  pictures.strips.forEach((strip, page) => {
    if (strip !== null && strip.width > 0) widths.set(page, strip.width);
  });
  const placements = pictures.placements.filter((p) => aspects.has(p.page));
  if (placements.length === 0) return null;
  return planKeptPictures({
    placements,
    aspects,
    widths,
    positions: state.lines.filter((l) => l.kind === 'item').map((l) => l.position ?? null),
    totalsEnd: pictures.totalsEnd,
    whole: state.keepWhole,
  });
}

/** What the save keeps with these choices. */
export function keepSummary(
  state: ReviewState,
  pictures: SavePictures | null,
  originals: number,
): KeepSummary {
  const plan = keepPlanOf(state, pictures);
  const strips = plan?.pictures.length ?? 0;
  const kept = state.keepOriginals ? originals : 0;
  return {
    strips,
    needed: plan?.needed ?? 0,
    allStrips: plan?.strips ?? 0,
    keptStrips: plan?.cuts.length ?? 0,
    originals: kept,
    fits: keptCount(strips, kept).fits,
    cropped: plan?.cropped ?? false,
  };
}

/**
 * The payload with the positions of its lines and its receipt pictures. Lines map to the item
 * lines of the review in order. Positions never change money: the payload is checked again.
 */
function withPictures(
  payload: ExpenseCreatedPayload,
  state: ReviewState,
  plan: KeepPlan,
  ids: readonly string[],
): ExpenseCreatedPayload {
  const split = payload.split;
  if (split.method !== 'item') return payload;
  const lines = state.lines.filter((l) => l.kind === 'item');
  if (lines.length !== split.inputs.items.length) return payload;
  const items = split.inputs.items.map((item, i) => {
    const position: ReceiptLinePosition | null = storedPosition(lines[i]?.position, plan);
    return position === null ? item : { ...item, position };
  });
  const candidate = {
    ...payload,
    split: {
      method: 'item' as const,
      inputs: {
        ...split.inputs,
        items,
        receipt_pictures: ids.map((attachment_id, k) => ({
          attachment_id,
          top: plan.tops[k] ?? 0,
        })),
      },
    },
  };
  const parsed = ExpenseCreatedPayload.safeParse(candidate);
  return parsed.success ? parsed.data : payload;
}

/** The kept processed pictures, cut and prepared. Null when one cannot be made. */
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
      out.push(await (deps.prepare ?? ((f) => prepareImage(f)))(made));
    }
  } catch {
    return null;
  }
  return out;
}

type ReadyEvaluation = ReturnType<typeof evaluateReview> & {
  input: NonNullable<ReturnType<typeof evaluateReview>['input']>;
};

/** The payer, or each payer with their amount. */
function payersOf(evaluation: ReadyEvaluation, payerId: string) {
  if (evaluation.payers === null) return MemberId.parse(payerId);
  return (evaluation.payers.lines ?? []).map((p) => ({
    member_id: MemberId.parse(p.member_id),
    amount: p.amount,
  }));
}

/** Core's `expense.created` payload of the receipt. Throws `ScanSaveError` on a receipt error. */
function expensePayloadOf(
  input: SaveReceiptInput,
  evaluation: ReadyEvaluation,
  foreign: boolean,
): ExpenseCreatedPayload {
  const { state } = input;
  const rate = foreign ? input.rate : null;
  try {
    const draft = reviewDraft(evaluation.input, state);
    return buildReceiptExpense(draft, {
      title: state.title.trim(),
      expenseDate: state.date,
      categoryId: CategoryId.parse(state.categoryId),
      payers: payersOf(evaluation, state.payerId),
      baseCurrency: input.baseCurrency,
      ...(rate === null
        ? {}
        : { rate: { rate: rate.rate, source: rate.source, rateDate: rate.rateDate } }),
      labels: {
        unnamedItem: t.scan.rowLabels.unnamedItem,
        discount: t.scan.rowLabels.discount,
        tax: t.scan.rowLabels.tax,
        service: t.scan.rowLabels.service,
        tip: t.scan.rowLabels.tip,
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
  strips: readonly PreparedImage[],
  stripIds: readonly string[],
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
  for (const [k, prepared] of strips.entries()) {
    await tryAdd(prepared.blob, {
      draft: false,
      db,
      id: stripIds[k] as string,
      prepare: () => Promise.resolve(prepared),
    });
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
 * Saves the reviewed receipt (05 User flows g). Core builds the draft (`receiptDraftFromScan`)
 * and the `expense.created` payload (`buildReceiptExpense`). The event goes to the outbox through
 * the same path as the expense form (`addExpense`). A line with no member gives an open receipt
 * (I21), so the expense is stored and the members tap their items on the assign screen.
 *
 * Pictures (02 Architecture 9.6): with "Keep the photos with the expense" on, the processed strips of the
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
  let payload = expensePayloadOf(input, evaluation as ReadyEvaluation, foreign);
  let stripIds: string[] = [];

  // The pictures to keep: the processed strips (cut to the items and totals unless the member
  // keeps the whole receipt), and the originals when asked. Past the limit of one expense none is
  // kept and the expense is saved alone (the review says so before the save).
  const originals = state.keepOriginals
    ? (input.originals ?? (input.photo === null ? [] : [input.photo]))
    : [];
  const pictures = input.pictures ?? null;
  const plan = keepPlanOf(state, pictures);
  const fits = keptCount(plan?.pictures.length ?? 0, originals.length).fits;
  let strips: PreparedImage[] = [];
  if (fits && plan !== null && pictures !== null) {
    strips = (await preparedStrips(plan, pictures, deps)) ?? [];
    if (strips.length === plan.pictures.length) {
      const ids = strips.map(() => newId());
      payload = withPictures(payload, state, plan, ids);
      stripIds = ids;
    } else strips = [];
  }

  const who = { groupId: input.groupId, memberId: input.memberId };
  try {
    await addExpense(who, payload, db, expenseId);
  } catch {
    throw new ScanSaveError('queue', 'The expense could not be queued');
  }
  saveLastCurrency(input.groupId, state.currency);
  clearReviewDraft(input.groupId);

  if (!fits) return expenseId;
  const owner = { ...who, ownerType: 'expense' as const, ownerId: expenseId };
  const added = await addKeptPhotos(owner, strips, stripIds, originals, db, deps);
  if (added > 0) kickUploads(input.groupId);
  return expenseId;
}
