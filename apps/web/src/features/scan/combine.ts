import { newId } from '@balance/schema';
import { amountToInputText } from '../../components/money';
import { parseAmountText } from '../expenses/money-input';
import type { ItemLineDraft, ItemsDraft } from '../expenses/split-draft';

/*
 * Lines of a reading that are the same item (Scan into Items): the same name and price printed on
 * several places of a receipt become one line, "Tea ×3", that keeps each place as a part. A part
 * split off stays apart and is never combined again; "Combine with…" joins lines by hand.
 */

/** The price of a line in minor units, or null when it does not read. */
function priceOf(line: ItemLineDraft, currency: string): number | null {
  const parsed = parseAmountText(line.price, currency, { allowNegative: true });
  return parsed.ok ? parsed.amount : null;
}

const priceText = (amount: number, currency: string) =>
  `${amount < 0 ? '-' : ''}${amountToInputText(amount, currency)}`;

/** The places of a line: its parts when combined, else the line itself. */
export function partsOf(line: ItemLineDraft): ItemLineDraft[] {
  return line.parts ?? [line];
}

/** A place as a part of a combined line: no longer apart, and no weights of its own. */
function asPart(line: ItemLineDraft): ItemLineDraft {
  const part = { ...line };
  delete part.weights;
  delete part.apart;
  return part;
}

/**
 * One line made of `parts`, named after the first: the prices, quantities and coupons add up and
 * the first place is the one a save keeps. The people on it stay; their weights go, since the
 * quantity changed.
 */
function joined(
  parts: ItemLineDraft[],
  assignees: string[],
  currency: string,
): ItemLineDraft | null {
  const [first] = parts;
  if (first === undefined) return null;
  if (parts.length === 1) return { ...first, assignees };
  const sum = (of: (p: ItemLineDraft) => number) => parts.reduce((n, p) => n + of(p), 0);
  const coupon = sum((p) => p.coupon ?? 0);
  return {
    ...asPart(first),
    id: newId(),
    price: priceText(
      sum((p) => priceOf(p, currency) ?? 0),
      currency,
    ),
    assignees,
    quantity: sum((p) => p.quantity ?? 1),
    ...(coupon === 0 ? {} : { coupon }),
    parts,
  };
}

/**
 * The line `line` with these places, keeping its ID and people: the places of a combined line
 * after a change, a single line when one is left, or null when none is.
 */
export function withParts(
  line: ItemLineDraft,
  parts: ItemLineDraft[],
  currency: string,
): ItemLineDraft | null {
  if (line.parts === undefined) return parts[0] ?? null;
  const made = joined(parts, line.assignees, currency);
  return made === null || parts.length === 1 ? made : { ...made, id: line.id };
}

/** What makes two lines the same item, or null for a line that is never combined on its own. */
function sameItemKey(line: ItemLineDraft, currency: string): string | null {
  const price = priceOf(line, currency);
  const name = line.name.trim().toLocaleLowerCase();
  if (line.apart === true || line.parts !== undefined || line.assignees.length > 0) return null;
  if (name === '' || price === null || price <= 0) return null;
  return JSON.stringify([name, price, line.taxCode ?? '', line.coupon ?? 0]);
}

/** Combines the lines that are the same item, in place of the first of them. */
export function combineSameItems(items: ItemsDraft, currency: string): ItemsDraft {
  const groups = new Map<string, ItemLineDraft[]>();
  for (const line of items.lines) {
    const key = sameItemKey(line, currency);
    if (key !== null) groups.set(key, [...(groups.get(key) ?? []), line]);
  }
  const lines = items.lines.flatMap((line) => {
    const group = groups.get(sameItemKey(line, currency) ?? '');
    if (group === undefined || group.length === 1) return [line];
    return group[0] === line ? [joined(group, [], currency) ?? line] : [];
  });
  return { ...items, lines };
}

/**
 * Takes the part `partId` off the combined line `lineId` ("Not a Tea"): it follows the line, apart
 * for good, and both keep the people of the combined line.
 */
export function splitOff(
  items: ItemsDraft,
  lineId: string,
  partId: string,
  currency: string,
): ItemsDraft {
  const lines = items.lines.flatMap((line) => {
    const part = line.parts?.find((p) => p.id === partId);
    if (line.id !== lineId || part === undefined) return [line];
    const rest = joined(
      partsOf(line).filter((p) => p !== part),
      line.assignees,
      currency,
    );
    return [...(rest === null ? [] : [rest]), { ...part, assignees: line.assignees, apart: true }];
  });
  return { ...items, lines };
}

/** Takes every part off the combined line ("Split all"), each apart for good. */
export function splitAll(items: ItemsDraft, lineId: string): ItemsDraft {
  const lines = items.lines.flatMap((line) =>
    line.id === lineId && line.parts !== undefined
      ? line.parts.map((p) => ({ ...p, assignees: line.assignees, apart: true }))
      : [line],
  );
  return { ...items, lines };
}

/**
 * Joins the line `otherId` into the line `lineId` by hand ("Combine with…"), for the same item
 * read under another name or price. The joined line takes the place and name of `lineId` and the
 * people of both.
 */
export function combineWith(
  items: ItemsDraft,
  lineId: string,
  otherId: string,
  currency: string,
): ItemsDraft {
  const line = items.lines.find((l) => l.id === lineId);
  const other = items.lines.find((l) => l.id === otherId);
  if (line === undefined || other === undefined || line === other) return items;
  const parts = [...partsOf(line), ...partsOf(other)].map(asPart);
  const assignees = [...new Set([...line.assignees, ...other.assignees])];
  const combined = joined(parts, assignees, currency) ?? line;
  const lines = items.lines.flatMap((l) => (l === line ? [combined] : l === other ? [] : [l]));
  return { ...items, lines };
}
