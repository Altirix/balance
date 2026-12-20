import { type PagePoint, type ItemPosition, type StripPlacement } from '@balance/receipt-reader';
import { ExpenseCreatedPayload, newId } from '@balance/schema';
import { getDb, type BalanceDb } from '../../db/store';
import { prepareImage, type PreparedImage } from '../attachments/image';
import { addPhoto } from '../attachments/photos';
import { kickUploads } from '../attachments/queue';
import { partsOf } from './combine';
import type { KeepChoices, ScanHandOff } from './hand-off';
import { cutStrip, joinStrips } from './canvas';
import { keptCount, planKeptPictures, storedPosition, type KeepPlan } from './keep-pictures';
import type { ReviewState } from './review';

export interface SavePictures {
  strips: readonly ({ image: Blob; width: number; height: number } | null)[];
  placements: readonly StripPlacement[];
  totalsEnd: PagePoint | null;
}

export interface KeepSummary {
  strips: number;
  /** Pictures the whole kept part of the receipt needs. Above `strips` when some is left out. */
  needed: number;
  allStrips: number;
  keptStrips: number;
  originals: number;
  /** Original photos asked for but left out: they pass the limit of one expense. */
  originalsLeft: number;
  cropped: boolean;
}

interface KeptStrip {
  id: string;
  image: PreparedImage;
}

export interface SavePictureDeps {
  cut?: typeof cutStrip;
  join?: typeof joinStrips;
  prepare?: (file: Blob) => Promise<PreparedImage>;
}

type PlacesOf = (itemId: string, index: number) => readonly (ItemPosition | null)[];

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

async function preparedStrips(
  plan: KeepPlan,
  pictures: SavePictures,
  deps: SavePictureDeps,
): Promise<PreparedImage[] | null> {
  const out: PreparedImage[] = [];
  try {
    for (const picture of plan.pictures) {
      const parts = picture.parts.flatMap((cut) => {
        const strip = pictures.strips[cut.page];
        return strip === null || strip === undefined ? [] : [{ cut, image: strip.image }];
      });
      if (parts.length < picture.parts.length) return null;
      const [only] = parts;
      const made =
        parts.length === 1 && only !== undefined
          ? await (deps.cut ?? cutStrip)(only.image, only.cut)
          : await (deps.join ?? joinStrips)(
              parts.map(({ cut, image }) => ({
                image,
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

/**
 * The processed pictures first, with the IDs the expense names, then the originals. The expense is
 * saved already, so a photo that cannot be stored is left out. Returns how many were added.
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

export interface ScanPictures {
  save: SavePictures | null;
  originals: readonly Blob[];
}

export interface KeptPictures {
  payload: ExpenseCreatedPayload;
  store: (
    owner: { groupId: string; memberId: string; expenseId: string },
    db?: BalanceDb,
  ) => Promise<void>;
}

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

export function scanKeepSummary(
  form: ScanHandOff,
  review: ReviewState,
  pictures: ScanPictures,
): KeepSummary {
  const plan = keepPlanOf(form.keep, formPositions(form, review).positions, pictures.save);
  return summaryOf(plan, form.keep, pictures.originals.length);
}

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
