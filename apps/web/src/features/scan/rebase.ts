import type { ItemLineDraft, ItemsDraft } from '../expenses/split-draft';
import { partsOf, withParts } from './combine';
import type { ScanHandOff } from './hand-off';
import type { ReviewState } from './review';

/*
 * A compare choice in the form (Scan into Items): the review takes the chosen reading (a row, the
 * totals, or the whole result), and the form takes the change where the person has not edited it
 * since. Each place of the form is matched to its review line through `lineKeys`, and review
 * lines are matched across the change by their compare row (else by their key). A place the
 * person changed, and a line they added, stay as they are.
 */

/** One side of the change: the review, and the form made from it with nothing edited. */
export interface FormBase {
  review: ReviewState;
  form: ScanHandOff;
}

/** The fields of a place that a reading sets. */
const READ_FIELDS = ['name', 'price', 'quantity', 'taxCode', 'coupon'] as const;

const ROW = 'row:';

/** What a place is across the change: its compare row, or the key of its review line. */
function identities(base: FormBase) {
  const byKey = new Map(base.review.lines.map((l) => [l.key, l.rowId ?? `key:${l.key}`]));
  const of = (form: ScanHandOff, placeId: string): string | undefined => {
    const key = form.lineKeys[placeId];
    if (key === undefined) return undefined;
    return key.startsWith(ROW) ? key.slice(ROW.length) : byKey.get(key);
  };
  const places = new Map<string, ItemLineDraft>();
  const keys = new Map<string, string>();
  for (const place of base.form.draft.split.items.lines.flatMap(partsOf)) {
    const key = base.form.lineKeys[place.id];
    const id = of(base.form, place.id);
    if (id === undefined || key === undefined) continue;
    places.set(id, place);
    keys.set(id, key);
  }
  return { of, places, keys };
}

const sameRead = (a: ItemLineDraft, b: ItemLineDraft) => READ_FIELDS.every((f) => a[f] === b[f]);

/** The read fields of `from` on the place `place`. */
function readInto(place: ItemLineDraft, from: ItemLineDraft): ItemLineDraft {
  const out: ItemLineDraft = { ...place, name: from.name, price: from.price };
  for (const f of ['quantity', 'taxCode', 'coupon'] as const) {
    if (from[f] === undefined) delete out[f];
    else Object.assign(out, { [f]: from[f] });
  }
  return out;
}

/** `now` where the person changed it since `before`, else `after`. */
function pick<T>(now: T, before: T, after: T): T {
  return JSON.stringify(now) === JSON.stringify(before) ? after : now;
}

const CHARGES = ['discount', 'tax', 'taxIncluded', 'tip', 'fees', 'taxGroups'] as const;

/** The form after a compare choice: `current` with the change from `before` to `after`. */
export function rebaseForm(current: ScanHandOff, before: FormBase, after: FormBase): ScanHandOff {
  const old = identities(before);
  const fresh = identities(after);
  const idOf = (placeId: string) => old.of(current, placeId);
  const lineKeys: Record<string, string> = {};
  const keep = (place: ItemLineDraft, id: string | undefined) => {
    const key = id === undefined ? undefined : fresh.keys.get(id);
    const had = current.lineKeys[place.id];
    if (key !== undefined) lineKeys[place.id] = key;
    else if (had?.startsWith(ROW)) lineKeys[place.id] = had;
    return place;
  };

  const seen = new Set<string>();
  const lines = current.draft.split.items.lines.flatMap((line) => {
    const parts = partsOf(line).flatMap((place) => {
      const id = idOf(place.id);
      if (id !== undefined) seen.add(id);
      const was = id === undefined ? undefined : old.places.get(id);
      if (id === undefined || was === undefined || !sameRead(place, was)) return [keep(place, id)];
      const now = fresh.places.get(id);
      return now === undefined ? [] : [keep(readInto(place, now), id)];
    });
    const made = withParts(line, parts, current.currency);
    return made === null ? [] : [made];
  });

  // Lines the change brings that the form never had, each under the line read above it.
  for (const place of after.form.draft.split.items.lines.flatMap(partsOf)) {
    const id = fresh.of(after.form, place.id);
    if (id === undefined || seen.has(id) || old.places.has(id)) continue;
    const above = [...fresh.places.keys()].slice(0, [...fresh.places.keys()].indexOf(id));
    const at = lines.findLastIndex((l) =>
      partsOf(l).some((p) => above.includes(idOf(p.id) ?? fresh.of(after.form, p.id) ?? '')),
    );
    lines.splice(at + 1, 0, keep(place, id));
  }

  const items: ItemsDraft = { ...current.draft.split.items, lines };
  const was = before.form.draft;
  const will = after.form.draft;
  for (const field of CHARGES) {
    const value = pick(items[field], was.split.items[field], will.split.items[field]);
    if (value === undefined) delete items[field];
    else Object.assign(items, { [field]: value });
  }
  return {
    ...current,
    draft: {
      ...current.draft,
      amount: pick(current.draft.amount, was.amount, will.amount),
      split: { ...current.draft.split, items },
    },
    currency: pick(current.currency, before.form.currency, after.form.currency),
    printedTotal: pick(current.printedTotal, before.form.printedTotal, after.form.printedTotal),
    lineKeys,
  };
}

/**
 * The form after a new reading of the photos (Read again): the lines, charges and printed total
 * of the new reading, and every other field (description, date, category, payers, amount, the
 * split's method and people) as the person set it in the form.
 */
export function carryForm(current: ScanHandOff, before: ScanHandOff, after: ScanHandOff) {
  const was = before.draft;
  const now = current.draft;
  const will = after.draft;
  const draft = { ...will };
  const isField = (key: string): key is keyof typeof will => Object.hasOwn(will, key);
  for (const field of Object.keys(will).filter(isField)) {
    if (field !== 'split')
      Object.assign(draft, { [field]: pick(now[field], was[field], will[field]) });
  }
  const split = { ...now.split, items: will.split.items };
  return { ...after, draft: { ...draft, split }, keep: current.keep };
}
